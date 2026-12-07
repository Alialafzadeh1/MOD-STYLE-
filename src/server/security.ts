import crypto from 'crypto';
import type { Request } from 'express';

export const PRIMARY_OWNER_PHONE = '09369165097';
export const MIN_SESSION_SECRET_LENGTH = 32;

const FORBIDDEN_PLACEHOLDER_SECRETS = new Set([
  'mod-style-ephemeral-hmac-fallback',
  'change-me-to-a-long-random-secret',
  'changeme',
  'secret',
  'default',
  'password',
  'dev-secret',
  'my-secret-key',
  'replace-with-strong-secret',
]);

let cachedHmacSecret: string | null = null;
let warnedEphemeralSecret = false;

function isWeakOrPlaceholderSecret(secret: string): boolean {
  const normalized = secret.trim().toLowerCase();
  if (secret.trim().length < MIN_SESSION_SECRET_LENGTH) return true;
  if (FORBIDDEN_PLACEHOLDER_SECRETS.has(normalized)) return true;
  if (normalized.includes('change-me') || normalized.includes('replace-with')) return true;
  // Reject trivial repeated-character strings (low entropy)
  const uniqueChars = new Set(secret.trim()).size;
  if (uniqueChars < 10) return true;
  return false;
}

/**
 * Resolves the HMAC secret used for low-entropy secrets (e.g. 6-digit OTP hashes).
 * - Production: REQUIRES a high-entropy `SESSION_SECRET` (>= 32 chars). Throws if missing or weak.
 * - Never falls back to `SQL_PASSWORD` or any hardcoded/static literal.
 * - Development/Test: Uses `SESSION_SECRET` when valid, otherwise generates a per-process CSPRNG key in memory.
 */
