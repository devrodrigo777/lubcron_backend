-- AlterTable
ALTER TABLE "areas" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "equipments" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "lubrication_points" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

