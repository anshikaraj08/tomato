# Tomato Live

Order dispatch and live tracking backend for food delivery. When food is ready, the nearest free rider is offered the order within seconds, no order ever goes to two riders, and the customer watches the rider move with an updating ETA.

Design details are in [docs/project.md](docs/project.md).

## Run it

You need Node.js 26 and Docker.

```sh
docker compose up -d --wait      # Postgres on 15432, Redis on 6380
cd backend
npm ci
cp .env.example .env             # then fill in the empty values
npm run dev                      # http://localhost:3000, API docs at /docs
```

Migrations run at startup. The app refuses to start if a setting is missing.

| Command (in `backend/`) | What it does |
|---|---|
| `npm test` | Integration tests on the real Postgres and Redis. Stop `npm run dev` first, because its worker would pick up the tests' orders |
| `npm run lint` | Lint and format check |
| `npm run simulate -- --riders 100 --orders 300 --seconds 120` | Moving riders and paced orders against a running server; exits with an error on any double assignment or capacity violation |
| `node --env-file=.env scripts/pay.js <order_id> <amount>` | Mock payment provider: sends one signed event |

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
| `HOST`, `PORT`, `LOG_LEVEL` | Server basics |

## How it fits together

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

Run locally on 2026-12-26 with 100 moving riders of capacity 2 and 300 orders arriving over 2 minutes. Riders ignored about 5% of offers on purpose.

| Measure | Result |
|---|---|
| Orders delivered | 300 of 300 |
| Double assignments | 0 |
| Capacity violations | 0 |
| Food ready until a rider sees the offer (polling every second) | median 0.8 s, 95th percentile 1.7 s, slowest 2.9 s |
| Location ping | median 11 ms, 95th percentile 49 ms |
