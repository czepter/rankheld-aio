-- RANKH-116. Until 0112 the reconcile sweep judged every past day by the
-- unit's current cadence, and it flagged a weekly run that came one day late.
-- Both left "Messung ausgeblieben" placeholders on days that were never due,
-- and each one blanks Top 3, Top 10 and visibility in the project history for
-- that day. This removes the placeholders that stored data alone proves wrong.
-- Stored measurements and rankings are not touched; a placeholder that cannot
-- be proven wrong stays.
--
-- A placeholder of day D is judged against P, the unit's last real result
-- before D (a ranking or a measurement that is not a placeholder), and P2, the
-- one before P. The unit ran on a fixed cadence up to P when P - P2 is 7 or 8
-- days (weekly, the 8 being a late run) or 30 or 31 (monthly), nothing but a
-- late run's own placeholder lies between them, no tracking of the unit was
-- (re)activated since P2 and no switch is recorded from P2 to D + 1.
--   not_due: D - P < 7 and the unit was not posted on D although the daily run
--     posted other units: the sweep took a later switch to daily for D.
--   late:    D - P is exactly the cadence and a real result exists on D + 1:
--     the run came a day late, which the carry-forward already allows. Between
--     P and D there may only be not_due placeholders.
-- For every stretch with a not_due placeholder the unrecorded switch to daily
-- is written to serp_keyword_frequency_changes, at the end of the last cleared
-- day, so those days carry the weekly result like any recorded switch.
--
-- Re-runnable: a second run finds no placeholders to judge. Counted beforehand
-- with scripts/sql/0116-false-missed-marks-count.sql, which shares the block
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
cadenced AS (
  SELECT e.id, e.unit, e.date, e.p, e.p2,
    CASE WHEN e.p - e.p2 IN (7, 8) THEN 7 ELSE 30 END AS w
  FROM with_p2 e
  WHERE e.p - e.p2 IN (7, 8, 30, 31)
    AND NOT EXISTS (
      SELECT 1 FROM serp_measurements x
      WHERE x.serp_keyword_id = e.unit AND x.date > e.p2 AND x.date < e.p
        AND NOT (e.p - e.p2 IN (8, 31) AND x.date = e.p - 1
          AND x.status = 'failed' AND x.provider_task_id IS NULL))
    AND NOT EXISTS (
      SELECT 1 FROM tracked_keywords t
      WHERE t.serp_keyword_id = e.unit
        AND t.activated_at >= (e.p2::timestamp AT TIME ZONE 'UTC'))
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
