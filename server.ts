import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, asc, desc, eq, ilike, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  admins,
  appointments,
  auditLogs,
  blockedSlots,
  businessSettings,
  notificationJobs,
  notificationLogs,
  services,
  sessions,
  users,
  workingHours,
  type AdminPermissions,
} from './src/db/schema.ts';
import {
  SESSION_COOKIE_NAME,
  extractSessionToken,
  hashToken,
  requireAdmin,
  requireAuth,
  requirePermission,
  requirePrimaryOwner,
  type AuthRequest,
} from './src/middleware/auth.ts';
import { getTehranTodayIso, isValidIsoDate, timeToMinutes } from './src/lib/jalali.ts';
import { normalizeIranPhone, toEnglishDigits } from './src/lib/phone.ts';
import {
  BookingValidationError,
  createAppointmentTransactional,
  getDayAvailability,
  getSettingsAndHours,
  rescheduleAppointmentTransactional,
  writeAuditLog,
} from './src/server/bookingEngine.ts';
import { matchServicesMultimodal } from './src/server/embeddings.ts';
import {
  cancelPendingAppointmentNotifications,
  enqueueBookingNotifications,
  enqueueCancellationNotification,
  processDueNotifications,
  startNotificationScheduler,
} from './src/server/notifications.ts';
import {
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  checkOtpRequestPolicy,
  storeNewOtpAtomic,
  verifyAndConsumeOtpAtomic,
} from './src/server/otpService.ts';
import {
  acquireInFlightOtpLock,
  createIpRateLimitMiddleware,
  globalRateLimiter,
  releaseInFlightOtpLock,
} from './src/server/rateLimit.ts';
import {
  PRIMARY_OWNER_PHONE,
  buildClearSessionCookie,
  buildSessionCookie,
  generateSessionToken,
  hashOtpCode,
  initSecuritySecrets,
  isOriginAllowed,
  isRequestHttps,
  isSafeExternalUrl,
  isSafeImageUrl,
  isValidTimeHHmm,
  parsePositiveIntId,
  validateUploadedImageBase64,
  verifyTimingSafeSecret,
} from './src/server/security.ts';
import { getSmsGatewayStatus, sendOtpSms } from './src/server/smsGateway.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
const IS_PROD = process.env.NODE_ENV === 'production';

const adminPermissionsPatchSchema = z
  .object({
    manageServices: z.boolean().optional(),
    manageSchedule: z.boolean().optional(),
    manageBookings: z.boolean().optional(),
    manageSocial: z.boolean().optional(),
    viewReports: z.boolean().optional(),
    manageNotifications: z.boolean().optional(),
    // manageAdmins is accepted only as boolean and ALWAYS forced false for non-primary owners
    manageAdmins: z.boolean().optional(),
  })
  .strict();

function defaultPermissionsForRole(
  role: 'super_admin' | 'manager' | 'receptionist',
): AdminPermissions {
  if (role === 'super_admin') {
    return {
      manageServices: true,
      manageSchedule: true,
      manageBookings: true,
      manageSocial: true,
      manageAdmins: true,
      viewReports: true,
      manageNotifications: true,
    };
  }
  if (role === 'manager') {
    return {
      manageServices: true,
      manageSchedule: true,
      manageBookings: true,
      manageSocial: true,
      manageAdmins: false,
      viewReports: true,
      manageNotifications: true,
    };
  }
  return {
    manageServices: false,
    manageSchedule: false,
    manageBookings: true,
    manageSocial: false,
    manageAdmins: false,
    viewReports: false,
    manageNotifications: false,
  };
}

function setSessionCookie(req: express.Request, res: express.Response, token: string, maxAgeMs: number) {
  res.setHeader(
    'Set-Cookie',
    buildSessionCookie(SESSION_COOKIE_NAME, token, maxAgeMs, {
      secure: isRequestHttps(req),
    }),
  );
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  res.setHeader(
    'Set-Cookie',
    buildClearSessionCookie(SESSION_COOKIE_NAME, {
      secure: isRequestHttps(req),
    }),
  );
}

function startExpiredSessionCleanup(): void {
  const timer = setInterval(() => {
    db.delete(sessions)
      .where(lte(sessions.expiresAt, new Date()))
      .catch((err) => console.error('Expired session cleanup failed:', err));
  }, 6 * 60 * 60 * 1000); // every 6 hours
  timer.unref();
}

