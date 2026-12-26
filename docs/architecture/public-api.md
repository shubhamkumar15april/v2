# Public API

For programs that a gym lets into its Forge data: a website, an accounting tool, a door system. It is the same `/api/v1` contract that Forge's own screens use ([openapi.json](../../packages/api-contract/openapi.json)), opened operation by operation.

**What works today:** keys, limits and one operation, `GET /api/v1/api-keys/current`. No member, payment or attendance data is open to keys yet. Each further operation needs the owner's approval ([suggested first set](api-platform.md#operations-suggested-for-approval)). This page describes only what answers now.

## Authentication

Send the key with every request:

```
Authorization: Bearer frg_key_…
```

- An owner makes a key (`POST /api-keys`, own password needed). Forge shows it once and stores only its hash.
- A key belongs to **one branch** and sees only that branch. It acts with the reception role, so an owner's or manager's operation stays closed to it.
- A key has **scopes**. `GET /api-keys` lists the scopes that exist; there are none yet, and a key without one can only call `/api-keys/current`.
- A key **expires**, after 365 days unless a shorter time was chosen.
- **Replacing** a key (`POST /api-keys/{id}/rotate`) gives a new secret. The old one works for 24 more hours, or the 0 to 72 the owner chose.
- **Revoking** (`DELETE /api-keys/{id}`) stops it, and an old secret still in its overlap, at once.
- Keys are for servers. Forge sends no CORS headers, so a web page on another site cannot call it; a key in a page would be public anyway. Never put a key in a URL.

## Example

```bash
curl https://forge.example.com/api/v1/api-keys/current -H "Authorization: Bearer $FORGE_KEY"
```

```json
{
  "id": "ak_…",
  "name": "Website",
  "scopes": [],
  "requestsPerMinute": 60,
  "requestsPerDay": 10000,
  "requestsToday": 1,
  "branchId": "br_…",
  "branchName": "Main",
  "currency": "INR",
  "timeZone": "Asia/Kolkata",
  "expiresAt": "2027-12-25T08:00:00.000Z"
}
```

## Limits

| Limit | Default | Most |
|---|---|---|
| Requests a minute | 60 | 600 |
| Requests a day (UTC) | 10,000 | 100,000 |
| Active keys in a branch | | 20 |

Every counted answer has `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds). Over a limit the answer is `429 rate-limit-exceeded` with `Retry-After` in seconds: wait that long, then try again, and wait longer after each further refusal. Requests refused by the minute limit do not use up the day.

## Errors

Errors are `application/problem+json`. Decide by the last part of `type`, not by `detail`, which is written for people. `traceId` identifies the request to support.

| Status | `type` ends in | Meaning |
|---|---|---|
| 401 | `unauthenticated` | No key was sent |
| 401 | `invalid-api-key` | Unknown, expired, revoked or replaced key |
| 403 | `operation-not-public` | The operation is not open to keys |
| 403 | `insufficient-scope` | The key lacks the scope named in `detail` |
| 409 | `branch-changed` | `X-Forge-Branch` names another branch than the key's |
| 409 | `branch-closed` | The branch is closed and takes no new business |
| 422 | `validation-error` | A value is wrong; `detail` says which |
| 429 | `rate-limit-exceeded` | A limit is used up |

## Rules every opened operation follows

These already hold for the whole contract, so an operation does not change when it is opened.

- **Lists** take `limit` and `cursor` and answer `items` and `nextCursor`. Pass the cursor back unchanged with the same filters; `null` is the end. The contract names each list's filters. The order is fixed.
- **Writes that must not happen twice** need `Idempotency-Key`. Repeat a request that got no answer with the same key and body.
- **Changes to a record** need `If-Match` with the version last read.
- **Money** is a whole number of the currency's smallest unit. Dates are `YYYY-MM-DD` in the branch's time zone; times are UTC.
- **Ignore fields you do not know.** New ones may appear at any time.

## Versions

`v1` in the path is the version. Within it Forge adds operations, optional parameters and fields, and does not remove or rename them. How long an opened operation would stay after being withdrawn is not decided yet ([open questions](api-platform.md#questions-for-the-owner)).

## Opening an operation (developers)

1. Get the owner's approval for the operation and its scope.
2. BFF: add the scope to `publicScopes` (`server/api/public-api.ts`) and `publicApi: { scope }` to the route.
3. .NET: add the scope to `PublicApiScopes.Published` and `.WithPublicApi(scope)` to the endpoint.
4. Set `x-forge-exposure` and `x-forge-scope` in the contract, and add the operation to `api-boundary.test.ts`.
5. Check what it returns: a field fit for reception staff may not be fit for a third party.

Tests fail if one of these is missing or if the operation is one reception may not use.
