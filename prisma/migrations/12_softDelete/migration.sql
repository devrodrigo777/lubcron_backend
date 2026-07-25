-- AlterTable
ALTER TABLE "equipments" ADD COLUMN     "isDeleted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "lubricants" ADD COLUMN     "isDeleted" BOOLEAN NOT NULL DEFAULT false;

