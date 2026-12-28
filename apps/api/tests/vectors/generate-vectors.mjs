// Generates cross-language parity vectors by executing the real TypeScript BFF code.
// Run from the repository root:
//   node --no-warnings --experimental-transform-types --conditions=react-server --import ./apps/api/tests/vectors/register.mjs apps/api/tests/vectors/generate-vectors.mjs
// Output: apps/api/tests/vectors/parity-vectors.json (committed; consumed by the xUnit suites).
import { writeFileSync } from "node:fs";
import { argon2Sync, createCipheriv, createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const secret = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw"; // fixed test-only key (32 bytes, base64url)
process.env.FORGE_APP_SECRET = secret;

const crypto = await import("../../../web/src/server/platform/crypto.ts");
const dates = await import("../../../web/src/server/domain/dates.ts");
const bio = await import("../../../web/src/server/platform/biometric-idms.ts");
const pagination = await import("../../../web/src/server/api/pagination.ts");
const credentials = await import("../../../web/src/server/features/identity/credentials.ts");
const members = await import("../../../web/src/server/services/member-records.ts");
const classes = await import("../../../web/src/server/features/classes.ts");
const health = await import("../../../web/src/server/platform/health-crypto.ts");

// --- Argon2id PHC strings from Node's OpenSSL-backed implementation (independent of the .NET library) ---
function argon2idPhc(password, saltHex, memory, passes, parallelism) {
  const salt = Buffer.from(saltHex, "hex");
  const tag = argon2Sync("argon2id", {
    message: Buffer.from(password, "utf8"),
    nonce: salt,
    parallelism,
    tagLength: 32,
    memory,
    passes,
  });
  const b64 = (b) => b.toString("base64").replace(/=+$/, "");
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(tag)}`;
}

// --- services/idempotency.ts canonical() (not exported; copied verbatim) ---
function canonical(input) {
  if (Array.isArray(input)) return `[${input.map(canonical).join(",")}]`;
  if (typeof input === "object" && input !== null) {
    return `{${Object.keys(input)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(input[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(input);
}

// --- identity/mfa.ts protectMfa() (module-private; same algorithm) ---
function protectMfa(value, userId, keyId, keyB64) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyB64, "base64url"), nonce);
  cipher.setAAD(Buffer.from(`forge-mfa:${userId}`));
  const encrypted = Buffer.concat([cipher.update(value, "ascii"), cipher.final()]);
  const payload = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
  return keyId === null ? payload : `${keyId}.${payload}`;
}

const csrfToken = "Abc_DEF-ghijklmnopqrstuvwxyz0123456789ABCDE";
const canonicalInputs = [
  '{"b":1,"a":[3,2,{"z":null,"y":true}],"c":"x"}',
  '{"amountMinor":1250,"currency":"INR","allocations":[{"invoiceId":"inv_1","amountMinor":"1250"}]}',
  '{"note":"line\\nbreak \\"quoted\\" \\\\ tab\\t ctrl\\u0001 emoji \\ud83d\\ude00 lone \\udc00 < / é"}',
  '{"n1":1.0,"n2":1e21,"n3":1e-7,"n4":0.000001,"n5":123456789012345680000,"n6":-0.5,"n7":1.5e300,"n8":12345678901234567890}',
  '{"B":1,"a":2,"_":3,"Z":4,"é":5}',
  '{"dup":1,"dup":2}',
  "[]",
];

const zones = ["Asia/Kolkata", "America/New_York", "Europe/London", "Australia/Lord_Howe", "UTC"];
const instants = [
  "2026-01-01T00:00:00.000Z",
  "2026-03-08T06:59:59.000Z",
  "2026-03-08T07:00:00.000Z",
  "2026-11-01T05:30:00.000Z",
  "2026-06-15T18:29:59.999Z",
  "2026-12-31T23:59:59.999Z",
];
const walls = [
  ["2026-03-08", "02:30:00"],
  ["2026-11-01", "01:30:00"],
  ["2026-03-29", "01:30:00"],
  ["2026-10-25", "01:30:00"],
  ["2026-07-01", "00:00:00"],
  ["2026-04-05", "01:45:00"],
];

const fakeContext = { session: { branchId: "br_0123456789abcdef0123456789abcdef" }, query: new URLSearchParams() };
const page = pagination.finalizeKeysetPage(
  [
    { id: "mem_1", createdAt: "2026-12-01T10:00:00.000Z" },
    { id: "mem_2", createdAt: "2026-12-01T09:00:00.000Z" },
    { id: "mem_3", createdAt: "x" },
  ],
  2,
  fakeContext,
  "members:active",
  (row) => ({ createdAt: row.createdAt, id: row.id }),
);

const mfaKey = randomBytes(32).toString("base64url");
const healthKey = randomBytes(32).toString("base64url");
process.env.FORGE_HEALTH_KEYS = JSON.stringify({ "hd-v2": healthKey });
const healthRecord = { branchId: "br_1", memberId: "mem_1", assessmentId: "asm_1" };
function sealWith(keyId, payload, record) {
  process.env.FORGE_HEALTH_KEY_ID = keyId;
  try {
    return health.sealHealth(payload, record);
  } finally {
    delete process.env.FORGE_HEALTH_KEY_ID;
  }
}
const vectors = {
  appSecret: secret,
  signature: [
    { input: `csrf:${csrfToken}`, output: crypto.signature(`csrf:${csrfToken}`) },
    { input: "payload-é", output: crypto.signature("payload-é") },
  ],
  hash: [
    { input: "abc", output: crypto.hash("abc") },
    { input: "forge_session_token_é", output: crypto.hash("forge_session_token_é") },
  ],
  csrf: { token: csrfToken, header: crypto.signature(`csrf:${csrfToken}`) },
  connector: [
    { plaintext: "idms-api-key-123", aad: null, ciphertext: bio.encryptApiKey("idms-api-key-123") },
    {
      plaintext: "secret with ünïcode",
      aad: "br_1:conn_9",
      ciphertext: bio.encryptApiKey("secret with ünïcode", "br_1:conn_9"),
    },
  ],
  mask: [
    ["ab", bio.maskApiKey("ab")],
    ["  abcd  ", bio.maskApiKey("  abcd  ")],
    ["supersecret-9876", bio.maskApiKey("supersecret-9876")],
  ],
  health: {
    keys: { "hd-v2": healthKey },
    record: healthRecord,
    envelopes: [
      { measuresJson: "{\"weightKg\": 72.5}", notes: "Knee — avoid lunges", stored: sealWith("app", { measuresJson: "{\"weightKg\": 72.5}", notes: "Knee — avoid lunges" }, healthRecord) },
      { measuresJson: "{}", notes: null, stored: sealWith("hd-v2", { measuresJson: "{}", notes: null }, healthRecord) },
    ],
  },
  mfa: {
    keys: { "mfa-v1": mfaKey },
    envelopes: [
      {
        userId: "usr_0123456789abcdef0123456789abcdef",
        secret: "JBSWY3DPEHPK3PXP",
        envelope: protectMfa("JBSWY3DPEHPK3PXP", "usr_0123456789abcdef0123456789abcdef", "app", secret),
      },
      {
        userId: "usr_fedcba9876543210fedcba9876543210",
        secret: "KRSXG5CTMVRXEZLU",
        envelope: protectMfa("KRSXG5CTMVRXEZLU", "usr_fedcba9876543210fedcba9876543210", "mfa-v1", mfaKey),
      },
      {
        userId: "usr_legacy",
        secret: "GEZDGNBVGY3TQOJQ",
        envelope: protectMfa("GEZDGNBVGY3TQOJQ", "usr_legacy", null, secret),
      },
    ],
  },
  cursor: {
    branchId: fakeContext.session.branchId,
    filter: "members:active",
    nextCursor: page.nextCursor,
    after: { createdAt: "2026-12-01T09:00:00.000Z", id: "mem_2" },
  },
  canonical: canonicalInputs.map((raw) => {
    const parsed = JSON.parse(raw);
    const text = canonical(parsed);
    return {
      raw,
      canonical: text,
      fingerprint: createHash("sha256").update(`POST|/api/v1/payments|${text}`).digest("hex"),
    };
  }),
  // identity/credentials.ts providerPassword(): bcrypt input boundary (72 UTF-8 bytes) and the forge-h: prefix rule.
  providerPassword: [
    "correct horse battery staple",
    "a".repeat(72),
    "a".repeat(73),
    "पासवर्ड-बहुत-लंबा-है-पासवर्ड-बहुत",
    "forge-h:looks-already-encoded",
    "emoji 🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐",
  ].map((input) => ({ input, bytes: Buffer.byteLength(input, "utf8"), output: credentials.providerPassword(input) })),
  argon2id: {
    rfc9106: {
      password: "01".repeat(32),
      salt: "02".repeat(16),
      secret: "03".repeat(8),
      associatedData: "04".repeat(12),
      memory: 32,
      passes: 3,
      parallelism: 4,
      tag: argon2Sync("argon2id", {
        message: Buffer.alloc(32, 1),
        nonce: Buffer.alloc(16, 2),
        secret: Buffer.alloc(8, 3),
        associatedData: Buffer.alloc(12, 4),
        parallelism: 4,
        tagLength: 32,
        memory: 32,
        passes: 3,
      }).toString("hex"),
    },
    phc: [
      {
        password: "correct horse battery staple",
        phc: argon2idPhc("correct horse battery staple", "000102030405060708090a0b0c0d0e0f", 19456, 2, 1),
      },
      {
        password: "पासवर्ड 🔐 ünïcode",
        phc: argon2idPhc("पासवर्ड 🔐 ünïcode", "f0e1d2c3b4a5968778695a4b3c2d1e0f", 19456, 2, 1),
      },
      {
        password: "legacy-weaker-params",
        phc: argon2idPhc("legacy-weaker-params", "1111111111111111aaaaaaaaaaaaaaaa", 4096, 1, 1),
      },
    ],
  },
  numbers: [
    0,
    -0,
    1,
    -1,
    0.1,
    1 / 3,
    1e21,
    1e20,
    123456789012345680000,
    1e-6,
    1e-7,
    1.5e-10,
    2 ** 53,
    2 ** 53 + 2,
    9.999999999999999e22,
    5e-324,
    1.7976931348623157e308,
    100,
    0.000123,
    123.456,
  ].map((n) => ({ value: n, text: String(n) })),
  phones: (() => {
    const inputs = [
      "9876543210", "98765 43210", "+91 98765 43210", "+919876543210", "091-98765-43210", "0091 98765 43210",
      "919876543210", "(022) 2345 6789", "02223456789", "+91 22 2345 6789", "12345", "1234567890", "0000000000",
      "98765432101", "+1 415 555 2671", "4155552671", "(415) 555-2671", "1-415-555-2671", "+44 20 7946 0958",
      "020 7946 0958", "07400 123456", "+447400123456", "+971 50 123 4567", "050 123 4567", "+7 912 345-67-89",
      "8 912 345-67-89", "+61 412 345 678", "0412 345 678", "+65 8123 4567", "81234567", "+47 412 34 567",
      "41234567", "+599 9 461 2345", "+1-800-FLOWERS", "98765abc10", "+91 98765 43210 ext 12", "phone: 9876543210",
      "+", "++919876543210", "  9876543210  ", "+0 123", "+999 1234567", "+86 138 0013 8000", "13800138000",
    ];
    const codes = ["+91", "91", "+1", "+44", "+971", "+7", "+61", "+65", "+47", "+599", "+86", "+999", "+262"];
    const out = [];
    for (const code of codes) {
      for (const raw of inputs) {
        try {
          out.push({ code, raw, result: members.normalizePhone(raw, code) });
        } catch (error) {
          if (!error.status) throw error; // A broken script, not an answer from Forge.
          out.push({ code, raw, error: error.message });
        }
      }
    }
    return out;
  })(),
  meetingUrls: (() => {
    const urls = [
      "https://meet.google.com/abc-defg-hij", "https://MEET.GOOGLE.COM/abc-defg-hij", "https://meet.google.com",
      "https://meet.google.com/abc?authuser=0#x", "  https://meet.google.com/abc  ", "http://meet.google.com/abc",
      "https://user:pw@meet.google.com/abc", "https://user@meet.google.com/abc", "https://meet.google.com.evil.com/abc",
      "https://zoom.us/j/123456789?pwd=abc", "https://us02web.zoom.us/j/123", "https://ZOOM.us/j/1", "https://evilzoom.us/j/1",
      "https://zoom.us.evil.com/j/1", "https://meet.google.com:443/abc", "https://meet.google.com:8443/abc",
      "https://meet.google.com/a b", "https://meet.google.com/caf\u00e9", "https://meet.google.com/%7Euser", "https://meet.google.com/./a/../b",
      "https:meet.google.com/abc", "https:/meet.google.com/abc", "https:\\\\meet.google.com\\abc", "HTTPS://meet.google.com/abc",
      "meet.google.com/abc", "not a url", "https://", "https://meet.google.com/abc\ttab", "https://meet.google.com/abc?q=a b",
      "https://xn--mt-fka.google.com/", "https://meet.google.com./abc", "", 42, null,
    ];
    const out = [];
    for (const mode of ["in_person", "google_meet", "zoom", "hybrid", "teams"]) {
      for (const url of urls) {
        try {
          out.push({ mode, url, result: classes.delivery(mode, url, "Studio 1") });
        } catch (error) {
          if (!error.status) throw error; // A broken script, not an answer from Forge.
          out.push({ mode, url, error: error.message });
        }
      }
    }
    return out;
  })(),
  dates: {
    gymDay: zones.flatMap((zone) => instants.map((at) => ({ zone, at, day: dates.gymDay(zone, new Date(at)) }))),
    formatLocal: zones.flatMap((zone) =>
      instants.map((at) => ({ zone, at, text: dates.formatBranchLocalDateTime(zone, new Date(at)) })),
    ),
    localToUtc: zones.flatMap((zone) =>
      walls.map(([d, t]) => ({ zone, date: d, time: t, utc: dates.branchLocalToUtc(zone, d, t).toISOString() })),
    ),
    addDays: [
      ["2026-02-27", 2],
      ["2026-12-31", 1],
      ["2028-02-28", 1],
      ["2026-03-01", -1],
      ["2026-01-31", 365],
    ].map(([d, n]) => ({ date: d, days: n, result: dates.addDays(d, n) })),
    punches: [
      ["Asia/Kolkata", "2026-12-12 07:15:00"],
      ["Asia/Kolkata", "2026-12-12T07:15"],
      ["America/New_York", "2026-03-08T02:30:00"],
      ["UTC", "2026-12-12T07:15:00Z"],
      ["Asia/Kolkata", "2026-12-12T07:15:00+05:30"],
      ["Asia/Kolkata", "  "],
      ["Asia/Kolkata", "garbage"],
    ].map(([zone, raw]) => ({ zone, raw, utc: dates.parseDeviceLocalPunchAt(zone, raw)?.toISOString() ?? null })),
  },
};

writeFileSync(path.join(here, "parity-vectors.json"), JSON.stringify(vectors, null, 2) + "\n");
console.log(`Wrote ${path.join(here, "parity-vectors.json")}`);
