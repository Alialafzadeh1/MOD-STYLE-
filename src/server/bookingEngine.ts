import crypto from 'crypto';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  appointments,
  auditLogs,
  blockedSlots,
  businessSettings,
  services,
  workingHours,
} from '../db/schema.ts';
import {
  dayOfWeekFromIso,
  getTehranNowTimeHHmm,
  getTehranTodayIso,
  isValidIsoDate,
  minutesToTime,
  timeToMinutes,
} from '../lib/jalali.ts';
import { isValidTimeHHmm } from './security.ts';

export interface SlotAvailability {
  startTime: string;
  endTime: string;
  totalChairs: number;
  bookedChairs: number[];
  blockedChairs: number[];
  availableChairs: number[];
  remainingCapacity: number;
  isAvailable: boolean;
  reason?: string;
}

export interface DayAvailabilityResponse {
  date: string;
  isClosed: boolean;
  closedReason?: string;
  openTime: string;
  closeTime: string;
  chairCount: number;
  durationMinutes: number;
  slots: SlotAvailability[];
}

export async function writeAuditLog(entry: {
  actorPhone?: string | null;
  actorUid?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      actorPhone: entry.actorPhone ?? null,
      actorUid: entry.actorUid ?? null,
      actorRole: entry.actorRole ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId:
        entry.entityId !== undefined && entry.entityId !== null
          ? String(entry.entityId)
          : null,
      details: entry.details ?? null,
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

export async function getSettingsAndHours() {
  try {
    const [settingsRow] = await db
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.key, 'default'))
      .limit(1);

    const hours = await db
      .select()
      .from(workingHours)
      .orderBy(asc(workingHours.dayOfWeek));

    const settings = settingsRow ?? {
      id: 0,
      key: 'default',
      shopNameEn: 'MOD STYLE',
      shopNameFa: 'مد استایل',
      chairCount: 2,
      defaultDurationMinutes: 60,
      timezone: 'Asia/Tehran',
      instagramUrl: '',
      googleMapsUrl: '',
      neshanUrl: '',
      contactPhone: '',
      contactAddress: '',
      updatedAt: new Date(),
    };

    return { settings, hours };
  } catch (err) {
    console.error('Database query failed in getSettingsAndHours:', err);
    throw new Error('خطا در دریافت تنظیمات سالن.', { cause: err });
  }
}

function generateBookingCode(): string {
  const num = crypto.randomInt(100000, 1000000);
  return `MS-${num}`;
}

