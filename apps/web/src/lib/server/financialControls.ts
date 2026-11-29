/**
 * LIORA COIN — Production Financial Execution Controls & Security Policy
 *
 * Enforces server-side fail-closed execution barriers:
 * - Master Switch: ENABLE_PRODUCTION_FINANCIAL_EXECUTION (default: false)
 * - Granular Feature Flags:
 *     ALLOW_MANUAL_PURCHASE_SUBMISSION (default: false)
 *     ALLOW_MANUAL_PAYMENT_APPROVAL (default: false)
 *     ALLOW_ADMIN_TOKEN_ALLOCATION (default: false)
 *     ALLOW_SELL_REQUEST_SUBMISSION (default: false)
 *     ALLOW_PAYOUT_APPROVAL_AND_COMPLETION (default: false)
 *
 * Read-only operations (investor balances, history, public quotes, registration, login)
 * remain fully functional regardless of activation controls.
 */

import { NextResponse } from 'next/server';

export type FinancialOperation =
  | 'MANUAL_PURCHASE_SUBMISSION'
  | 'MANUAL_PAYMENT_APPROVAL'
  | 'ADMIN_TOKEN_ALLOCATION'
  | 'SELL_REQUEST_SUBMISSION'
  | 'PAYOUT_APPROVAL_AND_COMPLETION';

/**
 * Checks whether the specific financial mutation operation is permitted.
 * Fails closed: Requires BOTH master switch AND specific flag to be 'true'.
 */
export function isFinancialExecutionPermitted(operation: FinancialOperation): boolean {
  // Master Switch: must be explicitly 'true'
  const masterEnabled = process.env.ENABLE_PRODUCTION_FINANCIAL_EXECUTION === 'true';
  if (!masterEnabled) {
    return false;
  }

  switch (operation) {
    case 'MANUAL_PURCHASE_SUBMISSION':
      return process.env.ALLOW_MANUAL_PURCHASE_SUBMISSION === 'true';
    case 'MANUAL_PAYMENT_APPROVAL':
      return process.env.ALLOW_MANUAL_PAYMENT_APPROVAL === 'true';
    case 'ADMIN_TOKEN_ALLOCATION':
      return process.env.ALLOW_ADMIN_TOKEN_ALLOCATION === 'true';
    case 'SELL_REQUEST_SUBMISSION':
      return process.env.ALLOW_SELL_REQUEST_SUBMISSION === 'true';
    case 'PAYOUT_APPROVAL_AND_COMPLETION':
      return process.env.ALLOW_PAYOUT_APPROVAL_AND_COMPLETION === 'true';
    default:
      return false;
  }
}

/**
 * Returns a standardized 403 Forbidden response when financial mutation is disabled.
 */
export function financialExecutionLockedResponse(operation: FinancialOperation) {
  return NextResponse.json(
    {
      success: false,
      error: 'FINANCIAL_EXECUTION_LOCKED',
      operation,
      message:
        'Financial execution for this action is currently locked by system policy. Read-only portfolio operations remain accessible.',
    },
    { status: 403 }
  );
}

// Known whitelist of safe, user-actionable business error codes
const KNOWN_SAFE_ERROR_PREFIXES = [
  'TREASURY_SNAPSHOT_MISSING',
  'TREASURY_INSOLVENT',
  'TREASURY_SNAPSHOT_STALE',
  'INSUFFICIENT_TREASURY_TOKENS',
  'TREASURY_RESERVATION_OVERENCUMBERED',
  'INSUFFICIENT_AVAILABLE_BALANCE',
  'INSUFFICIENT_BALANCE',
  'INVALID_STATE_TRANSITION',
  'CANNOT_CANCEL',
  'MISSING_PAYOUT_REFERENCE',
  'DUPLICATE_PAYOUT_REFERENCE',
  'DUPLICATE_PAYMENT_REFERENCE',
  'ALREADY_PROCESSED',
  'ALREADY_VERIFIED',
  'AUTHENTICATION_REQUIRED',
  'UNAUTHORIZED',
  'CSRF_REJECTED',
  'VALIDATION_FAILED',
  'CONCURRENCY_CONFLICT',
  'NO_TOKEN_HOLDINGS',
  'FINANCIAL_EXECUTION_LOCKED',
  'DATABASE_ENCRYPTION_KEY_MISSING',
  'DATABASE_ENCRYPTION_KEY_INVALID',
  'CORRUPT_CIPHERTEXT',
  'DECRYPTION_FAILED',
];

/**
 * Sanitizes errors returned to clients from financial and admin APIs.
 * Prevents disclosure of database internals, connection strings, or system paths.
 */
