import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { after, before, describe, it } from 'node:test';
import { eq, inArray } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import {
  appointments,
  notificationJobs,
  notificationLogs,
  otpCodes,
  services,
  users,
} from '../src/db/schema.ts';
import {
  BookingValidationError,
  createAppointmentTransactional,
  rescheduleAppointmentTransactional,
} from '../src/server/bookingEngine.ts';
import {
  cancelPendingAppointmentNotifications,
  enqueueBookingNotifications,
  processDueNotifications,
} from '../src/server/notifications.ts';
import {
  OTP_MAX_ATTEMPTS,
  storeNewOtpAtomic,
  verifyAndConsumeOtpAtomic,
} from '../src/server/otpService.ts';
import { hashOtpCode } from '../src/server/security.ts';

dotenv.config();

// Far-future dates to guarantee zero collision with real customer bookings:
// 2028-06-12 is a Monday (active working day), 2028-06-16 is a Friday (closed).
const TEST_OPEN_DATE = '2028-06-12';
const TEST_OPEN_DATE_2 = '2028-06-13';
const TEST_FRIDAY_DATE = '2028-06-16';
const RUN_TAG = crypto.randomBytes(3).toString('hex');

const createdUserIds: number[] = [];
const createdAppointmentIds: number[] = [];
const testPhones: string[] = [];
let dbAvailable = false;
let activeServiceId = 0;
let activeServiceDuration = 60;
let activeServicePrice: number | null = null;

function makeTestPhone(suffix: number): string {
  const digits = String(900000000 + Math.floor(Math.random() * 90000000) + suffix).slice(0, 9);
  const phone = `09${digits}`;
  testPhones.push(phone);
  return phone;
}

async function createSyntheticCustomer(label: string, suffix: number) {
  const phone = makeTestPhone(suffix);
  const [row] = await db
    .insert(users)
    .values({
      uid: `test:${RUN_TAG}:${label}:${suffix}`,
      phone,
      fullName: `تست ${label}`,
      role: 'customer',
    })
    .returning();
  createdUserIds.push(row.id);
  return row;
}

before(async () => {
  if (!process.env.SQL_HOST || !process.env.SQL_DB_NAME) {
    return;
  }
  try {
    const [svc] = await db
      .select()
      .from(services)
      .where(eq(services.isActive, true))
      .limit(1);
    if (svc) {
      activeServiceId = svc.id;
      activeServiceDuration = svc.durationMinutes;
      activeServicePrice = svc.priceToman;
      dbAvailable = true;
    }
  } catch (err) {
    console.warn('[integration-test] Skipping DB concurrency tests (DB unreachable):', err);
    dbAvailable = false;
  }
});

after(async () => {
  try {
    if (createdAppointmentIds.length > 0) {
      await db
        .delete(notificationLogs)
        .where(inArray(notificationLogs.appointmentId, createdAppointmentIds));
      await db
        .delete(notificationJobs)
        .where(inArray(notificationJobs.appointmentId, createdAppointmentIds));
      await db
        .delete(appointments)
        .where(inArray(appointments.id, createdAppointmentIds));
    }
    if (testPhones.length > 0) {
      await db.delete(otpCodes).where(inArray(otpCodes.phone, testPhones));
    }
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
  } finally {
    await createPool().end().catch(() => undefined);
  }
});

