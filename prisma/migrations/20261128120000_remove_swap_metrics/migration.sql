BEGIN;

-- Reclassify historical SWAP transactions using the same precedence as classifyTransaction()
-- so historical aggregates match newly ingested and rebuilt days.
CREATE TEMP TABLE "_reclassified_swaps" ON COMMIT DROP AS
SELECT
  tx."id",
  tx."date",
  CASE
    WHEN LOWER(BTRIM(COALESCE(tx."contract", ''))) IN (
      '0x017520f068fd602082fe5572596185e62a4ad991',
      '0x03013f49c42a14546c8bbe58f9d434c3517fccab'
    ) THEN 'ORACLE'
    WHEN gas_claim."id" IS NOT NULL THEN 'GAS_CLAIM'
    WHEN first_transfer."id" IS NOT NULL THEN
      CASE
        WHEN COALESCE(BTRIM(first_transfer."from"), '') <> ''
          AND COALESCE(BTRIM(first_transfer."to"), '') <> ''
          AND LOWER(BTRIM(first_transfer."from")) = LOWER(BTRIM(first_transfer."to"))
          THEN 'IGNORED'
        WHEN first_transfer."amountRaw" <= 0 THEN 'IGNORED'
        ELSE 'NORMAL_TRANSFER'
      END
    ELSE 'IGNORED'
  END AS "newType",
  CASE
    WHEN LOWER(BTRIM(COALESCE(tx."contract", ''))) IN (
      '0x017520f068fd602082fe5572596185e62a4ad991',
      '0x03013f49c42a14546c8bbe58f9d434c3517fccab'
    ) THEN first_transfer."from"
    WHEN gas_claim."id" IS NOT NULL THEN gas_claim."from"
    ELSE first_transfer."from"
  END AS "newFrom",
  CASE
    WHEN LOWER(BTRIM(COALESCE(tx."contract", ''))) IN (
      '0x017520f068fd602082fe5572596185e62a4ad991',
      '0x03013f49c42a14546c8bbe58f9d434c3517fccab'
    ) THEN first_transfer."to"
    WHEN gas_claim."id" IS NOT NULL THEN gas_claim."to"
    ELSE first_transfer."to"
  END AS "newTo",
  CASE
    WHEN LOWER(BTRIM(COALESCE(tx."contract", ''))) IN (
      '0x017520f068fd602082fe5572596185e62a4ad991',
      '0x03013f49c42a14546c8bbe58f9d434c3517fccab'
    ) THEN first_transfer."asset"
    WHEN gas_claim."id" IS NOT NULL THEN gas_claim."asset"
    ELSE first_transfer."asset"
  END AS "newAsset",
  CASE
    WHEN LOWER(BTRIM(COALESCE(tx."contract", ''))) IN (
      '0x017520f068fd602082fe5572596185e62a4ad991',
      '0x03013f49c42a14546c8bbe58f9d434c3517fccab'
    ) THEN first_transfer."amountRaw"
    WHEN gas_claim."id" IS NOT NULL THEN gas_claim."amountRaw"
    ELSE first_transfer."amountRaw"
  END AS "newAmountRaw"
FROM "DailyTx" AS tx
LEFT JOIN LATERAL (
  SELECT tr."id", tr."from", tr."to", tr."asset", tr."amountRaw"
  FROM "DailyTransfer" AS tr
  WHERE tr."txid" = tx."txid"
    AND tr."asset" = 'GAS'
    AND COALESCE(BTRIM(tr."from"), '') = ''
    AND COALESCE(BTRIM(tr."to"), '') <> ''
  ORDER BY tr."transferIndex" ASC
  LIMIT 1
) AS gas_claim ON TRUE
LEFT JOIN LATERAL (
  SELECT tr."id", tr."from", tr."to", tr."asset", tr."amountRaw"
  FROM "DailyTransfer" AS tr
  WHERE tr."txid" = tx."txid"
  ORDER BY tr."transferIndex" ASC
  LIMIT 1
) AS first_transfer ON TRUE
WHERE tx."type" = 'SWAP';

-- Roll reclassified swap counts into DailyStat, falling back to othersCount if any historical
-- DailyStat row had swapsCount without matching DailyTx records.
WITH swap_deltas AS (
  SELECT
    "date",
    COUNT(*) FILTER (WHERE "newType" = 'ORACLE')::int AS "oracleDelta",
    COUNT(*) FILTER (WHERE "newType" = 'GAS_CLAIM')::int AS "gasClaimDelta",
    COUNT(*) FILTER (WHERE "newType" = 'NORMAL_TRANSFER')::int AS "transferDelta",
    COUNT(*) FILTER (WHERE "newType" = 'IGNORED')::int AS "ignoredDelta",
    COUNT(*)::int AS "matchedCount"
  FROM "_reclassified_swaps"
  GROUP BY "date"
)
UPDATE "DailyStat" AS stat
SET
  "oracleCount" = stat."oracleCount" + COALESCE(deltas."oracleDelta", 0),
  "gasClaimsCount" = stat."gasClaimsCount" + COALESCE(deltas."gasClaimDelta", 0),
  "transfersCount" = stat."transfersCount" + COALESCE(deltas."transferDelta", 0),
  "othersCount" = stat."othersCount"
    + COALESCE(deltas."ignoredDelta", 0)
    + GREATEST(0, stat."swapsCount" - COALESCE(deltas."matchedCount", 0)),
  "realUsageTotal" = GREATEST(
    0,
    stat."totalTxCount" - (stat."gasClaimsCount" + COALESCE(deltas."gasClaimDelta", 0))
  )
FROM (
  SELECT ds."id", sd."oracleDelta", sd."gasClaimDelta", sd."transferDelta", sd."ignoredDelta", sd."matchedCount"
  FROM "DailyStat" AS ds
  LEFT JOIN swap_deltas AS sd ON sd."date" = ds."date"
  WHERE ds."swapsCount" <> 0 OR sd."matchedCount" IS NOT NULL
) AS deltas
WHERE stat."id" = deltas."id";

UPDATE "DailyTx" AS tx
SET
  "type" = reclassified."newType"::"TxType",
  "from" = reclassified."newFrom",
  "to" = reclassified."newTo",
  "asset" = reclassified."newAsset",
  "amountRaw" = reclassified."newAmountRaw"
FROM "_reclassified_swaps" AS reclassified
WHERE tx."id" = reclassified."id";

ALTER TABLE "DailyStat" DROP COLUMN "swapsCount", DROP COLUMN "swapsUsdValue";
ALTER TABLE "DailyTx" DROP COLUMN "swapUsdValue";

ALTER TYPE "TxType" RENAME TO "TxType_old";
CREATE TYPE "TxType" AS ENUM ('NORMAL_TRANSFER', 'GAS_CLAIM', 'IGNORED', 'ORACLE');
ALTER TABLE "DailyTx" ALTER COLUMN "type" TYPE "TxType"
USING "type"::text::"TxType";
DROP TYPE "TxType_old";

COMMIT;
