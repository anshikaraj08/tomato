export const STEPS = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'];

export const isFinal = (status) => status === 'DELIVERED' || status === 'CANCELLED';

// Folds one stream event into what the page shows.
export function applyEvent(state, { event, data }) {
  if (event === 'snapshot') return data;
  if (event === 'location') return { ...state, location: data };
  if (event === 'eta') return { ...state, ...data };
  if (event === 'status') {
    return { ...state, ...data, location: isFinal(data.status) ? null : state?.location };
  }
  return state;
}

export const retryDelay = (attempt) => Math.min(1000 * 2 ** attempt, 15_000);

// Trying again cannot help when the order is missing or belongs to someone else.
export const isPermanent = ({ status }) => status >= 400 && status < 500 && status !== 429;
