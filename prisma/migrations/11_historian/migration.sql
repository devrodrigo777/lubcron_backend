-- AlterTable
ALTER TABLE "executions" ADD COLUMN     "areaName" TEXT,
ADD COLUMN     "equipmentName" TEXT,
ADD COLUMN     "lubricantName" TEXT,
ADD COLUMN     "lubricantUnit" TEXT,
ADD COLUMN     "pointName" TEXT,
ADD COLUMN     "requiresDeenergization" BOOLEAN DEFAULT false;

