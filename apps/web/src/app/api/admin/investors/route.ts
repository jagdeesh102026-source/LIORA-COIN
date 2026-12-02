import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/server/prisma';
import { requireAdmin, validateCsrfProtection } from '@/lib/server/adminAuth';
import { CustodialAllocationLedger } from '@/lib/custody/custodialAllocationLedger';
import { AUTHORIZED_TREASURY_WALLET } from '@/lib/treasury/treasuryAccountingEngine';
import { parseTokenUnits, formatTokenWithCommas, toBaseUnitsSafe } from '@/lib/custody/tokenMath';
import {
  isFinancialExecutionPermitted,
  financialExecutionLockedResponse,
  sanitizeFinancialApiError,
  verifyTreasurySolvency,
} from '@/lib/server/financialControls';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

const allocateTokensSchema = z.object({
  userId: z.string().uuid(),
  amountTokens: z.number().positive('Token quantity must be greater than zero'),
  lockMonths: z.number().int().min(0).max(60).default(12),
  reason: z.string().min(3, 'Allocation reason required'),
  adminNotes: z.string().optional(),
});

function parseBigIntSafe(val: any): bigint {
  if (!val) return 0n;
  try {
    const s = String(val).trim();
    if (s.includes('e') || s.includes('E') || s.includes('.')) {
      const n = Number(s);
      if (!isFinite(n)) return 0n;
      const str = n.toLocaleString('fullwide', { useGrouping: false }).split('.')[0];
      return BigInt(str);
    }
    return BigInt(s);
  } catch {
    return 0n;
  }
}

