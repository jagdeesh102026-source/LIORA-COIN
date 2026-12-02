'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ProfessionalMarketChart } from '../../components/exchange/ProfessionalMarketChart';
import { MobniqExchangeCard } from '../../components/exchange/MobniqExchangeCard';
import { MarketTicker } from '../../components/exchange/MarketTicker';
import { SecurityTrustSection } from '../../components/exchange/SecurityTrustSection';
import { FaqSection } from '../../components/exchange/FaqSection';
import { useWeb3Wallet } from '../../hooks/useWeb3Wallet';
import { useDemoStore } from '../../lib/demo/useDemoStore';
import {
  ArrowRight,
  ShieldCheck,
  Layers,
  Repeat,
  ExternalLink,
  CheckCircle2,
  Lock,
  Zap,
  Users,
  Sparkles,
  Award,
  Wallet,
  ArrowDownUp,
  PlusCircle,
  TrendingUp,
  Info
} from 'lucide-react';

export default function ExchangeLandingPage() {
  const { isConnected, address, chainName } = useWeb3Wallet();
  const { activeUser, tokens } = useDemoStore();
  const [tradeTab, setTradeTab] = useState<'SWAP' | 'BUY' | 'SELL'>('SWAP');

  const lioraToken = tokens.find((t) => t.symbol === 'LIORA');
  const bnbToken = tokens.find((t) => t.symbol === 'BNB');
  const usdtToken = tokens.find((t) => t.symbol === 'USDT');

  return (
    <div className="space-y-12 sm:space-y-16 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      {/* 1. EXCHANGE PAGE HEADING */}
      <section className="space-y-4 text-center lg:text-left">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-[var(--border-prominent)] bg-[var(--bg-elevated)] text-xs text-secondary shadow-sm">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Decentralized Exchange: <strong>BNB Smart Chain (BEP-20)</strong></span>
              {isConnected && (
                <span className="pl-2 border-l border-[var(--border-subtle)] text-[var(--brand-accent)] font-medium">
                  {chainName || 'Chain ID 56'}
                </span>
              )}
            </div>

            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold text-white tracking-tight leading-tight">
              Liora Coin <span className="text-gradient-blue">Exchange &amp; Markets</span>
            </h1>
            <p className="text-sm sm:text-base text-secondary max-w-2xl leading-relaxed">
              Real-time decentralized market depth, verified company token liquidity, and automated PancakeSwap swap routing on BNB Smart Chain.
            </p>
          </div>

          {/* Quick Stats / Status Pills */}
          <div className="flex flex-wrap items-center justify-center lg:justify-end gap-2.5 text-xs font-semibold">
            <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>0% Transfer Tax</span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--brand-accent)]" />
              <span>3-Tier Rewards (5%/3%/1%)</span>
            </div>
            <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-400" />
              <span>Non-Custodial</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. PROMINENT MARKET GRAPH & ASSET OVERVIEW (Order items 2, 3, 4, 5) */}
      <section className="space-y-4">
        <ProfessionalMarketChart />
      </section>

      {/* 3. TRANSACTION SECTIONS: BUY LIORA, SELL LIORA & SWAP OPTIONS (Order item 6) */}
      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-[var(--border-subtle)]">
          <div>
            <h2 className="text-xl font-bold text-white">Execute Trading &amp; Allocations</h2>
            <p className="text-xs text-secondary">
              Select non-custodial DEX swapping, direct pre-launch purchase, or custodial token redemption.
            </p>
          </div>

          {/* Trade Option Switcher */}
          <div className="flex items-center p-1 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] self-start sm:self-auto">
            <button
              onClick={() => setTradeTab('SWAP')}
              className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                tradeTab === 'SWAP'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-secondary hover:text-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Swap Terminal</span>
            </button>

            <button
              onClick={() => setTradeTab('BUY')}
              className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                tradeTab === 'BUY'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'text-secondary hover:text-white'
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Buy LIORA</span>
            </button>

            <button
              onClick={() => setTradeTab('SELL')}
              className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                tradeTab === 'SELL'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'text-secondary hover:text-white'
              }`}
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
              <span>Sell / Redeem</span>
            </button>
          </div>
        </div>

        {/* Tab Content Display */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Main Action Card (7 cols) */}
          <div className="lg:col-span-7">
            {tradeTab === 'SWAP' && (
              <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-xl space-y-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <h3 className="text-base font-extrabold text-white">DEX Swap Terminal</h3>
                    <p className="text-xs text-secondary">Non-custodial token swapping on BNB Smart Chain</p>
                  </div>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 font-semibold border border-blue-500/30">
                    PancakeSwap v2 / v3
                  </span>
                </div>
                <MobniqExchangeCard compact />
              </div>
            )}

            {tradeTab === 'BUY' && (
              <div className="p-6 sm:p-8 rounded-3xl bg-[var(--bg-elevated)] border border-emerald-500/30 shadow-xl space-y-6">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-xl">
                    <PlusCircle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-white">Primary LIORA Pre-Launch Offering</h3>
                    <p className="text-xs text-secondary">Verified Company Custodial Allocation • 100% Backed by Treasury Vault</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs">
                  <div>
                    <span className="text-secondary font-medium">Approved Benchmark Price:</span>
                    <div className="text-base font-extrabold text-white mt-0.5">₹0.2000 INR / $0.00236 USD</div>
                  </div>
                  <div>
                    <span className="text-secondary font-medium">Allocation Network:</span>
                    <div className="text-base font-extrabold text-emerald-400 mt-0.5">BNB Smart Chain (BEP-20)</div>
                  </div>
                  <div>
                    <span className="text-secondary font-medium">Payment Settlement:</span>
                    <div className="text-xs font-semibold text-slate-300 mt-0.5">Bank IMPS / RTGS (Manual Verification)</div>
                  </div>
                  <div>
                    <span className="text-secondary font-medium">Custody Model:</span>
                    <div className="text-xs font-semibold text-amber-300 mt-0.5">Option A: PostgreSQL Ledger Protected</div>
                  </div>
                </div>

                <div className="space-y-3">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Purchase requests are submitted securely through the investor portal. Each request generates unique bank payment instructions and enters verification upon reference submission.
                  </p>
                  <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                    <Link
                      href="/buy"
                      className="w-full sm:w-auto px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/25 transition-all"
                    >
                      <PlusCircle className="w-4 h-4" />
                      <span>Open Dedicated Buy LIORA Portal</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      href="/dashboard"
                      className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] hover:text-white text-secondary font-bold text-xs flex items-center justify-center gap-1.5 transition-all"
                    >
                      <Wallet className="w-3.5 h-3.5 text-blue-400" />
                      <span>Investor Dashboard</span>
                    </Link>
                  </div>
                </div>
              </div>
            )}

            {tradeTab === 'SELL' && (
              <div className="p-6 sm:p-8 rounded-3xl bg-[var(--bg-elevated)] border border-amber-500/30 shadow-xl space-y-6">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center font-bold text-xl">
                    <ArrowDownUp className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-extrabold text-white">Sell / Redeem LIORA Allocation</h3>
                    <p className="text-xs text-secondary">Two-step reservation accounting with direct bank settlement</p>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                    <span className="text-secondary font-medium">Redemption Mode:</span>
                    <span className="text-amber-300 font-bold">Custodial Sell Request Workflow</span>
                  </div>
                  <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                    <span className="text-secondary font-medium">Accounting Principle:</span>
                    <span className="text-slate-300 font-medium">Reserved without deducting total until payout</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-secondary font-medium">Available for Redemption:</span>
                    <span className="text-emerald-400 font-bold font-mono">
                      {lioraToken ? `${lioraToken.userBalance.toLocaleString()} LIORA` : '0 LIORA'}
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Investors can submit sell requests from their verified balance. Payouts are reviewed and disbursed by treasury administrators directly to the investor&apos;s registered bank account.
                  </p>
                  <div className="pt-2">
                    <Link
                      href="/dashboard"
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white font-bold text-xs shadow-lg shadow-amber-500/25 transition-all"
                    >
                      <ArrowDownUp className="w-4 h-4" />
                      <span>Submit Sell Request via Dashboard</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Investor Holdings & Protocol Overview (Order item 7 - 5 cols) */}
          <div className="lg:col-span-5 space-y-6">
            {/* Holdings Card */}
            <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-xl space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-extrabold text-white">Your Asset Balances</h3>
                </div>
                {activeUser ? (
                  <span className="text-[11px] font-mono text-[var(--brand-accent)]">@{activeUser.username}</span>
                ) : (
                  <Link href="/auth" className="text-[11px] text-[var(--brand-accent)] hover:underline font-bold">
                    Sign In
                  </Link>
                )}
              </div>

              <div className="space-y-3">
                {/* LIORA Holdings */}
                <div className="p-3.5 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <img src="/assets/liora-logo-128.png" alt="LIORA" className="w-7 h-7 rounded-full object-contain" />
                    <div>
                      <div className="text-xs font-bold text-white">LIORA COIN</div>
                      <div className="text-[10px] text-secondary">Custodial Allocation</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-extrabold text-white font-mono">
                      {lioraToken?.userBalance.toLocaleString() || '0'}
                    </div>
                    <div className="text-[10px] text-emerald-400 font-medium">Verified Backed</div>
                  </div>
                </div>

                {/* BNB Holdings */}
                <div className="p-3.5 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-full bg-amber-400/20 text-amber-300 font-bold text-xs flex items-center justify-center">
                      🟡
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white">BNB (Gas Asset)</div>
                      <div className="text-[10px] text-secondary">Connected Web3 Wallet</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-extrabold text-white font-mono">
                      {bnbToken?.userBalance.toFixed(4) || '0.0000'}
                    </div>
                    <div className="text-[10px] text-slate-400">BNB</div>
                  </div>
                </div>

                {/* USDT Holdings */}
                <div className="p-3.5 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-xs flex items-center justify-center">
                      ₮
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white">Tether USDT</div>
                      <div className="text-[10px] text-secondary">BEP-20 Stablecoin</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-extrabold text-white font-mono">
                      {usdtToken?.userBalance.toLocaleString() || '0.00'}
                    </div>
                    <div className="text-[10px] text-slate-400">USDT</div>
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <Link
                  href="/dashboard"
                  className="w-full py-2.5 px-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] hover:text-white text-secondary font-bold text-xs flex items-center justify-center gap-2 transition-all"
                >
                  <span>View Full Investor Portfolio</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>

            {/* Protocol Security Highlights Card */}
            <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3">
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">Protocol Security Standards</h4>
              <div className="space-y-2 text-xs text-secondary">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span><strong>Zero Private Key Custody:</strong> DEX trades execute directly against smart contracts without intermediaries.</span>
                </div>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span><strong>Verified Mainnet Contracts:</strong> Live and audited on BNB Smart Chain (BEP-20, Chain ID 56).</span>
                </div>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span><strong>Automated Referral Settlement:</strong> Dual-currency rewards across 3 upline tiers.</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. BENCHMARK RATE TICKER */}
      <MarketTicker />

      {/* 5. HOW IT WORKS GUIDE */}
      <section className="space-y-6">
        <div className="text-center max-w-2xl mx-auto space-y-2">
          <h2 className="text-xs uppercase font-extrabold tracking-[0.2em] text-[var(--brand-accent)]">
            Seamless Onboarding
          </h2>
          <h3 className="text-2xl sm:text-3xl font-extrabold text-white">How Liora Coin Exchange Operates</h3>
          <p className="text-secondary text-xs sm:text-sm">
            Experience non-custodial crypto swapping and multi-tier rewards in three simple steps.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 relative overflow-hidden">
            <div className="w-10 h-10 rounded-2xl bg-blue-500/15 text-[var(--brand-accent)] font-extrabold text-sm flex items-center justify-center">
              01
            </div>
            <h4 className="text-lg font-bold text-white">Connect External Wallet</h4>
            <p className="text-xs text-secondary leading-relaxed">
              Connect MetaMask, Trust Wallet, or any Web3 wallet. Link your account optionally to access your multi-tier referral tree.
            </p>
          </div>

          <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 relative overflow-hidden">
            <div className="w-10 h-10 rounded-2xl bg-purple-500/15 text-purple-300 font-extrabold text-sm flex items-center justify-center">
              02
            </div>
            <h4 className="text-lg font-bold text-white">Execute Non-Custodial Swap</h4>
            <p className="text-xs text-secondary leading-relaxed">
              Select tokens, review slippage tolerance, and execute. Orders route automatically through PancakeSwap liquidity on BNB Smart Chain.
            </p>
          </div>

          <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 relative overflow-hidden">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-300 font-extrabold text-sm flex items-center justify-center">
              03
            </div>
            <h4 className="text-lg font-bold text-white">Earn Multi-Tier Commissions</h4>
            <p className="text-xs text-secondary leading-relaxed">
              Share your link to earn continuous commissions across 3 upline levels in both LIORA and USDT, claimable anytime directly to your wallet.
            </p>
          </div>
        </div>
      </section>

      {/* 6. SECURITY & NON-CUSTODIAL ASSURANCE */}
      <SecurityTrustSection />

      {/* 7. FREQUENTLY ASKED QUESTIONS */}
      <FaqSection />
    </div>
  );
}
