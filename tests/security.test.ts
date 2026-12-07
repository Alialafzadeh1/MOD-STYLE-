import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import { parseCookieHeader } from '../src/middleware/auth.ts';
import { normalizeIranPhone } from '../src/lib/phone.ts';
import { SlidingWindowRateLimiter } from '../src/server/rateLimit.ts';
import {
  _resetHmacSecretForTests,
  buildClearSessionCookie,
  buildSessionCookie,
  getHmacSecret,
  hashOtpCode,
  isOriginAllowed,
  isSafeExternalUrl,
  isSafeImageUrl,
  isSafePublicWebhookUrl,
  isValidSessionTokenFormat,
  isValidTimeHHmm,
  parsePositiveIntId,
  validateUploadedImageBase64,
  verifyOtpHash,
  verifyTimingSafeSecret,
} from '../src/server/security.ts';

const savedEnv = {
  NODE_ENV: process.env.NODE_ENV,
  SESSION_SECRET: process.env.SESSION_SECRET,
  SQL_PASSWORD: process.env.SQL_PASSWORD,
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS,
  APP_URL: process.env.APP_URL,
};

afterEach(() => {
  process.env.NODE_ENV = savedEnv.NODE_ENV;
  if (savedEnv.SESSION_SECRET === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = savedEnv.SESSION_SECRET;
  if (savedEnv.SQL_PASSWORD === undefined) delete process.env.SQL_PASSWORD;
  else process.env.SQL_PASSWORD = savedEnv.SQL_PASSWORD;
  if (savedEnv.CORS_ALLOWED_ORIGINS === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
  else process.env.CORS_ALLOWED_ORIGINS = savedEnv.CORS_ALLOWED_ORIGINS;
  if (savedEnv.APP_URL === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = savedEnv.APP_URL;
  _resetHmacSecretForTests();
});

describe('HMAC & SESSION_SECRET hardening', () => {
  it('throws in production when SESSION_SECRET is missing (even if SQL_PASSWORD is set)', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.SESSION_SECRET;
    process.env.SQL_PASSWORD = 'a-very-long-database-password-that-must-not-be-reused-12345';
    _resetHmacSecretForTests();

    assert.throws(() => getHmacSecret(), /SESSION_SECRET environment variable is required/i);
  });

  it('throws in production for forbidden fallback or weak placeholder secrets', () => {
    process.env.NODE_ENV = 'production';
    const weakSecrets = [
      'mod-style-ephemeral-hmac-fallback',
      'change-me-to-a-long-random-secret',
      'short-secret',
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ];
    for (const secret of weakSecrets) {
      process.env.SESSION_SECRET = secret;
      _resetHmacSecretForTests();
      assert.throws(() => getHmacSecret(), /too weak|placeholder/i, `Expected rejection for ${secret}`);
    }
  });

  it('accepts strong high-entropy SESSION_SECRET in production', () => {
    process.env.NODE_ENV = 'production';
    const strong = crypto.randomBytes(32).toString('hex');
    process.env.SESSION_SECRET = strong;
    _resetHmacSecretForTests();

    assert.equal(getHmacSecret(), strong);
  });

  it('generates distinct random in-memory secrets in development when unset (never static fallback)', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.SESSION_SECRET;
    _resetHmacSecretForTests();
    const s1 = getHmacSecret();
    assert.ok(s1.length >= 64);
    assert.notEqual(s1, 'mod-style-ephemeral-hmac-fallback');

    _resetHmacSecretForTests();
    const s2 = getHmacSecret();
    assert.notEqual(s1, s2);
  });
});

describe('OTP hashing & timing-safe verification', () => {
  it('verifies matching OTP and rejects wrong code, phone mismatch, or malformed hash', () => {
    const strong = crypto.randomBytes(32).toString('hex');
    process.env.SESSION_SECRET = strong;
    _resetHmacSecretForTests();

    const hash = hashOtpCode('09123456789', '482913');
    assert.equal(verifyOtpHash('09123456789', '482913', hash), true);
    assert.equal(verifyOtpHash('09123456789', '482914', hash), false);
    assert.equal(verifyOtpHash('09120000000', '482913', hash), false);
    assert.equal(verifyOtpHash('09123456789', '482913', 'not-a-hex-hash'), false);
  });
});

describe('Session cookies & header parsing', () => {
  it('emits HttpOnly, Secure, SameSite=None, Partitioned for HTTPS', () => {
    const cookie = buildSessionCookie('modstyle_session', 'a'.repeat(64), 3600_000, {
      secure: true,
      domain: null,
    });
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('Secure'));
    assert.ok(cookie.includes('SameSite=None'));
    assert.ok(cookie.includes('Partitioned'));
    assert.ok(cookie.includes('Max-Age=3600'));
  });

  it('emits HttpOnly and SameSite=Lax for plain local HTTP', () => {
    const cookie = buildSessionCookie('modstyle_session', 'a'.repeat(64), 3600_000, {
      secure: false,
      domain: null,
    });
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('SameSite=Lax'));
    assert.ok(!cookie.includes('Secure'));
  });

  it('clears cookie with Max-Age=0', () => {
    const cleared = buildClearSessionCookie('modstyle_session', { secure: true, domain: null });
    assert.ok(cleared.includes('Max-Age=0'));
  });

  it('safely parses malformed percent-encoded cookies without throwing', () => {
    const parsed = parseCookieHeader('bad=%E0%A4%A; modstyle_session=abc123');
    assert.equal(parsed.modstyle_session, 'abc123');
    assert.equal(parsed.bad, '%E0%A4%A');
  });

  it('validates 64-hex session token format strictly', () => {
    assert.equal(isValidSessionTokenFormat('0123456789abcdef'.repeat(4)), true);
    assert.equal(isValidSessionTokenFormat('short'), false);
    assert.equal(isValidSessionTokenFormat('g'.repeat(64)), false);
  });
});

