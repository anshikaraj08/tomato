-- A rider's current orders, read by batching and by the ETA of batched routes.
CREATE INDEX orders_rider_active_idx ON orders (rider_id) WHERE status IN ('READY', 'PICKED_UP');