export function sanitizeFinancialApiError(err: unknown, defaultMessage = 'Unable to complete financial transaction.'): {
  status: number;
  response: { success: false; error: string; message: string };
} {
  const errMessage = typeof (err as any)?.message === 'string' ? (err as any).message : '';
  const errCode = typeof (err as any)?.code === 'string' ? (err as any).code : '';

  // Safe server-side diagnostic logging (stripped of potential password/secrets)
  console.error('[FINANCIAL_API_ERROR]', {
    name: (err as any)?.name || 'Error',
    message: errMessage.slice(0, 200),
    code: errCode,
  });

  // Check if error starts with an approved application error prefix
  for (const prefix of KNOWN_SAFE_ERROR_PREFIXES) {
    if (errMessage.startsWith(prefix)) {
      const parts = errMessage.split(':');
      const errorCode = parts[0].trim();
      const userMessage = parts.slice(1).join(':').trim() || defaultMessage;
      const status = errorCode.includes('UNAUTHORIZED') || errorCode.includes('AUTHENTICATION')
        ? 401
        : errorCode.includes('CSRF') || errorCode.includes('LOCKED')
        ? 403
        : errorCode.includes('NOT_FOUND')
        ? 404
        : errorCode.includes('DUPLICATE') || errorCode.includes('ALREADY') || errorCode.includes('CONFLICT')
        ? 409
        : 400;

      return {
        status,
        response: {
          success: false,
          error: errorCode,
          message: userMessage,
        },
      };
    }
  }

  // Handle Prisma unique constraint error safely
  if (errCode === 'P2002') {
    return {
      status: 409,
      response: {
        success: false,
        error: 'DUPLICATE_RECORD',
        message: 'A record with this identifier or payment reference already exists.',
      },
    };
  }

  // Generic sanitized fallback for all unexpected exceptions
  return {
    status: 500,
    response: {
      success: false,
      error: 'TRANSACTION_PROCESSING_ERROR',
      message: defaultMessage,
    },
  };
}

const MAX_TREASURY_SNAPSHOT_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours maximum freshness window

/**
 * Validates a treasury snapshot against strict BSC Mainnet solvency and freshness invariants.
 * Throws fail-closed application error if missing, stale, insolvent, or overencumbered.
 */
export function verifyTreasurySolvency(
  snapshot: {
    treasuryAddress: string;
    totalOnChainHoldingsBaseUnits: string | bigint | number | { toString(): string };
    reservedCustodialAllocationsBaseUnits: string | bigint | number | { toString(): string };
    unrestrictedFreeBaseUnits: string | bigint | number | { toString(): string };
    lastReconciledAt: Date;
    isSolvent: boolean;
  } | null | undefined,
  neededTokensBaseUnits: bigint = 0n,
  expectedTreasuryAddress = '0xD546c3263663C193447bAdF60741f3915b349064'
) {
  if (!snapshot) {
    throw new Error(
      `TREASURY_SNAPSHOT_MISSING: No verified on-chain treasury snapshot found for ${expectedTreasuryAddress}. Mutations blocked.`
    );
  }

  if (snapshot.treasuryAddress.toLowerCase() !== expectedTreasuryAddress.toLowerCase()) {
    throw new Error(
      `TREASURY_IDENTITY_MISMATCH: Expected treasury ${expectedTreasuryAddress}, found ${snapshot.treasuryAddress}.`
    );
  }

  if (!snapshot.isSolvent) {
    throw new Error('TREASURY_INSOLVENT: Treasury snapshot flag indicates an insolvent state. Financial mutations blocked.');
  }

  // Freshness check: Reject if snapshot has not been reconciled within freshness window
  const now = Date.now();
  const snapshotTime = new Date(snapshot.lastReconciledAt).getTime();
  if (isNaN(snapshotTime) || now - snapshotTime > MAX_TREASURY_SNAPSHOT_AGE_MS) {
    throw new Error(
      `TREASURY_SNAPSHOT_STALE: Treasury snapshot is stale (last reconciled: ${snapshot.lastReconciledAt}). Fresh on-chain verification required.`
    );
  }

  const total = BigInt(snapshot.totalOnChainHoldingsBaseUnits.toString());
  const reserved = BigInt(snapshot.reservedCustodialAllocationsBaseUnits.toString());
  const free = BigInt(snapshot.unrestrictedFreeBaseUnits.toString());

  if (total < reserved) {
    throw new Error(
      `TREASURY_RESERVATION_OVERENCUMBERED: Reserved allocations (${reserved}) exceed total on-chain holdings (${total}).`
    );
  }

  if (neededTokensBaseUnits > 0n && neededTokensBaseUnits > free) {
    throw new Error(
      `INSUFFICIENT_TREASURY_TOKENS: Requested ${neededTokensBaseUnits.toString()} base units, but only ${free.toString()} unrestricted free units are available.`
    );
  }

  return true;
}
