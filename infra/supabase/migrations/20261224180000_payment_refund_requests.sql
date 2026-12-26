-- Refunds sent back through Razorpay: one row for every refund an owner asks Razorpay for.
-- The ledger (refunds, payment_allocations) is written only when Razorpay says the money went back, so this table holds
-- what was asked, the invoice split that was checked, and how it ended. `id` is sent to Razorpay as the refund's
-- idempotency key and receipt, so a lost answer can always be looked up again. No functions, no data change.
--   pending    asked for; Razorpay has not confirmed it yet
--   processed  the money went back and the refund is in the ledger (refund_id)
--   failed     Razorpay refused it or could not complete it; nothing is in the ledger
--   review     the money went back but no longer fits the payment; an owner decides
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS payment_refund_requests (
    id text NOT NULL,
    branch_id text NOT NULL,
    payment_id text NOT NULL,
    provider character varying(64) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    reason character varying(300) NOT NULL,
    deallocations jsonb NOT NULL DEFAULT '[]',
    status character varying(16) NOT NULL DEFAULT 'pending',
    provider_refund_id character varying(64),
    refund_id text,
    last_error character varying(300),
    last_checked_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_payment_refund_requests" PRIMARY KEY (id),
    CONSTRAINT "FK_payment_refund_requests_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_refund_requests_payments_payment_id" FOREIGN KEY (payment_id) REFERENCES payments (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_refund_requests_refunds_refund_id" FOREIGN KEY (refund_id) REFERENCES refunds (id),
    CONSTRAINT "CK_payment_refund_requests_amount" CHECK (amount_minor > 0),
    CONSTRAINT "CK_payment_refund_requests_status" CHECK (status IN ('pending', 'processed', 'failed', 'review'))
);

-- One refund on its way per payment, so the invoice split that was checked cannot go stale. The five-minute job also
-- reads the waiting ones through it.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_payment_refund_requests_pending_payment"
    ON payment_refund_requests (payment_id) WHERE status = 'pending';

-- GET /payments/{id} lists a payment's requests, oldest first.
CREATE INDEX IF NOT EXISTS "IX_payment_refund_requests_payment_id_created_at"
    ON payment_refund_requests (payment_id, created_at);

REVOKE ALL ON payment_refund_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON payment_refund_requests TO forge_runtime;

RESET search_path;
