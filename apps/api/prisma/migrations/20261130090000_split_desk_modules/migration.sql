-- The gate desk module is split into dashboard, approvals, desk (check-in/out) and register.
-- Members who had the desk ticked keep every screen they had. Safe to run more than once.
UPDATE "users"
SET "modules" = ARRAY(
  SELECT m FROM unnest("modules" || ARRAY['dashboard', 'approvals', 'register']::TEXT[]) WITH ORDINALITY AS t(m, i)
  GROUP BY m
  ORDER BY min(i)
)
WHERE 'desk' = ANY("modules");
