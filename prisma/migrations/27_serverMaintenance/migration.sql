-- CreateTable
CREATE TABLE "system_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "appMode" TEXT NOT NULL DEFAULT 'PRODUCAO',
    "allowlist" TEXT NOT NULL DEFAULT '127.0.0.1,::1',
    "maintenanceStart" TEXT,
    "maintenanceEnd" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

