import { and, eq, lte, or } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import { createPool, db } from '../db/index.ts';
import {
  admins,
  appointments,
  notificationJobs,
  notificationLogs,
  services,
  users,
} from '../db/schema.ts';
import {
  formatJalaliFull,
  tehranDateTimeToUtc,
  toPersianDigits,
} from '../lib/jalali.ts';
import { PRIMARY_OWNER_PHONE } from './security.ts';
import { sendSms } from './smsGateway.ts';

function getBookingLink(): string {
  const base = (process.env.APP_URL || '').replace(/\/+$/, '');
  return base ? `${base}/#booking` : 'modstyle.ir/#booking';
}

export async function enqueueBookingNotifications(
  appointmentId: number,
  mode: 'created' | 'rescheduled' = 'created',
) {
  try {
    const [appt] = await db
      .select()
      .from(appointments)
      .where(eq(appointments.id, appointmentId))
      .limit(1);
    if (!appt) return;

    const [service] = await db
      .select()
      .from(services)
      .where(eq(services.id, appt.serviceId))
      .limit(1);
    if (!service) return;

    const [customer] = await db
      .select()
      .from(users)
      .where(eq(users.id, appt.userId))
      .limit(1);

    const jalaliDate = formatJalaliFull(appt.appointmentDate);
    const timeFa = toPersianDigits(appt.startTime);
    const apptStartUtc = tehranDateTimeToUtc(appt.appointmentDate, appt.startTime);
    const now = new Date();
    const versionTag = `${appt.appointmentDate}_${appt.startTime}`;

    const jobsToInsert: Array<typeof notificationJobs.$inferInsert> = [];

    // A. Immediate customer confirmation or reschedule SMS
    if (customer?.smsNotificationsEnabled !== false && appt.customerPhone) {
      const custMsg =
        mode === 'rescheduled'
          ? `MOD STYLE | مد استایل\nنوبت شما با موفقیت تغییر یافت.\nخدمت: ${service.nameFa}\nتاریخ جدید: ${jalaliDate}\nساعت: ${timeFa}\nصندلی: ${toPersianDigits(appt.chairNumber)}\nکد رزرو: ${appt.bookingCode}`
          : `MOD STYLE | مد استایل\nرزرو نوبت شما با موفقیت تایید شد.\nخدمت: ${service.nameFa}\nتاریخ: ${jalaliDate}\nساعت: ${timeFa}\nصندلی: ${toPersianDigits(appt.chairNumber)}\nکد رزرو: ${appt.bookingCode}`;

      jobsToInsert.push({
        appointmentId: appt.id,
        recipientPhone: appt.customerPhone,
        recipientRole: 'customer',
        jobType: mode === 'rescheduled' ? 'reschedule' : 'booking_confirmation',
        dedupeKey: `appt:${appt.id}:${mode}:${versionTag}:customer`,
        message: custMsg,
        scheduledFor: now,
        status: 'pending',
      });
    }

    // B. Immediate admin notification SMS (Primary Owner + opted-in active admins)
    const activeAdmins = await db
      .select()
      .from(admins)
      .where(and(eq(admins.status, 'active'), eq(admins.receiveBookingSms, true)));

    const adminPhones = new Set<string>([PRIMARY_OWNER_PHONE]);
    for (const adm of activeAdmins) {
      if (adm.phone) adminPhones.add(adm.phone);
    }

    const adminHeader =
      mode === 'rescheduled' ? 'تغییر زمان نوبت' : 'رزرو نوبت جدید';
    const adminMsg = `MOD STYLE | ${adminHeader}\nمشتری: ${appt.customerName || 'مشتری'} (${appt.customerPhone})\nخدمت: ${service.nameFa}\nتاریخ: ${jalaliDate}\nساعت: ${timeFa} | صندلی ${toPersianDigits(appt.chairNumber)}\nکد: ${appt.bookingCode}`;

    for (const adminPhone of adminPhones) {
      jobsToInsert.push({
        appointmentId: appt.id,
        recipientPhone: adminPhone,
        recipientRole: 'admin',
        jobType: 'admin_new_booking',
        dedupeKey: `appt:${appt.id}:${mode}:${versionTag}:admin:${adminPhone}`,
        message: adminMsg,
        scheduledFor: now,
        status: 'pending',
      });
    }

    // C. 20-minute pre-appointment reminder SMS
    if (customer?.reminderEnabled !== false && appt.customerPhone) {
      const reminderAt = new Date(apptStartUtc.getTime() - 20 * 60 * 1000);
      if (reminderAt.getTime() > now.getTime()) {
        jobsToInsert.push({
          appointmentId: appt.id,
          recipientPhone: appt.customerPhone,
          recipientRole: 'customer',
          jobType: 'reminder_20m',
          dedupeKey: `appt:${appt.id}:reminder20m:${versionTag}`,
          message: `یادآوری نوبت MOD STYLE | مد استایل\n۲۰ دقیقه دیگر نوبت «${service.nameFa}» شما در ساعت ${timeFa} (صندلی ${toPersianDigits(appt.chairNumber)}) آغاز می‌شود. منتظر دیدار شما هستیم.`,
          scheduledFor: reminderAt,
          status: 'pending',
        });
      }
    }

    // D. Configurable follow-up SMS (e.g. 14 days after فید ریش)
    if (
      customer?.followUpEnabled !== false &&
      appt.customerPhone &&
      service.followUpDays &&
      service.followUpDays > 0
    ) {
      const followUpAt = new Date(
        apptStartUtc.getTime() + service.followUpDays * 24 * 60 * 60 * 1000,
      );
      const customText =
        service.followUpMessage?.trim() ||
        `وقت تمدید ${service.nameFa} رسیده! برای رزرو نوبت جدید وارد مد استایل شو.`;
      jobsToInsert.push({
        appointmentId: appt.id,
        recipientPhone: appt.customerPhone,
        recipientRole: 'customer',
        jobType: 'followup',
        dedupeKey: `appt:${appt.id}:followup:${versionTag}:${service.followUpDays}d`,
        message: `${customText}\nرزرو آنلاین: ${getBookingLink()}`,
        scheduledFor: followUpAt,
        status: 'pending',
      });
    }

    if (jobsToInsert.length > 0) {
      await db
        .insert(notificationJobs)
        .values(jobsToInsert)
        .onConflictDoNothing({ target: notificationJobs.dedupeKey });
    }

    // Dispatch immediate jobs right away (non-blocking for future scheduled jobs)
    await processDueNotifications(10);
  } catch (err) {
    console.error('Failed to enqueue booking notifications:', err);
  }
}

