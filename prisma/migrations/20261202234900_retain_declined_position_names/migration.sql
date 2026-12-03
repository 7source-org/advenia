ALTER TABLE "assignment" ADD COLUMN "declinedPositionName" TEXT;

-- Prefer the published label. When an older app already replaced or cleared the snapshot,
-- use the last persisted Position name, including for archived Positions.
UPDATE "assignment" AS assignment
SET "declinedPositionName" = COALESCE(
    (
        SELECT snapshot.value->>'name'
        FROM jsonb_array_elements(schedule."publishedPositions") AS snapshot(value)
        WHERE snapshot.value->>'positionId' = assignment."positionId"
    ),
    (SELECT position."name" FROM "position" AS position WHERE position."id" = assignment."positionId")
)
FROM "schedule" AS schedule
WHERE schedule."id" = assignment."scheduleId" AND assignment."status" = 'declined';
