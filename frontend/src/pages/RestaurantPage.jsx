import { OrderHeading, OrderItems } from '../components/OrderInfo.jsx';
import { OrderList } from '../components/OrderList.jsx';
import { StatusActions } from '../components/StatusActions.jsx';

export const RestaurantPage = () => (
  <>
    <h1>Incoming orders</h1>
    <OrderList empty="No orders yet. New ones appear here by themselves.">
      {(order, reload) => (
        <>
          <OrderHeading order={order} />
          <OrderItems order={order} />
          {order.status === 'PLACED' && !order.paid && (
            <p className="muted">You can accept this order once it is paid.</p>
          )}
          {order.status === 'READY' && (
            <p className="muted">{order.rider_id ? 'A rider is coming.' : 'Finding a rider…'}</p>
          )}
          <StatusActions order={order} onChanged={reload} />
        </>
      )}
    </OrderList>
  </>
);