function csvCell(val: unknown): string {
  const s = String(val ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * GET /api/admin/investors
 * Strictly requires server-side administrator session.
 * Returns authoritative investor accounts, verified balances, and financial stats from PostgreSQL.
 * Supports search (?q=), filtering (?status=&role=), pagination (?page=&pageSize=), and ?export=csv.
 */
export async function GET(req: NextRequest) {
  try {
    const adminCheck = await requireAdmin(req);
    if (!adminCheck.authorized) {
      return adminCheck.response!;
    }

    const { searchParams } = new URL(req.url);
    const searchQuery = (searchParams.get('q') || '').trim().toLowerCase();
    const statusFilter = (searchParams.get('status') || 'ALL').trim().toUpperCase();
    const roleFilter = (searchParams.get('role') || 'ALL').trim().toUpperCase();
    const exportFormat = (searchParams.get('export') || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '20', 10) || 20));

    const whereClause: any = {};
    if (searchQuery) {
      whereClause.OR = [
        { username: { contains: searchQuery, mode: 'insensitive' } },
        { email: { contains: searchQuery, mode: 'insensitive' } },
        { wallets: { some: { walletAddress: { contains: searchQuery, mode: 'insensitive' } } } },
      ];
    }
    if (statusFilter !== 'ALL') {
      whereClause.accountStatus = statusFilter;
    }
    if (roleFilter === 'USER' || roleFilter === 'ADMIN') {
      whereClause.role = roleFilter;
    }

    // Fetch investors from PostgreSQL
    const users = await prisma.user.findMany({
      where: Object.keys(whereClause).length > 0 ? whereClause : undefined,
      include: {
        wallets: true,
        balances: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    // Fetch all custodial allocations to cross-reference
    await CustodialAllocationLedger.initialize();
    const allAllocations = await prisma.custodialAllocation.findMany({
      include: { paymentRecord: true },
      orderBy: { createdAt: 'desc' },
    });

    // Group allocations by investorAddress
    const allocsByAddress = new Map<string, any[]>();
    for (const alloc of allAllocations) {
      const addr = alloc.investorAddress.toLowerCase();
      if (!allocsByAddress.has(addr)) {
        allocsByAddress.set(addr, []);
      }
      allocsByAddress.get(addr)!.push(alloc);
    }

    // Build rich investor objects with actual PostgreSQL ledger balances
    let totalConfirmedAllTokens = 0n;
    let totalPendingAllTokens = 0n;
    let totalConfirmedINR = 0;

    const investorList = users.map((u) => {
      // Find all allocations for this user's wallets or user-derived addresses
      const userWallets = u.wallets.map((w) => w.walletAddress.toLowerCase());
      const userDerivedAddress = '0x' + crypto.createHash('sha256').update(`liora:investor:${u.id}`).digest('hex').slice(0, 40);
      const searchAddresses = new Set([...userWallets, userDerivedAddress]);

      const userAllocs: any[] = [];
      for (const addr of searchAddresses) {
        const found = allocsByAddress.get(addr) || [];
        userAllocs.push(...found);
      }

      let confirmedTokens = 0n;
      let pendingTokens = 0n;
      let totalPaidINR = 0;

      for (const a of userAllocs) {
        const baseUnits = parseBigIntSafe(a.allocatedTokensBaseUnits);
        if (
          a.status === 'ACTIVE_CUSTODIAL_ALLOCATION' ||
          a.status === 'MATURED_AWAITING_PAYOUT' ||
          a.status === 'PAYMENT_INDEPENDENTLY_VERIFIED'
        ) {
          confirmedTokens += baseUnits;
          totalConfirmedAllTokens += baseUnits;
          totalPaidINR += Number(a.principalINR) || 0;
          totalConfirmedINR += Number(a.principalINR) || 0;
        } else if (a.status === 'PENDING_PAYMENT_VERIFICATION') {
          pendingTokens += baseUnits;
          totalPendingAllTokens += baseUnits;
        }
      }

      // Check TokenBalance table for LIORA
      const lioraBalanceRecord = u.balances.find((b) => b.tokenSymbol === 'LIORA');
      const tableBalance = lioraBalanceRecord ? Number(lioraBalanceRecord.balance) : 0;
      const lockedBalance = lioraBalanceRecord ? Number(lioraBalanceRecord.lockedBalance) : 0;
      const availableBalance = Math.max(0, tableBalance - lockedBalance);
      const ledgerTokensFormatted = formatTokenWithCommas(confirmedTokens);

      return {
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role,
        accountStatus: u.accountStatus,
        createdAt: u.createdAt,
        wallets: u.wallets.map((w) => ({
          address: w.walletAddress,
          chainId: w.chainId,
          verifiedAt: w.verifiedAt,
          isPrimary: w.isPrimary,
          isCustodialIdentity: w.signatureProof?.startsWith('registration_derived') || w.signatureProof?.startsWith('login_derived'),
        })),
        confirmedTokensBaseUnits: confirmedTokens.toString(),
        confirmedTokensFormatted: ledgerTokensFormatted,
        tableBalance,
        lockedBalance,
        availableBalance,
        availableTokensFormatted: availableBalance.toLocaleString('en-US'),
        pendingTokensBaseUnits: pendingTokens.toString(),
        pendingTokensFormatted: formatTokenWithCommas(pendingTokens),
        totalPaidINR,
        allocationsCount: userAllocs.length,
        allocations: userAllocs.map((a) => ({
          allocationId: a.allocationId,
          planId: a.planId,
          displayName: a.displayName,
          principalINR: Number(a.principalINR),
          tokensFormatted: a.allocatedTokensFormatted,
          status: a.status,
          createdAt: a.createdAt,
          paymentReference: a.paymentRecord?.paymentReference || null,
          verificationStatus: a.paymentRecord?.verificationStatus || null,
        })),
      };
    });

    const totalConfirmedFormatted = formatTokenWithCommas(totalConfirmedAllTokens);
    const totalPendingFormatted = formatTokenWithCommas(totalPendingAllTokens);

    if (exportFormat === 'csv') {
      const headers = [
        'User ID',
        'Username',
        'Email',
        'Role',
        'Account Status',
        'Registered At (UTC)',
        'Primary Wallet',
        'Confirmed LIORA',
        'Pending LIORA',
        'Available LIORA',
        'Total Paid INR',
        'Allocations Count',
      ];
      const rows = investorList.map((inv) => [
        csvCell(inv.id),
        csvCell(inv.username),
        csvCell(inv.email || ''),
        csvCell(inv.role),
        csvCell(inv.accountStatus),
        csvCell(new Date(inv.createdAt).toISOString()),
        csvCell(inv.wallets[0]?.address || ''),
        csvCell(inv.confirmedTokensFormatted),
        csvCell(inv.pendingTokensFormatted),
        csvCell(inv.availableTokensFormatted),
        csvCell(inv.totalPaidINR),
        csvCell(inv.allocationsCount),
      ].join(','));

      const csvBody = [headers.map(csvCell).join(','), ...rows].join('\r\n');
      return new NextResponse(csvBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="liora-investors-readonly.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    const totalCount = investorList.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const safePage = Math.min(page, totalPages);
    const paginatedInvestors = investorList.slice((safePage - 1) * pageSize, safePage * pageSize);

    return NextResponse.json({
      success: true,
      stats: {
        totalInvestors: totalCount,
        totalConfirmedAllocatedTokens: totalConfirmedFormatted,
        totalPendingTokens: totalPendingFormatted,
        totalCollectedINR: totalConfirmedINR,
      },
      pagination: {
        page: safePage,
        pageSize,
        totalCount,
        totalPages,
      },
      investors: paginatedInvestors,
    });
  } catch (err: any) {
    const sanitized = sanitizeFinancialApiError(err, 'Failed to retrieve investor directory.');
    return NextResponse.json(sanitized.response, { status: sanitized.status });
  }
}

/**
 * POST /api/admin/investors
 * Administrative Token Allocation & Auditable Balance Correction.
 * Strictly requires server-side admin role and CSRF validation.
 */
export async function POST(req: NextRequest) {
  try {
    const csrfCheck = validateCsrfProtection(req);
    if (!csrfCheck.valid) {
      return NextResponse.json({ success: false, error: 'CSRF_REJECTED', message: csrfCheck.reason }, { status: 403 });
    }

    const adminCheck = await requireAdmin(req);
    if (!adminCheck.authorized) {
      return adminCheck.response!;
    }

    if (!isFinancialExecutionPermitted('ADMIN_TOKEN_ALLOCATION')) {
      return financialExecutionLockedResponse('ADMIN_TOKEN_ALLOCATION');
    }

    const body = await req.json();
    const parsed = allocateTokensSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'VALIDATION_FAILED', details: parsed.error.issues },
        { status: 400 }
      );
    }

    const { userId, amountTokens, lockMonths, reason, adminNotes } = parsed.data;
    const adminActor = adminCheck.user?.username || 'authorized_admin';

    // Verify target user exists
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { wallets: true },
    });

    if (!user) {
      return NextResponse.json({ success: false, error: 'USER_NOT_FOUND', message: 'Target investor does not exist.' }, { status: 404 });
    }

    const now = new Date();
    const targetAddress = user.wallets[0]?.walletAddress;
    if (!targetAddress) {
      return NextResponse.json(
        { success: false, error: 'NO_LINKED_WALLET', message: 'Target investor does not have a linked wallet address.' },
        { status: 400 }
      );
    }
    const tokenAmountBaseUnits = parseTokenUnits(amountTokens);

    // Fail-Closed Treasury Solvency Pre-check
    const currentTreasury = await prisma.custodialTreasurySnapshot.findUnique({
      where: { treasuryAddress: AUTHORIZED_TREASURY_WALLET.toLowerCase() },
    });

    verifyTreasurySolvency(currentTreasury, tokenAmountBaseUnits, AUTHORIZED_TREASURY_WALLET);

    // Execute atomic transaction in PostgreSQL with transactional concurrency lock
    const result = await prisma.$transaction(async (tx) => {
      // 1. Re-check Treasury Solvency within transaction lock
      const snapshot = await tx.custodialTreasurySnapshot.findUnique({
        where: { treasuryAddress: AUTHORIZED_TREASURY_WALLET.toLowerCase() },
      });

      if (!snapshot || !snapshot.isSolvent) {
        throw new Error('TREASURY_INSOLVENT: Treasury snapshot missing or insolvent.');
      }

      const freeUnits = toBaseUnitsSafe(snapshot.unrestrictedFreeBaseUnits);
      if (tokenAmountBaseUnits > freeUnits) {
        throw new Error(`INSUFFICIENT_TREASURY_TOKENS: Treasury free balance is insufficient to allocate ${amountTokens} LIORA.`);
      }

      const reservedUnits = toBaseUnitsSafe(snapshot.reservedCustodialAllocationsBaseUnits);
      const newReserved = reservedUnits + tokenAmountBaseUnits;
      const newFree = freeUnits - tokenAmountBaseUnits;

      // 2. Atomic conditional update of Treasury Snapshot (concurrency protection)
      const updateCount = await tx.custodialTreasurySnapshot.updateMany({
        where: {
          treasuryAddress: AUTHORIZED_TREASURY_WALLET.toLowerCase(),
          unrestrictedFreeBaseUnits: { gte: tokenAmountBaseUnits.toString() },
        },
        data: {
          reservedCustodialAllocationsBaseUnits: newReserved.toString(),
          unrestrictedFreeBaseUnits: newFree.toString(),
          updatedAt: now,
        },
      });

      if (updateCount.count === 0) {
        throw new Error('CONCURRENCY_CONFLICT: Treasury free balance changed concurrently or is insufficient.');
      }

      // 3. Create Custodial Allocation
      const allocationId = `ADMIN-ALLOC-${now.getTime()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const maturesAt = new Date(now.getTime() + lockMonths * 30 * 24 * 60 * 60 * 1000);
      const isLocked = lockMonths > 0;

      const allocation = await tx.custodialAllocation.create({
        data: {
          allocationId,
          investorAddress: targetAddress.toLowerCase(),
          investorName: user.username,
          planId: 'ADMIN_MANUAL_ALLOCATION',
          tierNumber: 'ADMIN',
          displayName: `Administrative Allocation: ${reason}`,
          principalINR: 0,
          principalUSD: 0,
          contractualSettlementINR: 0,
          multiplierFactor: 1.0,
          lockDurationMonths: lockMonths,
          settlementPayoutMonth: lockMonths,
          allocationPriceINR: '0.20',
          allocatedTokensFormatted: formatTokenWithCommas(tokenAmountBaseUnits),
          allocatedTokensBaseUnits: tokenAmountBaseUnits.toString(),
          status: 'ACTIVE_CUSTODIAL_ALLOCATION',
          custodyModel: 'COMPANY_CONTROLLED_CUSTODY_OPTION_A',
          custodyHoldingAddress: AUTHORIZED_TREASURY_WALLET.toLowerCase(),
          isInvestorTransferable: false,
          isInvestorWithdrawable: !isLocked,
          isCustodialAllocation: true,
          createdAt: now,
          activatedAt: now,
          maturesAt,
        },
      });

      // 4. Update TokenBalance for user in PostgreSQL with synchronized base units
      const existingBalance = await tx.tokenBalance.findFirst({
        where: { userId: user.id, tokenSymbol: 'LIORA' },
      });

      const lockedDeltaUnits = isLocked ? tokenAmountBaseUnits : 0n;
      const lockedDeltaTokens = isLocked ? amountTokens : 0;

      if (existingBalance) {
        const curBaseUnits = toBaseUnitsSafe(existingBalance.balanceBaseUnits);
        const updatedUnits = curBaseUnits + tokenAmountBaseUnits;
        const curLockedUnits = toBaseUnitsSafe(existingBalance.lockedBaseUnits);
        const updatedLockedUnits = curLockedUnits + lockedDeltaUnits;

        await tx.tokenBalance.update({
          where: { id: existingBalance.id },
          data: {
            balance: Number(existingBalance.balance) + amountTokens,
            balanceRaw: updatedUnits.toString(),
            balanceBaseUnits: updatedUnits.toString(),
            lockedBalance: Number(existingBalance.lockedBalance) + lockedDeltaTokens,
            lockedBaseUnits: updatedLockedUnits.toString(),
            updatedAt: now,
          },
        });
      } else {
        await tx.tokenBalance.create({
          data: {
            userId: user.id,
            tokenSymbol: 'LIORA',
            balance: amountTokens,
            balanceRaw: tokenAmountBaseUnits.toString(),
            balanceBaseUnits: tokenAmountBaseUnits.toString(),
            lockedBalance: lockedDeltaTokens,
            lockedBaseUnits: lockedDeltaUnits.toString(),
            isDemoBalance: false,
          },
        });
      }

      // 5. Create immutable Audit Log
      await tx.auditLog.create({
        data: {
          actorId: adminCheck.user?.id || null,
          action: 'ADMIN_MANUAL_TOKEN_ALLOCATION',
          entity: 'CustodialAllocation',
          entityId: allocationId,
          metadata: {
            targetUserId: user.id,
            targetUsername: user.username,
            amountTokens,
            amountBaseUnits: tokenAmountBaseUnits.toString(),
            lockMonths,
            reason,
            adminNotes: adminNotes || null,
            adminActor,
          },
        },
      });

      return allocation;
    });

    return NextResponse.json({
      success: true,
      message: `Successfully allocated ${amountTokens.toLocaleString('en-US')} LIORA to investor ${user.username}.`,
      allocation: {
        allocationId: result.allocationId,
        investor: user.username,
        amountTokens,
        status: result.status,
      },
    });
  } catch (err: any) {
    const sanitized = sanitizeFinancialApiError(err, 'Failed to complete administrative allocation.');
    return NextResponse.json(sanitized.response, { status: sanitized.status });
  }
}
