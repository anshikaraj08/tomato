import { useCallback, useEffect } from 'react';
import { useSession } from '../api/session.js';
import { formatMoney, formatTime, sentence } from '../format.js';
import { useAction, useNow, usePolling, useRestaurants, useTracking } from '../hooks.js';
import { DEMO } from '../settings.js';
import { isFinal, STEPS } from '../tracking.js';
import { ErrorNote } from './ErrorNote.jsx';
import { MapView } from './MapView.jsx';
import { OrderHeading, OrderItems } from './OrderInfo.jsx';
import { StatusActions } from './StatusActions.jsx';
import { SupportChat } from './SupportChat.jsx';

const REFRESH_MS = 5_000;

function Timeline({ status }) {
  if (status === 'CANCELLED') return <p className="note">This order was cancelled.</p>;
  const reached = STEPS.indexOf(status);
  return (
    <ol className="timeline">
      {STEPS.map((step, i) => (
        <li
          key={step}
          className={i <= reached ? 'done' : ''}
          aria-current={i === reached ? 'step' : undefined}
        >
          {sentence(step)}
        </li>
      ))}
    </ol>
  );
}

function Eta({ arrival }) {
  const now = useNow(10_000);
  const minutes = Math.max(1, Math.ceil((new Date(arrival) - now) / 60_000));
  return (
    <p className="eta">
      <strong>{minutes} min</strong> Arriving around {formatTime(arrival)}
    </p>
  );
}

function Payment({ order, onPaid }) {
  const { api } = useSession();
  const pay = useAction(async () => {
    await api.post(`/api/orders/${order.id}/pay`);
    onPaid();
  });
  return (
    <div className="note">
      <p>Waiting for payment. The restaurant can accept the order once it is paid.</p>
      {DEMO && (
        <button type="button" className="primary" onClick={pay.run} disabled={pay.pending}>
          {pay.pending ? 'Paying…' : `Pay ${formatMoney(order.total)} (demo)`}
        </button>
      )}
      <ErrorNote error={pay.error} />
    </div>
  );
}

export function OrderTracking({ orderId }) {
  const { api } = useSession();
  const load = useCallback((signal) => api.get(`/api/orders/${orderId}`, signal), [api, orderId]);
  const { data, error, reload } = usePolling(load, REFRESH_MS);
  const tracking = useTracking(orderId);
  const restaurants = useRestaurants(data ? [data] : []);

  const liveStatus = tracking.order?.status;
  useEffect(() => {
    if (liveStatus) reload();
  }, [liveStatus, reload]);

  if (!data) return error ? <ErrorNote error={error} /> : <p className="muted">Loading order…</p>;

  const order = { ...data, status: liveStatus ?? data.status };
  const active = !isFinal(order.status);
  const { location, estimated_delivery_at: arrival, rider_id: rider } = tracking.order ?? {};
  const restaurant = restaurants[order.restaurant_id];
  const markers = [
    { id: 'home', kind: 'home', label: 'Drop-off', position: order.dropoff },
    restaurant && {
      id: 'restaurant',
      kind: 'restaurant',
      label: 'Restaurant',
      position: restaurant,
    },
    location && { id: 'rider', kind: 'rider', label: 'Rider', position: location },
  ].filter(Boolean);

  return (
    <>
      <section className="card">
        <OrderHeading order={order} />
        <Timeline status={order.status} />
        {active && !order.paid && <Payment order={order} onPaid={reload} />}
        {active && arrival && <Eta arrival={arrival} />}
        {active && order.status === 'READY' && (
          <p>{rider ? 'A rider is on the way to the restaurant.' : 'Finding a rider…'}</p>
        )}
        {active && (
          <p className="muted" role="status">
            {tracking.live ? '● Live' : 'Connecting to live updates…'}
          </p>
        )}
        <ErrorNote error={error ?? tracking.error} />
        <MapView label="Map of the delivery" markers={markers} />
        <OrderItems order={order} />
        <StatusActions order={order} onChanged={reload} />
      </section>
      <SupportChat orderId={orderId} />
    </>
  );
}
