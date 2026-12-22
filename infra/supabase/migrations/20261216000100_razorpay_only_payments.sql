-- Payments are collected through Razorpay only (Stripe and custom signed gateways removed).
-- Existing non-Razorpay payment connectors are switched off and their secrets dropped: an owner re-enters the
-- Razorpay webhook secret before enabling. The CHECK keeps any other payment provider out from now on.
SET search_path TO forge, extensions, public;

UPDATE provider_connectors
SET provider = 'razorpay',
    enabled = false,
    secret_ciphertext = NULL,
    secret_mask = NULL,
    last_error = 'Disabled: only Razorpay is supported for payments. Enter the Razorpay webhook secret to enable.',
    version = version + 1,
    updated_at = now()
WHERE category = 'payment' AND provider <> 'razorpay';

ALTER TABLE provider_connectors
  ADD CONSTRAINT "CK_provider_connectors_payment_razorpay" CHECK (category <> 'payment' OR provider = 'razorpay');
