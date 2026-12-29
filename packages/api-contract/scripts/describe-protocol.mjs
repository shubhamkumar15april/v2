// Writes into openapi.json what every operation shares and no backend generates: its error answers, and the
// Idempotency-Key and If-Match headers of the operations that need them.
//   node packages/api-contract/scripts/describe-protocol.mjs            update the contract (`npm --prefix apps/web run gen:protocol` also formats it), then run gen:api
//   node packages/api-contract/scripts/describe-protocol.mjs --check    fail when it is out of date (part of `lint`)
// The answers follow from the request pipeline (server/api/dispatch.ts, ForgeEndpointPipelineMiddleware), so nothing is
// written per operation. The two lists are compared with the BFF's code by `npm run api:inventory -- --check`, and the
// contract tests of both backends compare every real error answer with what is written here.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Money and enrollment writes: a repeated key gives the first answer again instead of writing twice. */
const idempotent = [
  "POST /bookings",
  "POST /enrollments",
  "POST /expenses",
  "POST /imports/{id}/apply",
  "POST /inventory/{id}/movements",
  "POST /leads/{id}/convert",
  "POST /members",
  "POST /members/{id}/transfer",
  "POST /memberships/{id}/change-plan",
  "POST /memberships/{id}/renew",
  "POST /payments",
  "POST /payments/{id}/refunds",
  "POST /refund-requests/{id}/decision",
  "POST /sales",
];
/** Changes to a record that somebody else may have changed since it was read. */
const versioned = [
  "DELETE /members/{id}",
  "PATCH /assets/{id}",
  "PATCH /branches/{id}",
  "PATCH /classes/{id}",
  "PATCH /complaints/{id}",
  "PATCH /leads/{id}",
  "PATCH /maintenance/{id}",
  "PATCH /me/account",
  "PATCH /members/{id}",
  "PATCH /organization",
  "PATCH /plans/{id}",
  "PATCH /role-assignments/{id}",
  "PATCH /settings",
  "PATCH /trainers/{id}",
  "PATCH /users/{id}",
  "POST /invoices/{id}/void",
  "PUT /inventory/{id}/sale-price",
  "PUT /users/{id}/branches",
];

const headerParameters = {
  IdempotencyKey: {
    name: "Idempotency-Key",
    in: "header",
    required: true,
    description:
      "One value per action, at most 128 characters. Sending the same request with the same key within 24 hours returns the first answer; the same key with other contents is refused (409).",
    schema: { type: "string", maxLength: 128 },
  },
  IfMatch: {
    name: "If-Match",
    in: "header",
    required: true,
    description: "The ETag the record was read with. 412 when it has changed since, 428 when the header is missing.",
    schema: { type: "string" },
  },
};

const problem = (description, headers) => ({
  description,
  ...(headers ? { headers } : {}),
  content: { "application/problem+json": { schema: { $ref: "#/components/schemas/ProblemDetails" } } },
});
const retryAfter = {
  "Retry-After": { description: "Seconds to wait before trying again.", schema: { type: "integer" } },
};
const answers = {
  400: ["BadRequest", problem("The request is malformed, or a required header is missing.")],
  401: ["Unauthenticated", problem("Not signed in, or the session, key or signature is not valid.")],
  403: ["Forbidden", problem("Not allowed for this person, or the CSRF token or password check failed.")],
  404: ["NotFound", problem("No such record in this branch.")],
  409: ["Conflict", problem("The current state does not allow it. The problem type says why, such as branch-changed.")],
  412: ["PreconditionFailed", problem("The record has changed since it was read.")],
  413: ["PayloadTooLarge", problem("The request body is too large.")],
  415: ["UnsupportedMediaType", problem("The body has the wrong content type.")],
  422: ["ValidationFailed", problem("A value is missing or not valid.")],
  428: ["PreconditionRequired", problem("The If-Match header is missing.")],
  429: ["TooManyRequests", problem("A request limit is used up.", retryAfter)],
  500: ["InternalError", problem("Unexpected error. The traceId finds it in the server log.")],
  502: ["OutsideServiceFailed", problem("Razorpay, the door system, sign-in or the video service did not answer.")],
  503: ["Unavailable", problem("Busy, or changes are paused. Nothing was saved, so trying again is safe.", retryAfter)],
};

const file = fileURLToPath(new URL("../openapi.json", import.meta.url));
const before = readFileSync(file, "utf8");
const contract = JSON.parse(before);
const compact = JSON.stringify(contract);
const known = new Set();

for (const [path, item] of Object.entries(contract.paths)) {
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    const operation = item[method];
    if (!operation) continue;
    const key = `${method.toUpperCase()} ${path.replace(/^\/api\/v1/, "")}`;
    known.add(key);
    const isPublic = operation["x-forge-access"] === "public";
    const webhook = path.includes("/webhooks/");
    const needs = [
      ...(idempotent.includes(key) ? ["IdempotencyKey"] : []),
      ...(versioned.includes(key) ? ["IfMatch"] : []),
    ];
    const own = (operation.parameters ?? []).filter((p) => !p.$ref?.startsWith("#/components/parameters/"));
    if (own.length || needs.length) {
      operation.parameters = [...own, ...needs.map((name) => ({ $ref: `#/components/parameters/${name}` }))];
    }

    const inputs = Boolean(own.length || operation.requestBody || needs.length);
    const applies = {
      400: true,
      401: !isPublic || method !== "get",
      // Also what a request gets that did not come through the edge (EdgeGuard).
      403: true,
      404: path.includes("{") || method !== "get",
      409: !isPublic || method !== "get",
      412: needs.includes("IfMatch"),
      413: Boolean(operation.requestBody) || webhook,
      415: Boolean(operation.requestBody) || webhook,
      422: inputs || method !== "get",
      428: needs.includes("IfMatch"),
      429: operation["x-forge-rate-limit"] !== "none",
      500: true,
      502: method !== "get" || /\/(integrations|media)\//.test(path),
      503: true,
    };
    const success = Object.entries(operation.responses).filter(([status]) => status < "300");
    const errors = Object.entries(answers)
      .filter(([status]) => applies[status])
      .map(([status, [name]]) => [status, { $ref: `#/components/responses/${name}` }]);
    operation.responses = Object.fromEntries([...success, ...errors]);
  }
}
const unknown = [...idempotent, ...versioned].filter((key) => !known.has(key));
if (unknown.length) {
  console.error(`Not in the contract: ${unknown.join(", ")}`);
  process.exit(1);
}
const { schemas, ...others } = contract.components;
contract.components = {
  schemas,
  ...others,
  parameters: headerParameters,
  responses: Object.fromEntries(Object.values(answers)),
};

if (process.argv.includes("--check")) {
  if (JSON.stringify(contract) !== compact) {
    console.error("openapi.json is out of date: run `npm --prefix apps/web run gen:protocol`.");
    process.exit(1);
  }
} else {
  writeFileSync(file, `${JSON.stringify(contract, null, 2)}\n`);
}
