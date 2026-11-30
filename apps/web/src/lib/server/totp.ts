/**
 * LIORA COIN — RFC 6238 TOTP Verification, Replay Protection & Enrollment
 *
 * Implements:
 * - RFC 6238 Time-Based One-Time Password Algorithm (HMAC-SHA1, 30s window, 6 digits).
 * - RFC 4648 Base32 encoding and decoding with padding support.
 * - Single-use token enforcement & replay protection across the validity window.
 * - Secure enrollment and verification hooks for administrator MFA.
 * - Constant-time comparison preventing timing attacks.
 */

import crypto from 'crypto';
import { prisma } from './prisma';
import { decryptMfaSecret, isEncryptedMfaSecret } from './mfaEncryption';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TIME_STEP_SECONDS = 30;
const DIGITS = 6;
const REPLAY_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes retention (exceeds ±30s validity window)

// In-memory replay cache: Map<`${userId}:${counterStep}`, expiryTimestamp>
const usedTotpReplayCache = new Map<string, number>();

/**
 * Prunes expired entries from the TOTP replay cache to prevent memory leaks.
 */
function pruneReplayCache() {
  const now = Date.now();
  for (const [key, expiresAt] of usedTotpReplayCache.entries()) {
    if (expiresAt <= now) {
      usedTotpReplayCache.delete(key);
    }
  }
}

/**
 * Encodes a buffer into an RFC 4648 Base32 string.
 */
export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;

    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

/**
 * Decodes an RFC 4648 Base32 string into a Buffer.
 * Tolerates lowercase, whitespace, and padding.
 */
export function base32Decode(input: string): Buffer {
  const clean = input
    .toUpperCase()
    .replace(/=+$/, '')
    .replace(/[\s-]/g, '');

  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error(`INVALID_BASE32_CHARACTER: Character '${clean[i]}' is not valid Base32.`);
    }

    value = (value << 5) | idx;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates an RFC 4226 HOTP code for a given secret and counter step.
 */
export function generateHotp(secretBuffer: Buffer, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = crypto.createHmac('sha1', secretBuffer).update(counterBuffer).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 10 ** DIGITS;
  return otp.toString().padStart(DIGITS, '0');
}

/**
 * Generates a high-entropy 20-byte random Base32 secret for TOTP enrollment.
 */
export function generateTotpSecret(username: string, issuer = 'LIORA COIN'): {
  secret: string;
  uri: string;
} {
  const randomBytes = crypto.randomBytes(20);
  const secret = base32Encode(randomBytes);
  const cleanIssuer = encodeURIComponent(issuer.trim());
  const cleanUsername = encodeURIComponent(username.trim());
  const uri = `otpauth://totp/${cleanIssuer}:${cleanUsername}?secret=${secret}&issuer=${cleanIssuer}&algorithm=SHA1&digits=${DIGITS}&period=${TIME_STEP_SECONDS}`;

  return { secret, uri };
}

/**
 * Computes the current TOTP token for a given Base32 secret and timestamp.
 */
export function computeTotp(secretBase32: string, timestampMs = Date.now()): string {
  const secretBuffer = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / TIME_STEP_SECONDS);
  return generateHotp(secretBuffer, counter);
}

/**
 * Verifies a 6-digit TOTP token against a Base32 secret.
 * Features:
 * - Constant-time comparison.
 * - Configurable time-step window (default ±1 step / 30 seconds drift).
 * - Enforces single-use replay protection per user ID.
 */
export function verifyTotpToken(
  secretBase32: string,
  token: string,
  options: {
    userId?: string;
    window?: number;
    timestampMs?: number;
  } = {}
): { valid: boolean; error?: string; matchedCounter?: number } {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'INVALID_TOKEN_FORMAT' };
  }

  const cleanToken = token.trim();
  if (!/^\d{6}$/.test(cleanToken)) {
    return { valid: false, error: 'INVALID_TOKEN_FORMAT' };
  }

  let secretBuffer: Buffer;
  try {
    secretBuffer = base32Decode(secretBase32);
  } catch {
    return { valid: false, error: 'INVALID_MFA_SECRET' };
  }

  const window = options.window ?? 1;
  const timestampMs = options.timestampMs ?? Date.now();
  const currentCounter = Math.floor(timestampMs / 1000 / TIME_STEP_SECONDS);

  pruneReplayCache();

  for (let offset = -window; offset <= window; offset++) {
    const counter = currentCounter + offset;
    const expectedToken = generateHotp(secretBuffer, counter);

    // Constant-time comparison
    const bufA = Buffer.from(cleanToken);
    const bufB = Buffer.from(expectedToken);
    if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
      // Replay check
      if (options.userId) {
        const replayKey = `${options.userId.toLowerCase()}:${counter}`;
        if (usedTotpReplayCache.has(replayKey)) {
          return {
            valid: false,
            error: 'MFA_TOKEN_REPLAYED',
          };
        }

        // Mark counter as consumed
        usedTotpReplayCache.set(replayKey, Date.now() + REPLAY_CACHE_TTL_MS);
      }

      return { valid: true, matchedCounter: counter };
    }
  }

  return { valid: false, error: 'INVALID_MFA_TOKEN' };
}

