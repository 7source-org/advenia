-- The Church logins events are gone: endpoints subscribed to them receive their successors instead,
-- church.user_linked -> person.created and church.user_deactivated -> person.deactivated, each listed once.
UPDATE "webhookEndpoint"
SET "events" = ARRAY(
    SELECT DISTINCT CASE event
        WHEN 'church.user_linked' THEN 'person.created'
        WHEN 'church.user_deactivated' THEN 'person.deactivated'
        ELSE event
    END
    FROM unnest("events") AS event
)
WHERE "events" && ARRAY['church.user_linked', 'church.user_deactivated']::TEXT[];
