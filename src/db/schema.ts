import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface AdminPermissions {
  manageServices: boolean;
  manageSchedule: boolean;
  manageBookings: boolean;
  manageSocial: boolean;
  manageAdmins: boolean;
  viewReports: boolean;
  manageNotifications: boolean;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID or "phone:09XXXXXXXXX"
  phone: text('phone').unique(), // Normalized Iranian mobile: 09XXXXXXXXX
  email: text('email'),
  fullName: text('full_name'),
  role: text('role').notNull().default('customer'), // customer | receptionist | manager | super_admin
  smsNotificationsEnabled: boolean('sms_notifications_enabled').notNull().default(true),
  reminderEnabled: boolean('reminder_enabled').notNull().default(true),
  followUpEnabled: boolean('follow_up_enabled').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const admins = pgTable('admins', {
  id: serial('id').primaryKey(),
  phone: text('phone').notNull().unique(),
  email: text('email'),
  fullName: text('full_name'),
  role: text('role').notNull().default('receptionist'), // super_admin | manager | receptionist
  isPrimaryOwner: boolean('is_primary_owner').notNull().default(false),
  receiveBookingSms: boolean('receive_booking_sms').notNull().default(true),
  permissions: jsonb('permissions').$type<AdminPermissions>().notNull(),
  status: text('status').notNull().default('active'), // invited | active | revoked
  invitedByPhone: text('invited_by_phone'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const otpCodes = pgTable(
  'otp_codes',
  {
    id: serial('id').primaryKey(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    purpose: text('purpose').notNull().default('login'), // login | admin_invite | link_phone
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at').notNull(),
    consumedAt: timestamp('consumed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('otp_codes_phone_idx').on(table.phone)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)],
);

export const services = pgTable('services', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  nameFa: text('name_fa').notNull(),
  nameEn: text('name_en').notNull(),
  descriptionFa: text('description_fa').notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(60),
  // Intentionally nullable: prices MUST be configured by the administrator (never invented).
  priceToman: integer('price_toman'),
  imageUrl: text('image_url'),
  isActive: boolean('is_active').notNull().default(true),
  followUpDays: integer('follow_up_days'),
  followUpMessage: text('follow_up_message'),
  styleTags: text('style_tags'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const appointments = pgTable(
  'appointments',
  {
    id: serial('id').primaryKey(),
    bookingCode: text('booking_code').notNull().unique(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    serviceId: integer('service_id')
      .references(() => services.id)
      .notNull(),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone').notNull(),
    appointmentDate: text('appointment_date').notNull(), // YYYY-MM-DD (Asia/Tehran)
    startTime: text('start_time').notNull(), // HH:mm
    endTime: text('end_time').notNull(), // HH:mm
    chairNumber: integer('chair_number').notNull(), // 1..chairCount
    status: text('status').notNull().default('confirmed'), // confirmed | completed | cancelled | rescheduled
    priceSnapshotToman: integer('price_snapshot_toman'),
    notes: text('notes'),
    cancelledAt: timestamp('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('appointments_date_time_idx').on(table.appointmentDate, table.startTime),
    index('appointments_user_idx').on(table.userId),
    index('appointments_status_idx').on(table.status),
  ],
);

export const businessSettings = pgTable('business_settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique().default('default'),
  shopNameEn: text('shop_name_en').notNull().default('MOD STYLE'),
  shopNameFa: text('shop_name_fa').notNull().default('مد استایل'),
  chairCount: integer('chair_count').notNull().default(2),
  defaultDurationMinutes: integer('default_duration_minutes').notNull().default(60),
  timezone: text('timezone').notNull().default('Asia/Tehran'),
  instagramUrl: text('instagram_url').notNull().default(''),
  googleMapsUrl: text('google_maps_url').notNull().default(''),
  neshanUrl: text('neshan_url').notNull().default(''),
  contactPhone: text('contact_phone').notNull().default(''),
  contactAddress: text('contact_address').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const workingHours = pgTable('working_hours', {
  id: serial('id').primaryKey(),
  dayOfWeek: integer('day_of_week').notNull().unique(), // 0=Sun..5=Fri, 6=Sat
  dayNameFa: text('day_name_fa').notNull(),
  isClosed: boolean('is_closed').notNull().default(false),
  openTime: text('open_time').notNull().default('16:00'),
  closeTime: text('close_time').notNull().default('22:00'),
});

export const blockedSlots = pgTable(
  'blocked_slots',
  {
    id: serial('id').primaryKey(),
    blockDate: text('block_date').notNull(), // YYYY-MM-DD
    startTime: text('start_time'), // HH:mm (null for full-day holiday)
    endTime: text('end_time'),
    isFullDay: boolean('is_full_day').notNull().default(false),
    chairNumber: integer('chair_number'), // null means all chairs blocked
    reason: text('reason'),
    createdByPhone: text('created_by_phone'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('blocked_slots_date_idx').on(table.blockDate)],
);

export const notificationJobs = pgTable(
  'notification_jobs',
  {
    id: serial('id').primaryKey(),
    appointmentId: integer('appointment_id').references(() => appointments.id, {
      onDelete: 'cascade',
    }),
    recipientPhone: text('recipient_phone').notNull(),
    recipientRole: text('recipient_role').notNull(), // customer | admin
    jobType: text('job_type').notNull(), // booking_confirmation | admin_new_booking | reminder_20m | followup | cancellation | reschedule
    dedupeKey: text('dedupe_key').notNull().unique(),
    message: text('message').notNull(),
    scheduledFor: timestamp('scheduled_for').notNull(),
    status: text('status').notNull().default('pending'), // pending | sent | failed | cancelled | skipped_no_gateway
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    sentAt: timestamp('sent_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('notification_jobs_due_idx').on(table.status, table.scheduledFor),
  ],
);

export const notificationLogs = pgTable(
  'notification_logs',
  {
    id: serial('id').primaryKey(),
    jobId: integer('job_id').references(() => notificationJobs.id, {
      onDelete: 'set null',
    }),
    appointmentId: integer('appointment_id').references(() => appointments.id, {
      onDelete: 'set null',
    }),
    recipientPhone: text('recipient_phone').notNull(),
    channel: text('channel').notNull().default('sms'),
    provider: text('provider').notNull(),
    jobType: text('job_type').notNull(),
    message: text('message').notNull(),
    status: text('status').notNull(), // sent | failed | unconfigured_gateway
    providerMessageId: text('provider_message_id'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('notification_logs_created_idx').on(table.createdAt)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorPhone: text('actor_phone'),
    actorUid: text('actor_uid'),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: jsonb('details'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('audit_logs_created_idx').on(table.createdAt)],
);

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  appointments: many(appointments),
  sessions: many(sessions),
}));

export const servicesRelations = relations(services, ({ many }) => ({
  appointments: many(appointments),
}));

export const appointmentsRelations = relations(appointments, ({ one, many }) => ({
  user: one(users, {
    fields: [appointments.userId],
    references: [users.id],
  }),
  service: one(services, {
    fields: [appointments.serviceId],
    references: [services.id],
  }),
  notificationJobs: many(notificationJobs),
}));
