import { createHash, randomBytes } from "node:crypto";
import { Client } from "./client";
import type { TestDatabase } from "./test-database";

/** Uses a fresh setup token, as `supabase-setup.mjs` issues it, and returns the first branch and its signed-in owner. */
export async function setUpGym(database: TestDatabase, password: string) {
  const setupToken = randomBytes(32).toString("base64url");
  await database.admin(
    "INSERT INTO forge.setup_tokens (id,token_hash,created_at,expires_at) VALUES ('st_1',$1,now(),now()+interval '1 hour')",
    [createHash("sha256").update(setupToken).digest("hex")],
  );
  const owner = new Client(database);
  await owner.ok("GET", "/session");
  const setup = await owner.ok("POST", "/setup", {
    setupToken,
    branch: {
      name: "Main",
      timeZone: "Asia/Kolkata",
      currency: "INR",
      defaultCountryCode: "91",
      financialYearStartMonth: 4,
    },
    owner: { email: "owner@example.test", displayName: "Owner", password },
  });
  return { owner: await owner.signIn("owner@example.test", password), branchId: setup.branch.id as string };
}
