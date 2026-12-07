import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  LogOut,
  Plus,
  User,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  formatJalaliCard,
  formatJalaliFull,
  formatPriceToman,
  getUpcomingTehranDates,
  toPersianDigits,
} from '../lib/jalali.ts';
import type { CustomerAppointment, DayAvailability } from '../types.ts';

interface CustomerDashboardProps {
  onBookNew: () => void;
  onOpenAdmin?: () => void;
}

const STATUS_LABELS: Record<string, { label: string; tone: string }> = {
  confirmed: { label: 'تایید شده', tone: 'text-[#FFC451]' },
  completed: { label: 'انجام شده', tone: 'text-emerald-400' },
  cancelled: { label: 'لغو شده', tone: 'text-red-400' },
  rescheduled: { label: 'تغییر زمان یافته', tone: 'text-sky-400' },
};

export function CustomerDashboard({
  onBookNew,
  onOpenAdmin,
}: CustomerDashboardProps) {
  const { user, apiFetch, setUser, logout } = useAuth();
  const [appointments, setAppointments] = useState<CustomerAppointment[]>([]);
  const [todayIso, setTodayIso] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Profile state
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [smsOn, setSmsOn] = useState(user?.smsNotificationsEnabled ?? true);
  const [remOn, setRemOn] = useState(user?.reminderEnabled ?? true);
  const [followOn, setFollowOn] = useState(user?.followUpEnabled ?? true);
  const [savingProfile, setSavingProfile] = useState(false);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<CustomerAppointment | null>(null);
  const dates = useMemo(() => getUpcomingTehranDates(21), []);
  const [newDate, setNewDate] = useState('');
  const [newTime, setNewTime] = useState<string | null>(null);
  const [rescheduleAvail, setRescheduleAvail] = useState<DayAvailability | null>(null);
  const [busyActionId, setBusyActionId] = useState<number | null>(null);

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        appointments: CustomerAppointment[];
        todayIso: string;
      }>('/api/appointments/mine');
      setAppointments(data.appointments);
      setTodayIso(data.todayIso);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت نوبت‌ها.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  useEffect(() => {
    if (!rescheduleTarget || !newDate) return;
    let active = true;
    const params = new URLSearchParams({
      date: newDate,
      serviceId: String(rescheduleTarget.serviceId),
      excludeAppointmentId: String(rescheduleTarget.id),
    });
    fetch(`/api/availability?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (active) {
          setRescheduleAvail(data);
          setNewTime(null);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [rescheduleTarget, newDate]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ user: typeof user }>('/api/customer/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: fullName.trim() || undefined,
          phone: phone.trim() || undefined,
          smsNotificationsEnabled: smsOn,
          reminderEnabled: remOn,
          followUpEnabled: followOn,
        }),
      });
      if (res.user) setUser(res.user);
      setMessage('تنظیمات حساب کاربری و اعلان‌ها ذخیره شد.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره پروفایل.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleCancel = async (appt: CustomerAppointment) => {
    setBusyActionId(appt.id);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/api/appointments/${appt.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'لغو توسط مشتری از پنل کاربری' }),
      });
      setMessage(`نوبت ${appt.bookingCode} لغو شد و پیامک‌های یادآوری در صف متوقف گردیدند.`);
      await loadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'لغو نوبت ناموفق بود.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !newDate || !newTime) return;
    setBusyActionId(rescheduleTarget.id);
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/api/appointments/${rescheduleTarget.id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({
          appointmentDate: newDate,
          startTime: newTime,
        }),
      });
      setMessage('زمان نوبت با موفقیت تغییر یافت و یادآوری‌های جدید زمان‌بندی شدند.');
      setRescheduleTarget(null);
      await loadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تغییر زمان نوبت انجام نشد.');
    } finally {
      setBusyActionId(null);
    }
  };

  const upcoming = appointments.filter(
    (a) => a.status === 'confirmed' && (!todayIso || a.appointmentDate >= todayIso),
  );
  const past = appointments.filter(
    (a) => a.status !== 'confirmed' || (todayIso && a.appointmentDate < todayIso),
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 md:py-14">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-8">
        <div>
          <p className="text-xs text-[#D6A53B] mb-1">پنل کاربری مشتریان</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#F5F1E8]">
            خوش آمدید، {user?.fullName || 'مشتری گرامی'}
          </h1>
          <p className="mt-1 text-xs text-[#F5F1E8]/60 tabular-nums">
            {user?.phone ? toPersianDigits(user.phone) : 'شماره موبایل ثبت نشده'}
            {user?.email ? (
              <>
                <span className="mx-2 text-[#D6A53B]/45">·</span>
                <span dir="ltr">{user.email}</span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {user && user.role !== 'customer' && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="px-4 py-2.5 rounded-xl border border-[#FFC451]/55 text-xs font-semibold text-[#FFC451] hover:bg-[#D6A53B]/15 cursor-pointer whitespace-nowrap"
            >
              ورود به پنل مدیریت
            </button>
          )}
          <button
            type="button"
            onClick={onBookNew}
            className="btn-gold-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>رزرو نوبت جدید</span>
          </button>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-white/15 text-xs text-[#F5F1E8]/75 hover:text-red-300 hover:border-red-400/40 cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج</span>
          </button>
        </div>
      </div>

      {message && (
        <div className="mb-6 flex items-center gap-2 rounded-xl border border-[#D6A53B]/45 bg-[#D6A53B]/10 px-4 py-3 text-xs text-[#FFE6A3]">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-[#FFC451]" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div className="mb-6 rounded-xl border border-red-500/35 bg-red-950/35 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Appointments column */}
        <div className="lg:col-span-8 space-y-8">
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold text-[#F5F1E8]">نوبت‌های پیش‌رو</h2>
              <span className="text-xs text-[#F5F1E8]/55 tabular-nums">
                {toPersianDigits(upcoming.length)} نوبت فعال
              </span>
            </div>

            {loading ? (
              <p className="py-8 text-center text-sm text-[#F5F1E8]/55">در حال بارگذاری...</p>
            ) : upcoming.length === 0 ? (
              <div className="py-10 text-center border border-dashed border-[#D6A53B]/20 rounded-xl">
                <p className="text-sm text-[#F5F1E8]/65">هنوز نوبت فعالی ندارید.</p>
                <button
                  type="button"
                  onClick={onBookNew}
                  className="mt-3 text-xs font-semibold text-[#FFC451] hover:underline cursor-pointer"
                >
                  اولین نوبت خود را رزرو کنید
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {upcoming.map((appt) => (
                  <div
                    key={appt.id}
                    className="rounded-xl bg-[#0a0a09] border border-[#D6A53B]/24 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#F5F1E8]/60 mb-1">
                        <span className="font-mono text-[#FFC451]" dir="ltr">
                          {appt.bookingCode}
                        </span>
                        <span>·</span>
                        <span className="text-[#FFC451]">تایید شده</span>
                        <span>·</span>
                        <span className="tabular-nums">
                          صندلی {toPersianDigits(appt.chairNumber)}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[#F5F1E8]">
                        {appt.serviceNameFa}
                      </h3>
                      <p className="mt-1 text-xs text-[#F5F1E8]/72 tabular-nums">
                        {formatJalaliFull(appt.appointmentDate)} — ساعت{' '}
                        {toPersianDigits(appt.startTime)} تا {toPersianDigits(appt.endTime)}
                      </p>
                      <p className="mt-1 text-xs text-[#F5F1E8]/55 tabular-nums">
                        {formatPriceToman(appt.priceSnapshotToman)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyActionId === appt.id}
                        onClick={() => {
                          setRescheduleTarget(appt);
                          setNewDate(
                            dates.find((d) => !formatJalaliCard(d).isFriday) ?? dates[0],
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#D6A53B]/40 text-xs text-[#FFC451] hover:bg-[#D6A53B]/10 cursor-pointer"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        <span>تغییر زمان</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyActionId === appt.id}
                        onClick={() => handleCancel(appt)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-500/35 text-xs text-red-300 hover:bg-red-950/40 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>لغو</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <h2 className="text-lg font-bold text-[#F5F1E8] mb-4">سوابق نوبت‌ها</h2>
            {past.length === 0 ? (
              <p className="text-xs text-[#F5F1E8]/55 py-4">سابقه‌ای ثبت نشده است.</p>
            ) : (
              <div className="divide-y divide-white/8">
                {past.map((appt) => {
                  const st = STATUS_LABELS[appt.status] || {
                    label: appt.status,
                    tone: 'text-[#F5F1E8]/60',
                  };
                  return (
                    <div
                      key={appt.id}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-sm text-[#F5F1E8]">
                          {appt.serviceNameFa}
                        </span>
                        <span className="mx-2 text-[#D6A53B]/45">·</span>
                        <span className="font-mono text-[#F5F1E8]/55" dir="ltr">
                          {appt.bookingCode}
                        </span>
                        <p className="mt-1 text-[#F5F1E8]/60 tabular-nums">
                          {formatJalaliFull(appt.appointmentDate)} · ساعت{' '}
                          {toPersianDigits(appt.startTime)} · صندلی{' '}
                          {toPersianDigits(appt.chairNumber)}
                        </p>
                      </div>
                      <span className={`font-semibold ${st.tone}`}>{st.label}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Profile & Notification preferences */}
        <div className="lg:col-span-4">
          <form onSubmit={handleSaveProfile} className="surface-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-[#D6A53B]/18">
              <User className="w-4 h-4 text-[#D6A53B]" />
              <h2 className="text-base font-bold text-[#F5F1E8]">مشخصات و اعلان‌ها</h2>
            </div>

            <div>
              <label className="block text-xs text-[#F5F1E8]/70 mb-1" htmlFor="prof-name">
                نام و نام خانوادگی
              </label>
              <input
                id="prof-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/22 px-3.5 py-2.5 text-sm text-[#F5F1E8]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#F5F1E8]/70 mb-1" htmlFor="prof-phone">
                شماره موبایل (ایران)
              </label>
              <input
                id="prof-phone"
                type="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09123456789"
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/22 px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left tabular-nums"
              />
            </div>

            <div className="pt-3 border-t border-white/8 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#D6A53B]">
                <Bell className="w-3.5 h-3.5" />
                <span>تنظیمات پیامک خودکار</span>
              </div>

              <label className="flex items-center justify-between gap-2 text-xs text-[#F5F1E8]/80 cursor-pointer">
                <span>پیامک تایید رزرو و لغو</span>
                <input
                  type="checkbox"
                  checked={smsOn}
                  onChange={(e) => setSmsOn(e.target.checked)}
                  className="accent-[#D6A53B] w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-[#F5F1E8]/80 cursor-pointer">
                <span>یادآوری ۲۰ دقیقه قبل از نوبت</span>
                <input
                  type="checkbox"
                  checked={remOn}
                  onChange={(e) => setRemOn(e.target.checked)}
                  className="accent-[#D6A53B] w-4 h-4"
                />
              </label>
              <label className="flex items-center justify-between gap-2 text-xs text-[#F5F1E8]/80 cursor-pointer">
                <span>یادآوری دوره‌ای تمدید (مثلاً فید ریش)</span>
                <input
                  type="checkbox"
                  checked={followOn}
                  onChange={(e) => setFollowOn(e.target.checked)}
                  className="accent-[#D6A53B] w-4 h-4"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={savingProfile}
              className="btn-gold-primary w-full py-2.5 rounded-xl text-xs font-bold disabled:opacity-50 cursor-pointer"
            >
              {savingProfile ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
            </button>
          </form>
        </div>
      </div>

      {/* Reschedule modal */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
          role="dialog"
          aria-modal="true"
        >
          <div className="glass-gold-panel w-full max-w-lg rounded-2xl p-6">
            <h3 className="text-lg font-bold text-[#F5F1E8]">
              تغییر زمان نوبت ({rescheduleTarget.serviceNameFa})
            </h3>
            <p className="mt-1 text-xs text-[#F5F1E8]/65">
              تاریخ و ساعت جدید را انتخاب کنید. یادآوری‌های قبلی به صورت خودکار جایگزین می‌شوند.
            </p>

            <div className="mt-4">
              <label className="block text-xs text-[#F5F1E8]/75 mb-1.5">تاریخ جدید</label>
              <select
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/30 px-3.5 py-2.5 text-sm text-[#F5F1E8]"
              >
                {dates
                  .filter((d) => !formatJalaliCard(d).isFriday)
                  .map((iso) => (
                    <option key={iso} value={iso}>
                      {formatJalaliFull(iso)}
                    </option>
                  ))}
              </select>
            </div>

            <div className="mt-4">
              <p className="text-xs text-[#F5F1E8]/75 mb-2">ساعت‌های آزاد</p>
              {rescheduleAvail?.isClosed ? (
                <p className="text-xs text-red-300">{rescheduleAvail.closedReason}</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {(rescheduleAvail?.slots ?? []).map((slot) => (
                    <button
                      key={slot.startTime}
                      type="button"
                      disabled={!slot.isAvailable}
                      onClick={() => setNewTime(slot.startTime)}
                      className={`py-2.5 rounded-lg text-xs border tabular-nums ${
                        !slot.isAvailable
                          ? 'bg-[#080808] border-white/5 text-[#F5F1E8]/25 cursor-not-allowed'
                          : newTime === slot.startTime
                            ? 'bg-[#D6A53B] border-[#FFC451] text-[#050505] font-bold cursor-pointer'
                            : 'bg-[#0c0b09] border-[#D6A53B]/25 text-[#F5F1E8] hover:border-[#FFC451] cursor-pointer'
                      }`}
                    >
                      {toPersianDigits(slot.startTime)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-white/15 text-xs text-[#F5F1E8]/75 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={!newTime || busyActionId === rescheduleTarget.id}
                onClick={handleConfirmReschedule}
                className="btn-gold-primary px-5 py-2.5 rounded-xl text-xs font-bold disabled:opacity-45 cursor-pointer"
              >
                تایید زمان جدید
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
