import React, { useRef, useState } from 'react';
import { ImagePlus, Search, Trash2 } from 'lucide-react';
import { formatPriceToman, toPersianDigits } from '../lib/jalali.ts';
import type { BarberService, StyleMatchItem } from '../types.ts';

interface SmartStyleMatcherProps {
  onSelectService: (service: BarberService) => void;
}

const SAMPLE_PROMPTS = [
  'فید تمیز ریش و خط‌گیری تیز گونه',
  'مدل مو کوتاه و اسپرت برای تابستان',
  'اصلاح کلاسیک با حوله داغ و تیغ برای مراسم',
  'ماساژ سر و شستشوی آرامش‌بخش',
];

export function SmartStyleMatcher({ onSelectService }: SmartStyleMatcherProps) {
  const [queryText, setQueryText] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<'image/jpeg' | 'image/png' | 'image/webp' | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<StyleMatchItem[] | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('فرمت تصویر باید JPG، PNG یا WebP باشد.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError('حداکثر حجم تصویر ۴ مگابایت است.');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setImagePreview(dataUrl);
        setImageBase64(dataUrl.slice(commaIdx + 1));
        setImageMime(file.type as 'image/jpeg' | 'image/png' | 'image/webp');
      }
    };
    reader.readAsDataURL(file);
  };

  const clearImage = () => {
    setImagePreview(null);
    setImageBase64(null);
    setImageMime(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const runSearch = async (overrideText?: string) => {
    const activeText = overrideText !== undefined ? overrideText : queryText;
    if (!activeText.trim() && !imageBase64) {
      setError('لطفاً استایل دلخواه خود را بنویسید یا یک تصویر نمونه بارگذاری کنید.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const resp = await fetch('/api/smart-match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          queryText: activeText.trim() || undefined,
          imageBase64: imageBase64 || undefined,
          imageMimeType: imageMime || undefined,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        results?: StyleMatchItem[];
        error?: string;
      };
      if (!resp.ok || !data.results) {
        setError(data.error || 'خطا در تحلیل استایل. لطفاً دوباره تلاش کنید.');
        return;
      }
      setResults(data.results);
    } catch {
      setError('خطا در برقراری ارتباط با سرور.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      id="style-match"
      className="py-16 md:py-20 border-t border-[#D6A53B]/12 bg-[#070706]"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl mb-8">
          <p className="text-xs text-[#D6A53B] tracking-wide mb-2">
            جستجو و تطبیق هوشمند استایل
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#F5F1E8] text-balance">
            مدل دلخواهتان را توصیف یا تصویر آن را ارسال کنید
          </h2>
          <p className="mt-2.5 text-sm text-[#F5F1E8]/68 leading-relaxed">
            با تحلیل معنایی و تصویری، دقیق‌ترین خدمت مد استایل را بر اساس شباهت استایل به شما پیشنهاد می‌دهیم.
          </p>
        </div>

        <div className="glass-gold-panel rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col md:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#D6A53B]/75 absolute right-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') runSearch();
                }}
                placeholder="مثلاً: فید ریش تمیز با خط گونه دقیق یا کوتاهی رسمی با قیچی..."
                className="w-full rounded-xl bg-[#080807] border border-[#D6A53B]/25 focus:border-[#FFC451] pr-11 pl-4 py-3.5 text-sm text-[#F5F1E8] placeholder:text-[#F5F1E8]/35"
              />
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-3.5 rounded-xl border border-[#D6A53B]/35 text-sm text-[#F5F1E8] hover:border-[#FFC451] hover:text-[#FFC451] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                <span>تصویر نمونه</span>
              </button>

              <button
                type="button"
                onClick={() => runSearch()}
                disabled={loading}
                className="btn-gold-primary px-6 py-3.5 rounded-xl text-sm font-bold whitespace-nowrap shrink-0 disabled:opacity-55 cursor-pointer"
              >
                {loading ? 'در حال تحلیل...' : 'پیشنهاد خدمت'}
              </button>
            </div>
          </div>

          {imagePreview && (
            <div className="mt-4 flex items-center gap-3 p-2.5 rounded-xl bg-[#090909] border border-[#D6A53B]/20 w-fit">
              <img
                src={imagePreview}
                alt="تصویر نمونه استایل"
                className="w-14 h-14 object-cover rounded-lg"
                referrerPolicy="no-referrer"
              />
              <div className="text-xs text-[#F5F1E8]/80">
                <p className="font-medium">تصویر مرجع آماده تحلیل است</p>
                <button
                  type="button"
                  onClick={clearImage}
                  className="mt-1 inline-flex items-center gap-1 text-red-400 hover:text-red-300 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف تصویر</span>
                </button>
              </div>
            </div>
          )}

          {/* Quick clickable query buttons */}
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#F5F1E8]/50 ml-1">جستجوهای سریع:</span>
            {SAMPLE_PROMPTS.map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setQueryText(sample);
                  runSearch(sample);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0d0c0a] border border-[#D6A53B]/18 text-[#F5F1E8]/80 hover:border-[#D6A53B]/55 hover:text-[#FFC451] transition-colors cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>

          {error && (
            <p className="mt-4 text-xs text-red-300 bg-red-950/35 border border-red-500/30 rounded-xl px-4 py-3">
              {error}
            </p>
          )}

          {results && results.length > 0 && (
            <div className="mt-6 pt-6 border-t border-[#D6A53B]/18 grid grid-cols-1 md:grid-cols-3 gap-4">
              {results.slice(0, 3).map((item, index) => (
                <div
                  key={item.service.id}
                  className={`rounded-xl p-4 flex flex-col justify-between transition-colors ${
                    index === 0
                      ? 'bg-[#19150d] border border-[#D6A53B]/55'
                      : 'bg-[#0e0d0b] border border-[#D6A53B]/18'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#FFC451] mb-2">
                      <span>{index === 0 ? 'بهترین تطابق' : item.matchedLabel}</span>
                      <span className="tabular-nums font-semibold">
                        {toPersianDigits(item.matchPercent)}٪ شباهت
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-[#F5F1E8]">
                      {item.service.nameFa}
                    </h3>
                    <p className="mt-1.5 text-xs text-[#F5F1E8]/68 leading-relaxed">
                      {item.service.descriptionFa}
                    </p>
                    <p className="mt-3 text-xs text-[#F5F1E8]/60 tabular-nums">
                      {toPersianDigits(item.service.durationMinutes)} دقیقه
                      <span className="mx-1.5 text-[#D6A53B]/50">·</span>
                      {formatPriceToman(item.service.priceToman)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectService(item.service)}
                    className={`mt-4 w-full py-2.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      index === 0
                        ? 'btn-gold-primary'
                        : 'border border-[#D6A53B]/40 text-[#FFC451] hover:bg-[#D6A53B]/12'
                    }`}
                  >
                    رزرو این خدمت
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
