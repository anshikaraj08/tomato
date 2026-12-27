# Tomato Live

Order dispatch and live tracking backend for a food delivery service doing 50,000 orders a day in one city.

When food is ready, the nearest free rider is assigned within seconds. Three guarantees hold at all times:

1. No order is ever assigned to two riders.
2. No rider ever holds more orders than their capacity.
3. The customer sees the rider move live, with an ETA that updates.

The API is what gets evaluated. The frontend is optional and comes after every mandatory backend requirement.

Related: [task.md](task.md) (phased work), [rules.md](rules.md) (coding and security rules).

## Stack

| Concern | Choice | Why |
|---|---|---|
| Runtime | Node.js 26, JavaScript (ES modules) | No build step |
| HTTP | Fastify + Zod | One schema gives validation and OpenAPI |
| Source of truth | PostgreSQL | Row locks and constraints enforce the assignment guarantees |
| Live state | Redis | GEO index for locations, pub/sub for tracking |
| Tokens | JWT through `jose`, HS256, 24 hour expiry | Rules forbid hand-written cryptography; no dependencies of its own |
| Queue | BullMQ on the same Redis | Delayed jobs cover the 30 second offer timeout |
| Realtime | SSE | One-way traffic, plain HTTP, no extra library |
| Tests | `node:test` | Built in |
| AI | Groq free plan, called with built-in `fetch` | Free, supports tool calls, no SDK needed |
| Hosting | Render free plan: web service, Postgres, Key Value | App, database and Redis in one place at no cost |
| Browser access | `@fastify/cors`, exact origins from `CORS_ORIGINS` | Maintained by the Fastify team |
| Frontend | React + Vite, Leaflet map | Small and standard |

One deployable: the API, worker and realtime gateway run in one process as separate modules.

## Architecture

```
 customer / restaurant / rider / payment provider
                     |
               Fastify HTTP API
     orders | payments | riders | tracking | support
        |          |        |          ^
        v          v        v          | SSE
     PostgreSQL (truth)   Redis: GEO, last-seen, pub/sub
        ^                   |
        |                   v
        +---- dispatch worker (BullMQ queue + sweeper)
```

## Folder structure

```
acio/
├── README.md
├── docker-compose.yml          Postgres and Redis for local work
├── docs/                       project.md, task.md, rules.md
├── backend/
│   ├── Dockerfile
│   ├── .env.example
│   ├── migrations/             numbered .sql files
│   ├── scripts/                migrate, simulate, pay and seed
│   ├── src/
│   │   ├── server.js           starts HTTP and worker, graceful shutdown
│   │   ├── app.js              builds Fastify, registers modules
│   │   ├── config.js           validated env, the only reader of process.env
│   │   ├── lib/                db, redis, queue, errors, auth guard, geo
│   │   └── modules/
│   │       ├── auth/
│   │       ├── orders/         includes the state machine
│   │       ├── payments/
│   │       ├── restaurants/    find and locate restaurants
│   │       ├── riders/         locations and offers
│   │       ├── dispatch/       worker, matching, sweeper
│   │       ├── tracking/       SSE and ETA
│   │       ├── support/        AI answers and delay reasons
│   │       └── eval/           test hooks behind an env flag
│   └── test/                   integration tests on real Postgres and Redis
└── frontend/
    └── src/
        ├── api/                API client and SSE reader
        ├── components/
        └── pages/              customer, restaurant, rider, ops
```

Each module holds `routes.js`, `service.js` and `schema.js`, and only the ones it needs.

## API contract

Paths and shapes marked **fixed** come from the brief and must not change.

