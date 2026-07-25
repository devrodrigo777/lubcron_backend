-- AlterTable
ALTER TABLE "access_logs" ALTER COLUMN "accessed_at" SET NOT NULL,
ALTER COLUMN "accessed_at" SET DATA TYPE TIMESTAMP(3);

-- AlterTable
ALTER TABLE "lubricants" ADD COLUMN     "currentStock" DOUBLE PRECISION NOT NULL DEFAULT 0.0,
ADD COLUMN     "trackStock" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "trackWaste" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "sustainability_logs" (
    "id" TEXT NOT NULL,
    "lubricantId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "quantity" DOUBLE PRECISION NOT NULL,
    "performedBy" TEXT NOT NULL DEFAULT 'Sistema',
    "performedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "tenantId" TEXT NOT NULL,

    CONSTRAINT "sustainability_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sustainability_logs_lubricantId_idx" ON "sustainability_logs"("lubricantId");

-- CreateIndex
CREATE INDEX "sustainability_logs_tenantId_idx" ON "sustainability_logs"("tenantId");

-- AddForeignKey
ALTER TABLE "sustainability_logs" ADD CONSTRAINT "sustainability_logs_lubricantId_fkey" FOREIGN KEY ("lubricantId") REFERENCES "lubricants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sustainability_logs" ADD CONSTRAINT "sustainability_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

