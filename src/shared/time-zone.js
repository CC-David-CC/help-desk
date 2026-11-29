const formatters = new Map();

export function canonicalTimeZone(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /^[+-]/.test(value.trim())) return null;
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Encode wall-clock components as UTC solely for calendar math, never for elapsed time. */
export function reportClock(instant, timeZone) {
  if (!timeZone || !Number.isFinite(instant)) return instant;
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en', {
      timeZone, calendar: 'iso8601', numberingSystem: 'latn',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  let year, month, day, hour;
  for (const part of formatter.formatToParts(instant)) {
    switch (part.type) {
      case 'year': year = +part.value; break;
      case 'month': month = +part.value; break;
      case 'day': day = +part.value; break;
      case 'hour': hour = +part.value; break;
    }
  }
  return Date.UTC(year, month - 1, day, hour);
}
