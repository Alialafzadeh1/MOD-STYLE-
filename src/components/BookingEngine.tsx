import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  Scissors,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import {
  formatJalaliCard,
  formatJalaliFull,
  formatPriceToman,
  getUpcomingTehranDates,
  toPersianDigits,
} from '../lib/jalali.ts';
import { normalizeIranPhone } from '../lib/phone.ts';
import type {
  BarberService,
  BusinessSettings,
  DayAvailability,
} from '../types.ts';

interface BookingEngineProps {
  services: BarberService[];
  settings: BusinessSettings;
  preselectedServiceId: number | null;
  onRequireAuth: () => void;
  onGoToDashboard: () => void;
}

interface ConfirmedReceipt {
  bookingCode: string;
  serviceNameFa: string;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  chairNumber: number;
  customerPhone: string;
  smsNotice: string;
}

export function BookingEngine({
  services,
  settings,
  preselectedServiceId,
  onRequireAuth,
  onGoToDashboard,
}: BookingEngineProps) {
  const { user, apiFetch, refreshSession } = useAuth();
  const dates = useMemo(() => getUpcomingTehranDates(21), []);

  // Pick first non-Friday date by default
  const initialDate = useMemo(
    () => dates.find((d) => !formatJalaliCard(d).isFriday) ?? dates[0],
    [dates],
  );

  const [selectedServiceId, setSelectedServiceId] = useState<number | null>(
    preselectedServiceId ?? services[0]?.id ?? null,
  );
  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [availability, setAvailability] = useState<DayAvailability | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState(user?.fullName || '');
  const [customerPhone, setCustomerPhone] = useState(user?.phone || '');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ConfirmedReceipt | null>(null);

  useEffect(() => {
    if (preselectedServiceId) {
      setSelectedServiceId(preselectedServiceId);
      setReceipt(null);
    } else if (!selectedServiceId && services.length > 0) {
      setSelectedServiceId(services[0].id);
    }
  }, [preselectedServiceId, services, selectedServiceId]);

  useEffect(() => {
    if (user?.fullName && !customerName) setCustomerName(user.fullName);
    if (user?.phone && !customerPhone) setCustomerPhone(user.phone);
  }, [user, customerName, customerPhone]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoadingSlots(true);
      setSelectedTime(null);
      setError(null);
      try {
        const params = new URLSearchParams({ date: selectedDate });
        if (selectedServiceId) params.set('serviceId', String(selectedServiceId));
        const resp = await fetch(`/api/availability?${params.toString()}`);
        const data = (await resp.json()) as DayAvailability & { error?: string };
        if (!active) return;
        if (!resp.ok) {
          setError(data.error || 'خطا در بررسی ظرفیت.');
          setAvailability(null);
        } else {
          setAvailability(data);
        }
      } catch {
        if (active) setError('خطا در دریافت زمان‌های آزاد.');
      } finally {
        if (active) setLoadingSlots(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [selectedDate, selectedServiceId]);

  const activeService = services.find((s) => s.id === selectedServiceId) ?? null;

  const handleConfirm = async () => {
    setError(null);
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!selectedServiceId || !selectedTime) {
      setError('لطفاً خدمت، تاریخ و ساعت نوبت را انتخاب کنید.');
      return;
    }
    const phoneToUse = normalizeIranPhone(customerPhone || user.phone || '');
    if (!phoneToUse) {
      setError(
        'برای ثبت نوبت و ارسال پیامک یادآوری، شماره موبایل معتبر ایرانی (09XXXXXXXXX) وارد کنید.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        appointment: ConfirmedReceipt;
        smsNotice: string;
      }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          serviceId: selectedServiceId,
          appointmentDate: selectedDate,
          startTime: selectedTime,
          customerName: customerName.trim() || undefined,
          customerPhone: phoneToUse,
          notes: notes.trim() || undefined,
        }),
      });

      setReceipt({
        ...res.appointment,
        smsNotice: res.smsNotice,
      });
      await refreshSession();
      // Refresh slot availability in background
      const params = new URLSearchParams({
        date: selectedDate,
        serviceId: String(selectedServiceId),
      });
      const fresh = await fetch(`/api/availability?${params.toString()}`).then((r) =>
        r.json(),
      );
      setAvailability(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت نوبت با خطا مواجه شد.');
    } finally {
      setSubmitting(false);
    }
  };

  if (receipt) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-14">
        <div className="glass-gold-panel rounded-2xl p-7 sm:p-10 text-center">
          <div className="w-14 h-14 rounded-full bg-[#D6A53B]/18 border border-[#D6A53B]/50 flex items-center justify-center mx-auto mb-5">
            <CheckCircle2 className="w-7 h-7 text-[#FFC451]" />
          </div>
          <h2 className="text-2xl font-bold text-[#F5F1E8]">
            نوبت شما با موفقیت ثبت شد
          </h2>
          <p className="mt-2 text-sm text-[#F5F1E8]/70">{receipt.smsNotice}</p>

          <div className="mt-7 rounded-xl bg-[#090909] border border-[#D6A53B]/25 p-5 text-right space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-white/6 pb-2.5">
              <span className="text-[#F5F1E8]/60">کد پیگیری رزرو</span>
              <span className="font-mono font-bold text-[#FFC451] tabular-nums" dir="ltr">
                {receipt.bookingCode}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-white/6 pb-2.5">
              <span className="text-[#F5F1E8]/60">خدمت انتخابی</span>
              <span className="font-semibold text-[#F5F1E8]">{receipt.serviceNameFa}</span>
            </div>
            <div className="flex items-center justify-between border-b border-white/6 pb-2.5">
              <span className="text-[#F5F1E8]/60">تاریخ</span>
              <span className="text-[#F5F1E8]">{formatJalaliFull(receipt.appointmentDate)}</span>
            </div>
            <div className="flex items-center justify-between border-b border-white/6 pb-2.5">
              <span className="text-[#F5F1E8]/60">ساعت</span>
              <span className="tabular-nums text-[#F5F1E8]">
                {toPersianDigits(receipt.startTime)} تا {toPersianDigits(receipt.endTime)}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-white/6 pb-2.5">
              <span className="text-[#F5F1E8]/60">صندلی اختصاص‌یافته</span>
              <span className="tabular-nums text-[#FFC451] font-semibold">
                صندلی شماره {toPersianDigits(receipt.chairNumber)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#F5F1E8]/60">شماره تماس</span>
              <span className="tabular-nums text-[#F5F1E8]" dir="ltr">
                {toPersianDigits(receipt.customerPhone)}
              </span>
            </div>
          </div>

          <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={onGoToDashboard}
              className="btn-gold-primary w-full sm:w-auto px-6 py-3 rounded-xl text-sm font-bold cursor-pointer"
            >
              مشاهده نوبت‌های من
            </button>
            <button
              type="button"
              onClick={() => {
                setReceipt(null);
                setSelectedTime(null);
                setNotes('');
              }}
              className="w-full sm:w-auto px-6 py-3 rounded-xl border border-[#D6A53B]/35 text-sm text-[#F5F1E8] hover:border-[#FFC451] cursor-pointer"
            >
              رزرو نوبت جدید
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 md:py-14">
      <div className="mb-8 flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div>
          <p className="text-xs text-[#D6A53B] mb-2">سامانه رزرو آنلاین · وقت تهران</p>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#F5F1E8]">
            رزرو نوبت در مد استایل
          </h1>
          <p className="mt-2 text-sm text-[#F5F1E8]/65">
            شنبه تا پنج‌شنبه از ساعت {toPersianDigits('16:00')} تا {toPersianDigits('22:00')}
            <span className="mx-2 text-[#D6A53B]/50">·</span>
            ظرفیت هم‌زمان {toPersianDigits(settings.chairCount)} صندلی
            <span className="mx-2 text-[#D6A53B]/50">·</span>
            جمعه‌ها تعطیل
          </p>
        </div>

        {!user && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[#D6A53B]/45 text-xs font-semibold text-[#FFC451] hover:bg-[#D6A53B]/10 self-start md:self-auto whitespace-nowrap cursor-pointer"
          >
            <UserCheck className="w-4 h-4" />
            <span>برای ثبت نهایی وارد شوید</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main selection column */}
        <div className="lg:col-span-8 space-y-8">
          {/* Step 1: Service */}
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center gap-2.5 mb-5">
              <Scissors className="w-5 h-5 text-[#D6A53B]" />
              <h2 className="text-lg font-bold text-[#F5F1E8]">۱. انتخاب خدمت</h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {services.map((svc) => {
                const active = svc.id === selectedServiceId;
                return (
                  <button
                    key={svc.id}
                    type="button"
                    onClick={() => setSelectedServiceId(svc.id)}
                    className={`text-right rounded-xl p-3.5 flex items-center gap-3.5 border transition-all cursor-pointer ${
                      active
                        ? 'bg-[#1a160d] border-[#FFC451] shadow-[0_0_24px_-10px_rgba(255,196,81,0.5)]'
                        : 'bg-[#0a0a09] border-[#D6A53B]/16 hover:border-[#D6A53B]/45'
                    }`}
                  >
                    <div className="w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-[#141210] border border-[#D6A53B]/20">
                      {svc.imageUrl ? (
                        <img
                          src={svc.imageUrl}
                          alt={svc.nameFa}
                          className="w-full h-full object-cover"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#D6A53B]/40">
                          <Scissors className="w-5 h-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm text-[#F5F1E8] truncate">{svc.nameFa}</p>
                      <p className="mt-1 text-xs text-[#F5F1E8]/60 tabular-nums">
                        {toPersianDigits(svc.durationMinutes)} دقیقه
                        {svc.followUpDays ? (
                          <>
                            <span className="mx-1 text-[#D6A53B]/45">·</span>
                            یادآوری {toPersianDigits(svc.followUpDays)} روزه
                          </>
                        ) : null}
                      </p>
                      <p className="mt-1 text-xs text-[#FFC451] tabular-nums truncate">
                        {formatPriceToman(svc.priceToman)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Persian Date */}
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2.5">
                <CalendarDays className="w-5 h-5 text-[#D6A53B]" />
                <h2 className="text-lg font-bold text-[#F5F1E8]">۲. انتخاب تاریخ (تقویم شمسی)</h2>
              </div>
              <span className="text-xs text-[#F5F1E8]/60 hidden sm:inline">
                {formatJalaliFull(selectedDate)}
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 gap-2.5">
              {dates.map((iso) => {
                const info = formatJalaliCard(iso);
                const selected = iso === selectedDate;
                return (
                  <button
                    key={iso}
                    type="button"
                    disabled={info.isFriday}
                    onClick={() => setSelectedDate(iso)}
                    className={`rounded-xl py-3 px-2 text-center border transition-all ${
                      info.isFriday
                        ? 'bg-[#080808] border-white/6 text-[#F5F1E8]/28 cursor-not-allowed'
                        : selected
                          ? 'bg-[#D6A53B] border-[#FFC451] text-[#050505] font-bold cursor-pointer'
                          : 'bg-[#0b0a09] border-[#D6A53B]/18 text-[#F5F1E8] hover:border-[#D6A53B]/55 cursor-pointer'
                    }`}
                  >
                    <div className="text-[11px] opacity-80 truncate">{info.weekday}</div>
                    <div className="text-lg font-bold my-0.5 tabular-nums">{info.day}</div>
                    <div className="text-[10px] opacity-75 truncate">
                      {info.isFriday ? 'تعطیل' : info.month}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 3: Time Slot */}
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div className="flex items-center gap-2.5">
                <Clock className="w-5 h-5 text-[#D6A53B]" />
                <h2 className="text-lg font-bold text-[#F5F1E8]">۳. انتخاب ساعت نوبت</h2>
              </div>
              {availability && !availability.isClosed && (
                <span className="text-xs text-[#F5F1E8]/60 tabular-nums">
                  هر نوبت {toPersianDigits(availability.durationMinutes)} دقیقه
                </span>
              )}
            </div>

            {loadingSlots ? (
              <div className="py-10 text-center text-sm text-[#F5F1E8]/55">
                در حال بررسی ظرفیت لحظه‌ای صندلی‌ها...
              </div>
            ) : availability?.isClosed ? (
              <div className="rounded-xl border border-[#D6A53B]/25 bg-[#0c0b09] p-6 text-center text-sm text-[#F5F1E8]/75">
                {availability.closedReason || 'سالن در این تاریخ تعطیل است.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {(availability?.slots ?? []).map((slot) => {
                  const chosen = selectedTime === slot.startTime;
                  return (
                    <button
                      key={slot.startTime}
                      type="button"
                      disabled={!slot.isAvailable}
                      onClick={() => setSelectedTime(slot.startTime)}
                      className={`rounded-xl p-4 text-center border transition-all ${
                        !slot.isAvailable
                          ? 'bg-[#080808] border-white/6 text-[#F5F1E8]/30 cursor-not-allowed'
                          : chosen
                            ? 'bg-[#1c170d] border-[#FFC451] text-[#FFC451] shadow-[0_0_24px_-10px_rgba(255,196,81,0.55)] cursor-pointer'
                            : 'bg-[#0b0a09] border-[#D6A53B]/22 text-[#F5F1E8] hover:border-[#D6A53B]/65 cursor-pointer'
                      }`}
                    >
                      <div className="text-lg font-bold tabular-nums">
                        {toPersianDigits(slot.startTime)}
                      </div>
                      <div className="mt-1 text-xs opacity-75 tabular-nums">
                        {slot.isAvailable
                          ? `${toPersianDigits(slot.remainingCapacity)} از ${toPersianDigits(slot.totalChairs)} صندلی آزاد`
                          : slot.reason || 'تکمیل ظرفیت'}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Sticky summary & confirm panel */}
        <div className="lg:col-span-4 lg:sticky lg:top-24">
          <div className="glass-gold-panel rounded-2xl p-6">
            <h3 className="text-lg font-bold text-[#F5F1E8] pb-4 border-b border-[#D6A53B]/20">
              خلاصه رزرو شما
            </h3>

            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#F5F1E8]/60">خدمت</dt>
                <dd className="font-semibold text-[#F5F1E8]">
                  {activeService?.nameFa || '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#F5F1E8]/60">تاریخ</dt>
                <dd className="text-[#F5F1E8] text-xs">{formatJalaliFull(selectedDate)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#F5F1E8]/60">ساعت شروع</dt>
                <dd className="font-semibold text-[#FFC451] tabular-nums">
                  {selectedTime ? toPersianDigits(selectedTime) : 'انتخاب نشده'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[#F5F1E8]/60">مدت زمان</dt>
                <dd className="tabular-nums text-[#F5F1E8]">
                  {toPersianDigits(activeService?.durationMinutes ?? 60)} دقیقه
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#D6A53B]/18">
                <dt className="text-[#F5F1E8]/70">تعرفه</dt>
                <dd className="font-bold text-[#FFC451] tabular-nums text-xs sm:text-sm">
                  {formatPriceToman(activeService?.priceToman)}
                </dd>
              </div>
            </dl>

            <div className="mt-6 space-y-3">
              <div>
                <label className="block text-xs text-[#F5F1E8]/70 mb-1" htmlFor="bk-name">
                  نام و نام خانوادگی
                </label>
                <input
                  id="bk-name"
                  type="text"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="نام شما"
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 focus:border-[#FFC451] px-3.5 py-2.5 text-sm text-[#F5F1E8]"
                />
              </div>

              <div>
                <label className="block text-xs text-[#F5F1E8]/70 mb-1" htmlFor="bk-phone">
                  شماره موبایل (جهت پیامک تایید و یادآوری)
                </label>
                <input
                  id="bk-phone"
                  type="tel"
                  dir="ltr"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="09123456789"
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 focus:border-[#FFC451] px-3.5 py-2.5 text-sm text-[#F5F1E8] text-left tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs text-[#F5F1E8]/70 mb-1" htmlFor="bk-notes">
                  توضیحات تکمیلی (اختیاری)
                </label>
                <textarea
                  id="bk-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="نکته خاصی درباره مدل مو یا ریش..."
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 focus:border-[#FFC451] px-3.5 py-2 text-sm text-[#F5F1E8] resize-none"
                />
              </div>
            </div>

            {error && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-950/40 p-3 text-xs text-red-200 leading-relaxed">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleConfirm}
              disabled={submitting || !selectedServiceId || !selectedTime}
              className="btn-gold-primary mt-5 w-full py-3.5 rounded-xl text-sm font-bold disabled:opacity-45 cursor-pointer"
            >
              {!user
                ? 'ورود و تایید نهایی نوبت'
                : submitting
                  ? 'در حال ثبت تراکنشی نوبت...'
                  : 'تایید و رزرو قطعی نوبت'}
            </button>

            <p className="mt-3 text-[11px] text-[#F5F1E8]/50 leading-relaxed text-center">
              تخصیص صندلی به صورت خودکار و بدون تداخل انجام می‌شود. یادآوری ۲۰ دقیقه قبل از نوبت ارسال خواهد شد.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
