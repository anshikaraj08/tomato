import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '../api/session.js';
import { ErrorNote } from '../components/ErrorNote.jsx';
import { LocationPicker } from '../components/LocationPicker.jsx';
import { Offers } from '../components/Offers.jsx';
import { OrderHeading, OrderItems } from '../components/OrderInfo.jsx';
import { StatusActions } from '../components/StatusActions.jsx';
import { formatTime, shortId } from '../format.js';
import { usePolling, useRestaurants } from '../hooks.js';

const PING_MS = 5_000;
const REFRESH_MS = 5_000;

export function RiderPage() {
  const { api, session } = useSession();
  const [position, setPosition] = useState(null);
  const [online, setOnline] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followError, setFollowError] = useState(null);

  // Kept in a ref so that moving does not restart the ping timer.
  const latest = useRef(null);
  useEffect(() => {
    latest.current = position;
  }, [position]);

  useEffect(() => {
    if (!following) return;
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setFollowError(null);
        setPosition({ lat: coords.latitude, lng: coords.longitude });
      },
      () => {
        setFollowing(false);
        setFollowError(new Error('Your device location is not available. Use the map instead.'));
      },
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [following]);

  const sendLocation = useCallback(
    async (signal) => {
      await api.post(`/api/riders/${session.id}/location`, latest.current, { signal });
      return new Date();
    },
    [api, session.id],
  );
  const ping = usePolling(online ? sendLocation : null, PING_MS);

  const loadOrders = useCallback((signal) => api.get('/api/orders?limit=100', signal), [api]);
  const { data, error, reload } = usePolling(loadOrders, REFRESH_MS);
  const current = data?.orders.filter(({ status }) => status === 'READY' || status === 'PICKED_UP');
  const restaurants = useRestaurants(current ?? []);

  const stops = (current ?? []).flatMap((order) => {
    const pickup = order.status === 'READY' && restaurants[order.restaurant_id];
    const name = shortId(order.id);
    return [
      ...(pickup
        ? [{ id: `p${order.id}`, kind: 'restaurant', label: `Pick up ${name}`, position: pickup }]
        : []),
      { id: `d${order.id}`, kind: 'home', label: `Deliver ${name}`, position: order.dropoff },
    ];
  });

  return (
    <>
      <div className="row">
        <h1 className="grow">Deliveries</h1>
        <button
          type="button"
          className={online ? '' : 'primary'}
          disabled={!position}
          onClick={() => setOnline(!online)}
        >
          {online ? 'Go offline' : 'Go online'}
        </button>
      </div>
      <p className="muted" role="status">
        {!position && 'Set your position to go online.'}
        {position && !online && 'You are offline. New offers stop within a minute.'}
        {online &&
          (ping.data ? `Online. Location sent ${formatTime(ping.data)}.` : 'Going online…')}
      </p>
      <ErrorNote error={online ? ping.error : null} />
      <Offers onAccepted={reload} />
      <section className="card">
        <LocationPicker
          label="My position"
          kind="rider"
          value={position}
          onChange={(chosen) => {
            setFollowing(false);
            setPosition(chosen);
          }}
          markers={stops}
        />
        <label className="choice">
          <input
            type="checkbox"
            checked={following}
            onChange={(event) => setFollowing(event.target.checked)}
          />
          Follow my device as I move
        </label>
        <ErrorNote error={followError} />
      </section>
      <h2>Current orders</h2>
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Loading orders…</p>}
      {current?.length === 0 && <p className="muted">Nothing to deliver right now.</p>}
      <ul className="cards">
        {current?.map((order) => (
          <li key={order.id} className="card">
            <OrderHeading order={order} />
            <OrderItems order={order} />
            <StatusActions order={order} onChanged={reload} />
          </li>
        ))}
      </ul>
    </>
  );
}
