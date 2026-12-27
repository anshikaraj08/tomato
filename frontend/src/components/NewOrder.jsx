import { useCallback, useState } from 'react';
import { useSession } from '../api/session.js';
import { formatMoney, shortId } from '../format.js';
import { useAction, usePolling } from '../hooks.js';
import { createKeyring } from '../idempotency.js';
import { MENU } from '../settings.js';
import { ErrorNote } from './ErrorNote.jsx';
import { LocationPicker } from './LocationPicker.jsx';

const REFRESH_MS = 10_000;
const MAX_QUANTITY = 20;

export function NewOrder({ onPlaced }) {
  const { api } = useSession();
  const [dropoff, setDropoff] = useState(null);
  const [restaurantId, setRestaurantId] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [keyring] = useState(() => createKeyring());

  const load = useCallback(
    (signal) => api.get(`/api/restaurants?lat=${dropoff.lat}&lng=${dropoff.lng}`, signal),
    [api, dropoff],
  );
  const nearby = usePolling(dropoff ? load : null, REFRESH_MS);
  const restaurants = nearby.data?.restaurants ?? [];
  // Moving the drop-off can leave the chosen restaurant out of range.
  const restaurant = restaurants.find(({ id }) => id === restaurantId);

  const items = MENU.flatMap((dish) =>
    quantities[dish.name] ? [{ ...dish, quantity: quantities[dish.name] }] : [],
  );
  const total = items.reduce((sum, item) => sum + item.quantity * item.price, 0);

  const place = useAction(async () => {
    const body = { restaurant_id: restaurant.id, items, dropoff };
    const order = await api.post('/api/orders', body, {
      headers: { 'idempotency-key': keyring.keyFor(body) },
    });
    keyring.clear();
    onPlaced(order.id);
  });

  return (
    <form
      className="card"
      onSubmit={(event) => {
        event.preventDefault();
        place.run();
      }}
    >
      <LocationPicker label="Deliver to" kind="home" value={dropoff} onChange={setDropoff} />
      <fieldset>
        <legend>Restaurant</legend>
        <ErrorNote error={nearby.error} />
        {!dropoff && <p className="muted">Choose where to deliver first.</p>}
        {dropoff && !nearby.data && !nearby.error && <p className="muted">Looking nearby…</p>}
        {nearby.data && !restaurants.length && (
          <div className="note">
            No restaurants have joined within 10 km of this point. Choose another point, or create a
            restaurant account near here.
            {import.meta.env.DEV && (
              <>
                {' '}
                To add demo ones, run this in <code>backend/</code>:
                <code className="block">
                  npm run seed -- --lat={dropoff.lat.toFixed(4)} --lng={dropoff.lng.toFixed(4)}
                </code>
              </>
            )}
          </div>
        )}
        <div className="choices">
          {restaurants.map(({ id, distance_km }) => (
            <label key={id} className="choice">
              <input
                type="radio"
                name="restaurant"
                checked={id === restaurantId}
                onChange={() => setRestaurantId(id)}
              />
              <span className="grow">Restaurant {shortId(id)}</span>
              <span className="muted">{distance_km.toFixed(1)} km</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Menu</legend>
        {MENU.map(({ name, price }) => (
          <label key={name} className="choice">
            <span className="grow">{name}</span>
            <span className="muted">{formatMoney(price)}</span>
            <input
              type="number"
              aria-label={`Quantity of ${name}`}
              min={0}
              max={MAX_QUANTITY}
              value={quantities[name] ?? 0}
              onChange={(event) =>
                setQuantities({
                  ...quantities,
                  [name]: Math.min(MAX_QUANTITY, Math.max(0, Math.trunc(event.target.value))),
                })
              }
            />
          </label>
        ))}
      </fieldset>
      <ErrorNote error={place.error} />
      <button
        type="submit"
        className="primary"
        disabled={place.pending || !restaurant || !items.length}
      >
        {place.pending ? 'Placing…' : `Place order · ${formatMoney(total)}`}
      </button>
    </form>
  );
}
