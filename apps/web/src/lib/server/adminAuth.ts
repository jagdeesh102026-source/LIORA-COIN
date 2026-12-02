/**
 * LIORA COIN — Server-Side Administrative Authentication & RBAC Gateway
 * Phase 2: Production Database and Admin Security
 *
 * Implements:
 * - Scrypt-based cryptographic password hashing with unique random salts.
 * - Elimination of default/development administrator accounts in production/staging.
 * - Sliding-window login rate limiting with IP/account lockouts.
 * - CSRF validation for all state-changing administrative and financial operations.
 * - MFA-ready verification hooks.
 * - Zero credentials printed in source code, logs, or error responses.
 */

import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { serverDb, UserRecord, TradingBotSessionRecord } from './db';
import { prisma } from './prisma';
import {
  verifyTotpToken,
  verifyAndConsumeTotpTokenPersistent,
  verifyAndConsumeRecoveryCode,
} from './totp';
import {
  isEncryptedMfaSecret,
  decryptMfaSecret,
  encryptMfaSecret,
} from './mfaEncryption';

export interface AdminAuthResult {
  authorized: boolean;
  user: UserRecord | null;
  session: TradingBotSessionRecord | null;
  response?: NextResponse;
}

export const SESSION_COOKIE_NAME = 'liora_session';
export const LEGACY_SESSION_COOKIE_NAME = 'liora_bot_session';

// ============================================================================
// RATE LIMITING (PERSISTENT POSTGRESQL & ATOMIC CROSS-WORKER ENFORCEMENT)
// ============================================================================

interface RateLimitBucket {
  failedAttempts: number;
  firstAttemptAt: number;
  lockedUntil: number | null;
}

const loginRateLimitMap = new Map<string, RateLimitBucket>();
const MAX_FAILED_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes lockout

function checkLoginRateLimitMemory(cleanKey: string): {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds?: number;
} {
  const now = Date.now();
  const bucket = loginRateLimitMap.get(cleanKey);

  if (!bucket) {
    return { allowed: true, remainingAttempts: MAX_FAILED_ATTEMPTS };
  }

  if (bucket.lockedUntil && bucket.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((bucket.lockedUntil - now) / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  if (now - bucket.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginRateLimitMap.delete(cleanKey);
    return { allowed: true, remainingAttempts: MAX_FAILED_ATTEMPTS };
  }

  if (bucket.failedAttempts >= MAX_FAILED_ATTEMPTS) {
    bucket.lockedUntil = now + LOCKOUT_DURATION_MS;
    const retryAfterSeconds = Math.ceil(LOCKOUT_DURATION_MS / 1000);
    return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
  }

  return {
    allowed: true,
    remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - bucket.failedAttempts),
  };
}

function recordFailedLoginAttemptMemory(cleanKey: string): void {
  const now = Date.now();
  const bucket = loginRateLimitMap.get(cleanKey);

  if (!bucket || now - bucket.firstAttemptAt > RATE_LIMIT_WINDOW_MS) {
    loginRateLimitMap.set(cleanKey, {
      failedAttempts: 1,
      firstAttemptAt: now,
      lockedUntil: null,
    });
  } else {
    bucket.failedAttempts += 1;
    if (bucket.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      bucket.lockedUntil = now + LOCKOUT_DURATION_MS;
    }
  }
}

/**
 * Checks authentication rate limit status backed by PostgreSQL with in-memory fallback.
 * Survives process restarts and synchronizes state across multi-process Passenger workers.
 */
export async function checkLoginRateLimit(key: string): Promise<{
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds?: number;
}> {
  const cleanKey = key.trim().toLowerCase();
  const now = Date.now();

  try {
    const record = await prisma.authRateLimit.findUnique({
      where: { key: cleanKey },
    });

    if (!record) {
      return checkLoginRateLimitMemory(cleanKey);
    }

    // 1. Check active lockout
    if (record.lockedUntil && record.lockedUntil.getTime() > now) {
      const retryAfterSeconds = Math.ceil((record.lockedUntil.getTime() - now) / 1000);
      return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
    }

    // 2. Check window expiration (15 minutes)
    if (now - record.firstAttemptAt.getTime() > RATE_LIMIT_WINDOW_MS) {
      return { allowed: true, remainingAttempts: MAX_FAILED_ATTEMPTS };
    }

    // 3. Check if failedAttempts reached limit
    if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      const lockedUntilMs = record.lockedUntil ? record.lockedUntil.getTime() : record.firstAttemptAt.getTime() + LOCKOUT_DURATION_MS;
      if (lockedUntilMs > now) {
        const retryAfterSeconds = Math.ceil((lockedUntilMs - now) / 1000);
        return { allowed: false, remainingAttempts: 0, retryAfterSeconds };
      }
      return { allowed: true, remainingAttempts: MAX_FAILED_ATTEMPTS };
    }

    return {
      allowed: true,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - record.failedAttempts),
    };
  } catch (err: any) {
    // Fail closed when PostgreSQL is unavailable in production or when database persistence is active.
    // An attacker cannot bypass rate limits by overwhelming or disconnecting the database.
    const isDbEnforced =
      process.env.NODE_ENV === 'production' ||
      process.env.OXENIQ_ENV === 'production' ||
      process.env.OXENIQ_PERSISTENCE_MODE === 'postgres' ||
      Boolean(process.env.DATABASE_URL);

    if (isDbEnforced) {
      console.error(`[RateLimiter] Database rate limiting check failed for key "${cleanKey}". Failing closed for security.`);
      return {
        allowed: false,
        remainingAttempts: 0,
        retryAfterSeconds: 60,
      };
    }
    return checkLoginRateLimitMemory(cleanKey);
  }
}

