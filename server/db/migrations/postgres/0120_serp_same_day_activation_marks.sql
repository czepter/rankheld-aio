-- RANKH-160. Migration 0116 kept every placeholder of a unit that was
-- (re)activated on or after the day of P2, its second-to-last real result
-- before the placeholder. A keyword added and first measured on the same day
-- therefore kept the "Messung ausgeblieben" placeholders of an unrecorded
-- switch to daily, although nothing was activated after that measurement.
--
-- The rules are those of 0116 with one change: an activation on the day of P2
-- does not exclude the unit when P2 is the unit's first real result (no real
-- measurement or ranking before it), the result of P2 came from a task posted
-- for the unit on that day, and the activation is no later than the unit's
-- first posting that day. This holds for every tracked_keywords row of the
-- unit. An activation after that posting, or on a later day, still excludes
-- it, and so does a P2 whose posting time is not stored. Everything else,
-- including the switch written to serp_keyword_frequency_changes, is 0116's.
--
-- Stored measurements and rankings are not touched. Re-runnable: a second run
-- finds no placeholders to judge. Counted beforehand with
-- scripts/sql/0120-false-missed-marks-count.sql, which shares the block
-- between the candidates markers.
WITH
-- candidates:begin
marks AS (
  SELECT m.id, m.serp_keyword_id AS unit, m.date
  FROM serp_measurements m
  WHERE m.status = 'failed'
    AND m.provider_task_id IS NULL
    AND m.error_code = 'unknown'
    AND m.error_message = 'Messung ausgeblieben'
),
posted AS (
  SELECT DISTINCT l.serp_keyword_id AS unit,
    (l.enqueued_at AT TIME ZONE 'UTC')::date AS day
  FROM serp_task_log l
),
run_days AS (
  SELECT DISTINCT day FROM posted
),
before_mark AS (
  SELECT mk.id, mk.unit, mk.date, GREATEST(
      (SELECT max(x.date) FROM serp_measurements x
        WHERE x.serp_keyword_id = mk.unit AND x.date < mk.date
          AND NOT (x.status = 'failed' AND x.provider_task_id IS NULL)),
      (SELECT max(r.date) FROM serp_rankings r
        WHERE r.serp_keyword_id = mk.unit AND r.date < mk.date)
    ) AS p
  FROM marks mk
),
with_p2 AS (
  SELECT b.*, GREATEST(
      (SELECT max(x.date) FROM serp_measurements x
        WHERE x.serp_keyword_id = b.unit AND x.date < b.p
          AND NOT (x.status = 'failed' AND x.provider_task_id IS NULL)),
      (SELECT max(r.date) FROM serp_rankings r
        WHERE r.serp_keyword_id = b.unit AND r.date < b.p)
    ) AS p2
  FROM before_mark b
  WHERE b.p IS NOT NULL
),
-- first_post: when the unit was first posted on P2, if P2 is its first real
-- result and came from a task posted that day. Null when either is unproven.
first_post AS (
  SELECT e.id, (
      SELECT min(l.enqueued_at) FROM serp_task_log l
      WHERE l.serp_keyword_id = e.unit
        AND l.enqueued_at >= (e.p2::timestamp AT TIME ZONE 'UTC')
        AND l.enqueued_at < ((e.p2 + 1)::timestamp AT TIME ZONE 'UTC')
    ) AS at
  FROM with_p2 e
  WHERE NOT EXISTS (
      SELECT 1 FROM serp_measurements x
      WHERE x.serp_keyword_id = e.unit AND x.date < e.p2
        AND NOT (x.status = 'failed' AND x.provider_task_id IS NULL))
    AND NOT EXISTS (
      SELECT 1 FROM serp_rankings r
      WHERE r.serp_keyword_id = e.unit AND r.date < e.p2)
    AND EXISTS (
      SELECT 1 FROM serp_task_log l
      WHERE l.serp_keyword_id = e.unit
        AND l.enqueued_at >= (e.p2::timestamp AT TIME ZONE 'UTC')
        AND l.enqueued_at < ((e.p2 + 1)::timestamp AT TIME ZONE 'UTC')
        AND (EXISTS (
            SELECT 1 FROM serp_rankings r
            WHERE r.serp_keyword_id = e.unit AND r.date = e.p2
              AND r.provider_task_id = l.provider_task_id)
          OR EXISTS (
            SELECT 1 FROM serp_measurements x
            WHERE x.serp_keyword_id = e.unit AND x.date = e.p2
              AND x.provider_task_id = l.provider_task_id)))
),
cadenced AS (
  SELECT e.id, e.unit, e.date, e.p, e.p2,
    CASE WHEN e.p - e.p2 IN (7, 8) THEN 7 ELSE 30 END AS w
  FROM with_p2 e
  LEFT JOIN first_post fp ON fp.id = e.id
  WHERE e.p - e.p2 IN (7, 8, 30, 31)
    AND NOT EXISTS (
      SELECT 1 FROM serp_measurements x
      WHERE x.serp_keyword_id = e.unit AND x.date > e.p2 AND x.date < e.p
        AND NOT (e.p - e.p2 IN (8, 31) AND x.date = e.p - 1
          AND x.status = 'failed' AND x.provider_task_id IS NULL))
    AND NOT EXISTS (
      SELECT 1 FROM tracked_keywords t
      WHERE t.serp_keyword_id = e.unit
        AND t.activated_at >= (e.p2::timestamp AT TIME ZONE 'UTC')
        AND (fp.at IS NULL OR t.activated_at > fp.at))
    AND NOT EXISTS (
      SELECT 1 FROM serp_keyword_frequency_changes c
      WHERE c.serp_keyword_id = e.unit
        AND c.changed_at >= (e.p2::timestamp AT TIME ZONE 'UTC')
        AND c.changed_at < ((e.date + 2)::timestamp AT TIME ZONE 'UTC'))
),
not_due AS (
  SELECT c.id, c.unit, c.date, c.p, c.w FROM cadenced c
  WHERE c.date - c.p < 7
    AND NOT EXISTS (
      SELECT 1 FROM posted s WHERE s.unit = c.unit AND s.day = c.date)
    AND EXISTS (SELECT 1 FROM run_days d WHERE d.day = c.date)
),
late AS (
  SELECT c.id, c.unit, c.date, c.p, c.w FROM cadenced c
  WHERE c.date - c.p = c.w
    AND (EXISTS (
        SELECT 1 FROM serp_rankings r
        WHERE r.serp_keyword_id = c.unit AND r.date = c.date + 1)
      OR EXISTS (
        SELECT 1 FROM serp_measurements x
        WHERE x.serp_keyword_id = c.unit AND x.date = c.date + 1
          AND NOT (x.status = 'failed' AND x.provider_task_id IS NULL)))
    AND NOT EXISTS (
      SELECT 1 FROM serp_measurements x
      WHERE x.serp_keyword_id = c.unit AND x.date > c.p AND x.date < c.date
        AND x.id NOT IN (SELECT n.id FROM not_due n))
),
false_marks AS (
  SELECT 'not_due' AS rule, n.* FROM not_due n
  UNION ALL
  SELECT 'late' AS rule, l.* FROM late l
),
inferred_switches AS (
  SELECT f.unit,
    CASE WHEN max(f.w) = 7 THEN 'medium' ELSE 'low' END AS previous_frequency,
    'high' AS fetch_frequency,
    ((max(f.date) + 1)::timestamp AT TIME ZONE 'UTC') - interval '1 second'
      AS changed_at
  FROM false_marks f
  WHERE EXISTS (
    SELECT 1 FROM not_due n WHERE n.unit = f.unit AND n.p = f.p)
  GROUP BY f.unit, f.p
)
-- candidates:end
, switches AS (
  INSERT INTO serp_keyword_frequency_changes
    (serp_keyword_id, previous_frequency, fetch_frequency, changed_at)
  SELECT s.unit, s.previous_frequency, s.fetch_frequency, s.changed_at
  FROM inferred_switches s
  WHERE NOT EXISTS (
    SELECT 1 FROM serp_keyword_frequency_changes c
    WHERE c.serp_keyword_id = s.unit AND c.changed_at = s.changed_at)
  RETURNING id
)
DELETE FROM serp_measurements m
USING false_marks f
WHERE m.id = f.id;
