import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, Phone, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { normalizeIranPhone, toPersianDigits } from '../lib/phone.ts';
import type { AuthUser } from '../types.ts';
import { CrownIcon } from './CrownLogo.tsx';

interface AuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated?: (user: AuthUser) => void;
  smsGatewayConfigured: boolean;
  title?: string;
}

export function AuthModal({
  open,
  onClose,
  onAuthenticated,
  smsGatewayConfigured,
  title = 'ورود یا ثبت‌نام',
}: AuthModalProps) {
  const { setUser, signInWithGoogle } = useAuth();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phoneInput, setPhoneInput] = useState('');
  const [fullName, setFullName] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [normalizedPhone, setNormalizedPhone] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [expiry, setExpiry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setInfo(null);
      setStep('phone');
      setOtpInput('');
    }
  }, [open]);

  useEffect(() => {
    if (cooldown <= 0 && expiry <= 0) return;
    const t = window.setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0));
      setExpiry((e) => (e > 0 ? e - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [cooldown, expiry]);

  if (!open) return null;

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setInfo(null);

    const norm = normalizeIranPhone(phoneInput);
    if (!norm) {
      setError('شماره موبایل معتبر وارد کنید (مثال: 09123456789 یا +989123456789).');
      return;
    }

    setBusy(true);
    try {
      const resp = await fetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: norm }),
        credentials: 'include',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        expiresInSeconds?: number;
        cooldownSeconds?: number;
        retryAfterSeconds?: number;
      };
      if (!resp.ok) {
        if (data.retryAfterSeconds) setCooldown(data.retryAfterSeconds);
        setError(data.error || 'ارسال کد تایید ناموفق بود.');
        return;
      }
      setNormalizedPhone(norm);
      setStep('otp');
      setCooldown(data.cooldownSeconds ?? 60);
      setExpiry(data.expiresInSeconds ?? 120);
      setInfo(`کد تایید ۶ رقمی به شماره ${toPersianDigits(norm)} پیامک شد.`);
    } catch {
      setError('خطا در برقراری ارتباط با سرور.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const resp = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: normalizedPhone,
          code: otpInput,
          fullName: fullName.trim() || undefined,
        }),
        credentials: 'include',
      });
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        user?: AuthUser;
      };
      if (!resp.ok || !data.user) {
        setError(data.error || 'کد تایید نامعتبر است.');
        return;
      }
      setUser(data.user);
      onAuthenticated?.(data.user);
      onClose();
    } catch {
      setError('خطا در بررسی کد تایید.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setGoogleBusy(true);
    try {
      const authed = await signInWithGoogle();
      onAuthenticated?.(authed);
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('popup-closed')
          ? 'پنجره ورود گوگل بسته شد.'
          : 'ورود با حساب گوگل انجام نشد. لطفاً دوباره تلاش کنید.';
      setError(msg);
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="glass-gold-panel relative w-full max-w-md rounded-2xl p-6 sm:p-8 text-right">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 left-4 p-2 rounded-lg text-[#F5F1E8]/60 hover:text-[#FFC451] hover:bg-white/5 transition-colors cursor-pointer"
          aria-label="بستن"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center mb-6">
          <CrownIcon className="w-10 h-7 mb-2" />
          <p className="font-en-serif text-lg tracking-[0.22em] text-metallic-gold font-bold">
            MOD STYLE
          </p>
          <h2 id="auth-modal-title" className="mt-2 text-xl font-bold text-[#F5F1E8]">
            {title}
          </h2>
          <p className="mt-1 text-xs text-[#F5F1E8]/65">
            برای رزرو نوبت، مدیریت زمان و دریافت پیامک یادآوری وارد شوید.
          </p>
        </div>

        {/* Google Sign-In via Firebase Auth */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={googleBusy || busy}
          className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-xl bg-[#F5F1E8] text-[#090909] font-semibold text-sm hover:bg-white transition-colors disabled:opacity-60 cursor-pointer"
        >
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
            />
            <path
              fill="#FBBC05"
              d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
            />
          </svg>
          <span>{googleBusy ? 'در حال اتصال به گوگل...' : 'ورود سریع با حساب گوگل'}</span>
        </button>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-[#D6A53B]/20" />
          <span className="text-xs text-[#F5F1E8]/50">یا ورود با شماره موبایل (پیامک تایید)</span>
          <div className="h-px flex-1 bg-[#D6A53B]/20" />
        </div>

        {!smsGatewayConfigured && (
          <div className="mb-4 rounded-xl border border-[#D6A53B]/25 bg-[#D6A53B]/8 p-3 text-xs leading-relaxed text-[#F5F1E8]/80">
            ارسال واقعی کد تایید پیامکی پس از ثبت <span className="font-mono text-[#FFC451]" dir="ltr">SMS_GATEWAY_API_KEY</span> در تنظیمات سرور فعال می‌شود. هم‌اکنون می‌توانید با حساب گوگل وارد شده و شماره موبایل خود را ثبت کنید.
          </div>
        )}

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-950/40 p-3 text-xs text-red-200 leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-[#D6A53B]/40 bg-[#D6A53B]/10 p-3 text-xs text-[#FFE5A3] leading-relaxed">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#FFC451]" />
            <span>{info}</span>
          </div>
        )}

        {step === 'phone' ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div>
              <label className="block text-xs text-[#F5F1E8]/75 mb-1.5" htmlFor="otp-phone">
                شماره موبایل (ایران)
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-[#D6A53B]/70 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="otp-phone"
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  placeholder="09123456789 یا +989123456789"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 focus:border-[#FFC451] pr-10 pl-4 py-3 text-sm text-[#F5F1E8] placeholder:text-[#F5F1E8]/30 text-left tabular-nums"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-[#F5F1E8]/75 mb-1.5" htmlFor="otp-name">
                نام و نام خانوادگی (اختیاری برای کاربران جدید)
              </label>
              <input
                id="otp-name"
                type="text"
                placeholder="مثلاً علی رضایی"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/25 focus:border-[#FFC451] px-4 py-3 text-sm text-[#F5F1E8] placeholder:text-[#F5F1E8]/30"
              />
            </div>

            <button
              type="submit"
              disabled={busy || cooldown > 0}
              className="btn-gold-primary w-full py-3 rounded-xl text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {busy
                ? 'در حال ارسال پیامک...'
                : cooldown > 0
                  ? `ارسال مجدد تا ${toPersianDigits(cooldown)} ثانیه دیگر`
                  : 'دریافت کد تایید پیامکی'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="flex items-center justify-between text-xs text-[#F5F1E8]/70">
              <button
                type="button"
                onClick={() => {
                  setStep('phone');
                  setError(null);
                  setInfo(null);
                }}
                className="inline-flex items-center gap-1 text-[#FFC451] hover:underline cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span>تغییر شماره</span>
              </button>
              <span className="tabular-nums">
                اعتبار کد: {toPersianDigits(Math.floor(expiry / 60))}:
                {toPersianDigits(String(expiry % 60).padStart(2, '0'))}
              </span>
            </div>

            <div>
              <label className="block text-xs text-[#F5F1E8]/75 mb-1.5" htmlFor="otp-code">
                کد تایید ۶ رقمی
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-[#D6A53B]/70 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="otp-code"
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="• • • • • •"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  className="w-full rounded-xl bg-[#090909] border border-[#D6A53B]/30 focus:border-[#FFC451] px-4 py-3 text-center text-lg tracking-[0.45em] text-[#FFC451] tabular-nums"
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="btn-gold-primary w-full py-3 rounded-xl text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'در حال بررسی...' : 'تایید و ورود به حساب'}
            </button>

            <button
              type="button"
              disabled={cooldown > 0 || busy}
              onClick={() => handleRequestOtp()}
              className="w-full py-2 text-xs text-[#F5F1E8]/70 hover:text-[#FFC451] disabled:opacity-40 cursor-pointer"
            >
              {cooldown > 0
                ? `ارسال مجدد کد پس از ${toPersianDigits(cooldown)} ثانیه`
                : 'ارسال مجدد کد تایید'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
