-- BSM Head Office: QR visitors go straight in after the form, as the "need approval" tick in Settings turned off.
-- Runs once, so an admin can turn approval back on later. Only this premises changes; the change goes in the audit log.
WITH target AS (
  SELECT s.*
  FROM "premises_settings" s
  JOIN "premises" p ON p."id" = s."premises_id"
  JOIN "businesses" b ON b."id" = p."business_id"
  WHERE b."slug" = 'bsm' AND p."web_slug" = 'head-office' AND s."checkin_on_approval"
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
