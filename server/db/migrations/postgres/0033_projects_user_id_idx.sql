-- Only the FK constraint existed on projects.user_id -- no index -- so
-- project.repo.ts#listByUser and #listByUserAfterId (filtered on userId,
-- the latter also ordered by id) full-scanned `projects` on every call.
-- (user_id, id) covers the equality filter and, for listByUserAfterId, lets
-- the planner satisfy `WHERE user_id = ? AND id > ? ORDER BY id` directly
-- from the index.
CREATE INDEX IF NOT EXISTS "projects_user_id_idx" ON "projects" USING btree ("user_id","id");
