'use strict';
// All meal rules run on the campus's local clock (default Africa/Kigali), never the server's.

const fmtCache = new Map();
function formatter(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }));
  }
  return fmtCache.get(tz);
}

/** Local calendar parts for a Date in a timezone. */
function localParts(date, tz) {
  const parts = Object.fromEntries(formatter(tz).formatToParts(date).map((p) => [p.type, p.value]));
  const d = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date: d,
    month: d.slice(0, 7),
    time: `${parts.hour}:${parts.minute}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromDate, toDate) {
  return Math.round((new Date(`${toDate}T00:00:00Z`) - new Date(`${fromDate}T00:00:00Z`)) / 86400000);
}

function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function monthRange(month) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}` };
}

function isValidDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())
    && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
}

module.exports = { localParts, toMinutes, addDays, daysBetween, monthLabel, monthRange, isValidDate };

/** Convert a campus-local date + HH:MM to a UTC Date. */
function localToUtc(dateStr, hhmm, tz) {
  const guess = new Date(`${dateStr}T${hhmm}:00Z`);
  const lp = localParts(guess, tz);
  const diff = new Date(`${lp.date}T${lp.time}:00Z`) - guess;
  return new Date(guess.getTime() - diff);
}
module.exports.localToUtc = localToUtc;