export async function cancelPendingAppointmentNotifications(
  appointmentId: number,
) {
  try {
    await db
      .update(notificationJobs)
      .set({
        status: 'cancelled',
        lastError: 'لغو خودکار به دلیل تغییر یا کنسل شدن نوبت',
      })
      .where(
        and(
          eq(notificationJobs.appointmentId, appointmentId),
          eq(notificationJobs.status, 'pending'),
          or(
            eq(notificationJobs.jobType, 'booking_confirmation'),
            eq(notificationJobs.jobType, 'reschedule'),
            eq(notificationJobs.jobType, 'reminder_20m'),
            eq(notificationJobs.jobType, 'followup'),
          ),
        ),
      );
  } catch (err) {
    console.error('Failed to cancel pending appointment notifications:', err);
  }
}

export async function enqueueCancellationNotification(appointmentId: number) {
  try {
    const [appt] = await db
      .select()
      .from(appointments)
      .where(eq(appointments.id, appointmentId))
      .limit(1);
    if (!appt) return;

    const [service] = await db
      .select()
      .from(services)
      .where(eq(services.id, appt.serviceId))
      .limit(1);

    const jalaliDate = formatJalaliFull(appt.appointmentDate);
    const timeFa = toPersianDigits(appt.startTime);
    const msg = `MOD STYLE | مد استایل\nنوبت «${service?.nameFa || 'خدمت'}» شما برای ${jalaliDate} ساعت ${timeFa} (کد ${appt.bookingCode}) لغو شد.`;

    await db
      .insert(notificationJobs)
      .values({
        appointmentId: appt.id,
        recipientPhone: appt.customerPhone,
        recipientRole: 'customer',
        jobType: 'cancellation',
        dedupeKey: `appt:${appt.id}:cancelled:${Date.now()}`,
        message: msg,
        scheduledFor: new Date(),
        status: 'pending',
      })
      .onConflictDoNothing({ target: notificationJobs.dedupeKey });

    await processDueNotifications(5);
  } catch (err) {
    console.error('Failed to enqueue cancellation SMS:', err);
  }
}

let isProcessingQueue = false;
let schedulerTimer: NodeJS.Timeout | null = null;
const WORKER_LOCK_KEY = 'modstyle:notifications:worker';
const MAX_RETRY_ATTEMPTS = 3;

function computeRetrySchedule(attemptNumber: number): Date {
  // Exponential backoff: 2 minutes after 1st failure, 10 minutes after 2nd failure
  const delayMs = attemptNumber === 1 ? 2 * 60 * 1000 : 10 * 60 * 1000;
  return new Date(Date.now() + delayMs);
}

