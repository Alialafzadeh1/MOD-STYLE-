import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  admins,
  sessions,
  users,
  type AdminPermissions,
} from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  PRIMARY_OWNER_PHONE,
  isValidSessionTokenFormat,
} from '../server/security.ts';

export const SESSION_COOKIE_NAME = 'modstyle_session';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  phone: string | null;
  email: string | null;
  fullName: string | null;
  role: 'customer' | 'receptionist' | 'manager' | 'super_admin';
  isPrimaryOwner: boolean;
  permissions: AdminPermissions | null;
  authProvider: 'phone_otp' | 'google_firebase';
  smsNotificationsEnabled: boolean;
  reminderEnabled: boolean;
  followUpEnabled: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  authMethod?: 'firebase_bearer' | 'session_header' | 'session_cookie';
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function parseCookieHeader(
  cookieHeader: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    const rawVal = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function extractSessionToken(req: Request): {
  token: string | null;
  source: 'session_cookie' | 'session_header' | null;
} {
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (isValidSessionTokenFormat(cookieToken)) {
    return { token: cookieToken, source: 'session_cookie' };
  }
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Session ')) {
    const headerToken = authHeader.slice(8).trim();
    if (isValidSessionTokenFormat(headerToken)) {
      return { token: headerToken, source: 'session_header' };
    }
  }
  return { token: null, source: null };
}

function isVerifiedPrimaryOwner(adminRec: typeof admins.$inferSelect | null): boolean {
  if (!adminRec) return false;
  return (
    adminRec.status === 'active' &&
    adminRec.isPrimaryOwner === true &&
    adminRec.role === 'super_admin' &&
    adminRec.phone === PRIMARY_OWNER_PHONE
  );
}

/**
 * Resolves an active admin record strictly from the VERIFIED authentication factor:
 * - For `phone_otp` sessions: ONLY by verified phone number.
 * - For `google_firebase` sessions: ONLY by verified Google email (never by unverified user.phone).
 * This prevents a regular Google user from claiming an admin's phone in their profile to escalate privileges.
 */
async function resolveAdminByVerifiedIdentity(params: {
  verifiedPhone?: string | null;
  verifiedEmail?: string | null;
}) {
  const conditions = [];
  if (params.verifiedPhone) {
    conditions.push(eq(admins.phone, params.verifiedPhone));
  }
  if (params.verifiedEmail) {
    conditions.push(eq(admins.email, params.verifiedEmail.toLowerCase()));
  }
  if (conditions.length === 0) return null;

  const [adm] = await db
    .select()
    .from(admins)
    .where(and(or(...conditions), eq(admins.status, 'active')))
    .limit(1);

  return adm ?? null;
}

