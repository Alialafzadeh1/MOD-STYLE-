import { toEnglishDigits, toPersianDigits } from './phone.ts';

export const TEHRAN_TIMEZONE = 'Asia/Tehran';
// Iran permanently stays on IRST (UTC+03:30) since 2022 (no DST).
const TEHRAN_OFFSET_MINUTES = 210;

export function getTehranTodayIso(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TEHRAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now); // YYYY-MM-DD
}

export function getTehranNowTimeHHmm(now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TEHRAN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return fmt.format(now); // HH:mm
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Returns JS dayOfWeek (0=Sunday .. 5=Friday, 6=Saturday) for an ISO YYYY-MM-DD date.
 */
export function dayOfWeekFromIso(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Converts a Tehran local date (YYYY-MM-DD) + time (HH:mm) to a UTC Date instance.
 */
export function tehranDateTimeToUtc(dateStr: string, timeHHmm: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeHHmm.split(':').map(Number);
  const utcMs =
    Date.UTC(y, m - 1, d, hh, mm, 0, 0) - TEHRAN_OFFSET_MINUTES * 60 * 1000;
  return new Date(utcMs);
}

export function addDaysToIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatJalaliFull(dateStr: string): string {
  if (!isValidIsoDate(dateStr)) return dateStr;
  const dt = tehranDateTimeToUtc(dateStr, '12:00');
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(dt);
}

export function formatJalaliCard(dateStr: string): {
  weekday: string;
  day: string;
  month: string;
  year: string;
  isFriday: boolean;
} {
  const dt = tehranDateTimeToUtc(dateStr, '12:00');
  const weekday = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    weekday: 'long',
  }).format(dt);
  const day = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    day: 'numeric',
  }).format(dt);
  const month = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    month: 'long',
  }).format(dt);
  const year = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    year: 'numeric',
  }).format(dt);
  return {
    weekday,
    day,
    month,
    year,
    isFriday: dayOfWeekFromIso(dateStr) === 5,
  };
}

export function formatJalaliTimestamp(isoOrDate: string | Date): string {
  const dt = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: TEHRAN_TIMEZONE,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function getUpcomingTehranDates(count = 21): string[] {
  const today = getTehranTodayIso();
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    list.push(addDaysToIso(today, i));
  }
  return list;
}

export function formatPriceToman(price: number | null | undefined): string {
  if (price === null || price === undefined) {
    return 'تعیین نشده (تنظیم توسط مدیریت)';
  }
  const formatted = new Intl.NumberFormat('en-US').format(price);
  return `${toPersianDigits(formatted)} تومان`;
}

export function parseNumericInput(raw: string): number | null {
  const cleaned = toEnglishDigits(raw).replace(/[^\d]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export { toPersianDigits };