export async function processDueNotifications(batchSize = 20): Promise<{
  processed: number;
  sent: number;
  failed: number;
  unconfigured: number;
}> {
  if (isProcessingQueue) {
    return { processed: 0, sent: 0, failed: 0, unconfigured: 0 };
  }
  isProcessingQueue = true;
  let processed = 0;
  let sent = 0;
  let failed = 0;
  let unconfigured = 0;
  let acquiredPgLock = false;
  let lockClient: PoolClient | null = null;
  let unlockError: Error | undefined;

  try {
    // Acquire cross-instance PostgreSQL session advisory lock on a DEDICATED PoolClient
    // so pg_advisory_unlock runs on the exact same connection (never orphaned on another pool client).
    lockClient = await createPool().connect();
    const lockRes = await lockClient.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
      [WORKER_LOCK_KEY],
    );
    acquiredPgLock = Boolean(lockRes.rows?.[0]?.locked);
    if (!acquiredPgLock) {
      return { processed: 0, sent: 0, failed: 0, unconfigured: 0 };
    }

    const now = new Date();
    const dueJobs = await db
      .select()
      .from(notificationJobs)
      .where(
        and(
          eq(notificationJobs.status, 'pending'),
          lte(notificationJobs.scheduledFor, now),
        ),
      )
      .limit(batchSize);

    for (const job of dueJobs) {
      // Skip sending reminder/followup if the parent appointment was cancelled
      if (
        job.appointmentId &&
        (job.jobType === 'reminder_20m' || job.jobType === 'followup')
      ) {
        const [appt] = await db
          .select({ status: appointments.status })
          .from(appointments)
          .where(eq(appointments.id, job.appointmentId))
          .limit(1);
        if (!appt || appt.status === 'cancelled') {
          await db
            .update(notificationJobs)
            .set({ status: 'cancelled' })
            .where(eq(notificationJobs.id, job.id));
          continue;
        }
      }

      processed++;
      const result = await sendSms(job.recipientPhone, job.message);

      if (result.ok) {
        sent++;
        await db
          .update(notificationJobs)
          .set({
            status: 'sent',
            attempts: job.attempts + 1,
            sentAt: new Date(),
            lastError: null,
          })
          .where(eq(notificationJobs.id, job.id));

        await db.insert(notificationLogs).values({
          jobId: job.id,
          appointmentId: job.appointmentId,
          recipientPhone: job.recipientPhone,
          provider: result.provider,
          jobType: job.jobType,
          message: job.message,
          status: 'sent',
          providerMessageId: result.messageId || null,
        });
      } else if (result.unconfigured) {
        unconfigured++;
        await db
          .update(notificationJobs)
          .set({
            status: 'skipped_no_gateway',
            attempts: job.attempts + 1,
            lastError: result.error || 'SMS gateway not configured',
          })
          .where(eq(notificationJobs.id, job.id));

        await db.insert(notificationLogs).values({
          jobId: job.id,
          appointmentId: job.appointmentId,
          recipientPhone: job.recipientPhone,
          provider: result.provider,
          jobType: job.jobType,
          message: job.message,
          status: 'unconfigured_gateway',
          errorMessage: result.error || 'SMS gateway not configured',
        });
      } else {
        failed++;
        const nextAttempts = job.attempts + 1;
        const exhausted = nextAttempts >= MAX_RETRY_ATTEMPTS;
        await db
          .update(notificationJobs)
          .set({
            status: exhausted ? 'failed' : 'pending',
            attempts: nextAttempts,
            scheduledFor: exhausted ? job.scheduledFor : computeRetrySchedule(nextAttempts),
            lastError: result.error || 'SMS send error',
          })
          .where(eq(notificationJobs.id, job.id));

        await db.insert(notificationLogs).values({
          jobId: job.id,
          appointmentId: job.appointmentId,
          recipientPhone: job.recipientPhone,
          provider: result.provider,
          jobType: job.jobType,
          message: job.message,
          status: 'failed',
          errorMessage: result.error || 'SMS send error',
        });
      }
    }
  } catch (err) {
    console.error('Error processing notification queue:', err);
  } finally {
    if (lockClient) {
      if (acquiredPgLock) {
        try {
          await lockClient.query(
            'SELECT pg_advisory_unlock(hashtext($1))',
            [WORKER_LOCK_KEY],
          );
        } catch (err) {
          // Destroy this client if unlock fails so PostgreSQL closes the session and frees the lock
          unlockError = err instanceof Error ? err : new Error('advisory unlock failed');
          console.error('Failed to release notification advisory lock:', err);
        }
      }
      lockClient.release(unlockError);
    }
    isProcessingQueue = false;
  }

  return { processed, sent, failed, unconfigured };
}

/**
 * Starts the persistent server-side notification scheduler.
 * Jobs live in PostgreSQL so server restarts never lose pending reminders or follow-ups.
 */
export function startNotificationScheduler(): void {
  if (schedulerTimer) return;
  const rawMs = Number(process.env.NOTIFICATION_POLL_INTERVAL_MS || 60_000);
  const intervalMs = Number.isFinite(rawMs) && rawMs >= 15_000 ? rawMs : 60_000;

  schedulerTimer = setInterval(() => {
    void processDueNotifications(25);
  }, intervalMs);
  schedulerTimer.unref();
}

export function stopNotificationScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
