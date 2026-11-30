-- LIORA COIN — Persistent Authentication Rate Limiting Migration
-- Migration: 20261130140000_persistent_auth_rate_limiting
-- Purpose: PostgreSQL-backed account and IP rate limiting table with atomic upserts and temporary lockouts

CREATE TABLE IF NOT EXISTS "auth_rate_limits" (
    "key" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "firstAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_rate_limits_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "auth_rate_limits_lockedUntil_idx" ON "auth_rate_limits"("lockedUntil");
CREATE INDEX IF NOT EXISTS "auth_rate_limits_firstAttemptAt_idx" ON "auth_rate_limits"("firstAttemptAt");
