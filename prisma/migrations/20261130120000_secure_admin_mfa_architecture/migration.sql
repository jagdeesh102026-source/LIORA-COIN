-- Migration: 20261130120000_secure_admin_mfa_architecture
-- Additive security schema for session-level MFA assurance, pending MFA enrollment, persistent TOTP replay protection, and recovery codes.

-- 1. Add session-level assurance columns to trading_bot_sessions
ALTER TABLE "trading_bot_sessions" 
  ADD COLUMN IF NOT EXISTS "isMfaVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "mfaVerifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "sessionType" TEXT NOT NULL DEFAULT 'INVESTOR';

-- 2. Add pending MFA enrollment and metadata columns to users
ALTER TABLE "users" 
  ADD COLUMN IF NOT EXISTS "pendingMfaSecret" TEXT,
  ADD COLUMN IF NOT EXISTS "pendingMfaExpiresAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "pendingMfaSessionId" TEXT,
  ADD COLUMN IF NOT EXISTS "mfaEnrolledAt" TIMESTAMP(3);

-- 3. Create persistent TOTP replay log table
CREATE TABLE IF NOT EXISTS "totp_replay_logs" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "counter" BIGINT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "totp_replay_logs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "totp_replay_logs_userId_counter_key" ON "totp_replay_logs"("userId", "counter");
CREATE INDEX IF NOT EXISTS "totp_replay_logs_createdAt_idx" ON "totp_replay_logs"("createdAt");

-- 4. Create admin recovery codes table
CREATE TABLE IF NOT EXISTS "admin_recovery_codes" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_recovery_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "admin_recovery_codes_userId_idx" ON "admin_recovery_codes"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'admin_recovery_codes_userId_fkey'
  ) THEN
    ALTER TABLE "admin_recovery_codes"
      ADD CONSTRAINT "admin_recovery_codes_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
