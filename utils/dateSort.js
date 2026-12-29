const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseTimeOffsetMs(timeStr) {
  const s = String(timeStr || '').trim();
  if (!s || s === '-' || s === '--') return 0;
  const m = s.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3] || 0);
  if (h > 23 || min > 59 || sec > 59) return 0;
  return (h * 3600 + min * 60 + sec) * 1000;
}

/**
 * Parses mixed HFA portal date strings ("2026-12-28", "21-Dec-2026",
 * "31-Jan-2023    17:37:55", "26/11/2026") + optional clock time into UTC-safe ms.
 */
export function parseChronologicalMs(dateStr, timeStr = '', fallbackCreatedAt = null) {
  const s = String(dateStr || '').trim();
  let dayMs = null;
  let embeddedTimeMs = 0;

  if (s) {
    // 1. YYYY-MM-DD (with optional time)
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}:\d{2}(?::\d{2})?))?/);
    if (iso) {
      dayMs = Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      if (iso[4]) embeddedTimeMs = parseTimeOffsetMs(iso[4]);
    }

    // 2. DD-MMM-YYYY or DD MMM YYYY (with optional whitespace + time, e.g. "31-Jan-2023    17:37:55")
    if (dayMs === null) {
      const dmyText = s.match(/^(\d{1,2})[-/\s]+([A-Za-z]{3,})[-/\s]+(\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/);
      if (dmyText) {
        const mon = MONTHS[dmyText[2].slice(0, 3).toLowerCase()];
        if (mon !== undefined) {
          dayMs = Date.UTC(Number(dmyText[3]), mon, Number(dmyText[1]));
          if (dmyText[4]) embeddedTimeMs = parseTimeOffsetMs(dmyText[4]);
        }
      }
    }

    // 3. DD/MM/YYYY (with optional time)
    if (dayMs === null) {
      const dmySlash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?))?/);
      if (dmySlash) {
        dayMs = Date.UTC(Number(dmySlash[3]), Number(dmySlash[2]) - 1, Number(dmySlash[1]));
        if (dmySlash[4]) embeddedTimeMs = parseTimeOffsetMs(dmySlash[4]);
      }
    }

    // 4. Generic Date.parse fallback
    if (dayMs === null) {
      const parsed = Date.parse(s);
      if (!Number.isNaN(parsed)) dayMs = parsed;
    }
  }

  if (dayMs !== null) {
    const explicitTimeMs = parseTimeOffsetMs(timeStr);
    return dayMs + (explicitTimeMs || embeddedTimeMs);
  }

  if (fallbackCreatedAt) {
    const createdMs = new Date(fallbackCreatedAt).getTime();
    if (!Number.isNaN(createdMs)) return createdMs;
  }

  return 0;
}

export function sortByNewestDate(items, getDate, getTime = null) {
  if (!Array.isArray(items) || items.length <= 1) return items || [];
  return [...items].sort((a, b) => {
    const tsA = parseChronologicalMs(getDate(a), getTime ? getTime(a) : '', a?.createdAt);
    const tsB = parseChronologicalMs(getDate(b), getTime ? getTime(b) : '', b?.createdAt);
    if (tsB !== tsA) return tsB - tsA;
    const cA = a?.createdAt ? new Date(a.createdAt).getTime() || 0 : 0;
    const cB = b?.createdAt ? new Date(b.createdAt).getTime() || 0 : 0;
    return cB - cA;
  });
}
