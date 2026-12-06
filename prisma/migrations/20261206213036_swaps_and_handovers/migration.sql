-- CreateEnum
CREATE TYPE "SwapKind" AS ENUM ('swap', 'handover');

-- CreateEnum
CREATE TYPE "SwapStatus" AS ENUM ('pending', 'accepted', 'refused', 'withdrawn', 'void');

-- CreateEnum
CREATE TYPE "SwapVoidReason" AS ENUM ('assignmentRemoved', 'positionChanged', 'assignmentDeclined', 'scheduleRemoved', 'serviceCancelled', 'serviceRescheduled', 'serviceStarted', 'ministryDeleted', 'positionAlreadyFilled', 'participantUnavailable');

-- CreateTable
CREATE TABLE "swapRequest" (
    "id" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "ministryId" TEXT NOT NULL,
    "kind" "SwapKind" NOT NULL,
    "status" "SwapStatus" NOT NULL DEFAULT 'pending',
    "voidReason" "SwapVoidReason",
    "requesterLinkId" TEXT,
    "recipientLinkId" TEXT,
    "requesterAssignmentId" TEXT NOT NULL,
    "targetAssignmentId" TEXT,
    "resultRequesterAssignmentId" TEXT,
    "resultRecipientAssignmentId" TEXT,
    "reason" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "swapRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "swapRequest_churchId_status_createdAt_idx" ON "swapRequest"("churchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "swapRequest_churchId_ministryId_createdAt_idx" ON "swapRequest"("churchId", "ministryId", "createdAt");

-- CreateIndex
CREATE INDEX "swapRequest_requesterLinkId_idx" ON "swapRequest"("requesterLinkId");

-- CreateIndex
CREATE INDEX "swapRequest_recipientLinkId_idx" ON "swapRequest"("recipientLinkId");

-- CreateIndex
CREATE INDEX "swapRequest_requesterAssignmentId_idx" ON "swapRequest"("requesterAssignmentId");

-- CreateIndex
CREATE INDEX "swapRequest_targetAssignmentId_idx" ON "swapRequest"("targetAssignmentId");

-- CreateIndex
CREATE UNIQUE INDEX "swapRequest_requesterAssignmentId_key" ON "swapRequest"("requesterAssignmentId") WHERE ("status" = 'pending');

-- CreateIndex
CREATE UNIQUE INDEX "swapRequest_targetAssignmentId_key" ON "swapRequest"("targetAssignmentId") WHERE ("status" = 'pending' AND "targetAssignmentId" IS NOT NULL);

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_ministryId_fkey" FOREIGN KEY ("ministryId") REFERENCES "ministry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_requesterLinkId_fkey" FOREIGN KEY ("requesterLinkId") REFERENCES "link"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_recipientLinkId_fkey" FOREIGN KEY ("recipientLinkId") REFERENCES "link"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_requesterAssignmentId_fkey" FOREIGN KEY ("requesterAssignmentId") REFERENCES "assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_targetAssignmentId_fkey" FOREIGN KEY ("targetAssignmentId") REFERENCES "assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_resultRequesterAssignmentId_fkey" FOREIGN KEY ("resultRequesterAssignmentId") REFERENCES "assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_resultRecipientAssignmentId_fkey" FOREIGN KEY ("resultRecipientAssignmentId") REFERENCES "assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- `voidReason` is set iff `status = 'void'`
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_void_reason_shape"
    CHECK (("status" = 'void') = ("voidReason" IS NOT NULL));

-- `targetAssignmentId` is set iff `kind = 'swap'`
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_kind_target"
    CHECK (("kind" = 'swap') = ("targetAssignmentId" IS NOT NULL));

-- `resolvedAt` is set iff the request reached a terminal status
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_resolved_at_shape"
    CHECK (("status" = 'pending') = ("resolvedAt" IS NULL));

-- Optional trimmed reason, up to 200 characters
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_reason_length"
    CHECK ("reason" IS NULL OR char_length("reason") BETWEEN 1 AND 200);

-- A Swap never trades an Assignment with itself
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_distinct_assignments"
    CHECK ("targetAssignmentId" IS NULL OR "requesterAssignmentId" <> "targetAssignmentId");

-- Result Assignment references are set iff accepted (both for a Swap, recipient only for a Handover)
ALTER TABLE "swapRequest" ADD CONSTRAINT "swapRequest_result_assignments_shape"
    CHECK (
        ("status" <> 'accepted' AND "resultRequesterAssignmentId" IS NULL AND "resultRecipientAssignmentId" IS NULL)
        OR (
            "status" = 'accepted'
            AND "resultRecipientAssignmentId" IS NOT NULL
            AND (
                ("kind" = 'swap' AND "resultRequesterAssignmentId" IS NOT NULL)
                OR ("kind" = 'handover' AND "resultRequesterAssignmentId" IS NULL)
            )
        )
    );