async function resolveAuthUser(req: AuthRequest): Promise<AuthenticatedUser | null> {
  // 1. Check Firebase Bearer token (Google Sign-In)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    if (idToken) {
      try {
        const decoded = await adminAuth.verifyIdToken(idToken);
        const emailLower = decoded.email ? decoded.email.toLowerCase() : null;
        const verifiedEmail = decoded.email_verified === true ? emailLower : null;
        const displayName = decoded.name || null;

        // Safe upsert preventing concurrent duplicate inserts
        const [upserted] = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email: emailLower,
            fullName: displayName,
            role: 'customer',
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: {
              email: emailLower,
              updatedAt: new Date(),
            },
          })
          .returning();

        // IMPORTANT: Only trust verified Google email for admin resolution on Firebase logins
        const adminRec = await resolveAdminByVerifiedIdentity({
          verifiedEmail,
        });
        const effectiveRole = (adminRec?.role ?? 'customer') as AuthenticatedUser['role'];

        if (upserted.role !== effectiveRole) {
          await db
            .update(users)
            .set({ role: effectiveRole, updatedAt: new Date() })
            .where(eq(users.id, upserted.id));
        }

        req.authMethod = 'firebase_bearer';
        return {
          id: upserted.id,
          uid: upserted.uid,
          phone: upserted.phone,
          email: upserted.email,
          fullName: upserted.fullName,
          role: effectiveRole,
          isPrimaryOwner: isVerifiedPrimaryOwner(adminRec),
          permissions: adminRec?.permissions ?? null,
          authProvider: 'google_firebase',
          smsNotificationsEnabled: upserted.smsNotificationsEnabled,
          reminderEnabled: upserted.reminderEnabled,
          followUpEnabled: upserted.followUpEnabled,
        };
      } catch {
        return null;
      }
    }
  }

  // 2. Check HttpOnly OTP session cookie or "Session <token>" header (Android WebView fallback)
  const { token: sessionToken, source } = extractSessionToken(req);
  if (!sessionToken || !source) return null;

  const tokenHash = hashToken(sessionToken);
  const now = new Date();
  const rows = await db
    .select({
      sessionId: sessions.id,
      user: users,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (!rows.length) return null;
  const usr = rows[0].user;

  // IMPORTANT: Only trust OTP-verified phone number for admin resolution on phone_otp sessions
  const adminRec = await resolveAdminByVerifiedIdentity({
    verifiedPhone: usr.phone,
  });
  const effectiveRole = (adminRec?.role ?? 'customer') as AuthenticatedUser['role'];

  if (usr.role !== effectiveRole) {
    await db
      .update(users)
      .set({ role: effectiveRole, updatedAt: now })
      .where(eq(users.id, usr.id));
  }

  req.authMethod = source;
  return {
    id: usr.id,
    uid: usr.uid,
    phone: usr.phone,
    email: usr.email,
    fullName: usr.fullName,
    role: effectiveRole,
    isPrimaryOwner: isVerifiedPrimaryOwner(adminRec),
    permissions: adminRec?.permissions ?? null,
    authProvider: 'phone_otp',
    smsNotificationsEnabled: usr.smsNotificationsEnabled,
    reminderEnabled: usr.reminderEnabled,
    followUpEnabled: usr.followUpEnabled,
  };
}

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
) => {
  try {
    req.authUser = (await resolveAuthUser(req)) ?? undefined;
  } catch (err) {
    console.error('optionalAuth error:', err);
  }
  next();
};

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = await resolveAuthUser(req);
    if (!user) {
      return res.status(401).json({
        error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.',
      });
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('requireAuth error:', err);
    return res.status(401).json({ error: 'احراز هویت نامعتبر است.' });
  }
};

export const requireAdmin = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = await resolveAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'ورود به حساب مدیریت الزامی است.' });
    }
    if (
      user.role !== 'super_admin' &&
      user.role !== 'manager' &&
      user.role !== 'receptionist'
    ) {
      return res.status(403).json({
        error: 'شما مجوز دسترسی به پنل مدیریت را ندارید.',
      });
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('requireAdmin error:', err);
    return res.status(401).json({ error: 'خطا در بررسی مجوز مدیریت.' });
  }
};

export const requirePermission = (perm: keyof AdminPermissions) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const user = req.authUser ?? (await resolveAuthUser(req));
      if (!user) {
        return res.status(401).json({ error: 'ورود الزامی است.' });
      }
      if (user.role === 'customer') {
        return res.status(403).json({
          error: 'شما مجوز دسترسی به پنل مدیریت را ندارید.',
        });
      }
      if (user.isPrimaryOwner || user.permissions?.[perm] === true) {
        req.authUser = user;
        return next();
      }
      return res.status(403).json({
        error: 'دسترسی شما برای انجام این عملیات محدود شده است.',
      });
    } catch (err) {
      console.error('requirePermission error:', err);
      return res.status(403).json({ error: 'خطا در بررسی سطح دسترسی.' });
    }
  };
};

export const requirePrimaryOwner = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const user = req.authUser ?? (await resolveAuthUser(req));
    if (!user) {
      return res.status(401).json({ error: 'ورود الزامی است.' });
    }
    if (!user.isPrimaryOwner || user.role !== 'super_admin') {
      return res.status(403).json({
        error: 'این عملیات فقط توسط مدیر ارشد اصلی (مالک) مجاز است.',
      });
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('requirePrimaryOwner error:', err);
    return res.status(403).json({ error: 'عدم دسترسی مالک.' });
  }
};
