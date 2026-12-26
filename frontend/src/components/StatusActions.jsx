import { useSession } from '../api/session.js';
import { useAction } from '../hooks.js';
import { ErrorNote } from './ErrorNote.jsx';

// What each role may do from each status. The server enforces the same rules.
const ACTIONS = {
  customer: { PLACED: ['CANCELLED'] },
  restaurant: { PLACED: ['ACCEPTED', 'CANCELLED'], ACCEPTED: ['READY', 'CANCELLED'] },
  rider: { READY: ['PICKED_UP'], PICKED_UP: ['DELIVERED'] },
};
const LABELS = {
  ACCEPTED: 'Accept',
  READY: 'Mark ready',
  PICKED_UP: 'Picked up',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancel order',
};

export function StatusActions({ order, onChanged }) {
  const { api, session } = useSession();
  const change = useAction(async (status) => {
    if (status === 'CANCELLED' && !window.confirm('Cancel this order?')) return;
    try {
      await api.post(`/api/orders/${order.id}/status`, { status });
    } finally {
      // After a refusal too: the order has probably moved on.
      onChanged();
    }
  });
  const actions = ACTIONS[session.role][order.status] ?? [];
  if (!actions.length && !change.error) return null;

  return (
    <>
      <div className="row">
        {actions.map((status) => (
          <button
            key={status}
            type="button"
            className={status === 'CANCELLED' ? 'danger' : 'primary'}
            disabled={change.pending || (status === 'ACCEPTED' && !order.paid)}
            onClick={() => change.run(status)}
          >
            {LABELS[status]}
          </button>
        ))}
      </div>
      <ErrorNote error={change.error} />
    </>
  );
}
