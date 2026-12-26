// The UPI ID (VPA) rule, shared by the settings form, the demo store and the payment QR.

/** Same rule as the server (admin.ts `UPI_VPA_PATTERN`, .NET `BranchProfileInput`). */
export const UPI_VPA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}@[A-Za-z][A-Za-z0-9.-]{1,49}$/;

/** True for a well-formed UPI ID such as `forgegym@okaxis`. */
export function isUpiVpa(value: string): boolean {
  return UPI_VPA_PATTERN.test(value.trim());
}
