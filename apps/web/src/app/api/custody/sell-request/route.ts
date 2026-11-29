import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/server/prisma';
import { getAuthenticatedUser, validateCsrfProtection, requireAdmin } from '@/lib/server/adminAuth';
import { LioraPricingScheduleService } from '@/lib/pricing/lioraPricingSchedule';
import {
  parseTokenUnits,
  formatTokenUnits,
  formatTokenWithCommas,
  toBaseUnitsSafe,
  computeIndicativeINR,
} from '@/lib/custody/tokenMath';
import {
  encryptBankAccountDetails,
  decryptBankAccountDetails,
  maskBankDetails,
} from '@/lib/server/bankEncryption';
import {
  isFinancialExecutionPermitted,
  financialExecutionLockedResponse,
  sanitizeFinancialApiError,
} from '@/lib/server/financialControls';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

const createSellRequestSchema = z.object({
  sellQuantityTokens: z.union([z.number(), z.string()]).refine((val) => {
    try {
      const parsed = parseTokenUnits(val);
      return parsed > 0n;
    } catch {
      return false;
    }
  }, 'Sell quantity must be a positive number with at most 18 decimal places'),
  bankAccountDetails: z.string().min(5, 'Bank account/payout destination required (at least 5 characters)'),
  notes: z.string().optional(),
});

const adminProcessSellSchema = z.object({
  sellRequestId: z.string().min(5),
  action: z.enum(['APPROVE_AWAITING_PAYOUT', 'APPROVE_PAYOUT', 'REJECT_CANCEL']),
  paymentReference: z.string().optional(),
  actualPayoutINR: z.number().positive().optional(),
  adminNotes: z.string().optional(),
});

const investorCancelSellSchema = z.object({
  sellRequestId: z.string().min(5),
  action: z.literal('CANCEL'),
});

// Re-export maskBankDetails from bankEncryption
export { maskBankDetails };

/**
 * Helper: Computes exact investor holdings, active vesting locks, pending sell reservations,
 * and available sellable balance without double counting.
 */
export async function computeInvestorHoldingsAndEligibility(userId: string, tx: any = prisma) {
  // 1. Total holdings from TokenBalance
  const balanceRecord = await tx.tokenBalance.findFirst({
    where: { userId, tokenSymbol: 'LIORA' },
  });

  const totalBaseUnits = balanceRecord ? toBaseUnitsSafe(balanceRecord.balanceBaseUnits) : 0n;

  // 2. Fetch investor addresses to inspect allocation lock periods
  const wallets = await tx.verifiedWallet.findMany({
    where: { userId },
  });
  const walletAddresses = wallets.map((w: any) => w.walletAddress.toLowerCase());
  const derivedAddress = '0x' + crypto.createHash('sha256').update(`liora:investor:${userId}`).digest('hex').slice(0, 40);
  const searchAddresses = Array.from(new Set([...walletAddresses, derivedAddress]));

  // 3. Compute active vesting-locked tokens from CustodialAllocation records
  const now = new Date();
  const allocations = await tx.custodialAllocation.findMany({
    where: {
      investorAddress: { in: searchAddresses },
      status: { in: ['ACTIVE_CUSTODIAL_ALLOCATION', 'PAYMENT_INDEPENDENTLY_VERIFIED'] },
    },
  });

  let vestingLockedBaseUnits = 0n;
  for (const alloc of allocations) {
    const isMatured = alloc.maturesAt ? new Date(alloc.maturesAt).getTime() <= now.getTime() : false;
    // Allocation is locked if it has not matured OR is flagged as not withdrawable
    if (!isMatured || !alloc.isInvestorWithdrawable) {
      vestingLockedBaseUnits += toBaseUnitsSafe(alloc.allocatedTokensBaseUnits);
    }
  }

  // 4. Compute active sell-reserved tokens from CustodialSellRequest
  const activeSellRequests = await tx.custodialSellRequest.findMany({
    where: {
      userId,
      tokenSymbol: 'LIORA',
      status: { in: ['PENDING_ADMIN_REVIEW', 'APPROVED_AWAITING_PAYOUT'] },
    },
  });

  let sellReservedBaseUnits = 0n;
  for (const sr of activeSellRequests) {
    sellReservedBaseUnits += toBaseUnitsSafe(sr.amountBaseUnits);
  }

  // 5. Total encumbered (locked in investment schedules + reserved for pending sell orders)
  const totalEncumberedBaseUnits = vestingLockedBaseUnits + sellReservedBaseUnits;

  // 6. Available sellable balance
  const availableBaseUnits = totalBaseUnits > totalEncumberedBaseUnits
    ? totalBaseUnits - totalEncumberedBaseUnits
    : 0n;

  return {
    balanceRecord,
    totalBaseUnits,
    vestingLockedBaseUnits,
    sellReservedBaseUnits,
    totalEncumberedBaseUnits,
    availableBaseUnits,
    formatted: {
      total: formatTokenUnits(totalBaseUnits),
      totalGrouped: formatTokenWithCommas(totalBaseUnits),
      vestingLocked: formatTokenUnits(vestingLockedBaseUnits),
      sellReserved: formatTokenUnits(sellReservedBaseUnits),
      totalEncumbered: formatTokenUnits(totalEncumberedBaseUnits),
      available: formatTokenUnits(availableBaseUnits),
      availableGrouped: formatTokenWithCommas(availableBaseUnits),
    },
  };
}

