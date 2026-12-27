import { sql } from '../../lib/db.js';
import { getOrder } from '../orders/service.js';
import { getEta } from '../tracking/service.js';
import { isFaithful, smallTalk, templateAnswer } from './answer.js';
import { explainDelay, PROMISE_MINUTES } from './delays.js';
import { askModel } from './model.js';

const LOOKBACK_HOURS = 24;

const eventsJson = sql`(
  SELECT json_agg(json_build_object('type', e.type, 'at', extract(epoch FROM e.created_at) * 1000)
    ORDER BY e.id)
  FROM order_events e WHERE e.order_id = o.id)`;

export async function answerQuestion({ order_id: orderId, question }, user, log) {
  const readFacts = async () => {
    const [order, eta, [{ events }]] = await Promise.all([
      getOrder(orderId, user),
      getEta(orderId),
      sql`SELECT ${eventsJson} AS events FROM orders o WHERE o.id = ${orderId}`,
    ]);
    const { reason, minutes_late } = explainDelay(events);
    return {
      order_id: orderId,
      status: order.status,
      paid: order.paid,
      eta_minutes: eta === null ? null : Math.ceil(eta / 60),
      delay_reason: reason,
      minutes_late,
    };
  };

  await getOrder(orderId, user);
  let facts = await readFacts();
  const reply = smallTalk(question);
  if (reply) return { answer: reply, source: 'template', facts };
  let answer = null;
  try {
    answer = await askModel(question, facts);
  } catch (err) {
    log.warn({ err }, 'support model unavailable, using the template');
  }
  // The order may have moved on while the model was thinking.
  const current = await readFacts();
  if (current.status !== facts.status) answer = null;
  facts = answer === null ? current : facts;
  return answer !== null && isFaithful(answer, facts)
    ? { answer, source: 'ai', facts }
    : { answer: templateAnswer(facts), source: 'template', facts };
}

export async function listDelays({ limit, cursor }) {
  const older = cursor
    ? sql`AND (o.created_at, o.id) < (SELECT created_at, id FROM orders WHERE id = ${cursor})`
    : sql``;
  const rows = await sql`
    SELECT o.id, o.status, ${eventsJson} AS events FROM orders o
    WHERE o.status <> 'CANCELLED' ${older}
      AND o.created_at > now() - make_interval(hours => ${LOOKBACK_HOURS})
      AND o.created_at + make_interval(mins => ${PROMISE_MINUTES}) < coalesce(
        (SELECT d.created_at FROM order_events d
          WHERE d.order_id = o.id AND d.type = 'DELIVERED'), now())
    ORDER BY o.created_at DESC, o.id DESC LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  const groups = new Map();
  for (const { id, status, events } of page) {
    const { reason, minutes_late } = explainDelay(events);
    if (!groups.has(reason)) groups.set(reason, []);
    groups.get(reason).push({ id, status, minutes_late });
  }
  return {
    reasons: [...groups].map(([reason, orders]) => ({ reason, count: orders.length, orders })),
    next_cursor: rows.length > limit ? page.at(-1).id : null,
  };
}
