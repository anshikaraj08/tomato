# Tasks

Part 1 is the backend, Part 2 the frontend. Design details are in [project.md](project.md), rules in [rules.md](rules.md).

## How to mark tasks

- `[ ]` not done, `[~]` in progress, `[x]` done.
- Mark a task `[x]` as soon as it is finished **and verified**, before starting the next one. Add the date: `- [x] B0.1 ... (2026-12-26)`.
- If a task is blocked or only partly done, leave it `[~]` and add a short note under it.
- A phase is complete when its **Done when** line has been checked by running it.
- Add newly found work as a new task in the right phase.

Order: B0 → B9, then the frontend (F0 → F5), then deployment last (D). Until then, every phase is tested locally and in CI.

---

# Part 1: Backend

## B0. Foundation

- [x] B0.1 Create the git repo and public GitHub remote (after the brief unlocks), with `.gitignore` covering `.env` (2026-12-26)
- [x] B0.2 Set up `backend/`: JavaScript (ES modules), `dev`, `start`, `lint` and `test` scripts (2026-12-26)
- [x] B0.3 Add `docker-compose.yml` with Postgres and Redis (2026-12-26)
- [x] B0.4 Add `config.js` (validated env, fails at startup if invalid) and `.env.example` (2026-12-26)
- [x] B0.5 Add Postgres, Redis and queue clients, structured logging, graceful shutdown and `GET /health` (2026-12-26)
- [x] B0.6 Add the migration runner and initial schema with all constraints and indexes (2026-12-26)
- [x] B0.7 Add the Dockerfile, and check the image runs locally (2026-12-26). Deployment moved to D1
- [x] B0.8 Add CI: lint, tests (2026-12-26)
- [x] B0.9 Run migrations at startup under a database lock (2026-12-26). Uptime monitor moved to D3

**Done when:** `/health` is green locally and in CI.

## B1. API base and auth (M1, 10 points)

- [x] B1.1 One error format for all errors, including validation, 404 and unexpected failures (2026-12-26)
- [x] B1.2 Zod validation on every route, with OpenAPI generated at `/docs` (2026-12-26)
- [x] B1.3 Register and login, passwords hashed with scrypt, admin created only from env (2026-12-26)
- [x] B1.4 JWT guard with role and ownership checks (2026-12-26)
- [x] B1.5 `POST /api/eval/actors` behind `EVAL_HOOKS_ENABLED`, exact response shape, bulk inserts, restaurants and riders placed around `near` (2026-12-26)
- [x] B1.6 Tests: wrong role, wrong owner, expired token, invalid body, eval hook returns 404 when disabled (2026-12-26)

**Done when:** the tests pass and `/docs` lists every route.

## B2. Orders (M2, 15 points)

- [x] B2.1 `POST /api/orders` with idempotency: same key and body returns the original order, same key with a different body returns 422 (2026-12-26)
- [x] B2.2 `GET /api/orders/:id` and role-scoped, paginated `GET /api/orders` (2026-12-26)
- [x] B2.3 State machine as one transition table: from, to, role, condition (2026-12-26)
- [x] B2.4 `POST /api/orders/:id/status` under a row lock, writing `order_events` (2026-12-26)
- [x] B2.5 Cancellation rules (2026-12-26)
- [x] B2.6 Tests: every illegal transition is rejected; 20 parallel creates with one key make one order (2026-12-26)

**Done when:** the tests pass.

## B3. Payments (M6, 10 points)

- [x] B3.1 Verify the signature on the raw body in constant time, with a 300 second tolerance (2026-12-26)
- [x] B3.2 Record the event id and mark the order paid in one transaction, checking the amount (2026-12-26)
- [x] B3.3 Block ACCEPTED until the order is paid (2026-12-26)
- [x] B3.4 Mock provider script that sends a signed event (2026-12-26)
- [x] B3.5 Tests: forged, tampered, stale, repeated, parallel repeats, wrong amount, unknown order (2026-12-26)

**Done when:** the tests pass.

## B4. Rider locations (M3, 10 points)

