// @vitest-environment jsdom
// The demo banner's role is who is signed in: a screen that is already open shows that person's answers at once.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/shared/config/mode", async (original) => ({ ...(await original<object>()), isDemoMode: () => true }));

import { DemoSession } from "@/demo/demo-session";
import { DemoStoreProvider, useDemoStore } from "@/demo/demo-store";
import { useApiRead } from "@/shared/api/use-api-read";
import { SessionContext } from "@/shared/auth/session-context";

function SignedInAs() {
  const { data } = useApiRead(
    "account",
    async (apiFetch) => (await apiFetch<{ roles: { role: string }[] }>("/api/v1/me/account")).data,
    "Could not load.",
  );
  return <p>Signed in as {data?.roles[0]?.role ?? "nobody"}</p>;
}

function Banner() {
  const { setActiveRole } = useDemoStore();
  return <button onClick={() => setActiveRole("org_head")}>Be the Head</button>;
}

/** The signed-out session the demo starts from. */
const outside = { user: null, authenticated: false, branches: [] } as unknown as React.ContextType<
  typeof SessionContext
>;

afterEach(cleanup);

it("answers an open screen again when the role changes", async () => {
  render(
    <SessionContext.Provider value={outside}>
      <DemoStoreProvider>
        <Banner />
        <DemoSession>
          <SignedInAs />
        </DemoSession>
      </DemoStoreProvider>
    </SessionContext.Provider>,
  );
  await screen.findByText("Signed in as owner");
  fireEvent.click(screen.getByText("Be the Head"));
  await screen.findByText("Signed in as org_head");
});
