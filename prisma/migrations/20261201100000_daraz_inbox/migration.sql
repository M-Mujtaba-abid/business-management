-- AlterEnum
ALTER TYPE "LogSource" ADD VALUE 'DARAZ';

-- CreateTable
CREATE TABLE "DarazOrder" (
    "id" TEXT NOT NULL,
    "darazOrderId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "orderedAt" TIMESTAMP(3) NOT NULL,
    "darazUpdatedAt" TIMESTAMP(3),
    "customerName" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "shippingFee" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "paymentMethod" TEXT,
    "raw" JSONB,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DarazOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DarazSkuLink" (
    "sku" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "categoryId" TEXT,
    "supplierId" TEXT,
    "costPrice" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DarazSkuLink_pkey" PRIMARY KEY ("sku")
);

-- CreateIndex
CREATE UNIQUE INDEX "DarazOrder_darazOrderId_key" ON "DarazOrder"("darazOrderId");

-- CreateIndex
CREATE INDEX "DarazOrder_orderedAt_idx" ON "DarazOrder"("orderedAt");

