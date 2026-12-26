import { useCallback, useEffect, useRef, useState } from 'react';
import { readEvents } from './api/events.js';
import { useSession } from './api/session.js';
import { applyEvent, isFinal, isPermanent, retryDelay } from './tracking.js';

// The server sends a heartbeat every 15 seconds.
const SILENCE_MS = 40_000;

// Calls `load(signal)` now and then `ms` after each answer. Pass null to pause.
export function usePolling(load, ms) {
  const [state, setState] = useState({ data: null, error: null });
  const restart = useRef(() => {});

  useEffect(() => {
    if (!load) return;
    let timer;
    let controller;
    const run = async () => {
      clearTimeout(timer);
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      let next;
      try {
        const data = await load(signal);
        next = () => ({ data, error: null });
      } catch (error) {
        next = (previous) => ({ ...previous, error });
      }
      if (signal.aborted) return;
      setState(next);
      timer = setTimeout(run, ms);
    };
    restart.current = run;
    run();
    return () => {
      restart.current = () => {};
      clearTimeout(timer);
      controller.abort();
    };
  }, [load, ms]);

  const reload = useCallback(() => restart.current(), []);
  return { ...state, reload };
}

// One user action at a time, with its pending and error state.
export function useAction(action) {
  const [state, setState] = useState({ pending: false, error: null });
  const run = async (...args) => {
    setState({ pending: true, error: null });
    try {
      await action(...args);
      setState({ pending: false, error: null });
    } catch (error) {
      setState({ pending: false, error });
    }
  };
  return { ...state, run };
}

export function useNow(ms) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

// Follows an order until it is final, reconnecting whenever the stream drops.
export function useTracking(orderId) {
  const { api } = useSession();
  const [state, setState] = useState({ order: null, live: false, error: null });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer;

    const follow = async () => {
      let order = null;
      for (let attempt = 0; !signal.aborted; attempt++) {
        let error = null;
        try {
          const body = await api.stream(`/api/orders/${orderId}/track`, signal);
          for await (const event of readEvents(body, SILENCE_MS)) {
            if (signal.aborted) return;
            attempt = 0;
            order = applyEvent(order, event);
            setState({ order, live: true, error: null });
          }
        } catch (err) {
          error = err;
        }
        if (signal.aborted) return;
        const permanent = error && isPermanent(error);
        setState({ order, live: false, error: permanent ? error : null });
        if (permanent || isFinal(order?.status)) return;
        await new Promise((resolve) => {
          timer = setTimeout(resolve, retryDelay(attempt));
        });
      }
    };
    follow();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, orderId]);

  return state;
}

// Locations of the restaurants behind these orders, keyed by restaurant id.
export function useRestaurants(orders) {
  const { api } = useSession();
  const ids = [...new Set(orders.map((order) => order.restaurant_id))].sort().join();
  const load = useCallback(
    async (signal) => {
      const found = await Promise.all(
        ids.split(',').map((id) => api.get(`/api/restaurants/${id}`, signal)),
      );
      return Object.fromEntries(found.map(({ id, location }) => [id, location]));
    },
    [api, ids],
  );
  return usePolling(ids ? load : null, 60_000).data ?? {};
}
