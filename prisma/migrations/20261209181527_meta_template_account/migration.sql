/*
  Warnings:

  - Added the required column `businessAccountId` to the `metaTemplate` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "metaTemplate" ADD COLUMN     "businessAccountId" TEXT NOT NULL;
