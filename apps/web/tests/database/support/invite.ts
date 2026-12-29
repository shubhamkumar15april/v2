import type { TestDatabase } from "./test-database";
import { Client } from "./client";
import { sentCodes } from "./fake-auth";

export const emailOf = (name: string) => `${name}@example.test`;

/** Accepts an invitation's token as the invited person, who then signs in. */
export async function accept(database: TestDatabase, name: string, token: string, password: string) {
  const visitor = new Client(database);
  await visitor.ok("GET", "/session");
  await visitor.ok("POST", "/auth/invitations/lookup", { token, sendCode: true });
  const code = sentCodes.get(`email:${emailOf(name)}`);
  await visitor.ok("POST", "/auth/invitations/accept", { token, password, code });
  return new Client(database).signIn(emailOf(name), password);
}

/** Invites a new person and accepts for them. Needs FORGE_EMAIL_CODES. */
export async function invitePerson(
  database: TestDatabase,
  by: Client,
  password: string,
  { name, role, branchId }: { name: string; role: string; branchId: string | null },
) {
  const invitation = await by.ok("POST", "/invitations", {
    email: emailOf(name),
    displayName: name,
    role,
    branchId,
    currentPassword: password,
  });
  return { client: await accept(database, name, invitation.token, password), invitation };
}