describe('Iranian phone normalization & input validators', () => {
  it('normalizes valid Iranian mobile formats including Persian digits', () => {
    assert.equal(normalizeIranPhone('09369165097'), '09369165097');
    assert.equal(normalizeIranPhone('+989369165097'), '09369165097');
    assert.equal(normalizeIranPhone('0098 936-916-5097'), '09369165097');
    assert.equal(normalizeIranPhone('۰۹۳۶۹۱۶۵۰۹۷'), '09369165097');
    assert.equal(normalizeIranPhone('08123456789'), null);
    assert.equal(normalizeIranPhone('12345'), null);
  });

  it('validates strict HH:mm times', () => {
    assert.equal(isValidTimeHHmm('16:00'), true);
    assert.equal(isValidTimeHHmm('21:30'), true);
    assert.equal(isValidTimeHHmm('24:00'), false);
    assert.equal(isValidTimeHHmm('99:99'), false);
    assert.equal(isValidTimeHHmm('16:60'), false);
  });

  it('parses positive integer IDs strictly', () => {
    assert.equal(parsePositiveIntId('42'), 42);
    assert.equal(parsePositiveIntId('0'), null);
    assert.equal(parsePositiveIntId('-5'), null);
    assert.equal(parsePositiveIntId('12abc'), null);
    assert.equal(parsePositiveIntId('1.5'), null);
  });
});

