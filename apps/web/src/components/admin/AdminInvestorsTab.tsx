'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Users,
  Search,
  Coins,
  CheckCircle,
  Clock,
  CreditCard,
  PlusCircle,
  RefreshCcw,
  AlertCircle,
  Wallet,
  ShieldCheck,
  Eye,
  X
} from 'lucide-react';

interface InvestorAllocationBrief {
  allocationId: string;
  planId: string;
  displayName: string;
  principalINR: number;
  tokensFormatted: string;
  status: string;
  createdAt: string;
  paymentReference: string | null;
  verificationStatus: string | null;
}

interface InvestorRecord {
  id: string;
  username: string;
  email: string | null;
  role: string;
  accountStatus: string;
  createdAt: string;
  wallets: Array<{
    address: string;
    chainId: number;
    verifiedAt: string;
    isPrimary: boolean;
    isCustodialIdentity?: boolean;
  }>;
  confirmedTokensFormatted: string;
  tableBalance: number;
  lockedBalance?: number;
  availableBalance?: number;
  availableTokensFormatted?: string;
  pendingTokensFormatted: string;
  totalPaidINR: number;
  allocationsCount: number;
  allocations: InvestorAllocationBrief[];
}

interface AdminInvestorsStats {
  totalInvestors: number;
  totalConfirmedAllocatedTokens: string;
  totalPendingTokens: string;
  totalCollectedINR: number;
}

