import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { serverDb } from '@/lib/server/db';
import {
  verifyPassword,
  validateCsrfProtection,
  getSessionCookieOptions,
  getSafeClientIp,
  checkAccountAndIpRateLimit,
  recordFailedAccountAndIpAttempt,
  resetAccountAndIpRateLimit,
  SESSION_COOKIE_NAME,
  LEGACY_SESSION_COOKIE_NAME,
} from '@/lib/server/adminAuth';

export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  username: z.string().min(1, 'Username or email is required'),
  password: z.string().min(1, 'Password is required'),
});

export async function POST(req: NextRequest) {
  try {
    const csrfCheck = validateCsrfProtection(req);
    if (!csrfCheck.valid) {
      return NextResponse.json(
        { success: false, error: 'CSRF_REJECTED', message: csrfCheck.reason },
        { status: 403 }
      );
    }

    const body = await req.json();
    const parsed = loginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { username, password } = parsed.data;
    const cleanInput = username.trim();
    const clientIp = getSafeClientIp(req);

    const rateCheck = await checkAccountAndIpRateLimit(clientIp, cleanInput);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Too many failed login attempts. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    // Look up user by username or email in PostgreSQL
    let user = await serverDb.findUserByUsername(cleanInput);
    if (!user && cleanInput.includes('@')) {
      user = await serverDb.findUserByEmail(cleanInput.toLowerCase());
    }

    if (!user || !user.passwordHash) {
      await recordFailedAccountAndIpAttempt(clientIp, cleanInput);
      return NextResponse.json(
        { success: false, error: 'Invalid username or password.' },
        { status: 401 }
      );
    }

    // Ordinary investor login MUST reject ADMIN accounts.
    // Administrator authentication must occur exclusively through /api/auth/admin-login
    if (user.role === 'ADMIN') {
      await serverDb.createAuditLog({
        actorId: user.id,
        action: 'ADMIN_LOGIN_REJECTED_ON_INVESTOR_ENDPOINT',
        entity: 'User',
        entityId: user.id,
        severity: 'WARNING',
        metadata: { username: user.username, ip: clientIp },
      });
      return NextResponse.json(
        {
          success: false,
          error: 'ADMIN_LOGIN_REQUIRED',
          message: 'Administrator accounts must sign in exclusively through the dedicated administrator portal.',
        },
        { status: 403 }
      );
    }

    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((new Date(user.lockedUntil).getTime() - Date.now()) / 1000)
      );
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Account temporarily locked. Please retry in ${retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    // Verify password against stored scrypt hash
    const isValid = verifyPassword(password, user.passwordHash);
    if (!isValid) {
      await recordFailedAccountAndIpAttempt(clientIp, cleanInput);
      await serverDb.createAuditLog({
        action: 'LOGIN_FAILED_INVALID_PASSWORD',
        entity: 'User',
        metadata: { usernameAttempt: cleanInput, ip: clientIp },
      });
      return NextResponse.json(
        { success: false, error: 'Invalid username or password.' },
        { status: 401 }
      );
    }

    // Reject inactive, suspended, or banned accounts
    if (user.accountStatus !== 'ACTIVE') {
      await serverDb.createAuditLog({
        actorId: user.id,
        action: 'LOGIN_FAILED_ACCOUNT_INACTIVE',
        entity: 'User',
        entityId: user.id,
        severity: 'WARNING',
        metadata: { username: user.username, accountStatus: user.accountStatus, ip: clientIp },
      });
      return NextResponse.json(
        {
          success: false,
          error: 'ACCOUNT_INACTIVE',
          message: `Account is ${user.accountStatus.toLowerCase()} and cannot sign in.`,
        },
        { status: 403 }
      );
    }

    // Reject development-only accounts in production or staging
    const isProdOrStaging =
      process.env.NODE_ENV === 'production' ||
      process.env.STAGING === 'true' ||
      process.env.OXENIQ_ENV === 'production' ||
      process.env.OXENIQ_ENV === 'staging';

    if (user.isDevelopmentOnly && isProdOrStaging) {
      await serverDb.createAuditLog({
        actorId: user.id,
        action: 'SECURITY_ALERT_DEVELOPMENT_ACCOUNT_BLOCKED_IN_PRODUCTION',
        entity: 'User',
        entityId: user.id,
        severity: 'CRITICAL',
        metadata: { username: user.username, ip: clientIp },
      });
      return NextResponse.json(
        {
          success: false,
          error: 'DEVELOPMENT_ACCOUNT_PROHIBITED',
          message: 'Development-only accounts are disabled in production.',
        },
        { status: 403 }
      );
    }

    await resetAccountAndIpRateLimit(clientIp, cleanInput);

    // Retrieve verified linked wallets for user without generating deterministic fake addresses
    const wallets = await serverDb.getWalletsByUserId(user.id);
    const primaryWallet = wallets[0]?.walletAddress || null;

    // Create session in PostgreSQL
    const session = await serverDb.createSession(user.id, 24, clientIp);

    await serverDb.createAuditLog({
      actorId: user.id,
      action: 'INVESTOR_LOGIN_SUCCESS',
      entity: 'User',
      entityId: user.id,
      metadata: { username: user.username, ip: clientIp, primaryWallet },
    });

    // Session identifier is intentionally omitted from JSON response body
    // Authentication state is preserved strictly via secure HttpOnly cookie
    const response = NextResponse.json({
      success: true,
      message: 'Login successful.',
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
      },
      walletAddress: primaryWallet,
      session: {
        expiresAt: session.expiresAt,
      },
    });

    const cookieOptions = getSessionCookieOptions(24 * 3600);

    response.cookies.set(SESSION_COOKIE_NAME, session.sessionIdentifier, cookieOptions);
    response.cookies.set(LEGACY_SESSION_COOKIE_NAME, session.sessionIdentifier, cookieOptions);

    return response;
  } catch (err: any) {
    console.error('[Login Service Error]', err);
    return NextResponse.json(
      { success: false, error: 'Authentication service temporarily unavailable. Please try again shortly.' },
      { status: 500 }
    );
  }
}
