-- Settings changes recorded before audit entries had a Church belong to that Church's log. (A Church already deleted
-- leaves its entries instance-level: the foreign key needs an existing Church.)
UPDATE "auditLog" AS entry
SET "churchId" = entry."entityId"
WHERE entry."action" = 'church.update'
  AND entry."entity" = 'church'
  AND entry."churchId" IS NULL
  AND EXISTS (SELECT 1 FROM "church" WHERE "church"."id" = entry."entityId");