/**
 * Records a failed authentication attempt with atomic PostgreSQL upsert.
 * Enforces atomic state mutation across concurrent requests and multi-worker Passenger environments.
 */
export async function recordFailedLoginAttempt(key: string): Promise<void> {
  const cleanKey = key.trim().toLowerCase();
  recordFailedLoginAttemptMemory(cleanKey);

  try {
    await prisma.$executeRawUnsafe(`
      INSERT INTO "auth_rate_limits" ("key", "failedAttempts", "firstAttemptAt", "lockedUntil", "updatedAt")
      VALUES ($1, 1, NOW(), NULL, NOW())
      ON CONFLICT ("key") DO UPDATE
      SET
        "firstAttemptAt" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN NOW()
          WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN NOW()
          ELSE "auth_rate_limits"."firstAttemptAt"
        END,
        "failedAttempts" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN 1
          WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN 1
          ELSE "auth_rate_limits"."failedAttempts" + 1
        END,
        "lockedUntil" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" > NOW() THEN "auth_rate_limits"."lockedUntil"
          WHEN (
            CASE
              WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN 1
              WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN 1
              ELSE "auth_rate_limits"."failedAttempts" + 1
            END
          ) >= 5 THEN NOW() + INTERVAL '15 minutes'
          ELSE NULL
        END,
        "updatedAt" = NOW()
    `, cleanKey);
  } catch (err) {
    console.warn('[RateLimiter] Database upsert fallback to in-memory:', err);
  }
}

/**
 * Resets rate limit counters upon successful authentication in PostgreSQL and memory.
 */
export async function resetLoginRateLimit(key: string): Promise<void> {
  const cleanKey = key.trim().toLowerCase();
  loginRateLimitMap.delete(cleanKey);

  try {
    await prisma.authRateLimit.deleteMany({
      where: { key: cleanKey },
    });
  } catch (err) {
    console.warn('[RateLimiter] Database delete fallback to in-memory:', err);
  }
}

/**
 * Validates IPv4 or IPv6 string syntax to block header injection attacks.
 */
function isValidIpAddress(ip: string): boolean {
  if (!ip || typeof ip !== 'string') return false;
  const clean = ip.trim();
  const ipv4Pattern = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
  const ipv6Pattern = /^[a-fA-F0-9:]+$/;
  return ipv4Pattern.test(clean) || (ipv6Pattern.test(clean) && clean.includes(':'));
}

/**
 * Verifies if an IP address belongs to trusted proxy infrastructure.
 * Default trusted proxies include loopback addresses.
 * Configurable via TRUSTED_PROXIES environment variable (comma-separated).
 */
