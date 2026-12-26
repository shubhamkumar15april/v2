// The status line of an external connection, word for word from the product spec (docs/product/spec.md §19). Switching a
// connection on proves nothing: it is "Connected" only after the other side has really answered or called.

export interface ConnectorState {
  enabled: boolean;
  /** Gym day of the last real exchange with the other side; null when there has been none. */
  verifiedOn: string | null;
  lastError: string | null;
  /** Gym day of `lastError`, when it is known. */
  failedOn?: string | null;
}

export function connectorStatus(state: ConnectorState | null | undefined): string {
  if (!state?.enabled) return "Not connected";
  if (state.lastError) return `Failed${state.failedOn ? ` on ${state.failedOn}` : ""}: ${state.lastError}`;
  return state.verifiedOn ? `Connected and last verified on ${state.verifiedOn}` : "Configured but not verified";
}

export function connectorTone(status: string): "active" | "danger" | "warning" | "neutral" {
  if (status.startsWith("Connected")) return "active";
  if (status.startsWith("Failed")) return "danger";
  return status.startsWith("Configured") ? "warning" : "neutral";
}
