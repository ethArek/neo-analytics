CREATE TABLE "NeoFSDailyObjectStat" (
    "date" DATE NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "reportedObjectCount" BIGINT NOT NULL,
    "reportedObjectCountChange" BIGINT,

    CONSTRAINT "NeoFSDailyObjectStat_pkey" PRIMARY KEY ("date")
);