| Method and path | Who | Notes |
|---|---|---|
| `POST /api/orders` | customer | **fixed**; `Idempotency-Key` header required |
| `GET /api/orders/:id` | parties to the order, admin | **fixed**; JSON includes `id`, `status`, `total` |
| `POST /api/orders/:id/status` | depends on transition | **fixed** |
| `GET /api/orders/:id/track` | the order's customer, admin | **fixed**; SSE |
| `POST /api/riders/:id/location` | that rider | **fixed** |
| `GET /api/riders/:id/offers` | that rider | **fixed**; `{"offers": [{"offer_id", "order_id"}]}` |
| `POST /api/riders/:id/offers/:offerId/accept` | that rider | **fixed** |
| `POST /api/payments/webhook` | payment provider | **fixed**; signature, not JWT |
| `POST /api/support/ask` | the order's customer, admin | **fixed** path |
| `POST /api/eval/actors` | evaluator | **fixed**; exists only when `EVAL_HOOKS_ENABLED=true` |
| `GET /docs` | public | **fixed**; OpenAPI |
| `POST /api/auth/register`, `POST /api/auth/login` | public | Return `{id, role, token}`. Never let a caller create an admin; the admin comes from env at startup |
| `GET /api/orders` | any role | Own orders only, paginated |
| `GET /api/auth/demo` | public | Demo only; exists only when `DEMO_ENABLED=true`. Lists the shared customer, restaurant and rider logins shown on the sign-in page; never an admin. The password comes from `DEMO_PASSWORD` and is public on purpose |
| `POST /api/orders/:id/pay` | the order's customer | Demo only; exists only when `DEMO_ENABLED=true`. Records a payment without taking money |
| `GET /api/restaurants?lat&lng` | any role | Up to 20 restaurants within 10 km, nearest first |
| `GET /api/restaurants/:id` | any role | Its location, so a rider can find the pickup |
| `GET /api/ops/delays` | admin | Late orders grouped by reason |
| `GET /` | public | Redirects to `/docs` |
| `GET /health` | public | Checks Postgres and Redis |

### Eval actors

Needs no token, so the flag stays off everywhere except where the evaluator runs. Riders and restaurants are scattered within about 2 km of `near`, and riders count as online from that moment. Returns 201.

Request: `{"riders": n, "restaurants": n, "customers": n, "near": {"lat", "lng"}, "rider_capacity": 2}`

Response: `{"riders": [{"id", "token", "capacity"}], "restaurants": [{"id", "token"}], "customers": [{"id", "token"}]}`

### Payment webhook

- Body: `{"id", "type": "payment.succeeded", "data": {"order_id", "amount"}}`
- Header: `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
- The evaluation deployment must set `PAYMENT_WEBHOOK_SECRET=whsec_aiopen_r2_test`. It is a published test value, set through the environment and never written in source code.

### Error format

Every error, including validation and 404, has this shape:

```json
{ "error": { "code": "ILLEGAL_TRANSITION", "message": "Cannot move from PLACED to READY", "details": [] } }
```

| Status | Meaning |
|---|---|
| 400 | Invalid input or missing `Idempotency-Key` |
| 401 | Missing or bad token or signature |
| 403 | Wrong role or not the owner |
| 404 | Not found |
| 409 | Illegal transition, unpaid order, offer expired or already taken |
| 422 | `Idempotency-Key` reused with a different body |
| 429 | Rate limited |
| 503 | Too many sign-ins or registrations at once |

## Order state machine

```
PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED
   |          |         |
   +----------+---------+--> CANCELLED
