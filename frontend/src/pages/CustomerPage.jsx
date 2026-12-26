import { useState } from 'react';
import { NewOrder } from '../components/NewOrder.jsx';
import { OrderHeading, OrderItems } from '../components/OrderInfo.jsx';
import { OrderList } from '../components/OrderList.jsx';
import { OrderTracking } from '../components/OrderTracking.jsx';

const NEW = 'new';

export function CustomerPage() {
  // null is the list, NEW is the form, anything else is an order id.
  const [view, setView] = useState(null);

  if (view) {
    return (
      <>
        <button type="button" className="quiet" onClick={() => setView(null)}>
          ← My orders
        </button>
        <h1>{view === NEW ? 'New order' : 'Your order'}</h1>
        {view === NEW ? <NewOrder onPlaced={setView} /> : <OrderTracking orderId={view} />}
      </>
    );
  }
  return (
    <>
      <div className="row">
        <h1 className="grow">My orders</h1>
        <button type="button" className="primary" onClick={() => setView(NEW)}>
          New order
        </button>
      </div>
      <OrderList empty="No orders yet. Place your first one.">
        {(order) => (
          <>
            <OrderHeading order={order} />
            <OrderItems order={order} />
            <button type="button" onClick={() => setView(order.id)}>
              View order
            </button>
          </>
        )}
      </OrderList>
    </>
  );
}
