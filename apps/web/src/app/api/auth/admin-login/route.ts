import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import QRCode from 'qrcode';
import { serverDb } from '@/lib/server/db';
import { prisma } from '@/lib/server/prisma';
import {
  verifyAdminCredentialsDetailed,
  validateCsrfProtection,
  getSessionCookieOptions,
  getSafeClientIp,
  SESSION_COOKIE_NAME,
  LEGACY_SESSION_COOKIE_NAME
} from '@/lib/server/adminAuth';
import { generateTotpSecret } from '@/lib/server/totp';
import { encryptMfaSecret } from '@/lib/server/mfaEncryption';

const adminLoginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
  mfaToken: z.string().optional(),
  recoveryCode: z.string().optional()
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
    const parsed = adminLoginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { username, password, mfaToken, recoveryCode } = parsed.data;
    const clientIp = getSafeClientIp(req);

    // Verify credentials against server-authoritative store
    const authResult = await verifyAdminCredentialsDetailed(username, password, {
      clientIp,
      mfaToken,
      recoveryCode
    });

    if (authResult.error === 'RATE_LIMIT_EXCEEDED') {
      return NextResponse.json(
        {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: `Too many failed login attempts. Account temporarily locked. Please retry in ${authResult.retryAfterSeconds} seconds.`
        },
        { status: 429 }
      );
    }

    if (authResult.error === 'DEVELOPMENT_ACCOUNT_PROHIBITED') {
      return NextResponse.json(
        {
          success: false,
          error: 'DEVELOPMENT_ACCOUNT_PROHIBITED',
          message: 'Development-only administrator accounts are disabled in production and staging.'
        },
        { status: 403 }
      );
    }

    if (authResult.error === 'MFA_REQUIRED') {
      return NextResponse.json(
        {
          success: false,
          error: 'MFA_REQUIRED',
          mfaRequired: true,
          message: 'Multi-factor authentication (MFA) token required for this administrator account.'
        },
        { status: 403 }
      );
    }

    if (authResult.error === 'MFA_TOKEN_REPLAYED') {
      return NextResponse.json(
        {
          success: false,
          error: 'MFA_TOKEN_REPLAYED',
          message: 'This authenticator code has already been used. Please wait for the next 30-second token.'
        },
        { status: 401 }
      );
    }

    if (authResult.error === 'INVALID_RECOVERY_CODE') {
      return NextResponse.json(
        {
          success: false,
          error: 'INVALID_RECOVERY_CODE',
          message: 'Invalid or already consumed emergency recovery code.'
        },
        { status: 401 }
      );
    }

    if (authResult.error === 'INVALID_MFA_TOKEN') {
      return NextResponse.json(
        {
          success: false,
          error: 'INVALID_MFA_TOKEN',
          message: 'Invalid multi-factor authentication token. Single-use replay protection is active.'
        },
        { status: 401 }
      );
    }

    const adminUser = authResult.user;

    if (!adminUser) {
      await serverDb.createAuditLog({
        action: 'ADMIN_LOGIN_FAILED_INVALID_CREDENTIALS',
        entity: 'User',
        severity: 'WARNING',
        metadata: {
          usernameAttempt: username,
          ip: clientIp,
          rateLimitKey: `${clientIp}:${username.trim().toLowerCase()}`,
        }
      });

      return NextResponse.json(
        {
          success: false,
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid administrator credentials. Access denied.'
        },
        { status: 401 }
      );
    }

    // CASE 1: First-time Administrator Login — Issues short-lived enrollment session (10m max)
    if (authResult.mfaEnrollmentRequired) {
      const enrollmentDurationSeconds = 600; // 10 minutes max
      const enrollmentSession = await serverDb.createSession(
        adminUser.id,
        enrollmentDurationSeconds / 3600,
        clientIp,
        {
          sessionType: 'ADMIN_ENROLLMENT',
          isMfaVerified: false
        }
      );

      // Generate cryptographically secure random TOTP secret on server
      const { secret: rawSecret, uri } = generateTotpSecret(adminUser.username);
      const encryptedSecret = encryptMfaSecret(rawSecret);
      const expiresAt = new Date(Date.now() + enrollmentDurationSeconds * 1000);

      // Generate offline local QR code Data URL (zero external service calls)
      const qrDataUrl = await QRCode.toDataURL(uri, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 240,
        color: { dark: '#000000', light: '#ffffff' }
      });

      // Securely store pending enrollment state bound to administrator and session
      await prisma.user.update({
        where: { id: adminUser.id },
        data: {
          pendingMfaSecret: encryptedSecret,
          pendingMfaExpiresAt: expiresAt,
          pendingMfaSessionId: enrollmentSession.id,
        }
      });

      await serverDb.createAuditLog({
        actorId: adminUser.id,
        action: 'ADMIN_MFA_ENROLLMENT_INITIATED',
        entity: 'User',
        entityId: adminUser.id,
        severity: 'INFO',
        metadata: {
          username: adminUser.username,
          enrollmentSessionId: enrollmentSession.id,
          expiresAt: expiresAt.toISOString()
        }
      });

      const response = NextResponse.json({
        success: true,
        mfaEnrollmentRequired: true,
        message: 'MFA setup required. Scan QR code or enter manual key into your authenticator app.',
        user: {
          id: adminUser.id,
          username: adminUser.username,
          role: adminUser.role,
        },
        secret: rawSecret,
        uri,
        qrDataUrl,
        expiresAt: expiresAt.toISOString(),
        session: {
          expiresAt: enrollmentSession.expiresAt
        }
      });

      const cookieOptions = getSessionCookieOptions(enrollmentDurationSeconds);
      response.cookies.set(SESSION_COOKIE_NAME, enrollmentSession.sessionIdentifier, cookieOptions);
      response.cookies.set(LEGACY_SESSION_COOKIE_NAME, enrollmentSession.sessionIdentifier, cookieOptions);

      return response;
    }

    // CASE 2: Fully MFA-Authenticated Session (12 hours TTL)
    const session = await serverDb.createSession(
      adminUser.id,
      12,
      clientIp,
      {
        sessionType: 'ADMIN_MFA_VERIFIED',
        isMfaVerified: true
      }
    );

    await serverDb.createAuditLog({
      actorId: adminUser.id,
      action: 'ADMIN_LOGIN_SUCCESS',
      entity: 'TradingBotSession',
      entityId: session.id,
      severity: 'INFO',
      metadata: {
        username: adminUser.username,
        role: adminUser.role,
        isMfaVerified: true,
        method: recoveryCode ? 'RECOVERY_CODE' : 'TOTP'
      }
    });

    // Session identifier is intentionally omitted from JSON response body
    // Authentication state is preserved strictly via secure HttpOnly cookie
    const response = NextResponse.json({
      success: true,
      message: 'Administrator authentication successful.',
      user: {
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role
      },
      session: {
        expiresAt: session.expiresAt
      }
    });

    // Set secure HttpOnly cookies
    const cookieOptions = getSessionCookieOptions(12 * 3600);

    response.cookies.set(SESSION_COOKIE_NAME, session.sessionIdentifier, cookieOptions);
    response.cookies.set(LEGACY_SESSION_COOKIE_NAME, session.sessionIdentifier, cookieOptions);

    return response;
  } catch (err: any) {
    console.error('[Admin Login Service Error]', err);
    return NextResponse.json(
      { success: false, error: 'Administrator authentication service temporarily unavailable. Please try again shortly.' },
      { status: 500 }
    );
  }
}
