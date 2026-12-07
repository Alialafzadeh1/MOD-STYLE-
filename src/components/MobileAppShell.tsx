import { useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CalendarCheck2,
  Home,
  Scissors,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { formatPriceToman, toPersianDigits } from '../lib/jalali.ts';
import type { BarberService, BusinessSettings } from '../types.ts';
import { BookingEngine } from './BookingEngine.tsx';
import { CrownIcon } from './CrownLogo.tsx';
import { CustomerDashboard } from './CustomerDashboard.tsx';
import { MobileInstallBanner } from './MobileInstallBanner.tsx';
import { SmartStyleMatcher } from './SmartStyleMatcher.tsx';

type MobileTab = 'home' | 'services' | 'book' | 'appointments' | 'style';

interface MobileAppShellProps {
  services: BarberService[];
  settings: BusinessSettings;
  onRequireAuth: () => void;
  onSwitchToWeb: () => void;
  onOpenAdmin: () => void;
}

const HERO_IMAGE = '/src/assets/images/hero_barber_cinematic_1796625264325.jpg';

export function MobileAppShell({
  services,
  settings,
  onRequireAuth,
  onSwitchToWeb,
  onOpenAdmin,
}: MobileAppShellProps) {
  const { user } = useAuth();
  const [tab, setTab] = useState<MobileTab>('home');
  const [pickedServiceId, setPickedServiceId] = useState<number | null>(null);

  const openBook = (serviceId?: number) => {
    if (serviceId) setPickedServiceId(serviceId);
    setTab('book');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div
      className="min-h-screen bg-[#050505] text-[#F5F1E8] pb-24 flex flex-col"
      dir="rtl"
    >
      {/* Native-style compact app header */}
      <header className="sticky top-0 z-40 h-14 px-4 flex items-center justify-between border-b border-[#D6A53B]/22 bg-[#070605]/95">
        <button
          type="button"
          onClick={onSwitchToWeb}
          className="inline-flex items-center gap-1 text-xs text-[#F5F1E8]/70 hover:text-[#FFC451] cursor-pointer"
        >
          <ArrowRight className="w-4 h-4" />
          <span>نسخه وب</span>
        </button>

        <div className="flex items-center gap-1.5" dir="ltr">
          <CrownIcon className="w-5 h-4" />
          <span className="font-en-serif text-sm font-bold tracking-[0.2em] text-gold-flat">
            MOD STYLE
          </span>
        </div>

        <button
          type="button"
          onClick={() => (user ? setTab('appointments') : onRequireAuth())}
          className="w-8 h-8 rounded-full border border-[#D6A53B]/45 bg-[#120f0a] flex items-center justify-center text-[#FFC451] cursor-pointer"
          aria-label="حساب کاربری"
        >
          <User className="w-4 h-4" />
        </button>
      </header>

      <div className="flex-1 max-w-2xl w-full mx-auto">
        {tab === 'home' && (
          <div className="px-4 py-5 space-y-5">
            {/* Compact hero card */}
            <div className="relative rounded-2xl overflow-hidden border border-[#D6A53B]/45 bg-[#0b0a08]">
              <img
                src={HERO_IMAGE}
                alt="MOD STYLE"
                className="w-full h-56 object-cover object-top opacity-75"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/55 to-transparent" />
              <div className="absolute inset-x-4 bottom-4 text-center">
                <CrownIcon className="w-9 h-6 mx-auto mb-1.5" />
                <h1
                  dir="ltr"
                  className="font-en-serif text-2xl font-extrabold tracking-[0.18em] text-metallic-gold"
                >
                  MOD STYLE
                </h1>
                <p className="mt-1 text-xs text-[#F5F1E8]/85">
                  استایل خاص، اعتماد به نفس بیشتر...
                </p>
                <button
                  type="button"
                  onClick={() => openBook()}
                  className="btn-gold-glow-pill mt-3 inline-flex items-center gap-2 px-6 py-2.5 rounded-full text-xs font-bold cursor-pointer"
                >
                  <Calendar className="w-4 h-4 text-[#FFC451]" />
                  <span>رزرو سریع نوبت</span>
                </button>
              </div>
            </div>

            <MobileInstallBanner />

            {/* Quick schedule stats */}
            <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
              <div className="surface-card rounded-xl p-3">
                <p className="text-[#D6A53B]">ساعت کاری</p>
                <p className="mt-1 font-bold tabular-nums">
                  {toPersianDigits('16')} تا {toPersianDigits('22')}
                </p>
              </div>
              <div className="surface-card rounded-xl p-3">
                <p className="text-[#D6A53B]">صندلی فعال</p>
                <p className="mt-1 font-bold tabular-nums">
                  {toPersianDigits(settings.chairCount)} صندلی
                </p>
              </div>
              <div className="surface-card rounded-xl p-3">
                <p className="text-[#D6A53B]">تعطیلی</p>
                <p className="mt-1 font-bold">جمعه‌ها</p>
              </div>
            </div>

            {/* Horizontal swipeable services preview */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold text-[#FFC451]">خدمات پرطرفدار</h2>
                <button
                  type="button"
                  onClick={() => setTab('services')}
                  className="text-xs text-[#F5F1E8]/65 hover:text-[#FFC451] cursor-pointer"
                >
                  مشاهده همه
                </button>
              </div>
              <div className="space-y-3">
                {services.map((svc) => (
                  <div
                    key={svc.id}
                    className="ref-service-card rounded-xl p-3 flex items-center gap-3"
                  >
                    {svc.imageUrl && (
                      <img
                        src={svc.imageUrl}
                        alt={svc.nameFa}
                        className="w-16 h-16 rounded-lg object-cover shrink-0 border border-[#D6A53B]/30"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-bold text-[#F5F1E8] truncate">
                        {svc.nameFa}
                      </h3>
                      <p className="text-[11px] text-[#F5F1E8]/60 tabular-nums mt-0.5">
                        {toPersianDigits(svc.durationMinutes)} دقیقه ·{' '}
                        {formatPriceToman(svc.priceToman)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openBook(svc.id)}
                      className="px-3.5 py-2 rounded-full border border-[#D6A53B]/60 text-[11px] font-bold text-[#FFC451] hover:bg-[#D6A53B] hover:text-[#050505] shrink-0 cursor-pointer"
                    >
                      رزرو
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {user && user.role !== 'customer' && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="w-full py-3 rounded-xl border border-[#FFC451]/45 bg-[#19140a] text-xs font-bold text-[#FFC451] cursor-pointer"
              >
                ورود به پنل مدیریت (Admin)
              </button>
            )}
          </div>
        )}

        {tab === 'services' && (
          <div className="px-4 py-5 space-y-4">
            <h2 className="text-lg font-bold text-[#FFC451]">خدمات مد استایل</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {services.map((svc) => (
                <div
                  key={svc.id}
                  className="ref-service-card rounded-2xl overflow-hidden flex flex-col"
                >
                  {svc.imageUrl && (
                    <img
                      src={svc.imageUrl}
                      alt={svc.nameFa}
                      className="w-full aspect-[4/3] object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <div className="p-4 text-center flex-1 flex flex-col justify-between">
                    <div>
                      <h3 className="text-base font-bold text-[#F5F1E8]">{svc.nameFa}</h3>
                      <p className="mt-1.5 text-xs text-[#F5F1E8]/68 leading-relaxed">
                        {svc.descriptionFa}
                      </p>
                      <p className="mt-2.5 text-xs text-[#FFC451] tabular-nums">
                        {toPersianDigits(svc.durationMinutes)} دقیقه ·{' '}
                        {formatPriceToman(svc.priceToman)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openBook(svc.id)}
                      className="mt-4 w-full py-2.5 rounded-full border border-[#D6A53B]/65 text-xs font-bold text-[#FFC451] hover:bg-[#D6A53B] hover:text-[#050505] cursor-pointer"
                    >
                      رزرو نوبت
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'style' && (
          <SmartStyleMatcher onSelectService={(svc) => openBook(svc.id)} />
        )}

        {tab === 'book' && (
          <BookingEngine
            services={services}
            settings={settings}
            preselectedServiceId={pickedServiceId}
            onRequireAuth={onRequireAuth}
            onGoToDashboard={() => setTab('appointments')}
          />
        )}

        {tab === 'appointments' &&
          (user ? (
            <CustomerDashboard
              onBookNew={() => openBook()}
              onOpenAdmin={user.role !== 'customer' ? onOpenAdmin : undefined}
            />
          ) : (
            <div className="px-6 py-20 text-center">
              <CrownIcon className="w-10 h-7 mx-auto mb-3" />
              <h2 className="text-lg font-bold">ورود به حساب کاربری</h2>
              <p className="mt-2 text-xs text-[#F5F1E8]/65">
                برای مشاهده سوابق، لغو یا تغییر زمان نوبت وارد شوید.
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="btn-gold-glow-pill mt-5 px-6 py-3 rounded-full text-xs font-bold cursor-pointer"
              >
                ورود / ثبت‌نام
              </button>
            </div>
          ))}
      </div>

      {/* Native Android-style bottom navigation bar */}
      <nav
        aria-label="منوی اپلیکیشن"
        className="fixed bottom-0 inset-x-0 z-40 h-16 border-t border-[#D6A53B]/28 bg-[#080706]/98 px-2"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="max-w-lg mx-auto h-full grid grid-cols-5 items-center">
          {(
            [
              { id: 'home', label: 'خانه', icon: Home },
              { id: 'services', label: 'خدمات', icon: Scissors },
              { id: 'book', label: 'رزرو', icon: Calendar },
              { id: 'style', label: 'هوشمند', icon: Sparkles },
              { id: 'appointments', label: 'نوبت‌ها', icon: CalendarCheck2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`flex flex-col items-center justify-center gap-1 py-1 text-[10px] transition-colors cursor-pointer ${
                  active ? 'text-[#FFC451] font-bold' : 'text-[#F5F1E8]/55'
                }`}
              >
                <Icon className={`w-5 h-5 ${active ? 'drop-shadow-[0_0_8px_rgba(255,196,81,0.65)]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