export function getHmacSecret(): string {
  if (cachedHmacSecret) return cachedHmacSecret;

  const envSecret = (process.env.SESSION_SECRET || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (envSecret) {
    if (isWeakOrPlaceholderSecret(envSecret)) {
      if (isProd) {
        throw new Error(
          `FATAL: SESSION_SECRET is too weak or uses a placeholder value. ` +
            `Provide a cryptographically random secret of at least ${MIN_SESSION_SECRET_LENGTH} characters (e.g. \`openssl rand -hex 32\`).`,
        );
      }
      if (!warnedEphemeralSecret) {
        warnedEphemeralSecret = true;
        console.warn(
          '[security] SESSION_SECRET in development is weak or placeholder; using a random per-process in-memory key instead.',
        );
      }
      cachedHmacSecret = crypto.randomBytes(32).toString('hex');
      return cachedHmacSecret;
    }

    cachedHmacSecret = envSecret;
    return cachedHmacSecret;
  }

  if (isProd) {
    throw new Error(
      `FATAL: SESSION_SECRET environment variable is required in production. ` +
        `Generate one with \`openssl rand -hex 32\` and set it in server environment variables.`,
    );
  }

  if (!warnedEphemeralSecret) {
    warnedEphemeralSecret = true;
    console.warn(
      '[security] SESSION_SECRET is not set in development; generated a random per-process in-memory key (OTPs will invalidate on restart).',
    );
  }
  cachedHmacSecret = crypto.randomBytes(32).toString('hex');
  return cachedHmacSecret;
}

/**
 * Call once during server startup to fail fast in production if SESSION_SECRET is missing or weak.
 */
export function initSecuritySecrets(): void {
  getHmacSecret();
}

/**
 * Resets cached secret (for automated tests only).
 */
export function _resetHmacSecretForTests(): void {
  cachedHmacSecret = null;
  warnedEphemeralSecret = false;
}

export function hashOtpCode(phone: string, code: string): string {
  return crypto
    .createHmac('sha256', getHmacSecret())
    .update(`otp:v1:${phone}:${code}`)
    .digest('hex');
}

export function verifyOtpHash(phone: string, code: string, storedHash: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(storedHash)) return false;
  const candidate = Buffer.from(hashOtpCode(phone, code), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function isValidSessionTokenFormat(token: string | undefined): token is string {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

export function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  return process.env.NODE_ENV === 'production';
}

function getValidatedCookieDomain(): string | null {
  const raw = (process.env.SESSION_COOKIE_DOMAIN || '').trim();
  if (!raw) return null;
  // Allow standard DNS hostnames only (optional leading dot)
  if (!/^\.?[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(raw)) {
    return null;
  }
  return raw;
}

export function buildSessionCookie(
  cookieName: string,
  token: string,
  maxAgeMs: number,
  options: { secure: boolean; domain?: string | null },
): string {
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`,
  ];
  const domain = options.domain !== undefined ? options.domain : getValidatedCookieDomain();
  if (domain) {
    parts.push(`Domain=${domain}`);
  }
  if (options.secure) {
    // SameSite=None; Secure; Partitioned supports both first-party browsers,
    // Android WebView over HTTPS, and AI Studio preview iframes.
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(
  cookieName: string,
  options: { secure: boolean; domain?: string | null },
): string {
  return buildSessionCookie(cookieName, '', 0, options);
}

export function isValidTimeHHmm(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(raw);
}

export function parsePositiveIntId(raw: string | string[] | undefined): number | null {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (!str || !/^\d+$/.test(str)) return null;
  const num = Number(str);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 2_147_483_647) return null;
  return num;
}

export function isSafeExternalUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeImageUrl(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  // Allow safe relative static paths (no protocol-relative //, no traversal)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.includes('..')) {
    return true;
  }
  return isSafeExternalUrl(trimmed);
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv4 private / link-local / loopback / CGNAT ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true; // link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  // IPv6 loopback / link-local / unique-local
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
    return true;
  }
  return false;
}

/**
 * SSRF guard for operator-configured outbound webhook URLs.
 */
export function isSafePublicWebhookUrl(
  raw: string,
  requireHttps = process.env.NODE_ENV === 'production',
): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (requireHttps) {
      if (parsed.protocol !== 'https:') return false;
    } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (parsed.username || parsed.password) return false;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export const MAX_UPLOAD_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

/**
 * Validates base64-encoded image uploads by verifying strict encoding,
 * decoded byte size, and actual file magic bytes against declared MIME type.
 */
export function validateUploadedImageBase64(
  base64: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  maxBytes = MAX_UPLOAD_IMAGE_BYTES,
): { ok: true; byteLength: number } | { ok: false; error: string } {
  const cleaned = base64.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return { ok: false, error: 'فرمت رمزنگاری تصویر نامعتبر است.' };
  }

  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const estimatedBytes = (cleaned.length * 3) / 4 - padding;
  if (estimatedBytes <= 12) {
    return { ok: false, error: 'فایل تصویر خالی یا خراب است.' };
  }
  if (estimatedBytes > maxBytes) {
    return { ok: false, error: 'حداکثر حجم مجاز تصویر ۴ مگابایت است.' };
  }

  // Decode the first 24 base64 chars (18 bytes) to inspect magic header cheaply
  const header = Buffer.from(cleaned.slice(0, 24), 'base64');

  if (mimeType === 'image/jpeg') {
    if (header.length < 3 || header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) {
      return { ok: false, error: 'محتوای فایل با فرمت JPEG مطابقت ندارد.' };
    }
  } else if (mimeType === 'image/png') {
    const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (header.length < 8 || !pngSig.every((b, i) => header[i] === b)) {
      return { ok: false, error: 'محتوای فایل با فرمت PNG مطابقت ندارد.' };
    }
  } else if (mimeType === 'image/webp') {
    if (
      header.length < 12 ||
      header.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      header.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      return { ok: false, error: 'محتوای فایل با فرمت WebP مطابقت ندارد.' };
    }
  }

  return { ok: true, byteLength: estimatedBytes };
}

/**
 * Returns normalized allowed origins for CORS and CSRF validation.
 * Includes APP_URL, CORS_ALLOWED_ORIGINS, and Capacitor Android WebView origins.
 */
export function getAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>([
    // Capacitor Android WebView standard origins
    'https://localhost',
    'capacitor://localhost',
  ]);

  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:3000');
    allowed.add('http://127.0.0.1:3000');
    allowed.add('http://localhost');
  }

  const candidates = [
    process.env.APP_URL || '',
    ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
  ];

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // ignore invalid origin entries
    }
  }

  return allowed;
}

export function isOriginAllowed(origin: string | undefined, requestHost: string | undefined): boolean {
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  // Allow exact same-host requests (handles reverse proxies / Cloud Run preview URLs)
  if (requestHost && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    const cleanHost = requestHost.split(',')[0].trim().toLowerCase();
    if (parsed.host.toLowerCase() === cleanHost) {
      return true;
    }
  }

  // Non-special schemes (e.g. capacitor://localhost) yield parsed.origin === 'null' in WHATWG URL
  const normalizedOrigin =
    parsed.origin && parsed.origin !== 'null'
      ? parsed.origin
      : `${parsed.protocol}//${parsed.host}`.toLowerCase();

  return getAllowedCorsOrigins().has(normalizedOrigin);
}

export function verifyTimingSafeSecret(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}
