import { formatDateTime, formatMoney, sentence, shortId } from '../format.js';

export const StatusBadge = ({ status }) => (
  <span className={`badge ${status.toLowerCase()}`}>{sentence(status)}</span>
);

export const OrderHeading = ({ order }) => (
  <div className="row">
    <strong className="grow">Order {shortId(order.id)}</strong>
    {order.status !== 'CANCELLED' && (
      <span className={`badge ${order.paid ? 'delivered' : 'unpaid'}`}>
        {order.paid ? 'Paid' : 'Not paid'}
      </span>
    )}
    <StatusBadge status={order.status} />
  </div>
);

export const OrderItems = ({ order }) => (
  <>
    <ul className="items">
      {order.items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: an order's items never change or move
        <li key={i}>
          <span className="grow">
            {item.quantity} × {item.name}
          </span>
          {formatMoney(item.quantity * item.price)}
        </li>
      ))}
      <li>
        <strong className="grow">Total</strong>
        <strong>{formatMoney(order.total)}</strong>
      </li>
    </ul>
    <p className="muted">Placed {formatDateTime(order.created_at)}</p>
  </>
);
