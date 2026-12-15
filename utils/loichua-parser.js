// Shared HTML parser for https://loichuahomnay.vn/
// Runs identically in Node.js (GitHub Actions daily sync) and Browser (optional live refresh).

const NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', ndash: '–', mdash: '—', hellip: '…', bull: '•',
  Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å',
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å',
  Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
  egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï',
  igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
  Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö',
  ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö',
  Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü',
  Yacute: 'Ý', yacute: 'ý', yuml: 'ÿ',
  Ccedil: 'Ç', ccedil: 'ç', Ntilde: 'Ñ', ntilde: 'ñ',
  laquo: '«', raquo: '»', copy: '©', reg: '®', deg: '°',
};

export function decodeHtmlEntities(str) {
  if (!str) return '';
  const decodeOnce = (s) =>
    s
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
      })
      .replace(/&([a-zA-Z]+);/g, (full, name) => (name in NAMED_ENTITIES ? NAMED_ENTITIES[name] : full));
  return decodeOnce(decodeOnce(str));
}

export function extractDailyLinksFromHome(html) {
  const seen = new Map();
  const re = /href=["']((?:https?:\/\/loichuahomnay\.vn)?\/loi-chua-ngay-(\d{2})(\d{2})(\d{4})[^"']*)["']/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href = m[1];
    const dd = m[2];
    const mm = m[3];
    const yyyy = m[4];
    const dateIso = `${yyyy}-${mm}-${dd}`;
    if (href.startsWith('/')) href = `https://loichuahomnay.vn${href}`;
    else if (href.startsWith('http://')) href = href.replace('http://', 'https://');
    if (!seen.has(dateIso)) {
      seen.set(dateIso, { dateIso, url: href });
    }
  }
  return Array.from(seen.values()).sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

function extractCtmaBlock(html) {
  const startRe = /<div\b[^>]*class=["'][^"']*\bctma\b[^"']*["'][^>]*>/i;
  const match = startRe.exec(html);
  if (!match) return '';

  const contentStart = match.index + match[0].length;
  const tagRe = /<\/?div\b[^>]*>/gi;
  tagRe.lastIndex = contentStart;
  let depth = 1;
  let endIndex = html.length;
  let t;
  while ((t = tagRe.exec(html)) !== null) {
    if (t[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) {
        endIndex = t.index;
        break;
      }
    } else {
      depth += 1;
    }
  }
  let block = html.slice(contentStart, endIndex);
  // Extra guard if markup inside article had unbalanced divs
  for (const stop of ['Bài Liên Quan', 'Cùng Chuyên Mục', 'fb-comments', 'tags-post']) {
    const idx = block.indexOf(stop);
    if (idx > 200) block = block.slice(0, idx);
  }
  return block;
}

const PROMO_LINE_RE = /(\(Xem Ngay\)|Lần Hạt Mân Côi Hôm Nay|Các Ngày Lễ Trọng Công Giáo|Lời Chúa Mỗi Ngày\s*-\s*Bài Đọc|Xem thêm\s*:|loichuahomnay\.vn|Đọc Kinh Mân Côi Hôm Nay|Kinh Lòng Chúa Thương Xót.*Xem Ngay|Bài Đọc Hôm Nay\s*$|Tin Mừng Hôm Nay\s*$|Suy Niệm Hôm Nay\s*$)/i;

function htmlToCleanLines(blockHtml) {
  const stripped = blockHtml
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<ins\b[\s\S]*?<\/ins>/gi, '')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, '')
    .replace(/<blockquote[^>]*>\s*<h2[^>]*>(?:Bài Đọc Hôm Nay|Tin Mừng Hôm Nay|Suy Niệm Hôm Nay)\s*<\/h2>\s*<\/blockquote>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const decoded = decodeHtmlEntities(stripped);
  const rawLines = decoded.split(/\r?\n/);
  const lines = [];
  for (const raw of rawLines) {
    const line = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (PROMO_LINE_RE.test(line)) continue;
    // Skip duplicate consecutive identical lines
    if (lines.length && lines[lines.length - 1] === line) continue;
    lines.push(line);
  }
  return lines;
}

