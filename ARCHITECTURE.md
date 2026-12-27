# Architecture

Tomato Live takes food orders, offers each ready order to the nearest free rider, and shows the customer the rider's position and ETA live. Three guarantees shape the design:

1. No order is ever assigned to two riders.
2. No rider ever holds more orders than their capacity.
3. The customer sees status and position changes as they happen.

The full API contract and assumptions are in [docs/project.md](docs/project.md).

## Diagram

```mermaid
flowchart LR
  web[React website] -->|HTTPS + JWT| api
  client[API clients] -->|HTTPS + JWT| api
  pay[Payment provider] -->|signed webhook| api

  subgraph process[One Node.js process]
    api[Fastify API]
    track[Tracking streams]
    worker[Dispatch worker]
    sweep[Sweeper, every 3 s]
  end

  api -->|orders, offers, payments| pg[(PostgreSQL<br/>source of truth)]
  api -->|rider positions, jobs| redis[(Redis<br/>positions, queue, pub/sub)]
  redis -->|jobs| worker
  redis -->|events| track
  track -->|server-sent events| web
  worker -->|locks and offers| pg
  sweep -->|finds missed work| pg
  api -->|facts of one order| groq[Groq model]
```

The API, worker and tracking run in one process as separate modules. Each module has routes for HTTP and a service for logic, and modules call each other only through services.

## An order from start to finish

```mermaid
sequenceDiagram
  participant C as Customer
  participant R as Restaurant
  participant A as API
  participant W as Worker
  participant D as Rider
  C->>A: Place order (Idempotency-Key)
  A->>A: Payment webhook marks it paid
  R->>A: ACCEPTED, then READY
  A->>W: Queue a dispatch job after commit
  W->>D: Reserve a slot and offer the order
  D->>A: Accept within 30 seconds
  A-->>C: Status, position and ETA over SSE
  D->>A: PICKED_UP, then DELIVERED
```

An order can be cancelled by the customer while PLACED, by the restaurant until READY, and by an admin until pickup. All allowed moves are in one table, [transitions.js](backend/src/modules/orders/transitions.js).

## Data model

```mermaid
erDiagram
  users ||--o| restaurants : "is a"
  users ||--o| riders : "is a"
  users ||--o{ orders : places
  restaurants ||--o{ orders : prepares
  riders |o--o{ orders : delivers
  orders ||--o{ offers : "offered as"
  riders ||--o{ offers : receives
  orders ||--o{ order_events : records
  orders ||--o{ payment_events : "paid by"
```

| Table | Holds | Rule enforced by the database |
|---|---|---|
| `users` | Role, email, scrypt password hash | Unique email |
| `restaurants` | Location | Coordinates are in range |
| `riders` | `capacity` and current `load` | `load` stays between 0 and `capacity` |
| `orders` | Parties, status, items, total, drop-off, payment time | Unique idempotency key per customer; no acceptance without payment; no pickup without a rider |
| `offers` | Order, rider, status, expiry | One pending or accepted offer per order |
| `order_events` | Every change, with actor and time | Belongs to an existing order |
| `payment_events` | Provider event id and amount | Each event id is recorded once |

Money is an integer in minor units. Times are UTC. Rider positions are only in Redis, because they change every few seconds and can be rebuilt from the next ping.

## How assignment stays correct

**Offer.** The worker reads the nearest online riders from Redis. In one transaction it locks the order, reserves a slot on a rider whose `load` is below `capacity`, and inserts a 30-second offer. A pending offer already counts towards the rider's load, so a slot cannot be promised twice.

**Accept.** The API locks the order, then the offer, and checks expiry against the database clock. Accept, expiry and cancellation all lock the order first, so exactly one of them wins.

**Failure.** Jobs are queued after commit, so a crash in between could lose one. The sweeper finds ready orders without an offer and queues them again. Every job rechecks the state under a lock, so running it twice is harmless.

Rows are always locked in the order `orders → offers → riders`, which prevents deadlocks. The constraints above are a second defence if the code is ever wrong.

## Trade-offs

| Choice | Why | Cost |
|---|---|---|
| Row locks in Postgres instead of locks in Redis | The lock and the data commit together | Every assignment needs a database transaction |
| Positions in Redis only | Frequent pings never reach Postgres | Positions are lost on a restart, until the next ping |
| One process for API, worker and streams | One free service, simple to run | They share one CPU and scale together |
| SSE instead of WebSockets | Tracking is one-way and works over plain HTTP | Riders poll for offers, every 2 seconds on the website |
| Straight-line distance × 1.4 for ETA | No paid map service needed | Ignores real roads and traffic |
| AI answers checked against the facts, with a template as fallback | A customer should never be told a wrong status | Some correct answers are rejected, and replies sound less natural |
| Token kept in memory in the browser | It never sits in browser storage | Refreshing the page signs the user out |
| JWTs last 24 hours with no revocation list | No lookup on each request | A leaked token works until it expires |

## Security

- Every route must declare its roles or that it is public, or the app does not start. Ownership is checked on the server.
- Request bodies are validated with Zod, and unknown fields are refused. The payment webhook allows them, because a provider may add fields.
- Webhook signatures are checked on the raw body in constant time, and signatures older than 300 seconds are refused.
- The AI can only read facts about the one order the caller is allowed to see.
- `POST /api/eval/actors` hands out tokens by design. It exists only while `EVAL_HOOKS_ENABLED` is on.

## Scaling

The target is 50,000 orders a day, or 0.6 a second on average. The simulator ran 2.5 orders a second with 100 riders, locally and on the free server, with no violations. The target of 3,000 riders has **not** been load-tested.

What would change first as traffic grows:

1. Push offers to riders instead of letting the website poll.
2. Run the worker separately from the API. The design allows several API processes to share Postgres and Redis, but that has not been tested.
3. Split the position key by city, and add a location index for restaurants.
4. Archive old orders.
