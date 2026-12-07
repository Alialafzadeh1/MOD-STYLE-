import { toE164IranPhone } from '../lib/phone.ts';
import { isSafePublicWebhookUrl } from './security.ts';

const SMS_FETCH_TIMEOUT_MS = 10_000;

function sanitizeGatewayError(err: unknown, apiKey: string): string {
  const raw = err instanceof Error ? err.message : 'SMS gateway network error';
  if (!apiKey) return raw.slice(0, 300);
  return raw
    .split(apiKey)
    .join('[REDACTED]')
    .split(encodeURIComponent(apiKey))
    .join('[REDACTED]')
    .slice(0, 300);
}

export type SmsProvider =
  | 'kavenegar'
  | 'sms_ir'
  | 'melipayamak'
  | 'ippanel'
  | 'custom_webhook';

export interface SmsSendResult {
  ok: boolean;
  provider: string;
  unconfigured?: boolean;
  messageId?: string;
  error?: string;
}

export function getSmsGatewayStatus() {
  const provider = (process.env.SMS_GATEWAY_PROVIDER || 'kavenegar') as SmsProvider;
  const apiKey = (process.env.SMS_GATEWAY_API_KEY || '').trim();
  const sender = (process.env.SMS_GATEWAY_SENDER || '').trim();
  const baseUrl = (process.env.SMS_GATEWAY_BASE_URL || '').trim();
  const configured =
    provider === 'custom_webhook'
      ? Boolean(baseUrl && apiKey)
      : Boolean(apiKey);

  return {
    configured,
    provider,
    hasSender: Boolean(sender),
    hasOtpTemplate: Boolean(
      process.env.SMS_OTP_TEMPLATE_NAME || process.env.SMS_OTP_TEMPLATE_ID,
    ),
  };
}

/**
 * Sends a real SMS message via the configured Iranian SMS gateway.
 * Never fakes or simulates success when API credentials are not configured.
 */