- [x] B4.1 `POST /api/riders/:id/location` as a single Redis pipeline, no Postgres write (2026-12-26)
- [x] B4.2 Nearest online riders query: radius, sorted by distance, last seen within 60 seconds (2026-12-26)
- [x] B4.3 Periodic removal of stale riders from the GEO index (2026-12-26)
- [x] B4.4 Tests: nearest first, silent rider excluded, rider returns after a new ping (2026-12-26)

**Done when:** the tests pass and a ping's latency has been measured under load.

## B5. Dispatch (M4, G1, 20 points)

- [x] B5.1 Queue a dispatch job after the READY transaction commits (2026-12-26)
- [x] B5.2 Worker: lock the order, reserve a rider slot, create the offer in one transaction (2026-12-26)
- [x] B5.3 `GET /api/riders/:id/offers` with only live offers, exact response shape (2026-12-26)
- [x] B5.4 Accept endpoint: locked, checks expiry by the database clock, safe to repeat (2026-12-26)
- [x] B5.5 Expire offers after 30 seconds, free the slot, offer to the next rider (2026-12-26)
- [x] B5.6 Retry with backoff and a wider radius when no rider is available (2026-12-26)
- [x] B5.7 Sweeper for lost jobs and overdue offers (2026-12-26)
- [x] B5.8 Free the slot on delivery and on cancellation (2026-12-26)
- [x] B5.9 Race tests: parallel workers on one order, parallel accepts, accept against expiry, accept against cancel, many orders for one rider at capacity (2026-12-26)
- [x] B5.10 Simulator (G2): 200 orders and 100 moving riders by default, configurable, reports assignment times and any violation (2026-12-26)

**Done when:** the race tests pass repeatedly, and a run of 100 riders and 300 orders in 2 minutes shows zero double assignments and zero capacity violations.

## B6. Live tracking (M5, 15 points)

- [x] B6.1 SSE endpoint: ownership check, subscribe then snapshot, heartbeat, cleanup on disconnect (2026-12-26)
- [x] B6.2 Publish status changes and rider locations through Redis pub/sub (2026-12-26)
- [x] B6.3 Start sending rider location at assignment and stop at delivery (2026-12-26)
- [x] B6.4 ETA calculation with recalculation on each ping and status change (2026-12-26)
- [x] B6.5 Tests: events arrive in order, ETA falls as the rider approaches, another customer gets 403, connections do not leak (2026-12-26)

**Done when:** the tests pass and a stream delivers events without buffering locally.

## B7. AI support (M7, 10 points)

- [x] B7.1 Delay reason rules over `order_events` (2026-12-26)
- [x] B7.2 Groq tool calls through `fetch`, with read-only tools bound to the caller's order; key and model from env (2026-12-26)
- [x] B7.3 `POST /api/support/ask` with timeout, status check, and template fallback on any failure or 429 (2026-12-26)
- [x] B7.4 `GET /api/ops/delays` for admin (2026-12-26)
- [x] B7.5 Tests with a stubbed model: each status, late orders, wrong status from the model, rate limited, prompt injection, another customer's order, provider down (2026-12-26)

**Done when:** no test can make the endpoint state a status that differs from the database.

## B8. Hardening and delivery (10 points)

- [x] B8.1 README: setup, architecture, SSE usage, env variables, assumptions, answers to the walkthrough questions (2026-12-26)
- [x] B8.2 Security pass against [rules.md](rules.md), including `npm audit` and a secret scan of the git history (2026-12-26)
- [x] B8.3 Check query plans for the hot queries (2026-12-26)

**Done when:** every fixed endpoint works locally, exactly as written in the brief.

## B9. Bonus (+30)

- [x] B9.1 Rate limiting per user, with limits the evaluator's simulator does not hit (2026-12-26)
- [x] B9.2 Batching two orders on one route (2026-12-26)
- [x] B9.3 Surge-aware assignment (2026-12-26)
- [x] B9.4 Tests for each, then rerun the B5 race tests and simulator (2026-12-26)

**Done when:** each feature is demonstrated locally with no assignment violations.

---

# Part 2: Frontend (optional)

Start only after the backend phases are complete.

## F0. Foundation

