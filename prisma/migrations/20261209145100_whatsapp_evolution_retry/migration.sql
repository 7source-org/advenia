-- The previous writer makes at most one EvolutionAPI attempt per delivery.
ALTER TABLE "evolutionDeliveryAttempt" ADD COLUMN "number" INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX "evolutionDeliveryAttempt_deliveryId_number_key" ON "evolutionDeliveryAttempt"("deliveryId", "number");

DROP INDEX "evolutionDeliveryAttempt_deliveryId_idx";