export async function sendSms(
  phone: string,
  message: string,
): Promise<SmsSendResult> {
  const status = getSmsGatewayStatus();
  const apiKey = (process.env.SMS_GATEWAY_API_KEY || '').trim();
  const sender = (process.env.SMS_GATEWAY_SENDER || '').trim();
  const baseUrl = (process.env.SMS_GATEWAY_BASE_URL || '').trim();

  if (!status.configured) {
    return {
      ok: false,
      unconfigured: true,
      provider: status.provider,
      error:
        'درگاه پیامک روی سرور پیکربندی نشده است. لطفاً متغیرهای SMS_GATEWAY_PROVIDER و SMS_GATEWAY_API_KEY را در تنظیمات سرور وارد کنید.',
    };
  }

  try {
    switch (status.provider) {
      case 'kavenegar': {
        const url = `https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/sms/send.json`;
        const body = new URLSearchParams({
          receptor: phone,
          message,
          ...(sender ? { sender } : {}),
        });
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
        });
        const data = (await resp.json().catch(() => null)) as {
          return?: { status?: number; message?: string };
          entries?: Array<{ messageid?: number }>;
        } | null;
        if (!resp.ok || data?.return?.status !== 200) {
          return {
            ok: false,
            provider: 'kavenegar',
            error: data?.return?.message || `HTTP ${resp.status}`,
          };
        }
        return {
          ok: true,
          provider: 'kavenegar',
          messageId: String(data?.entries?.[0]?.messageid ?? ''),
        };
      }

      case 'sms_ir': {
        const resp = await fetch('https://api.sms.ir/v1/send/bulk', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
          },
          body: JSON.stringify({
            lineNumber: sender ? Number(sender) : undefined,
            messageText: message,
            mobiles: [phone],
          }),
          signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
        });
        const data = (await resp.json().catch(() => null)) as {
          status?: number;
          message?: string;
          data?: { messageIds?: number[] };
        } | null;
        if (!resp.ok || data?.status !== 1) {
          return {
            ok: false,
            provider: 'sms_ir',
            error: data?.message || `HTTP ${resp.status}`,
          };
        }
        return {
          ok: true,
          provider: 'sms_ir',
          messageId: String(data?.data?.messageIds?.[0] ?? ''),
        };
      }

      case 'ippanel': {
        const resp = await fetch('https://api2.ippanel.com/api/v1/sms/send/webservice/single', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: apiKey,
          },
          body: JSON.stringify({
            recipient: [toE164IranPhone(phone)],
            sender,
            message,
          }),
          signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
        });
        const data = (await resp.json().catch(() => null)) as {
          code?: number;
          error_message?: string;
          data?: { message_id?: string | number };
        } | null;
        if (!resp.ok || (data?.code && data.code !== 200)) {
          return {
            ok: false,
            provider: 'ippanel',
            error: data?.error_message || `HTTP ${resp.status}`,
          };
        }
        return {
          ok: true,
          provider: 'ippanel',
          messageId: String(data?.data?.message_id ?? ''),
        };
      }

      case 'melipayamak': {
        if (baseUrl && !isSafePublicWebhookUrl(baseUrl)) {
          return {
            ok: false,
            provider: 'melipayamak',
            error: 'آدرس پایه درگاه پیامک معتبر یا امن نیست.',
          };
        }
        const url =
          baseUrl ||
          `https://console.melipayamak.com/api/send/simple/${encodeURIComponent(apiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: sender,
            to: phone,
            text: message,
          }),
          signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
        });
        const data = (await resp.json().catch(() => null)) as {
          recId?: number;
          status?: string;
        } | null;
        if (!resp.ok) {
          return {
            ok: false,
            provider: 'melipayamak',
            error: data?.status || `HTTP ${resp.status}`,
          };
        }
        return {
          ok: true,
          provider: 'melipayamak',
          messageId: String(data?.recId ?? ''),
        };
      }

      case 'custom_webhook': {
        if (!isSafePublicWebhookUrl(baseUrl)) {
          return {
            ok: false,
            provider: 'custom_webhook',
            error: 'آدرس وب‌هوک پیامک معتبر یا مجاز نیست.',
          };
        }
        const resp = await fetch(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            phone,
            e164: toE164IranPhone(phone),
            sender,
            message,
          }),
          signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
        });
        const data = (await resp.json().catch(() => null)) as {
          id?: string;
          error?: string;
        } | null;
        if (!resp.ok) {
          return {
            ok: false,
            provider: 'custom_webhook',
            error: data?.error || `HTTP ${resp.status}`,
          };
        }
        return {
          ok: true,
          provider: 'custom_webhook',
          messageId: data?.id ?? '',
        };
      }

      default:
        return {
          ok: false,
          provider: status.provider,
          error: `Unsupported SMS gateway provider: ${status.provider}`,
        };
    }
  } catch (err) {
    return {
      ok: false,
      provider: status.provider,
      error: sanitizeGatewayError(err, apiKey),
    };
  }
}

/**
 * Sends a real OTP verification code via template/lookup API when supported,
 * falling back to standard sendSms through the configured gateway.
 */
export async function sendOtpSms(
  phone: string,
  code: string,
): Promise<SmsSendResult> {
  const status = getSmsGatewayStatus();
  const apiKey = (process.env.SMS_GATEWAY_API_KEY || '').trim();

  if (!status.configured) {
    return {
      ok: false,
      unconfigured: true,
      provider: status.provider,
      error:
        'درگاه پیامک ایران روی سرور فعال نشده است. برای ارسال واقعی کد تایید، متغیر SMS_GATEWAY_API_KEY را در تنظیمات Secrets اضافه کنید یا از ورود با حساب گوگل استفاده نمایید.',
    };
  }

  try {
    if (status.provider === 'kavenegar' && process.env.SMS_OTP_TEMPLATE_NAME) {
      const url = `https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/verify/lookup.json`;
      const body = new URLSearchParams({
        receptor: phone,
        token: code,
        template: process.env.SMS_OTP_TEMPLATE_NAME,
      });
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
      });
      const data = (await resp.json().catch(() => null)) as {
        return?: { status?: number; message?: string };
        entries?: Array<{ messageid?: number }>;
      } | null;
      if (resp.ok && data?.return?.status === 200) {
        return {
          ok: true,
          provider: 'kavenegar',
          messageId: String(data?.entries?.[0]?.messageid ?? ''),
        };
      }
      return {
        ok: false,
        provider: 'kavenegar',
        error: data?.return?.message || `HTTP ${resp.status}`,
      };
    }

    if (status.provider === 'sms_ir' && process.env.SMS_OTP_TEMPLATE_ID) {
      const resp = await fetch('https://api.sms.ir/v1/send/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
        },
        body: JSON.stringify({
          mobile: phone,
          templateId: Number(process.env.SMS_OTP_TEMPLATE_ID),
          parameters: [{ name: 'CODE', value: code }],
        }),
        signal: AbortSignal.timeout(SMS_FETCH_TIMEOUT_MS),
      });
      const data = (await resp.json().catch(() => null)) as {
        status?: number;
        message?: string;
        data?: { messageId?: number };
      } | null;
      if (resp.ok && data?.status === 1) {
        return {
          ok: true,
          provider: 'sms_ir',
          messageId: String(data?.data?.messageId ?? ''),
        };
      }
      return {
        ok: false,
        provider: 'sms_ir',
        error: data?.message || `HTTP ${resp.status}`,
      };
    }

    const message = `کد تایید ورود شما به MOD STYLE (مد استایل): ${code}\nاعتبار کد: ۲ دقیقه`;
    return sendSms(phone, message);
  } catch (err) {
    return {
      ok: false,
      provider: status.provider,
      error: sanitizeGatewayError(err, apiKey),
    };
  }
}
