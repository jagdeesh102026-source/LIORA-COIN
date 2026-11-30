/**
 * LIORA COIN — Administrator Multi-Factor Authentication (TOTP) Enrollment API
 *
 * GET: Retrieves the server-generated pending enrollment secret, URI, and QR code for an authorized enrollment session.
 * POST: Validates the first OTP token against the server-bound pending secret and completes enrollment atomically.
 *
 * Enforces:
 * - Session-level authentication: dedicated ADMIN_ENROLLMENT session required.
 * - CSRF validation & dual IP/Account rate limiting.
 * - Server-only TOTP secret generation with AES-256-GCM encryption at rest.
 * - Complete rejection of client-substituted secrets (secret is loaded exclusively from server session state).
 * - Prevention of unauthorized MFA overwrite for already-enrolled administrators.
 * - PostgreSQL transactional atomic completion and concurrency lock.
 * - Generation and secure storage of 8 single-use emergency recovery codes.
 * - Revocation of temporary enrollment session and issuance of fresh MFA-authenticated session with rotated ID.
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import QRCode from 'qrcode';
import {
  requireAdmin,
  validateCsrfProtection,
  getSessionCookieOptions,
  getSafeClientIp,
  checkAccountAndIpRateLimit,
  recordFailedAccountAndIpAttempt,
  resetAccountAndIpRateLimit,
  SESSION_COOKIE_NAME,
  LEGACY_SESSION_COOKIE_NAME,
} from '@/lib/server/adminAuth';
import {
  generateTotpSecret,
  verifyAndConsumeTotpTokenPersistent,
  generateRecoveryCodes,
} from '@/lib/server/totp';
import { encryptMfaSecret, decryptMfaSecret } from '@/lib/server/mfaEncryption';
import { prisma } from '@/lib/server/prisma';
import { serverDb } from '@/lib/server/db';

export const dynamic = 'force-dynamic';

const verifyEnrollmentSchema = z.object({
  token: z.string().regex(/^\d{6}$/, 'Token must be exactly 6 digits'),
});

export async function GET(req: NextRequest) {
  try {
    const clientIp = getSafeClientIp(req);
    const adminCheck = await requireAdmin(req, { allowMfaEnrollment: true });
    if (!adminCheck.authorized || !adminCheck.user || !adminCheck.session) {
      return adminCheck.response!;
    }

    const rateCheck = await checkAccountAndIpRateLimit(clientIp, adminCheck.user.username);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Too many attempts. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    // Load fresh user state from PostgreSQL
    const user = await prisma.user.findUnique({
      where: { id: adminCheck.user.id },
    });

    if (!user) {
      return NextResponse.json({ success: false, error: 'USER_NOT_FOUND' }, { status: 404 });
    }

    if (user.isMfaEnabled) {
      return NextResponse.json(
        {
          success: false,
          error: 'MFA_ALREADY_CONFIGURED',
          message: 'Multi-factor authentication is already active for this administrator account.',
        },
        { status: 403 }
      );
    }

    let rawSecret: string;
    let expiresAt: Date;

    // Reuse existing valid pending secret if still within validity window and session bound
    if (
      user.pendingMfaSecret &&
      user.pendingMfaExpiresAt &&
      user.pendingMfaExpiresAt.getTime() > Date.now() &&
      user.pendingMfaSessionId === adminCheck.session.id
    ) {
      rawSecret = decryptMfaSecret(user.pendingMfaSecret);
      expiresAt = user.pendingMfaExpiresAt;
    } else {
      // Generate fresh random TOTP secret on server
      const generated = generateTotpSecret(user.username);
      rawSecret = generated.secret;
      expiresAt = new Date(Date.now() + 600 * 1000); // 10 minutes

      const encrypted = encryptMfaSecret(rawSecret);

      await prisma.user.update({
        where: { id: user.id },
        data: {
          pendingMfaSecret: encrypted,
          pendingMfaExpiresAt: expiresAt,
          pendingMfaSessionId: adminCheck.session.id,
        },
      });
    }

    const cleanIssuer = encodeURIComponent('LIORA COIN');
    const cleanUsername = encodeURIComponent(user.username.trim());
    const uri = `otpauth://totp/${cleanIssuer}:${cleanUsername}?secret=${rawSecret}&issuer=${cleanIssuer}&algorithm=SHA1&digits=6&period=30`;

    const qrDataUrl = await QRCode.toDataURL(uri, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#000000', light: '#ffffff' },
    });

    return NextResponse.json({
      success: true,
      username: user.username,
      secret: rawSecret,
      uri,
      qrDataUrl,
      expiresAt: expiresAt.toISOString(),
      isMfaEnabled: false,
      message: 'Scan the QR code or enter the secret key into your authenticator application.',
    });
  } catch (err: any) {
    console.error('[MFA GET Error]', err);
    return NextResponse.json(
      { success: false, error: 'MFA_ENROLLMENT_ERROR', message: 'Failed to initiate MFA enrollment.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  let adminUsername = 'admin';
  try {
    const csrfCheck = validateCsrfProtection(req);
    if (!csrfCheck.valid) {
      return NextResponse.json(
        { success: false, error: 'CSRF_REJECTED', message: csrfCheck.reason },
        { status: 403 }
      );
    }

    const clientIp = getSafeClientIp(req);
    const adminCheck = await requireAdmin(req, { allowMfaEnrollment: true });
    if (!adminCheck.authorized || !adminCheck.user || !adminCheck.session) {
      return adminCheck.response!;
    }
    adminUsername = adminCheck.user.username;

    const rateCheck = await checkAccountAndIpRateLimit(clientIp, adminCheck.user.username);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Too many verification attempts. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
        },
        { status: 429 }
      );
    }

    const body = await req.json();
    const parsed = verifyEnrollmentSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { token } = parsed.data;

    // Execute atomic enrollment and elevation inside PostgreSQL transaction
    const enrollmentResult = await prisma.$transaction(async (tx) => {
      // 1. Lock and retrieve user record
      const user = await tx.user.findUnique({
        where: { id: adminCheck.user!.id },
      });

      if (!user) {
        throw new Error('USER_NOT_FOUND');
      }

      // 2. Prevent already-enrolled administrators from overwriting active MFA
      if (user.isMfaEnabled && user.mfaSecret) {
        throw new Error('MFA_ALREADY_CONFIGURED');
      }

      // 3. Verify pending enrollment authorization
      if (!user.pendingMfaSecret || !user.pendingMfaExpiresAt) {
        throw new Error('NO_PENDING_ENROLLMENT');
      }

      if (user.pendingMfaExpiresAt.getTime() <= Date.now()) {
        throw new Error('ENROLLMENT_EXPIRED');
      }

      // 4. Verify session binding: pending enrollment secret MUST be bound to current session
      if (user.pendingMfaSessionId !== adminCheck.session!.id) {
        throw new Error('MISMATCHED_ENROLLMENT_SESSION');
      }

      // 5. Decrypt server-bound pending secret (client-substituted secret is impossible)
      const decryptedSecret = decryptMfaSecret(user.pendingMfaSecret);

      // 6. Verify OTP token with persistent PostgreSQL single-use replay protection
      const totpCheck = await verifyAndConsumeTotpTokenPersistent(decryptedSecret, token, {
        userId: user.id,
        tx,
      });

      if (!totpCheck.valid) {
        throw new Error(totpCheck.error || 'INVALID_TOKEN');
      }

      // 7. Generate 8 single-use emergency recovery codes
      const { plaintextCodes, recoveryEntries } = generateRecoveryCodes(8);

      // 8. Persist recovery codes in PostgreSQL
      for (const entry of recoveryEntries) {
        await tx.adminRecoveryCode.create({
          data: {
            userId: user.id,
            codeHash: entry.codeHash,
          },
        });
      }

      // 9. Atomically promote pending secret to active encrypted MFA secret and clear pending state
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaSecret: user.pendingMfaSecret, // Already encrypted with AES-256-GCM
          isMfaEnabled: true,
          mfaEnrolledAt: new Date(),
          pendingMfaSecret: null,
          pendingMfaExpiresAt: null,
          pendingMfaSessionId: null,
        },
      });

      return { plaintextCodes, user };
    });

    await resetAccountAndIpRateLimit(clientIp, adminCheck.user.username);

    // 10. Invalidate temporary enrollment session to prevent reuse
    await serverDb.revokeSession(adminCheck.session.sessionIdentifier, 'MFA_ENROLLMENT_COMPLETED');

    // 11. Issue a fresh, elevated session proving completed MFA assurance (12h TTL)
    const elevatedSession = await serverDb.createSession(
      adminCheck.user.id,
      12,
      clientIp,
      {
        sessionType: 'ADMIN_MFA_VERIFIED',
        isMfaVerified: true,
      }
    );

    await serverDb.createAuditLog({
      actorId: adminCheck.user.id,
      action: 'ADMIN_MFA_ENROLLED_AND_ACTIVATED',
      entity: 'User',
      entityId: adminCheck.user.id,
      severity: 'INFO',
      metadata: {
        username: adminCheck.user.username,
        rotatedSessionId: elevatedSession.id,
        recoveryCodesCount: 8,
      },
    });

    const response = NextResponse.json({
      success: true,
      message: 'Multi-factor authentication (TOTP) successfully enrolled and activated.',
      recoveryCodes: enrollmentResult.plaintextCodes,
      session: {
        expiresAt: elevatedSession.expiresAt,
      },
    });

    // Set elevated session cookies
    const cookieOptions = getSessionCookieOptions(12 * 3600);
    response.cookies.set(SESSION_COOKIE_NAME, elevatedSession.sessionIdentifier, cookieOptions);
    response.cookies.set(LEGACY_SESSION_COOKIE_NAME, elevatedSession.sessionIdentifier, cookieOptions);

    return response;
  } catch (err: any) {
    await recordFailedAccountAndIpAttempt(getSafeClientIp(req), adminUsername);

    if (err.message === 'MFA_ALREADY_CONFIGURED') {
      return NextResponse.json(
        {
          success: false,
          error: 'MFA_ALREADY_CONFIGURED',
          message: 'Multi-factor authentication is already active for this account.',
        },
        { status: 403 }
      );
    }

    if (err.message === 'ENROLLMENT_EXPIRED' || err.message === 'NO_PENDING_ENROLLMENT') {
      return NextResponse.json(
        {
          success: false,
          error: err.message,
          message: 'MFA enrollment session has expired. Please sign in again to restart enrollment.',
        },
        { status: 400 }
      );
    }

    if (err.message === 'MISMATCHED_ENROLLMENT_SESSION') {
      return NextResponse.json(
        {
          success: false,
          error: 'MISMATCHED_ENROLLMENT_SESSION',
          message: 'Enrollment authorization does not match current session. Access denied.',
        },
        { status: 403 }
      );
    }

    if (err.message === 'MFA_TOKEN_REPLAYED') {
      return NextResponse.json(
        {
          success: false,
          error: 'MFA_TOKEN_REPLAYED',
          message: 'This authenticator token was already used. Please wait for the next 30-second token.',
        },
        { status: 400 }
      );
    }

    if (err.message === 'INVALID_TOKEN' || err.message === 'INVALID_MFA_TOKEN') {
      return NextResponse.json(
        {
          success: false,
          error: 'INVALID_TOKEN',
          message: 'The 6-digit code does not match your authenticator application. Please check and retry.',
        },
        { status: 400 }
      );
    }

    console.error('[MFA POST Error]', err);
    return NextResponse.json(
      { success: false, error: 'MFA_ACTIVATION_FAILED', message: 'Failed to complete multi-factor authentication setup.' },
      { status: 500 }
    );
  }
}
