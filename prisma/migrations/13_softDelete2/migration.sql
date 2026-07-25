-- AlterTable
ALTER TABLE "areas" ADD COLUMN     "isDeleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "lubrication_points" ADD COLUMN     "isDeleted" BOOLEAN NOT NULL DEFAULT false;