/**
 * Validates a TOTP token and enforces atomic persistent single-use replay protection
 * using PostgreSQL's unique constraint on `totp_replay_logs(userId, counter)`.
 * Works across multiple Passenger workers and survives server restarts.
 */
export async function verifyAndConsumeTotpTokenPersistent(
  secretBase32OrEncrypted: string,
  token: string,
  options: {
    userId: string;
    window?: number;
    timestampMs?: number;
    tx?: any;
  }
): Promise<{ valid: boolean; error?: string; matchedCounter?: number }> {
  // 1. Decrypt if secret is stored in authenticated AES-256-GCM format
  let cleanSecret = secretBase32OrEncrypted;
  if (isEncryptedMfaSecret(secretBase32OrEncrypted)) {
    try {
      cleanSecret = decryptMfaSecret(secretBase32OrEncrypted);
    } catch {
      return { valid: false, error: 'INVALID_MFA_SECRET' };
    }
  }

  // 2. Perform RFC 6238 mathematical HOTP and constant-time comparison
  const basicResult = verifyTotpToken(cleanSecret, token, {
    window: options.window,
    timestampMs: options.timestampMs,
  });

  if (!basicResult.valid || basicResult.matchedCounter === undefined) {
    return basicResult;
  }

  const counter = BigInt(basicResult.matchedCounter);
  const client = options.tx || prisma;

  // 3. Persistent atomic single-use insertion
  try {
    await client.totpReplayLog.create({
      data: {
        userId: options.userId,
        counter,
      },
    });

    // Also populate in-memory cache as secondary layer
    usedTotpReplayCache.set(
      `${options.userId.toLowerCase()}:${basicResult.matchedCounter}`,
      Date.now() + REPLAY_CACHE_TTL_MS
    );

    // Prune stale records older than 10 minutes probabilistically
    if (Math.random() < 0.1) {
      const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
      client.totpReplayLog.deleteMany({
        where: { createdAt: { lt: tenMinutesAgo } },
      }).catch(() => {});
    }

    return { valid: true, matchedCounter: basicResult.matchedCounter };
  } catch (err: any) {
    // Unique constraint violation (P2002) proves token was already consumed!
    if (
      err.code === 'P2002' ||
      err.message?.includes('Unique constraint') ||
      err.message?.includes('totp_replay_logs_userId_counter_key')
    ) {
      return { valid: false, error: 'MFA_TOKEN_REPLAYED' };
    }
    throw err;
  }
}

/**
 * Generates 8 high-entropy, single-use recovery codes.
 * Returns formatted plaintext codes for one-time display and salted hashes for database persistence.
 */
export function generateRecoveryCodes(count = 8): {
  plaintextCodes: string[];
  recoveryEntries: { codeHash: string }[];
} {
  const plaintextCodes: string[] = [];
  const recoveryEntries: { codeHash: string }[] = [];

  for (let i = 0; i < count; i++) {
    // 16 characters in 4x4 format: e.g. A3F8-K9M2-P4R7-W2X9
    const part1 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const part2 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const part3 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const part4 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `${part1}-${part2}-${part3}-${part4}`;

    // Hash using SHA-256 with static domain salt
    const codeHash = crypto.createHash('sha256').update(`liora:recovery:${code}`).digest('hex');
    plaintextCodes.push(code);
    recoveryEntries.push({ codeHash });
  }

  return { plaintextCodes, recoveryEntries };
}

/**
 * Validates and atomically consumes a single-use recovery code.
 */
export async function verifyAndConsumeRecoveryCode(
  userId: string,
  rawCode: string,
  tx: any = prisma
): Promise<{ valid: boolean; error?: string }> {
  if (!rawCode || typeof rawCode !== 'string') {
    return { valid: false, error: 'INVALID_RECOVERY_CODE' };
  }

  const cleanCode = rawCode.trim().toUpperCase().replace(/\s+/g, '');
  const codeHash = crypto.createHash('sha256').update(`liora:recovery:${cleanCode}`).digest('hex');

  // Atomically mark as consumed using conditional update to eliminate TOCTOU race conditions
  const result = await tx.adminRecoveryCode.updateMany({
    where: {
      userId,
      codeHash,
      usedAt: null,
    },
    data: { usedAt: new Date() },
  });

  if (result.count === 0) {
    return { valid: false, error: 'INVALID_RECOVERY_CODE' };
  }

  return { valid: true };
}
