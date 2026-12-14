CREATE TYPE "WalletTransactionType" AS ENUM ('SALE', 'REFUND', 'PAYOUT');

CREATE TYPE "WalletTransactionStatus" AS ENUM (
    'PENDING',
    'SUCCEEDED',
    'FAILED',
    'CANCELLED'
);

CREATE TABLE "owner_wallets" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "availableBalance" INTEGER NOT NULL DEFAULT 0,
    "pendingBalance" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "owner_wallets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "wallet_transactions" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "clientId" TEXT,
    "bookingId" TEXT,
    "paymentId" TEXT,
    "type" "WalletTransactionType" NOT NULL,
    "status" "WalletTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "provider" TEXT,
    "providerTransactionId" TEXT,
    "idempotencyKey" TEXT,
    "description" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallet_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "wallet_transactions_amount_check" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "owner_wallets_ownerId_currency_key"
    ON "owner_wallets"("ownerId", "currency");
CREATE UNIQUE INDEX "wallet_transactions_walletId_idempotencyKey_key"
    ON "wallet_transactions"("walletId", "idempotencyKey");
CREATE INDEX "wallet_transactions_walletId_createdAt_idx"
    ON "wallet_transactions"("walletId", "createdAt");
CREATE INDEX "wallet_transactions_clientId_createdAt_idx"
    ON "wallet_transactions"("clientId", "createdAt");
CREATE INDEX "wallet_transactions_bookingId_idx"
    ON "wallet_transactions"("bookingId");
CREATE INDEX "wallet_transactions_paymentId_idx"
    ON "wallet_transactions"("paymentId");
CREATE UNIQUE INDEX "wallet_transactions_provider_providerTransactionId_key"
    ON "wallet_transactions"("provider", "providerTransactionId")
    WHERE "providerTransactionId" IS NOT NULL;

ALTER TABLE "owner_wallets"
    ADD CONSTRAINT "owner_wallets_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "wallet_transactions"
    ADD CONSTRAINT "wallet_transactions_walletId_fkey"
    FOREIGN KEY ("walletId") REFERENCES "owner_wallets"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "wallet_transactions_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "users"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "wallet_transactions_bookingId_fkey"
    FOREIGN KEY ("bookingId") REFERENCES "bookings"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "wallet_transactions_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "payments"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
