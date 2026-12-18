DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "owner_wallets"
        WHERE UPPER("currency") <> 'EGP'
          AND ("availableBalance" <> 0 OR "pendingBalance" <> 0)
    ) THEN
        RAISE EXCEPTION
            'Cannot consolidate wallets: non-EGP wallets have non-zero balances';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM (
            SELECT
                "ownerId",
                SUM("availableBalance"::BIGINT)
                    FILTER (WHERE UPPER("currency") = 'EGP') AS "availableBalance",
                SUM("pendingBalance"::BIGINT)
                    FILTER (WHERE UPPER("currency") = 'EGP') AS "pendingBalance"
            FROM "owner_wallets"
            GROUP BY "ownerId"
        ) AS balances
        WHERE "availableBalance" > 2147483647
           OR "availableBalance" < -2147483648
           OR "pendingBalance" > 2147483647
           OR "pendingBalance" < -2147483648
    ) THEN
        RAISE EXCEPTION
            'Cannot consolidate wallets: combined balances exceed the supported integer range';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM "wallet_transactions" AS transaction
        JOIN "owner_wallets" AS wallet ON wallet."id" = transaction."walletId"
        WHERE transaction."idempotencyKey" IS NOT NULL
        GROUP BY wallet."ownerId", transaction."idempotencyKey"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION
            'Cannot consolidate wallets: duplicate owner transaction idempotency keys exist';
    END IF;
END $$;

WITH wallet_map AS (
    SELECT
        "id" AS "sourceId",
        FIRST_VALUE("id") OVER (
            PARTITION BY "ownerId"
            ORDER BY
                CASE WHEN UPPER("currency") = 'EGP' THEN 0 ELSE 1 END,
                "createdAt",
                "id"
        ) AS "targetId"
    FROM "owner_wallets"
),
balances AS (
    SELECT
        wallet_map."targetId",
        COALESCE(
            SUM(wallet."availableBalance")
                FILTER (WHERE UPPER(wallet."currency") = 'EGP'),
            0
        )::INTEGER AS "availableBalance",
        COALESCE(
            SUM(wallet."pendingBalance")
                FILTER (WHERE UPPER(wallet."currency") = 'EGP'),
            0
        )::INTEGER AS "pendingBalance"
    FROM wallet_map
    JOIN "owner_wallets" AS wallet ON wallet."id" = wallet_map."sourceId"
    GROUP BY wallet_map."targetId"
)
UPDATE "owner_wallets" AS target
SET
    "availableBalance" = balances."availableBalance",
    "pendingBalance" = balances."pendingBalance"
FROM balances
WHERE target."id" = balances."targetId";

WITH wallet_map AS (
    SELECT
        "id" AS "sourceId",
        FIRST_VALUE("id") OVER (
            PARTITION BY "ownerId"
            ORDER BY
                CASE WHEN UPPER("currency") = 'EGP' THEN 0 ELSE 1 END,
                "createdAt",
                "id"
        ) AS "targetId"
    FROM "owner_wallets"
)
UPDATE "wallet_transactions" AS transaction
SET "walletId" = wallet_map."targetId"
FROM wallet_map
WHERE transaction."walletId" = wallet_map."sourceId"
  AND wallet_map."sourceId" <> wallet_map."targetId";

WITH wallet_map AS (
    SELECT
        "id" AS "sourceId",
        FIRST_VALUE("id") OVER (
            PARTITION BY "ownerId"
            ORDER BY
                CASE WHEN UPPER("currency") = 'EGP' THEN 0 ELSE 1 END,
                "createdAt",
                "id"
        ) AS "targetId"
    FROM "owner_wallets"
)
DELETE FROM "owner_wallets" AS wallet
USING wallet_map
WHERE wallet."id" = wallet_map."sourceId"
  AND wallet_map."sourceId" <> wallet_map."targetId";

DROP INDEX "owner_wallets_ownerId_currency_key";
ALTER TABLE "owner_wallets" DROP COLUMN "currency";
CREATE UNIQUE INDEX "owner_wallets_ownerId_key" ON "owner_wallets"("ownerId");