export function AdminInvestorsTab() {
  const [investors, setInvestors] = useState<InvestorRecord[]>([]);
  const [stats, setStats] = useState<AdminInvestorsStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Allocation Modal State
  const [allocateModalUser, setAllocateModalUser] = useState<InvestorRecord | null>(null);
  const [allocateAmount, setAllocateAmount] = useState<string>('50000');
  const [allocateLockMonths, setAllocateLockMonths] = useState<number>(12);
  const [allocateReason, setAllocateReason] = useState<string>('Verified Bank Wire / Manual Allocation');
  const [allocateNotes, setAllocateNotes] = useState<string>('');
  const [isAllocating, setIsAllocating] = useState(false);

  // Details Modal State
  const [viewDetailsUser, setViewDetailsUser] = useState<InvestorRecord | null>(null);

  const fetchInvestors = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const qParam = searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : '';
      const res = await fetch(`/api/admin/investors${qParam}`, {
        credentials: 'include',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setInvestors(data.investors || []);
        setStats(data.stats || null);
      } else {
        setError(data.message || data.error || 'Failed to fetch investors');
      }
    } catch (err: any) {
      setError(`Network error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  }, [searchQuery]);

  useEffect(() => {
    fetchInvestors();
  }, [fetchInvestors]);

  const handleAllocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocateModalUser) return;

    const numAmount = parseFloat(allocateAmount);
    if (!numAmount || numAmount <= 0) {
      setError('Please enter a valid positive token quantity.');
      return;
    }

    setIsAllocating(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/admin/investors', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({
          userId: allocateModalUser.id,
          amountTokens: numAmount,
          lockMonths: allocateLockMonths,
          reason: allocateReason.trim(),
          adminNotes: allocateNotes.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setSuccessMsg(data.message || `Successfully allocated ${numAmount.toLocaleString()} LIORA to ${allocateModalUser.username}.`);
        setAllocateModalUser(null);
        setAllocateAmount('50000');
        setAllocateNotes('');
        fetchInvestors();
      } else {
        setError(data.message || data.error || 'Allocation failed');
      }
    } catch (err: any) {
      setError(`Allocation failed: ${err.message}`);
    } finally {
      setIsAllocating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-400" />
            <h2 className="text-xl font-extrabold text-white">Registered Investors &amp; Balance Management</h2>
          </div>
          <p className="text-xs text-secondary mt-1">
            Authoritative investor directory, verified LIORA balances, and controlled administrative token allocation.
          </p>
        </div>

        <button
          onClick={fetchInvestors}
          disabled={isLoading}
          className="px-4 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs font-bold text-white hover:border-[var(--brand-accent)] flex items-center gap-2 self-start md:self-auto cursor-pointer transition-colors"
        >
          <RefreshCcw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Investors</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
          <div className="text-xs text-secondary font-medium">Registered Investors</div>
          <div className="text-2xl font-black text-white mt-1">{stats?.totalInvestors || investors.length}</div>
          <div className="text-[10px] text-slate-400 mt-0.5">PostgreSQL accounts</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-emerald-500/30">
          <div className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Confirmed Allocations</span>
          </div>
          <div className="text-2xl font-black text-emerald-400 mt-1">
            {stats?.totalConfirmedAllocatedTokens || '0'}
          </div>
          <div className="text-[10px] text-emerald-400/80 mt-0.5">LIORA Tokens</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-amber-500/30">
          <div className="text-xs text-amber-400 font-medium flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Pending Allocation</span>
          </div>
          <div className="text-2xl font-black text-amber-400 mt-1">
            {stats?.totalPendingTokens || '0'}
          </div>
          <div className="text-[10px] text-amber-400/80 mt-0.5">LIORA Tokens</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-blue-500/30">
          <div className="text-xs text-blue-400 font-medium flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5" />
            <span>Total Collected Funds</span>
          </div>
          <div className="text-2xl font-black text-white mt-1" suppressHydrationWarning>
            ₹{(stats?.totalCollectedINR || 0).toLocaleString()}
          </div>
          <div className="text-[10px] text-blue-300/80 mt-0.5">Verified Fiat / IMPS</div>
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/40 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {successMsg && (
        <div className="p-4 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Search Input */}
      <div className="relative max-w-md">
        <Search className="w-4 h-4 text-secondary absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          placeholder="Search by username, email, or wallet..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full pl-9 pr-4 py-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
        />
      </div>

      {/* Investors Table */}
      <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/50 text-secondary uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-3 px-4">Investor Account</th>
                <th className="py-3 px-4">Registration Date</th>
                <th className="py-3 px-4">Wallet / Custodial ID</th>
                <th className="py-3 px-4">Confirmed LIORA</th>
                <th className="py-3 px-4">Pending Allocations</th>
                <th className="py-3 px-4">Total Paid (INR)</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {investors.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-secondary">
                    {isLoading ? 'Loading registered investors...' : 'No investors found matching query.'}
                  </td>
                </tr>
              ) : (
                investors.map((inv) => (
                  <tr key={inv.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-white flex items-center gap-1.5">
                        <span>{inv.username}</span>
                        {inv.role === 'ADMIN' && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] bg-amber-400 text-black font-extrabold">ADMIN</span>
                        )}
                      </div>
                      <div className="text-[11px] text-secondary">{inv.email || 'No email provided'}</div>
                    </td>
                    <td className="py-3.5 px-4 text-secondary">
                      {new Date(inv.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3.5 px-4">
                      {inv.wallets.length > 0 ? (
                        <div>
                          <div className="font-mono text-[11px] text-slate-300 truncate max-w-[140px]" title={inv.wallets[0].address}>
                            {inv.wallets[0].address.slice(0, 6)}...{inv.wallets[0].address.slice(-4)}
                          </div>
                          {inv.wallets[0].isCustodialIdentity ? (
                            <span className="text-[9px] text-amber-400">Custodial ID</span>
                          ) : (
                            <span className="text-[9px] text-emerald-400">Verified Web3</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-secondary italic text-[11px]">No wallet</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="font-mono font-bold text-emerald-400 text-xs">
                        {inv.confirmedTokensFormatted} LIORA
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      {inv.pendingTokensFormatted !== '0' ? (
                        <span className="font-mono font-bold text-amber-400 text-xs">
                          {inv.pendingTokensFormatted} LIORA
                        </span>
                      ) : (
                        <span className="text-secondary text-[11px]">None</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-white" suppressHydrationWarning>
                      ₹{inv.totalPaidINR.toLocaleString()}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setViewDetailsUser(inv)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-secondary hover:text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                          title="View investor history"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Details</span>
                        </button>
                        <button
                          onClick={() => setAllocateModalUser(inv)}
                          className="px-2.5 py-1 rounded-lg bg-blue-600/20 text-blue-300 border border-blue-500/40 hover:bg-blue-600/30 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                          title="Allocate tokens to investor"
                        >
                          <PlusCircle className="w-3 h-3" />
                          <span>Allocate</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Allocate Tokens Modal */}
      {allocateModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-md p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <Coins className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-bold text-white">
                  Allocate LIORA Tokens
                </h3>
              </div>
              <button
                onClick={() => setAllocateModalUser(null)}
                className="text-secondary hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-secondary">
              Allocate tokens to <strong className="text-white">{allocateModalUser.username}</strong> ({allocateModalUser.email || 'No email'}).
              Tokens will be reserved from treasury and credited to the investor&apos;s authoritative PostgreSQL balance.
            </p>

            <form onSubmit={handleAllocateSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Token Quantity (LIORA)
                </label>
                <input
                  type="number"
                  step="any"
                  min="1"
                  required
                  value={allocateAmount}
                  onChange={(e) => setAllocateAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white focus:outline-none focus:border-[var(--brand-accent)] font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Vesting / Lock Duration
                </label>
                <select
                  value={allocateLockMonths}
                  onChange={(e) => setAllocateLockMonths(parseInt(e.target.value, 10))}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white focus:outline-none focus:border-[var(--brand-accent)]"
                >
                  <option value={0}>0 Months (Immediately Available)</option>
                  <option value={3}>3 Months Lockup</option>
                  <option value={6}>6 Months Lockup</option>
                  <option value={12}>12 Months Lockup (Standard)</option>
                  <option value={24}>24 Months Lockup</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Allocation Reason
                </label>
                <input
                  type="text"
                  required
                  value={allocateReason}
                  onChange={(e) => setAllocateReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white focus:outline-none focus:border-[var(--brand-accent)]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Audit Notes / Bank Reference (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Verified RTGS wire receipt #REF-987654"
                  value={allocateNotes}
                  onChange={(e) => setAllocateNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white focus:outline-none focus:border-[var(--brand-accent)]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAllocateModalUser(null)}
                  disabled={isAllocating}
                  className="px-4 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs font-semibold text-secondary hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAllocating}
                  className="btn-metallic px-4 py-2 rounded-xl font-bold text-xs text-white cursor-pointer disabled:opacity-50"
                >
                  {isAllocating ? 'Allocating...' : 'Confirm Allocation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Details Modal */}
      {viewDetailsUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-2xl p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>{viewDetailsUser.username}</span>
                  <span className="text-xs text-secondary font-normal font-mono">({viewDetailsUser.id})</span>
                </h3>
                <p className="text-xs text-secondary mt-0.5">
                  Registered: {new Date(viewDetailsUser.createdAt).toLocaleString()} • Email: {viewDetailsUser.email || 'None'}
                </p>
              </div>
              <button
                onClick={() => setViewDetailsUser(null)}
                className="text-secondary hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-secondary">Confirmed Balance</div>
                <div className="text-sm font-bold text-emerald-400 font-mono mt-0.5">
                  {viewDetailsUser.confirmedTokensFormatted} LIORA
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-secondary">Pending Balance</div>
                <div className="text-sm font-bold text-amber-400 font-mono mt-0.5">
                  {viewDetailsUser.pendingTokensFormatted} LIORA
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-secondary">Total Paid</div>
                <div className="text-sm font-bold text-white font-mono mt-0.5" suppressHydrationWarning>
                  ₹{viewDetailsUser.totalPaidINR.toLocaleString()}
                </div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold text-white uppercase tracking-wider mb-2">Allocations &amp; Purchases</h4>
              {viewDetailsUser.allocations.length === 0 ? (
                <div className="py-6 text-center text-xs text-secondary">No allocation or purchase records found.</div>
              ) : (
                <div className="space-y-2">
                  {viewDetailsUser.allocations.map((alloc) => (
                    <div
                      key={alloc.allocationId}
                      className="p-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-bold text-white">{alloc.displayName}</div>
                        <div className="text-[10px] text-secondary font-mono">
                          ID: {alloc.allocationId} • {new Date(alloc.createdAt).toLocaleDateString()}
                        </div>
                        {alloc.paymentReference && (
                          <div className="text-[10px] text-amber-300 font-mono">
                            Ref: {alloc.paymentReference}
                          </div>
                        )}
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-emerald-400 font-mono">{alloc.tokensFormatted} LIORA</div>
                        <div className="text-[10px] text-secondary">₹{alloc.principalINR?.toLocaleString()}</div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[9px] font-bold mt-1 ${
                            alloc.status === 'ACTIVE_CUSTODIAL_ALLOCATION'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : alloc.status === 'PENDING_PAYMENT_VERIFICATION'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {alloc.status === 'ACTIVE_CUSTODIAL_ALLOCATION' ? 'Active' : alloc.status === 'PENDING_PAYMENT_VERIFICATION' ? 'Pending' : alloc.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
