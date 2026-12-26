import { useCallback, useState } from 'react';
import { useSession } from '../api/session.js';
import { ErrorNote } from '../components/ErrorNote.jsx';
import { StatusBadge } from '../components/OrderInfo.jsx';
import { sentence, shortId } from '../format.js';
import { usePolling } from '../hooks.js';

const REFRESH_MS = 30_000;

export function OpsPage() {
  const { api } = useSession();
  const [cursor, setCursor] = useState(null);
  const load = useCallback(
    (signal) => api.get(`/api/ops/delays${cursor ? `?cursor=${cursor}` : ''}`, signal),
    [api, cursor],
  );
  const { data, error } = usePolling(load, REFRESH_MS);
  const groups = data?.reasons.toSorted((a, b) => b.count - a.count);

  return (
    <>
      <h1>Late orders</h1>
      <p className="muted">Orders from the last 24 hours that took longer than 45 minutes.</p>
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Loading…</p>}
      {groups?.length === 0 && <p className="muted">No late orders.</p>}
      {groups?.map(({ reason, count, orders }) => (
        <details key={reason} className="card" open>
          <summary>
            <strong>{sentence(reason)}</strong> · {count} {count === 1 ? 'order' : 'orders'}
          </summary>
          <table>
            <thead>
              <tr>
                <th>Order</th>
                <th>Status</th>
                <th>Minutes late</th>
              </tr>
            </thead>
            <tbody>
              {orders.map(({ id, status, minutes_late }) => (
                <tr key={id}>
                  <td>{shortId(id)}</td>
                  <td>
                    <StatusBadge status={status} />
                  </td>
                  <td>{minutes_late}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}
      <div className="row">
        {cursor && (
          <button type="button" onClick={() => setCursor(null)}>
            Back to newest
          </button>
        )}
        {data?.next_cursor && (
          <button type="button" onClick={() => setCursor(data.next_cursor)}>
            Older late orders
          </button>
        )}
      </div>
    </>
  );
}
