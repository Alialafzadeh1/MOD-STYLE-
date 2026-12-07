# CHANGELOG — Phase 1: Backend Security & Infrastructure Hardening

**Project:** MOD STYLE | مد استایل (`BARBERSHOP`)  
**Scope:** Shared Backend (`Express` + `TypeScript` + `PostgreSQL` / `Drizzle ORM`) for Website (`/`), Mobile PWA (`/app`), and Admin Portal (`/admin`).  
**Date:** 2026-12-07  
**Unchanged Scope:** UI design/colors/fonts/pages, Capacitor config (`capacitor.config.ts`), APK build pipeline, PostgreSQL tables & existing data (zero destructive migrations).

---

## Summary of Created & Modified Files

### Created Files
- `src/server/security.ts` — Centralized HMAC/session secret enforcement, cookie builder, strict time/ID validators, URL/image URL checks, outbound webhook internal-address guard, JPEG/PNG/WebP magic-byte validator, CORS origin allowlist (including Capacitor Android WebView), and timing-safe secret comparison.
- `src/server/rateLimit.ts` — In-memory sliding-window rate limiter with stale-bucket pruning and per-phone in-flight OTP lock.
- `src/server/otpService.ts` — Atomic PostgreSQL OTP verification, resend cooldown, hourly per-phone cap, and invalidation of prior unused OTPs.
- `tests/security.test.ts` — Unit tests for secrets, OTP hashing, cookie flags, phone normalization, SSRF/URL validation, image magic bytes, CORS, and rate limiting.
- `tests/concurrency.integration.test.ts` — Real PostgreSQL integration tests for concurrent OTP replay, atomic attempt lockout, 2-chair booking capacity, same-customer overlap, closed-day/time rules, reschedule overlap, notification deduplication/cancellation, and advisory lock release.
- `CHANGELOG_PHASE1.md` — This changelog.

### Modified Files
- `server.ts` — Startup `initSecuritySecrets()`, security headers, production HTTPS enforcement, strict CORS allowlist, CSRF guard for cookie-authenticated mutations, route-scoped JSON body limits (`256kb` global, `6mb` for `/api/smart-match`), rate-limit middleware, atomic OTP request/verify integration, logout revocation for both Cookie and `Authorization: Session`, reserved admin phone protection, strict RBAC & Zod permission validation, audit log coverage, server-side notification scheduler, `CRON_SECRET`-protected `/api/internal/notifications/process`, JSON 404 for unknown `/api/*`, and production-safe global error handler.
- `src/middleware/auth.ts` — Safe cookie decoding (`try/catch`), 64-hex session token validation, `extractSessionToken()` helper, strict verified-factor admin resolution (verified Google email for Firebase; OTP-verified phone for phone sessions), and strict primary owner phone verification (`09369165097`).
- `src/server/bookingEngine.ts` — Strict `isValidTimeHHmm()` validation, `crypto.randomInt(100000, 1000000)` with collision check, `FOR UPDATE` row lock + sorted cross-date `pg_advisory_xact_lock` on reschedule, and same-customer overlap guard on reschedule.
- `src/server/notifications.ts` — Dedicated `pg.PoolClient` pinning for `pg_try_advisory_lock` / `pg_advisory_unlock` (prevents orphaned session locks across pooled connections), exponential retry backoff (2m / 10m, max 3 attempts), full cancellation of pending jobs on cancel/reschedule, and `startNotificationScheduler()` / `stopNotificationScheduler()`.
- `src/server/smsGateway.ts` — 10-second `AbortSignal.timeout` on outbound HTTP requests, public webhook URL validation for `custom_webhook` and `melipayamak`, and API key redaction in error strings.
- `src/context/AuthContext.tsx` — Added `X-Requested-With: XMLHttpRequest` header to `apiFetch` and `logout` requests for CSRF verification compatibility.
- `.env.example` — Completed template separating development and production variables (no real secrets).
- `package.json` — Added `"test": "tsx --test tests/*.test.ts"`.

---

## Verified Discrepancies Found & Fixed During Export Audit

1. **PostgreSQL `pg_try_advisory_lock` Pooled Connection Bug (`src/server/notifications.ts`):**
   - *Before:* Called `pg_try_advisory_lock` and `pg_advisory_unlock` via pooled `db.execute()`, which can check out two different connections and leave the session-scoped lock orphaned.
   - *Fixed:* Now checks out a dedicated `PoolClient` via `createPool().connect()`, runs both `pg_try_advisory_lock` and `pg_advisory_unlock` on that exact same client, and destroys the client (`client.release(err)`) if unlock fails.
2. **Empty Body No-Op on `PATCH /api/admin/settings` (`server.ts`):**
   - *Fixed:* Now returns HTTP `400` when neither schedule nor social fields are provided.
3. **Capacitor Scheme Origin Check (`src/server/security.ts`):**
   - *Fixed:* Handled non-special scheme `capacitor://localhost` where WHATWG `URL.origin` evaluates to `'null'`.

---

## Known Limitations & Items Remaining for Production / Phase 2

1. **Multi-Instance Rate Limiting:** `SlidingWindowRateLimiter` and `inFlightOtpPhones` live in process memory (per instance). PostgreSQL *does* share the 60s OTP cooldown, 5/hour phone cap, atomic OTP attempt counter/consume, booking advisory lock, and notification worker advisory lock across instances. For high-traffic multi-instance deployments, move IP rate limits to Redis or a PostgreSQL table.
2. **Cross-Instance `otp/request` Race Window:** Two simultaneous `POST /api/auth/otp/request` calls hitting *different* server instances at the exact same millisecond can both pass `checkOtpRequestPolicy` before either inserts into `otp_codes` (because the outbound SMS call runs before `storeNewOtpAtomic`).
3. **Android WebView `Authorization: Session` Issuance:** Backend middleware (`src/middleware/auth.ts`) already supports and revokes `Authorization: Session <token>`, while `POST /api/auth/otp/verify` currently emits only an `HttpOnly; Secure; SameSite=None; Partitioned` cookie (safer for browsers). In Phase 2 (Capacitor), either serve over same-origin HTTPS or explicitly enable native cookie/token bridging.
4. **Manual Secrets Required Before Production:** `SESSION_SECRET` (min 32 high-entropy chars), `SMS_GATEWAY_PROVIDER`, `SMS_GATEWAY_API_KEY`, `SMS_GATEWAY_SENDER`, `CRON_SECRET`, `GEMINI_API_KEY`, and PostgreSQL credentials (`SQL_*`).
5. **Dependency Audit (`bun audit`):** 3 transitive advisories exist (`@grpc/grpc-js` under Firebase SDK and `esbuild` under dev tooling) and should be evaluated during routine dependency upgrades.
6. **Git Branching:** The build container does not contain a `.git` repository; transfer this ZIP archive into a new branch `phase1-security-hardening` branched from `backup-before-phase1` in your GitHub repository without modifying `main` directly.