export async function getDayAvailability(
  date: string,
  serviceId?: number,
  excludeAppointmentId?: number,
): Promise<DayAvailabilityResponse> {
  if (!isValidIsoDate(date)) {
    throw new Error('فرمت تاریخ انتخاب‌شده نامعتبر است.');
  }

  try {
    const { settings, hours } = await getSettingsAndHours();
    let duration = settings.defaultDurationMinutes || 60;

    if (serviceId) {
      const [svc] = await db
        .select({
          durationMinutes: services.durationMinutes,
          isActive: services.isActive,
        })
        .from(services)
        .where(eq(services.id, serviceId))
        .limit(1);
      if (svc && svc.durationMinutes > 0) {
        duration = svc.durationMinutes;
      }
    }

    const dow = dayOfWeekFromIso(date);
    const dayRule = hours.find((h) => h.dayOfWeek === dow) ?? {
      dayOfWeek: dow,
      dayNameFa: dow === 5 ? 'جمعه' : '',
      isClosed: dow === 5,
      openTime: '16:00',
      closeTime: '22:00',
    };

    const todayIso = getTehranTodayIso();
    if (date < todayIso) {
      return {
        date,
        isClosed: true,
        closedReason: 'امکان رزرو برای تاریخ‌های گذشته وجود ندارد.',
        openTime: dayRule.openTime,
        closeTime: dayRule.closeTime,
        chairCount: settings.chairCount,
        durationMinutes: duration,
        slots: [],
      };
    }

    if (dayRule.isClosed) {
      return {
        date,
        isClosed: true,
        closedReason:
          dow === 5
            ? 'جمعه‌ها سالن مد استایل تعطیل است.'
            : `روز ${dayRule.dayNameFa} سالن تعطیل می‌باشد.`,
        openTime: dayRule.openTime,
        closeTime: dayRule.closeTime,
        chairCount: settings.chairCount,
        durationMinutes: duration,
        slots: [],
      };
    }

    const dayBlocks = await db
      .select()
      .from(blockedSlots)
      .where(eq(blockedSlots.blockDate, date));

    const fullDayBlock = dayBlocks.find((b) => b.isFullDay && !b.chairNumber);
    if (fullDayBlock) {
      return {
        date,
        isClosed: true,
        closedReason: fullDayBlock.reason || 'این روز توسط مدیریت تعطیل اعلام شده است.',
        openTime: dayRule.openTime,
        closeTime: dayRule.closeTime,
        chairCount: settings.chairCount,
        durationMinutes: duration,
        slots: [],
      };
    }

    const activeAppts = await db
      .select({
        id: appointments.id,
        startTime: appointments.startTime,
        endTime: appointments.endTime,
        chairNumber: appointments.chairNumber,
        status: appointments.status,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.appointmentDate, date),
          ne(appointments.status, 'cancelled'),
          ...(excludeAppointmentId
            ? [ne(appointments.id, excludeAppointmentId)]
            : []),
        ),
      );

    const openMin = timeToMinutes(dayRule.openTime);
    const closeMin = timeToMinutes(dayRule.closeTime);
    const nowTimeMin =
      date === todayIso ? timeToMinutes(getTehranNowTimeHHmm()) : -1;
    const chairCount = Math.max(1, settings.chairCount || 2);

    const slots: SlotAvailability[] = [];
    for (let start = openMin; start + duration <= closeMin; start += duration) {
      const end = start + duration;
      const startTime = minutesToTime(start);
      const endTime = minutesToTime(end);

      const isPast = date === todayIso && start <= nowTimeMin;

      const bookedChairSet = new Set<number>();
      for (const a of activeAppts) {
        const aStart = timeToMinutes(a.startTime);
        const aEnd = timeToMinutes(a.endTime);
        // Overlap check
        if (aStart < end && aEnd > start) {
          bookedChairSet.add(a.chairNumber);
        }
      }

      const blockedChairSet = new Set<number>();
      for (const b of dayBlocks) {
        let overlaps = false;
        if (b.isFullDay) {
          overlaps = true;
        } else if (b.startTime) {
          const bStart = timeToMinutes(b.startTime);
          const bEnd = b.endTime ? timeToMinutes(b.endTime) : bStart + duration;
          if (bStart < end && bEnd > start) overlaps = true;
        }
        if (overlaps) {
          if (b.chairNumber) {
            blockedChairSet.add(b.chairNumber);
          } else {
            for (let c = 1; c <= chairCount; c++) blockedChairSet.add(c);
          }
        }
      }

      const availableChairs: number[] = [];
      for (let c = 1; c <= chairCount; c++) {
        if (!bookedChairSet.has(c) && !blockedChairSet.has(c)) {
          availableChairs.push(c);
        }
      }

      let reason: string | undefined;
      if (isPast) reason = 'زمان گذشته';
      else if (blockedChairSet.size >= chairCount) reason = 'مسدود شده';
      else if (availableChairs.length === 0) reason = 'تکمیل ظرفیت';

      slots.push({
        startTime,
        endTime,
        totalChairs: chairCount,
        bookedChairs: Array.from(bookedChairSet).sort((a, b) => a - b),
        blockedChairs: Array.from(blockedChairSet).sort((a, b) => a - b),
        availableChairs: isPast ? [] : availableChairs,
        remainingCapacity: isPast ? 0 : availableChairs.length,
        isAvailable: !isPast && availableChairs.length > 0,
        reason,
      });
    }

    return {
      date,
      isClosed: false,
      openTime: dayRule.openTime,
      closeTime: dayRule.closeTime,
      chairCount,
      durationMinutes: duration,
      slots,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('فرمت تاریخ')) throw err;
    console.error('getDayAvailability failed:', err);
    throw new Error('خطا در بررسی زمان‌های آزاد.', { cause: err });
  }
}

