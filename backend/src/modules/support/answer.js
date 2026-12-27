const STATUS_TEXT = {
  PLACED: 'Your order has been placed and is waiting for the restaurant.',
  ACCEPTED: 'The restaurant has accepted your order and is preparing it.',
  READY: 'Your food is ready and will be collected by a rider.',
  PICKED_UP: 'A rider has picked up your order and is on the way.',
  DELIVERED: 'Your order has been delivered.',
  CANCELLED: 'Your order has been cancelled.',
};

const REASON_TEXT = {
  PAYMENT_PENDING: 'the payment took longer than expected',
  RESTAURANT_SLOW: 'the restaurant took longer than expected',
  NO_RIDER_AVAILABLE: 'no rider was free nearby',
  OFFERS_EXPIRED: 'the riders we asked did not respond in time',
  RIDER_SLOW: 'the delivery took longer than expected',
};

export function templateAnswer(facts) {
  const parts = [STATUS_TEXT[facts.status]];
  if (facts.status === 'PLACED' && !facts.paid) parts.push('The payment is still pending.');
  if (facts.eta_minutes !== null) {
    parts.push(`Estimated time left: about ${facts.eta_minutes} minutes.`);
  }
  if (facts.minutes_late > 0) {
    parts.push(
      `It is ${facts.minutes_late} minutes late because ${REASON_TEXT[facts.delay_reason]}.`,
    );
  }
  return parts.join(' ');
}

const only = (words) => new RegExp(`^(?:(?:${words})(?: |$))+$`);
const GREETING = only('hi+|hello|hey+|good (?:morning|afternoon|evening)|there');
const THANKS = only(
  'ok+|okay|k|fine|good|great|cool|nice|perfect|alright|all right|got it|thanks?|thank you|thx|ty|so much|bye',
);

// A fixed reply when the whole message is a greeting or a thank-you, with nothing to look up.
export function smallTalk(question) {
  const text = question
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  if (GREETING.test(text)) return 'Hello! What would you like to know about your order?';
  if (THANKS.test(text)) return 'Happy to help! Ask me any time about your order.';
  return null;
}

// Words that claim each status. Deliberately broad: a false alarm only means the template is used.
const CLAIMS = {
  PLACED: /\b(placed|received|awaiting|waiting for)\b/,
  ACCEPTED: /\b(accepted|prepar\w*|cook\w*|kitchen)\b/,
  READY: /\bready\b/,
  PICKED_UP:
    /\b(picked ?up|collected|(on|its|the|your) way|en ?route|out for delivery|in transit)\b/,
  DELIVERED: /\b(deliver(ed|s)|arrived|dropped off|handed|complete[d]?|at your door)\b/,
  CANCELLED: /\b(cancel\w*|called off|refund\w*)\b/,
};
const MAX_ANSWER_LENGTH = 600;

// The answer must claim the real status, claim no other, and use no number absent from the facts.
export function isFaithful(answer, facts) {
  if (typeof answer !== 'string' || answer.length > MAX_ANSWER_LENGTH) return false;
  const text = answer
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[_\-/\s]+/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '');
  const claimed = Object.keys(CLAIMS).filter((status) => CLAIMS[status].test(text));
  const known = new Set(JSON.stringify(facts).match(/\d+/g));
  const numbers = answer.normalize('NFKC').match(/\d+/g) ?? [];
  return claimed.length === 1 && claimed[0] === facts.status && numbers.every((n) => known.has(n));
}
