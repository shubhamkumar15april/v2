-- Indexes for thousands of members in every branch. Each one is used by the named query on 50,000 members and two years
-- of history; the measurements are in docs/architecture/scale-hardening.md.

-- A member's bookings: portal, member profile, deletion.
CREATE INDEX IF NOT EXISTS ix_forge_bookings_member ON forge.bookings (member_id, class_id);
-- A member's membership history.
CREATE INDEX IF NOT EXISTS ix_forge_membership_events_membership ON forge.membership_events (membership_id, created_at DESC, id DESC);
-- A trainer's members.
CREATE INDEX IF NOT EXISTS ix_forge_trainer_assignments_current ON forge.trainer_assignments (trainer_id, member_id) WHERE assigned_to IS NULL;
-- Who is active today, and which plans end near a day: dashboard, renewals, alerts.
CREATE INDEX IF NOT EXISTS ix_forge_memberships_branch_status_end ON forge.memberships (branch_id, status, end_date) INCLUDE (member_id, start_date);
-- The shift list opens on a range of days.
CREATE INDEX IF NOT EXISTS ix_forge_staff_shifts_branch_ends ON forge.staff_shifts (branch_id, ends_at);
-- Newest-first lists that page by the millisecond, as their cursors do. date_trunc on a timestamptz cannot be indexed;
-- on the same moment written in UTC it can, and it sorts the same.
CREATE INDEX IF NOT EXISTS ix_forge_reminder_jobs_branch_newest ON forge.reminder_jobs
  (branch_id, (date_trunc('milliseconds', created_at AT TIME ZONE 'UTC')) DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_forge_biometric_punches_branch_newest ON forge.biometric_punch_events
  (branch_id, (date_trunc('milliseconds', punch_at AT TIME ZONE 'UTC')) DESC,
   (date_trunc('milliseconds', created_at AT TIME ZONE 'UTC')) DESC, id DESC);