export class BookingValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

/**
 * Transactionally reserves an appointment slot with advisory locking to prevent
 * concurrent double-bookings or chair over-allocation.
 */
export async function createAppointmentTransactional(input: {
  userId: number;
  serviceId: number;
  customerName: string | null;
  customerPhone: string;
  appointmentDate: string;
  startTime: string;
  notes?: string | null;
}) {
  if (!isValidIsoDate(input.appointmentDate)) {
    throw new BookingValidationError('تاریخ انتخاب‌شده معتبر نیست.');
  }
  if (!isValidTimeHHmm(input.startTime)) {
    throw new BookingValidationError('ساعت انتخاب‌شده معتبر نیست.');
  }

  return await db.transaction(async (tx) => {
    // Acquire PostgreSQL transaction-scoped advisory lock on the date+time bucket
    const lockKey = `modstyle:slot:${input.appointmentDate}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [svc] = await tx
      .select()
      .from(services)
      .where(and(eq(services.id, input.serviceId), eq(services.isActive, true)))
      .limit(1);

    if (!svc) {
      throw new BookingValidationError('خدمت انتخاب‌شده فعال یا معتبر نیست.', 404);
    }

    const [settingsRow] = await tx
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.key, 'default'))
      .limit(1);

    const chairCount = Math.max(1, settingsRow?.chairCount ?? 2);
    const duration = svc.durationMinutes || settingsRow?.defaultDurationMinutes || 60;

    const dow = dayOfWeekFromIso(input.appointmentDate);
    const [dayRule] = await tx
      .select()
      .from(workingHours)
      .where(eq(workingHours.dayOfWeek, dow))
      .limit(1);

    if (dayRule ? dayRule.isClosed : dow === 5) {
      throw new BookingValidationError(
        dow === 5
          ? 'جمعه‌ها سالن تعطیل است و امکان رزرو وجود ندارد.'
          : 'سالن در این روز تعطیل می‌باشد.',
      );
    }

    const openTime = dayRule?.openTime ?? '16:00';
    const closeTime = dayRule?.closeTime ?? '22:00';
    const openMin = timeToMinutes(openTime);
    const closeMin = timeToMinutes(closeTime);
    const reqStart = timeToMinutes(input.startTime);
    const reqEnd = reqStart + duration;

    if (reqStart < openMin || reqEnd > closeMin) {
      throw new BookingValidationError(
        `ساعت انتخاب‌شده خارج از ساعات کاری سالن (${openTime} تا ${closeTime}) است.`,
      );
    }
    if ((reqStart - openMin) % duration !== 0) {
      throw new BookingValidationError('ساعت شروع انتخاب‌شده با بازه استاندارد نوبت‌ها مطابقت ندارد.');
    }

    const todayIso = getTehranTodayIso();
    if (input.appointmentDate < todayIso) {
      throw new BookingValidationError('امکان رزرو برای تاریخ‌های گذشته وجود ندارد.');
    }
    if (
      input.appointmentDate === todayIso &&
      reqStart <= timeToMinutes(getTehranNowTimeHHmm())
    ) {
      throw new BookingValidationError('زمان این نوبت به پایان رسیده است.');
    }

    // Check blocked slots & holidays
    const blocks = await tx
      .select()
      .from(blockedSlots)
      .where(eq(blockedSlots.blockDate, input.appointmentDate));

    const blockedChairSet = new Set<number>();
    for (const b of blocks) {
      let overlaps = false;
      if (b.isFullDay) {
        overlaps = true;
      } else if (b.startTime) {
        const bStart = timeToMinutes(b.startTime);
        const bEnd = b.endTime ? timeToMinutes(b.endTime) : bStart + duration;
        if (bStart < reqEnd && bEnd > reqStart) overlaps = true;
      }
      if (overlaps) {
        if (b.chairNumber) blockedChairSet.add(b.chairNumber);
        else for (let c = 1; c <= chairCount; c++) blockedChairSet.add(c);
      }
    }

    // Check existing active appointments on this date
    const existing = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.appointmentDate, input.appointmentDate),
          ne(appointments.status, 'cancelled'),
        ),
      );

    // Prevent same customer from double-booking the exact same overlapping time slot
    const userDuplicate = existing.find((a) => {
      const aStart = timeToMinutes(a.startTime);
      const aEnd = timeToMinutes(a.endTime);
      return (
        aStart < reqEnd &&
        aEnd > reqStart &&
        (a.userId === input.userId || a.customerPhone === input.customerPhone)
      );
    });
    if (userDuplicate) {
      throw new BookingValidationError(
        'شما قبلاً در این ساعت یک نوبت فعال ثبت کرده‌اید.',
        409,
      );
    }

    const occupiedChairs = new Set<number>();
    for (const a of existing) {
      const aStart = timeToMinutes(a.startTime);
      const aEnd = timeToMinutes(a.endTime);
      if (aStart < reqEnd && aEnd > reqStart) {
        occupiedChairs.add(a.chairNumber);
      }
    }

    let assignedChair: number | null = null;
    for (let c = 1; c <= chairCount; c++) {
      if (!occupiedChairs.has(c) && !blockedChairSet.has(c)) {
        assignedChair = c;
        break;
      }
    }

    if (assignedChair === null) {
      throw new BookingValidationError(
        'ظرفیت صندلی‌ها در این ساعت تکمیل یا مسدود شده است. لطفاً ساعت دیگری را انتخاب کنید.',
        409,
      );
    }

    const endTime = minutesToTime(reqEnd);
    let bookingCode = generateBookingCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const [collision] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(eq(appointments.bookingCode, bookingCode))
        .limit(1);
      if (!collision) break;
      bookingCode = `MS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    }

    const [created] = await tx
      .insert(appointments)
      .values({
        bookingCode,
        userId: input.userId,
        serviceId: svc.id,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        appointmentDate: input.appointmentDate,
        startTime: input.startTime,
        endTime,
        chairNumber: assignedChair,
        status: 'confirmed',
        priceSnapshotToman: svc.priceToman,
        notes: input.notes?.trim() || null,
      })
      .returning();

    return { appointment: created, service: svc };
  });
}

