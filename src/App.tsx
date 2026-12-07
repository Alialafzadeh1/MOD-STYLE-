import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  Droplets,
  ExternalLink,
  Gem,
  Instagram,
  MapPin,
  Menu,
  Navigation,
  Phone,
  Play,
  Scissors,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { BarberScene3D } from './components/BarberScene3D.tsx';
import { BookingEngine } from './components/BookingEngine.tsx';
import { CrownIcon } from './components/CrownLogo.tsx';
import { CustomerDashboard } from './components/CustomerDashboard.tsx';
import { MobileAppShell } from './components/MobileAppShell.tsx';
import { MobileInstallBanner } from './components/MobileInstallBanner.tsx';
import { SmartStyleMatcher } from './components/SmartStyleMatcher.tsx';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { formatPriceToman, toPersianDigits } from './lib/jalali.ts';
import {
  isNativeAndroid,
  registerDeepLinkHandler,
} from './lib/nativeBridge.ts';
import type {
  AppView,
  BarberService,
  BusinessSettings,
  WorkingHour,
} from './types.ts';

const HERO_IMAGE = '/src/assets/images/hero_barber_cinematic_1796625264325.jpg';

const DEFAULT_SETTINGS: BusinessSettings = {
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
};

function viewFromPathname(pathname: string): AppView {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/admin') return 'admin';
  if (clean === '/booking') return 'booking';
  if (clean === '/dashboard') return 'dashboard';
  if (clean === '/app') return 'mobileApp';
  if (isNativeAndroid()) return 'mobileApp';
  return 'home';
}

function pathFromView(view: AppView): string {
  switch (view) {
    case 'admin':
      return '/admin';
    case 'booking':
      return '/booking';
    case 'dashboard':
      return '/dashboard';
    case 'mobileApp':
      return '/app';
    default:
      return '/';
  }
}

function getServiceEmblemIcon(slug: string) {
  switch (slug) {
    case 'hair-wash':
      return Droplets;
    case 'beard-fade':
      return Sparkles;
    case 'full-shave':
      return Scissors;
    case 'short-haircut':
      return Scissors;
    default:
      return Scissors;
  }
}

function CrossedScissorsMark({ className = 'w-11 h-11' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="modScissorsGold" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF2C2" />
          <stop offset="50%" stopColor="#FFC451" />
          <stop offset="100%" stopColor="#B6831B" />
        </linearGradient>
      </defs>
      <circle cx="19" cy="17" r="6" stroke="url(#modScissorsGold)" strokeWidth="2.4" />
      <circle cx="45" cy="17" r="6" stroke="url(#modScissorsGold)" strokeWidth="2.4" />
      <path d="M23.5 21.5L46 52" stroke="url(#modScissorsGold)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M40.5 21.5L18 52" stroke="url(#modScissorsGold)" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="32" cy="33" r="2.2" fill="#FFF2C2" />
    </svg>
  );
}

const WHY_MOD_STYLE = [
  {
    title: 'رعایت کامل بهداشت',
    desc: 'استریل‌سازی کامل ابزارها پس از هر مشتری',
    icon: ShieldCheck,
  },
  {
    title: 'تجربه و تخصص',
    desc: 'پیرایشگران مجرب و مسلط به متدهای روز',
    icon: CrownIcon,
    isCrown: true,
  },
  {
    title: 'سرعت و دقت در خدمات',
    desc: 'نوبت‌دهی منظم ۶۰ دقیقه‌ای بدون معطلی',
    icon: Clock,
  },
  {
    title: 'کیفیت بالا و حرفه‌ای',
    desc: 'بهترین ابزار و محصولات مراقبتی اصل',
    icon: Gem,
  },
];

