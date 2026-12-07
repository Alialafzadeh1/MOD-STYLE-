export interface AdminPermissions {
  manageServices: boolean;
  manageSchedule: boolean;
  manageBookings: boolean;
  manageSocial: boolean;
  manageAdmins: boolean;
  viewReports: boolean;
  manageNotifications: boolean;
}

export interface AuthUser {
  id: number;
  uid: string;
  phone: string | null;
  email: string | null;
  fullName: string | null;
  role: 'customer' | 'receptionist' | 'manager' | 'super_admin';
  isPrimaryOwner: boolean;
  permissions: AdminPermissions | null;
  authProvider: 'phone_otp' | 'google_firebase';
  smsNotificationsEnabled: boolean;
  reminderEnabled: boolean;
  followUpEnabled: boolean;
}

export interface BusinessSettings {
  id: number;
  key: string;
  shopNameEn: string;
  shopNameFa: string;
  chairCount: number;
  defaultDurationMinutes: number;
  timezone: string;
  instagramUrl: string;
  googleMapsUrl: string;
  neshanUrl: string;
  contactPhone: string;
  contactAddress: string;
}

export interface WorkingHour {
  id: number;
  dayOfWeek: number;
  dayNameFa: string;
  isClosed: boolean;
  openTime: string;
  closeTime: string;
}

export interface BarberService {
  id: number;
  slug: string;
  nameFa: string;
  nameEn: string;
  descriptionFa: string;
  durationMinutes: number;
  priceToman: number | null;
  imageUrl: string | null;
  isActive: boolean;
  followUpDays: number | null;
  followUpMessage: string | null;
  styleTags: string | null;
  sortOrder: number;
}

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

export interface DayAvailability {
  date: string;
  isClosed: boolean;
  closedReason?: string;
  openTime: string;
  closeTime: string;
  chairCount: number;
  durationMinutes: number;
  slots: SlotAvailability[];
}

export interface CustomerAppointment {
  id: number;
  bookingCode: string;
  serviceId: number;
  serviceNameFa: string;
  serviceNameEn?: string;
  serviceDuration?: number;
  serviceImage?: string | null;
  customerName: string | null;
  customerPhone: string;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  chairNumber: number;
  status: 'confirmed' | 'completed' | 'cancelled' | 'rescheduled';
  priceSnapshotToman: number | null;
  notes: string | null;
  cancelReason: string | null;
  createdAt: string;
}

export interface AdminRecord {
  id: number;
  phone: string;
  email: string | null;
  fullName: string | null;
  role: 'super_admin' | 'manager' | 'receptionist';
  isPrimaryOwner: boolean;
  receiveBookingSms: boolean;
  permissions: AdminPermissions;
  status: 'invited' | 'active' | 'revoked';
  invitedByPhone: string | null;
  createdAt: string;
}

export interface BlockedSlot {
  id: number;
  blockDate: string;
  startTime: string | null;
  endTime: string | null;
  isFullDay: boolean;
  chairNumber: number | null;
  reason: string | null;
  createdByPhone: string | null;
  createdAt: string;
}

export interface NotificationJob {
  id: number;
  appointmentId: number | null;
  recipientPhone: string;
  recipientRole: string;
  jobType: string;
  message: string;
  scheduledFor: string;
  status: string;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

export interface NotificationLog {
  id: number;
  recipientPhone: string;
  provider: string;
  jobType: string;
  message: string;
  status: string;
  providerMessageId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  actorPhone: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface StyleMatchItem {
  service: BarberService;
  score: number;
  matchPercent: number;
  matchedLabel: string;
}

export type AppView =
  | 'home'
  | 'booking'
  | 'dashboard'
  | 'admin'
  | 'mobileApp'
  | 'showroom3d';
