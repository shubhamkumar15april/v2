# Forge performance tests

Load, stress, spike and soak tests written in TypeScript for [Grafana k6](https://grafana.com/docs/k6/), measured
against the response-time budgets in `docs/product/spec.md` section A10.2. Results go to the console, to
`reports/<scenario>.json`, and (with `K6_*` output settings) to Grafana Cloud next to the API's own telemetry.

## Layout

```
tests/performance/
├── src/
│   ├── config.ts            environment, accounts, A10.2 budgets
│   ├── scenario.ts          shared options (scenarios + thresholds), setup() and the VU entry points
│   ├── lib/session.ts       signs in like the browser (CSRF token, cookies) and shares sessions across VUs
│   ├── lib/api.ts           tagged GET with checks; counts 429s separately
│   ├── lib/summary.ts       end-of-run table and JSON report
│   └── journeys/
│       ├── desk.ts          front-desk shift: overview, member search, lists, insights (read-only)
│       └── anonymous.ts     health and session probes
├── scenarios/               smoke · load · stress · spike · soak · mixed
└── scripts/run-k6.mjs       local k6 if installed, otherwise the grafana/k6 Docker image
```

## Running

Start a server-mode build, create an account (the setup wizard, or one from the seed), then from the repo root:

```powershell
npm ci --prefix tests/performance
```

```powershell
$env:FORGE_PERF_EMAIL = "owner@example.test"; $env:FORGE_PERF_PASSWORD = "<password>"; npm run perf:smoke
```

| Scenario | Shape | Thresholds |
| --- | --- | --- |
| `smoke` | 1 desk user, 1 minute | all budgets; any 429 fails |
| `load` | ramp to `FORGE_PERF_VUS` (20), hold 10 min | all budgets; any 429 fails |
| `stress` | steps of 1×, 2×, 3×, 4× the peak | reported, not aborted; finds the breaking point |
| `spike` | quiet → 3× peak in 15 s → quiet | reported; checks recovery |
| `soak` | the peak for `FORGE_PERF_SOAK_DURATION` (30m) | all budgets for the whole run |
| `mixed` | 45 seconds of desk work, readers, API keys and one flooding key, in up to two branches. **It writes** | budgets for reads, writes and key calls |

| Variable | Default | Purpose |
| --- | --- | --- |
| `FORGE_PERF_BASE_URL` | `http://127.0.0.1:3005` | Server under test (localhost is rewritten for Docker) |
| `FORGE_PERF_EMAIL` / `FORGE_PERF_PASSWORD` | – | One account; without accounts only the anonymous probes run |
| `FORGE_PERF_USERS` | – | Several accounts as JSON: `[{"email":"…","password":"…"}]` |
| `FORGE_PERF_SESSIONS_PER_USER` | `4` | Sessions opened per account in `setup()` |
| `FORGE_PERF_VUS` | `20` | Peak virtual users |
| `FORGE_PERF_SOAK_DURATION` | `30m` | Soak hold time |
| `FORGE_PERF_SEARCH_TERMS` | `a,an,ra,sh,ku,98,M0` | Member search fragments |
| `FORGE_PERF_FLOOD_RATE` | `40` | `mixed`: requests a second from the flooding key; 0 turns it off |
| `FORGE_PERF_ALLOW_WRITES` | – | `mixed`: `true` allows a server that is not on this machine. Only for a disposable database |
| `FORGE_K6_IMAGE` | `grafana/k6:2.4.0` | k6 image when k6 is not installed |

## Budgets (A10.2, proposed — OV-06)

| Endpoint tag | p95 |
| --- | --- |
| `memberSearch` (`GET /members?q=`) | ≤ 300 ms |
| `overview` (`GET /overview`) | ≤ 500 ms |
| `health` | ≤ 200 ms |
| every other read (`kind:read`) | ≤ 800 ms (p99 ≤ 2 s), working budget until the owner sets one |

`mixed` measures adding a member, enrolling, payment and check-in against a working budget of 800 ms. The proposed write
budgets (check-in, payment, booking ≤ 500 ms) still need a seeded performance environment.

## Reading results honestly

- **Rate limits are part of the app.** Each session may make 180 reads and 120 searches a minute, a branch has a shared
  budget on top (`docs/architecture/api-platform.md`, "Request limits"), and each address 10 sign-ins a minute.
  A run with 429s measures the limiter, not the server: add sessions (`FORGE_PERF_SESSIONS_PER_USER`) or accounts.
- **Data volume matters.** Budgets apply to the A10.1 dataset (5,000 members, a year of attendance). A run against an
  empty database proves the scripts, not the budgets. Record hardware, data volume and concurrency with every result
  (AC-130).
- The desk journey is read-only, so it is safe for staging; `mixed` is not. Never load-test production.