function ModStyleShell() {
  const { user, loading: authLoading } = useAuth();
  const [view, setViewState] = useState<AppView>(() =>
    typeof window !== 'undefined' ? viewFromPathname(window.location.pathname) : 'home',
  );
  const [activeSection, setActiveSection] = useState<string>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [preselectedServiceId, setPreselectedServiceId] = useState<number | null>(
    null,
  );
  const [fullscreen3d, setFullscreen3d] = useState(false);

  const [settings, setSettings] = useState<BusinessSettings>(DEFAULT_SETTINGS);
  const [workingHours, setWorkingHours] = useState<WorkingHour[]>([]);
  const [services, setServices] = useState<BarberService[]>([]);
  const [smsGatewayConfigured, setSmsGatewayConfigured] = useState(false);
  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const setView = useCallback((next: AppView, replace = false) => {
    setViewState(next);
    if (typeof window !== 'undefined') {
      const targetPath = pathFromView(next);
      if (window.location.pathname !== targetPath) {
        if (replace) window.history.replaceState({}, '', targetPath);
        else window.history.pushState({}, '', targetPath);
      }
    }
  }, []);

  useEffect(() => {
    const onPop = () => setViewState(viewFromPathname(window.location.pathname));
    window.addEventListener('popstate', onPop);
    const unsubDeep = registerDeepLinkHandler((pathname) => {
      setView(viewFromPathname(pathname));
    });
    return () => {
      window.removeEventListener('popstate', onPop);
      unsubDeep();
    };
  }, [setView]);

  const loadBootstrap = useCallback(async () => {
    try {
      const resp = await fetch('/api/public/bootstrap');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        settings: BusinessSettings;
        workingHours: WorkingHour[];
        services: BarberService[];
        smsGatewayConfigured: boolean;
      };
      if (data.settings) setSettings(data.settings);
      if (Array.isArray(data.workingHours)) setWorkingHours(data.workingHours);
      if (Array.isArray(data.services)) setServices(data.services);
      setSmsGatewayConfigured(Boolean(data.smsGatewayConfigured));
    } catch {
      // Keep UI interactive on transient fetch failure
    } finally {
      setLoadingBootstrap(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const navigateHomeSection = (sectionId?: string) => {
    setMobileMenuOpen(false);
    setActiveSection(sectionId || 'home');
    if (view !== 'home') {
      setView('home');
      window.setTimeout(() => {
        if (sectionId) {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        } else {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }, 60);
    } else if (sectionId) {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const openBooking = (serviceId?: number) => {
    setMobileMenuOpen(false);
    setFullscreen3d(false);
    if (serviceId) setPreselectedServiceId(serviceId);
    setView('booking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Dedicated mobile-first Android/PWA app experience (/app)
  if (view === 'mobileApp') {
    return (
      <>
        <MobileAppShell
          services={services}
          settings={settings}
          onRequireAuth={() => setAuthModalOpen(true)}
          onSwitchToWeb={() => setView('home')}
          onOpenAdmin={() => setView('admin')}
        />
        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          smsGatewayConfigured={smsGatewayConfigured}
        />
      </>
    );
  }

  // Dedicated standalone Admin Portal shell (/admin)
  if (view === 'admin') {
    return (
      <div className="min-h-screen bg-[#050505] text-[#F5F1E8] flex flex-col" dir="rtl">
        <header className="sticky top-0 z-40 border-b border-[#D6A53B]/25 bg-[#080705]/95 h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2" dir="ltr">
              <CrownIcon className="w-6 h-4" />
              <span className="font-en-serif text-sm font-bold tracking-[0.2em] text-gold-flat">
                MOD STYLE
              </span>
            </div>
            <span className="text-[#D6A53B]/40">|</span>
            <span className="text-xs font-semibold text-[#F5F1E8]/85">
              پنل مدیریت اختصاصی
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setView('home')}
              className="px-3.5 py-2 rounded-lg border border-white/15 text-xs text-[#F5F1E8]/80 hover:border-[#D6A53B] hover:text-[#FFC451] cursor-pointer whitespace-nowrap"
            >
              بازگشت به وب‌سایت
            </button>
            {!user && (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="btn-gold-primary px-4 py-2 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                ورود مدیر
              </button>
            )}
          </div>
        </header>

        <main className="flex-1">
          {authLoading ? (
            <div className="py-24 text-center text-sm text-[#F5F1E8]/55">
              در حال بررسی سطح دسترسی...
            </div>
          ) : !user ? (
            <div className="max-w-md mx-auto px-4 py-24 text-center">
              <div className="glass-gold-panel rounded-2xl p-8">
                <Shield className="w-10 h-10 text-[#FFC451] mx-auto mb-3" />
                <h1 className="text-xl font-bold text-[#F5F1E8]">
                  ورود به پنل مدیریت MOD STYLE
                </h1>
                <p className="mt-2 text-xs text-[#F5F1E8]/68 leading-relaxed">
                  دسترسی به این بخش محدود به مدیر ارشد اصلی ({toPersianDigits('09369165097')}) و مدیران دعوت‌شده است.
                </p>
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(true)}
                  className="btn-gold-glow-pill mt-6 w-full py-3 rounded-full text-sm font-bold cursor-pointer"
                >
                  احراز هویت مدیر
                </button>
              </div>
            </div>
          ) : (
            <AdminDashboard
              settings={settings}
              workingHours={workingHours}
              onGlobalRefresh={loadBootstrap}
            />
          )}
        </main>

        <AuthModal
          open={authModalOpen}
          onClose={() => setAuthModalOpen(false)}
          smsGatewayConfigured={smsGatewayConfigured}
          title="ورود به پنل مدیریت"
        />
      </div>
    );
  }

  const hasSocialLinks = Boolean(
    settings.instagramUrl || settings.contactPhone || settings.googleMapsUrl,
  );
  const hasMapLinks = Boolean(settings.googleMapsUrl || settings.neshanUrl);

  return (
    <div className="min-h-screen flex flex-col bg-[#050505] text-[#F5F1E8]" dir="rtl">
      {/* =====================================================================
          A. TOP NAVIGATION — Exact visual reference match
          RTL order: RIGHT = Login/Register button, CENTER = Persian nav links,
          LEFT = Stacked MOD STYLE Crown Logo
      ===================================================================== */}
      <header className="sticky top-0 z-40 bg-[#050505]/92 border-b border-[#D6A53B]/28 shadow-[0_6px_30px_-14px_rgba(214,165,59,0.35)]">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-10 h-16 md:h-[78px] flex items-center justify-between gap-4">
          {/* FAR RIGHT (first in RTL): Login / Register capsule with gold user icon */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-2 rounded-lg text-[#F5F1E8] hover:text-[#FFC451] cursor-pointer"
              aria-label="منو"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>

            {!authLoading && user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setView('dashboard');
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex items-center gap-2 pr-1.5 pl-4 py-1.5 rounded-full border border-[#D6A53B]/75 bg-[#0e0b06] text-xs font-semibold text-[#FFF1C9] hover:border-[#FFC451] hover:shadow-[0_0_18px_-4px_rgba(255,196,81,0.5)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="w-7 h-7 rounded-full bg-gradient-to-b from-[#FFE292] to-[#C28E20] text-[#050505] flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </span>
                  <span className="max-w-[110px] truncate">
                    {user.fullName || 'پنل کاربری'}
                  </span>
                </button>
                {user.role !== 'customer' && (
                  <button
                    type="button"
                    onClick={() => {
                      setView('admin');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="hidden sm:inline-flex items-center px-3 py-2 rounded-full border border-[#FFC451]/45 text-[11px] font-semibold text-[#FFC451] hover:bg-[#D6A53B]/15 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    مدیریت
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-2.5 pr-1.5 pl-4 py-1.5 rounded-full border border-[#D6A53B]/75 bg-[#0c0a06] text-xs font-semibold text-[#F5F1E8] hover:border-[#FFC451] hover:shadow-[0_0_20px_-4px_rgba(255,196,81,0.55)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="w-7 h-7 rounded-full bg-gradient-to-b from-[#FFE292] to-[#C28E20] text-[#050505] flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" />
                </span>
                <span>ورود / ثبت‌نام</span>
              </button>
            )}
          </div>

          {/* CENTER: Persian Navigation with glowing gold active frame */}
          <nav className="hidden lg:flex items-center gap-2 xl:gap-5 text-sm font-medium">
            {[
              {
                id: 'home',
                label: 'صفحه اصلی',
                active: view === 'home' && activeSection === 'home',
                onClick: () => navigateHomeSection(),
              },
              {
                id: 'services',
                label: 'خدمات',
                active: view === 'home' && activeSection === 'services',
                onClick: () => navigateHomeSection('services'),
              },
              {
                id: 'booking',
                label: 'رزرو نوبت',
                active: view === 'booking',
                onClick: () => openBooking(),
              },
              {
                id: 'about',
                label: 'درباره ما',
                active: view === 'home' && activeSection === 'about',
                onClick: () => navigateHomeSection('about'),
              },
              {
                id: 'contact',
                label: 'تماس با ما',
                active: view === 'home' && activeSection === 'contact',
                onClick: () => navigateHomeSection('contact'),
              },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className={`px-4 py-1.5 rounded-full transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  item.active
                    ? 'btn-gold-glow-pill text-[#FFF3CF] font-bold text-sm'
                    : 'text-[#F5F1E8]/86 hover:text-[#FFC451] border border-transparent'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* FAR LEFT (last in RTL): Stacked MOD STYLE Crown Logo */}
          <button
            type="button"
            onClick={() => navigateHomeSection()}
            className="flex flex-col items-center shrink-0 cursor-pointer group leading-none"
            dir="ltr"
          >
            <CrownIcon className="w-7 h-5 mb-0.5 transition-transform duration-200 group-hover:scale-105" />
            <span className="font-en-serif text-sm sm:text-base font-extrabold tracking-[0.14em] text-gold-flat whitespace-nowrap">
              MOD STYLE
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[7px] tracking-[0.28em] text-[#D6A53B]/90 font-en-serif">
              <span className="w-3 h-px bg-[#D6A53B]/70" />
              BARBERSHOP
              <span className="w-3 h-px bg-[#D6A53B]/70" />
            </span>
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#D6A53B]/20 bg-[#080706] px-4 py-4 space-y-1.5 text-sm">
            {[
              { label: 'صفحه اصلی', action: () => navigateHomeSection() },
              { label: 'خدمات ما', action: () => navigateHomeSection('services') },
              { label: 'رزرو نوبت آنلاین', action: () => openBooking() },
              { label: 'جستجوی هوشمند استایل', action: () => navigateHomeSection('style-match') },
              { label: 'تور سه‌بعدی سالن', action: () => navigateHomeSection('showroom-3d') },
              { label: 'درباره ما', action: () => navigateHomeSection('about') },
              { label: 'تماس با ما', action: () => navigateHomeSection('contact') },
              {
                label: 'نسخه اپلیکیشن موبایل',
                action: () => {
                  setMobileMenuOpen(false);
                  setView('mobileApp');
                },
              },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.action}
                className="block w-full text-right px-3.5 py-2.5 rounded-xl text-[#F5F1E8]/88 hover:bg-[#D6A53B]/12 hover:text-[#FFC451] cursor-pointer"
              >
                {item.label}
              </button>
            ))}
            {user && user.role !== 'customer' && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setView('admin');
                }}
                className="block w-full text-right px-3.5 py-2.5 rounded-xl text-[#FFC451] font-bold border border-[#D6A53B]/35 mt-2 cursor-pointer"
              >
                پنل مدیریت (Admin)
              </button>
            )}
          </div>
        )}
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1">
        {view === 'booking' && (
          <BookingEngine
            services={services}
            settings={settings}
            preselectedServiceId={preselectedServiceId}
            onRequireAuth={() => setAuthModalOpen(true)}
            onGoToDashboard={() => {
              setView('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {view === 'dashboard' &&
          (user ? (
            <CustomerDashboard
              onBookNew={() => openBooking()}
              onOpenAdmin={
                user.role !== 'customer'
                  ? () => {
                      setView('admin');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                  : undefined
              }
            />
          ) : (
            <div className="max-w-md mx-auto px-4 py-24 text-center">
              <CrownIcon className="w-10 h-7 mx-auto mb-3" />
              <h1 className="text-xl font-bold">ورود به پنل کاربری</h1>
              <p className="mt-2 text-sm text-[#F5F1E8]/65">
                برای مشاهده، لغو یا تغییر زمان نوبت‌های خود وارد حساب کاربری شوید.
              </p>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="btn-gold-glow-pill mt-6 px-7 py-3 rounded-full text-sm font-bold cursor-pointer"
              >
                ورود / ثبت‌نام
              </button>
            </div>
          ))}

        {view === 'home' && (
          <>
            {/* ===============================================================
                B. HERO SECTION — Unified Full-Bleed Reference Poster
                RIGHT: 3D Royal Crown + Metallic MOD STYLE + Crossed Scissors
                + BARBERSHOP + Slogan + Glowing Pill CTA
                LEFT: Large Cinematic Barber Photo feathered seamlessly
            =============================================================== */}
            <section className="relative overflow-hidden bg-[#050505] min-h-[540px] lg:min-h-[600px] flex items-center">
              {/* Full-bleed left-anchored barber photograph with cinematic vignette */}
              <div className="absolute inset-0 lg:right-[36%] lg:left-0 pointer-events-none">
                {!failedImages[HERO_IMAGE] && (
                  <img
                    src={HERO_IMAGE}
                    alt="پیرایش حرفه‌ای مردانه در سالن لوکس مد استایل"
                    className="w-full h-full object-cover object-top lg:object-[center_18%]"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [HERO_IMAGE]: true }))
                    }
                  />
                )}
                {/* Smooth horizontal fade into obsidian right side */}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(90deg, rgba(5,5,5,0.22) 0%, rgba(5,5,5,0.18) 38%, rgba(5,5,5,0.88) 80%, #050505 100%)',
                  }}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-transparent to-[#050505]/60" />
              </div>

              {/* Mobile dark contrast veil */}
              <div className="lg:hidden absolute inset-0 bg-[#050505]/70 pointer-events-none" />

              {/* Golden atmospheric glow & smoke aura on the right */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-20 right-[8%] w-[520px] h-[520px] rounded-full opacity-35 blur-[130px]"
                style={{
                  background:
                    'radial-gradient(circle, rgba(255,196,81,0.42) 0%, rgba(214,165,59,0.12) 50%, transparent 74%)',
                }}
              />
              {/* Subtle metallic gold diagonal corner accents like the reference */}
              <div
                aria-hidden="true"
                className="hidden lg:block pointer-events-none absolute -top-8 -right-12 w-56 h-1.5 rotate-[36deg] bg-gradient-to-r from-transparent via-[#FFC451]/75 to-transparent blur-[0.5px]"
              />
              <div
                aria-hidden="true"
                className="hidden lg:block pointer-events-none absolute bottom-12 -right-10 w-44 h-1 -rotate-[42deg] bg-gradient-to-r from-transparent via-[#D6A53B]/70 to-transparent"
              />
              <div
                aria-hidden="true"
                className="hidden lg:block pointer-events-none absolute bottom-12 -left-10 w-44 h-1 rotate-[42deg] bg-gradient-to-r from-transparent via-[#D6A53B]/70 to-transparent"
              />

              <div className="relative z-10 max-w-[1380px] w-full mx-auto px-4 sm:px-6 lg:px-12 py-16 lg:py-20">
                <div className="grid grid-cols-1 lg:grid-cols-12 items-center">
                  {/* RIGHT column (first in RTL): Metallic 3D MOD STYLE centerpiece */}
                  <div className="lg:col-span-6 lg:col-start-1 flex flex-col items-center text-center">
                    <CrownIcon className="w-20 h-14 sm:w-24 sm:h-16 mb-2 drop-shadow-[0_0_26px_rgba(255,196,81,0.58)]" />

                    <h1
                      dir="ltr"
                      className="font-en-serif text-metallic-gold font-extrabold tracking-[0.06em] leading-[0.95] whitespace-nowrap"
                      style={{ fontSize: 'clamp(2.85rem, 6.2vw, 5.4rem)' }}
                    >
                      MOD STYLE
                    </h1>

                    <div
                      dir="ltr"
                      className="relative mt-2.5 flex items-center justify-center gap-3 w-full max-w-md"
                    >
                      <span className="h-[1.5px] flex-1 bg-gradient-to-r from-transparent to-[#FFC451]" />
                      <span className="relative z-10 font-en-serif text-sm sm:text-base tracking-[0.38em] text-[#FFD87A] font-semibold px-1">
                        BARBERSHOP
                      </span>
                      <span className="h-[1.5px] flex-1 bg-gradient-to-l from-transparent to-[#FFC451]" />
                      <CrossedScissorsMark className="w-12 h-12 absolute left-1/2 -translate-x-1/2 -top-3.5 opacity-35 pointer-events-none" />
                    </div>

                    <p className="mt-6 text-xl sm:text-2xl font-bold text-[#F5F1E8] tracking-wide">
                      استایل خاص، اعتماد به نفس بیشتر...
                    </p>
                    <div className="gold-beam w-72 sm:w-80 mt-3 opacity-85" />

                    <div className="mt-8 flex flex-wrap items-center justify-center gap-5">
                      <button
                        type="button"
                        onClick={() => openBooking()}
                        className="btn-gold-glow-pill inline-flex items-center gap-2.5 px-7 py-3.5 rounded-full text-sm sm:text-base font-extrabold whitespace-nowrap cursor-pointer"
                      >
                        <Calendar className="w-4 h-4 text-[#FFC451]" />
                        <span>رزرو نوبت آنلاین</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => navigateHomeSection('services')}
                        className="group inline-flex items-center gap-3 text-sm font-semibold text-[#F5F1E8]/92 hover:text-[#FFC451] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span className="w-11 h-11 rounded-full border border-[#D6A53B]/75 bg-[#0e0b06]/90 flex items-center justify-center shadow-[0_0_20px_-6px_rgba(255,196,81,0.55)] group-hover:border-[#FFC451] group-hover:scale-105 transition-all">
                          <Play className="w-4 h-4 text-[#FFC451] fill-[#FFC451] -mr-0.5" />
                        </span>
                        <span>مشاهده خدمات</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ===============================================================
                C. SERVICES SECTION — Exact Reference 5-Column Vertical Row
                Glowing gold beam divider + notched "خدمات ما" header
            =============================================================== */}
            <section
              id="services"
              className="relative marble-obsidian pt-2 pb-16 md:pb-20"
            >
              {/* Notched gold horizontal divider beam */}
              <div className="relative max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-10">
                <div className="flex items-center justify-center">
                  <div className="gold-beam flex-1" />
                  <div className="relative -mt-4 px-8 sm:px-12 py-2 bg-[#080705] border-t border-x border-[#D6A53B]/55 rounded-t-2xl shadow-[0_-10px_28px_-12px_rgba(255,196,81,0.45)]">
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-gold-flat whitespace-nowrap">
                      خدمات ما
                    </h2>
                  </div>
                  <div className="gold-beam flex-1" />
                </div>
                <p className="text-center text-xs sm:text-sm text-[#F5F1E8]/78 mt-2 mb-9">
                  انتخاب کنید، نوبت خود را رزرو کنید
                </p>

                {loadingBootstrap ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <div
                        key={n}
                        className="h-[380px] rounded-2xl bg-[#100e0a] border border-[#D6A53B]/20"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 xl:gap-5">
                    {services.map((svc) => {
                      const Emblem = getServiceEmblemIcon(svc.slug);
                      return (
                        <article
                          key={svc.id}
                          className="ref-service-card rounded-2xl overflow-hidden flex flex-col"
                        >
                          {/* Top photo seamlessly fading into dark body */}
                          <div className="relative aspect-[4/3.6] w-full overflow-hidden bg-[#120f0a]">
                            {svc.imageUrl && !failedImages[svc.imageUrl] ? (
                              <img
                                src={svc.imageUrl}
                                alt={svc.nameFa}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setFailedImages((prev) => ({
                                    ...prev,
                                    [svc.imageUrl!]: true,
                                  }))
                                }
                                className="w-full h-full object-cover object-top transition-transform duration-500 hover:scale-105"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#D6A53B]/40">
                                <Scissors className="w-8 h-8" />
                              </div>
                            )}
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0b0907] via-[#0b0907]/20 to-transparent" />
                          </div>

                          {/* Overlapping circular glowing gold emblem */}
                          <div className="relative -mt-6 flex justify-center z-10">
                            <div className="w-12 h-12 rounded-full bg-[#120e07] border border-[#FFC451]/75 shadow-[0_0_20px_-2px_rgba(255,196,81,0.55)] flex items-center justify-center text-[#FFC451]">
                              <Emblem className="w-5 h-5" />
                            </div>
                          </div>

                          {/* Centered card body */}
                          <div className="px-4 pt-3 pb-5 flex-1 flex flex-col justify-between text-center">
                            <div>
                              <h3 className="text-lg font-extrabold text-[#F5F1E8]">
                                {svc.nameFa}
                              </h3>
                              <p className="mt-1.5 text-xs text-[#F5F1E8]/70 leading-relaxed line-clamp-2">
                                {svc.descriptionFa}
                              </p>
                              <div className="mt-3 text-[11px] text-[#F5F1E8]/60 tabular-nums space-y-0.5">
                                <p>
                                  مدت: {toPersianDigits(svc.durationMinutes)} دقیقه
                                  {svc.followUpDays
                                    ? ` · یادآوری ${toPersianDigits(svc.followUpDays)} روزه`
                                    : ''}
                                </p>
                                <p className="text-[#FFC451] font-semibold truncate">
                                  {svc.priceToman !== null
                                    ? formatPriceToman(svc.priceToman)
                                    : 'تعرفه توسط مدیریت'}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => openBooking(svc.id)}
                              className="mt-4 w-full py-2.5 px-4 rounded-full border border-[#D6A53B]/75 bg-[#120d05]/90 text-xs font-bold text-[#FFF1C9] hover:bg-[#D6A53B] hover:text-[#050505] hover:shadow-[0_0_22px_-4px_rgba(255,196,81,0.75)] transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <span>رزرو نوبت</span>
                              <ArrowLeft className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}

                {/* ===========================================================
                    D & E. SIDE-BY-SIDE LOWER ROW (EXACT REFERENCE MATCH!)
                    RTL first (RIGHT) = "همین حالا نوبت خود را رزرو کنید" + barber pole
                    RTL second (LEFT) = "چرا مد استایل؟" 4-column feature block
                =========================================================== */}
                <div
                  id="about"
                  className="mt-14 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
                >
                  {/* RIGHT PANEL: Golden Glass Booking CTA with Barber Pole Ornament */}
                  <div className="lg:col-span-5 relative flex">
                    <div className="glass-gold-panel relative w-full rounded-2xl px-6 py-9 sm:px-8 flex flex-col items-center justify-center text-center overflow-visible">
                      {/* Decorative sleek diagonal black-and-gold barber pole on outer right corner */}
                      <div
                        aria-hidden="true"
                        className="hidden sm:flex flex-col items-center absolute -right-4 -bottom-5 rotate-[14deg] pointer-events-none drop-shadow-[0_12px_20px_rgba(0,0,0,0.9)]"
                      >
                        <div className="w-7 h-3 rounded-t-full bg-gradient-to-b from-[#FFE6A3] to-[#9B6F15] border border-[#FFF2C2]/40" />
                        <div className="w-8 h-2 bg-gradient-to-r from-[#8E6514] via-[#FFD97D] to-[#8E6514] rounded-sm" />
                        <div className="w-6 h-24 barber-pole-stripes border-x border-[#FFC451]/45 shadow-[inset_3px_0_6px_rgba(0,0,0,0.6),inset_-2px_0_5px_rgba(255,230,150,0.3)]" />
                        <div className="w-8 h-2 bg-gradient-to-r from-[#8E6514] via-[#FFD97D] to-[#8E6514] rounded-sm" />
                        <div className="w-6 h-2.5 rounded-b-full bg-gradient-to-b from-[#C99A25] to-[#6B4A0A]" />
                      </div>

                      <h2 className="text-xl sm:text-2xl font-extrabold text-[#F5F1E8] text-balance">
                        همین حالا نوبت خود را رزرو کنید
                      </h2>
                      <p className="mt-2 text-xs sm:text-sm text-[#F5F1E8]/75">
                        ساده، سریع و مطمئن · شنبه تا پنج‌شنبه {toPersianDigits('16')} تا{' '}
                        {toPersianDigits('22')}
                      </p>
                      <button
                        type="button"
                        onClick={() => openBooking()}
                        className="btn-gold-glow-pill mt-6 inline-flex items-center gap-2.5 px-8 py-3 rounded-full text-sm font-extrabold cursor-pointer"
                      >
                        <Calendar className="w-4 h-4 text-[#FFC451]" />
                        <span>رزرو نوبت</span>
                      </button>
                    </div>
                  </div>

                  {/* LEFT PANEL: "چرا مد استایل؟" 4-column feature frame */}
                  <div className="lg:col-span-7 relative flex">
                    <div className="glass-gold-panel relative w-full rounded-2xl px-4 sm:px-6 pt-10 pb-8 flex flex-col justify-center">
                      {/* Notched top label riding on the gold border */}
                      <div className="absolute -top-4 left-1/2 -translate-x-1/2 bg-[#080705] px-6 py-1 rounded-full border border-[#D6A53B]/55 shadow-[0_0_20px_-6px_rgba(255,196,81,0.45)]">
                        <h2 className="text-lg sm:text-xl font-extrabold text-gold-flat whitespace-nowrap">
                          چرا مد استایل؟
                        </h2>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[#D6A53B]/20">
                        {WHY_MOD_STYLE.map((feat) => {
                          const Icon = feat.icon;
                          return (
                            <div
                              key={feat.title}
                              className="px-3 py-4 sm:py-2 flex flex-col items-center text-center"
                            >
                              {feat.isCrown ? (
                                <CrownIcon className="w-9 h-7 mb-3 drop-shadow-[0_0_12px_rgba(255,196,81,0.5)]" />
                              ) : (
                                <Icon className="w-8 h-8 mb-3 text-[#FFC451] drop-shadow-[0_0_12px_rgba(255,196,81,0.45)]" strokeWidth={1.6} />
                              )}
                              <h3 className="text-xs sm:text-sm font-bold text-[#F5F1E8] leading-snug">
                                {feat.title}
                              </h3>
                              <p className="mt-1.5 text-[11px] text-[#F5F1E8]/58 leading-relaxed">
                                {feat.desc}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Android / PWA Installable App Callout */}
                <div className="mt-8">
                  <MobileInstallBanner
                    onOpenMobileApp={() => {
                      setView('mobileApp');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                </div>
              </div>
            </section>

            {/* SMART STYLE MATCHER (gemini-embedding-2 multimodal semantic search) */}
            <SmartStyleMatcher onSelectService={(svc) => openBooking(svc.id)} />

            {/* INTERACTIVE 3D LUXURY BARBERSHOP SHOWROOM (Three.js) */}
            <section
              id="showroom-3d"
              className="py-16 md:py-20 bg-[#050505] border-t border-[#D6A53B]/15"
            >
              <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-10">
                <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-7">
                  <div>
                    <p className="text-xs text-[#D6A53B] mb-1.5">فضای سه‌بعدی تعاملی</p>
                    <h2 className="text-2xl sm:text-3xl font-bold text-[#F5F1E8]">
                      تور سه‌بعدی سالن و تاج MOD STYLE
                    </h2>
                  </div>
                  <p className="text-xs sm:text-sm text-[#F5F1E8]/62">
                    ظرفیت {toPersianDigits(settings.chairCount)} صندلی VIP · با لمس یا ماوس بچرخانید و روکش طلایی را تغییر دهید.
                  </p>
                </div>

                {!fullscreen3d && (
                  <BarberScene3D
                    onToggleFullscreen={() => setFullscreen3d(true)}
                    onBookChair={() => openBooking()}
                  />
                )}
              </div>
            </section>
          </>
        )}
      </main>

      {/* =====================================================================
          F. FOOTER — Exact Reference Match on Dark Gold-Veined Marble
          RTL order: RIGHT = Neshan & Google Maps (hidden when unconfigured),
          CENTER = Italic Gold MOD STYLE BARBERSHOP,
          LEFT = Social follow circular gold icons (hidden when unconfigured)
      ===================================================================== */}
      <footer id="contact" className="marble-obsidian relative">
        <div className="gold-beam w-full" />

        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-10 py-11">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-9 items-center text-center">
            {/* RIGHT (first in RTL): Neshan & Google Maps (Admin-configurable, hidden if empty) */}
            <div className="flex flex-col items-center md:items-start">
              {hasMapLinks ? (
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-4">
                  {settings.neshanUrl && (
                    <a
                      href={settings.neshanUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-col items-center gap-1.5 group"
                    >
                      <span className="text-xs font-bold text-[#F5F1E8]">نشان ما</span>
                      <span className="w-12 h-12 rounded-xl bg-gradient-to-b from-[#FFE292] to-[#C6901E] text-[#050505] flex items-center justify-center shadow-[0_0_20px_-4px_rgba(255,196,81,0.5)] group-hover:scale-105 transition-transform">
                        <Navigation className="w-6 h-6" />
                      </span>
                      <span className="text-[11px] text-[#F5F1E8]/75 group-hover:text-[#FFC451]">
                        مشاهده در نشان
                      </span>
                    </a>
                  )}
                  {settings.googleMapsUrl && (
                    <a
                      href={settings.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-col items-center gap-1.5 group"
                    >
                      <span className="text-xs font-bold text-[#F5F1E8]">مکان ما</span>
                      <span className="w-40 h-14 rounded-xl border border-[#D6A53B]/55 bg-[#12110f] flex items-center justify-center gap-2 text-xs text-[#FFC451] hover:border-[#FFC451] transition-colors">
                        <MapPin className="w-5 h-5" />
                        <span>مشاهده در گوگل مپ</span>
                      </span>
                    </a>
                  )}
                </div>
              ) : (
                <div className="text-center md:text-right text-xs text-[#F5F1E8]/60 space-y-1.5">
                  <p className="font-bold text-[#FFC451]">ساعات پذیرش سالن</p>
                  <p className="tabular-nums">
                    شنبه تا پنج‌شنبه: {toPersianDigits('16:00')} تا {toPersianDigits('22:00')}
                  </p>
                  <p className="text-[#F5F1E8]/45">جمعه‌ها تعطیل · وقت تهران</p>
                </div>
              )}
              {settings.contactAddress && (
                <p className="mt-3 text-xs text-[#F5F1E8]/70 text-center md:text-right max-w-xs leading-relaxed">
                  {settings.contactAddress}
                </p>
              )}
            </div>

            {/* CENTER: Italic Gold MOD STYLE Wordmark */}
            <div className="flex flex-col items-center" dir="ltr">
              <p className="font-en-italic text-3xl sm:text-4xl font-bold tracking-[0.06em] text-metallic-gold leading-none">
                MOD STYLE
              </p>
              <div className="mt-2 flex items-center gap-2.5 w-52 justify-center">
                <span className="h-px flex-1 bg-gradient-to-r from-transparent to-[#D6A53B]" />
                <span className="font-en-serif text-[10px] tracking-[0.34em] text-[#D6A53B] font-semibold">
                  BARBERSHOP
                </span>
                <span className="h-px flex-1 bg-gradient-to-l from-transparent to-[#D6A53B]" />
              </div>
              <p dir="rtl" className="mt-3 text-xs sm:text-sm text-[#F5F1E8]/85 font-medium">
                مد استایل | آرایشگاه مردانه حرفه‌ای
              </p>
            </div>

            {/* LEFT (last in RTL): Follow Us circular glowing gold links */}
            <div className="flex flex-col items-center md:items-end">
              {hasSocialLinks ? (
                <>
                  <p className="text-xs font-bold text-[#F5F1E8] mb-3">ما را دنبال کنید</p>
                  <div className="flex items-center gap-3">
                    {settings.instagramUrl && (
                      <a
                        href={settings.instagramUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="اینستاگرام مد استایل"
                        className="w-11 h-11 rounded-full border border-[#D6A53B]/75 bg-[#0e0b06] flex items-center justify-center text-[#FFC451] shadow-[0_0_18px_-6px_rgba(255,196,81,0.5)] hover:bg-[#D6A53B] hover:text-[#050505] transition-all"
                      >
                        <Instagram className="w-5 h-5" />
                      </a>
                    )}
                    {settings.contactPhone && (
                      <a
                        href={`tel:${settings.contactPhone}`}
                        aria-label="تماس تلفنی"
                        className="w-11 h-11 rounded-full border border-[#D6A53B]/75 bg-[#0e0b06] flex items-center justify-center text-[#FFC451] shadow-[0_0_18px_-6px_rgba(255,196,81,0.5)] hover:bg-[#D6A53B] hover:text-[#050505] transition-all"
                      >
                        <Phone className="w-5 h-5" />
                      </a>
                    )}
                    {settings.googleMapsUrl && (
                      <a
                        href={settings.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="مسیریابی"
                        className="w-11 h-11 rounded-full border border-[#D6A53B]/75 bg-[#0e0b06] flex items-center justify-center text-[#FFC451] shadow-[0_0_18px_-6px_rgba(255,196,81,0.5)] hover:bg-[#D6A53B] hover:text-[#050505] transition-all"
                      >
                        <MapPin className="w-5 h-5" />
                      </a>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center md:items-end gap-2 text-xs text-[#F5F1E8]/68">
                  <button
                    type="button"
                    onClick={() => openBooking()}
                    className="inline-flex items-center gap-1.5 hover:text-[#FFC451] cursor-pointer"
                  >
                    <span>رزرو نوبت آنلاین</span>
                    <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setView('mobileApp');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="inline-flex items-center gap-1.5 hover:text-[#FFC451] cursor-pointer"
                  >
                    <Smartphone className="w-3.5 h-3.5 text-[#D6A53B]" />
                    <span>اپلیکیشن موبایل (Android / PWA)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="gold-beam w-full opacity-75" />

        <div className="bg-[#040404] py-4 px-4 text-center text-xs text-[#F5F1E8]/65 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-5">
          <p>
            © تمامی حقوق محفوظ است -{' '}
            <span className="text-[#FFC451] font-semibold">مد استایل</span>
          </p>
          <span className="hidden sm:inline text-[#D6A53B]/35">·</span>
          <div className="flex items-center gap-4 text-[11px] text-[#F5F1E8]/50">
            <button
              type="button"
              onClick={() => {
                setView('mobileApp');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-[#FFC451] cursor-pointer"
            >
              اپلیکیشن موبایل
            </button>
            <button
              type="button"
              onClick={() => {
                setView('admin');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-[#FFC451] cursor-pointer"
            >
              ورود مدیران
            </button>
          </div>
        </div>
      </footer>

      {/* Fullscreen 3D showroom overlay */}
      {fullscreen3d && (
        <BarberScene3D
          fullscreen
          onToggleFullscreen={() => setFullscreen3d(false)}
          onBookChair={() => openBooking()}
        />
      )}

      {/* Dual Auth Modal (Google Sign-In + Real Iranian Phone OTP) */}
      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        smsGatewayConfigured={smsGatewayConfigured}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ModStyleShell />
    </AuthProvider>
  );
}
