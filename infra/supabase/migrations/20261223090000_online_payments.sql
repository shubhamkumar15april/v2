-- Online payments: the Razorpay API keys Forge needs to start a payment, and one row for every payment link it asks for.
-- Until now Forge only received Razorpay webhooks (secret_ciphertext). With the keys the desk can press "Pay now".
-- The key secret is stored encrypted, in the same envelope as secret_ciphertext. No functions, no data change.
SET search_path TO forge, extensions, public;

ALTER TABLE provider_connectors
    ADD COLUMN IF NOT EXISTS api_key_id character varying(64),
    ADD COLUMN IF NOT EXISTS api_key_ciphertext text,
    ADD COLUMN IF NOT EXISTS api_key_mask character varying(32);

-- A request to pay part or all of one invoice. `id` is sent to the provider as the link's reference, so a lost answer
-- can always be looked up again. The money itself is only ever recorded in payments and payment_allocations.
--   open       waiting for the payer
--   paid       the provider confirmed it and the payment is in the ledger (payment_id)
--   review     the provider took money that no longer fits the invoice; an owner decides
--   cancelled  replaced, or settled another way
--   expired    not paid in time
CREATE TABLE IF NOT EXISTS payment_requests (
    id text NOT NULL,
    branch_id text NOT NULL,
    invoice_id text NOT NULL,
    provider character varying(64) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    status character varying(16) NOT NULL DEFAULT 'open',
    provider_link_id character varying(64),
    pay_url character varying(255),
    provider_payment_id character varying(64),
    payment_id text,
    last_error character varying(300),
    expires_at timestamp with time zone NOT NULL,
    last_checked_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_payment_requests" PRIMARY KEY (id),
    CONSTRAINT "FK_payment_requests_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_requests_invoices_invoice_id" FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE,
    CONSTRAINT "FK_payment_requests_payments_payment_id" FOREIGN KEY (payment_id) REFERENCES payments (id),
    CONSTRAINT "CK_payment_requests_amount" CHECK (amount_minor > 0),
    CONSTRAINT "CK_payment_requests_status" CHECK (status IN ('open', 'paid', 'review', 'cancelled', 'expired'))
);

-- One live request per invoice: two desks pressing Pay now share it. Also serves every lookup by invoice.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_payment_requests_open_invoice"
    ON payment_requests (invoice_id) WHERE status = 'open';

REVOKE ALL ON payment_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON payment_requests TO forge_runtime;

RESET search_path;
