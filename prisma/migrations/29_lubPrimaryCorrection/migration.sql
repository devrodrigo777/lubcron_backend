-- AlterTable
ALTER TABLE "operation_states" DROP CONSTRAINT "operation_states_pkey",
ADD CONSTRAINT "operation_states_pkey" PRIMARY KEY ("id", "tenantId");

-- AlterTable
ALTER TABLE "service_types" DROP CONSTRAINT "service_types_pkey",
ADD CONSTRAINT "service_types_pkey" PRIMARY KEY ("id", "tenantId");

