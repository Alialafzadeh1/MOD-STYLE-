import { and, count, desc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { otpCodes } from '../db/schema.ts';
import { verifyOtpHash } from './security.ts';

export const OTP_TTL_MS = 2 * 60 * 1000; // 2 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_PHONE_HOURLY_LIMIT = 5;
export const OTP_GENERIC_INVALID_ERROR =
  'کد تایید نامعتبر یا منقضی شده است. لطفاً دوباره بررسی کنید یا کد جدید دریافت نمایید.';

export type OtpVerifyOutcome =
  | { ok: true; otpId: number; purpose: string }
  | {
      ok: false;
      statusCode: 400 | 429;
      reason: 'invalid_or_expired' | 'too_many_attempts';
      error: string;
    };

/**
 * Checks PostgreSQL-backed resend cooldown (60s) and per-phone hourly cap.
 */
export async function checkOtpRequestPolicy(phone: string): Promise<
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; error: string }
> {
  const now = Date.now();

  const [recent] = await db
    .select({ createdAt: otpCodes.createdAt })
    .from(otpCodes)
    .where(
      and(
        eq(otpCodes.phone, phone),
        gt(otpCodes.createdAt, new Date(now - OTP_RESEND_COOLDOWN_MS)),
      ),
    )
    .orderBy(desc(otpCodes.createdAt))
    .limit(1);

  if (recent) {
    const waitSec = Math.max(
      1,
      Math.ceil((recent.createdAt.getTime() + OTP_RESEND_COOLDOWN_MS - now) / 1000),
    );
    return {
      allowed: false,
      retryAfterSeconds: waitSec,
      error: `لطفاً ${waitSec} ثانیه دیگر برای ارسال مجدد کد صبر کنید.`,
    };
  }

  const oneHourAgo = new Date(now - 60 * 60 * 1000);
  const [hourlyRow] = await db
    .select({ total: count() })
    .from(otpCodes)
    .where(and(eq(otpCodes.phone, phone), gt(otpCodes.createdAt, oneHourAgo)));

  if ((hourlyRow?.total ?? 0) >= OTP_PHONE_HOURLY_LIMIT) {
    return {
      allowed: false,
      retryAfterSeconds: 600,
      error:
        'تعداد درخواست‌های کد تایید برای این شماره در ساعت گذشته به سقف مجاز رسیده است. لطفاً بعداً تلاش کنید.',
    };
  }

  return { allowed: true };
}

/**
 * Invalidates prior active OTPs for `phone` and stores the new OTP hash atomically.
 */
export async function storeNewOtpAtomic(input: {
  phone: string;
  codeHash: string;
  purpose: 'login' | 'link_phone' | 'admin_invite';
  expiresAt: Date;
}) {
  return await db.transaction(async (tx) => {
    const lockKey = `modstyle:otp:${input.phone}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const now = new Date();
    // Invalidate any previous unconsumed OTPs for this phone so old codes cannot be replayed
    await tx
      .update(otpCodes)
      .set({ consumedAt: now })
      .where(and(eq(otpCodes.phone, input.phone), isNull(otpCodes.consumedAt)));

    const [created] = await tx
      .insert(otpCodes)
      .values({
        phone: input.phone,
        codeHash: input.codeHash,
        purpose: input.purpose,
        expiresAt: input.expiresAt,
      })
      .returning();

    return created;
  });
}

/**
 * Atomically verifies and consumes a 6-digit OTP inside a PostgreSQL transaction
 * guarded by a per-phone advisory lock, row lock (`FOR UPDATE`), and conditional UPDATE.
 * - Two concurrent requests with the same valid code can NEVER both succeed.
 * - Failed attempts increment atomically (`attempts = attempts + 1`) and lock the OTP at max attempts.
 * - Generic error responses prevent account enumeration.
 */
export async function verifyAndConsumeOtpAtomic(
  phone: string,
  code: string,
): Promise<OtpVerifyOutcome> {
  return await db.transaction(async (tx) => {
    const lockKey = `modstyle:otp:${phone}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const now = new Date();
    const [latestOtp] = await tx
      .select()
      .from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), isNull(otpCodes.consumedAt)))
      .orderBy(desc(otpCodes.createdAt))
      .for('update')
      .limit(1);

    if (!latestOtp || latestOtp.expiresAt <= now) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_or_expired',
        error: OTP_GENERIC_INVALID_ERROR,
      };
    }

    if (latestOtp.attempts >= OTP_MAX_ATTEMPTS) {
      await tx
        .update(otpCodes)
        .set({ consumedAt: now })
        .where(and(eq(otpCodes.id, latestOtp.id), isNull(otpCodes.consumedAt)));
      return {
        ok: false,
        statusCode: 429,
        reason: 'too_many_attempts',
        error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً کد جدید دریافت کنید.',
      };
    }

    const valid = verifyOtpHash(phone, code, latestOtp.codeHash);
    if (!valid) {
      const [incremented] = await tx
        .update(otpCodes)
        .set({
          attempts: sql`${otpCodes.attempts} + 1`,
          consumedAt: sql`CASE WHEN ${otpCodes.attempts} + 1 >= ${OTP_MAX_ATTEMPTS} THEN ${now} ELSE ${otpCodes.consumedAt} END`,
        })
        .where(
          and(
            eq(otpCodes.id, latestOtp.id),
            isNull(otpCodes.consumedAt),
            lt(otpCodes.attempts, OTP_MAX_ATTEMPTS),
          ),
        )
        .returning({ attempts: otpCodes.attempts });

      const exhausted = !incremented || incremented.attempts >= OTP_MAX_ATTEMPTS;
      if (exhausted) {
        return {
          ok: false,
          statusCode: 429,
          reason: 'too_many_attempts',
          error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً کد جدید دریافت کنید.',
        };
      }

      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_or_expired',
        error: OTP_GENERIC_INVALID_ERROR,
      };
    }

    // Conditional atomic consume prevents replay under any concurrency level
    const [consumed] = await tx
      .update(otpCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(otpCodes.id, latestOtp.id),
          isNull(otpCodes.consumedAt),
          gt(otpCodes.expiresAt, now),
          lt(otpCodes.attempts, OTP_MAX_ATTEMPTS),
        ),
      )
      .returning({ id: otpCodes.id, purpose: otpCodes.purpose });

    if (!consumed) {
      return {
        ok: false,
        statusCode: 400,
        reason: 'invalid_or_expired',
        error: OTP_GENERIC_INVALID_ERROR,
      };
    }

    // Invalidate any other stale unconsumed OTPs for this phone
    await tx
      .update(otpCodes)
      .set({ consumedAt: now })
      .where(
        and(
          eq(otpCodes.phone, phone),
          ne(otpCodes.id, consumed.id),
          isNull(otpCodes.consumedAt),
        ),
      );

    return { ok: true, otpId: consumed.id, purpose: consumed.purpose };
  });
}
