BEGIN;

-- Preserve historical transaction totals when retiring the dedicated category.
UPDATE "DailyStat"
SET "othersCount" = "othersCount" + "swapsCount"
WHERE "swapsCount" <> 0;

ALTER TABLE "DailyStat" DROP COLUMN "swapsCount", DROP COLUMN "swapsUsdValue";
ALTER TABLE "DailyTx" DROP COLUMN "swapUsdValue";

ALTER TYPE "TxType" RENAME TO "TxType_old";
CREATE TYPE "TxType" AS ENUM ('NORMAL_TRANSFER', 'GAS_CLAIM', 'IGNORED', 'ORACLE');
ALTER TABLE "DailyTx" ALTER COLUMN "type" TYPE "TxType"
USING (CASE WHEN "type" = 'SWAP' THEN 'IGNORED' ELSE "type"::text END)::"TxType";
DROP TYPE "TxType_old";

COMMIT;