describe('PostgreSQL Atomic OTP Security (Integration)', () => {
  it('allows EXACTLY 1 verification under 6 concurrent identical valid OTP requests (no replay)', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const phone = makeTestPhone(1);
    const code = '739204';
    await storeNewOtpAtomic({
      phone,
      codeHash: hashOtpCode(phone, code),
      purpose: 'login',
      expiresAt: new Date(Date.now() + 120_000),
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, () => verifyAndConsumeOtpAtomic(phone, code)),
    );
    const successes = results.filter((r) => r.ok);
    const failures = results.filter((r) => !r.ok);

    assert.equal(successes.length, 1, 'Exactly one concurrent OTP verify must succeed');
    assert.equal(failures.length, 5, 'All remaining 5 replays must be rejected');

    // Follow-up sequential replay must also fail
    const replay = await verifyAndConsumeOtpAtomic(phone, code);
    assert.equal(replay.ok, false);
  });

  it('atomically increments failed attempts under concurrency and locks OTP at max attempts', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const phone = makeTestPhone(2);
    const validCode = '518293';
    const wrongCode = '000000';
    const stored = await storeNewOtpAtomic({
      phone,
      codeHash: hashOtpCode(phone, validCode),
      purpose: 'login',
      expiresAt: new Date(Date.now() + 120_000),
    });

    await Promise.all(
      Array.from({ length: 7 }, () => verifyAndConsumeOtpAtomic(phone, wrongCode)),
    );

    const [row] = await db
      .select()
      .from(otpCodes)
      .where(eq(otpCodes.id, stored.id))
      .limit(1);

    assert.equal(row.attempts, OTP_MAX_ATTEMPTS);
    assert.ok(row.consumedAt instanceof Date, 'Exhausted OTP must be invalidated immediately');

    // Even the real code must now fail
    const afterLock = await verifyAndConsumeOtpAtomic(phone, validCode);
    assert.equal(afterLock.ok, false);
  });

  it('rejects expired OTP codes', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const phone = makeTestPhone(3);
    const code = '654321';
    await storeNewOtpAtomic({
      phone,
      codeHash: hashOtpCode(phone, code),
      purpose: 'login',
      expiresAt: new Date(Date.now() - 5_000),
    });

    const res = await verifyAndConsumeOtpAtomic(phone, code);
    assert.equal(res.ok, false);
  });
});