function isTrustedProxy(ip: string): boolean {
  if (!ip) return false;
  const clean = ip.trim().toLowerCase();

  // Loopback addresses (Nginx -> Passenger reverse proxy)
  if (clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1') {
    return true;
  }

  // Parse configurable TRUSTED_PROXIES
  const envProxies = process.env.TRUSTED_PROXIES;
  if (envProxies) {
    const list = envProxies.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
    if (list.includes(clean)) return true;
  }

  return false;
}

/**
 * Extracts a secure client IP address.
 *
 * Security Requirements:
 * - Direct socket remote address is checked first. If the immediate connection does not come from
 *   a trusted proxy (e.g. direct connection or untrusted peer), forwarding headers are IGNORED.
 * - When behind a trusted proxy (Nginx / Passenger on AlmaLinux 8.10):
 *   - Evaluates X-Real-IP if set by Nginx (most direct, single-hop overwrite).
 *   - Traverses X-Forwarded-For from RIGHT to LEFT, discarding trusted proxy hops until reaching
 *     the first untrusted IP (the genuine client IP). Leftmost spoofed hops injected by the client
 *     are never blindly trusted.
 * - Validates strict IPv4 / IPv6 syntax to prevent header injection attacks.
 */
export function getSafeClientIp(req: NextRequest): string {
  // If Next.js runtime provides socket IP (req.ip), check if immediate connection is from a trusted proxy
  const socketIp = (req as any).ip?.trim();
  if (socketIp && isValidIpAddress(socketIp) && !isTrustedProxy(socketIp)) {
    // Untrusted direct connection: client bypassed reverse proxy or connected directly.
    // DO NOT trust any forwarding headers! Return the socket IP directly.
    return socketIp;
  }

  // 1. Direct proxy header set by Nginx via `proxy_set_header X-Real-IP $remote_addr;`
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp && isValidIpAddress(realIp) && !isTrustedProxy(realIp)) {
    return realIp;
  }

  // 2. X-Forwarded-For: traverse from rightmost (last proxy hop) backwards to find first untrusted IP
  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  if (forwardedFor) {
    const hops = forwardedFor.split(',').map((h) => h.trim()).filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i--) {
      const hop = hops[i];
      if (isValidIpAddress(hop)) {
        // If this hop is not a trusted proxy, it is the true client IP!
        if (!isTrustedProxy(hop)) {
          return hop;
        }
      }
    }
    // If all hops were trusted proxies (e.g. internal health check from 127.0.0.1), use the last hop
    if (hops.length > 0 && isValidIpAddress(hops[hops.length - 1])) {
      return hops[hops.length - 1];
    }
  }

  if (realIp && isValidIpAddress(realIp)) {
    return realIp;
  }

  if (socketIp && isValidIpAddress(socketIp)) {
    return socketIp;
  }

  return '127.0.0.1';
}

/**
 * Dual Rate Limiter: Enforces simultaneous rate limits on BOTH client IP and Account Username.
 * Prevents attackers from rotating spoofed X-Forwarded-For headers to brute-force a single account.
 */
export async function checkAccountAndIpRateLimit(
  ip: string,
  username: string
): Promise<{
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds?: number;
}> {
  const ipKey = `ip:${ip.toLowerCase()}`;
  const userKey = `user:${username.trim().toLowerCase()}`;

  const ipStatus = await checkLoginRateLimit(ipKey);
  if (!ipStatus.allowed) {
    return ipStatus;
  }

  const userStatus = await checkLoginRateLimit(userKey);
  if (!userStatus.allowed) {
    return userStatus;
  }

  return {
    allowed: true,
    remainingAttempts: Math.min(ipStatus.remainingAttempts, userStatus.remainingAttempts),
  };
}

/**
 * Atomic Admission Control: Consumes an authentication attempt slot in PostgreSQL BEFORE
 * credential verification runs. Prevents TOCTOU race conditions under simultaneous requests
 * across single or multiple Passenger workers. Fails closed if PostgreSQL is unavailable.
 */