/**
 * GET /api/custody/sell-request
 * For investors: Returns authoritative holdings, locked, reserved, and available balance, plus sell request history.
 * For admins (with ?all=true): Returns all sell requests platform-wide with unmasked banking data for treasury settlement.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(req);
    if (!auth || !auth.user) {
      return NextResponse.json({ success: false, error: 'AUTHENTICATION_REQUIRED' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const showAll = searchParams.get('all') === 'true';

    // Current reference price
    let currentRefPriceINR = '0.20';
    try {
      const pricing = await LioraPricingScheduleService.getScheduleStatus();
      currentRefPriceINR = pricing.priceINR;
    } catch {
      currentRefPriceINR = '0.20';
    }

    // Admin view: All sell requests across the platform
    if (showAll && auth.user.role === 'ADMIN') {
      const allSellRequests = await prisma.custodialSellRequest.findMany({
        include: { user: { select: { id: true, username: true, email: true } } },
        orderBy: { createdAt: 'desc' },
      });

      return NextResponse.json({
        success: true,
        currentReferencePriceINR: currentRefPriceINR,
        sellRequests: allSellRequests.map((sr) => {
          let decryptedBankDetails = sr.maskedBankDetails;
          try {
            decryptedBankDetails = decryptBankAccountDetails(sr.bankAccountDetails);
          } catch {
            decryptedBankDetails = sr.maskedBankDetails;
          }
          return {
            sellRequestId: sr.sellRequestId,
            id: sr.id,
            userId: sr.userId,
            username: sr.user?.username || 'Unknown',
            email: sr.user?.email || null,
            amountTokens: Number(sr.amountTokens),
            amountTokensFormatted: formatTokenWithCommas(sr.amountBaseUnits.toString()),
            amountBaseUnits: sr.amountBaseUnits.toString(),
            indicativePayoutINR: sr.indicativePayoutINR.toString(),
            actualPayoutINR: sr.actualPayoutINR ? sr.actualPayoutINR.toString() : null,
            bankAccountDetails: decryptedBankDetails, // Decrypted for authorized admin payout execution
            maskedBankDetails: sr.maskedBankDetails,
            status: sr.status,
            payoutReference: sr.payoutReference,
            adminNotes: sr.adminNotes,
            processedBy: sr.processedBy,
            rejectionReason: sr.rejectionReason,
            createdAt: sr.createdAt,
            updatedAt: sr.updatedAt,
            completedAt: sr.completedAt,
          };
        }),
      });
    }

    // Investor view: Unified balance breakdown and personal sell requests
    const eligibility = await computeInvestorHoldingsAndEligibility(auth.user.id);

    const userSellRequests = await prisma.custodialSellRequest.findMany({
      where: { userId: auth.user.id },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({
      success: true,
      currentReferencePriceINR: currentRefPriceINR,
      // Standardized single balance accounting model:
      totalBalance: Number(eligibility.formatted.total),
      totalBalanceFormatted: eligibility.formatted.totalGrouped,
      totalBalanceBaseUnits: eligibility.totalBaseUnits.toString(),
      vestingLockedBalance: Number(eligibility.formatted.vestingLocked),
      sellReservedBalance: Number(eligibility.formatted.sellReserved),
      lockedBalance: Number(eligibility.formatted.totalEncumbered), // Total encumbered
      availableBalance: Number(eligibility.formatted.available),
      availableBalanceFormatted: eligibility.formatted.availableGrouped,
      availableBaseUnits: eligibility.availableBaseUnits.toString(),
      sellRequests: userSellRequests.map((sr) => ({
        sellRequestId: sr.sellRequestId,
        id: sr.id,
        amountTokens: Number(sr.amountTokens),
        amountTokensFormatted: formatTokenWithCommas(sr.amountBaseUnits.toString()),
        indicativePayoutINR: sr.indicativePayoutINR.toString(),
        actualPayoutINR: sr.actualPayoutINR ? sr.actualPayoutINR.toString() : null,
        maskedBankDetails: sr.maskedBankDetails, // Masked for investor display
        status: sr.status,
        payoutReference: sr.payoutReference,
        createdAt: sr.createdAt,
        completedAt: sr.completedAt,
      })),
    });
  } catch (err: any) {
    console.error('[GET_SELL_REQUEST_ERROR]', err);
    return NextResponse.json(
      { success: false, error: 'INTERNAL_ERROR', message: 'Failed to retrieve sell request data.' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/custody/sell-request
 * Handles:
 * 1. Investor sell request submission (balance reservation without premature holding reduction).
 * 2. Investor cancellation of pending request (releases reservation).
 * 3. Admin review & payout dispatch approval (atomic state transition, duplicate payout protection, balance debit).
 * 4. Admin rejection (releases reservation, retains immutable audit history).
 */