function classifyHeading(line, { inReflections, hasGospel }) {
  if (/^(\d+\.\s*)?SUY NIỆM\b/i.test(line) && line.length < 150) {
    return { kind: 'reflection', key: 'reflection' };
  }
  // Never re-classify commentary prose inside reflections as Scripture readings/Gospel
  if (inReflections || line.length >= 95) return null;

  if (/^BÀI ĐỌC\s*(I{1,2}|1|2)\s*($|[:–-]|\(|\s+[1-3]?[A-ZĐ][a-zà-ỹ]{0,4}\s*\d)/i.test(line)) return { kind: 'reading', key: 'bd' };
  if (/^ĐÁP CA\s*($|[:–-]|\(|\s*Tv\s*\d)/i.test(line)) return { kind: 'reading', key: 'dapca' };
  if (/^(TUNG HÔ TIN MỪNG|ALLELUIA|CÂU XƯỚNG TRƯỚC TIN MỪNG)\s*($|[:–-]|\(|\s+[1-3]?[A-ZĐ][a-zà-ỹ]{0,4}\s*\d)/i.test(line)) return { kind: 'reading', key: 'alleluia' };
  if (!hasGospel && /^(TIN MỪNG|PHÚC ÂM)\s*($|[:–-]|\(|\s*(Mt|Mc|Lc|Ga)\s*\d)/i.test(line)) return { kind: 'gospel', key: 'gospel' };
  return null;
}

export function parseDailyArticleHtml(html, { dateIso, sourceUrl }) {
  const titleMatch =
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html) ||
    /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) ||
    /<title>([\s\S]*?)<\/title>/i.exec(html);

  const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() : `Lời Chúa ngày ${dateIso}`;

  const ctma = extractCtmaBlock(html);
  const lines = ctma ? htmlToCleanLines(ctma) : [];

  const leadLines = [];
  const readings = [];
  let gospel = null;
  const reflections = [];

  let currentBucket = null; // { kind, heading, paragraphs }

  for (const line of lines) {
    const cls = classifyHeading(line, {
      inReflections: reflections.length > 0,
      hasGospel: Boolean(gospel),
    });
    if (cls) {
      const section = { heading: line, paragraphs: [] };
      if (cls.kind === 'reading') {
        readings.push(section);
      } else if (cls.kind === 'gospel') {
        gospel = section;
      } else if (cls.kind === 'reflection') {
        reflections.push(section);
      }
      currentBucket = section;
      continue;
    }

    if (!currentBucket) {
      // Collect opening verse quote before Bài Đọc I
      if (leadLines.length < 6 && line.length < 280) {
        leadLines.push(line);
      }
    } else {
      currentBucket.paragraphs.push(line);
    }
  }

  // Fallback if an article placed reflections inside gospel after "Đó là Lời Chúa."
  if (reflections.length === 0 && gospel && gospel.paragraphs.length > 6) {
    const endIdx = gospel.paragraphs.findIndex((p) => /^Đó là Lời Chúa\.?$/i.test(p));
    if (endIdx !== -1 && endIdx < gospel.paragraphs.length - 1) {
      const tail = gospel.paragraphs.splice(endIdx + 1);
      reflections.push({ heading: 'Suy Niệm Lời Chúa', paragraphs: tail });
    }
  }

  // Build concise subtitle from article title
  const shortTitle = rawTitle
    .replace(/^Lời Chúa Ngày\s*\d{1,2}\/\d{1,2}\/\d{4}\s*[:–-]?\s*/i, '')
    .trim();

  return {
    dateIso,
    title: rawTitle,
    shortTitle: shortTitle || rawTitle,
    sourceUrl,
    sourceName: 'loichuahomnay.vn',
    fetchedAt: new Date().toISOString(),
    leadQuote: leadLines.join(' ').trim(),
    readings,
    gospel,
    reflections,
  };
}