export async function consumeLoginAttemptAtomically(key: string): Promise<{
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds?: number;
}> {
  const cleanKey = key.trim().toLowerCase();

  try {
    const rows = await prisma.$queryRawUnsafe<
      Array<{
        failedAttempts: number;
        lockedUntil: Date | null;
        retryAfterSeconds: number | null;
      }>
    >(
      `
      INSERT INTO "auth_rate_limits" ("key", "failedAttempts", "firstAttemptAt", "lockedUntil", "updatedAt")
      VALUES ($1, 1, NOW(), NULL, NOW())
      ON CONFLICT ("key") DO UPDATE
      SET
        "firstAttemptAt" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN NOW()
          WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN NOW()
          ELSE "auth_rate_limits"."firstAttemptAt"
        END,
        "failedAttempts" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN 1
          WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN 1
          ELSE "auth_rate_limits"."failedAttempts" + 1
        END,
        "lockedUntil" = CASE
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" <= NOW() THEN NULL
          WHEN NOW() - "auth_rate_limits"."firstAttemptAt" > INTERVAL '15 minutes' THEN NULL
          WHEN "auth_rate_limits"."lockedUntil" IS NOT NULL AND "auth_rate_limits"."lockedUntil" > NOW() THEN "auth_rate_limits"."lockedUntil"
          WHEN "auth_rate_limits"."failedAttempts" + 1 >= 5 THEN NOW() + INTERVAL '15 minutes'
          ELSE NULL
        END,
        "updatedAt" = NOW()
      RETURNING
        "failedAttempts",
        "lockedUntil",
        EXTRACT(EPOCH FROM ("lockedUntil" - NOW()))::double precision AS "retryAfterSeconds"
      `,
      cleanKey
    );

    const row = rows[0];
    if (!row) {
      return { allowed: false, remainingAttempts: 0, retryAfterSeconds: 60 };
    }

    if (row.failedAttempts > MAX_FAILED_ATTEMPTS) {
      const retryAfterSeconds = Math.max(1, Math.ceil(Number(row.retryAfterSeconds ?? 900)));
      return {
        allowed: false,
        remainingAttempts: 0,
        retryAfterSeconds,
      };
    }

    return {
      allowed: true,
      remainingAttempts: Math.max(0, MAX_FAILED_ATTEMPTS - row.failedAttempts),
    };
  } catch (err) {
    const isDbEnforced =
      process.env.NODE_ENV === 'production' ||
      process.env.OXENIQ_ENV === 'production' ||
      process.env.OXENIQ_PERSISTENCE_MODE === 'postgres' ||
      Boolean(process.env.DATABASE_URL);

    if (isDbEnforced) {
      console.error(`[RateLimiter] Atomic admission check failed for key "${cleanKey}". Failing closed for security.`);
      return {
        allowed: false,
        remainingAttempts: 0,
        retryAfterSeconds: 60,
      };
    }

    const memStatus = checkLoginRateLimitMemory(cleanKey);
    if (!memStatus.allowed) {
      return memStatus;
    }
    recordFailedLoginAttemptMemory(cleanKey);
    return {
      allowed: true,
      remainingAttempts: Math.max(0, memStatus.remainingAttempts - 1),
    };
  }
}

export async function consumeAccountAndIpAttempt(
  ip: string,
  username: string
): Promise<{
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds?: number;
}> {
  const ipKey = `ip:${ip.toLowerCase()}`;
  const userKey = `user:${username.trim().toLowerCase()}`;

  const ipStatus = await consumeLoginAttemptAtomically(ipKey);
  if (!ipStatus.allowed) {
    return ipStatus;
  }

  const userStatus = await consumeLoginAttemptAtomically(userKey);
  if (!userStatus.allowed) {
    return userStatus;
  }

  return {
    allowed: true,
    remainingAttempts: Math.min(ipStatus.remainingAttempts, userStatus.remainingAttempts),
  };
}

export async function recordFailedAccountAndIpAttempt(ip: string, username: string): Promise<void> {
  await Promise.all([
    recordFailedLoginAttempt(`ip:${ip.toLowerCase()}`),
    recordFailedLoginAttempt(`user:${username.trim().toLowerCase()}`),
  ]);
}

export async function resetAccountAndIpRateLimit(ip: string, username: string): Promise<void> {
  await Promise.all([
    resetLoginRateLimit(`ip:${ip.toLowerCase()}`),
    resetLoginRateLimit(`user:${username.trim().toLowerCase()}`),
  ]);
}

// ============================================================================
// CSRF DEFENSE FOR COOKIE-AUTHENTICATED MUTATIONS
// ============================================================================

