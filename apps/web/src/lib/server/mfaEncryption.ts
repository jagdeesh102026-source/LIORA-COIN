/**
 * LIORA COIN — MFA Secret AES-256-GCM Encryption Module
 *
 * Implements authenticated symmetric encryption at rest for:
 * - Active administrator TOTP secrets (`User.mfaSecret`)
 * - Short-lived pending enrollment TOTP secrets (`User.pendingMfaSecret`)
 *
 * Security Requirements:
 * - Dedicated server-only MFA_ENCRYPTION_KEY environment variable.
 * - Strict 32-byte (256-bit) key validation (fails closed if missing or invalid).
 * - Cryptographically random 12-byte IV per encryption operation.
 * - 16-byte GCM authentication tag for tamper detection.
 * - Formatted as: `enc:v1:<iv_hex>:<tag_hex>:<ciphertext_hex>`.
 * - Zero secrets exposed in logs, errors, or stack traces.
 */

import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12; // 96 bits recommended for AES-GCM
const TAG_LENGTH_BYTES = 16; // 128 bits
const VERSION_PREFIX = 'enc:v1:';

/**
 * Retrieves and validates the 32-byte AES-256 encryption key from the environment.
 * Fails closed if the key is missing, empty, or improperly sized.
 */
export function getMfaEncryptionKey(): Buffer {
  const rawKey = process.env.MFA_ENCRYPTION_KEY?.trim();

  if (!rawKey) {
    throw new Error('MFA_ENCRYPTION_KEY_MISSING: Dedicated 32-byte MFA_ENCRYPTION_KEY must be provided in the server environment.');
  }

  let keyBuffer: Buffer;

  // Support 64-character hexadecimal representation or 32 raw bytes
  if (rawKey.length === 64 && /^[0-9a-fA-F]{64}$/.test(rawKey)) {
    keyBuffer = Buffer.from(rawKey, 'hex');
  } else if (rawKey.length === 32) {
    keyBuffer = Buffer.from(rawKey, 'utf8');
  } else {
    throw new Error(`MFA_ENCRYPTION_KEY_INVALID: Encryption key must be exactly 32 bytes (received length ${rawKey.length}).`);
  }

  if (keyBuffer.length !== 32) {
    throw new Error(`MFA_ENCRYPTION_KEY_INVALID: Key buffer must resolve to exactly 32 bytes (resolved ${keyBuffer.length}).`);
  }

  return keyBuffer;
}

/**
 * Checks whether a given string is in the authenticated encrypted format.
 */
export function isEncryptedMfaSecret(value: string | null | undefined): boolean {
  if (!value || typeof value !== 'string') return false;
  if (!value.startsWith(VERSION_PREFIX)) return false;
  const parts = value.slice(VERSION_PREFIX.length).split(':');
  return parts.length === 3 && parts[0].length === 24 && parts[1].length === 32;
}

/**
 * Encrypts a plaintext TOTP Base32 secret using AES-256-GCM.
 */
export function encryptMfaSecret(plaintext: string): string {
  if (!plaintext || typeof plaintext !== 'string') {
    throw new Error('MFA_ENCRYPTION_ERROR: Plaintext secret is required for encryption.');
  }

  const key = getMfaEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext.trim(), 'utf8'),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return `${VERSION_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/**
 * Decrypts an authenticated AES-256-GCM encrypted TOTP secret.
 * Fails closed if the ciphertext is tampered, corrupted, or key is mismatched.
 */
export function decryptMfaSecret(encryptedString: string): string {
  if (!encryptedString || typeof encryptedString !== 'string') {
    throw new Error('MFA_DECRYPTION_ERROR: Encrypted secret string is required.');
  }

  // Fail closed if not in valid encrypted format
  if (!encryptedString.startsWith(VERSION_PREFIX)) {
    throw new Error('MFA_DECRYPTION_ERROR: Encrypted secret has invalid format or missing version tag.');
  }

  const parts = encryptedString.slice(VERSION_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('MFA_DECRYPTION_ERROR: Malformed encrypted secret payload.');
  }

  const [ivHex, tagHex, ciphertextHex] = parts;

  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  if (iv.length !== IV_LENGTH_BYTES || tag.length !== TAG_LENGTH_BYTES) {
    throw new Error('MFA_DECRYPTION_ERROR: Invalid IV or authentication tag size.');
  }

  const key = getMfaEncryptionKey();
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  try {
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch (err: any) {
    throw new Error('MFA_DECRYPTION_FAILED: Authentication tag verification failed or key is incorrect. Secret has been tampered with or corrupted.');
  }
}
