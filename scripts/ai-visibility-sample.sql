-- Sample data of AI visibility (RANKH-110) for a UI test. Run BY HAND with psql
-- against a TEST environment; no product code reads or runs this file, and it
-- is not part of the runtime image.
--
--   psql "$TEST_ENVIRONMENT_DATABASE_URL" \
--     -v project_cuid=<cuid> [-v skipped_project_cuid=<cuid>] \
--     -f scripts/ai-visibility-sample.sql
--
-- project_cuid          gets questions, three weekly runs and a result of
--                       every kind (all texts say "Beispiel").
-- skipped_project_cuid  optional second project: settings, two questions and
--                       a skipped run of this week (spend_limit:project_month).
--
-- The feature STAYS INVISIBLE until the operator sets the instance setting
-- `aiVisibility.access` (admin settings): `admins` shows it only where the
-- project's owner and the signed-in user are instance admins. This script
-- changes no instance setting.
--
-- What it writes, in one transaction: rows of the ai_visibility_* tables of the
-- named projects and nothing else. No money is booked (no ledger or spend rows)
-- and nothing calls the provider:
--   * no row has a provider task id, so nothing is ever fetched;
--   * the settings row is switched on WITHOUT a confirmed cost
--     (cost_confirmed_at NULL), so the weekly run posts nothing for it.
--     Switching the project off and on again in the UI is a real consent and
--     starts real, paid runs.
--
-- Pending results hold for 24 HOURS from the moment the script runs; after that
-- the sweep turns them into failed `timeout`. Run the script again to renew them.
--
-- Re-runnable: it deletes and recreates only its own rows (question and run
-- cuids and result tags starting with `sample-aiv-`, a settings row with
-- cost_confirmed_by `sample-aiv-script`). It aborts when a project does not
-- exist or holds AI visibility data it did not write, also data added in the UI.

\set ON_ERROR_STOP on

BEGIN;

\if :{?project_cuid}
SELECT set_config('sample.project_cuid', :'project_cuid', true);
\else
SELECT set_config('sample.project_cuid', '', true);
\endif

\if :{?skipped_project_cuid}
SELECT set_config('sample.skipped_project_cuid', :'skipped_project_cuid', true);
\else
SELECT set_config('sample.skipped_project_cuid', '', true);
\endif

DO $sample$
DECLARE
  main_cuid text := current_setting('sample.project_cuid');
  skipped_cuid text := current_setting('sample.skipped_project_cuid');
  marker constant text := 'sample-aiv-script';
  -- Monday (UTC) of the current ISO week.
  week0 date := date_trunc('week', now() AT TIME ZONE 'utc')::date;
  main_id integer;
  skipped_id integer;
  target record;