export function validateCsrfProtection(req: NextRequest): { valid: boolean; reason?: string } {
  // Safe read methods bypass CSRF checks
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return { valid: true };
  }

  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = req.headers.get('host');

  // Always enforce Origin / Host match first if Origin header is present
  let verifiedSameOrigin = false;
  if (origin) {
    if (!host) {
      return { valid: false, reason: 'CSRF validation failed: Missing Host header for Origin check.' };
    }
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== host.toLowerCase()) {
        return { valid: false, reason: 'CSRF validation failed: Cross-origin request rejected.' };
      }
      verifiedSameOrigin = true;
    } catch {
      return { valid: false, reason: 'CSRF validation failed: Malformed request origin.' };
    }
  } else if (referer && host) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      if (refererHost !== host.toLowerCase()) {
        return { valid: false, reason: 'CSRF validation failed: Cross-site Referer rejected.' };
      }
      verifiedSameOrigin = true;
    } catch {
      return { valid: false, reason: 'CSRF validation failed: Malformed Referer header.' };
    }
  }

  // Explicit high-entropy Bearer token requests bypass cookie CSRF
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ') && authHeader.slice(7).trim().length >= 16) {
    return { valid: true };
  }

  // Strict custom anti-CSRF headers (only valid when origin did not mismatch above)
  const requestedWith = req.headers.get('x-requested-with');
  const csrfToken = req.headers.get('x-csrf-token');
  const adminHeader = req.headers.get('x-liora-admin');
  if (
    (requestedWith && requestedWith.trim().toLowerCase() === 'xmlhttprequest') ||
    (csrfToken && csrfToken.trim().length >= 8) ||
    adminHeader === '1' ||
    adminHeader === 'true'
  ) {
    return { valid: true };
  }

  if (verifiedSameOrigin) {
    return { valid: true };
  }

  // Allow in non-production local development/unit tests only when Origin & Referer are omitted
  if (process.env.NODE_ENV !== 'production' && !origin && !referer) {
    return { valid: true };
  }

  return {
    valid: false,
    reason: 'CSRF validation failed: Missing valid origin match or anti-CSRF custom header.'
  };
}

// ============================================================================
// CRYPTOGRAPHIC PASSWORD HASHING (SCRYPT + SALT) & SECURE COOKIES
// ============================================================================

export function getSessionCookieOptions(maxAgeSeconds: number) {
  const isProd = process.env.NODE_ENV === 'production' || process.env.OXENIQ_ENV === 'production';
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function hashPassword(password: string): string {
  if (!password || typeof password !== 'string') {
    throw new Error('Password is required for hashing.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derivedKey}`;
}

export function timingSafeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || typeof password !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  if (!storedHash.startsWith('scrypt:')) {
    // Plaintext password fallback is permanently disabled
    return false;
  }

  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHash] = parts;
  if (!/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(expectedHash)) {
    return false;
  }

  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return timingSafeCompare(derived, expectedHash.toLowerCase());
}

// ============================================================================
// SESSION EXTRACTION & AUTHORIZATION GATEWAY
// ============================================================================

export function getSessionTokenFromRequest(req: NextRequest): string | null {
  const primaryCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (primaryCookie && primaryCookie.trim().length > 0) {
    return primaryCookie.trim();
  }

  const legacyCookie = req.cookies.get(LEGACY_SESSION_COOKIE_NAME)?.value;
  if (legacyCookie && legacyCookie.trim().length > 0) {
    return legacyCookie.trim();
  }

  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) return bearer;
  }

  return null;
}

export async function getAuthenticatedUser(
  req: NextRequest
): Promise<{ user: UserRecord; session: TradingBotSessionRecord } | null> {
  const token = getSessionTokenFromRequest(req);
  if (!token) return null;

  const session = await serverDb.getSession(token);
  if (!session) return null;

  const user = await serverDb.findUserById(session.userId);
  if (!user || user.accountStatus !== 'ACTIVE') return null;

  // Development-only account barrier: block development accounts in production
  if (user.isDevelopmentOnly) {
    const isProdOrStaging =
      process.env.NODE_ENV === 'production' ||
      process.env.STAGING === 'true' ||
      process.env.OXENIQ_ENV === 'production' ||
      process.env.OXENIQ_ENV === 'staging';

    if (isProdOrStaging) {
      return null;
    }
  }

  return { user, session };
}