```

| Transition | Who | Condition |
|---|---|---|
| PLACED → ACCEPTED | restaurant | Payment succeeded |
| ACCEPTED → READY | restaurant | Triggers dispatch |
| READY → PICKED_UP | assigned rider | Rider has accepted the offer |
| PICKED_UP → DELIVERED | assigned rider | Frees one capacity slot |
| → CANCELLED | customer | From PLACED |
| → CANCELLED | restaurant | From PLACED or ACCEPTED |
| → CANCELLED | admin | From PLACED, ACCEPTED or READY |

- Admin may also perform any forward transition, under the same conditions.
- Accepting an offer sets the order's rider; the status stays READY until pickup.
- Cancelling a READY order withdraws its offer and frees the rider's slot in the same transaction.
- Every transition appends a row to `order_events`, which feeds tracking, delay reasons and AI support.

## Key designs

### Data model

- `users`: id, role, email, password hash
- `restaurants`: user id, location
- `riders`: user id, `capacity`, `load`, with `CHECK (load BETWEEN 0 AND capacity)`
- `orders`: customer, restaurant, rider, status, items, total, drop-off, paid time, idempotency key and body hash, with `UNIQUE (customer_id, idempotency_key)`
- `offers`: order, rider, status, `expires_at`, with a partial unique index allowing one PENDING or ACCEPTED offer per order
- `order_events`: order, type, actor, time, data
- `payment_events`: provider event id as primary key

Money is stored as an integer in minor units. `total` and the webhook `amount` use the same unit.

### Preventing double assignment

`load` counts accepted orders **plus** pending offers, so a slot is reserved before the rider sees the offer.

**Offer** (worker): fetch the nearest online candidates from Redis first, then in one transaction:
1. Lock the order row. Stop if it is not READY, already has a rider, or already has a live offer.
2. Reserve a slot: `UPDATE riders SET load = load + 1 WHERE id = $1 AND load < capacity`. No row updated means try the next candidate.
3. Insert the offer with `expires_at = now() + 30 seconds`.

**Accept** (HTTP, one transaction):
1. Lock the order row, then the offer row.
2. Require the offer to be PENDING, unexpired by the database clock, and owned by this rider.
3. Mark it ACCEPTED and set the order's rider.

Rows are always locked in the order `orders → offers → riders`, which avoids deadlocks. The unique index and the `CHECK` are a second line of defence that holds even if application code is wrong.

### Accepting after the timeout

The accept is refused with 409 `OFFER_EXPIRED`. The check uses `expires_at` against the database clock, so it is correct even if the expiry job has not run yet. Accept and expiry both lock the order first, so exactly one wins. Expiry frees the slot and queues the next dispatch attempt. Repeating a successful accept returns the same success.

### Queue reliability

- Jobs are queued after the transaction commits and never run inside the HTTP request.
- Jobs are safe to repeat, because each one rechecks state under the lock.
- A sweeper runs every few seconds and requeues READY orders with no live offer, and expires overdue offers. This covers a crash between commit and enqueue.
- With no candidate, the job retries with backoff and a wider radius, up to 10 times; the sweeper then starts it again. Each expired offer also widens the radius, and riders who let this order expire are tried again only after the others.

### Location writes and scaling

- A ping is one Redis pipeline: `GEOADD` for position, `ZADD` for last-seen, `PUBLISH` for tracking. Postgres is never written per ping.
- Memory depends on the number of riders, not the number of pings, because each ping overwrites the last.
- 3,000 riders pinging every 5 seconds is 600 pings a second, which suits a single Redis node.
- Beyond one node, split the GEO key by city or zone. API processes are stateless and scale horizontally.
- A rider is online if last seen within 60 seconds. Dispatch checks this at read time, so correctness does not depend on the cleanup job that removes stale riders.

### Live tracking

- Channels are `order:{id}` for status, `rider:{id}` for location and `route:{riderId}` for changes to a rider's set of orders. A ping publishes once, whatever the number of viewers, and one Redis connection per process receives for all of them.
- The gateway subscribes first, then sends a snapshot, so no event is lost between the two.
- Events: `snapshot`, `status`, `location`, `eta`, plus a heartbeat comment every 15 seconds. The stream closes on DELIVERED or CANCELLED.
- Rider location is visible only from assignment until delivery.
- Auth uses the `Authorization` header. Tokens never go in the URL.

### ETA

Haversine distance × a road factor ÷ average city speed, plus stop time.

- Before pickup: the larger of remaining prep time and rider-to-restaurant travel, then restaurant-to-customer.
- After pickup: rider-to-customer.
- On a batched route, earlier stops are included.

### Access control

Routes are registered in one guarded scope. Each must declare `public`, or the roles allowed and whether `:id` must be the caller's own. A route that declares nothing stops the app from starting.

Password hashing runs two at a time with a queue of 50, across all logins and registrations. A flood gets 503 instead of using all the CPU. This is not limited by address, because the evaluator uses one address.

### Payment webhook

1. Compute the HMAC over the raw body and compare in constant time. Mismatch returns 401.
2. Reject a timestamp more than 300 seconds away from now with 401.
3. In one transaction, insert the event id and mark the order paid. A repeated id returns 200 and changes nothing.
4. The amount must equal the order total. A mismatch (400) or unknown order (404) is refused and not recorded, so a corrected retry still works.

### AI support

- The model gets read-only tools bound on the server to one order the caller is allowed to see. It never picks an arbitrary order id.
- The response carries the answer and the facts read from the database.
- If the model fails, times out, is rate limited, or gives an answer that does not name the real status, names another one, or uses a number missing from the facts, a template built from the same facts is returned instead.
- A message that is only a greeting or a thank-you gets a short fixed reply, without calling the model.
- An order is late 45 minutes after it was placed: 3 for payment, 17 for the restaurant, 2 for assignment and 23 for delivery. The reason is the stage furthest over its share, computed by plain rules over `order_events`, not by the model: `PAYMENT_PENDING`, `RESTAURANT_SLOW`, `NO_RIDER_AVAILABLE`, `OFFERS_EXPIRED`, `RIDER_SLOW`, `NOT_LATE`.

### Frontend

- The token lives in memory only, so refreshing the page signs the user out. The page is chosen by the signed-in role; the server still enforces every rule.
- Tracking reads the SSE stream with `fetch`. It reconnects with backoff after a drop or 40 seconds of silence, and starts again from the new snapshot.
- An order keeps its idempotency key until its content changes or it succeeds, so pressing the button again after a lost answer cannot create a second order.
- The fixed offers response has no expiry time, so the rider's countdown starts when the page first sees the offer. It can run a few seconds long, or start over after signing in again. The server decides.
- Restaurants have no names and the brief has no menu, so the page shows short ids and a sample menu.

### Free hosting limits

Checked on 2026-12-26 against [Render](https://render.com/docs/free) and [Groq](https://console.groq.com/docs/rate-limits). Check again before deploying.

| Limit | What we do |
|---|---|
| The web service sleeps after 15 minutes without inbound traffic and takes about a minute to wake | A free uptime monitor calls `/health` every 10 minutes. One service running all month fits in the 750 free hours |
| Free Postgres expires 30 days after creation, with no backups | Create it shortly before submission and note the expiry date. Moving elsewhere means changing `DATABASE_URL` and running migrations |
| Free Key Value (Redis) loses all data on restart | Nothing permanent lives there. Riders reappear on their next ping, and the sweeper requeues orders from Postgres |
| No shell or one-off jobs | Migrations run at startup, guarded by a database lock |
| Render may restart free services at any time | Graceful shutdown, and SSE clients reconnect to a fresh snapshot |
| A small shared CPU | Run the 100 rider, 300 order simulator against the live URL before submitting |
| Groq lists about 10 requests a minute and 100 a day per model. The page labels these as Developer plan figures, so confirm the free ones in the account | An answer needs about two requests, so roughly 50 AI answers a day. Beyond that the template answers from the same facts |

Redis must use the `noeviction` policy, or queue jobs could be dropped under memory pressure. The Groq model is set by `GROQ_MODEL`, because available models change.

### Bonus

- **Batching:** prefer a rider with a free slot who is already collecting within 0.5 km and whose drop-off is within 1.5 km of the new one.
- **Surge:** when waiting orders outnumber free slots within 6 km, use the widest radius at once and serve the oldest order first, whichever order's job is running.
- **Rate limiting:** Redis-backed, per user rather than per IP, because the evaluator sends all traffic from one address. 1,200 requests a minute per user by default, and 10 logins a minute per account.

## Assumptions to confirm

The brief leaves these open. Each has a default so work can proceed.

| Question | Default |
|---|---|
| Body of `POST /api/orders` | `{"restaurant_id", "items": [{"name", "quantity", "price"}], "dropoff": {"lat", "lng"}}`. Prices come from the client only because the brief has no menu; the server computes `total` |
| Body of the status and location calls | `{"status"}` and `{"lat", "lng"}` |
| Body of `POST /api/support/ask` | `{"order_id", "question"}` |
| Does payment move the order to ACCEPTED by itself? | No. It allows the restaurant to accept |
| Response to an exact webhook repeat | 200 with no effect; forged or stale returns 401 |

## Evaluation points

| Area | Points | Phase |
|---|---|---|
| API design and auth | 10 | B1 |
| State machine and idempotency | 15 | B2 |
| Payment webhook | 10 | B3 |
| Location store | 10 | B4 |
| Dispatch under concurrency | 20 | B5 |
| Realtime tracking and ETA | 15 | B6 |
| AI support | 10 | B7 |
| Engineering: tests, deployment, docs | 10 | B0, B8 |
| Bonus | +30 | B9 |
