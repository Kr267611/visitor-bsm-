-- Head Office and BSM 2 are gates of one company, so the same people belong to both: visitors can ask for anyone at
-- either, and the guard can open both lists. BSM 2 also gets the gate it never had; without one nobody could be
-- checked out there. Only adds, never removes; every change goes in the audit log. Nothing happens for other businesses.
WITH target AS (
  SELECT p."id", p."business_id", p."web_slug"
  FROM "premises" p
  JOIN "businesses" b ON b."id" = p."business_id"
  WHERE b."slug" = 'bsm' AND p."web_slug" IN ('head-office', 'bsm-2')
), had AS (
  SELECT up."user_id", jsonb_agg(up."premises_id") AS "ids"
  FROM "user_premises" up
  GROUP BY up."user_id"
), added AS (
  INSERT INTO "user_premises" ("user_id", "premises_id", "business_id")
  SELECT u."id", t."id", t."business_id"
  FROM "users" u
  JOIN target t ON t."business_id" = u."business_id"
  ON CONFLICT DO NOTHING
  RETURNING "user_id", "premises_id", "business_id"
), gate AS (
  INSERT INTO "gates" ("id", "business_id", "premises_id", "name", "is_active")
  SELECT gen_random_uuid(), t."business_id", t."id", 'Main Gate', true
  FROM target t
  WHERE t."web_slug" = 'bsm-2' AND NOT EXISTS (SELECT 1 FROM "gates" g WHERE g."premises_id" = t."id")
  RETURNING "id", "business_id", "premises_id", "name"
)
INSERT INTO "audit_logs" ("id", "business_id", "entity", "entity_id", "action", "before", "after")
SELECT gen_random_uuid(), a."business_id", 'user', a."user_id"::text, 'update',
       jsonb_build_object('premisesIds', COALESCE(h."ids", '[]'::jsonb)),
       jsonb_build_object('premisesIds', COALESCE(h."ids", '[]'::jsonb) || jsonb_agg(a."premises_id"))
FROM added a
LEFT JOIN had h ON h."user_id" = a."user_id"
GROUP BY a."business_id", a."user_id", h."ids"
UNION ALL
SELECT gen_random_uuid(), g."business_id", 'gate', g."id"::text, 'create', NULL::jsonb,
       jsonb_build_object('premisesId', g."premises_id", 'name', g."name")
FROM gate g;
