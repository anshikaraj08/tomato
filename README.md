# Tomato Live

Order dispatch and live tracking backend for food delivery. When food is ready, the nearest free rider is offered the order within seconds, no order ever goes to two riders, and the customer watches the rider move with an updating ETA.

**Live:** [website](https://tomato-anshikaraj08.onrender.com) · [API docs](https://tomato-anshikaraj08-api.onrender.com/docs). Demo logins are on the sign-in page. The free server sleeps when idle, so the first request can take about a minute.

How it works and why: [ARCHITECTURE.md](ARCHITECTURE.md). API contract and assumptions: [docs/project.md](docs/project.md).

## Test logins

| Role | Email |
|---|---|
| Customer | `demo-customer@example.com` |
| Restaurant | `demo-restaurant@example.com` |
| Rider | `demo-rider@example.com` |

The password is the same for all three and is shown on the [sign-in page](https://tomato-anshikaraj08.onrender.com), where **Use** fills in the form. It is kept out of the repository like any other password. You can also create your own accounts.

## Feature status

| Feature | Status |
|---|---|
| Accounts, roles and ownership checks | Done |
| Orders with idempotency and a strict state machine | Done |
| Signed payment webhook, safe to repeat | Done |
| Rider positions and nearest-rider search | Done |
| Dispatch with 30-second offers, tested under concurrency | Done |
| Live tracking with ETA | Done |
| AI support answers and delay reasons | Done, with a template when the model is unavailable |
| Bonus: rate limits, batching, surge handling | Done |
| Website for customer, restaurant, rider and admin | Done |
| Real payments | Not built. The website has a demo pay button that takes no money |
| Restaurant names and menus | Not built. The website shows short ids and a sample menu |
| Offer notifications | Not built. The rider's page must be open |
| Load test with 3,000 riders | Not done. Tested with 100 |

## Run it

You need Node.js 26 and Docker.

```sh
docker compose up -d --wait      # Postgres on 15432, Redis on 6380
cd backend
npm ci
cp .env.example .env             # then fill in the empty values
npm run dev                      # http://localhost:3000, API docs at /docs
```

In a second terminal, start the website:

```sh
cd frontend
npm ci
cp .env.example .env
npm run dev                      # http://localhost:5173
```

Migrations run at startup. The app refuses to start if a setting is missing.

| Command (in `backend/`) | What it does |
|---|---|
| `npm test` | Integration tests on the real Postgres and Redis. Stop `npm run dev` first, because its worker would pick up the tests' orders |
| `npm run seed -- --lat=12.97 --lng=77.59` | Creates demo restaurants and a rider near a point, on a running server |
| `npm run lint` | Lint and format check |
| `npm run simulate -- --riders 100 --orders 300 --seconds 120` | Moving riders and paced orders against a running server; exits with an error on any double assignment or capacity violation |
| `node --env-file=.env scripts/pay.js <order_id> <amount>` | Mock payment provider: sends one signed event |

In `frontend/`, `npm test`, `npm run lint` and `npm run build` do the same for the website.

## Try the full flow

Use a separate browser window for each role. The token is kept in memory, so refreshing a page signs you out.

1. On the sign-in page, press **Use** next to the demo rider and sign in, then press **Use demo area** and **Go online**.
2. Sign in as the demo customer in the second window, start a new order with **Use demo area**, and choose restaurant DE300002.
3. Press **Pay (demo)** on the order page. No money is involved.
4. Sign in as the demo restaurant in the third window, accept the order and mark it ready.
5. As the rider, accept the offer within 30 seconds, then mark it picked up and delivered. The customer's page follows along live.

To try it somewhere else, `npm run seed` creates restaurants and a rider near any point and prints their logins. The admin signs in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` to see late orders.

## Deploy

[render.yaml](render.yaml) creates the API, website, Postgres and Redis on Render's free plans.

1. Push to GitHub. In Render, choose **New > Blueprint** and select this repository.
2. Enter `PAYMENT_WEBHOOK_SECRET`, `GROQ_API_KEY` and `DEMO_PASSWORD` when asked. Render generates the other secrets.
3. If Render gives a service a different address, correct `CORS_ORIGINS` and `VITE_API_URL` to match.

The free database expires 30 days after it is created. After an evaluation, set `EVAL_HOOKS_ENABLED` to `false`.

## Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | Connections. Redis must use the `noeviction` policy |
| `JWT_SECRET` | Signs login tokens, at least 32 characters |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The only admin account, created or updated at startup |
| `PAYMENT_WEBHOOK_SECRET` | Shared with the payment provider |
| `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_URL` | AI support. With an invalid key, answers come from a template |
| `EVAL_HOOKS_ENABLED` | Registers `POST /api/eval/actors`, which hands out tokens. Off by default |
| `RATE_LIMIT_PER_MINUTE` | Requests per user per minute, default 1200 |
| `DEMO_ENABLED`, `DEMO_PASSWORD` | Adds shared demo accounts, their logins at `GET /api/auth/demo`, and `POST /api/orders/:id/pay` (payment without money). The password is shown on the sign-in page, so do not reuse it. Off by default |
| `CORS_ORIGINS` | Websites allowed to call the API from a browser, comma separated. Empty allows none |
| `HOST`, `PORT`, `LOG_LEVEL` | Server basics |
| `VITE_API_URL` (in `frontend/`) | Address of the API. Public, like every `VITE_` value |
| `VITE_DEMO_ENABLED` (in `frontend/`) | Shows the demo logins and pay button. Set it together with `DEMO_ENABLED` |

## How it fits together

Diagrams, data model and trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

```
customer / restaurant / rider / payment provider
                    |
              Fastify HTTP API  <----- SSE ----- tracking
       orders | payments | riders | support         ^
          |                  |                      | pub/sub
      PostgreSQL           Redis: positions, last seen
      (truth)                |
          ^                  v
          +---- dispatch worker (BullMQ + sweeper)
```

## Follow an order live

The token goes in a header, so browsers read the stream with `fetch` rather than `EventSource`:

```sh
curl -N -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/orders/$ORDER_ID/track
```

| Event | Data |
|---|---|
| `snapshot` | `order_id`, `status`, `rider_id`, `location`, `eta_seconds`, `estimated_delivery_at`. Always first |
| `status` | `status`, `rider_id` |
| `location` | `lat`, `lng`. Only from assignment until delivery |
| `eta` | `eta_seconds`, `estimated_delivery_at` |

The stream ends on DELIVERED or CANCELLED. After a dropped connection, reconnect and use the new snapshot.

## Design questions

**How is double assignment prevented?** A rider's slot is reserved in the same transaction that creates the offer, while the order row is locked. A partial unique index allows one live offer per order, and a `CHECK` keeps a rider's load within capacity, so the database refuses a violation even if the code is wrong.

**What if a rider accepts after 30 seconds?** The accept is refused with `409 OFFER_EXPIRED`. The check uses the database clock, so it holds even before the expiry job runs. Accept and expiry lock the same order row, so exactly one wins.

**What if the server crashes between saving READY and queueing dispatch?** A sweeper runs every 3 seconds and requeues any waiting order. Jobs recheck the state under a lock, so repeats are harmless.

**Can it take 3,000 riders pinging every 5 seconds?** A ping is one Redis pipeline and no Postgres write. Each ping overwrites the last, so memory depends on the number of riders. Past one Redis node, split the position key by city or zone.

**What if the payment provider sends an event twice?** The event id is a primary key, recorded in the same transaction that marks the order paid. A repeat returns 200 and changes nothing.

**Can the AI state a wrong status?** An answer is used only if it names the order's real status, names no other, and contains no number missing from the facts. Anything else is replaced by a template built from the same facts.

## Assumptions

- Prices are integers in minor units and come from the client, because the brief has no menu. The server computes the total.
- Payment allows the restaurant to accept; it does not accept the order by itself.
- An order is late after 45 minutes. The reason is the stage that overran its share of that time the most.

## Simulator results

100 moving riders of capacity 2 and 300 orders arriving over 2 minutes. Riders ignored about 5% of offers on purpose. The public run includes internet travel time and used Render's free plan, which has a tenth of a CPU.

| Measure | Local, 2026-12-26 | Public URL, 2026-12-27 |
|---|---|---|
| Orders delivered | 300 of 300 | 300 of 300 |
| Double assignments | 0 | 0 |
| Capacity violations | 0 | 0 |
| Food ready until a rider sees the offer (polling every second) | median 0.8 s, 95th percentile 1.7 s, slowest 2.9 s | median 2.8 s, 95th percentile 5.8 s, slowest 8.9 s |
| Location ping | median 11 ms, 95th percentile 49 ms | median 1.6 s, 95th percentile 3.8 s |

## AI usage log

**In the product:** support answers use `openai/gpt-oss-20b` through Groq. Its tools, `get_order` and `get_delay`, are read-only and limited to one order. Every answer is checked against the database before it is shown.

**In development:** this project was built with Claude Code, an AI coding agent, following the design, task list and rules in [docs/](docs/).

| Area | What the AI did | What I did |
|---|---|---|
| Backend | Wrote the code, migrations and tests, phase by phase | Set the order of work, committed each phase |
| Website | Wrote the pages and ran browser tests | Tried the flows by hand and reported problems |
| Deployment | Wrote `render.yaml` and tested the public site | Set up Render and entered the secrets |
| Documents | Wrote this README and ARCHITECTURE.md | Asked for them and directed changes |

Problems found by hand and then fixed: ordering was a dead end when no restaurant was nearby, the support chat repeated the status after "ok", and the rider's pin could be off the map.

Problems found by tests and review: an ignored offer could go straight back to the same rider, a large backlog could hide newer orders, and some characters in an item name caused a 500 error.
