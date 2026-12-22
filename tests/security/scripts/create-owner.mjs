// Creates the first owner of a fresh Forge server through the setup API, the way the setup wizard does, so the
// security and performance suites have an account in CI. Needs the one-time token printed by
// `apps/web/scripts/supabase-setup.mjs`. Reads FORGE_SECURITY_BASE_URL, FORGE_SETUP_TOKEN, FORGE_SECURITY_EMAIL and
// FORGE_SECURITY_PASSWORD; prints nothing secret.
const base = (process.env.FORGE_SECURITY_BASE_URL ?? "http://127.0.0.1:3005").replace(/\/+$/, "");
const { FORGE_SETUP_TOKEN: setupToken, FORGE_SECURITY_EMAIL: email, FORGE_SECURITY_PASSWORD: password } = process.env;
if (!setupToken || !email || !password) {
  console.error("FORGE_SETUP_TOKEN, FORGE_SECURITY_EMAIL and FORGE_SECURITY_PASSWORD are required.");
  process.exit(2);
}

const origin = new URL(base).origin;
let cookie = "";
async function call(method, path, body, csrf) {
  const response = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      Cookie: cookie,
      ...(csrf ? { "X-CSRF-TOKEN": csrf } : {}),
    },
    body: body && JSON.stringify(body),
  });
  const cookies = response.headers.getSetCookie().map((line) => line.split(";")[0]);
  if (cookies.length) cookie = cookies.join("; ");
  return { status: response.status, body: await response.json().catch(() => null) };
}

const session = await call("GET", "/session");
const setup = await call(
  "POST",
  "/setup",
  {
    setupToken,
    owner: { email, displayName: "Test Owner", password },
    branch: {
      name: "Test Branch",
      timeZone: "Asia/Kolkata",
      defaultCountryCode: "+91",
      currency: "INR",
      financialYearStartMonth: 4,
    },
  },
  session.body?.csrfToken,
);
if (setup.status >= 300) {
  console.error(`setup failed: ${setup.status} ${setup.body?.type ?? ""} ${setup.body?.detail ?? ""}`);
  process.exit(1);
}
console.log(`owner created on ${origin}`);
