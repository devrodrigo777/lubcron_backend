-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "shiftScheduleOnExecution" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "scheduled_tasks" (
    "id" TEXT NOT NULL,
    "pointId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "reprogrammedTo" TEXT,
    "tenantId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scheduled_tasks_pointId_idx" ON "scheduled_tasks"("pointId");

-- CreateIndex
CREATE INDEX "scheduled_tasks_date_idx" ON "scheduled_tasks"("date");

-- CreateIndex
CREATE INDEX "scheduled_tasks_tenantId_idx" ON "scheduled_tasks"("tenantId");

-- AddForeignKey
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_pointId_fkey" FOREIGN KEY ("pointId") REFERENCES "lubrication_points"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

