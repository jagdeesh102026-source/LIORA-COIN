'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertCircle,
  CheckCircle,
  XCircle,
  RefreshCcw,
  Clock,
  Search,
  FileText,
  CreditCard,
  User,
  ArrowUpRight,
  Lock
} from 'lucide-react';

interface ManualPayment {
  paymentId: string;
  paymentReference: string;
  amountPaid: number;
  currency: string;
  paymentRail: string;
  verificationStatus: string;
  submittedAt: number;
  verifiedAt: number | null;
  verifyingAdmin: string | null;
  adminNotes: string | null;
}

interface CustodialAllocation {
  allocationId: string;
  investorAddress: string;
  investorName: string;
  planId: string;
  displayName: string;
  principalINR: number;
  principalUSD: number;
  allocatedTokensFormatted: string;
  status: string;
  createdAt: number;
  manualPayment?: ManualPayment | null;
}

export function AdminCustodyTab() {
  const [allocations, setAllocations] = useState<CustodialAllocation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'ACTIVE' | 'REJECTED'>('ALL');

  const fetchAllocations = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/custody/allocations?all=true', {
        credentials: 'include',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setAllocations(data.custodialAllocations || []);
      } else {
        setError(data.message || data.error || 'Failed to fetch custodial allocations');
      }
    } catch (err: any) {
      setError(`Network error: ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllocations();
  }, [fetchAllocations]);

  const filteredAllocations = allocations.filter((item) => {
    const matchesSearch =
      item.allocationId.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.investorName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      item.investorAddress.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.manualPayment?.paymentReference?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false);

    if (!matchesSearch) return false;

    if (statusFilter === 'PENDING') {
      return item.status === 'PENDING_PAYMENT_VERIFICATION';
    }
    if (statusFilter === 'ACTIVE') {
      return item.status === 'ACTIVE_CUSTODIAL_ALLOCATION';
    }
    if (statusFilter === 'REJECTED') {
      return item.status === 'REJECTED';
    }
    return true;
  });

  const pendingCount = allocations.filter((a) => a.status === 'PENDING_PAYMENT_VERIFICATION').length;
  const activeCount = allocations.filter((a) => a.status === 'ACTIVE_CUSTODIAL_ALLOCATION').length;
  const rejectedCount = allocations.filter((a) => a.status === 'REJECTED').length;

  return (
    <div className="space-y-6">
      {/* Production Financial Safety Gate Advisory */}
      <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            <strong>FINANCIAL SAFETY CONTROLS ACTIVE:</strong> Payment verification mutations, manual allocation approvals, and token releases are locked by protocol safety controls. Allocations and UTR submissions are displayed in read-only audit mode.
          </span>
        </div>
        <div className="shrink-0 flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-bold border border-emerald-500/40">
            BSC Mainnet (Chain ID 56)
          </span>
        </div>
      </div>

      {/* Header & Controls */}
      <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-amber-400" />
            <h2 className="text-xl font-extrabold text-white">Custodial Allocations &amp; UTR Payment Verification</h2>
          </div>
          <p className="text-xs text-secondary mt-1">
            Review manual bank transfers (IMPS/NEFT/RTGS) and verify UTR payment references in read-only audit mode.
          </p>

          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono text-[11px] font-bold">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              BNB Smart Chain Mainnet (56)
            </span>
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-slate-300 font-mono text-[11px]">
              Proxy: 0xE7B7...630A
            </span>
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono text-[11px]">
              <Lock className="w-3 h-3 text-amber-400" />
              Approval Controls: Locked
            </span>
          </div>
        </div>

        <button
          onClick={fetchAllocations}
          disabled={isLoading}
          className="px-4 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs font-bold text-white hover:border-[var(--brand-accent)] flex items-center gap-2 self-start md:self-auto cursor-pointer transition-colors"
        >
          <RefreshCcw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Records</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
          <div className="text-xs text-secondary font-medium">Total Allocations</div>
          <div className="text-2xl font-black text-white mt-1">{allocations.length}</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-amber-500/30">
          <div className="text-xs text-amber-400 font-medium flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Pending Review</span>
          </div>
          <div className="text-2xl font-black text-amber-400 mt-1">{pendingCount}</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-emerald-500/30">
          <div className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Active &amp; Verified</span>
          </div>
          <div className="text-2xl font-black text-emerald-400 mt-1">{activeCount}</div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-elevated)] border border-rose-500/30">
          <div className="text-xs text-rose-400 font-medium flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5" />
            <span>Rejected</span>
          </div>
          <div className="text-2xl font-black text-rose-400 mt-1">{rejectedCount}</div>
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

      {/* Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-secondary absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by ID, Investor, or UTR Reference..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
          />
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] self-start sm:self-auto">
          {(['ALL', 'PENDING', 'ACTIVE', 'REJECTED'] as const).map((filter) => (
            <button
              key={filter}
              onClick={() => setStatusFilter(filter)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                statusFilter === filter
                  ? 'bg-amber-400 text-black font-bold'
                  : 'text-secondary hover:text-white'
              }`}
            >
              {filter === 'ALL' ? 'All' : filter === 'PENDING' ? 'Pending' : filter === 'ACTIVE' ? 'Active' : 'Rejected'}
            </button>
          ))}
        </div>
      </div>

      {/* Allocations Table */}
      <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-primary)]/50 text-secondary uppercase font-semibold text-[10px] tracking-wider">
                <th className="py-3 px-4">Allocation ID</th>
                <th className="py-3 px-4">Investor</th>
                <th className="py-3 px-4">Plan / Tokens</th>
                <th className="py-3 px-4">Payment / UTR</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Approval Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredAllocations.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-secondary">
                    {isLoading ? 'Loading custodial allocations...' : 'No allocations found matching criteria.'}
                  </td>
                </tr>
              ) : (
                filteredAllocations.map((alloc) => (
                  <tr key={alloc.allocationId} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-3.5 px-4 font-mono font-bold text-white">
                      {alloc.allocationId}
                      <div className="text-[10px] font-normal text-secondary">
                        {new Date(alloc.createdAt).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-white">{alloc.investorName || 'Investor'}</div>
                      <div className="font-mono text-[10px] text-secondary truncate max-w-[140px]" title={alloc.investorAddress}>
                        {alloc.investorAddress}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-amber-400">{alloc.displayName || alloc.planId}</div>
                      <div className="text-white font-mono text-[11px]">
                        {alloc.allocatedTokensFormatted} LIORA
                      </div>
                      <div className="text-[10px] text-secondary">
                        ₹{alloc.principalINR?.toLocaleString()} (${alloc.principalUSD?.toLocaleString()})
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      {alloc.manualPayment ? (
                        <div>
                          <div className="font-mono font-bold text-white">
                            {alloc.manualPayment.paymentReference}
                          </div>
                          <div className="text-[10px] text-secondary">
                            {alloc.manualPayment.paymentRail} • ₹{alloc.manualPayment.amountPaid?.toLocaleString()}
                          </div>
                        </div>
                      ) : (
                        <span className="text-secondary italic">No payment record</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${
                          alloc.status === 'ACTIVE_CUSTODIAL_ALLOCATION'
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                            : alloc.status === 'PENDING_PAYMENT_VERIFICATION'
                            ? 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                            : alloc.status === 'REJECTED'
                            ? 'bg-rose-500/10 text-rose-400 border border-rose-500/30'
                            : 'bg-slate-500/10 text-slate-400 border border-slate-500/30'
                        }`}
                      >
                        {alloc.status === 'ACTIVE_CUSTODIAL_ALLOCATION' && <CheckCircle className="w-3 h-3" />}
                        {alloc.status === 'PENDING_PAYMENT_VERIFICATION' && <Clock className="w-3 h-3" />}
                        {alloc.status === 'REJECTED' && <XCircle className="w-3 h-3" />}
                        {alloc.status === 'ACTIVE_CUSTODIAL_ALLOCATION'
                          ? 'Active'
                          : alloc.status === 'PENDING_PAYMENT_VERIFICATION'
                          ? 'Pending Review'
                          : alloc.status === 'REJECTED'
                          ? 'Rejected'
                          : alloc.status}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      {alloc.status === 'PENDING_PAYMENT_VERIFICATION' ? (
                        <div className="flex items-center justify-end gap-1.5" title="Financial execution and payment verification mutations are disabled under production safety controls.">
                          <button
                            type="button"
                            disabled
                            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-400 border border-slate-700/60 font-bold text-[11px] cursor-not-allowed opacity-60 flex items-center gap-1"
                          >
                            <Lock className="w-3 h-3 text-amber-400" />
                            <span>Verify &amp; Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled
                            className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-400 border border-slate-700/60 font-bold text-[11px] cursor-not-allowed opacity-60 flex items-center gap-1"
                          >
                            <Lock className="w-3 h-3 text-amber-400" />
                            <span>Reject</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[10px] text-secondary font-medium">Verified (Audited)</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
