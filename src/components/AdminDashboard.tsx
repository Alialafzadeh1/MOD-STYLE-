import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Clock,
  Globe,
  RefreshCw,
  Scissors,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  formatJalaliFull,
  formatJalaliTimestamp,
  formatPriceToman,
  parseNumericInput,
  toPersianDigits,
} from '../lib/jalali.ts';
import type {
  AdminRecord,
  AuditLog,
  BarberService,
  BlockedSlot,
  BusinessSettings,
  CustomerAppointment,
  NotificationJob,
  NotificationLog,
  WorkingHour,
} from '../types.ts';

type AdminTab =
  | 'appointments'
  | 'customers'
  | 'services'
  | 'schedule'
  | 'social'
  | 'notifications'
  | 'admins';

interface AdminDashboardProps {
  settings: BusinessSettings;
  workingHours: WorkingHour[];
  onGlobalRefresh: () => Promise<void>;
}

interface OverviewPayload {
  todayIso: string;
  stats: {
    total: number;
    today: number;
    upcoming: number;
    completed: number;
    cancelled: number;
    totalRevenueToman: number;
  };
  serviceBreakdown: Array<{ nameFa: string; count: number }>;
  appointments: CustomerAppointment[];
  smsGateway: { configured: boolean; provider: string; hasSender: boolean };
}

interface CustomerRow {
  id: number;
  phone: string | null;
  email: string | null;
  fullName: string | null;
  role: string;
  createdAt: string;
}

const ROLE_FA: Record<string, string> = {
  super_admin: 'مدیر ارشد (Super Admin)',
  manager: 'مدیر داخلی (Manager)',
  receptionist: 'پذیرش (Receptionist)',
  customer: 'مشتری',
};

const JOB_TYPE_FA: Record<string, string> = {
  booking_confirmation: 'تایید رزرو مشتری',
  admin_new_booking: 'اعلان رزرو برای مدیر',
  reminder_20m: 'یادآوری ۲۰ دقیقه قبل',
  followup: 'یادآوری تمدید دوره‌ای',
  cancellation: 'اطلاع‌رسانی لغو',
  reschedule: 'تغییر زمان نوبت',
  otp_login: 'کد تایید ورود',
};

