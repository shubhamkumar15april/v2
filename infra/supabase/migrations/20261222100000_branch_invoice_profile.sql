-- Branch invoice profile: the postal address printed on invoices, and the UPI ID (VPA) and payee name the desk's
-- payment QR uses (upi://pay?pa=<upi_vpa>&pn=<upi_payee_name>&am=...&cu=INR). All three are optional; NULL means
-- not set. Owners change them in Settings > Branch & policies (PATCH /settings); every session reads them on
-- GET /branches so the desk can print invoices and show the QR.
-- A QR only asks the payer's app to pay: Forge records nothing until staff confirm the payment as method UPI.
-- No functions, no data change. forge_runtime already has table-level grants on branches; the analytics roles keep
-- their column grants (they never read these columns).
ALTER TABLE forge.branches
    ADD COLUMN IF NOT EXISTS address character varying(500),
    ADD COLUMN IF NOT EXISTS upi_vpa character varying(255),
    ADD COLUMN IF NOT EXISTS upi_payee_name character varying(100);
