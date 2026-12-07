const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function toEnglishDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
}

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

/**
 * Validates and normalizes Iranian mobile numbers.
 * Accepts: 09XXXXXXXXX, +989XXXXXXXXX, 00989XXXXXXXXX, 989XXXXXXXXX (with optional spaces/dashes and Persian digits).
 * Returns normalized 09XXXXXXXXX or null if invalid.
 */
export function normalizeIranPhone(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = toEnglishDigits(raw).replace(/[\s\-().]/g, '');

  if (/^09\d{9}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^\+989\d{9}$/.test(cleaned)) {
    return '0' + cleaned.slice(3);
  }
  if (/^00989\d{9}$/.test(cleaned)) {
    return '0' + cleaned.slice(4);
  }
  if (/^989\d{9}$/.test(cleaned)) {
    return '0' + cleaned.slice(2);
  }
  return null;
}

export function isValidIranPhone(raw: string): boolean {
  return normalizeIranPhone(raw) !== null;
}

export function formatPhoneDisplay(phone: string): string {
  const norm = normalizeIranPhone(phone) ?? phone;
  if (/^09\d{9}$/.test(norm)) {
    return toPersianDigits(`${norm.slice(0, 4)} ${norm.slice(4, 7)} ${norm.slice(7)}`);
  }
  return toPersianDigits(norm);
}

export function toE164IranPhone(phone: string): string {
  const norm = normalizeIranPhone(phone);
  if (!norm) return phone;
  return '+98' + norm.slice(1);
}