- [x] F0.1 Set up `frontend/`: React, Vite, JavaScript, lint (2026-12-27)
- [x] F0.2 API client with the shared error format (2026-12-27)
- [x] F0.3 Login, role-based routing, token kept in memory (2026-12-27)
- [x] F0.4 Allow the frontend origin in the backend's CORS config, set from env (2026-12-27)
- [x] F0.5 Add read-only `GET /api/restaurants` and `GET /api/restaurants/:id`, so customers can choose a restaurant and riders can find the pickup (2026-12-27)

**Done when:** each role can log in and sees its own page.

## F1. Customer

- [x] F1.1 Place an order, reusing one idempotency key across retries (2026-12-27)
- [x] F1.2 Order list and details (2026-12-27)
- [x] F1.3 Live tracking: map, status timeline, ETA, reconnect (SSE read with `fetch`, so the token stays in the header) (2026-12-27)
- [x] F1.4 Support chat for an order (2026-12-27)

**Done when:** a customer can follow an order from placement to delivery without refreshing.

## F2. Restaurant

- [x] F2.1 Incoming orders with payment state (2026-12-27)
- [x] F2.2 Accept, mark ready, cancel (2026-12-27)

**Done when:** a restaurant can take a paid order to READY.

## F3. Rider

- [x] F3.1 Send location every 5 seconds while online (2026-12-27)
- [x] F3.2 Offers with a countdown, accept, and a clear message when one has expired (2026-12-27)
- [x] F3.3 Current orders: picked up, delivered (2026-12-27)

**Done when:** a rider can complete a delivery from offer to drop-off.

## F4. Ops

- [x] F4.1 Delay reasons view (2026-12-27)

**Done when:** an admin can see late orders grouped by reason.

## F5. Polish

- [x] F5.1 Loading, empty and error states; keyboard and mobile checks (2026-12-27)
- [x] F5.2 Refuse text the database cannot store, instead of answering 500 (2026-12-27)
- [x] F5.3 Limit how many passwords are hashed at once (2026-12-27)
- [x] F5.4 Demo pay button, behind a flag on both sides (2026-12-27)
- [x] F5.6 Reply naturally to small talk in the support chat, instead of repeating the status (2026-12-27)
- [x] F5.8 Keep the chosen position visible on the map, and add a demo area button (2026-12-27)
- [x] F5.7 Demo accounts with their shared password on the sign-in page, behind the same demo flag as the pay button (2026-12-27)
- [x] F5.5 Seed script for demo restaurants and a rider, and a helpful message when no restaurant is near (2026-12-27)

**Done when:** the full flow works locally across all roles.

---

# Part 3: Deployment

Start only when the backend and frontend are both ready.

## D. Deploy

- [x] D1 Deploy the backend to Render free: web service, Postgres, Key Value with `noeviction`, all in one region (2026-12-27)
- [x] D2 Set production env: eval hooks on, webhook secret from the brief, strong JWT secret, admin login, Groq key, frontend origin, demo mode and password set, on in both backend and frontend (2026-12-27)
- [x] D2a Ask support questions with a real Groq key (2026-12-27, locally)
- [x] D3 Set a free uptime monitor on `/health` (2026-12-27)
- [x] D4 Deploy the frontend as a free static site and link it from the README (2026-12-27)
- [x] D5 Check that a tracking stream on the public URL is not buffered by the host's proxy (2026-12-27)
- [x] D6 Run the simulator against the public URL and record the results in the README (2026-12-27)
- [x] D6a Write ARCHITECTURE.md, and add test logins, feature status and an AI usage log to the README (2026-12-27)
- [x] D6b Redirect the API's root address to `/docs`, instead of answering 404 (2026-12-27)
- [~] D7 Check that the free Postgres will not expire before evaluation ends, and record the date
  - Created 2026-12-27, so it expires about 2027-01-26. The site must stay up until 2027-01-31, so replace or upgrade the database before 2027-01-26
- [~] D8 Walk through every fixed contract item and each bonus feature on the public URL
  - Every fixed endpoint passed on 2026-12-27. AI answers work since the key was corrected. Batching, surge handling and rate limits passed on the public URL on 2026-12-27. Still open: the admin's delay view, signed in as the admin

**Done when:** every fixed endpoint and the full frontend flow work on the public URL.