export async function POST(req: NextRequest) {
  try {
    const csrfCheck = validateCsrfProtection(req);
    if (!csrfCheck.valid) {
      return NextResponse.json({ success: false, error: 'CSRF_REJECTED', message: csrfCheck.reason }, { status: 403 });
    }

    const auth = await getAuthenticatedUser(req);
    if (!auth || !auth.user) {
      return NextResponse.json({ success: false, error: 'AUTHENTICATION_REQUIRED' }, { status: 401 });
    }

    const body = await req.json();

    // ------------------------------------------------------------------------
    // CASE 1: ADMIN PROCESSING (APPROVE_AWAITING_PAYOUT, APPROVE_PAYOUT, REJECT_CANCEL)
    // ------------------------------------------------------------------------
    if (body.action && (body.action === 'APPROVE_AWAITING_PAYOUT' || body.action === 'APPROVE_PAYOUT' || body.action === 'REJECT_CANCEL')) {
      const adminCheck = await requireAdmin(req);
      if (!adminCheck.authorized) {
        return adminCheck.response!;
      }

      if (!isFinancialExecutionPermitted('PAYOUT_APPROVAL_AND_COMPLETION')) {
        return financialExecutionLockedResponse('PAYOUT_APPROVAL_AND_COMPLETION');
      }

      const parsedAdmin = adminProcessSellSchema.safeParse(body);
      if (!parsedAdmin.success) {
        return NextResponse.json({ success: false, error: 'VALIDATION_FAILED', details: parsedAdmin.error.issues }, { status: 400 });
      }

      const { sellRequestId, action, paymentReference, actualPayoutINR, adminNotes } = parsedAdmin.data;
      const adminActor = adminCheck.user?.username || 'admin';
      const now = new Date();

      // Execute transaction with strict state guard
      const result = await prisma.$transaction(async (tx) => {
        // Fetch current sell request record
        const sellReq = await tx.custodialSellRequest.findUnique({
          where: { sellRequestId },
        });

        if (!sellReq) {
          throw new Error(`REQUEST_NOT_FOUND: Sell request ${sellRequestId} does not exist.`);
        }

        // Validate state transitions
        if (sellReq.status === 'COMPLETED') {
          throw new Error(`INVALID_STATE_TRANSITION: Sell request ${sellRequestId} has already been completed and paid.`);
        }
        if (sellReq.status === 'REJECTED') {
          throw new Error(`INVALID_STATE_TRANSITION: Sell request ${sellRequestId} has already been rejected.`);
        }
        if (sellReq.status === 'CANCELLED') {
          throw new Error(`INVALID_STATE_TRANSITION: Sell request ${sellRequestId} was cancelled by the investor.`);
        }

        const sellAmountBaseUnits = toBaseUnitsSafe(sellReq.amountBaseUnits);
        const sellAmountTokens = Number(sellReq.amountTokens);

        // Fetch investor's TokenBalance
        const tokenBalance = await tx.tokenBalance.findFirst({
          where: { userId: sellReq.userId, tokenSymbol: 'LIORA' },
        });

        if (!tokenBalance) {
          throw new Error(`BALANCE_RECORD_MISSING: Investor TokenBalance record not found.`);
        }

        // --- SUB-ACTION 1A: APPROVE_AWAITING_PAYOUT ---
        if (action === 'APPROVE_AWAITING_PAYOUT') {
          if (sellReq.status !== 'PENDING_ADMIN_REVIEW') {
            throw new Error(`INVALID_STATE_TRANSITION: Cannot transition to APPROVE_AWAITING_PAYOUT from status ${sellReq.status}.`);
          }

          const updated = await tx.custodialSellRequest.updateMany({
            where: {
              sellRequestId,
              status: 'PENDING_ADMIN_REVIEW',
            },
            data: {
              status: 'APPROVED_AWAITING_PAYOUT',
              adminNotes: adminNotes || sellReq.adminNotes,
              processedBy: adminActor,
              updatedAt: now,
            },
          });

          if (updated.count === 0) {
            throw new Error(`CONCURRENCY_CONFLICT: Sell request state was modified concurrently.`);
          }

          await tx.auditLog.create({
            data: {
              actorId: adminCheck.user?.id || null,
              action: 'SELL_REQUEST_APPROVED_AWAITING_PAYOUT',
              entity: 'CustodialSellRequest',
              entityId: sellRequestId,
              metadata: { sellRequestId, adminActor, adminNotes },
            },
          });

          return { status: 'APPROVED_AWAITING_PAYOUT', message: `Sell request ${sellRequestId} approved for bank settlement.` };
        }

        // --- SUB-ACTION 1B: APPROVE_PAYOUT (COMPLETED) ---
        if (action === 'APPROVE_PAYOUT') {
          // Require payout reference
          if (!paymentReference || paymentReference.trim().length < 5) {
            throw new Error('MISSING_PAYOUT_REFERENCE: A valid bank payment/wire reference (UTR) is required to complete payout.');
          }

          const cleanPayoutRef = paymentReference.trim();
          const normalizedRef = cleanPayoutRef.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
          const canonicalPayoutKey = `PAYOUT:${normalizedRef}`;

          // Enforce payout reference uniqueness at database level via PaymentReferenceRegistryEntry
          const existingPayout = await tx.paymentReferenceRegistryEntry.findUnique({
            where: { canonicalKey: canonicalPayoutKey },
          });

          if (existingPayout) {
            throw new Error(`DUPLICATE_PAYOUT_REFERENCE: Payout reference ${cleanPayoutRef} has already been registered for payout.`);
          }

          // Register payout reference in registry
          await tx.paymentReferenceRegistryEntry.create({
            data: {
              canonicalKey: canonicalPayoutKey,
              normalizedRef,
              rawReference: cleanPayoutRef,
              paymentRail: 'IMPS_PAYOUT',
              environment: 'MAINNET_TREASURY_DISBURSEMENT',
              allocationOrInvId: sellRequestId,
              amountPaidINR: actualPayoutINR || Number(sellReq.indicativePayoutINR),
              registeredBy: adminActor,
              registeredAt: now,
              status: 'COMPLETED',
            },
          });

          // Transition sell request to COMPLETED with conditional atomic guard
          const updatedSell = await tx.custodialSellRequest.updateMany({
            where: {
              sellRequestId,
              status: { in: ['PENDING_ADMIN_REVIEW', 'APPROVED_AWAITING_PAYOUT'] },
            },
            data: {
              status: 'COMPLETED',
              payoutReference: cleanPayoutRef,
              actualPayoutINR: actualPayoutINR || Number(sellReq.indicativePayoutINR),
              adminNotes: adminNotes || sellReq.adminNotes,
              processedBy: adminActor,
              completedAt: now,
              updatedAt: now,
            },
          });

          if (updatedSell.count === 0) {
            throw new Error(`CONCURRENCY_CONFLICT: Sell request has already been processed or status changed concurrently.`);
          }

          // Atomic deduction from investor TokenBalance:
          // Reduce TOTAL holdings (balanceBaseUnits) and release sell reservation (lockedBaseUnits)
          const curBaseUnits = toBaseUnitsSafe(tokenBalance.balanceBaseUnits);
          const curLockedUnits = toBaseUnitsSafe(tokenBalance.lockedBaseUnits);

          if (sellAmountBaseUnits > curBaseUnits) {
            throw new Error(`INSUFFICIENT_TOTAL_BALANCE: Investor total balance is less than sell quantity.`);
          }

          const newBaseUnits = curBaseUnits - sellAmountBaseUnits;
          const newLockedUnits = curLockedUnits >= sellAmountBaseUnits ? curLockedUnits - sellAmountBaseUnits : 0n;

          const updatedBal = await tx.tokenBalance.updateMany({
            where: {
              id: tokenBalance.id,
              balanceBaseUnits: { gte: sellAmountBaseUnits.toString() },
            },
            data: {
              balance: Math.max(0, Number(tokenBalance.balance) - sellAmountTokens),
              balanceRaw: newBaseUnits.toString(),
              balanceBaseUnits: newBaseUnits.toString(),
              lockedBalance: Math.max(0, Number(tokenBalance.lockedBalance) - sellAmountTokens),
              lockedBaseUnits: newLockedUnits.toString(),
              updatedAt: now,
            },
          });

          if (updatedBal.count === 0) {
            throw new Error(`CONCURRENCY_CONFLICT: Token balance was modified concurrently.`);
          }

          // Create permanent BalanceMovement record for completed withdrawal
          await tx.balanceMovement.create({
            data: {
              balanceId: tokenBalance.id,
              userId: sellReq.userId,
              tokenSymbol: 'LIORA',
              amount: sellAmountTokens,
              amountRaw: sellAmountBaseUnits.toString(),
              entryType: 'DEBIT',
              reason: 'WITHDRAWAL',
              referenceId: sellRequestId,
              idempotencyKey: `payout_complete_${sellRequestId}`,
              isDemo: false,
              createdAt: now,
            },
          });

          // Immutable Audit Log
          await tx.auditLog.create({
            data: {
              actorId: adminCheck.user?.id || null,
              action: 'SELL_REQUEST_PAYOUT_COMPLETED',
              entity: 'CustodialSellRequest',
              entityId: sellRequestId,
              metadata: {
                sellRequestId,
                payoutReference: cleanPayoutRef,
                actualPayoutINR: actualPayoutINR || Number(sellReq.indicativePayoutINR),
                amountTokens: sellAmountTokens,
                adminActor,
                adminNotes,
              },
            },
          });

          return {
            status: 'COMPLETED',
            message: `Sell request ${sellRequestId} completed. INR settlement dispatched under reference ${cleanPayoutRef}.`,
          };
        }

        // --- SUB-ACTION 1C: REJECT_CANCEL ---
        if (action === 'REJECT_CANCEL') {
          // Atomic transition to REJECTED
          const updatedSell = await tx.custodialSellRequest.updateMany({
            where: {
              sellRequestId,
              status: { in: ['PENDING_ADMIN_REVIEW', 'APPROVED_AWAITING_PAYOUT'] },
            },
            data: {
              status: 'REJECTED',
              rejectionReason: adminNotes || 'Rejected by administrator during manual verification.',
              adminNotes: adminNotes || null,
              processedBy: adminActor,
              updatedAt: now,
            },
          });

          if (updatedSell.count === 0) {
            throw new Error(`CONCURRENCY_CONFLICT: Sell request has already been processed or status changed concurrently.`);
          }

          // Release only the sell reservation: Total holdings remain unchanged!
          const curLockedUnits = toBaseUnitsSafe(tokenBalance.lockedBaseUnits);
          const newLockedUnits = curLockedUnits >= sellAmountBaseUnits ? curLockedUnits - sellAmountBaseUnits : 0n;

          await tx.tokenBalance.update({
            where: { id: tokenBalance.id },
            data: {
              lockedBalance: Math.max(0, Number(tokenBalance.lockedBalance) - sellAmountTokens),
              lockedBaseUnits: newLockedUnits.toString(),
              updatedAt: now,
            },
          });

          // Immutable Audit Log (Never delete the rejected record!)
          await tx.auditLog.create({
            data: {
              actorId: adminCheck.user?.id || null,
              action: 'SELL_REQUEST_REJECTED_AND_RESERVE_RELEASED',
              entity: 'CustodialSellRequest',
              entityId: sellRequestId,
              metadata: {
                sellRequestId,
                amountTokens: sellAmountTokens,
                rejectionReason: adminNotes || null,
                adminActor,
              },
            },
          });

          return {
            status: 'REJECTED',
            message: `Sell request ${sellRequestId} was rejected and reserved tokens released back to available balance.`,
          };
        }

        throw new Error('UNSUPPORTED_ACTION: Unknown admin sell action.');
      });

      return NextResponse.json({
        success: true,
        ...result,
      });
    }

    // ------------------------------------------------------------------------
    // CASE 2: INVESTOR CANCELLATION OF PENDING REQUEST
    // ------------------------------------------------------------------------
    if (body.action === 'CANCEL') {
      const parsedCancel = investorCancelSellSchema.safeParse(body);
      if (!parsedCancel.success) {
        return NextResponse.json({ success: false, error: 'VALIDATION_FAILED', details: parsedCancel.error.issues }, { status: 400 });
      }

      const { sellRequestId } = parsedCancel.data;
      const now = new Date();

      const cancelResult = await prisma.$transaction(async (tx) => {
        const sellReq = await tx.custodialSellRequest.findUnique({
          where: { sellRequestId },
        });

        if (!sellReq || sellReq.userId !== auth.user.id) {
          throw new Error('REQUEST_NOT_FOUND: Sell request does not exist or does not belong to you.');
        }

        if (sellReq.status !== 'PENDING_ADMIN_REVIEW') {
          throw new Error(`CANNOT_CANCEL: Only requests in PENDING_ADMIN_REVIEW state can be cancelled. Current status: ${sellReq.status}.`);
        }

        const sellAmountBaseUnits = toBaseUnitsSafe(sellReq.amountBaseUnits);
        const sellAmountTokens = Number(sellReq.amountTokens);

        const updatedSell = await tx.custodialSellRequest.updateMany({
          where: {
            sellRequestId,
            userId: auth.user.id,
            status: 'PENDING_ADMIN_REVIEW',
          },
          data: {
            status: 'CANCELLED',
            updatedAt: now,
          },
        });

        if (updatedSell.count === 0) {
          throw new Error('CONCURRENCY_CONFLICT: Sell request was modified concurrently.');
        }

        // Release reservation in TokenBalance: Total holdings remain unchanged
        const tokenBal = await tx.tokenBalance.findFirst({
          where: { userId: auth.user.id, tokenSymbol: 'LIORA' },
        });

        if (tokenBal) {
          const curLockedUnits = toBaseUnitsSafe(tokenBal.lockedBaseUnits);
          const newLockedUnits = curLockedUnits >= sellAmountBaseUnits ? curLockedUnits - sellAmountBaseUnits : 0n;

          await tx.tokenBalance.update({
            where: { id: tokenBal.id },
            data: {
              lockedBalance: Math.max(0, Number(tokenBal.lockedBalance) - sellAmountTokens),
              lockedBaseUnits: newLockedUnits.toString(),
              updatedAt: now,
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: auth.user.id,
            action: 'SELL_REQUEST_CANCELLED_BY_INVESTOR',
            entity: 'CustodialSellRequest',
            entityId: sellRequestId,
            metadata: { sellRequestId, amountTokens: sellAmountTokens },
          },
        });

        return { status: 'CANCELLED', message: `Sell request ${sellRequestId} cancelled successfully.` };
      });

      return NextResponse.json({
        success: true,
        ...cancelResult,
      });
    }

    // ------------------------------------------------------------------------
    // CASE 3: INVESTOR SUBMITTING A NEW SELL REQUEST
    // ------------------------------------------------------------------------
    if (!isFinancialExecutionPermitted('SELL_REQUEST_SUBMISSION')) {
      return financialExecutionLockedResponse('SELL_REQUEST_SUBMISSION');
    }

    const parsed = createSellRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'VALIDATION_FAILED', details: parsed.error.issues }, { status: 400 });
    }

    const { sellQuantityTokens, bankAccountDetails, notes } = parsed.data;
    const requestedBaseUnits = parseTokenUnits(sellQuantityTokens);
    const requestedTokensNum = Number(sellQuantityTokens);
    const now = new Date();

    // Encrypt sensitive banking details using AES-256-GCM before database write
    const encryptedBankDetails = encryptBankAccountDetails(bankAccountDetails.trim());
    const maskedDetails = maskBankDetails(bankAccountDetails.trim());

    // Execute atomic balance check, reservation and request registration
    const creationResult = await prisma.$transaction(async (tx) => {
      // 1. Compute exact available balance (accounting for active locks & pending reservations)
      const eligibility = await computeInvestorHoldingsAndEligibility(auth.user.id, tx);

      if (!eligibility.balanceRecord) {
        throw new Error('NO_TOKEN_HOLDINGS: You do not hold any LIORA tokens in your account.');
      }

      if (requestedBaseUnits > eligibility.availableBaseUnits) {
        throw new Error(
          `INSUFFICIENT_AVAILABLE_BALANCE: Requested ${requestedTokensNum.toLocaleString()} LIORA exceeds your available sellable balance of ${eligibility.formatted.availableGrouped} LIORA. (Locked in active investment schedules: ${eligibility.formatted.vestingLocked} LIORA, Pending sell reservations: ${eligibility.formatted.sellReserved} LIORA).`
        );
      }

      // 2. Determine reference price and indicative INR payout
      let currentRefPriceINR = '0.20';
      try {
        const pricing = await LioraPricingScheduleService.getScheduleStatus();
        currentRefPriceINR = pricing.priceINR;
      } catch {
        currentRefPriceINR = '0.20';
      }

      const indicativePayoutINR = computeIndicativeINR(requestedBaseUnits, currentRefPriceINR);
      const sellRequestId = `SELL-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const maskedDetails = maskBankDetails(bankAccountDetails.trim());

      // 3. Atomically reserve the requested amount in TokenBalance:
      // Total holdings (balanceBaseUnits) do NOT decrease!
      // Only lockedBaseUnits increments by the requested reservation.
      const curLockedUnits = toBaseUnitsSafe(eligibility.balanceRecord.lockedBaseUnits);
      const newLockedUnits = curLockedUnits + requestedBaseUnits;

      const updatedBalance = await tx.tokenBalance.updateMany({
        where: {
          id: eligibility.balanceRecord.id,
          lockedBaseUnits: eligibility.balanceRecord.lockedBaseUnits,
          balanceBaseUnits: { gte: requestedBaseUnits.toString() },
        },
        data: {
          lockedBalance: Number(eligibility.balanceRecord.lockedBalance) + requestedTokensNum,
          lockedBaseUnits: newLockedUnits.toString(),
          updatedAt: now,
        },
      });

      if (updatedBalance.count === 0) {
        throw new Error('CONCURRENCY_CONFLICT: Balance changed concurrently. Please retry.');
      }

      // 4. Create CustodialSellRequest record
      const createdSellRequest = await tx.custodialSellRequest.create({
        data: {
          sellRequestId,
          userId: auth.user.id,
          tokenSymbol: 'LIORA',
          amountTokens: requestedTokensNum,
          amountBaseUnits: requestedBaseUnits.toString(),
          indicativePayoutINR: Number(indicativePayoutINR),
          bankAccountDetails: encryptedBankDetails,
          maskedBankDetails: maskedDetails,
          status: 'PENDING_ADMIN_REVIEW',
          adminNotes: notes || null,
          createdAt: now,
          updatedAt: now,
        },
      });

      // 5. Create immutable Audit Log
      await tx.auditLog.create({
        data: {
          actorId: auth.user.id,
          action: 'SELL_REQUEST_RESERVATION_CREATED',
          entity: 'CustodialSellRequest',
          entityId: sellRequestId,
          metadata: {
            sellRequestId,
            amountTokens: requestedTokensNum,
            amountBaseUnits: requestedBaseUnits.toString(),
            indicativePayoutINR,
            maskedBankDetails: maskedDetails,
          },
        },
      });

      return {
        sellRequestId,
        amountTokens: requestedTokensNum,
        indicativePayoutINR,
        maskedBankDetails: maskedDetails,
        status: 'PENDING_ADMIN_REVIEW',
        submittedAt: now,
      };
    });

    return NextResponse.json({
      success: true,
      sellRequestId: creationResult.sellRequestId,
      message: `Sell request registered for ${requestedTokensNum.toLocaleString()} LIORA. Tokens reserved in escrow pending treasury settlement.`,
      sellRequest: creationResult,
    });
  } catch (err: any) {
    const sanitized = sanitizeFinancialApiError(err, 'An error occurred while processing the sell request.');
    return NextResponse.json(sanitized.response, { status: sanitized.status });
  }
}
