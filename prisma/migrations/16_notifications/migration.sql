-- AlterTable
ALTER TABLE "push_subscriptions" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "lastActive" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "userAgent" TEXT;

