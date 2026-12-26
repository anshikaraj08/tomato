CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin')),
  -- Null for evaluation actors, which only ever use an issued token.
  email text UNIQUE CHECK (email = lower(email)),
  password_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((email IS NULL) = (password_hash IS NULL))
);

CREATE TABLE restaurants (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180)
);

CREATE TABLE riders (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  capacity integer NOT NULL CHECK (capacity > 0),
  -- Accepted, undelivered orders plus pending offers.
  load integer NOT NULL DEFAULT 0,
  CHECK (load BETWEEN 0 AND capacity)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES users (id),
  restaurant_id uuid NOT NULL REFERENCES restaurants (user_id),
  rider_id uuid REFERENCES riders (user_id),
  status text NOT NULL DEFAULT 'PLACED'
    CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
  items jsonb NOT NULL,
  total bigint NOT NULL CHECK (total >= 0),
  dropoff_lat double precision NOT NULL CHECK (dropoff_lat BETWEEN -90 AND 90),
  dropoff_lng double precision NOT NULL CHECK (dropoff_lng BETWEEN -180 AND 180),
  paid_at timestamptz,
  idempotency_key text NOT NULL,
  body_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (customer_id, idempotency_key),
  CHECK (status NOT IN ('ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED') OR paid_at IS NOT NULL),
  CHECK (status NOT IN ('PICKED_UP', 'DELIVERED') OR rider_id IS NOT NULL)
);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC, id DESC);
CREATE INDEX orders_restaurant_idx ON orders (restaurant_id, created_at DESC, id DESC);
CREATE INDEX orders_rider_idx ON orders (rider_id, created_at DESC, id DESC);
CREATE INDEX orders_unassigned_idx ON orders (updated_at) WHERE status = 'READY' AND rider_id IS NULL;

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders (id),
  rider_id uuid NOT NULL REFERENCES riders (user_id),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'WITHDRAWN')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX offers_one_live_idx ON offers (order_id) WHERE status IN ('PENDING', 'ACCEPTED');
CREATE INDEX offers_order_idx ON offers (order_id);
CREATE INDEX offers_rider_pending_idx ON offers (rider_id) WHERE status = 'PENDING';
CREATE INDEX offers_expiry_idx ON offers (expires_at) WHERE status = 'PENDING';

CREATE TABLE order_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  type text NOT NULL,
  actor_id uuid REFERENCES users (id),
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events (order_id, id);

CREATE TABLE payment_events (
  id text PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders (id),
  amount bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
