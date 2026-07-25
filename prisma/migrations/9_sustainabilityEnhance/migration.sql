-- AlterTable
ALTER TABLE "executions" ADD COLUMN     "pricePerUnit" DOUBLE PRECISION DEFAULT 0.0,
ADD COLUMN     "totalPrice" DOUBLE PRECISION DEFAULT 0.0;

-- AlterTable
ALTER TABLE "sustainability_logs" ADD COLUMN     "totalPrice" DOUBLE PRECISION DEFAULT 0.0,
ADD COLUMN     "unitPrice" DOUBLE PRECISION DEFAULT 0.0;

