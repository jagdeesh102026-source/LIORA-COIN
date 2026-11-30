'use client';

import React, { useState } from 'react';
import { useDemoStore } from '../../lib/demo/useDemoStore';
import { PREVIEW_CONFIG } from '../../config/previewConfig';
import { PrelaunchAdminTab } from '../../components/prelaunch/PrelaunchAdminTab';
import { AdminSettlementConsole } from '../../components/settlement/AdminSettlementConsole';
import { AdminCustodyTab } from '../../components/admin/AdminCustodyTab';
import { AdminInvestorsTab } from '../../components/admin/AdminInvestorsTab';
import {
  ShieldAlert,
  Settings,
  Users,
  Coins,
  TrendingUp,
  Lock,
  Unlock,
  Sparkles,
  Check,
  AlertTriangle,
  RefreshCcw,
  Sliders,
  QrCode,
  Key,
  Copy,
  Download,
  ShieldCheck,
  ArrowLeft,
  Clock
} from 'lucide-react';

type AdminAuthFlow = 'LOGIN' | 'MFA_CHALLENGE' | 'MFA_ENROLL' | 'SHOW_RECOVERY_CODES' | 'MFA_RECOVERY';

export default function AdminPage() {
  const {
    platformStats,
    adminConfig,
    updateAdminConfig,
    allTransactions,
    allCommissions,
    resetToDefaults
  } = useDemoStore();

  const [isUnlocked, setIsUnlocked] = useState(false);
  const [adminUser, setAdminUser] = useState<{ id: string; username: string; role: string } | null>(null);
  const [authFlow, setAuthFlow] = useState<AdminAuthFlow>('LOGIN');

  // Input states
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mfaToken, setMfaToken] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');

  // Enrollment states
  const [enrollData, setEnrollData] = useState<{
    secret: string;
    uri: string;
    qrDataUrl: string;
    expiresAt: string;
  } | null>(null);
  const [enrollToken, setEnrollToken] = useState('');
  const [copiedKey, setCopiedKey] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [savedCodesConfirmed, setSavedCodesConfirmed] = useState(false);
  const [copiedAllCodes, setCopiedAllCodes] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Configuration edit state
  const [l1, setL1] = useState(adminConfig.level1Percent);
  const [l2, setL2] = useState(adminConfig.level2Percent);
  const [l3, setL3] = useState(adminConfig.level3Percent);
  const [minSwap, setMinSwap] = useState(adminConfig.minSwapForCommissionUsd);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Admin Tab State: Investors, Custody, Pre-Launch Pricing, Trading Bot, Exchange, or Settlements
  const [adminTab, setAdminTab] = useState<'INVESTORS' | 'CUSTODY' | 'PRELAUNCH' | 'TRADING_BOT' | 'EXCHANGE' | 'SETTLEMENTS'>('INVESTORS');
  const [botSubscribers, setBotSubscribers] = useState<any[]>([]);
  const [botTrials, setBotTrials] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [targetRevokeUserId, setTargetRevokeUserId] = useState('');
  const [revokeReason, setRevokeReason] = useState('Terms of service violation');
  const [revokeMessage, setRevokeMessage] = useState<string | null>(null);

  // Check active server-side administrator session on initial load
  React.useEffect(() => {
    const verifySession = async () => {
      try {
        const res = await fetch('/api/auth/session');
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user?.role === 'ADMIN') {
            if (data.session?.isMfaVerified && data.session?.sessionType === 'ADMIN_MFA_VERIFIED') {
              setIsUnlocked(true);
              setAdminUser(data.user);
            } else if (data.session?.sessionType === 'ADMIN_ENROLLMENT') {
              fetchEnrollmentDetails();
            }
          }
        }
      } catch { }
    };
    verifySession();
  }, []);

  const fetchEnrollmentDetails = async () => {
    try {
      const res = await fetch('/api/auth/mfa');
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.secret) {
          setEnrollData({
            secret: data.secret,
            uri: data.uri,
            qrDataUrl: data.qrDataUrl,
            expiresAt: data.expiresAt,
          });
          setAuthFlow('MFA_ENROLL');
        }
      }
    } catch { }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          mfaToken: authFlow === 'MFA_CHALLENGE' ? mfaToken : undefined,
          recoveryCode: authFlow === 'MFA_RECOVERY' ? recoveryCode : undefined,
        }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        if (data.mfaEnrollmentRequired) {
          setEnrollData({
            secret: data.secret,
            uri: data.uri,
            qrDataUrl: data.qrDataUrl,
            expiresAt: data.expiresAt,
          });
          setAuthFlow('MFA_ENROLL');
          setErrorMsg(null);
        } else {
          setIsUnlocked(true);
          setAdminUser(data.user);
          setErrorMsg(null);
          setPassword('');
          setMfaToken('');
          setRecoveryCode('');
        }
      } else if (data.mfaRequired) {
        setAuthFlow('MFA_CHALLENGE');
        setErrorMsg(null);
      } else {
        setErrorMsg(data.message || data.error || 'Authentication failed. Please verify credentials.');
      }
    } catch (err: any) {
      setErrorMsg(`Authentication error: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: enrollToken }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setRecoveryCodes(data.recoveryCodes || []);
        setAuthFlow('SHOW_RECOVERY_CODES');
        setErrorMsg(null);
      } else {
        setErrorMsg(data.message || data.error || 'Failed to verify code. Please check and retry.');
      }
    } catch (err: any) {
      setErrorMsg(`Enrollment verification error: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmergencyRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/auth/mfa/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          recoveryCode,
        }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setIsUnlocked(true);
        setAdminUser(data.user);
        setErrorMsg(null);
        setPassword('');
        setRecoveryCode('');
      } else {
        setErrorMsg(data.message || data.error || 'Failed to authenticate with recovery code.');
      }
    } catch (err: any) {
      setErrorMsg(`Recovery error: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdminLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch { }
    setIsUnlocked(false);
    setAdminUser(null);
    setAuthFlow('LOGIN');
    setPassword('');
    setMfaToken('');
    setRecoveryCode('');
    setEnrollToken('');
    setEnrollData(null);
  };

  const downloadRecoveryCodes = () => {
    const text = [
      '================================================================',
      'LIORA COIN — ADMINISTRATOR EMERGENCY RECOVERY CODES',
      `Account: ${username || adminUser?.username || 'admin'}`,
      `Generated: ${new Date().toUTCString()}`,
      '================================================================',
      'IMPORTANT:',
      '- Each recovery code can be used ONLY ONCE.',
      '- Store this file in an encrypted offline vault or physical safe.',
      '- Never share these codes or store them on unencrypted shared drives.',
      '================================================================',
      '',
      ...recoveryCodes.map((code, idx) => `[${idx + 1}] ${code}`),
      '',
      '================================================================',
    ].join('\n');

    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `liora-admin-recovery-codes-${Date.now()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const copyAllRecoveryCodes = () => {
    navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopiedAllCodes(true);
    setTimeout(() => setCopiedAllCodes(false), 3000);
  };

  const fetchBotAdminData = async () => {
    try {
      const res = await fetch('/api/admin/bot/subscribers');
      if (res.ok) {
        const data = await res.json();
        setBotSubscribers(data.subscriptions || []);
        setBotTrials(data.trials || []);
      }
      const logsRes = await fetch('/api/admin/bot/audit-logs?limit=30');
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setAuditLogs(logsData.logs || []);
      }
    } catch { }
  };

  const handleRevokeUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetRevokeUserId) return;
    try {
      const res = await fetch('/api/admin/bot/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: targetRevokeUserId, reason: revokeReason }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRevokeMessage(`Successfully revoked trading bot access for ${targetRevokeUserId}`);
        fetchBotAdminData();
      } else {
        setRevokeMessage(`Error: ${data.message || data.error}`);
      }
    } catch (err: any) {
      setRevokeMessage(`Error: ${err.message}`);
    }
  };

  React.useEffect(() => {
    if (isUnlocked && adminTab === 'TRADING_BOT') {
      fetchBotAdminData();
    }
  }, [isUnlocked, adminTab]);

  const handleSaveConfig = () => {
    updateAdminConfig({
      level1Percent: l1,
      level2Percent: l2,
      level3Percent: l3,
      minSwapForCommissionUsd: minSwap,
    });
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 3000);
  };

  if (!isUnlocked) {
    // ------------------------------------------------------------------------
    // STAGE 4: One-Time Emergency Recovery Codes Display
    // ------------------------------------------------------------------------
    if (authFlow === 'SHOW_RECOVERY_CODES') {
      return (
        <div className="max-w-xl mx-auto py-12 px-4 space-y-6">
          <div className="p-8 rounded-3xl bg-[var(--bg-elevated)] border border-amber-500/40 shadow-2xl space-y-6 text-left">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                <Key className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-extrabold text-white">Emergency Recovery Codes</h1>
                <p className="text-xs text-amber-300/80">Save these codes in a secure location right now.</p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-amber-950/20 border border-amber-500/30 text-xs text-amber-200/90 leading-relaxed">
              These eight single-use recovery codes are your <strong>only emergency backup</strong> to access the administrator portal if your authenticator application is lost, wiped, or inaccessible. They are displayed <strong>only once</strong> and cannot be retrieved later.
            </div>

            {/* Recovery Codes Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-4 rounded-2xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] font-mono text-sm text-center">
              {recoveryCodes.map((code, idx) => (
                <div key={idx} className="p-2.5 rounded-lg bg-slate-900/80 border border-slate-700 text-white font-bold select-all tracking-wider">
                  <span className="text-xs text-secondary mr-2">{idx + 1}.</span>
                  {code}
                </div>
              ))}
            </div>

            {/* Action buttons */}
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={copyAllRecoveryCodes}
                className="flex-1 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {copiedAllCodes ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiedAllCodes ? 'All Codes Copied!' : 'Copy All Codes'}</span>
              </button>

              <button
                type="button"
                onClick={downloadRecoveryCodes}
                className="flex-1 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4 text-amber-400" />
                <span>Download as Text File</span>
              </button>
            </div>

            {/* Acknowledgment checkbox */}
            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-900/60 border border-[var(--border-subtle)] cursor-pointer">
              <input
                type="checkbox"
                checked={savedCodesConfirmed}
                onChange={(e) => setSavedCodesConfirmed(e.target.checked)}
                className="mt-0.5 rounded text-amber-500 focus:ring-amber-400 cursor-pointer"
              />
              <span className="text-xs text-slate-300 leading-relaxed select-none">
                I have securely copied or downloaded all 8 emergency recovery codes and understand that LIORA protocol staff cannot recover lost administrator credentials.
              </span>
            </label>

            <button
              type="button"
              disabled={!savedCodesConfirmed}
              onClick={() => {
                setIsUnlocked(true);
                setAuthFlow('LOGIN');
              }}
              className="w-full py-3.5 rounded-xl btn-metallic text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Enter Administrator Portal</span>
            </button>
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // STAGE 2: First-Time MFA Enrollment Setup
    // ------------------------------------------------------------------------
    if (authFlow === 'MFA_ENROLL' && enrollData) {
      return (
        <div className="max-w-xl mx-auto py-12 px-4 space-y-6">
          <div className="p-8 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl space-y-6 text-left">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                <QrCode className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-extrabold text-white">LIORA Security — MFA Setup</h1>
                <p className="text-xs text-secondary">Set up an authenticator application to protect administrator access.</p>
              </div>
            </div>

            {/* Instructions */}
            <div className="space-y-4 text-xs text-secondary">
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[var(--border-subtle)] space-y-2">
                <span className="text-white font-bold text-xs flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center text-[10px] font-extrabold">1</span>
                  Scan QR Code
                </span>
                <p className="text-[11px] leading-relaxed">
                  Open <strong>Google Authenticator</strong>, <strong>Microsoft Authenticator</strong>, or another TOTP app and scan this QR code:
                </p>

                {/* Locally generated QR Code */}
                {enrollData.qrDataUrl && (
                  <div className="p-3 bg-white rounded-2xl w-fit mx-auto my-3 shadow-inner">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={enrollData.qrDataUrl}
                      alt="TOTP Authenticator QR Code"
                      width={200}
                      height={200}
                      className="rounded-xl block"
                    />
                  </div>
                )}
              </div>

              {/* Manual Secret Key */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-[var(--border-subtle)] space-y-2">
                <span className="text-white font-bold text-xs flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center text-[10px] font-extrabold">2</span>
                  Or Enter Secret Key Manually
                </span>
                <div className="flex items-center justify-between p-3 rounded-lg bg-[var(--bg-primary)] border border-slate-700 font-mono text-sm text-amber-300">
                  <span className="select-all tracking-wider font-bold">{enrollData.secret}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(enrollData.secret);
                      setCopiedKey(true);
                      setTimeout(() => setCopiedKey(false), 2000);
                    }}
                    className="p-1.5 rounded-md hover:bg-slate-800 text-slate-400 hover:text-white transition-colors cursor-pointer"
                    title="Copy manual key"
                  >
                    {copiedKey ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Verification Form */}
            <form onSubmit={handleCompleteEnrollment} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5 flex items-center gap-2">
                  <span className="w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center text-[10px] font-extrabold">3</span>
                  Enter 6-Digit Authenticator Code
                </label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="e.g. 123456"
                  value={enrollToken}
                  onChange={(e) => setEnrollToken(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center text-xl font-mono tracking-widest text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
                  autoFocus
                  required
                />
                {errorMsg && <p className="text-xs text-rose-400 mt-2">{errorMsg}</p>}
              </div>

              <div className="flex items-center justify-between text-[11px] text-secondary">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  Enrollment session expires in 10 minutes
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAuthFlow('LOGIN');
                    setErrorMsg(null);
                  }}
                  className="text-amber-400 hover:underline cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <button
                type="submit"
                disabled={isSubmitting || enrollToken.length !== 6}
                className="w-full py-3.5 rounded-xl btn-metallic text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{isSubmitting ? 'Verifying Code...' : 'Activate MFA & Complete Setup'}</span>
              </button>
            </form>
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // STAGE 3A: Subsequent Login — 6-Digit MFA Challenge
    // ------------------------------------------------------------------------
    if (authFlow === 'MFA_CHALLENGE') {
      return (
        <div className="max-w-md mx-auto py-16 space-y-6">
          <div className="p-8 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-8 h-8" />
            </div>

            <div>
              <h1 className="text-2xl font-extrabold text-white">Two-Factor Authentication</h1>
              <p className="text-xs text-secondary mt-1">
                Enter the 6-digit verification code from your authenticator application.
              </p>
            </div>

            <form onSubmit={handleAdminLogin} className="space-y-4 text-left">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5 text-center">
                  6-Digit Authenticator Code
                </label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="000000"
                  value={mfaToken}
                  onChange={(e) => setMfaToken(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center text-2xl font-mono tracking-widest text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
                  autoFocus
                  required
                />
                {errorMsg && <p className="text-xs text-rose-400 mt-2 text-center">{errorMsg}</p>}
              </div>

              <button
                type="submit"
                disabled={isSubmitting || mfaToken.length !== 6}
                className="w-full py-3.5 rounded-xl btn-metallic text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{isSubmitting ? 'Verifying Token...' : 'Verify & Enter Portal'}</span>
              </button>

              <div className="pt-2 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setAuthFlow('MFA_RECOVERY');
                    setErrorMsg(null);
                  }}
                  className="text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>Use Recovery Code</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAuthFlow('LOGIN');
                    setMfaToken('');
                    setErrorMsg(null);
                  }}
                  className="text-secondary hover:text-white flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Sign In Again</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // STAGE 3B: Subsequent Login — Emergency Recovery Code
    // ------------------------------------------------------------------------
    if (authFlow === 'MFA_RECOVERY') {
      return (
        <div className="max-w-md mx-auto py-16 space-y-6">
          <div className="p-8 rounded-3xl bg-[var(--bg-elevated)] border border-amber-500/40 shadow-2xl text-center space-y-6">
            <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
              <Key className="w-8 h-8" />
            </div>

            <div>
              <h1 className="text-2xl font-extrabold text-white">Emergency Recovery</h1>
              <p className="text-xs text-secondary mt-1">
                Enter one of your 16-character single-use emergency recovery codes.
              </p>
            </div>

            <form onSubmit={handleAdminLogin} className="space-y-4 text-left">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5 text-center">
                  Recovery Code (e.g. A3F8-K9M2-P4R7-W2X9)
                </label>
                <input
                  type="text"
                  maxLength={19}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center text-base font-mono tracking-wider text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
                  autoFocus
                  required
                />
                {errorMsg && <p className="text-xs text-rose-400 mt-2 text-center">{errorMsg}</p>}
              </div>

              <button
                type="submit"
                disabled={isSubmitting || recoveryCode.replace(/-/g, '').length < 8}
                className="w-full py-3.5 rounded-xl btn-metallic text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>{isSubmitting ? 'Validating Code...' : 'Consume Code & Authenticate'}</span>
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setAuthFlow('MFA_CHALLENGE');
                    setRecoveryCode('');
                    setErrorMsg(null);
                  }}
                  className="text-xs text-secondary hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Authenticator Code</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      );
    }

    // ------------------------------------------------------------------------
    // STAGE 1: Standard Username & Password Login
    // ------------------------------------------------------------------------
    return (
      <div className="max-w-md mx-auto py-16 space-y-6">
        <div className="p-8 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-prominent)] shadow-2xl text-center space-y-6">
          <div className="w-16 h-16 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
            <Lock className="w-8 h-8" />
          </div>

          <div>
            <h1 className="text-2xl font-extrabold text-white">Administrator Portal</h1>
            <p className="text-xs text-secondary mt-1">
              Multi-factor authenticated administrator access for LIORA Coin.
            </p>
          </div>

          <form onSubmit={handleAdminLogin} className="space-y-4 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Admin Username
              </label>
              <input
                type="text"
                placeholder="Enter administrator username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-sm text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
                autoFocus
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Admin Password
              </label>
              <input
                type="password"
                placeholder="Enter administrator password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-sm text-white placeholder-secondary focus:outline-none focus:border-[var(--brand-accent)]"
                required
              />
              {errorMsg && <p className="text-xs text-rose-400 mt-2">{errorMsg}</p>}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3.5 rounded-xl btn-metallic text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <Unlock className="w-4 h-4" />
              <span>{isSubmitting ? 'Verifying Credentials...' : 'Authenticate Admin Session'}</span>
            </button>
          </form>

          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-[var(--border-subtle)] text-[11px] text-slate-400 space-y-1">
            <div className="font-semibold text-slate-200 flex items-center justify-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              <span>Multi-Factor Authentication Enforced</span>
            </div>
            <p className="text-[10px] text-secondary">
              All administrative operations require password verification and RFC 6238 TOTP authenticator validation with single-use replay protection.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 max-w-7xl mx-auto py-6">
      {/* Admin Demo Watermark Banner */}
      <div className="p-4 rounded-2xl bg-amber-950/30 border border-amber-500/40 text-amber-300 text-xs flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="w-5 h-5 text-amber-400 shrink-0" />
          <span>
            <strong>AUTHENTICATED ADMIN SESSION:</strong> Signed in as <span className="font-mono font-bold text-white">{adminUser?.username || 'admin'}</span> (Role: {adminUser?.role || 'ADMIN'}).
          </span>
        </div>
        <button
          onClick={handleAdminLogout}
          className="px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-rose-500/40 text-rose-300 hover:bg-rose-500/20 text-xs font-semibold cursor-pointer transition-colors"
        >
          Sign Out &amp; Terminate Session
        </button>
      </div>

      {/* Header */}
      <div className="p-6 sm:p-8 rounded-3xl bg-gradient-to-r from-[#172033] via-[#0E1626] to-[#0A101D] border border-[var(--border-prominent)] shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h1 className="text-2xl sm:text-4xl font-extrabold text-white">
            Protocol Administration &amp; Analytics
          </h1>
          <p className="text-xs sm:text-sm text-secondary mt-1">
            Global oversight of exchange trading volume, referral liabilities, and dynamic commission rule configuration.
          </p>
        </div>

        <button
          onClick={() => {
            if (window.confirm('Reset all demo state to pristine factory defaults?')) {
              resetToDefaults();
            }
          }}
          className="px-4 py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-xs font-bold flex items-center gap-2 shrink-0 transition-colors"
        >
          <RefreshCcw className="w-4 h-4" />
          <span>Reset All Demo Data</span>
        </button>
      </div>

      {/* Admin Module Tabs */}
      <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] pb-2 overflow-x-auto">
        <button
          onClick={() => setAdminTab('INVESTORS')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'INVESTORS'
            ? 'bg-amber-400 text-black shadow-md'
            : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
            }`}
        >
          👥 Registered Investors &amp; Balances
        </button>
        <button
          onClick={() => setAdminTab('CUSTODY')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'CUSTODY'
            ? 'bg-amber-400 text-black shadow-md'
            : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
            }`}
        >
          💳 Custodial Payments &amp; Allocations
        </button>
        <button
          onClick={() => setAdminTab('PRELAUNCH')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'PRELAUNCH'
            ? 'bg-amber-400 text-black shadow-md'
            : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
            }`}
        >
          🚀 Pre-Launch Pricing &amp; Token Locking
        </button>
        {!PREVIEW_CONFIG.hideTradingBot && (
          <button
            onClick={() => setAdminTab('TRADING_BOT')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'TRADING_BOT'
              ? 'bg-amber-400 text-black shadow-md'
              : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
              }`}
          >
            🤖 Trading Bot &amp; Subscriptions Backend (Phase 20)
          </button>
        )}
        <button
          onClick={() => setAdminTab('EXCHANGE')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'EXCHANGE'
            ? 'bg-amber-400 text-black shadow-md'
            : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
            }`}
        >
          🔄 Exchange &amp; Multi-Tier Referral MLM
        </button>
        <button
          onClick={() => setAdminTab('SETTLEMENTS')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${adminTab === 'SETTLEMENTS'
            ? 'bg-amber-400 text-black shadow-md'
            : 'text-secondary hover:text-white bg-[var(--bg-elevated)]'
            }`}
        >
          💼 Manual Settlement &amp; Collateral (Sprint 2)
        </button>
      </div>

      {adminTab === 'INVESTORS' && (
        <AdminInvestorsTab />
      )}

      {adminTab === 'CUSTODY' && (
        <AdminCustodyTab />
      )}

      {adminTab === 'PRELAUNCH' && (
        <PrelaunchAdminTab />
      )}

      {adminTab === 'SETTLEMENTS' && (
        <AdminSettlementConsole />
      )}

      {!PREVIEW_CONFIG.hideTradingBot && adminTab === 'TRADING_BOT' && (
        <div className="space-y-8">
          {/* Bot KPI Highlights */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Authoritative Subscriptions</span>
              <div className="text-2xl font-extrabold text-white">{botSubscribers.length}</div>
              <span className="text-[11px] text-emerald-400">Database-backed records</span>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">48h Free Trials Redeemed</span>
              <div className="text-2xl font-extrabold text-amber-300">{botTrials.length}</div>
              <span className="text-[11px] text-secondary">Anti-abuse unique check</span>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Active Strategy Feed</span>
              <div className="text-2xl font-extrabold text-blue-300">ALGOX V6_1_24</div>
              <span className="text-[11px] text-blue-200">Pine Script v5 (TradingView)</span>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Audit Events Logged</span>
              <div className="text-2xl font-extrabold text-purple-300">{auditLogs.length}</div>
              <span className="text-[11px] text-secondary">Immutable server trail</span>
            </div>
          </div>

          {/* Manual Access Revocation & Plan Overrides */}
          <div className="p-6 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <div>
                <h3 className="text-base font-bold text-white">Manual Access Revocation</h3>
                <p className="text-xs text-secondary">Instantly terminate active trading bot session and revoke server entitlements.</p>
              </div>
            </div>

            <form onSubmit={handleRevokeUser} className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="text-xs font-semibold text-secondary">Target User ID</label>
                <input
                  type="text"
                  placeholder="e.g. usr_alex_001"
                  value={targetRevokeUserId}
                  onChange={(e) => setTargetRevokeUserId(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-secondary">Revocation Reason</label>
                <input
                  type="text"
                  placeholder="e.g. Chargeback / Abuse"
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  className="w-full mt-1 px-3 py-2 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-white"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30 font-bold text-xs flex items-center justify-center gap-2"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Execute Revocation</span>
                </button>
              </div>
            </form>
            {revokeMessage && (
              <p className="text-xs font-semibold text-amber-300 mt-2">{revokeMessage}</p>
            )}
          </div>

          {/* Database Subscribers Table */}
          <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl overflow-hidden p-6 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <h3 className="text-base font-bold text-white">Database Subscriptions &amp; Trial Records</h3>
              <button
                onClick={fetchBotAdminData}
                className="text-xs text-amber-400 hover:underline flex items-center gap-1"
              >
                <RefreshCcw className="w-3.5 h-3.5" />
                <span>Refresh Live DB</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-primary)]/60 text-secondary uppercase font-semibold border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2.5 px-4">User ID</th>
                    <th className="py-2.5 px-4">Plan / Tier</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Activated At</th>
                    <th className="py-2.5 px-4">Expires At</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/30 font-mono">
                  {botSubscribers.map((sub: any) => (
                    <tr key={sub.id} className="hover:bg-[var(--bg-primary)]/40 transition-colors">
                      <td className="py-3 px-4 font-bold text-white">{sub.userId}</td>
                      <td className="py-3 px-4 text-amber-300">{sub.planId}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${sub.status === 'ACTIVE_PAID' || sub.status === 'TRIAL_ACTIVE'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                          }`}>
                          {sub.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-secondary">{new Date(sub.startsAt).toLocaleString()}</td>
                      <td className="py-3 px-4 text-white font-semibold">{new Date(sub.expiresAt).toLocaleString()}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={() => {
                            setTargetRevokeUserId(sub.userId);
                            setRevokeReason('Manual admin override');
                          }}
                          className="text-[11px] text-rose-400 hover:underline"
                        >
                          Revoke
                        </button>
                      </td>
                    </tr>
                  ))}
                  {botSubscribers.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-secondary">
                        No active subscriptions in server database yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Logs Table */}
          <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl overflow-hidden p-6 space-y-4">
            <h3 className="text-base font-bold text-white pb-2 border-b border-[var(--border-subtle)]">
              Structured Audit Trail (Last 30 Events)
            </h3>
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-[var(--bg-primary)]/60 text-secondary uppercase font-semibold border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2 px-3">Timestamp</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Actor</th>
                    <th className="py-2 px-3">Entity</th>
                    <th className="py-2 px-3">Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/30 text-[11px]">
                  {auditLogs.map((log: any) => (
                    <tr key={log.id} className="hover:bg-[var(--bg-primary)]/40">
                      <td className="py-2 px-3 text-secondary">{new Date(log.createdAt).toLocaleTimeString()}</td>
                      <td className="py-2 px-3 text-amber-300 font-bold">{log.action}</td>
                      <td className="py-2 px-3 text-white">{log.actorId || 'SYSTEM'}</td>
                      <td className="py-2 px-3 text-blue-300">{log.entity}</td>
                      <td className="py-2 px-3 text-secondary truncate max-w-xs">{JSON.stringify(log.metadata || {})}</td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-secondary">
                        No audit events recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {adminTab === 'EXCHANGE' && (
        <div className="space-y-8">
          {/* Protocol KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Total Registered Users</span>
              <div className="text-2xl font-extrabold text-white">{platformStats.totalDemoUsers}</div>
              <span className="text-[11px] text-emerald-400">{platformStats.connectedWalletsCount} wallets connected</span>
            </div>

            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Total Swaps Executed</span>
              <div className="text-2xl font-extrabold text-white">{platformStats.totalSwapsCount}</div>
              <span className="text-[11px] text-blue-300">${platformStats.totalVolumeUsd.toLocaleString()} USD volume</span>
            </div>

            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5">
              <span className="text-xs text-secondary font-medium">Commissions Paid (LIORA)</span>
              <div className="text-2xl font-extrabold text-[var(--brand-accent)]">
                {platformStats.totalOxeniqCommissionsPaid.toLocaleString()}
              </div>
              <span className="text-[11px] text-secondary">+ ${platformStats.totalUsdtCommissionsPaid.toLocaleString()} USDT</span>
            </div>

            <div className="p-5 rounded-2xl bg-[var(--bg-elevated)] border border-amber-500/30 space-y-1.5">
              <span className="text-xs text-secondary font-medium">Pending Commission Liabilities</span>
              <div className="text-2xl font-extrabold text-amber-300">
                ${platformStats.pendingCommissionsLiabilityUsd.toLocaleString()}
              </div>
              <span className="text-[11px] text-amber-400">Approved, claimable by users</span>
            </div>
          </div>

          {/* Commission Rule Configuration */}
          <div className="p-6 sm:p-7 rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl space-y-6">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <Sliders className="w-5 h-5 text-[var(--brand-accent)]" />
                <div>
                  <h2 className="text-base font-bold text-white">Referral Commission Configuration</h2>
                  <p className="text-xs text-secondary">
                    Dynamically adjust tier percentages. Updates apply immediately to all subsequent demo swaps.
                  </p>
                </div>
              </div>

              {saveSuccess && (
                <span className="text-xs text-emerald-400 font-bold flex items-center gap-1 animate-fade-in">
                  <Check className="w-4 h-4" />
                  <span>Rules Updated!</span>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
              {/* Level 1 Rate */}
              <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] space-y-2">
                <label className="text-xs font-semibold text-blue-300">Level 1 Commission Rate (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={l1}
                  onChange={(e) => setL1(parseFloat(e.target.value) || 0)}
                  className="w-full text-xl font-bold bg-transparent text-white focus:outline-none"
                />
                <span className="text-[11px] text-secondary">Direct Upline Share</span>
              </div>

              {/* Level 2 Rate */}
              <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] space-y-2">
                <label className="text-xs font-semibold text-purple-300">Level 2 Commission Rate (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={l2}
                  onChange={(e) => setL2(parseFloat(e.target.value) || 0)}
                  className="w-full text-xl font-bold bg-transparent text-white focus:outline-none"
                />
                <span className="text-[11px] text-secondary">Second-Degree Upline Share</span>
              </div>

              {/* Level 3 Rate */}
              <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] space-y-2">
                <label className="text-xs font-semibold text-emerald-300">Level 3 Commission Rate (%)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={l3}
                  onChange={(e) => setL3(parseFloat(e.target.value) || 0)}
                  className="w-full text-xl font-bold bg-transparent text-white focus:outline-none"
                />
                <span className="text-[11px] text-secondary">Third-Degree Upline Share</span>
              </div>

              {/* Min Swap Threshold */}
              <div className="p-4 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-subtle)] space-y-2">
                <label className="text-xs font-semibold text-amber-300">Min Swap for Commission ($)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={minSwap}
                  onChange={(e) => setMinSwap(parseFloat(e.target.value) || 0)}
                  className="w-full text-xl font-bold bg-transparent text-white focus:outline-none"
                />
                <span className="text-[11px] text-secondary">Volume Floor</span>
              </div>
            </div>

            <button
              onClick={handleSaveConfig}
              className="px-6 py-3 rounded-xl btn-metallic text-white font-bold text-xs shadow-md flex items-center gap-2 hover:opacity-95"
            >
              <Check className="w-4 h-4" />
              <span>Save Commission Configuration</span>
            </button>
          </div>

          {/* Global Activity Ledger */}
          <div className="rounded-3xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shadow-xl overflow-hidden p-6 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <div>
                <h3 className="text-base font-bold text-white">Global Protocol Ledger</h3>
                <p className="text-xs text-secondary">Recent swaps and resulting multi-tier commission dispatches</p>
              </div>
              <span className="text-xs text-secondary">
                Total Records: <strong>{allTransactions.length} swaps, {allCommissions.length} commissions</strong>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[var(--bg-primary)]/60 text-secondary uppercase font-semibold border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2.5 px-4">Tx ID</th>
                    <th className="py-2.5 px-4">Swap Route</th>
                    <th className="py-2.5 px-4">Input Volume</th>
                    <th className="py-2.5 px-4">Output Delivered</th>
                    <th className="py-2.5 px-4">Simulated BSC Hash</th>
                    <th className="py-2.5 px-4 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/30">
                  {allTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-[var(--bg-primary)]/40 transition-colors">
                      <td className="py-3 px-4 font-mono text-secondary">{tx.id}</td>
                      <td className="py-3 px-4 font-bold text-white">
                        {tx.fromToken} → {tx.toToken}
                      </td>
                      <td className="py-3 px-4 text-slate-300">
                        {tx.fromAmount} {tx.fromToken}
                      </td>
                      <td className="py-3 px-4 text-emerald-400 font-semibold">
                        {tx.toAmount} {tx.toToken}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-blue-300">
                        {`${tx.txHash.slice(0, 8)}...${tx.txHash.slice(-6)}`}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 font-semibold text-[10px]">
                          CONFIRMED
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

