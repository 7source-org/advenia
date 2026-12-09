-- CreateTable
CREATE TABLE "whatsAppAuthorization" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "authorizedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsAppAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsAppAuthorization_linkId_recipient_key" ON "whatsAppAuthorization"("linkId", "recipient");

-- AddForeignKey
ALTER TABLE "whatsAppAuthorization" ADD CONSTRAINT "whatsAppAuthorization_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "link"("id") ON DELETE CASCADE ON UPDATE CASCADE;
