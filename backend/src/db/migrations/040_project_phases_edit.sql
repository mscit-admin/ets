-- ETS — a new permission for entering per-sub-item completion on the project-phases screen (/phases).
--
--   prj_edit — may edit the completion % of the project phases' sub-items on the project-phases data-entry screen.
--
-- This is separate from editing the phases STRUCTURE (names, weights, sub-items, the auto link), which stays with
-- cfg | apv_final on the settings editor. Viewing the screen is gated by prj_view (migration 036).
--
-- Default: granted to the same roles that already hold prj_view's grant (project managers / administrators who hold
-- 'cfg' OR 'apv_final'); administrators can grant it to data-entry roles per-role or per-user afterwards.
--
-- Idempotent and forward-only: a set-union that only adds the permission when missing. Per-user overrides
-- (user_permissions) are untouched. seed.js carries the same grant, so a fresh database matches this migration.
-- Rollback note: this grant is additive and harmless; rolling the application back to a build without the feature
-- needs no down-migration (the extra permission is simply never checked).

UPDATE roles
  SET permissions = (SELECT array_agg(DISTINCT p) FROM unnest(permissions || ARRAY['prj_edit']) AS p)
  WHERE NOT ('prj_edit' = ANY(permissions))
    AND ('cfg' = ANY(permissions) OR 'apv_final' = ANY(permissions));
