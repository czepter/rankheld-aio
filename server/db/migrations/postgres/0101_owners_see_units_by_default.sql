-- Users now work in units and only the admin area shows money, so
-- `spend.ownersSeeAmounts` defaults to off. An instance that saved the old
-- default (on) is switched to the new one; an operator who wants amounts turns
-- the setting back on in the admin area.
--
-- A single UPDATE of one row, no DELETE.
UPDATE "instance_settings"
  SET "value" = 'false'::jsonb,
      "updated_at" = now()
  WHERE "key" = 'spend.ownersSeeAmounts'
    AND "value" = 'true'::jsonb;