/**
 * Transactionally reschedules an existing active appointment.
 */
export async function rescheduleAppointmentTransactional(input: {
  appointmentId: number;
  requestingUserId: number;
  isAdmin: boolean;
  newDate: string;
  newStartTime: string;
}) {
  if (!Number.isSafeInteger(input.appointmentId) || input.appointmentId <= 0) {
    throw new BookingValidationError('شناسه نوبت نامعتبر است.');
  }
  if (!isValidIsoDate(input.newDate)) {
    throw new BookingValidationError('تاریخ جدید معتبر نیست.');
  }
  if (!isValidTimeHHmm(input.newStartTime)) {
    throw new BookingValidationError('ساعت جدید معتبر نیست.');
  }

  return await db.transaction(async (tx) => {
    // Lock target appointment row first to prevent concurrent double-reschedule races
    const [existingAppt] = await tx
      .select()
      .from(appointments)
      .where(eq(appointments.id, input.appointmentId))
      .for('update')
      .limit(1);

    if (!existingAppt) {
      throw new BookingValidationError('نوبت مورد نظر یافت نشد.', 404);
    }

    // Acquire advisory locks in deterministic sorted order to prevent cross-date deadlocks
    const lockDates = Array.from(
      new Set([existingAppt.appointmentDate, input.newDate]),
    ).sort();
    for (const d of lockDates) {
      const lockKey = `modstyle:slot:${d}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
    }

    if (!input.isAdmin && existingAppt.userId !== input.requestingUserId) {
      throw new BookingValidationError('شما اجازه تغییر این نوبت را ندارید.', 403);
    }
    if (existingAppt.status === 'cancelled' || existingAppt.status === 'completed') {
      throw new BookingValidationError('امکان تغییر زمان نوبت‌های لغو یا تکمیل شده وجود ندارد.');
    }

    const [svc] = await tx
      .select()
      .from(services)
      .where(eq(services.id, existingAppt.serviceId))
      .limit(1);

    const [settingsRow] = await tx
      .select()
      .from(businessSettings)
      .where(eq(businessSettings.key, 'default'))
      .limit(1);

    const chairCount = Math.max(1, settingsRow?.chairCount ?? 2);
    const duration = svc?.durationMinutes || settingsRow?.defaultDurationMinutes || 60;

    const dow = dayOfWeekFromIso(input.newDate);
    const [dayRule] = await tx
      .select()
      .from(workingHours)
      .where(eq(workingHours.dayOfWeek, dow))
      .limit(1);

    if (dayRule ? dayRule.isClosed : dow === 5) {
      throw new BookingValidationError('سالن در تاریخ انتخاب‌شده تعطیل است.');
    }

    const openMin = timeToMinutes(dayRule?.openTime ?? '16:00');
    const closeMin = timeToMinutes(dayRule?.closeTime ?? '22:00');
    const reqStart = timeToMinutes(input.newStartTime);
    const reqEnd = reqStart + duration;

    if (reqStart < openMin || reqEnd > closeMin || (reqStart - openMin) % duration !== 0) {
      throw new BookingValidationError('ساعت انتخاب‌شده در بازه مجاز کاری نیست.');
    }

    const todayIso = getTehranTodayIso();
    if (
      input.newDate < todayIso ||
      (input.newDate === todayIso && reqStart <= timeToMinutes(getTehranNowTimeHHmm()))
    ) {
      throw new BookingValidationError('امکان انتقال نوبت به زمان گذشته وجود ندارد.');
    }

    const blocks = await tx
      .select()
      .from(blockedSlots)
      .where(eq(blockedSlots.blockDate, input.newDate));

    const blockedChairSet = new Set<number>();
    for (const b of blocks) {
      let overlaps = false;
      if (b.isFullDay) overlaps = true;
      else if (b.startTime) {
        const bStart = timeToMinutes(b.startTime);
        const bEnd = b.endTime ? timeToMinutes(b.endTime) : bStart + duration;
        if (bStart < reqEnd && bEnd > reqStart) overlaps = true;
      }
      if (overlaps) {
        if (b.chairNumber) blockedChairSet.add(b.chairNumber);
        else for (let c = 1; c <= chairCount; c++) blockedChairSet.add(c);
      }
    }

    const otherAppts = await tx
      .select()
      .from(appointments)
      .where(
        and(
          eq(appointments.appointmentDate, input.newDate),
          ne(appointments.status, 'cancelled'),
          ne(appointments.id, existingAppt.id),
        ),
      );

    const userDuplicate = otherAppts.find((a) => {
      const aStart = timeToMinutes(a.startTime);
      const aEnd = timeToMinutes(a.endTime);
      return (
        aStart < reqEnd &&
        aEnd > reqStart &&
        (a.userId === existingAppt.userId || a.customerPhone === existingAppt.customerPhone)
      );
    });
    if (userDuplicate) {
      throw new BookingValidationError(
        'مشتری قبلاً در این ساعت یک نوبت فعال دیگر دارد.',
        409,
      );
    }

    const occupied = new Set<number>();
    for (const a of otherAppts) {
      const aStart = timeToMinutes(a.startTime);
      const aEnd = timeToMinutes(a.endTime);
      if (aStart < reqEnd && aEnd > reqStart) {
        occupied.add(a.chairNumber);
      }
    }

    let assignedChair: number | null = null;
    for (let c = 1; c <= chairCount; c++) {
      if (!occupied.has(c) && !blockedChairSet.has(c)) {
        assignedChair = c;
        break;
      }
    }

    if (assignedChair === null) {
      throw new BookingValidationError(
        'ظرفیت این ساعت تکمیل شده است. لطفاً ساعت دیگری انتخاب کنید.',
        409,
      );
    }

    const [updated] = await tx
      .update(appointments)
      .set({
        appointmentDate: input.newDate,
        startTime: input.newStartTime,
        endTime: minutesToTime(reqEnd),
        chairNumber: assignedChair,
        status: 'confirmed',
        updatedAt: new Date(),
      })
      .where(eq(appointments.id, existingAppt.id))
      .returning();

    return { previous: existingAppt, updated };
  });
}
