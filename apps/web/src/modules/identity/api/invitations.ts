// Opening and accepting an invitation, before there is a session.
import type { components } from "@/generated/api-schema";
import type { ApiFetch } from "@/shared/auth/session-context";

type Schemas = components["schemas"];
export type OpenInvitation = Schemas["InvitationLookupDto"];

export async function lookUpInvitation(apiFetch: ApiFetch, token: string): Promise<OpenInvitation> {
  const { data } = await apiFetch<OpenInvitation>("/api/v1/auth/invitations/lookup", {
    method: "POST",
    body: { token },
  });
  return data;
}

/** Emails a code to the invited address, which shows that whoever sets the password can read its mail. */
export async function sendInvitationCode(apiFetch: ApiFetch, token: string): Promise<void> {
  await apiFetch<OpenInvitation>("/api/v1/auth/invitations/lookup", {
    method: "POST",
    body: { token, sendCode: true },
  });
}

export async function acceptInvitation(
  apiFetch: ApiFetch,
  input: Schemas["AcceptInvitationRequest"],
): Promise<Schemas["InvitationAcceptedDto"]> {
  const { data } = await apiFetch<Schemas["InvitationAcceptedDto"]>("/api/v1/auth/invitations/accept", {
    method: "POST",
    body: input,
  });
  return data;
}
