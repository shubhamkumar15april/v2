-- An invoice keeps the names and address it was issued with: a member or branch that is renamed later no longer changes
-- what a reprint of an old invoice says. Written with the invoice (features/billing.ts recordInvoice, InvoiceStore.cs);
-- anonymizing a member overwrites the stored name too. No tax fields: that waits for decision D-17.
SET LOCAL lock_timeout = '10s';

ALTER TABLE forge.invoices
  ADD COLUMN billed_to_name text,
  ADD COLUMN issued_by_name text,
  ADD COLUMN issued_by_address text;

-- What was printed in the past was never kept. Existing invoices keep what a reprint says today.
UPDATE forge.invoices i
SET billed_to_name = m.first_name || ' ' || m.last_name, issued_by_name = b.name, issued_by_address = b.address
FROM forge.branches b, forge.members m
WHERE b.id = i.branch_id AND m.id = i.member_id AND m.branch_id = i.branch_id;

-- The newest migration ends with its own version. GET /health compares it with the version the code was built for
-- (platform/schema-version.ts, DatabaseHealthProbe.cs); tests fail when a new migration forgets it.
COMMENT ON SCHEMA forge IS 'schema version 20261228110000';
