const TZ = 'Africa/Kigali';
const locale = (english, french) =>
  (typeof localStorage !== 'undefined' && localStorage.getItem('campus-meals-language') === 'fr' ? french : english);

export const money = (n, currency = 'RWF') =>
  `${Number(n || 0).toLocaleString(locale('en-US', 'fr-FR'))} ${currency}`;

export const num = (n) => Number(n || 0).toLocaleString(locale('en-US', 'fr-FR'));

export function date(d) {
  if (!d) return '—';
  const iso = d.length === 10 ? `${d}T12:00:00+02:00` : d;
  return new Date(iso).toLocaleDateString(locale('en-GB', 'fr-FR'), { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ });
}

export function dateTime(d) {
  if (!d) return '—';
  return new Date(d).toLocaleString(locale('en-GB', 'fr-FR'), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

export function time(d) {
  if (!d) return '—';
  return new Date(d).toLocaleTimeString(locale('en-GB', 'fr-FR'), { hour: '2-digit', minute: '2-digit', timeZone: TZ });
}

/** Today's date in campus time, YYYY-MM-DD. */
export function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export const thisMonth = () => today().slice(0, 7);

export function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function monthLabel(m) {
  if (!m) return '';
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString(locale('en-GB', 'fr-FR'), { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export const titleCase = (s) => (s || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export const mealName = (m) => (m === 'LUNCH' ? 'Lunch' : m === 'DINNER' ? 'Dinner' : '—');

export const METHODS = { CASH: 'Cash', MOBILE_MONEY: 'Mobile money', BANK_TRANSFER: 'Bank transfer', CARD: 'Card' };
export const GENDERS = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other', PREFER_NOT_TO_SAY: 'Prefer not to say' };

export function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}
