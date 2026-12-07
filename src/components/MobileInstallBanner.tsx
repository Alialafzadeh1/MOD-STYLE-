import { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { isNativeAndroid, isStandalonePwa } from '../lib/nativeBridge.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function MobileInstallBanner({
  onOpenMobileApp,
}: {
  onOpenMobileApp?: () => void;
}) {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (isNativeAndroid() || isStandalonePwa()) {
      setInstalled(true);
      return;
    }
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const installedHandler = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handler);
    window.addEventListener('appinstalled', installedHandler);
    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
      window.removeEventListener('appinstalled', installedHandler);
    };
  }, []);

  if (installed || dismissed) return null;

  const handleInstall = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') setInstalled(true);
      setDeferredPrompt(null);
    } else if (onOpenMobileApp) {
      onOpenMobileApp();
    }
  };

  return (
    <div className="surface-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-[#D6A53B]/32">
      <div className="flex items-center gap-3.5">
        <div className="w-11 h-11 rounded-xl bg-[#D6A53B]/14 border border-[#D6A53B]/40 flex items-center justify-center text-[#FFC451] shrink-0">
          <Smartphone className="w-5 h-5" />
        </div>
        <div className="text-right">
          <h3 className="text-sm font-bold text-[#F5F1E8]">
            اپلیکیشن موبایل و اندروید MOD STYLE
          </h3>
          <p className="mt-0.5 text-xs text-[#F5F1E8]/65">
            {deferredPrompt
              ? 'نصب مستقیم روی صفحه اصلی گوشی برای رزرو سریع‌تر و دسترسی آفلاین.'
              : 'نسخه اپلیکیشن موبایل (PWA / Capacitor Android) با حساب کاربری و نوبت‌های هماهنگ.'}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={handleInstall}
          className="btn-gold-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{deferredPrompt ? 'نصب اپلیکیشن' : 'باز کردن نسخه موبایل'}</span>
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="p-2 rounded-lg text-[#F5F1E8]/45 hover:text-[#F5F1E8] cursor-pointer"
          aria-label="بستن"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
