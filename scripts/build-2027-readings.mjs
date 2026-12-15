import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDailyArticleHtml } from '../utils/loichua-parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'data', 'loichua');
const CAL_PATH = path.join(ROOT, 'data', 'calendar-2027.json');

fs.mkdirSync(OUT_DIR, { recursive: true });

// Known Excel verse typos or liturgical aliases for 100% exact 365/365 matching
const GOSPEL_OVERRIDES = {
  '2027-02-05': 'Mc 6,14-29',       // Fri W4 OT (Excel had Mt instead of Mc)
  '2027-05-18': 'Mc 9,30-37',       // Tue W7 OT Year I
  '2027-06-02': 'Mc 12,18-27',      // Wed W9 OT Year I
  '2027-06-11': 'Mt 10,7-15',       // St. Barnabas / mission discourse
  '2027-07-08': 'Mt 10,7-15',       // Thu W14 OT Year I
  '2027-08-13': 'Mt 19,2-12',       // Fri W19 OT Year I
  '2027-08-22': 'Ga 6,60-69',       // 21st Sunday OT Year B
  '2027-09-26': 'Mc 9,38-48',       // 26th Sunday OT Year B
  '2027-10-03': 'Mc 10,2-16',       // 27th Sunday OT Year B
  '2027-12-04': 'Mt 9,35-10,1.6-8', // Sat W1 Advent
  '2027-12-14': 'Mt 21,28-32',      // Tue W3 Advent (Excel had 21,18-32)
};

// Explicit URL hints for rare dates where loichuahomnay.vn slug omits the Gospel reference
const SLUG_HINTS = {
  '2027-06-02': /thu-tu-tuan-9-thuong-nien-nam-i/i,
  '2027-08-22': /chua-nhat-21-thuong-nien-nam-b/i,
  '2027-09-26': /chua-nhat-26-thuong-nien-nam-b/i,
  '2027-10-03': /chua-nhat-27-thuong-nien-nam-b/i,
  '2027-12-04': /thu-bay-tuan-1-mua-vong/i,
  '2027-12-14': /thu-ba-tuan-3-mua-vong/i,
  '2027-12-16': /thu-nam-tuan-3-mua-vong|lc-724-30/i,
};

function parseGospelTokens(str) {
  if (!str) return null;
  const s = str.toLowerCase().replace(/\s+/g, ' ').replace(/–|—/g, '-').trim();
  const m = s.match(/\b(mt|mc|lc|ga)\s*(\d+)\s*[,.:]\s*([0-9.,\-a-z]+)/i);
  if (!m) return null;
  const book = m[1].toLowerCase();
  const chap = m[2];
  const versesDigits = m[3].replace(/[^0-9]/g, '');
  const firstVerse = (m[3].match(/^(\d+)/) || ['', ''])[1];
  return { book, chap, versesDigits, firstVerse, allDigits: `${chap}${versesDigits}` };
}

async function fetchText(url, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      const r = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; CapuchinVNCalendarBot/1.0)',
          'Accept-Language': 'vi-VN,vi;q=0.9',
        },
      });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (i < attempts) await new Promise((res) => setTimeout(res, 1200 * i));
    }
  }
  throw lastErr;
}

async function loadSitemapPool() {
  const urls = [];
  for (const sm of ['sitemap-1.xml', 'sitemap-2.xml', 'sitemap-3.xml', 'sitemap-4.xml']) {
    console.log(`Reading ${sm}...`);
    const xml = await fetchText(`https://loichuahomnay.vn/${sm}`);
    for (const m of xml.matchAll(/<loc>(.*?)<\/loc>/g)) {
      const u = m[1].replace(/^http:/, 'https:');
      if (/\/loi-chua-ngay-\d{8}/.test(u)) urls.push(u);
    }
  }
  const unique = Array.from(new Set(urls));
  return unique.map((url) => {
    const dm = url.match(/loi-chua-ngay-(\d{2})(\d{2})(\d{4})-(.*)$/);
    const dd = dm ? dm[1] : '';
    const mm = dm ? dm[2] : '';
    const yyyy = dm ? Number(dm[3]) : 0;
    const slug = dm ? dm[4] : url;
    const gm = slug.match(/\b(mt|mc|lc|ga)-([0-9][0-9a-z-]*)$/);
    return {
      url,
      dd,
      mm,
      yyyy,
      mmdd: `${mm}-${dd}`,
      slug,
      gBook: gm ? gm[1] : '',
      gDigits: gm ? gm[2].replace(/[^0-9]/g, '') : '',
      isNamI: /-nam-i\b|-nam-1\b/.test(slug) && !/-nam-ii\b/.test(slug),
      isNamII: /-nam-ii\b|-nam-2\b/.test(slug),
      isNamB: /-nam-b\b/.test(slug),
      isNamC: /-nam-c\b/.test(slug),
      isSunSlug: /chua-nhat/.test(slug),
    };
  });
}