export function AdminDashboard({
  settings,
  workingHours,
  onGlobalRefresh,
}: AdminDashboardProps) {
  const { user, apiFetch } = useAuth();
  const [tab, setTab] = useState<AdminTab>('appointments');
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [apptFilter, setApptFilter] = useState<
    'all' | 'today' | 'upcoming' | 'completed' | 'cancelled'
  >('all');
  const [apptSearch, setApptSearch] = useState('');

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');

  const [adminServices, setAdminServices] = useState<BarberService[]>([]);
  const [hoursDraft, setHoursDraft] = useState<WorkingHour[]>(workingHours);
  const [chairCount, setChairCount] = useState(settings.chairCount);
  const [defaultDuration, setDefaultDuration] = useState(
    settings.defaultDurationMinutes,
  );
  const [blockedList, setBlockedList] = useState<BlockedSlot[]>([]);
  const [blockDate, setBlockDate] = useState('');
  const [blockFullDay, setBlockFullDay] = useState(true);
  const [blockStart, setBlockStart] = useState('16:00');
  const [blockChair, setBlockChair] = useState<string>('');
  const [blockReason, setBlockReason] = useState('');

  // Social & contact
  const [instagramUrl, setInstagramUrl] = useState(settings.instagramUrl);
  const [googleMapsUrl, setGoogleMapsUrl] = useState(settings.googleMapsUrl);
  const [neshanUrl, setNeshanUrl] = useState(settings.neshanUrl);
  const [contactPhone, setContactPhone] = useState(settings.contactPhone);
  const [contactAddress, setContactAddress] = useState(settings.contactAddress);

  // Notifications & audit
  const [jobs, setJobs] = useState<NotificationJob[]>([]);
  const [logs, setLogs] = useState<NotificationLog[]>([]);
  const [audits, setAudits] = useState<AuditLog[]>([]);

  // Admin management
  const [adminList, setAdminList] = useState<AdminRecord[]>([]);
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'manager' | 'receptionist' | 'super_admin'>('manager');
  const [newAdminSms, setNewAdminSms] = useState(true);

  const notify = (msg: string) => {
    setError(null);
    setToast(msg);
    window.setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    setHoursDraft(workingHours);
  }, [workingHours]);

  useEffect(() => {
    setChairCount(settings.chairCount);
    setDefaultDuration(settings.defaultDurationMinutes);
    setInstagramUrl(settings.instagramUrl);
    setGoogleMapsUrl(settings.googleMapsUrl);
    setNeshanUrl(settings.neshanUrl);
    setContactPhone(settings.contactPhone);
    setContactAddress(settings.contactAddress);
  }, [settings]);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<OverviewPayload>('/api/admin/overview');
      setOverview(data);
      if (!blockDate && data.todayIso) setBlockDate(data.todayIso);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت آمار.');
    }
  }, [apiFetch, blockDate]);

  const loadServices = useCallback(async () => {
    try {
      const data = await apiFetch<{ services: BarberService[] }>('/api/admin/services');
      setAdminServices(data.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت خدمات.');
    }
  }, [apiFetch]);

  const loadCustomers = useCallback(
    async (q = '') => {
      try {
        const data = await apiFetch<{ customers: CustomerRow[] }>(
          `/api/admin/customers?q=${encodeURIComponent(q)}`,
        );
        setCustomers(data.customers);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'خطا در جستجوی مشتریان.');
      }
    },
    [apiFetch],
  );

  const loadBlocked = useCallback(async () => {
    try {
      const data = await apiFetch<{ blockedSlots: BlockedSlot[] }>(
        '/api/admin/blocked-slots',
      );
      setBlockedList(data.blockedSlots);
    } catch {
      // ignore if restricted
    }
  }, [apiFetch]);

  const loadNotifications = useCallback(async () => {
    try {
      const data = await apiFetch<{
        jobs: NotificationJob[];
        logs: NotificationLog[];
        audits: AuditLog[];
      }>('/api/admin/notifications');
      setJobs(data.jobs);
      setLogs(data.logs);
      setAudits(data.audits);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عدم دسترسی به اعلان‌ها.');
    }
  }, [apiFetch]);

  const loadAdmins = useCallback(async () => {
    try {
      const data = await apiFetch<{ admins: AdminRecord[] }>('/api/admin/admins');
      setAdminList(data.admins);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت لیست مدیران.');
    }
  }, [apiFetch]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab === 'services') loadServices();
    else if (tab === 'customers') loadCustomers(customerSearch);
    else if (tab === 'schedule') loadBlocked();
    else if (tab === 'notifications') loadNotifications();
    else if (tab === 'admins') loadAdmins();
  }, [tab, loadServices, loadCustomers, loadBlocked, loadNotifications, loadAdmins, customerSearch]);

  if (!user || user.role === 'customer') {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center">
        <Shield className="w-10 h-10 text-[#D6A53B] mx-auto mb-3" />
        <h1 className="text-xl font-bold text-[#F5F1E8]">دسترسی غیرمجاز</h1>
        <p className="mt-2 text-sm text-[#F5F1E8]/65">
          این بخش فقط برای مدیران تایید شده مد استایل قابل دسترس است.
        </p>
      </div>
    );
  }

  const updateAppointmentStatus = async (
    id: number,
    status: 'confirmed' | 'completed' | 'cancelled',
  ) => {
    try {
      await apiFetch(`/api/admin/appointments/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('وضعیت نوبت به‌روزرسانی شد.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر وضعیت.');
    }
  };

  const saveService = async (svc: BarberService) => {
    try {
      await apiFetch(`/api/admin/services/${svc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          nameFa: svc.nameFa,
          descriptionFa: svc.descriptionFa,
          durationMinutes: svc.durationMinutes,
          priceToman: svc.priceToman,
          isActive: svc.isActive,
          followUpDays: svc.followUpDays,
          followUpMessage: svc.followUpMessage,
        }),
      });
      notify(`خدمت «${svc.nameFa}» ذخیره شد.`);
      await onGlobalRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره خدمت.');
    }
  };

  const saveSchedule = async () => {
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          chairCount: Number(chairCount),
          defaultDurationMinutes: Number(defaultDuration),
        }),
      });
      await apiFetch('/api/admin/working-hours', {
        method: 'PUT',
        body: JSON.stringify({
          hours: hoursDraft.map((h) => ({
            dayOfWeek: h.dayOfWeek,
            isClosed: h.isClosed,
            openTime: h.openTime,
            closeTime: h.closeTime,
          })),
        }),
      });
      notify('برنامه کاری و ظرفیت صندلی‌ها ذخیره شد.');
      await onGlobalRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره برنامه کاری.');
    }
  };

  const addBlockedSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/blocked-slots', {
        method: 'POST',
        body: JSON.stringify({
          blockDate,
          isFullDay: blockFullDay,
          startTime: blockFullDay ? null : blockStart,
          chairNumber: blockChair ? Number(blockChair) : null,
          reason: blockReason || null,
        }),
      });
      setBlockReason('');
      notify('زمان/تعطیلی جدید با موفقیت مسدود شد.');
      await loadBlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ثبت مسدودسازی.');
    }
  };

  const removeBlockedSlot = async (id: number) => {
    try {
      await apiFetch(`/api/admin/blocked-slots/${id}`, { method: 'DELETE' });
      notify('مسدودسازی حذف شد.');
      await loadBlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در حذف.');
    }
  };

  const saveSocial = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          instagramUrl,
          googleMapsUrl,
          neshanUrl,
          contactPhone,
          contactAddress,
        }),
      });
      notify('لینک‌های شبکه اجتماعی، نقشه و اطلاعات تماس ذخیره شد.');
      await onGlobalRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره لینک‌ها.');
    }
  };

  const runNotificationQueue = async () => {
    try {
      const res = await apiFetch<{
        summary: { processed: number; sent: number; failed: number; unconfigured: number };
      }>('/api/admin/notifications/run', { method: 'POST' });
      notify(
        `پردازش صف انجام شد: ${toPersianDigits(res.summary.processed)} مورد (${toPersianDigits(res.summary.sent)} ارسال موفق).`,
      );
      await loadNotifications();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در پردازش صف.');
    }
  };

  const inviteAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          phone: newAdminPhone,
          fullName: newAdminName,
          email: newAdminEmail || undefined,
          role: newAdminRole,
          receiveBookingSms: newAdminSms,
        }),
      });
      setNewAdminPhone('');
      setNewAdminName('');
      setNewAdminEmail('');
      notify('دعوت‌نامه مدیر جدید ثبت شد. پس از تایید شماره موبایل دسترسی فعال می‌شود.');
      await loadAdmins();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در افزودن مدیر.');
    }
  };

  const revokeAdmin = async (id: number) => {
    try {
      await apiFetch(`/api/admin/admins/${id}`, { method: 'DELETE' });
      notify('دسترسی مدیر لغو شد.');
      await loadAdmins();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در لغو دسترسی.');
    }
  };

  const toggleAdminSms = async (adm: AdminRecord) => {
    try {
      await apiFetch(`/api/admin/admins/${adm.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ receiveBookingSms: !adm.receiveBookingSms }),
      });
      await loadAdmins();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر تنظیم پیامک.');
    }
  };

  const filteredAppts = (overview?.appointments ?? []).filter((a) => {
    if (apptFilter === 'today' && a.appointmentDate !== overview?.todayIso) return false;
    if (
      apptFilter === 'upcoming' &&
      !(a.status === 'confirmed' && a.appointmentDate >= (overview?.todayIso || ''))
    )
      return false;
    if (apptFilter === 'completed' && a.status !== 'completed') return false;
    if (apptFilter === 'cancelled' && a.status !== 'cancelled') return false;
    if (apptSearch.trim()) {
      const q = apptSearch.trim().toLowerCase();
      return (
        a.bookingCode.toLowerCase().includes(q) ||
        a.customerPhone.includes(q) ||
        (a.customerName || '').toLowerCase().includes(q) ||
        a.serviceNameFa.includes(q)
      );
    }
    return true;
  });

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof Calendar }> = [
    { id: 'appointments', label: 'نوبت‌ها', icon: Calendar },
    { id: 'customers', label: 'مشتریان', icon: Users },
    { id: 'services', label: 'خدمات و قیمت‌ها', icon: Scissors },
    { id: 'schedule', label: 'ساعات کاری و صندلی', icon: Clock },
    { id: 'social', label: 'لینک‌ها و تماس', icon: Globe },
    { id: 'notifications', label: 'پیامک و گزارشات', icon: Bell },
    { id: 'admins', label: 'مدیران', icon: Shield },
  ];

  // Order Saturday (6) -> Friday (5)
  const orderedHours = [...hoursDraft].sort((a, b) => {
    const rank = (d: number) => (d === 6 ? 0 : d + 1);
    return rank(a.dayOfWeek) - rank(b.dayOfWeek);
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-7">
        <div>
          <p className="text-xs text-[#D6A53B] mb-1">
            {user.isPrimaryOwner ? 'مدیر ارشد اصلی (مالک) · ۰۹۳۶۹۱۶۵۰۹۷' : ROLE_FA[user.role]}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#F5F1E8]">
            داشبورد مدیریت MOD STYLE
          </h1>
        </div>
        <button
          type="button"
          onClick={() => {
            loadOverview();
            onGlobalRefresh();
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[#D6A53B]/35 text-xs text-[#FFC451] hover:bg-[#D6A53B]/10 self-start cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>بروزرسانی داده‌ها</span>
        </button>
      </div>

      {/* KPI Strip */}
      {overview && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 mb-7">
          {[
            { label: 'نوبت‌های امروز', val: toPersianDigits(overview.stats.today) },
            { label: 'پیش‌رو (فعال)', val: toPersianDigits(overview.stats.upcoming) },
            { label: 'تکمیل شده', val: toPersianDigits(overview.stats.completed) },
            { label: 'لغو شده', val: toPersianDigits(overview.stats.cancelled) },
            {
              label: 'درآمد تکمیل‌شده',
              val:
                overview.stats.totalRevenueToman > 0
                  ? formatPriceToman(overview.stats.totalRevenueToman)
                  : 'ثبت نشده',
            },
          ].map((k) => (
            <div key={k.label} className="surface-card rounded-xl p-4">
              <p className="text-xs text-[#F5F1E8]/55">{k.label}</p>
              <p className="mt-2 text-lg sm:text-xl font-bold text-[#FFC451] tabular-nums truncate">
                {k.val}
              </p>
            </div>
          ))}
        </div>
      )}

      {toast && (
        <div className="mb-5 rounded-xl border border-[#D6A53B]/45 bg-[#D6A53B]/12 px-4 py-3 text-xs text-[#FFE5A0]">
          {toast}
        </div>
      )}
      {error && (
        <div className="mb-5 rounded-xl border border-red-500/35 bg-red-950/40 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-6 border-b border-[#D6A53B]/16">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setError(null);
                setTab(t.id);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#D6A53B] text-[#050505] font-bold'
                  : 'text-[#F5F1E8]/72 hover:text-[#F5F1E8] hover:bg-white/5'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: APPOINTMENTS */}
      {tab === 'appointments' && (
        <div className="surface-card rounded-2xl p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', 'همه'],
                  ['today', 'امروز'],
                  ['upcoming', 'پیش‌رو'],
                  ['completed', 'انجام شده'],
                  ['cancelled', 'لغو شده'],
                ] as const
              ).map(([key, lbl]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setApptFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer ${
                    apptFilter === key
                      ? 'bg-[#D6A53B]/20 text-[#FFC451] border border-[#D6A53B]/50'
                      : 'text-[#F5F1E8]/65 hover:text-[#F5F1E8] border border-transparent'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-[#D6A53B]/65 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={apptSearch}
                onChange={(e) => setApptSearch(e.target.value)}
                placeholder="جستجو با شماره، نام یا کد رزرو..."
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/22 pr-9 pl-3 py-2 text-xs text-[#F5F1E8]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#D6A53B]/18 text-[#F5F1E8]/55">
                <tr>
                  <th className="py-3 px-2 font-medium">کد</th>
                  <th className="py-3 px-2 font-medium">مشتری</th>
                  <th className="py-3 px-2 font-medium">موبایل</th>
                  <th className="py-3 px-2 font-medium">خدمت</th>
                  <th className="py-3 px-2 font-medium">تاریخ و ساعت</th>
                  <th className="py-3 px-2 font-medium">صندلی</th>
                  <th className="py-3 px-2 font-medium">وضعیت</th>
                  <th className="py-3 px-2 font-medium">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {filteredAppts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-[#F5F1E8]/50">
                      نوبتی با این فیلتر یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredAppts.map((a) => (
                    <tr key={a.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-2 font-mono text-[#FFC451] tabular-nums" dir="ltr">
                        {a.bookingCode}
                      </td>
                      <td className="py-3 px-2 text-[#F5F1E8]">{a.customerName || '—'}</td>
                      <td className="py-3 px-2 tabular-nums text-[#F5F1E8]/80" dir="ltr">
                        {toPersianDigits(a.customerPhone)}
                      </td>
                      <td className="py-3 px-2 text-[#F5F1E8]">{a.serviceNameFa}</td>
                      <td className="py-3 px-2 tabular-nums text-[#F5F1E8]/80">
                        {formatJalaliFull(a.appointmentDate)} · {toPersianDigits(a.startTime)}
                      </td>
                      <td className="py-3 px-2 tabular-nums text-[#FFC451]">
                        {toPersianDigits(a.chairNumber)}
                      </td>
                      <td className="py-3 px-2">
                        {a.status === 'confirmed'
                          ? 'تایید شده'
                          : a.status === 'completed'
                            ? 'انجام شده'
                            : 'لغو شده'}
                      </td>
                      <td className="py-3 px-2">
                        <div className="flex items-center gap-1.5">
                          {a.status === 'confirmed' && (
                            <>
                              <button
                                type="button"
                                onClick={() => updateAppointmentStatus(a.id, 'completed')}
                                className="p-1.5 rounded-md border border-emerald-500/35 text-emerald-400 hover:bg-emerald-950/40 cursor-pointer"
                                title="علامت‌گذاری انجام‌شده"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => updateAppointmentStatus(a.id, 'cancelled')}
                                className="p-1.5 rounded-md border border-red-500/35 text-red-400 hover:bg-red-950/40 cursor-pointer"
                                title="لغو نوبت"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOMERS */}
      {tab === 'customers' && (
        <div className="surface-card rounded-2xl p-5">
          <div className="flex items-center justify-between gap-3 mb-5">
            <h2 className="text-base font-bold text-[#F5F1E8]">جستجوی مشتریان</h2>
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="نام، شماره موبایل یا ایمیل..."
              className="w-64 rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2 text-xs text-[#F5F1E8]"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-[#D6A53B]/18 text-[#F5F1E8]/55">
                <tr>
                  <th className="py-2.5 px-2">نام</th>
                  <th className="py-2.5 px-2">موبایل</th>
                  <th className="py-2.5 px-2">ایمیل</th>
                  <th className="py-2.5 px-2">نقش</th>
                  <th className="py-2.5 px-2">عضویت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-2 text-[#F5F1E8]">{c.fullName || '—'}</td>
                    <td className="py-3 px-2 tabular-nums text-[#F5F1E8]/80" dir="ltr">
                      {c.phone ? toPersianDigits(c.phone) : '—'}
                    </td>
                    <td className="py-3 px-2 text-[#F5F1E8]/65" dir="ltr">
                      {c.email || '—'}
                    </td>
                    <td className="py-3 px-2 text-[#FFC451]">{ROLE_FA[c.role] || c.role}</td>
                    <td className="py-3 px-2 text-[#F5F1E8]/55 tabular-nums">
                      {formatJalaliTimestamp(c.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SERVICES & PRICES */}
      {tab === 'services' && (
        <div className="space-y-4">
          <p className="text-xs text-[#F5F1E8]/65">
            تعرفه خدمات به صورت پیش‌فرض خالی است تا دقیقاً توسط مدیر وارد شود. بازه پیامک پیگیری (مثلاً ۱۴ روز برای فید ریش) برای هر خدمت جداگانه قابل تنظیم است.
          </p>
          {adminServices.map((svc, idx) => (
            <div key={svc.id} className="surface-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {svc.imageUrl && (
                    <img
                      src={svc.imageUrl}
                      alt={svc.nameFa}
                      className="w-12 h-12 rounded-lg object-cover border border-[#D6A53B]/25"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <div>
                    <h3 className="font-bold text-sm text-[#F5F1E8]">{svc.nameFa}</h3>
                    <p className="text-[11px] text-[#F5F1E8]/50 font-en-serif">{svc.nameEn}</p>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#F5F1E8]/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={svc.isActive}
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = { ...svc, isActive: e.target.checked };
                      setAdminServices(next);
                    }}
                    className="accent-[#D6A53B] w-4 h-4"
                  />
                  <span>فعال در سایت</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">نام خدمت</label>
                  <input
                    type="text"
                    value={svc.nameFa}
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = { ...svc, nameFa: e.target.value };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">قیمت (تومان — خالی = تعیین نشده)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={svc.priceToman ?? ''}
                    placeholder="مثلاً 350000"
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = {
                        ...svc,
                        priceToman: parseNumericInput(e.target.value),
                      };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8] text-left tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">مدت زمان (دقیقه)</label>
                  <input
                    type="number"
                    min={15}
                    max={240}
                    step={15}
                    value={svc.durationMinutes}
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = { ...svc, durationMinutes: Number(e.target.value) || 60 };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">پیامک پیگیری (روز بعد)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    placeholder="خالی = غیرفعال"
                    value={svc.followUpDays ?? ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      const next = [...adminServices];
                      next[idx] = {
                        ...svc,
                        followUpDays: val ? Number(val) : null,
                      };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8] tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">توضیحات خدمت</label>
                  <input
                    type="text"
                    value={svc.descriptionFa}
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = { ...svc, descriptionFa: e.target.value };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/60 mb-1">متن پیامک پیگیری (اختیاری)</label>
                  <input
                    type="text"
                    value={svc.followUpMessage ?? ''}
                    placeholder="وقت تمدید فید ریشت رسیده!..."
                    onChange={(e) => {
                      const next = [...adminServices];
                      next[idx] = {
                        ...svc,
                        followUpMessage: e.target.value || null,
                      };
                      setAdminServices(next);
                    }}
                    className="w-full rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-3 py-2 text-[#F5F1E8]"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => saveService(svc)}
                  className="btn-gold-primary px-5 py-2 rounded-lg text-xs font-bold cursor-pointer"
                >
                  ذخیره تغییرات خدمت
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: SCHEDULE, CHAIRS & BLOCKED SLOTS */}
      {tab === 'schedule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 surface-card rounded-2xl p-5 space-y-5">
            <h2 className="text-base font-bold text-[#F5F1E8]">ظرفیت صندلی و ساعات کاری هفتگی</h2>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block text-[#F5F1E8]/65 mb-1">تعداد صندلی فعال</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={chairCount}
                  onChange={(e) => setChairCount(Number(e.target.value) || 2)}
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-[#F5F1E8] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[#F5F1E8]/65 mb-1">مدت پیش‌فرض نوبت (دقیقه)</label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  step={15}
                  value={defaultDuration}
                  onChange={(e) => setDefaultDuration(Number(e.target.value) || 60)}
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-[#F5F1E8] tabular-nums"
                />
              </div>
            </div>

            <div className="divide-y divide-white/8 text-xs">
              {orderedHours.map((h) => (
                <div
                  key={h.dayOfWeek}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <span className="w-24 font-semibold text-[#F5F1E8]">{h.dayNameFa}</span>
                  <label className="inline-flex items-center gap-2 text-[#F5F1E8]/75 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={h.isClosed}
                      onChange={(e) =>
                        setHoursDraft((prev) =>
                          prev.map((row) =>
                            row.dayOfWeek === h.dayOfWeek
                              ? { ...row, isClosed: e.target.checked }
                              : row,
                          ),
                        )
                      }
                      className="accent-[#D6A53B]"
                    />
                    <span>تعطیل</span>
                  </label>
                  <div className="flex items-center gap-2" dir="ltr">
                    <input
                      type="time"
                      disabled={h.isClosed}
                      value={h.openTime}
                      onChange={(e) =>
                        setHoursDraft((prev) =>
                          prev.map((row) =>
                            row.dayOfWeek === h.dayOfWeek
                              ? { ...row, openTime: e.target.value }
                              : row,
                          ),
                        )
                      }
                      className="rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-2 py-1.5 text-[#F5F1E8] disabled:opacity-35"
                    />
                    <span className="text-[#F5F1E8]/45">–</span>
                    <input
                      type="time"
                      disabled={h.isClosed}
                      value={h.closeTime}
                      onChange={(e) =>
                        setHoursDraft((prev) =>
                          prev.map((row) =>
                            row.dayOfWeek === h.dayOfWeek
                              ? { ...row, closeTime: e.target.value }
                              : row,
                          ),
                        )
                      }
                      className="rounded-lg bg-[#090909] border border-[#D6A53B]/22 px-2 py-1.5 text-[#F5F1E8] disabled:opacity-35"
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={saveSchedule}
              className="btn-gold-primary px-6 py-2.5 rounded-xl text-xs font-bold cursor-pointer"
            >
              ذخیره برنامه کاری
            </button>
          </div>

          <div className="lg:col-span-5 surface-card rounded-2xl p-5 space-y-5">
            <h2 className="text-base font-bold text-[#F5F1E8]">تعطیلات و مسدودسازی ساعت</h2>
            <form onSubmit={addBlockedSlot} className="space-y-3 text-xs">
              <div>
                <label className="block text-[#F5F1E8]/65 mb-1">تاریخ (میلادی ISO)</label>
                <input
                  type="date"
                  value={blockDate}
                  onChange={(e) => setBlockDate(e.target.value)}
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3 py-2 text-[#F5F1E8]"
                  required
                />
              </div>
              <label className="flex items-center gap-2 text-[#F5F1E8]/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blockFullDay}
                  onChange={(e) => setBlockFullDay(e.target.checked)}
                  className="accent-[#D6A53B]"
                />
                <span>مسدودسازی کل روز (تعطیلی)</span>
              </label>
              {!blockFullDay && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[#F5F1E8]/65 mb-1">ساعت شروع</label>
                    <input
                      type="time"
                      value={blockStart}
                      onChange={(e) => setBlockStart(e.target.value)}
                      className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3 py-2 text-[#F5F1E8]"
                    />
                  </div>
                  <div>
                    <label className="block text-[#F5F1E8]/65 mb-1">صندلی (خالی = همه)</label>
                    <input
                      type="number"
                      min={1}
                      max={chairCount}
                      value={blockChair}
                      onChange={(e) => setBlockChair(e.target.value)}
                      placeholder="همه صندلی‌ها"
                      className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3 py-2 text-[#F5F1E8]"
                    />
                  </div>
                </div>
              )}
              <div>
                <label className="block text-[#F5F1E8]/65 mb-1">دلیل (اختیاری)</label>
                <input
                  type="text"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  placeholder="تعطیل رسمی / سرویس تجهیزات..."
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3 py-2 text-[#F5F1E8]"
                />
              </div>
              <button
                type="submit"
                className="btn-gold-primary w-full py-2.5 rounded-xl font-bold cursor-pointer"
              >
                ثبت مسدودسازی
              </button>
            </form>

            <div className="pt-3 border-t border-white/8 space-y-2 text-xs">
              {blockedList.length === 0 ? (
                <p className="text-[#F5F1E8]/45">مورد مسدودی ثبت نشده است.</p>
              ) : (
                blockedList.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#0a0a09] border border-white/8 px-3 py-2"
                  >
                    <div>
                      <p className="text-[#F5F1E8]">{formatJalaliFull(b.blockDate)}</p>
                      <p className="text-[#F5F1E8]/55">
                        {b.isFullDay
                          ? 'کل روز'
                          : `ساعت ${toPersianDigits(b.startTime || '')}`}
                        {b.chairNumber ? ` · صندلی ${toPersianDigits(b.chairNumber)}` : ''}
                        {b.reason ? ` · ${b.reason}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeBlockedSlot(b.id)}
                      className="p-1.5 text-red-400 hover:bg-red-950/40 rounded-md cursor-pointer"
                      aria-label="حذف"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SOCIAL & MAP LINKS */}
      {tab === 'social' && (
        <form onSubmit={saveSocial} className="surface-card rounded-2xl p-6 max-w-2xl space-y-4 text-xs">
          <h2 className="text-base font-bold text-[#F5F1E8]">
            لینک‌های شبکه‌های اجتماعی، نقشه و تماس
          </h2>
          <p className="text-[#F5F1E8]/60">
            لینک‌هایی که خالی بمانند به صورت خودکار در صفحه اصلی و فوتر مخفی خواهند شد.
          </p>
          {[
            { label: 'لینک اینستاگرام (Instagram URL)', val: instagramUrl, set: setInstagramUrl, ph: 'https://instagram.com/modstyle' },
            { label: 'لینک گوگل مپ (Google Maps URL)', val: googleMapsUrl, set: setGoogleMapsUrl, ph: 'https://maps.google.com/?q=...' },
            { label: 'لینک نشان (Neshan URL)', val: neshanUrl, set: setNeshanUrl, ph: 'https://nshn.ir/...' },
          ].map((f) => (
            <div key={f.label}>
              <label className="block text-[#F5F1E8]/70 mb-1">{f.label}</label>
              <input
                type="url"
                dir="ltr"
                value={f.val}
                onChange={(e) => f.set(e.target.value)}
                placeholder={f.ph}
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left"
              />
            </div>
          ))}
          <div>
            <label className="block text-[#F5F1E8]/70 mb-1">شماره تماس سالن</label>
            <input
              type="text"
              dir="ltr"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="09369165097"
              className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[#F5F1E8]/70 mb-1">آدرس سالن</label>
            <textarea
              rows={2}
              value={contactAddress}
              onChange={(e) => setContactAddress(e.target.value)}
              placeholder="آدرس دقیق سالن مد استایل..."
              className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8]"
            />
          </div>
          <button
            type="submit"
            className="btn-gold-primary px-6 py-2.5 rounded-xl font-bold cursor-pointer"
          >
            ذخیره لینک‌ها و اطلاعات تماس
          </button>
        </form>
      )}

      {/* TAB 6: NOTIFICATIONS & AUDIT */}
      {tab === 'notifications' && (
        <div className="space-y-6">
          <div className="surface-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs">
              <p className="font-bold text-sm text-[#F5F1E8]">
                وضعیت درگاه پیامک ایران ({overview?.smsGateway.provider || 'kavenegar'})
              </p>
              <p className="mt-1 text-[#F5F1E8]/65">
                {overview?.smsGateway.configured
                  ? 'متصل و آماده ارسال واقعی پیامک‌های تایید، یادآوری ۲۰ دقیقه قبل و پیگیری دوره‌ای.'
                  : 'کلید API درگاه پیامک روی سرور تنظیم نشده است. متغیرهای SMS_GATEWAY_PROVIDER و SMS_GATEWAY_API_KEY را در تنظیمات سرور ثبت کنید.'}
              </p>
            </div>
            <button
              type="button"
              onClick={runNotificationQueue}
              className="btn-gold-primary px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer"
            >
              اجرای صف پیامک‌های سررسید
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="surface-card rounded-2xl p-5">
              <h3 className="text-sm font-bold text-[#F5F1E8] mb-3">
                پیامک‌های زمان‌بندی شده ({toPersianDigits(jobs.length)})
              </h3>
              <div className="space-y-2.5 max-h-80 overflow-y-auto text-xs">
                {jobs.length === 0 ? (
                  <p className="text-[#F5F1E8]/45">موردی در صف نیست.</p>
                ) : (
                  jobs.map((j) => (
                    <div
                      key={j.id}
                      className="rounded-lg bg-[#0a0a09] border border-white/8 p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-[#FFC451]">
                        <span>{JOB_TYPE_FA[j.jobType] || j.jobType}</span>
                        <span className="text-[#F5F1E8]/65">{j.status}</span>
                      </div>
                      <p className="mt-1 text-[#F5F1E8]/75 tabular-nums">
                        گیرنده: <span dir="ltr">{toPersianDigits(j.recipientPhone)}</span> · زمان:{' '}
                        {formatJalaliTimestamp(j.scheduledFor)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="surface-card rounded-2xl p-5">
              <h3 className="text-sm font-bold text-[#F5F1E8] mb-3">
                گزارش رویدادهای امنیتی (Audit Log)
              </h3>
              <div className="space-y-2 max-h-80 overflow-y-auto text-xs">
                {audits.length === 0 ? (
                  <p className="text-[#F5F1E8]/45">رویدادی ثبت نشده است.</p>
                ) : (
                  audits.map((au) => (
                    <div
                      key={au.id}
                      className="flex items-center justify-between gap-2 border-b border-white/6 pb-2"
                    >
                      <div>
                        <span className="font-mono text-[#FFC451]">{au.action}</span>
                        <span className="mx-1.5 text-[#F5F1E8]/40">·</span>
                        <span className="text-[#F5F1E8]/70">{au.actorPhone || au.actorRole}</span>
                      </div>
                      <span className="text-[#F5F1E8]/45 tabular-nums shrink-0">
                        {formatJalaliTimestamp(au.createdAt)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {logs.length > 0 && (
            <div className="surface-card rounded-2xl p-5">
              <h3 className="text-sm font-bold text-[#F5F1E8] mb-3">تاریخچه ارسال پیامک</h3>
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                {logs.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/6 pb-2">
                    <span>
                      {JOB_TYPE_FA[l.jobType] || l.jobType} ·{' '}
                      <span dir="ltr" className="tabular-nums">{toPersianDigits(l.recipientPhone)}</span>
                    </span>
                    <span className="text-[#F5F1E8]/60">
                      {l.provider} · {l.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: ADMINISTRATOR MANAGEMENT */}
      {tab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 surface-card rounded-2xl p-5">
            <h2 className="text-base font-bold text-[#F5F1E8] mb-4">لیست مدیران مجاز</h2>
            <div className="space-y-3 text-xs">
              {adminList.map((adm) => (
                <div
                  key={adm.id}
                  className="rounded-xl bg-[#0a0a09] border border-[#D6A53B]/20 p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-bold text-sm text-[#F5F1E8]">
                      {adm.fullName || 'مدیر'}
                      {adm.isPrimaryOwner && (
                        <span className="mr-2 text-xs text-[#FFC451]">· مالک اصلی</span>
                      )}
                    </p>
                    <p className="mt-1 text-[#F5F1E8]/70 tabular-nums">
                      <span dir="ltr">{toPersianDigits(adm.phone)}</span> · {ROLE_FA[adm.role]} · وضعیت:{' '}
                      {adm.status === 'active'
                        ? 'فعال'
                        : adm.status === 'invited'
                          ? 'دعوت‌شده (در انتظار تایید شماره)'
                          : 'لغو شده'}
                    </p>
                  </div>

                  {user.isPrimaryOwner && adm.status !== 'revoked' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleAdminSms(adm)}
                        className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                          adm.receiveBookingSms
                            ? 'border-[#D6A53B]/50 text-[#FFC451]'
                            : 'border-white/15 text-[#F5F1E8]/50'
                        }`}
                      >
                        {adm.receiveBookingSms ? 'پیامک رزرو: فعال' : 'پیامک رزرو: خاموش'}
                      </button>
                      {!adm.isPrimaryOwner && (
                        <button
                          type="button"
                          onClick={() => revokeAdmin(adm.id)}
                          className="p-2 rounded-lg border border-red-500/35 text-red-400 hover:bg-red-950/40 cursor-pointer"
                          title="حذف مدیر"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 surface-card rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <UserPlus className="w-4 h-4 text-[#D6A53B]" />
              <h2 className="text-base font-bold text-[#F5F1E8]">افزودن مدیر جدید</h2>
            </div>

            {!user.isPrimaryOwner ? (
              <p className="text-xs text-[#F5F1E8]/60 leading-relaxed">
                فقط مدیر ارشد اصلی (شماره {toPersianDigits('09369165097')}) اجازه افزودن، حذف یا تغییر نقش مدیران را دارد.
              </p>
            ) : (
              <form onSubmit={inviteAdmin} className="space-y-3 text-xs">
                <div>
                  <label className="block text-[#F5F1E8]/70 mb-1">شماره موبایل ایرانی</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={newAdminPhone}
                    onChange={(e) => setNewAdminPhone(e.target.value)}
                    placeholder="09123456789"
                    className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left tabular-nums"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/70 mb-1">نام و نام خانوادگی</label>
                  <input
                    type="text"
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="نام مدیر"
                    className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8]"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/70 mb-1">ایمیل گوگل (اختیاری جهت ورود با گوگل)</label>
                  <input
                    type="email"
                    dir="ltr"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="staff@example.com"
                    className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left"
                  />
                </div>
                <div>
                  <label className="block text-[#F5F1E8]/70 mb-1">نقش و سطح دسترسی</label>
                  <select
                    value={newAdminRole}
                    onChange={(e) =>
                      setNewAdminRole(
                        e.target.value as 'manager' | 'receptionist' | 'super_admin',
                      )
                    }
                    className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 px-3.5 py-2.5 text-sm text-[#F5F1E8]"
                  >
                    <option value="manager">مدیر داخلی (Manager)</option>
                    <option value="receptionist">پذیرش (Receptionist)</option>
                    <option value="super_admin">مدیر ارشد کمکی (بدون حق تغییر مالک)</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-[#F5F1E8]/80 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={newAdminSms}
                    onChange={(e) => setNewAdminSms(e.target.checked)}
                    className="accent-[#D6A53B]"
                  />
                  <span>دریافت پیامک اطلاع‌رسانی برای هر رزرو جدید</span>
                </label>
                <button
                  type="submit"
                  className="btn-gold-primary w-full py-2.5 rounded-xl font-bold cursor-pointer mt-2"
                >
                  ثبت و ارسال دعوت‌نامه مدیریت
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