async function startServer() {
  // Fail fast in production if SESSION_SECRET is missing or weak
  initSecuritySecrets();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (avoid X-Frame-Options so iframe preview remains functional)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (IS_PROD && isRequestHttps(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Enforce HTTPS behind TLS-terminating reverse proxies in production
  if (IS_PROD && process.env.ENFORCE_HTTPS !== 'false') {
    app.use((req, res, next) => {
      const proto = String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (proto === 'http') {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const host = req.headers['x-forwarded-host'] || req.headers.host;
          if (typeof host === 'string' && host) {
            return res.redirect(301, `https://${host}${req.originalUrl}`);
          }
        }
        return res.status(403).json({ error: 'استفاده از ارتباط امن HTTPS الزامی است.' });
      }
      next();
    });
  }

  // Strict CORS allowlist (never wildcard on authenticated routes; supports web + Android WebView)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    res.setHeader('Vary', 'Origin');

    if (origin) {
      if (!isOriginAllowed(origin, reqHost)) {
        if (req.method === 'OPTIONS') {
          return res.status(403).end();
        }
        return res.status(403).json({ error: 'مبدأ درخواست (Origin) مجاز نیست.' });
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Cron-Secret',
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // CSRF defense for cookie-authenticated state-changing requests
  // (Bearer and Session header auth are immune to cookie CSRF and pass through)
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ') || authHeader.startsWith('Session ')) {
      return next();
    }
    const cookieHeader = req.headers.cookie || '';
    if (!cookieHeader.includes(`${SESSION_COOKIE_NAME}=`)) {
      return next();
    }

    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '');
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    const hasCustomHeader = Boolean(req.headers['x-requested-with']);

    if (origin) {
      if (isOriginAllowed(origin, reqHost)) return next();
      return res.status(403).json({ error: 'درخواست نامعتبر (بررسی امنیتی CSRF).' });
    }
    if (referer) {
      try {
        const refOrigin = new URL(referer).origin;
        if (isOriginAllowed(refOrigin, reqHost)) return next();
      } catch {
        return res.status(403).json({ error: 'درخواست نامعتبر (بررسی امنیتی CSRF).' });
      }
    }
    if (hasCustomHeader) {
      return next();
    }
    return res.status(403).json({ error: 'درخواست نامعتبر (بررسی امنیتی CSRF).' });
  });

  // Route-scoped larger JSON body limit ONLY for multimodal image matching
  const smartMatchJsonParser = express.json({ limit: '6mb' });
  const defaultJsonParser = express.json({ limit: '256kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/smart-match') {
      return smartMatchJsonParser(req, res, next);
    }
    return defaultJsonParser(req, res, next);
  });

  // Rate limiters for sensitive routes
  const otpRequestIpLimit = createIpRateLimitMiddleware({
    scope: 'otp_request',
    maxRequests: 10,
    windowMs: 15 * 60 * 1000,
  });
  const otpVerifyIpLimit = createIpRateLimitMiddleware({
    scope: 'otp_verify',
    maxRequests: 25,
    windowMs: 15 * 60 * 1000,
  });
  const smartMatchIpLimit = createIpRateLimitMiddleware({
    scope: 'smart_match',
    maxRequests: 20,
    windowMs: 10 * 60 * 1000,
  });
  const bookingMutationIpLimit = createIpRateLimitMiddleware({
    scope: 'booking_mutation',
    maxRequests: 25,
    windowMs: 10 * 60 * 1000,
  });

  // =========================================================================
  // PUBLIC ENDPOINTS
  // =========================================================================

  app.get('/api/public/bootstrap', async (_req, res) => {
    try {
      const [{ settings, hours }, activeServices] = await Promise.all([
        getSettingsAndHours(),
        db
          .select()
          .from(services)
          .where(eq(services.isActive, true))
          .orderBy(asc(services.sortOrder), asc(services.id)),
      ]);

      const smsStatus = getSmsGatewayStatus();
      res.json({
        settings,
        workingHours: hours,
        services: activeServices,
        todayIso: getTehranTodayIso(),
        smsGatewayConfigured: smsStatus.configured,
        smsGatewayProvider: smsStatus.provider,
      });
    } catch (err) {
      console.error('GET /api/public/bootstrap failed:', err);
      res.status(500).json({ error: 'خطا در بارگذاری اطلاعات سالن.' });
    }
  });

  app.get('/api/availability', async (req, res) => {
    try {
      const date = String(req.query.date || getTehranTodayIso());
      const serviceId = req.query.serviceId ? Number(req.query.serviceId) : undefined;
      const excludeId = req.query.excludeAppointmentId
        ? Number(req.query.excludeAppointmentId)
        : undefined;

      const data = await getDayAvailability(
        date,
        Number.isFinite(serviceId) ? serviceId : undefined,
        Number.isFinite(excludeId) ? excludeId : undefined,
      );
      res.json(data);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'خطا در بررسی زمان‌های آزاد.';
      res.status(400).json({ error: msg });
    }
  });

  // =========================================================================
  // SMART STYLE SEARCH & MATCH (gemini-embedding-2, server-side cosine sim)
  // =========================================================================

  const styleMatchSchema = z.object({
    queryText: z.string().max(500).optional(),
    imageBase64: z.string().max(6_500_000).optional(),
    imageMimeType: z
      .enum(['image/jpeg', 'image/png', 'image/webp'])
      .optional(),
  });

  app.post('/api/smart-match', smartMatchIpLimit, async (req, res) => {
    try {
      const parsed = styleMatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'ورودی جستجوی هوشمند نامعتبر است (حداکثر حجم تصویر ۴ مگابایت).',
        });
      }
      const { queryText, imageBase64, imageMimeType } = parsed.data;
      if (!queryText?.trim() && !imageBase64) {
        return res.status(400).json({
          error: 'لطفاً توضیح استایل مورد نظر یا یک تصویر نمونه ارسال کنید.',
        });
      }

      if (imageBase64) {
        if (!imageMimeType) {
          return res.status(400).json({
            error: 'نوع فایل تصویر (JPG، PNG یا WebP) مشخص نشده است.',
          });
        }
        const imgCheck = validateUploadedImageBase64(imageBase64, imageMimeType);
        if (!imgCheck.ok) {
          return res.status(400).json({ error: imgCheck.error });
        }
      }

      const activeServices = await db
        .select()
        .from(services)
        .where(eq(services.isActive, true))
        .orderBy(asc(services.sortOrder), asc(services.id));

      const results = await matchServicesMultimodal({
        queryText,
        imageBase64,
        imageMimeType,
        catalog: activeServices,
      });

      res.json({
        model: 'gemini-embedding-2',
        results,
      });
    } catch (err) {
      console.error('POST /api/smart-match failed:', err);
      const message =
        !IS_PROD && err instanceof Error
          ? err.message
          : 'خطا در اتصال به سرویس پیشنهاد هوشمند استایل.';
      res.status(502).json({ error: message });
    }
  });

  // =========================================================================
  // AUTHENTICATION (Real Iranian Phone OTP + Firebase Google Sign-In)
  // =========================================================================

  const otpRequestSchema = z.object({
    phone: z.string().trim().min(10).max(25),
    purpose: z.enum(['login', 'link_phone']).optional(),
  });

  app.post('/api/auth/otp/request', otpRequestIpLimit, async (req, res) => {
    let lockedPhone: string | null = null;
    try {
      const parsed = otpRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error:
            'شماره موبایل نامعتبر است. فرمت صحیح: 09XXXXXXXXX یا +989XXXXXXXXX',
        });
      }

      const purpose = parsed.data.purpose ?? 'login';
      const phone = normalizeIranPhone(parsed.data.phone);

      if (!phone) {
        return res.status(400).json({
          error:
            'شماره موبایل نامعتبر است. فرمت صحیح: 09XXXXXXXXX یا +989XXXXXXXXX',
        });
      }

      // Per-phone burst guard (in addition to PostgreSQL-backed cooldown & hourly cap)
      if (!acquireInFlightOtpLock(phone)) {
        return res.status(429).json({
          error: 'درخواست ارسال کد برای این شماره در حال پردازش است. لطفاً چند لحظه صبر کنید.',
          retryAfterSeconds: 5,
        });
      }
      lockedPhone = phone;

      const policy = await checkOtpRequestPolicy(phone);
      if (!policy.allowed) {
        res.setHeader('Retry-After', String(policy.retryAfterSeconds));
        return res.status(429).json({
          error: policy.error,
          retryAfterSeconds: policy.retryAfterSeconds,
        });
      }

      // Check real SMS gateway configuration before creating an OTP code
      const smsStatus = getSmsGatewayStatus();
      if (!smsStatus.configured) {
        return res.status(503).json({
          error:
            'درگاه پیامک ایران روی سرور پیکربندی نشده است و ارسال کد تایید واقعی غیرفعال است. مدیر سیستم باید SMS_GATEWAY_API_KEY را در Secrets تنظیم کند. برای ورود فوری می‌توانید از دکمه «ورود با حساب گوگل» استفاده کنید.',
          unconfiguredGateway: true,
          provider: smsStatus.provider,
        });
      }

      // crypto.randomInt upper bound is exclusive: [100000, 999999]
      const code = String(crypto.randomInt(100000, 1000000));
      const codeHash = hashOtpCode(phone, code);
      const expiresAt = new Date(Date.now() + OTP_TTL_MS);

      const sendResult = await sendOtpSms(phone, code);
      if (!sendResult.ok) {
        await db.insert(notificationLogs).values({
          recipientPhone: phone,
          provider: sendResult.provider,
          jobType: 'otp_login',
          message: '[OTP REDACTED]',
          status: sendResult.unconfigured ? 'unconfigured_gateway' : 'failed',
          errorMessage: sendResult.error || 'OTP SMS failed',
        });
        return res.status(502).json({
          error: sendResult.unconfigured
            ? sendResult.error
            : 'خطا در ارسال پیامک کد تایید. لطفاً مجدداً تلاش کنید.',
          unconfiguredGateway: Boolean(sendResult.unconfigured),
        });
      }

      // Atomically invalidate prior unused OTPs for this phone and save the new hash
      await storeNewOtpAtomic({
        phone,
        codeHash,
        purpose,
        expiresAt,
      });

      await db.insert(notificationLogs).values({
        recipientPhone: phone,
        provider: sendResult.provider,
        jobType: 'otp_login',
        message: '[OTP REDACTED]',
        status: 'sent',
        providerMessageId: sendResult.messageId || null,
      });

      res.json({
        ok: true,
        phone,
        expiresInSeconds: OTP_TTL_MS / 1000,
        cooldownSeconds: OTP_RESEND_COOLDOWN_MS / 1000,
      });
    } catch (err) {
      console.error('POST /api/auth/otp/request failed:', err);
      res.status(500).json({ error: 'خطای سرور در درخواست کد تایید.' });
    } finally {
      if (lockedPhone) {
        releaseInFlightOtpLock(lockedPhone);
      }
    }
  });

  const otpVerifySchema = z.object({
    phone: z.string().trim().min(10).max(25),
    code: z.string().trim().min(1).max(12),
    fullName: z.string().trim().max(80).optional(),
  });

  app.post('/api/auth/otp/verify', otpVerifyIpLimit, async (req, res) => {
    try {
      const parsed = otpVerifySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'شماره موبایل یا کد تایید نامعتبر است.' });
      }

      const phone = normalizeIranPhone(parsed.data.phone);
      const code = toEnglishDigits(parsed.data.code).trim();
      const fullName = parsed.data.fullName ? parsed.data.fullName.slice(0, 80) : '';

      if (!phone) {
        return res.status(400).json({ error: 'شماره موبایل نامعتبر است.' });
      }
      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: 'کد تایید باید ۶ رقم باشد.' });
      }

      // Per-phone brute-force sliding window guard
      const phoneLimit = globalRateLimiter.check(
        `otp_verify:phone:${phone}`,
        12,
        15 * 60 * 1000,
      );
      if (!phoneLimit.allowed) {
        res.setHeader('Retry-After', String(phoneLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد تلاش‌های ورود برای این شماره بیش از حد مجاز است. لطفاً بعداً تلاش کنید.',
          retryAfterSeconds: phoneLimit.retryAfterSeconds,
        });
      }

      // Atomic PostgreSQL transaction + advisory lock + conditional consume (prevents replay & race conditions)
      const outcome = await verifyAndConsumeOtpAtomic(phone, code);
      if (!outcome.ok) {
        return res.status(outcome.statusCode).json({ error: outcome.error });
      }

      const now = new Date();

      // Activate invited admin automatically upon verified phone ownership
      const [adminRow] = await db
        .select()
        .from(admins)
        .where(eq(admins.phone, phone))
        .limit(1);

      let effectiveRole: 'customer' | 'receptionist' | 'manager' | 'super_admin' =
        'customer';
      let isPrimaryOwner = false;
      if (adminRow && adminRow.status !== 'revoked') {
        if (adminRow.status === 'invited') {
          await db
            .update(admins)
            .set({ status: 'active', updatedAt: now })
            .where(eq(admins.id, adminRow.id));
        }
        effectiveRole = adminRow.role as typeof effectiveRole;
        isPrimaryOwner =
          adminRow.isPrimaryOwner === true &&
          adminRow.role === 'super_admin' &&
          adminRow.phone === PRIMARY_OWNER_PHONE;
      }

      // Prevent duplicate accounts using phone lookup / upsert
      let [userRow] = await db
        .select()
        .from(users)
        .where(eq(users.phone, phone))
        .limit(1);

      if (!userRow) {
        const [inserted] = await db
          .insert(users)
          .values({
            uid: `phone:${phone}`,
            phone,
            fullName: fullName || adminRow?.fullName || null,
            role: effectiveRole,
          })
          .onConflictDoUpdate({
            target: users.phone,
            set: {
              role: effectiveRole,
              updatedAt: now,
            },
          })
          .returning();
        userRow = inserted;
      } else {
        const [updated] = await db
          .update(users)
          .set({
            role: effectiveRole,
            ...(fullName && !userRow.fullName ? { fullName } : {}),
            updatedAt: now,
          })
          .where(eq(users.id, userRow.id))
          .returning();
        userRow = updated;
      }

      // Issue CSPRNG session token stored strictly hashed in PostgreSQL
      const rawToken = generateSessionToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await db.insert(sessions).values({
        tokenHash,
        userId: userRow.id,
        expiresAt,
      });

      setSessionCookie(req, res, rawToken, SESSION_TTL_MS);

      await writeAuditLog({
        actorPhone: phone,
        actorUid: userRow.uid,
        actorRole: effectiveRole,
        action: 'auth.otp_login',
        entityType: 'user',
        entityId: userRow.id,
      });

      res.json({
        ok: true,
        user: {
          id: userRow.id,
          uid: userRow.uid,
          phone: userRow.phone,
          email: userRow.email,
          fullName: userRow.fullName,
          role: effectiveRole,
          isPrimaryOwner,
          permissions:
            adminRow && adminRow.status !== 'revoked' ? adminRow.permissions : null,
          authProvider: 'phone_otp',
          smsNotificationsEnabled: userRow.smsNotificationsEnabled,
          reminderEnabled: userRow.reminderEnabled,
          followUpEnabled: userRow.followUpEnabled,
        },
      });
    } catch (err) {
      console.error('POST /api/auth/otp/verify failed:', err);
      res.status(500).json({ error: 'خطا در تایید کد ورود.' });
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const { token: rawToken } = extractSessionToken(req);
      if (rawToken) {
        await db
          .delete(sessions)
          .where(eq(sessions.tokenHash, hashToken(rawToken)));
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/auth/logout failed:', err);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  // Update customer profile, Iranian mobile number (for Google users), & notification prefs
  const profileSchema = z.object({
    fullName: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().optional(),
    smsNotificationsEnabled: z.boolean().optional(),
    reminderEnabled: z.boolean().optional(),
    followUpEnabled: z.boolean().optional(),
  });

  app.patch('/api/customer/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = profileSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'اطلاعات پروفایل نامعتبر است.' });
      }
      const user = req.authUser!;
      const updates: Partial<typeof users.$inferInsert> = {
        updatedAt: new Date(),
      };

      if (parsed.data.fullName !== undefined) {
        updates.fullName = parsed.data.fullName;
      }
      if (parsed.data.smsNotificationsEnabled !== undefined) {
        updates.smsNotificationsEnabled = parsed.data.smsNotificationsEnabled;
      }
      if (parsed.data.reminderEnabled !== undefined) {
        updates.reminderEnabled = parsed.data.reminderEnabled;
      }
      if (parsed.data.followUpEnabled !== undefined) {
        updates.followUpEnabled = parsed.data.followUpEnabled;
      }

      if (parsed.data.phone !== undefined && parsed.data.phone !== '') {
        const normalized = normalizeIranPhone(parsed.data.phone);
        if (!normalized) {
          return res.status(400).json({
            error: 'شماره موبایل نامعتبر است (مثال: 09123456789).',
          });
        }
        // Prevent non-OTP users from claiming a reserved administrator phone number
        const [reservedAdmin] = await db
          .select({ phone: admins.phone, email: admins.email, status: admins.status })
          .from(admins)
          .where(eq(admins.phone, normalized))
          .limit(1);
        if (
          reservedAdmin &&
          reservedAdmin.status !== 'revoked' &&
          user.phone !== normalized &&
          (!user.email || reservedAdmin.email?.toLowerCase() !== user.email.toLowerCase())
        ) {
          return res.status(409).json({
            error: 'این شماره موبایل برای حساب دیگری ثبت شده است.',
          });
        }
        // Prevent duplicate phone assignment across different accounts
        const [conflict] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phone, normalized))
          .limit(1);
        if (conflict && conflict.id !== user.id) {
          return res.status(409).json({
            error: 'این شماره موبایل قبلاً به حساب دیگری متصل شده است.',
          });
        }
        updates.phone = normalized;
      }

      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, user.id))
        .returning();

      res.json({
        user: {
          ...user,
          fullName: updated.fullName,
          phone: updated.phone,
          smsNotificationsEnabled: updated.smsNotificationsEnabled,
          reminderEnabled: updated.reminderEnabled,
          followUpEnabled: updated.followUpEnabled,
        },
      });
    } catch (err) {
      console.error('PATCH /api/customer/profile failed:', err);
      res.status(500).json({ error: 'خطا در به‌روزرسانی پروفایل.' });
    }
  });

  // =========================================================================
  // CUSTOMER APPOINTMENTS & BOOKING ENGINE
  // =========================================================================

  app.get('/api/appointments/mine', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      const rows = await db
        .select({
          id: appointments.id,
          bookingCode: appointments.bookingCode,
          serviceId: appointments.serviceId,
          serviceNameFa: services.nameFa,
          serviceNameEn: services.nameEn,
          serviceDuration: services.durationMinutes,
          serviceImage: services.imageUrl,
          customerName: appointments.customerName,
          customerPhone: appointments.customerPhone,
          appointmentDate: appointments.appointmentDate,
          startTime: appointments.startTime,
          endTime: appointments.endTime,
          chairNumber: appointments.chairNumber,
          status: appointments.status,
          priceSnapshotToman: appointments.priceSnapshotToman,
          notes: appointments.notes,
          cancelReason: appointments.cancelReason,
          createdAt: appointments.createdAt,
        })
        .from(appointments)
        .innerJoin(services, eq(appointments.serviceId, services.id))
        .where(eq(appointments.userId, user.id))
        .orderBy(desc(appointments.appointmentDate), desc(appointments.startTime));

      res.json({ appointments: rows, todayIso: getTehranTodayIso() });
    } catch (err) {
      console.error('GET /api/appointments/mine failed:', err);
      res.status(500).json({ error: 'خطا در دریافت لیست نوبت‌ها.' });
    }
  });

  const createApptSchema = z.object({
    serviceId: z.number().int().positive(),
    appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    customerName: z.string().trim().max(80).optional(),
    customerPhone: z.string().trim().optional(),
    notes: z.string().trim().max(300).optional(),
  });

  app.post('/api/appointments', bookingMutationIpLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = createApptSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'اطلاعات رزرو نوبت ناقص یا نامعتبر است.' });
      }
      const user = req.authUser!;
      const rawPhone = parsed.data.customerPhone || user.phone || '';
      const normalizedPhone = normalizeIranPhone(rawPhone);
      if (!normalizedPhone) {
        return res.status(400).json({
          error: 'برای ثبت نوبت و دریافت پیامک یادآوری، وارد کردن شماره موبایل معتبر ایرانی الزامی است.',
        });
      }

      const fullName = parsed.data.customerName || user.fullName || null;

      // Save phone/name to user profile if not set yet (checking uniqueness & reserved admin numbers)
      if (!user.phone || (!user.fullName && fullName)) {
        const [[conflict], [reservedAdmin]] = await Promise.all([
          db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.phone, normalizedPhone))
            .limit(1),
          db
            .select({ email: admins.email, status: admins.status })
            .from(admins)
            .where(eq(admins.phone, normalizedPhone))
            .limit(1),
        ]);
        const canAssignPhone =
          !user.phone &&
          (!conflict || conflict.id === user.id) &&
          (!reservedAdmin ||
            reservedAdmin.status === 'revoked' ||
            (Boolean(user.email) &&
              reservedAdmin.email?.toLowerCase() === user.email?.toLowerCase()));
        await db
          .update(users)
          .set({
            ...(canAssignPhone ? { phone: normalizedPhone } : {}),
            ...(!user.fullName && fullName ? { fullName } : {}),
            updatedAt: new Date(),
          })
          .where(eq(users.id, user.id));
      }

      const { appointment, service } = await createAppointmentTransactional({
        userId: user.id,
        serviceId: parsed.data.serviceId,
        customerName: fullName,
        customerPhone: normalizedPhone,
        appointmentDate: parsed.data.appointmentDate,
        startTime: parsed.data.startTime,
        notes: parsed.data.notes,
      });

      await writeAuditLog({
        actorPhone: normalizedPhone,
        actorUid: user.uid,
        actorRole: user.role,
        action: 'appointment.create',
        entityType: 'appointment',
        entityId: appointment.id,
        details: {
          bookingCode: appointment.bookingCode,
          service: service.nameFa,
          date: appointment.appointmentDate,
          startTime: appointment.startTime,
          chairNumber: appointment.chairNumber,
        },
      });

      // Queue confirmation, admin SMS, 20-min reminder, and service follow-up (e.g. 14d beard fade)
      await enqueueBookingNotifications(appointment.id, 'created');

      const smsStatus = getSmsGatewayStatus();
      res.status(201).json({
        appointment: {
          ...appointment,
          serviceNameFa: service.nameFa,
          serviceNameEn: service.nameEn,
        },
        smsDispatched: smsStatus.configured,
        smsNotice: smsStatus.configured
          ? 'پیامک تایید برای شما ارسال شد و یادآوری ۲۰ دقیقه قبل تنظیم گردید.'
          : 'نوبت شما با موفقیت در پایگاه‌داده ثبت شد و پیامک‌ها زمان‌بندی شدند (درگاه پیامک روی سرور هنوز پیکربندی نشده است).',
      });
    } catch (err) {
      if (err instanceof BookingValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error('POST /api/appointments failed:', err);
      res.status(500).json({ error: 'خطا در ثبت نوبت. لطفاً دوباره تلاش کنید.' });
    }
  });

  app.post('/api/appointments/:id/cancel', bookingMutationIpLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'شناسه نوبت نامعتبر است.' });
      }
      const user = req.authUser!;
      const isAdmin =
        user.role !== 'customer' &&
        (user.isPrimaryOwner || user.permissions?.manageBookings === true);
      const reason =
        typeof req.body?.reason === 'string'
          ? req.body.reason.trim().slice(0, 200)
          : null;

      const [appt] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.id, id))
        .limit(1);

      if (!appt) {
        return res.status(404).json({ error: 'نوبت یافت نشد.' });
      }
      if (!isAdmin && appt.userId !== user.id) {
        return res.status(403).json({ error: 'شما مجاز به لغو این نوبت نیستید.' });
      }
      if (appt.status === 'cancelled') {
        return res.status(400).json({ error: 'این نوبت قبلاً لغو شده است.' });
      }

      const [updated] = await db
        .update(appointments)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelReason: reason,
          updatedAt: new Date(),
        })
        .where(eq(appointments.id, id))
        .returning();

      await cancelPendingAppointmentNotifications(id);
      await enqueueCancellationNotification(id);

      await writeAuditLog({
        actorPhone: user.phone,
        actorUid: user.uid,
        actorRole: user.role,
        action: 'appointment.cancel',
        entityType: 'appointment',
        entityId: id,
        details: { bookingCode: appt.bookingCode, reason },
      });

      res.json({ appointment: updated });
    } catch (err) {
      console.error('POST /api/appointments/:id/cancel failed:', err);
      res.status(500).json({ error: 'خطا در لغو نوبت.' });
    }
  });

  app.post('/api/appointments/:id/reschedule', bookingMutationIpLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = parsePositiveIntId(req.params.id);
      if (!id) {
        return res.status(400).json({ error: 'شناسه نوبت نامعتبر است.' });
      }
      const newDate = String(req.body?.appointmentDate || '');
      const newStartTime = String(req.body?.startTime || '');
      const user = req.authUser!;
      const isAdmin =
        user.role !== 'customer' &&
        (user.isPrimaryOwner || user.permissions?.manageBookings === true);

      const { previous, updated } = await rescheduleAppointmentTransactional({
        appointmentId: id,
        requestingUserId: user.id,
        isAdmin,
        newDate,
        newStartTime,
      });

      await cancelPendingAppointmentNotifications(id);
      await enqueueBookingNotifications(id, 'rescheduled');

      await writeAuditLog({
        actorPhone: user.phone,
        actorUid: user.uid,
        actorRole: user.role,
        action: 'appointment.reschedule',
        entityType: 'appointment',
        entityId: id,
        details: {
          bookingCode: updated.bookingCode,
          from: `${previous.appointmentDate} ${previous.startTime}`,
          to: `${updated.appointmentDate} ${updated.startTime}`,
          chairNumber: updated.chairNumber,
        },
      });

      res.json({ appointment: updated });
    } catch (err) {
      if (err instanceof BookingValidationError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      console.error('POST /api/appointments/:id/reschedule failed:', err);
      res.status(500).json({ error: 'خطا در تغییر زمان نوبت.' });
    }
  });

  // =========================================================================
  // ADMIN & SUPER ADMIN ENDPOINTS (Strict Server-Side RBAC)
  // =========================================================================

  app.get('/api/admin/overview', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      const canViewReports =
        user.isPrimaryOwner || user.permissions?.viewReports === true;
      const todayIso = getTehranTodayIso();
      const allAppts = await db
        .select({
          id: appointments.id,
          bookingCode: appointments.bookingCode,
          appointmentDate: appointments.appointmentDate,
          startTime: appointments.startTime,
          endTime: appointments.endTime,
          chairNumber: appointments.chairNumber,
          status: appointments.status,
          customerName: appointments.customerName,
          customerPhone: appointments.customerPhone,
          priceSnapshotToman: appointments.priceSnapshotToman,
          notes: appointments.notes,
          cancelReason: appointments.cancelReason,
          serviceId: appointments.serviceId,
          serviceNameFa: services.nameFa,
          createdAt: appointments.createdAt,
        })
        .from(appointments)
        .innerJoin(services, eq(appointments.serviceId, services.id))
        .orderBy(desc(appointments.appointmentDate), asc(appointments.startTime))
        .limit(500);

      const todayCount = allAppts.filter(
        (a) => a.appointmentDate === todayIso && a.status !== 'cancelled',
      ).length;
      const upcomingCount = allAppts.filter(
        (a) => a.appointmentDate >= todayIso && a.status === 'confirmed',
      ).length;
      const completedCount = allAppts.filter((a) => a.status === 'completed').length;
      const cancelledCount = allAppts.filter((a) => a.status === 'cancelled').length;
      const totalRevenueToman = canViewReports
        ? allAppts
            .filter((a) => a.status === 'completed' && a.priceSnapshotToman)
            .reduce((acc, cur) => acc + (cur.priceSnapshotToman || 0), 0)
        : 0;

      // Breakdown by service
      const byServiceMap = new Map<string, number>();
      for (const a of allAppts) {
        if (a.status === 'cancelled') continue;
        byServiceMap.set(a.serviceNameFa, (byServiceMap.get(a.serviceNameFa) || 0) + 1);
      }
      const serviceBreakdown = canViewReports
        ? Array.from(byServiceMap.entries()).map(([nameFa, count]) => ({ nameFa, count }))
        : [];

      res.json({
        todayIso,
        stats: {
          total: allAppts.length,
          today: todayCount,
          upcoming: upcomingCount,
          completed: completedCount,
          cancelled: cancelledCount,
          totalRevenueToman,
        },
        serviceBreakdown,
        appointments: allAppts,
        smsGateway: getSmsGatewayStatus(),
      });
    } catch (err) {
      console.error('GET /api/admin/overview failed:', err);
      res.status(500).json({ error: 'خطا در بارگذاری داشبورد مدیریت.' });
    }
  });

  app.patch(
    '/api/admin/appointments/:id/status',
    requireAdmin,
    requirePermission('manageBookings'),
    async (req: AuthRequest, res) => {
      try {
        const id = parsePositiveIntId(req.params.id);
        if (!id) {
          return res.status(400).json({ error: 'شناسه نوبت نامعتبر است.' });
        }
        const status = String(req.body?.status || '');
        if (!['confirmed', 'completed', 'cancelled'].includes(status)) {
          return res.status(400).json({ error: 'وضعیت نامعتبر است.' });
        }

        const [updated] = await db
          .update(appointments)
          .set({
            status,
            ...(status === 'cancelled' ? { cancelledAt: new Date() } : {}),
            updatedAt: new Date(),
          })
          .where(eq(appointments.id, id))
          .returning();

        if (!updated) {
          return res.status(404).json({ error: 'نوبت یافت نشد.' });
        }

        if (status === 'cancelled') {
          await cancelPendingAppointmentNotifications(id);
          await enqueueCancellationNotification(id);
        }

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'admin.appointment_status',
          entityType: 'appointment',
          entityId: id,
          details: { status, bookingCode: updated.bookingCode },
        });

        res.json({ appointment: updated });
      } catch (err) {
        console.error('PATCH /api/admin/appointments/:id/status failed:', err);
        res.status(500).json({ error: 'خطا در تغییر وضعیت نوبت.' });
      }
    },
  );

  // Customer search (requires manageBookings or viewReports)
  app.get('/api/admin/customers', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      if (
        !user.isPrimaryOwner &&
        !user.permissions?.manageBookings &&
        !user.permissions?.viewReports
      ) {
        return res.status(403).json({
          error: 'دسترسی شما برای مشاهده فهرست مشتریان محدود شده است.',
        });
      }
      const q = String(req.query.q || '').trim().slice(0, 80);
      const qNorm = toEnglishDigits(q);

      const list = q
        ? await db
            .select()
            .from(users)
            .where(
              or(
                ilike(users.phone, `%${qNorm}%`),
                ilike(users.fullName, `%${q}%`),
                ilike(users.email, `%${q}%`),
              ),
            )
            .orderBy(desc(users.createdAt))
            .limit(100)
        : await db.select().from(users).orderBy(desc(users.createdAt)).limit(100);

      res.json({ customers: list });
    } catch (err) {
      console.error('GET /api/admin/customers failed:', err);
      res.status(500).json({ error: 'خطا در جستجوی مشتریان.' });
    }
  });

  // Services management
  app.get('/api/admin/services', requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select()
        .from(services)
        .orderBy(asc(services.sortOrder), asc(services.id));
      res.json({ services: list });
    } catch (err) {
      console.error('GET /api/admin/services failed:', err);
      res.status(500).json({ error: 'خطا در دریافت لیست خدمات.' });
    }
  });

  const serviceUpdateSchema = z.object({
    nameFa: z.string().trim().min(2).max(80).optional(),
    descriptionFa: z.string().trim().min(4).max(500).optional(),
    durationMinutes: z.number().int().min(15).max(240).optional(),
    priceToman: z.number().int().min(0).max(500_000_000).nullable().optional(),
    isActive: z.boolean().optional(),
    followUpDays: z.number().int().min(1).max(365).nullable().optional(),
    followUpMessage: z.string().trim().max(400).nullable().optional(),
    imageUrl: z.string().trim().max(500).nullable().optional(),
  });

  app.patch(
    '/api/admin/services/:id',
    requireAdmin,
    requirePermission('manageServices'),
    async (req: AuthRequest, res) => {
      try {
        const id = parsePositiveIntId(req.params.id);
        if (!id) {
          return res.status(400).json({ error: 'شناسه خدمت نامعتبر است.' });
        }
        const parsed = serviceUpdateSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ error: 'اطلاعات خدمت نامعتبر است.' });
        }
        if (parsed.data.imageUrl !== undefined && !isSafeImageUrl(parsed.data.imageUrl)) {
          return res.status(400).json({
            error: 'آدرس تصویر نامعتبر است. فقط مسیر نسبی معتبر یا لینک https/http مجاز است.',
          });
        }

        const [updated] = await db
          .update(services)
          .set({ ...parsed.data, updatedAt: new Date() })
          .where(eq(services.id, id))
          .returning();

        if (!updated) {
          return res.status(404).json({ error: 'خدمت یافت نشد.' });
        }

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'admin.service_update',
          entityType: 'service',
          entityId: id,
          details: parsed.data as Record<string, unknown>,
        });

        res.json({ service: updated });
      } catch (err) {
        console.error('PATCH /api/admin/services/:id failed:', err);
        res.status(500).json({ error: 'خطا در به‌روزرسانی خدمت.' });
      }
    },
  );

  // Business Settings & Social/Map Links
  const settingsSchema = z.object({
    chairCount: z.number().int().min(1).max(20).optional(),
    defaultDurationMinutes: z.number().int().min(15).max(240).optional(),
    instagramUrl: z.string().max(400).optional(),
    googleMapsUrl: z.string().max(500).optional(),
    neshanUrl: z.string().max(500).optional(),
    contactPhone: z.string().max(40).optional(),
    contactAddress: z.string().max(300).optional(),
  });

  app.patch('/api/admin/settings', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const user = req.authUser!;
      const parsed = settingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'اطلاعات تنظیمات نامعتبر است.' });
      }

      const d = parsed.data;
      const touchingSchedule =
        d.chairCount !== undefined || d.defaultDurationMinutes !== undefined;
      const touchingSocial =
        d.instagramUrl !== undefined ||
        d.googleMapsUrl !== undefined ||
        d.neshanUrl !== undefined ||
        d.contactPhone !== undefined ||
        d.contactAddress !== undefined;

      if (!touchingSchedule && !touchingSocial) {
        return res.status(400).json({ error: 'هیچ فیلدی برای به‌روزرسانی ارسال نشده است.' });
      }
      if (touchingSchedule && !user.isPrimaryOwner && !user.permissions?.manageSchedule) {
        return res.status(403).json({ error: 'عدم دسترسی به تغییر تنظیمات ظرفیت و زمان.' });
      }
      if (touchingSocial && !user.isPrimaryOwner && !user.permissions?.manageSocial) {
        return res.status(403).json({ error: 'عدم دسترسی به تغییر لینک‌های ارتباطی.' });
      }

      for (const urlField of [d.instagramUrl, d.googleMapsUrl, d.neshanUrl]) {
        if (urlField !== undefined && !isSafeExternalUrl(urlField)) {
          return res.status(400).json({
            error: 'فرمت لینک نامعتبر است. لینک باید با https:// یا http:// شروع شود.',
          });
        }
      }

      const [updated] = await db
        .update(businessSettings)
        .set({
          ...(d.chairCount !== undefined ? { chairCount: d.chairCount } : {}),
          ...(d.defaultDurationMinutes !== undefined
            ? { defaultDurationMinutes: d.defaultDurationMinutes }
            : {}),
          ...(d.instagramUrl !== undefined
            ? { instagramUrl: d.instagramUrl.trim() }
            : {}),
          ...(d.googleMapsUrl !== undefined
            ? { googleMapsUrl: d.googleMapsUrl.trim() }
            : {}),
          ...(d.neshanUrl !== undefined ? { neshanUrl: d.neshanUrl.trim() } : {}),
          ...(d.contactPhone !== undefined
            ? { contactPhone: d.contactPhone.trim() }
            : {}),
          ...(d.contactAddress !== undefined
            ? { contactAddress: d.contactAddress.trim() }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(businessSettings.key, 'default'))
        .returning();

      await writeAuditLog({
        actorPhone: user.phone,
        actorUid: user.uid,
        actorRole: user.role,
        action: 'admin.settings_update',
        entityType: 'business_settings',
        entityId: 'default',
        details: d as Record<string, unknown>,
      });

      res.json({ settings: updated });
    } catch (err) {
      console.error('PATCH /api/admin/settings failed:', err);
      res.status(500).json({ error: 'خطا در ذخیره تنظیمات.' });
    }
  });

  // Working Hours
  app.put(
    '/api/admin/working-hours',
    requireAdmin,
    requirePermission('manageSchedule'),
    async (req: AuthRequest, res) => {
      try {
        const schema = z.array(
          z.object({
            dayOfWeek: z.number().int().min(0).max(6),
            isClosed: z.boolean(),
            openTime: z.string().regex(/^\d{2}:\d{2}$/),
            closeTime: z.string().regex(/^\d{2}:\d{2}$/),
          }),
        );
        const parsed = schema.safeParse(req.body?.hours);
        if (!parsed.success) {
          return res.status(400).json({ error: 'ساعات کاری نامعتبر است.' });
        }

        for (const h of parsed.data) {
          if (!isValidTimeHHmm(h.openTime) || !isValidTimeHHmm(h.closeTime)) {
            return res.status(400).json({ error: 'فرمت ساعت کاری نامعتبر است (مثال: 16:00).' });
          }
          if (!h.isClosed && timeToMinutes(h.openTime) >= timeToMinutes(h.closeTime)) {
            return res.status(400).json({
              error: 'ساعت شروع باید کوچکتر از ساعت پایان باشد.',
            });
          }
        }

        for (const h of parsed.data) {
          await db
            .update(workingHours)
            .set({
              isClosed: h.isClosed,
              openTime: h.openTime,
              closeTime: h.closeTime,
            })
            .where(eq(workingHours.dayOfWeek, h.dayOfWeek));
        }

        const updated = await db
          .select()
          .from(workingHours)
          .orderBy(asc(workingHours.dayOfWeek));

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'admin.working_hours_update',
          entityType: 'working_hours',
        });

        res.json({ workingHours: updated });
      } catch (err) {
        console.error('PUT /api/admin/working-hours failed:', err);
        res.status(500).json({ error: 'خطا در به‌روزرسانی ساعات کاری.' });
      }
    },
  );

  // Blocked Slots & Holidays
  app.get('/api/admin/blocked-slots', requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select()
        .from(blockedSlots)
        .orderBy(desc(blockedSlots.blockDate), asc(blockedSlots.startTime))
        .limit(100);
      res.json({ blockedSlots: list });
    } catch (err) {
      console.error('GET /api/admin/blocked-slots failed:', err);
      res.status(500).json({ error: 'خطا در دریافت زمان‌های مسدود.' });
    }
  });

  app.post(
    '/api/admin/blocked-slots',
    requireAdmin,
    requirePermission('manageSchedule'),
    async (req: AuthRequest, res) => {
      try {
        const blockDate = String(req.body?.blockDate || '');
        if (!isValidIsoDate(blockDate)) {
          return res.status(400).json({ error: 'تاریخ نامعتبر است.' });
        }
        const isFullDay = Boolean(req.body?.isFullDay);
        const startTime = isFullDay ? null : String(req.body?.startTime || '') || null;
        const endTime = isFullDay ? null : String(req.body?.endTime || '') || null;
        if (!isFullDay) {
          if (!startTime || !isValidTimeHHmm(startTime)) {
            return res.status(400).json({ error: 'ساعت شروع مسدودسازی نامعتبر است.' });
          }
          if (endTime && (!isValidTimeHHmm(endTime) || timeToMinutes(endTime) <= timeToMinutes(startTime))) {
            return res.status(400).json({ error: 'ساعت پایان باید بعد از ساعت شروع باشد.' });
          }
        }
        const chairNumberRaw = req.body?.chairNumber;
        let chairNumber: number | null = null;
        if (chairNumberRaw !== undefined && chairNumberRaw !== null && chairNumberRaw !== '') {
          const parsedChair = Number(chairNumberRaw);
          if (!Number.isInteger(parsedChair) || parsedChair < 1 || parsedChair > 20) {
            return res.status(400).json({ error: 'شماره صندلی نامعتبر است.' });
          }
          chairNumber = parsedChair;
        }
        const reason =
          typeof req.body?.reason === 'string'
            ? req.body.reason.trim().slice(0, 150)
            : null;

        const [created] = await db
          .insert(blockedSlots)
          .values({
            blockDate,
            isFullDay,
            startTime,
            endTime,
            chairNumber,
            reason,
            createdByPhone: req.authUser!.phone,
          })
          .returning();

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'admin.block_slot',
          entityType: 'blocked_slots',
          entityId: created.id,
          details: { blockDate, isFullDay, startTime, chairNumber, reason },
        });

        res.status(201).json({ blockedSlot: created });
      } catch (err) {
        console.error('POST /api/admin/blocked-slots failed:', err);
        res.status(500).json({ error: 'خطا در ثبت مسدودسازی.' });
      }
    },
  );

  app.delete(
    '/api/admin/blocked-slots/:id',
    requireAdmin,
    requirePermission('manageSchedule'),
    async (req: AuthRequest, res) => {
      try {
        const id = parsePositiveIntId(req.params.id);
        if (!id) {
          return res.status(400).json({ error: 'شناسه مسدودسازی نامعتبر است.' });
        }
        const [deleted] = await db
          .delete(blockedSlots)
          .where(eq(blockedSlots.id, id))
          .returning();
        if (!deleted) {
          return res.status(404).json({ error: 'رکورد مسدودسازی یافت نشد.' });
        }
        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'admin.unblock_slot',
          entityType: 'blocked_slots',
          entityId: id,
          details: { blockDate: deleted.blockDate, startTime: deleted.startTime },
        });
        res.json({ ok: true });
      } catch (err) {
        console.error('DELETE /api/admin/blocked-slots/:id failed:', err);
        res.status(500).json({ error: 'خطا در حذف مسدودسازی.' });
      }
    },
  );

  // Notifications & Audit Logs
  app.get(
    '/api/admin/notifications',
    requireAdmin,
    requirePermission('manageNotifications'),
    async (_req, res) => {
      try {
        const [jobs, logs, audits] = await Promise.all([
          db
            .select()
            .from(notificationJobs)
            .orderBy(desc(notificationJobs.scheduledFor))
            .limit(100),
          db
            .select()
            .from(notificationLogs)
            .orderBy(desc(notificationLogs.createdAt))
            .limit(100),
          db
            .select()
            .from(auditLogs)
            .orderBy(desc(auditLogs.createdAt))
            .limit(80),
        ]);
        res.json({
          jobs,
          logs,
          audits,
          smsGateway: getSmsGatewayStatus(),
        });
      } catch (err) {
        console.error('GET /api/admin/notifications failed:', err);
        res.status(500).json({ error: 'خطا در دریافت گزارش اعلان‌ها.' });
      }
    },
  );

  app.post(
    '/api/admin/notifications/run',
    requireAdmin,
    requirePermission('manageNotifications'),
    async (_req, res) => {
      try {
        const summary = await processDueNotifications(50);
        res.json({ ok: true, summary });
      } catch (err) {
        console.error('POST /api/admin/notifications/run failed:', err);
        res.status(500).json({ error: 'خطا در پردازش صف پیامک‌ها.' });
      }
    },
  );

  // Protected internal cron trigger for external schedulers (e.g. Cloud Scheduler)
  app.post('/api/internal/notifications/process', async (req, res) => {
    const expectedSecret = (process.env.CRON_SECRET || '').trim();
    if (!expectedSecret) {
      return res.status(503).json({ error: 'CRON_SECRET روی سرور تنظیم نشده است.' });
    }
    const headerSecret = String(req.headers['x-cron-secret'] || '').trim();
    const bearer = String(req.headers.authorization || '').startsWith('Bearer ')
      ? String(req.headers.authorization).slice(7).trim()
      : '';
    const candidate = headerSecret || bearer;
    if (!verifyTimingSafeSecret(candidate, expectedSecret)) {
      return res.status(401).json({ error: 'توکن زمان‌بندی نامعتبر است.' });
    }
    try {
      const summary = await processDueNotifications(50);
      res.json({ ok: true, summary });
    } catch (err) {
      console.error('POST /api/internal/notifications/process failed:', err);
      res.status(500).json({ error: 'خطا در پردازش صف پیامک‌ها.' });
    }
  });

  // Primary Super Admin ONLY (09369165097): Administrator Management
  app.get(
    '/api/admin/admins',
    requireAdmin,
    requirePrimaryOwner,
    async (_req, res) => {
      try {
        const list = await db
          .select()
          .from(admins)
          .orderBy(desc(admins.isPrimaryOwner), asc(admins.id));
        res.json({ admins: list });
      } catch (err) {
        console.error('GET /api/admin/admins failed:', err);
        res.status(500).json({ error: 'خطا در دریافت لیست مدیران.' });
      }
    },
  );

  const createAdminSchema = z.object({
    phone: z.string().trim().min(10).max(25),
    role: z.enum(['super_admin', 'manager', 'receptionist']),
    fullName: z.string().trim().max(80).optional().nullable(),
    email: z.string().trim().email().max(160).optional().nullable().or(z.literal('')),
    receiveBookingSms: z.boolean().optional(),
    permissions: adminPermissionsPatchSchema.optional(),
  });

  app.post(
    '/api/admin/admins',
    requireAdmin,
    requirePrimaryOwner,
    async (req: AuthRequest, res) => {
      try {
        const parsed = createAdminSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ error: 'اطلاعات مدیر جدید نامعتبر است.' });
        }
        const phone = normalizeIranPhone(parsed.data.phone);
        if (!phone) {
          return res.status(400).json({ error: 'شماره موبایل ایرانی معتبر وارد کنید.' });
        }
        const { role } = parsed.data;
        const fullName = parsed.data.fullName ? parsed.data.fullName.trim().slice(0, 80) : null;
        const email =
          parsed.data.email && parsed.data.email.trim()
            ? parsed.data.email.trim().toLowerCase()
            : null;
        const receiveBookingSms = parsed.data.receiveBookingSms !== false;
        const permissions: AdminPermissions = {
          ...defaultPermissionsForRole(role),
          ...(parsed.data.permissions ?? {}),
          // Only primary owner (09369165097) can manage administrators
          manageAdmins: false,
        };

        const [existing] = await db
          .select()
          .from(admins)
          .where(eq(admins.phone, phone))
          .limit(1);

        if (existing && existing.status !== 'revoked') {
          return res.status(409).json({
            error: 'این شماره موبایل قبلاً به عنوان مدیر ثبت شده است.',
          });
        }

        const [saved] = existing
          ? await db
              .update(admins)
              .set({
                fullName,
                email,
                role,
                isPrimaryOwner: false,
                receiveBookingSms,
                permissions,
                status: 'invited',
                invitedByPhone: req.authUser!.phone || PRIMARY_OWNER_PHONE,
                updatedAt: new Date(),
              })
              .where(eq(admins.id, existing.id))
              .returning()
          : await db
              .insert(admins)
              .values({
                phone,
                fullName,
                email,
                role,
                isPrimaryOwner: false,
                receiveBookingSms,
                permissions,
                status: 'invited',
                invitedByPhone: req.authUser!.phone || PRIMARY_OWNER_PHONE,
              })
              .returning();

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'owner.admin_invite',
          entityType: 'admin',
          entityId: saved.id,
          details: { phone, role, receiveBookingSms, permissions },
        });

        res.status(201).json({ admin: saved });
      } catch (err) {
        console.error('POST /api/admin/admins failed:', err);
        res.status(500).json({ error: 'خطا در افزودن مدیر جدید.' });
      }
    },
  );

  const updateAdminSchema = z.object({
    role: z.enum(['super_admin', 'manager', 'receptionist']).optional(),
    fullName: z.string().trim().max(80).optional(),
    receiveBookingSms: z.boolean().optional(),
    permissions: adminPermissionsPatchSchema.optional(),
  });

  app.patch(
    '/api/admin/admins/:id',
    requireAdmin,
    requirePrimaryOwner,
    async (req: AuthRequest, res) => {
      try {
        const id = parsePositiveIntId(req.params.id);
        if (!id) {
          return res.status(400).json({ error: 'شناسه مدیر نامعتبر است.' });
        }
        const parsed = updateAdminSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ error: 'اطلاعات ویرایش مدیر نامعتبر است.' });
        }

        const [target] = await db
          .select()
          .from(admins)
          .where(eq(admins.id, id))
          .limit(1);

        if (!target) {
          return res.status(404).json({ error: 'مدیر یافت نشد.' });
        }
        const targetIsOwner = target.isPrimaryOwner || target.phone === PRIMARY_OWNER_PHONE;
        if (targetIsOwner && parsed.data.role && parsed.data.role !== 'super_admin') {
          return res.status(400).json({
            error: 'امکان کاهش سطح دسترسی مدیر ارشد اصلی (مالک) وجود ندارد.',
          });
        }

        const nextRole = parsed.data.role ?? target.role;
        const basePerms =
          parsed.data.role && parsed.data.role !== target.role && !parsed.data.permissions
            ? defaultPermissionsForRole(parsed.data.role)
            : target.permissions;

        const nextPerms: AdminPermissions = targetIsOwner
          ? defaultPermissionsForRole('super_admin')
          : {
              ...basePerms,
              ...(parsed.data.permissions ?? {}),
              manageAdmins: false,
            };

        const [updated] = await db
          .update(admins)
          .set({
            role: nextRole,
            permissions: nextPerms,
            ...(parsed.data.receiveBookingSms !== undefined
              ? { receiveBookingSms: parsed.data.receiveBookingSms }
              : {}),
            ...(parsed.data.fullName !== undefined
              ? { fullName: parsed.data.fullName.trim().slice(0, 80) }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(admins.id, id))
          .returning();

        // Keep users.role synchronized with admins.role
        if (nextRole !== target.role) {
          const userMatch = target.email
            ? or(eq(users.phone, target.phone), eq(users.email, target.email.toLowerCase()))
            : eq(users.phone, target.phone);
          await db
            .update(users)
            .set({ role: nextRole, updatedAt: new Date() })
            .where(userMatch);
        }

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'owner.admin_update',
          entityType: 'admin',
          entityId: id,
          details: {
            targetPhone: target.phone,
            previousRole: target.role,
            nextRole,
            receiveBookingSms: updated.receiveBookingSms,
          },
        });

        res.json({ admin: updated });
      } catch (err) {
        console.error('PATCH /api/admin/admins/:id failed:', err);
        res.status(500).json({ error: 'خطا در ویرایش مدیر.' });
      }
    },
  );

  app.delete(
    '/api/admin/admins/:id',
    requireAdmin,
    requirePrimaryOwner,
    async (req: AuthRequest, res) => {
      try {
        const id = parsePositiveIntId(req.params.id);
        if (!id) {
          return res.status(400).json({ error: 'شناسه مدیر نامعتبر است.' });
        }
        const [target] = await db
          .select()
          .from(admins)
          .where(eq(admins.id, id))
          .limit(1);

        if (!target) {
          return res.status(404).json({ error: 'مدیر یافت نشد.' });
        }
        if (target.isPrimaryOwner || target.phone === PRIMARY_OWNER_PHONE) {
          return res.status(400).json({
            error: `امکان حذف مدیر ارشد اصلی (${PRIMARY_OWNER_PHONE}) وجود ندارد.`,
          });
        }

        await db
          .update(admins)
          .set({ status: 'revoked', receiveBookingSms: false, updatedAt: new Date() })
          .where(eq(admins.id, id));

        // Demote user record role back to customer and revoke active OTP sessions immediately
        const userMatch = target.email
          ? or(eq(users.phone, target.phone), eq(users.email, target.email.toLowerCase()))
          : eq(users.phone, target.phone);
        const demotedUsers = await db
          .update(users)
          .set({ role: 'customer', updatedAt: new Date() })
          .where(userMatch)
          .returning({ id: users.id });

        for (const u of demotedUsers) {
          await db.delete(sessions).where(eq(sessions.userId, u.id));
        }

        await writeAuditLog({
          actorPhone: req.authUser!.phone,
          actorUid: req.authUser!.uid,
          actorRole: req.authUser!.role,
          action: 'owner.admin_revoke',
          entityType: 'admin',
          entityId: id,
          details: { phone: target.phone, previousRole: target.role },
        });

        res.json({ ok: true });
      } catch (err) {
        console.error('DELETE /api/admin/admins/:id failed:', err);
        res.status(500).json({ error: 'خطا در حذف مدیر.' });
      }
    },
  );

  // Return JSON 404 for unknown API paths (avoid falling through to SPA HTML)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر API مورد نظر یافت نشد.' });
  });

  // =========================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC DIST (PROD)
  // =========================================================================

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global error handler — never expose stack traces or raw internals in production
  app.use(
    (
      err: Error & { status?: number; type?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'فرمت JSON بدنه درخواست نامعتبر است.' });
      }
      if (err?.type === 'entity.too.large') {
        return res.status(413).json({ error: 'حجم داده ارسالی بیش از حد مجاز است.' });
      }
      console.error('Unhandled Express error:', IS_PROD ? err.message : err);
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
      return res.status(status).json({
        error: status >= 500 ? 'خطای داخلی سرور رخ داد.' : 'درخواست نامعتبر است.',
      });
    },
  );

  // Start server-side persistent notification scheduler & expired session cleanup
  startNotificationScheduler();
  startExpiredSessionCleanup();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MOD STYLE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
