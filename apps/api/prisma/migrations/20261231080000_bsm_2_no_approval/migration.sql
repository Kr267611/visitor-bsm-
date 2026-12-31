-- BSM 2: QR visitors go straight in after the form, as Head Office already does.
-- The app no longer reads this setting; it is turned off so the record matches, and so an older version of the app
-- would let these visitors in too. Only this premises changes; the change goes in the audit log.
WITH target AS (
  SELECT s.*
  FROM "premises_settings" s
  JOIN "premises" p ON p."id" = s."premises_id"
  JOIN "businesses" b ON b."id" = p."business_id"
  WHERE b."slug" = 'bsm' AND p."web_slug" = 'bsm-2' AND s."checkin_on_approval"
), changed AS (
  UPDATE "premises_settings" s
  SET "checkin_on_approval" = false
  FROM target t
  WHERE s."premises_id" = t."premises_id"
  RETURNING s."premises_id", s."business_id"
)
INSERT INTO "audit_logs" ("id", "business_id", "entity", "entity_id", "action", "before", "after")
SELECT gen_random_uuid(), "business_id", 'premises_settings', "premises_id"::text, 'update',
       '{"checkinOnApproval": true}'::jsonb, '{"checkinOnApproval": false}'::jsonb
FROM changed;
