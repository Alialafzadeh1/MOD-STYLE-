import type { NextFunction, Request, Response } from 'express';
import { extractClientIp } from './security.ts';

interface RateBucket {
  timestamps: number[];
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * In-memory sliding-window rate limiter with automatic stale-entry pruning.
 * Suitable for single-instance protection; pairs with PostgreSQL-backed cooldowns
 * and advisory locks for multi-instance OTP consistency.
 */
export class SlidingWindowRateLimiter {
  private buckets = new Map<string, RateBucket>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(cleanupIntervalMs = 5 * 60 * 1000) {
    this.cleanupTimer = setInterval(() => this.prune(), cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  check(key: string, maxRequests: number, windowMs: number, now = Date.now()): RateLimitResult {
    const cutoff = now - windowMs;
    const existing = this.buckets.get(key);
    const active = existing ? existing.timestamps.filter((t) => t > cutoff) : [];

    if (active.length >= maxRequests) {
      const oldest = active[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, { timestamps: active, windowMs });
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    active.push(now);
    this.buckets.set(key, { timestamps: active, windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterSeconds: 0,
    };
  }

  prune(now = Date.now()): void {
    for (const [key, bucket] of this.buckets.entries()) {
      const cutoff = now - bucket.windowMs;
      const active = bucket.timestamps.filter((t) => t > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        bucket.timestamps = active;
      }
    }
  }

  reset(): void {
    this.buckets.clear();
  }

  stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

export const globalRateLimiter = new SlidingWindowRateLimiter();

/**
 * Prevents parallel OTP SMS requests for the same phone number from racing
 * across the outbound SMS gateway network call inside one server instance.
 */
const inFlightOtpPhones = new Set<string>();

export function acquireInFlightOtpLock(phone: string): boolean {
  if (inFlightOtpPhones.has(phone)) return false;
  inFlightOtpPhones.add(phone);
  return true;
}

export function releaseInFlightOtpLock(phone: string): void {
  inFlightOtpPhones.delete(phone);
}

export function createIpRateLimitMiddleware(options: {
  scope: string;
  maxRequests: number;
  windowMs: number;
  messageFa?: string;
}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = extractClientIp(req);
    const result = globalRateLimiter.check(
      `${options.scope}:ip:${ip}`,
      options.maxRequests,
      options.windowMs,
    );
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      return res.status(429).json({
        error:
          options.messageFa ||
          `تعداد درخواست‌ها بیش از حد مجاز است. لطفاً ${result.retryAfterSeconds} ثانیه دیگر تلاش کنید.`,
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }
    next();
  };
}
