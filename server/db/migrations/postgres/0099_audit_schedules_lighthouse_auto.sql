-- Lighthouse is on by default in every audit now. A schedule stores the
-- options it resolved when it was saved, and until now "off" was the only
-- default, so every existing schedule holds "off" without anybody having
-- chosen it. Set those to "auto"; a schedule that never stored the key gets
-- it too.
--
-- Hand-written: a single UPDATE of `audit_schedules`, no DELETE.
UPDATE "audit_schedules"
  SET "options" = jsonb_set("options", '{lighthouse}', '"auto"', true)
  WHERE "options"->>'lighthouse' IS DISTINCT FROM 'auto';