describe('URL, SSRF, CORS & uploaded image magic-byte validation', () => {
  it('blocks unsafe URL schemes and path traversal', () => {
    assert.equal(isSafeExternalUrl('https://instagram.com/modstyle'), true);
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('data:text/html,<script>alert(1)</script>'), false);

    assert.equal(isSafeImageUrl('/assets/images/cut.jpg'), true);
    assert.equal(isSafeImageUrl('//evil.com/x.jpg'), false);
    assert.equal(isSafeImageUrl('/assets/../../etc/passwd'), false);
    assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
  });

  it('blocks private, loopback, and metadata webhook URLs (SSRF)', () => {
    assert.equal(isSafePublicWebhookUrl('http://169.254.169.254/latest/meta-data/', false), false);
    assert.equal(isSafePublicWebhookUrl('http://127.0.0.1:8080/hook', false), false);
    assert.equal(isSafePublicWebhookUrl('http://localhost/hook', false), false);
    assert.equal(isSafePublicWebhookUrl('https://10.0.0.5/hook', true), false);
    assert.equal(isSafePublicWebhookUrl('https://192.168.1.1/hook', true), false);
    assert.equal(isSafePublicWebhookUrl('https://172.16.0.10/hook', true), false);
    assert.equal(isSafePublicWebhookUrl('http://sms.example.com/hook', true), false);
    assert.equal(isSafePublicWebhookUrl('https://sms.example.com/hook', true), true);
  });

  it('validates JPEG, PNG, and WebP magic bytes and rejects spoofed payloads', () => {
    const fakeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(32, 0x11),
    ]).toString('base64');
    assert.equal(validateUploadedImageBase64(fakeJpeg, 'image/jpeg').ok, true);

    const fakePng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32, 0x22),
    ]).toString('base64');
    assert.equal(validateUploadedImageBase64(fakePng, 'image/png').ok, true);

    const fakeWebp = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.alloc(24, 0x33),
    ]).toString('base64');
    assert.equal(validateUploadedImageBase64(fakeWebp, 'image/webp').ok, true);

    // Spoofed SVG/HTML pretending to be JPEG
    const spoofedHtml = Buffer.from('<svg onload=alert(1)>hello world</svg>').toString('base64');
    assert.equal(validateUploadedImageBase64(spoofedHtml, 'image/jpeg').ok, false);
    assert.equal(validateUploadedImageBase64(spoofedHtml, 'image/png').ok, false);
    assert.equal(validateUploadedImageBase64(spoofedHtml, 'image/webp').ok, false);

    // Oversized check
    assert.equal(validateUploadedImageBase64(fakeJpeg, 'image/jpeg', 16).ok, false);
  });

  it('enforces CORS origin allowlist including Android WebView origins', () => {
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://modstyle.ir';
    process.env.CORS_ALLOWED_ORIGINS = 'https://admin.modstyle.ir';

    assert.equal(isOriginAllowed('https://modstyle.ir', 'modstyle.ir'), true);
    assert.equal(isOriginAllowed('https://admin.modstyle.ir', 'modstyle.ir'), true);
    assert.equal(isOriginAllowed('https://localhost', 'modstyle.ir'), true);
    assert.equal(isOriginAllowed('capacitor://localhost', 'modstyle.ir'), true);
    assert.equal(isOriginAllowed('https://evil-phishing.example', 'modstyle.ir'), false);
  });
});

describe('SlidingWindowRateLimiter & timing-safe secret comparison', () => {
  it('blocks requests exceeding quota and resets after window passes', () => {
    const limiter = new SlidingWindowRateLimiter(60_000);
    try {
      const t0 = 1_000_000;
      assert.equal(limiter.check('otp:1.2.3.4', 3, 10_000, t0).allowed, true);
      assert.equal(limiter.check('otp:1.2.3.4', 3, 10_000, t0 + 100).allowed, true);
      assert.equal(limiter.check('otp:1.2.3.4', 3, 10_000, t0 + 200).allowed, true);

      const blocked = limiter.check('otp:1.2.3.4', 3, 10_000, t0 + 300);
      assert.equal(blocked.allowed, false);
      assert.ok(blocked.retryAfterSeconds >= 9);

      // After window expires, requests are allowed again
      const after = limiter.check('otp:1.2.3.4', 3, 10_000, t0 + 10_001);
      assert.equal(after.allowed, true);
    } finally {
      limiter.stop();
    }
  });

  it('compares cron secrets in constant time', () => {
    assert.equal(verifyTimingSafeSecret('abc123secret', 'abc123secret'), true);
    assert.equal(verifyTimingSafeSecret('abc123secret', 'abc123secreX'), false);
    assert.equal(verifyTimingSafeSecret('short', 'abc123secret'), false);
    assert.equal(verifyTimingSafeSecret('', ''), false);
  });
});
