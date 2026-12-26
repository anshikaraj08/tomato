import { useCallback, useState } from 'react';
import { useSession } from '../api/session.js';
import { usePolling } from '../hooks.js';
import { ErrorNote } from './ErrorNote.jsx';

const REFRESH_MS = 5_000;

// The caller's own orders, newest first. `children(order, reload)` draws one.
export function OrderList({ empty, children }) {
  const { api } = useSession();
  const [cursor, setCursor] = useState(null);
  const load = useCallback(
    (signal) => api.get(`/api/orders${cursor ? `?cursor=${cursor}` : ''}`, signal),
    [api, cursor],
  );
  const { data, error, reload } = usePolling(load, REFRESH_MS);

  return (
    <>
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Loading orders…</p>}
      {data?.orders.length === 0 && <p className="muted">{empty}</p>}
      <ul className="cards">
        {data?.orders.map((order) => (
          <li key={order.id} className="card">
            {children(order, reload)}
          </li>
        ))}
      </ul>
      <div className="row">
        {cursor && (
          <button type="button" onClick={() => setCursor(null)}>
            Back to newest
          </button>
        )}
        {data?.next_cursor && (
          <button type="button" onClick={() => setCursor(data.next_cursor)}>
            Older orders
          </button>
        )}
      </div>
    </>
  );
}
