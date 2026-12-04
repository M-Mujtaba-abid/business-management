-- AlterTable
ALTER TABLE "DarazOrder" ADD COLUMN     "labelSavedAt" TIMESTAMP(3),
ADD COLUMN     "returnInfo" JSONB;

-- AlterTable
ALTER TABLE "InventoryItem" ADD COLUMN     "darazQty" INTEGER,
ADD COLUMN     "darazSku" TEXT,
ADD COLUMN     "darazSyncedAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_darazSku_key" ON "InventoryItem"("darazSku");

