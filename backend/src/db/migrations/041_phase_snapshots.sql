-- ETS 1.12.81 — historical trend of the project-phases progress.
--
-- progress_snapshots already holds one row per day (taken hourly by the API, the latest value of the day wins) with
-- the whole-project progress. This adds the project-phases roll-up to that same row so the status page can draw the
-- phases' trend, pace (% per day) and forecast close date — no new table and no new scheduler.
--
--   phases: { "pct": <overall project-phases %>, "ph": { "<phase key>": <effective %> } }   (empty {} on old rows)
--
-- Additive and idempotent. Rollback-safe: rolling the application back to a build without the feature simply stops
-- reading and writing the column; no down-migration is needed (old rows keep '{}', which the readers treat as "no
-- phase history yet").

ALTER TABLE progress_snapshots ADD COLUMN IF NOT EXISTS phases jsonb NOT NULL DEFAULT '{}';
