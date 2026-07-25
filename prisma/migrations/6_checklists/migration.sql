-- CreateTable
CREATE TABLE "asset_check_logs" (
    "id" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "targetName" TEXT NOT NULL,
    "problems" TEXT NOT NULL,
    "notes" TEXT,
    "evidencePhoto" TEXT,
    "isProblem" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_check_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_check_logs_targetId_idx" ON "asset_check_logs"("targetId");

-- CreateIndex
CREATE INDEX "asset_check_logs_userId_idx" ON "asset_check_logs"("userId");

-- CreateIndex
CREATE INDEX "asset_check_logs_tenantId_idx" ON "asset_check_logs"("tenantId");

-- AddForeignKey
ALTER TABLE "asset_check_logs" ADD CONSTRAINT "asset_check_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_check_logs" ADD CONSTRAINT "asset_check_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