export interface RequireAdminOptions {
  allowMfaEnrollment?: boolean;
}

export async function requireAdmin(
  req: NextRequest,
  options: RequireAdminOptions = {}
): Promise<AdminAuthResult> {
  // CSRF validation for mutating requests
  const csrfCheck = validateCsrfProtection(req);
  if (!csrfCheck.valid) {
    await serverDb.createAuditLog({
      action: 'SECURITY_ALERT_CSRF_REJECTION',
      entity: 'AdminAuth',
      severity: 'WARNING',
      metadata: { reason: csrfCheck.reason, method: req.method, url: req.url }
    });

    return {
      authorized: false,
      user: null,
      session: null,
      response: NextResponse.json(
        { success: false, error: 'CSRF_REJECTED', message: csrfCheck.reason },
        { status: 403 }
      )
    };
  }

  // Reject header tampering attempts immediately
  const forgedHeader = req.headers.get('x-admin-role') || req.headers.get('x-admin-id');
  if (forgedHeader) {
    await serverDb.createAuditLog({
      action: 'SECURITY_ALERT_FORGED_HEADER_ATTEMPT',
      entity: 'AdminAuth',
      severity: 'CRITICAL',
      metadata: {
        forgedHeader,
        url: req.url,
        ip: getSafeClientIp(req)
      }
    });
    return {
      authorized: false,
      user: null,
      session: null,
      response: NextResponse.json(
        {
          success: false,
          error: 'FORBIDDEN_HEADER_TAMPERING',
          message: 'Forged administrative identity headers are strictly prohibited.'
        },
        { status: 403 }
      )
    };
  }

  const auth = await getAuthenticatedUser(req);

  if (!auth) {
    return {
      authorized: false,
      user: null,
      session: null,
      response: NextResponse.json(
        {
          success: false,
          error: 'UNAUTHORIZED',
          message: 'Authentication required. Active administrator session must be provided.'
        },
        { status: 401 }
      )
    };
  }

  if (auth.user.role !== 'ADMIN') {
    await serverDb.createAuditLog({
      actorId: auth.user.id,
      action: 'ADMIN_ACCESS_DENIED_ROLE_MISMATCH',
      entity: 'AdminAuth',
      severity: 'WARNING',
      metadata: { role: auth.user.role, url: req.url }
    });

    return {
      authorized: false,
      user: auth.user,
      session: auth.session,
      response: NextResponse.json(
        {
          success: false,
          error: 'FORBIDDEN',
          message: 'Forbidden. Administrator privileges required to access this resource.'
        },
        { status: 403 }
      )
    };
  }

  // Ensure active account status
  if (auth.user.accountStatus !== 'ACTIVE') {
    return {
      authorized: false,
      user: auth.user,
      session: auth.session,
      response: NextResponse.json(
        {
          success: false,
          error: 'ACCOUNT_INACTIVE',
          message: `Administrator account is ${auth.user.accountStatus.toLowerCase()}. Access denied.`
        },
        { status: 403 }
      )
    };
  }

  // 1. Enrollment-only endpoints (e.g. GET/POST /api/auth/mfa)
  if (options.allowMfaEnrollment) {
    if (auth.session.sessionType !== 'ADMIN_ENROLLMENT' && auth.session.sessionType !== 'ADMIN_MFA_VERIFIED') {
      return {
        authorized: false,
        user: auth.user,
        session: auth.session,
        response: NextResponse.json(
          {
            success: false,
            error: 'UNAUTHORIZED_ENROLLMENT_SESSION',
            message: 'A valid administrator enrollment authorization is required to access MFA setup.'
          },
          { status: 403 }
        )
      };
    }

    // Prevent already-enrolled administrators from accessing initial enrollment setup
    if (auth.user.isMfaEnabled && auth.session.sessionType === 'ADMIN_ENROLLMENT') {
      return {
        authorized: false,
        user: auth.user,
        session: auth.session,
        response: NextResponse.json(
          {
            success: false,
            error: 'MFA_ALREADY_CONFIGURED',
            message: 'Multi-factor authentication is already configured for this administrator account. Reconfiguration requires secure reauthentication.'
          },
          { status: 403 }
        )
      };
    }

    return {
      authorized: true,
      user: auth.user,
      session: auth.session
    };
  }

  // 2. All unrestricted administrator endpoints:
  // Strictly enforce session-level MFA assurance: session MUST be ADMIN_MFA_VERIFIED with isMfaVerified === true
  if (!auth.session.isMfaVerified || auth.session.sessionType !== 'ADMIN_MFA_VERIFIED') {
    await serverDb.createAuditLog({
      actorId: auth.user.id,
      action: 'ADMIN_ACCESS_DENIED_MFA_ASSURANCE_MISSING',
      entity: 'AdminAuth',
      severity: 'WARNING',
      metadata: {
        sessionType: auth.session.sessionType,
        isMfaVerified: auth.session.isMfaVerified,
        url: req.url
      }
    });

    return {
      authorized: false,
      user: auth.user,
      session: auth.session,
      response: NextResponse.json(
        {
          success: false,
          error: 'MFA_REQUIRED',
          message: 'Multi-factor authentication (MFA) verification is required for this session to access administrative resources.'
        },
        { status: 403 }
      )
    };
  }

  return {
    authorized: true,
    user: auth.user,
    session: auth.session
  };
}

