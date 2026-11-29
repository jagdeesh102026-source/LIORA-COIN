-- CreateTable
CREATE TABLE IF NOT EXISTS "custodial_sell_requests" (
    "id" TEXT NOT NULL,
    "sellRequestId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenSymbol" TEXT NOT NULL DEFAULT 'LIORA',
    "amountTokens" DECIMAL(36,18) NOT NULL,
    "amountBaseUnits" DECIMAL(78,0) NOT NULL,
    "indicativePayoutINR" DECIMAL(28,2) NOT NULL,
    "actualPayoutINR" DECIMAL(28,2),
    "bankAccountDetails" TEXT NOT NULL,
    "maskedBankDetails" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_ADMIN_REVIEW',
    "payoutReference" TEXT,
    "adminNotes" TEXT,
    "processedBy" TEXT,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "custodial_sell_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "custodial_sell_requests_status_check" CHECK (
        "status" IN ('PENDING_ADMIN_REVIEW', 'APPROVED_AWAITING_PAYOUT', 'COMPLETED', 'REJECTED', 'CANCELLED')
    ),
    CONSTRAINT "custodial_sell_requests_amount_check" CHECK (
        "amountTokens" > 0 AND "amountBaseUnits" > 0
    ),
    CONSTRAINT "custodial_sell_requests_indicative_payout_check" CHECK (
        "indicativePayoutINR" >= 0
    ),
    CONSTRAINT "custodial_sell_requests_completed_check" CHECK (
        "status" != 'COMPLETED' OR (
            "actualPayoutINR" IS NOT NULL AND
            "actualPayoutINR" > 0 AND
            "payoutReference" IS NOT NULL AND
            "completedAt" IS NOT NULL
        )
    )
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "custodial_sell_requests_sellRequestId_key" ON "custodial_sell_requests"("sellRequestId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "custodial_sell_requests_payoutReference_key" ON "custodial_sell_requests"("payoutReference");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "custodial_sell_requests_userId_idx" ON "custodial_sell_requests"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "custodial_sell_requests_status_idx" ON "custodial_sell_requests"("status");

-- AddForeignKey with ON DELETE RESTRICT
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'custodial_sell_requests_userId_fkey'
    ) THEN
        ALTER TABLE "custodial_sell_requests" DROP CONSTRAINT "custodial_sell_requests_userId_fkey";
    END IF;

    ALTER TABLE "custodial_sell_requests" ADD CONSTRAINT "custodial_sell_requests_userId_fkey"
        FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
END $$;
