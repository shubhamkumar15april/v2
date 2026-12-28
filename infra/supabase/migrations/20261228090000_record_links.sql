-- Links between records, enforced by the database. Until now only 42 of 183 link columns were: an allocation could name
-- an invoice that does not exist, and a payment of one branch a member of another, with nothing noticing.
--
-- * Where parent and child both carry branch_id, the key holds both, so a record cannot point into another branch.
-- * NOT VALID: new and changed rows are checked from now on; rows already there are not, so old data cannot stop this
--   update. infra/supabase/pending/validate_record_links.sql checks those later.
-- * No cascade: deleting something that is still used is refused. Member deletion already removes what it may remove.
-- * A saved row briefly locks the record it names (FOR KEY SHARE). Code that locks a member and something of theirs
--   takes the member first.
-- Left out on purpose:
--   created_by, recorded_by and the like (jobs write system: names there); audit events, tombstones, erasure tasks and
--   reconciliation incidents (they outlive what they name); payment_webhook_events.invoice_id (copied from the payment
--   provider's message, stored even when it matches nothing); short-lived rows (mfa_challenges, idempotency_records).
-- No functions, no change to existing data.
SET search_path TO forge, extensions, public;
-- Rather give up and be run again than hold up the gym behind a long transaction.
SET lock_timeout = '10s';

-- What the two-column keys point at. PostgreSQL also uses these to look the record up on every save.
ALTER TABLE members ADD CONSTRAINT "UQ_members_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE memberships ADD CONSTRAINT "UQ_memberships_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE invoices ADD CONSTRAINT "UQ_invoices_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE payments ADD CONSTRAINT "UQ_payments_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE classes ADD CONSTRAINT "UQ_classes_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE trainers ADD CONSTRAINT "UQ_trainers_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE inventory_items ADD CONSTRAINT "UQ_inventory_items_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE leads ADD CONSTRAINT "UQ_leads_branch_id_id" UNIQUE (branch_id, id);
ALTER TABLE assets ADD CONSTRAINT "UQ_assets_branch_id_id" UNIQUE (branch_id, id);

-- Visits, classes and memberships
ALTER TABLE attendance ADD CONSTRAINT "FK_attendance_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT "FK_bookings_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE bookings ADD CONSTRAINT "FK_bookings_classes_class_id"
    FOREIGN KEY (branch_id, class_id) REFERENCES classes (branch_id, id) NOT VALID;
ALTER TABLE classes ADD CONSTRAINT "FK_classes_trainers_trainer_id"
    FOREIGN KEY (branch_id, trainer_id) REFERENCES trainers (branch_id, id) NOT VALID;
ALTER TABLE memberships ADD CONSTRAINT "FK_memberships_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE memberships ADD CONSTRAINT "FK_memberships_plan_versions_plan_version_id"
    FOREIGN KEY (plan_version_id) REFERENCES plan_versions (id) NOT VALID;
ALTER TABLE memberships ADD CONSTRAINT "FK_memberships_memberships_previous_membership_id"
    FOREIGN KEY (branch_id, previous_membership_id) REFERENCES memberships (branch_id, id) NOT VALID;
ALTER TABLE freezes ADD CONSTRAINT "FK_freezes_memberships_membership_id"
    FOREIGN KEY (branch_id, membership_id) REFERENCES memberships (branch_id, id) NOT VALID;
ALTER TABLE membership_events ADD CONSTRAINT "FK_membership_events_memberships_membership_id"
    FOREIGN KEY (branch_id, membership_id) REFERENCES memberships (branch_id, id) NOT VALID;
ALTER TABLE renewal_follow_ups ADD CONSTRAINT "FK_renewal_follow_ups_memberships_membership_id"
    FOREIGN KEY (branch_id, membership_id) REFERENCES memberships (branch_id, id) NOT VALID;

-- Money
ALTER TABLE invoices ADD CONSTRAINT "FK_invoices_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE invoices ADD CONSTRAINT "FK_invoices_memberships_membership_id"
    FOREIGN KEY (branch_id, membership_id) REFERENCES memberships (branch_id, id) NOT VALID;
ALTER TABLE invoice_lines ADD CONSTRAINT "FK_invoice_lines_plan_versions_plan_version_id"
    FOREIGN KEY (plan_version_id) REFERENCES plan_versions (id) NOT VALID;
ALTER TABLE payments ADD CONSTRAINT "FK_payments_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE payment_allocations ADD CONSTRAINT "FK_payment_allocations_payments_payment_id"
    FOREIGN KEY (branch_id, payment_id) REFERENCES payments (branch_id, id) NOT VALID;
ALTER TABLE payment_allocations ADD CONSTRAINT "FK_payment_allocations_invoices_invoice_id"
    FOREIGN KEY (branch_id, invoice_id) REFERENCES invoices (branch_id, id) NOT VALID;
ALTER TABLE payment_allocations ADD CONSTRAINT "FK_payment_allocations_refunds_refund_id"
    FOREIGN KEY (refund_id) REFERENCES refunds (id) NOT VALID;
ALTER TABLE refunds ADD CONSTRAINT "FK_refunds_payments_payment_id"
    FOREIGN KEY (branch_id, payment_id) REFERENCES payments (branch_id, id) NOT VALID;
ALTER TABLE payment_webhook_events ADD CONSTRAINT "FK_payment_webhook_events_payments_payment_id"
    FOREIGN KEY (branch_id, payment_id) REFERENCES payments (branch_id, id) NOT VALID;
ALTER TABLE inventory_movements ADD CONSTRAINT "FK_inventory_movements_inventory_items_item_id"
    FOREIGN KEY (branch_id, item_id) REFERENCES inventory_items (branch_id, id) NOT VALID;
ALTER TABLE expenses ADD CONSTRAINT "FK_expenses_expenses_reverses_expense_id"
    FOREIGN KEY (reverses_expense_id) REFERENCES expenses (id) NOT VALID;

-- People and what is kept about them
ALTER TABLE users ADD CONSTRAINT "FK_users_members_member_id"
    FOREIGN KEY (member_id) REFERENCES members (id) NOT VALID;
ALTER TABLE users ADD CONSTRAINT "FK_users_trainers_trainer_id"
    FOREIGN KEY (trainer_id) REFERENCES trainers (id) NOT VALID;
ALTER TABLE mfa_credentials ADD CONSTRAINT "FK_mfa_credentials_users_user_id"
    FOREIGN KEY (user_id) REFERENCES users (id) NOT VALID;
ALTER TABLE mfa_recovery_codes ADD CONSTRAINT "FK_mfa_recovery_codes_users_user_id"
    FOREIGN KEY (user_id) REFERENCES users (id) NOT VALID;
ALTER TABLE trainer_assignments ADD CONSTRAINT "FK_trainer_assignments_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE trainer_assignments ADD CONSTRAINT "FK_trainer_assignments_trainers_trainer_id"
    FOREIGN KEY (branch_id, trainer_id) REFERENCES trainers (branch_id, id) NOT VALID;
ALTER TABLE consents ADD CONSTRAINT "FK_consents_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE assessments ADD CONSTRAINT "FK_assessments_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE assessments ADD CONSTRAINT "FK_assessments_consents_consent_id"
    FOREIGN KEY (consent_id) REFERENCES consents (id) NOT VALID;
ALTER TABLE workout_plans ADD CONSTRAINT "FK_workout_plans_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE workout_plans ADD CONSTRAINT "FK_workout_plans_trainers_trainer_id"
    FOREIGN KEY (branch_id, trainer_id) REFERENCES trainers (branch_id, id) NOT VALID;
ALTER TABLE workout_plan_versions ADD CONSTRAINT "FK_workout_plan_versions_workout_plans_plan_id"
    FOREIGN KEY (plan_id) REFERENCES workout_plans (id) NOT VALID;
ALTER TABLE leads ADD CONSTRAINT "FK_leads_members_converted_member_id"
    FOREIGN KEY (branch_id, converted_member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE lead_activities ADD CONSTRAINT "FK_lead_activities_leads_lead_id"
    FOREIGN KEY (branch_id, lead_id) REFERENCES leads (branch_id, id) NOT VALID;
ALTER TABLE legal_holds ADD CONSTRAINT "FK_legal_holds_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE deletion_requests ADD CONSTRAINT "FK_deletion_requests_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE export_artifacts ADD CONSTRAINT "FK_export_artifacts_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE biometric_punch_events ADD CONSTRAINT "FK_biometric_punch_events_members_member_id"
    FOREIGN KEY (branch_id, member_id) REFERENCES members (branch_id, id) NOT VALID;
ALTER TABLE biometric_punch_events ADD CONSTRAINT "FK_biometric_punch_events_attendance_attendance_id"
    FOREIGN KEY (attendance_id) REFERENCES attendance (id) NOT VALID;
ALTER TABLE maintenance_tasks ADD CONSTRAINT "FK_maintenance_tasks_assets_asset_id"
    FOREIGN KEY (branch_id, asset_id) REFERENCES assets (branch_id, id) NOT VALID;

-- Records that only name their branch
ALTER TABLE plans ADD CONSTRAINT "FK_plans_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE trainers ADD CONSTRAINT "FK_trainers_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE classes ADD CONSTRAINT "FK_classes_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE leads ADD CONSTRAINT "FK_leads_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE expenses ADD CONSTRAINT "FK_expenses_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE assets ADD CONSTRAINT "FK_assets_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;
ALTER TABLE inventory_items ADD CONSTRAINT "FK_inventory_items_branches_branch_id"
    FOREIGN KEY (branch_id) REFERENCES branches (id) NOT VALID;

RESET lock_timeout;
RESET search_path;