describe('PostgreSQL Transactional Booking Concurrency (Integration)', () => {
  it('enforces 2-chair capacity strictly under 5 simultaneous bookings for the same slot', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const customers = await Promise.all(
      [10, 11, 12, 13, 14].map((n) => createSyntheticCustomer(`chair-${n}`, n)),
    );

    const outcomes = await Promise.allSettled(
      customers.map((cust) =>
        createAppointmentTransactional({
          userId: cust.id,
          serviceId: activeServiceId,
          customerName: cust.fullName,
          customerPhone: cust.phone!,
          appointmentDate: TEST_OPEN_DATE,
          startTime: '16:00',
        }),
      ),
    );

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');

    for (const f of fulfilled) {
      createdAppointmentIds.push(f.value.appointment.id);
    }

    assert.equal(fulfilled.length, 2, 'Exactly 2 chairs must be booked concurrently');
    assert.equal(rejected.length, 3, 'Remaining 3 concurrent requests must fail with 409');

    const chairs = fulfilled.map((f) => f.value.appointment.chairNumber).sort((a, b) => a - b);
    assert.deepEqual(chairs, [1, 2]);

    for (const r of rejected) {
      assert.ok(r.reason instanceof BookingValidationError);
      assert.equal(r.reason.statusCode, 409);
    }

    // Confirm server-side DB price snapshot & endTime calculation
    assert.equal(fulfilled[0].value.appointment.priceSnapshotToman, activeServicePrice);
    assert.equal(fulfilled[0].value.service.durationMinutes, activeServiceDuration);
  });

  it('prevents same customer from double-booking overlapping slot concurrently', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const cust = await createSyntheticCustomer('dup-user', 20);
    const outcomes = await Promise.allSettled(
      [1, 2, 3].map(() =>
        createAppointmentTransactional({
          userId: cust.id,
          serviceId: activeServiceId,
          customerName: cust.fullName,
          customerPhone: cust.phone!,
          appointmentDate: TEST_OPEN_DATE,
          startTime: '18:00',
        }),
      ),
    );

    const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
    const rejected = outcomes.filter((o) => o.status === 'rejected');
    for (const f of fulfilled) createdAppointmentIds.push(f.value.appointment.id);

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 2);
  });

  it('rejects Friday (closed day), out-of-hours slots, and malformed times', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const cust = await createSyntheticCustomer('rules', 30);

    await assert.rejects(
      () =>
        createAppointmentTransactional({
          userId: cust.id,
          serviceId: activeServiceId,
          customerName: cust.fullName,
          customerPhone: cust.phone!,
          appointmentDate: TEST_FRIDAY_DATE,
          startTime: '16:00',
        }),
      BookingValidationError,
    );

    for (const badTime of ['15:00', '22:00', '16:30', '99:99']) {
      await assert.rejects(
        () =>
          createAppointmentTransactional({
            userId: cust.id,
            serviceId: activeServiceId,
            customerName: cust.fullName,
            customerPhone: cust.phone!,
            appointmentDate: TEST_OPEN_DATE,
            startTime: badTime,
          }),
        BookingValidationError,
        `Expected rejection for time ${badTime}`,
      );
    }
  });

  it('prevents rescheduling into a customer own overlapping appointment and cancels prior pending notifications', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    const cust = await createSyntheticCustomer('resched', 40);
    const a1 = await createAppointmentTransactional({
      userId: cust.id,
      serviceId: activeServiceId,
      customerName: cust.fullName,
      customerPhone: cust.phone!,
      appointmentDate: TEST_OPEN_DATE_2,
      startTime: '16:00',
    });
    createdAppointmentIds.push(a1.appointment.id);

    const a2 = await createAppointmentTransactional({
      userId: cust.id,
      serviceId: activeServiceId,
      customerName: cust.fullName,
      customerPhone: cust.phone!,
      appointmentDate: TEST_OPEN_DATE_2,
      startTime: '19:00',
    });
    createdAppointmentIds.push(a2.appointment.id);

    // Moving a2 onto a1's slot (16:00) for same customer must fail with 409
    await assert.rejects(
      () =>
        rescheduleAppointmentTransactional({
          appointmentId: a2.appointment.id,
          requestingUserId: cust.id,
          isAdmin: false,
          newDate: TEST_OPEN_DATE_2,
          newStartTime: '16:00',
        }),
      (err: unknown) => err instanceof BookingValidationError && err.statusCode === 409,
    );

    // Notification deduplication + cancellation check
    await enqueueBookingNotifications(a1.appointment.id, 'created');
    await enqueueBookingNotifications(a1.appointment.id, 'created'); // duplicate call
    const jobsBefore = await db
      .select()
      .from(notificationJobs)
      .where(eq(notificationJobs.appointmentId, a1.appointment.id));

    const reminderJobs = jobsBefore.filter((j) => j.jobType === 'reminder_20m');
    assert.equal(reminderJobs.length, 1, 'Dedupe key must prevent duplicate 20m reminders');

    await cancelPendingAppointmentNotifications(a1.appointment.id);
    const jobsAfter = await db
      .select()
      .from(notificationJobs)
      .where(eq(notificationJobs.appointmentId, a1.appointment.id));
    const stillPendingReminders = jobsAfter.filter(
      (j) => j.jobType === 'reminder_20m' && j.status === 'pending',
    );
    assert.equal(stillPendingReminders.length, 0);
  });

  it('releases PostgreSQL session advisory lock cleanly on dedicated PoolClient after processDueNotifications', async (t) => {
    if (!dbAvailable) return t.skip('PostgreSQL database not available');

    await processDueNotifications(5);

    const checkClient = await createPool().connect();
    try {
      const res = await checkClient.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
        ['modstyle:notifications:worker'],
      );
      assert.equal(
        res.rows[0]?.locked,
        true,
        'Advisory lock must be fully released (not leaked on another pooled connection)',
      );
      await checkClient.query(
        'SELECT pg_advisory_unlock(hashtext($1))',
        ['modstyle:notifications:worker'],
      );
    } finally {
      checkClient.release();
    }
  });
});
