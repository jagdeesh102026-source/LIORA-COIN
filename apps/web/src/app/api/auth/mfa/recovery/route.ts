/**
 * LIORA COIN — Administrator MFA Emergency Recovery API
 *
 * Allows an administrator to authenticate using an emergency single-use recovery code
 * in the event their primary authenticator device is lost, replaced, or damaged.
 *
 * Security Requirements:
 * - Requires valid username and password (Scrypt verification).
 * - Single-use consumption of recovery code atomically via PostgreSQL.
 * - Dual IP and Account rate limiting.
 * - Invalidation of all prior active administrative sessions upon recovery.
 * - Issuance of fresh elevated MFA-authenticated session with rotated ID.
 * - Complete audit logging.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  validateCsrfProtection,
  verifyPassword,
  getSessionCookieOptions,
  getSafeClientIp,
  checkAccountAndIpRateLimit,
  recordFailedAccountAndIpAttempt,
  resetAccountAndIpRateLimit,
  SESSION_COOKIE_NAME,
  LEGACY_SESSION_COOKIE_NAME,
} from '@/lib/server/adminAuth';
import { verifyAndConsumeRecoveryCode } from '@/lib/server/totp';
import { serverDb } from '@/lib/server/db';
import { prisma } from '@/lib/server/prisma';

export const dynamic = 'force-dynamic';

const recoverySchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
  recoveryCode: z.string().min(8, 'Recovery code is required'),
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
    const parsed = recoverySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { username, password, recoveryCode } = parsed.data;
    const cleanUsername = username.trim().toLowerCase();
    const clientIp = getSafeClientIp(req);

    const rateCheck = await checkAccountAndIpRateLimit(clientIp, cleanUsername);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Too many attempts. Account temporarily locked. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    const user = await serverDb.findUserByUsername(cleanUsername);
    if (!user || user.role !== 'ADMIN' || user.accountStatus !== 'ACTIVE') {
      await recordFailedAccountAndIpAttempt(clientIp, cleanUsername);
      return NextResponse.json(
        { success: false, error: 'INVALID_CREDENTIALS', message: 'Invalid credentials or access denied.' },
        { status: 401 }
      );
    }

    // Verify password against individual stored Scrypt password hash
    if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      await recordFailedAccountAndIpAttempt(clientIp, cleanUsername);
      return NextResponse.json(
        { success: false, error: 'INVALID_CREDENTIALS', message: 'Invalid credentials or access denied.' },
        { status: 401 }
      );
    }

    // Execute atomic recovery code verification and session invalidation inside transaction
    const recoveryResult = await prisma.$transaction(async (tx) => {
      // Validate and consume recovery code
      const recCheck = await verifyAndConsumeRecoveryCode(user.id, recoveryCode, tx);
      if (!recCheck.valid) {
        throw new Error('INVALID_RECOVERY_CODE');
      }

      // Invalidate all existing sessions for this administrator to prevent session hijacking
      await tx.tradingBotSession.updateMany({
        where: {
          userId: user.id,
          isRevoked: false,
        },
        data: {
          isRevoked: true,
          revokedAt: new Date(),
          revocationReason: 'MFA_RECOVERY_TRIGGERED',
        },
      });

      return { valid: true };
    });

    await resetAccountAndIpRateLimit(clientIp, cleanUsername);

    // Issue a fresh elevated MFA-verified session (12h TTL)
    const freshSession = await serverDb.createSession(
      user.id,
      12,
      clientIp,
      {
        sessionType: 'ADMIN_MFA_VERIFIED',
        isMfaVerified: true,
      }
    );

    await serverDb.createAuditLog({
      actorId: user.id,
      action: 'ADMIN_MFA_RECOVERY_SUCCESSFUL',
      entity: 'User',
      entityId: user.id,
      severity: 'WARNING',
      metadata: {
        username: user.username,
        ip: clientIp,
        rotatedSessionId: freshSession.id,
      },
    });

    const response = NextResponse.json({
      success: true,
      message: 'Emergency recovery code accepted. Multi-factor session established.',
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
      },
      session: {
        expiresAt: freshSession.expiresAt,
      },
    });

    const cookieOptions = getSessionCookieOptions(12 * 3600);
    response.cookies.set(SESSION_COOKIE_NAME, freshSession.sessionIdentifier, cookieOptions);
    response.cookies.set(LEGACY_SESSION_COOKIE_NAME, freshSession.sessionIdentifier, cookieOptions);

    return response;
  } catch (err: any) {
    if (err.message === 'INVALID_RECOVERY_CODE') {
      try {
        const body = await req.clone().json().catch(() => null);
        if (body?.username) {
          await recordFailedAccountAndIpAttempt(getSafeClientIp(req), body.username.trim().toLowerCase());
        }
      } catch { }
      return NextResponse.json(
        {
          success: false,
          error: 'INVALID_RECOVERY_CODE',
          message: 'Invalid or already consumed emergency recovery code. Each code can only be used once.',
        },
        { status: 401 }
      );
    }

    console.error('[MFA Recovery Error]', err);
    return NextResponse.json(
      { success: false, error: 'RECOVERY_ERROR', message: 'Recovery service temporarily unavailable.' },
      { status: 500 }
    );
  }
}
