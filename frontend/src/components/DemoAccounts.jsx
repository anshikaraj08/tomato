import { useCallback } from 'react';
import { useSession } from '../api/session.js';
import { sentence } from '../format.js';
import { usePolling } from '../hooks.js';
import { ErrorNote } from './ErrorNote.jsx';

const REFRESH_MS = 60_000;

export function DemoAccounts({ onChoose }) {
  const { api } = useSession();
  const load = useCallback((signal) => api.get('/api/auth/demo', signal), [api]);
  const { data, error } = usePolling(load, REFRESH_MS);

  return (
    <section className="card narrow">
      <h2>Demo accounts</h2>
      <ErrorNote error={error} />
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (
        <>
          <p>
            Password for all: <code>{data.password}</code>
          </p>
          <ul className="items">
            {data.accounts.map(({ role, email }) => (
              <li key={role} className="demo">
                <span className="grow">
                  <strong>{sentence(role.toUpperCase())}</strong>
                  <br />
                  <code>{email}</code>
                </span>
                <button
                  type="button"
                  aria-label={`Use the ${role} account`}
                  onClick={() => onChoose({ email, password: data.password })}
                >
                  Use
                </button>
              </li>
            ))}
          </ul>
          <p className="muted">
            Open each account in its own window. The demo restaurant (DE300002) is where the map
            opens, so choose “Use map centre” as the customer and the rider. These accounts are
            shared, so do not enter anything private.
          </p>
        </>
      )}
    </section>
  );
}
