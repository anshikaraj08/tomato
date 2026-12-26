import { useCallback, useRef, useState } from 'react';
import { useSession } from '../api/session.js';
import { shortId } from '../format.js';
import { useAction, useNow, usePolling } from '../hooks.js';
import { secondsLeft, trackOffers } from '../offers.js';
import { ErrorNote } from './ErrorNote.jsx';

const REFRESH_MS = 2_000;

export function Offers({ onAccepted }) {
  const { api, session } = useSession();
  const path = `/api/riders/${session.id}/offers`;
  const now = useNow(1_000);
  const seen = useRef(new Map());
  const answered = useRef(new Set());
  const [missed, setMissed] = useState(null);

  const load = useCallback(
    async (signal) => {
      const { offers } = await api.get(path, signal);
      const previous = seen.current;
      seen.current = trackOffers(previous, offers, Date.now());
      const gone = [...previous.keys()].find(
        (id) => !seen.current.has(id) && !answered.current.has(id),
      );
      if (gone) setMissed('An offer ran out or was withdrawn. The next one will appear here.');
      else if (offers.length) setMissed(null);
      return offers.map((offer) => ({ ...offer, firstSeen: seen.current.get(offer.offer_id) }));
    },
    [api, path],
  );
  const { data: offers, error, reload } = usePolling(load, REFRESH_MS);
  const accept = useAction(async (offerId) => {
    answered.current.add(offerId);
    setMissed(null);
    try {
      await api.post(`${path}/${offerId}/accept`);
    } catch (err) {
      // It may still be open, for example after a network failure.
      if (err.status !== 409) answered.current.delete(offerId);
      throw err;
    } finally {
      reload();
      onAccepted();
    }
  });

  return (
    <section className="card">
      <h2>Offers</h2>
      <div aria-live="polite">
        {offers?.length === 0 && <p className="muted">No offers right now.</p>}
        {offers?.map(({ offer_id, order_id, firstSeen }) => (
          <div key={offer_id} className="row offer">
            <strong className="grow">Order {shortId(order_id)}</strong>
            <span className="muted" aria-hidden="true">
              {secondsLeft(firstSeen, now)} s left
            </span>
            <button
              type="button"
              className="primary"
              disabled={accept.pending}
              onClick={() => accept.run(offer_id)}
            >
              Accept
            </button>
          </div>
        ))}
        {missed && <p className="note">{missed}</p>}
      </div>
      <ErrorNote error={accept.error ?? error} />
    </section>
  );
}