BEGIN
  IF main_cuid = '' THEN
    RAISE EXCEPTION 'project_cuid is required: psql -v project_cuid=<cuid>';
  END IF;
  IF main_cuid = skipped_cuid THEN
    RAISE EXCEPTION 'skipped_project_cuid must be another project';
  END IF;

  SELECT id INTO main_id FROM projects WHERE cuid = main_cuid;
  IF main_id IS NULL THEN
    RAISE EXCEPTION 'project % does not exist', main_cuid;
  END IF;
  IF skipped_cuid <> '' THEN
    SELECT id INTO skipped_id FROM projects WHERE cuid = skipped_cuid;
    IF skipped_id IS NULL THEN
      RAISE EXCEPTION 'project % does not exist', skipped_cuid;
    END IF;
  END IF;

  -- Refuse foreign data first, then remove the script's own.
  FOR target IN
    SELECT * FROM (VALUES (main_id, main_cuid), (skipped_id, skipped_cuid))
      AS t(id, cuid)
    WHERE t.id IS NOT NULL
  LOOP
    IF EXISTS (SELECT 1 FROM ai_visibility_settings
        WHERE project_id = target.id
          AND cost_confirmed_by IS DISTINCT FROM marker)
      OR EXISTS (SELECT 1 FROM ai_visibility_questions
        WHERE project_id = target.id AND cuid NOT LIKE 'sample-aiv-%')
      OR EXISTS (SELECT 1 FROM ai_visibility_runs
        WHERE project_id = target.id AND cuid NOT LIKE 'sample-aiv-%')
      OR EXISTS (SELECT 1 FROM ai_visibility_results
        WHERE project_id = target.id AND tag NOT LIKE 'sample-aiv-%')
    THEN
      RAISE EXCEPTION
        'project % has AI visibility data this script did not write',
        target.cuid;
    END IF;

    -- Versions and results go with their question or run.
    DELETE FROM ai_visibility_questions
      WHERE project_id = target.id AND cuid LIKE 'sample-aiv-%';
    DELETE FROM ai_visibility_runs
      WHERE project_id = target.id AND cuid LIKE 'sample-aiv-%';

    INSERT INTO ai_visibility_settings (
      project_id, enabled, location_code, language_code, brand_name,
      brand_variants, cost_confirmed_at, cost_confirmed_by
    ) VALUES (
      target.id, true, 2276, 'de', 'Beispielmarke',
      ARRAY['Beispiel Marke'], NULL, marker
    )
    ON CONFLICT (project_id) DO UPDATE SET
      enabled = excluded.enabled,
      location_code = excluded.location_code,
      language_code = excluded.language_code,
      brand_name = excluded.brand_name,
      brand_variants = excluded.brand_variants,
      cost_confirmed_at = NULL,
      updated_at = now();
  END LOOP;

  -- Questions: 1 to 3 answered every week, 4 reworded once, 5 paused.
  INSERT INTO ai_visibility_questions (cuid, project_id, state)
  SELECT format('sample-aiv-q-%s-%s', main_id, n), main_id,
    CASE WHEN n = 5 THEN 'paused' ELSE 'active' END
  FROM generate_series(1, 5) AS n
  ORDER BY n;

  -- The newest version of a question is the one with the highest id.
  INSERT INTO ai_visibility_question_versions
    (question_id, project_id, text, created_at)
  SELECT q.id, main_id, v.text, now() - make_interval(days => v.age_days)
  FROM (VALUES
    (1, 1, 21, 'Beispiel: Wo kaufe ich guten Kaffee online?'),
    (2, 1, 21, 'Beispiel: Welche Röstereien sind empfehlenswert?'),
    (3, 1, 21, 'Beispiel: Was kostet ein Kaffee-Abo?'),
    (4, 1, 21, 'Beispiel: Welche Kaffeemühle ist gut?'),
    (4, 2, 0, 'Beispiel: Welche Kaffeemühle ist gut für Einsteiger?'),
    (5, 1, 21, 'Beispiel: Wie lagere ich Kaffeebohnen richtig?')
  ) AS v(question, version, age_days, text)
  JOIN ai_visibility_questions q
    ON q.cuid = format('sample-aiv-q-%s-%s', main_id, v.question)
  ORDER BY v.question, v.version;

  INSERT INTO ai_visibility_runs
    (cuid, project_id, period_start, "trigger", state, created_at, finished_at)
  SELECT format('sample-aiv-run-%s-%s', main_id, w), main_id, week0 - 7 * w,
    CASE WHEN w = 2 THEN 'initial' ELSE 'weekly' END,
    CASE WHEN w = 0 THEN 'running' ELSE 'done' END,
    now() - make_interval(days => 7 * w),
    CASE WHEN w = 0 THEN NULL ELSE now() - make_interval(days => 7 * w) END
  FROM generate_series(0, 2) AS w;

  WITH cells(week, question, version, engine, kind) AS (VALUES
    -- This week: every case at least once.
    (0, 1, 1, 'chatgpt', 'long'),
    (0, 1, 1, 'gemini', 'mentioned'),
    (0, 1, 1, 'google_ai_mode', 'linked'),
    (0, 2, 1, 'chatgpt', 'html'),
    (0, 2, 1, 'gemini', 'no_answer'),
    (0, 2, 1, 'google_ai_mode', 'provider_40501'),
    (0, 3, 1, 'chatgpt', 'timeout'),
    (0, 3, 1, 'gemini', 'unreadable_answer'),
    (0, 3, 1, 'google_ai_mode', 'pending'),
    (0, 4, 2, 'chatgpt', 'both'),
    (0, 4, 2, 'gemini', 'pending'),
    (0, 4, 2, 'google_ai_mode', 'neither'),
    -- One week ago.
    (1, 1, 1, 'chatgpt', 'both'),
    (1, 1, 1, 'gemini', 'neither'),
    (1, 1, 1, 'google_ai_mode', 'linked'),
    (1, 2, 1, 'chatgpt', 'mentioned'),
    (1, 2, 1, 'gemini', 'mentioned'),
    (1, 2, 1, 'google_ai_mode', 'no_answer'),
    (1, 3, 1, 'chatgpt', 'neither'),
    (1, 3, 1, 'gemini', 'provider_40501'),
    (1, 3, 1, 'google_ai_mode', 'both'),
    (1, 4, 1, 'chatgpt', 'mentioned'),
    (1, 4, 1, 'gemini', 'neither'),
    (1, 4, 1, 'google_ai_mode', 'linked'),
    (1, 5, 1, 'chatgpt', 'both'),
    (1, 5, 1, 'gemini', 'mentioned'),
    (1, 5, 1, 'google_ai_mode', 'neither'),
    -- Two weeks ago.
    (2, 1, 1, 'chatgpt', 'mentioned'),
    (2, 1, 1, 'gemini', 'neither'),
    (2, 1, 1, 'google_ai_mode', 'neither'),
    (2, 2, 1, 'chatgpt', 'neither'),
    (2, 2, 1, 'gemini', 'timeout'),
    (2, 2, 1, 'google_ai_mode', 'linked'),
    (2, 3, 1, 'chatgpt', 'no_answer'),
    (2, 3, 1, 'gemini', 'neither'),
    (2, 3, 1, 'google_ai_mode', 'mentioned'),
    (2, 4, 1, 'chatgpt', 'neither'),
    (2, 4, 1, 'gemini', 'linked'),
    (2, 4, 1, 'google_ai_mode', 'neither'),
    (2, 5, 1, 'chatgpt', 'neither'),
    (2, 5, 1, 'gemini', 'both'),
    (2, 5, 1, 'google_ai_mode', 'linked')
  ),
  -- What an answer of each kind says. Only these kinds are `done`.
  answers(kind, mentioned, linked, answer_text) AS (VALUES
    ('both', true, true,
      E'Beispielantwort: Beispielmarke wird oft empfohlen.\n\nMehr dazu: https://www.example.com/beispiel'),
    ('mentioned', true, false,
      'Beispielantwort: Viele greifen zu Beispielmarke, daneben gibt es weitere Anbieter.'),
    ('linked', false, true,
      'Beispielantwort: Eine Übersicht findest du unter https://www.example.com/ratgeber.'),
    ('neither', false, false,
      'Beispielantwort: Es kommt auf Röstung, Frische und Budget an.'),
    ('html', false, false,
      E'Beispielantwort mit Zeichen, die wie HTML aussehen:\n<script>alert(1)</script>\n<b>nicht fett</b> & <img src=x onerror=alert(1)>'),
    ('long', true, true,
      'Beispielantwort, sehr lang: Beispielmarke im Vergleich.' || (
        SELECT string_agg(format(
          E'\n\nBeispiel-Absatz %s: Dieser Text ist erfunden und füllt die Ansicht. Er nennt Röstgrad, Mahlgrad, Herkunft und Preis, damit Umbruch und Scrollen geprüft werden können.',
          n), '' ORDER BY n)
        FROM generate_series(1, 30) AS n))
  )
  INSERT INTO ai_visibility_results (
    run_id, project_id, question_version_id, engine, state, mentioned, linked,
    answer_text, sources, failure_code, provider_task_id, tag, posted_at,
    checked_at, cost_usd
  )
  SELECT r.id, main_id, v.id, c.engine,
    CASE
      WHEN a.kind IS NOT NULL THEN 'done'
      WHEN c.kind IN ('pending', 'no_answer') THEN c.kind
      ELSE 'failed'
    END,
    a.mentioned, a.linked, a.answer_text,
    CASE
      WHEN a.linked THEN jsonb_build_array(
        jsonb_build_object('url', 'https://www.example.com/ratgeber',
          'title', 'Beispielquelle: Ratgeber', 'domain', 'www.example.com'),
        jsonb_build_object('url', 'https://example.com/vergleich',
          'title', 'Beispielquelle: Vergleich', 'domain', 'example.com'))
      WHEN a.kind IS NOT NULL THEN jsonb_build_array(
        jsonb_build_object('url', 'https://magazin.example.com/kaffee',
          'title', 'Beispielquelle: Magazin', 'domain', 'magazin.example.com'))
    END,
    CASE WHEN a.kind IS NULL AND c.kind NOT IN ('pending', 'no_answer')
      THEN c.kind END,
    -- No task id: the sweep has nothing to fetch.
    NULL,
    format('sample-aiv-%s-%s-%s', r.id, v.id, c.engine),
    -- Pending rows count their 24 hours from now.
    now() - make_interval(days => 7 * c.week),
    CASE WHEN c.kind <> 'pending'
      THEN now() - make_interval(days => 7 * c.week) END,
    NULL
  FROM cells c
  JOIN ai_visibility_runs r
    ON r.cuid = format('sample-aiv-run-%s-%s', main_id, c.week)
  JOIN ai_visibility_questions q
    ON q.cuid = format('sample-aiv-q-%s-%s', main_id, c.question)
  JOIN (
    SELECT id, question_id,
      row_number() OVER (PARTITION BY question_id ORDER BY id) AS version
    FROM ai_visibility_question_versions WHERE project_id = main_id
  ) v ON v.question_id = q.id AND v.version = c.version
  LEFT JOIN answers a ON a.kind = c.kind;

  IF skipped_id IS NOT NULL THEN
    INSERT INTO ai_visibility_questions (cuid, project_id)
    SELECT format('sample-aiv-q-%s-%s', skipped_id, n), skipped_id
    FROM generate_series(1, 2) AS n;

    INSERT INTO ai_visibility_question_versions (question_id, project_id, text)
    SELECT q.id, skipped_id, v.text
    FROM (VALUES
      (1, 'Beispiel: Welche Fahrradwerkstatt ist gut?'),
      (2, 'Beispiel: Was kostet eine Inspektion fürs Rad?')
    ) AS v(question, text)
    JOIN ai_visibility_questions q
      ON q.cuid = format('sample-aiv-q-%s-%s', skipped_id, v.question)
    ORDER BY v.question;

    INSERT INTO ai_visibility_runs (cuid, project_id, period_start, "trigger",
      state, skip_reason, finished_at)
    VALUES (format('sample-aiv-run-%s-0', skipped_id), skipped_id, week0,
      'weekly', 'skipped', 'spend_limit:project_month', now());
  END IF;
END
$sample$;

COMMIT;

\echo 'AI visibility sample written. Visible only once aiVisibility.access allows it.'
