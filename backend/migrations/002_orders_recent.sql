CREATE INDEX orders_recent_idx ON orders (created_at DESC, id DESC);