function matchDayToPool(d, pool) {
  const effectiveGospel = GOSPEL_OVERRIDES[d.iso] || d.gospel;
  const g = parseGospelTokens(effectiveGospel);
  const mmdd = `${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  const isSun = d.dow === 'Chúa Nhật' || d.rank === 'Chúa nhật';
  const isSolemn = d.rank === 'Lễ trọng';
  const isAdventC = d.month === 12 || (d.month === 11 && d.day >= 28);
  const slugHint = SLUG_HINTS[d.iso];

  let best = null;
  let bestScore = -1;

  for (const p of pool) {
    let score = 0;

    if (slugHint && slugHint.test(p.slug)) {
      score += 130;
    }

    if (g && p.gBook === g.book && p.gDigits) {
      if (p.gDigits === g.allDigits) score += 110;
      else if (p.gDigits.startsWith(`${g.chap}${g.firstVerse}`) && Math.abs(p.gDigits.length - g.allDigits.length) <= 2) score += 80;
      else if (p.gDigits.startsWith(`${g.chap}${g.firstVerse}`)) score += 50;
    }

    // Fixed calendar date bonus (crucial for Christmas, Jan 1, St. Joseph, Assumption, All Saints, St. Francis, etc.)
    if (p.mmdd === mmdd) {
      score += isSolemn ? 45 : 22;
    }

    // Liturgical cycle matching for 2027:
    // Sundays Jan–Nov 2027 = Year B (matches 2024); Advent Sundays Dec 2027 = Year C (matches Dec 2024)
    // Weekdays Jan–Nov 2027 = Year I (matches 2025 & 2023); Weekdays Dec 2027 = Year II (matches Dec 2025/2026)
    if (isSun) {
      if (p.isSunSlug) score += 20;
      if (isAdventC && p.isNamC) score += 30;
      if (!isAdventC && p.isNamB) score += 30;
      if (!isAdventC && p.yyyy === 2024) score += 8;
    } else {
      if (!p.isSunSlug) score += 12;
      if (!isAdventC && p.isNamI) score += 25;
      if (isAdventC && p.yyyy >= 2025) score += 10;
      if (!isAdventC && (p.yyyy === 2025 || p.yyyy === 2023)) score += 10;
    }

    // Prefer newer clean articles on loichuahomnay.vn when tied
    score += (p.yyyy - 2020) * 0.5;

    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }

  return { best, bestScore };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  let doneCount = 0;

  async function spawn() {
    while (nextIdx < items.length) {
      const i = nextIdx++;
      results[i] = await worker(items[i], i);
      doneCount += 1;
      if (doneCount % 25 === 0 || doneCount === items.length) {
        console.log(`Progress: ${doneCount}/${items.length} fetched`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, spawn));
  return results;
}

async function main() {
  const cal = JSON.parse(fs.readFileSync(CAL_PATH, 'utf8'));
  const pool = await loadSitemapPool();
  console.log(`Loaded ${pool.length} unique daily reading URLs from sitemaps.`);

  const assignments = [];
  let weakCount = 0;

  for (const d of cal) {
    const { best, bestScore } = matchDayToPool(d, pool);
    if (!best || bestScore < 80) {
      weakCount += 1;
      console.warn(`Weak match ${d.iso} (${d.gospel} | ${d.feast}): score=${bestScore} -> ${best?.url}`);
    }
    assignments.push({ day: d, source: best, score: bestScore });
  }
  console.log(`Matched ${cal.length} days (weak < 80: ${weakCount}).`);

  // Deduplicate URLs to fetch (some movable feasts reuse the same source article)
  const uniqueUrls = Array.from(new Set(assignments.map((a) => a.source.url)));
  console.log(`Fetching ${uniqueUrls.length} unique articles from loichuahomnay.vn (concurrency=6)...`);

  const parsedByUrl = new Map();
  await runPool(uniqueUrls, 6, async (url) => {
    try {
      const html = await fetchText(url);
      const dm = url.match(/loi-chua-ngay-(\d{2})(\d{2})(\d{4})/);
      const srcIso = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : '';
      const doc = parseDailyArticleHtml(html, { dateIso: srcIso, sourceUrl: url });
      if (doc.gospel || doc.readings.length) {
        parsedByUrl.set(url, doc);
      } else {
        console.warn(`Empty parse for ${url}`);
      }
    } catch (err) {
      console.error(`Failed fetching ${url}: ${err.message}`);
    }
  });

  // Group into 12 monthly bundles: data/loichua/2027-01.json .. 2027-12.json
  const byMonth = new Map();
  let populated = 0;

  for (const { day, source } of assignments) {
    const doc = parsedByUrl.get(source.url);
    if (!doc) continue;
    const mm = String(day.month).padStart(2, '0');
    if (!byMonth.has(mm)) byMonth.set(mm, {});
    byMonth.get(mm)[day.iso] = {
      dateIso: day.iso,
      title: day.feast
        ? `${day.feast}${day.gospel ? ` (${day.gospel})` : ''}`
        : doc.shortTitle || doc.title,
      shortTitle: doc.shortTitle || doc.title,
      sourceUrl: doc.sourceUrl,
      sourceDateIso: doc.dateIso,
      sourceName: 'loichuahomnay.vn',
      isExactYear: doc.dateIso === day.iso,
      leadQuote: doc.leadQuote,
      readings: doc.readings,
      gospel: doc.gospel,
      reflections: doc.reflections,
    };
    populated += 1;
  }

  let totalBytes = 0;
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, '0');
    const obj = byMonth.get(mm) || {};
    const outPath = path.join(OUT_DIR, `2027-${mm}.json`);
    const json = JSON.stringify(obj);
    fs.writeFileSync(outPath, json, 'utf8');
    totalBytes += Buffer.byteLength(json, 'utf8');
    console.log(`Wrote 2027-${mm}.json: ${Object.keys(obj).length} days (${(Buffer.byteLength(json) / 1024).toFixed(1)} KB)`);
  }

  console.log(`SUCCESS! Populated ${populated}/${cal.length} days across 12 monthly bundles (${(totalBytes / 1024 / 1024).toFixed(2)} MB total).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
