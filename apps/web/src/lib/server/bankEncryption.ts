/**
 * LIORA COIN — Authenticated AES-256-GCM Banking Data Encryption
 *
 * Secure server-side module providing cryptographic protection for investor banking data:
 * - Cipher: AES-256-GCM authenticated encryption.
 * - Key: Server-side DATABASE_ENCRYPTION_KEY (32 bytes).
 * - IV: 12-byte cryptographically secure random IV per encryption.
 * - Auth Tag: 16-byte authentication tag ensuring integrity and authenticity.
 * - Format: enc:v1:<iv_hex>:<auth_tag_hex>:<ciphertext_hex>
 * - Fail-closed: Throws on missing or invalid key, corrupted ciphertext, or tampered auth tags.
 * - Redaction: Provides irreversible masking for user display and log protection.
 */

import crypto from 'crypto';

const CIPHER_ALGO = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12; // NIST recommendation for GCM
const AUTH_TAG_LENGTH_BYTES = 16;
const CIPHERTEXT_PREFIX = 'enc:v1:';

/**
 * Retrieves and validates the 32-byte encryption key from environment.
 * Fails closed if missing, malformed, or invalid length.
 */
function getEncryptionKey(): Buffer {
  const keyStr = process.env.DATABASE_ENCRYPTION_KEY?.trim();
  if (!keyStr) {
    throw new Error('DATABASE_ENCRYPTION_KEY_MISSING: Secure server-side DATABASE_ENCRYPTION_KEY is required.');
  }

  let key: Buffer;
  // 64 hex characters = 32 bytes
  if (keyStr.length === 64 && /^[0-9a-fA-F]+$/.test(keyStr)) {
    key = Buffer.from(keyStr, 'hex');
  }
  // 44 base64 characters = 32 bytes
  else if (keyStr.length === 44 && /^[A-Za-z0-9+/=]+$/.test(keyStr)) {
    key = Buffer.from(keyStr, 'base64');
  }
  // Exactly 32 UTF-8 bytes
  else if (Buffer.byteLength(keyStr, 'utf8') === 32) {
    key = Buffer.from(keyStr, 'utf8');
  } else {
    throw new Error('DATABASE_ENCRYPTION_KEY_INVALID: Key must be exactly 32 bytes (64 hex or 44 base64 chars).');
  }

  if (key.length !== 32) {
    throw new Error(`DATABASE_ENCRYPTION_KEY_INVALID: Expected 32 bytes, resolved ${key.length} bytes.`);
  }

  return key;
}

/**
 * Encrypts sensitive bank account details using AES-256-GCM.
 * Output format: enc:v1:<iv_hex>:<auth_tag_hex>:<ciphertext_hex>
 */
export function encryptBankAccountDetails(plainText: string): string {
  if (!plainText || typeof plainText !== 'string' || plainText.trim().length === 0) {
    throw new Error('INVALID_INPUT: Bank account details cannot be empty.');
  }

  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, key, iv);

  const encrypted = Buffer.concat([
    cipher.update(plainText.trim(), 'utf8'),
    cipher.final(),
  ]);

  const authTag = cipher.getAuthTag();

  return `${CIPHERTEXT_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts authenticated AES-256-GCM banking details.
 * Strictly verifies the authentication tag before returning plaintext.
 */
export function decryptBankAccountDetails(encryptedPayload: string): string {
  if (!encryptedPayload || typeof encryptedPayload !== 'string') {
    throw new Error('INVALID_PAYLOAD: Encrypted payload is missing.');
  }

  const trimmed = encryptedPayload.trim();

  // Check versioned ciphertext format
  if (!trimmed.startsWith(CIPHERTEXT_PREFIX)) {
    // If legacy plain text from early prototypes, only allow if not marked with another scheme
    if (!trimmed.startsWith('enc:')) {
      return trimmed;
    }
    throw new Error('UNSUPPORTED_CIPHER_VERSION: Payload uses an unsupported encryption format.');
  }

  const parts = trimmed.slice(CIPHERTEXT_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('CORRUPT_CIPHERTEXT: Payload does not conform to versioned GCM specification.');
  }

  const [ivHex, authTagHex, ciphertextHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new Error('CORRUPT_CIPHERTEXT: Invalid IV or Auth Tag dimensions.');
  }

  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(CIPHER_ALGO, key, iv);
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString('utf8');
  } catch (err: any) {
    throw new Error('DECRYPTION_FAILED: Authentication tag verification failed. Data may be tampered.');
  }
}

/**
 * Masks banking details safely for investor display and audit protection.
 * Leaves only the last 4 digits visible and preserves IFSC if identifiable.
 */
export function maskBankDetails(details: string): string {
  if (!details || typeof details !== 'string') return 'Acct: [UNAVAILABLE]';

  const ifscMatch = details.match(/\b([A-Z]{4}0[A-Z0-9]{6})\b/i);
  const ifscStr = ifscMatch ? ` (${ifscMatch[1].toUpperCase()})` : '';

  const cleanDigits = details.replace(/\D/g, '');
  if (cleanDigits.length >= 4) {
    const last4 = cleanDigits.slice(-4);
    return `Acct: *****${last4}${ifscStr}`;
  }

  const trimmed = details.trim();
  if (trimmed.length > 4) {
    return `Acct: *****${trimmed.slice(-4)}${ifscStr}`;
  }

  return `Acct: *****${ifscStr}`;
}
