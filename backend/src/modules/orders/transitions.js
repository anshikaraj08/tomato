import { AppError } from '../../lib/errors.js';

export const STATUSES = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];

const TRANSITIONS = [
  { from: 'PLACED', to: 'ACCEPTED', roles: ['restaurant', 'admin'], needs: 'payment' },
  { from: 'ACCEPTED', to: 'READY', roles: ['restaurant', 'admin'] },
  { from: 'READY', to: 'PICKED_UP', roles: ['rider', 'admin'], needs: 'rider' },
  { from: 'PICKED_UP', to: 'DELIVERED', roles: ['rider', 'admin'] },
  { from: 'PLACED', to: 'CANCELLED', roles: ['customer', 'restaurant', 'admin'] },
  { from: 'ACCEPTED', to: 'CANCELLED', roles: ['restaurant', 'admin'] },
  { from: 'READY', to: 'CANCELLED', roles: ['admin'] },
];

export function assertTransition(order, to, role) {
  const rule = TRANSITIONS.find((t) => t.from === order.status && t.to === to);
  if (!rule) {
    throw new AppError(409, 'ILLEGAL_TRANSITION', `Cannot move from ${order.status} to ${to}`);
  }
  if (!rule.roles.includes(role)) {
    throw new AppError(403, 'FORBIDDEN', `A ${role} cannot move an order to ${to}`);
  }
  if (rule.needs === 'payment' && !order.paid_at) {
    throw new AppError(409, 'ORDER_UNPAID', 'The order has not been paid');
  }
  if (rule.needs === 'rider' && !order.rider_id) {
    throw new AppError(409, 'NO_RIDER', 'No rider has accepted this order');
  }
}