// ============================================================================
// ADMINISTRATOR CREDENTIAL VERIFICATION
// ============================================================================

export interface VerifyAdminOptions {
  mfaToken?: string;
  recoveryCode?: string;
  clientIp?: string;
}

export interface VerifyAdminResult {
  user: UserRecord | null;
  error?: string;
  retryAfterSeconds?: number;
  mfaRequired?: boolean;
  mfaEnrollmentRequired?: boolean;
  isMfaVerified?: boolean;
  sessionType?: 'ADMIN_ENROLLMENT' | 'ADMIN_MFA_VERIFIED';
}

export async function verifyAdminCredentialsDetailed(
  username: string,
  passcodeOrSecret: string,
  options: VerifyAdminOptions = {}
): Promise<VerifyAdminResult> {
  const cleanUsername = username.trim().toLowerCase();
  const cleanSecret = passcodeOrSecret.trim();
  const clientIp = options.clientIp || '127.0.0.1';

  // Atomic admission control: consumes an attempt slot in PostgreSQL BEFORE credential verification
  // so simultaneous requests cannot bypass the 5-attempt limit via TOCTOU race conditions.
  const rateLimitStatus = await consumeAccountAndIpAttempt(clientIp, cleanUsername);

  if (!rateLimitStatus.allowed) {
    return {
      user: null,
      error: 'RATE_LIMIT_EXCEEDED',
      retryAfterSeconds: rateLimitStatus.retryAfterSeconds
    };
  }

  // Distributed Rate Limiting via PostgreSQL in postgres mode
  if (process.env.OXENIQ_PERSISTENCE_MODE === 'postgres') {
    try {
      const fifteenMinAgo = new Date(Date.now() - 15 * 60 * 1000);
      const dbFailedCount = await prisma.auditLog.count({
        where: {
          action: 'ADMIN_LOGIN_FAILED_INVALID_CREDENTIALS',
          metadata: {
            path: ['usernameAttempt'],
            equals: cleanUsername,
          },
          createdAt: { gte: fifteenMinAgo },
        },
      });
      if (dbFailedCount >= 5) {
        return {
          user: null,
          error: 'RATE_LIMIT_EXCEEDED',
          retryAfterSeconds: 900,
        };
      }
    } catch {
      // Safe fallback to in-memory check
    }
  }

  // Reject permanently banned default development passcodes
  if (cleanSecret === 'admin123' || cleanSecret.toLowerCase() === 'oxeniq' || cleanSecret.toLowerCase() === 'oxeniqdemo2026!') {
    return { user: null, error: 'INVALID_CREDENTIALS' };
  }

  if (!cleanUsername || !cleanSecret) {
    return { user: null, error: 'INVALID_CREDENTIALS' };
  }

  const user = await serverDb.findUserByUsername(cleanUsername);
  if (!user || user.role !== 'ADMIN' || user.accountStatus !== 'ACTIVE') {
    return { user: null, error: 'INVALID_CREDENTIALS' };
  }

  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    const retryAfterSeconds = Math.max(1, Math.ceil((new Date(user.lockedUntil).getTime() - Date.now()) / 1000));
    return { user: null, error: 'RATE_LIMIT_EXCEEDED', retryAfterSeconds };
  }

  // Production Gate: Development-only accounts CANNOT authenticate in production or staging
  if (user.isDevelopmentOnly) {
    const isProdOrStaging =
      process.env.NODE_ENV === 'production' ||
      process.env.STAGING === 'true' ||
      process.env.OXENIQ_ENV === 'production' ||
      process.env.OXENIQ_ENV === 'staging';

    if (isProdOrStaging) {
      await serverDb.createAuditLog({
        action: 'SECURITY_ALERT_DEVELOPMENT_ADMIN_BLOCKED_IN_PRODUCTION',
        entity: 'User',
        entityId: user.id,
        severity: 'CRITICAL',
        metadata: { usernameAttempt: cleanUsername, ip: clientIp }
      });
      return { user: null, error: 'DEVELOPMENT_ACCOUNT_PROHIBITED' };
    }
  }

  // Verify password strictly against individual stored Scrypt password hash
  // Shared password bypasses (ADMIN_SECRET, ADMIN_CONSOLE_PASSWORD) have been permanently removed
  if (!user.passwordHash || !verifyPassword(cleanSecret, user.passwordHash)) {
    return { user: null, error: 'INVALID_CREDENTIALS' };
  }

  // Check if admin has already completed MFA enrollment
  if (user.isMfaEnabled && user.mfaSecret) {
    // If neither OTP nor recovery code is supplied, password succeeded — reset password-stage counter and challenge MFA
    if (!options.mfaToken && !options.recoveryCode) {
      await resetAccountAndIpRateLimit(clientIp, cleanUsername);
      return { user, error: 'MFA_REQUIRED', mfaRequired: true };
    }

    // A. Single-use Emergency Recovery Code path
    // Recovery codes must NOT directly grant unrestricted administrator access.
    // Instead, consuming a recovery code invalidates existing MFA, resets the secret,
    // and forces immediate re-enrollment within a short-lived (10m) ADMIN_ENROLLMENT session.
    if (options.recoveryCode) {
      const recResult = await verifyAndConsumeRecoveryCode(user.id, options.recoveryCode);
      if (!recResult.valid) {
        return { user: null, error: 'INVALID_RECOVERY_CODE' };
      }

      await serverDb.createAuditLog({
        actorId: user.id,
        action: 'ADMIN_MFA_RECOVERY_CODE_CONSUMED',
        entity: 'User',
        entityId: user.id,
        severity: 'WARNING',
        metadata: { username: cleanUsername, ip: clientIp }
      });

      // Clear existing MFA configuration so administrator must re-enroll their new authenticator device
      await prisma.user.update({
        where: { id: user.id },
        data: {
          isMfaEnabled: false,
          mfaSecret: null,
          pendingMfaSecret: null,
          pendingMfaExpiresAt: null,
          pendingMfaSessionId: null,
        },
      });

      await resetAccountAndIpRateLimit(clientIp, cleanUsername);
      return {
        user,
        mfaEnrollmentRequired: true,
        isMfaVerified: false,
        sessionType: 'ADMIN_ENROLLMENT'
      };
    }

    // B. Standard RFC 6238 TOTP with persistent single-use replay protection
    if (options.mfaToken) {
      const totpResult = await verifyAndConsumeTotpTokenPersistent(user.mfaSecret, options.mfaToken, {
        userId: user.id
      });

      if (!totpResult.valid) {
        return { user: null, error: totpResult.error || 'INVALID_MFA_TOKEN' };
      }

      await resetAccountAndIpRateLimit(clientIp, cleanUsername);
      return {
        user,
        isMfaVerified: true,
        sessionType: 'ADMIN_MFA_VERIFIED'
      };
    }
  }

  // If administrator has NOT completed MFA setup yet, issue short-lived enrollment authorization
  await resetAccountAndIpRateLimit(clientIp, cleanUsername);
  return {
    user,
    mfaEnrollmentRequired: true,
    isMfaVerified: false,
    sessionType: 'ADMIN_ENROLLMENT'
  };
}

export async function verifyAdminCredentials(
  username: string,
  passcodeOrSecret: string,
  options: VerifyAdminOptions = {}
): Promise<UserRecord | null> {
  const result = await verifyAdminCredentialsDetailed(username, passcodeOrSecret, options);
  return result.user;
}
