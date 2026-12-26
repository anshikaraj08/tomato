import { useMemo, useState } from 'react';
import { createApi } from './api/client.js';
import { SessionContext } from './api/session.js';
import { sentence } from './format.js';
import { CustomerPage } from './pages/CustomerPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { OpsPage } from './pages/OpsPage.jsx';
import { RestaurantPage } from './pages/RestaurantPage.jsx';
import { RiderPage } from './pages/RiderPage.jsx';
import { API_URL } from './settings.js';

const PAGES = {
  customer: CustomerPage,
  restaurant: RestaurantPage,
  rider: RiderPage,
  admin: OpsPage,
};

export function App() {
  // Memory only: a token in browser storage could be read by any injected script.
  const [session, setSession] = useState(null);
  const [notice, setNotice] = useState(null);

  const context = useMemo(() => {
    const signOut = (message = null) => {
      setSession(null);
      setNotice(message);
    };
    const onSignedOut = () => signOut('Your session has ended. Sign in again.');
    return { session, signOut, api: createApi(API_URL, { token: session?.token, onSignedOut }) };
  }, [session]);

  const Page = session ? PAGES[session.role] : LoginPage;
  return (
    <SessionContext value={context}>
      <header className="bar">
        <span className="brand">🍅 Tomato Live</span>
        {session && (
          <>
            <span className="muted">{sentence(session.role.toUpperCase())}</span>
            <button type="button" className="quiet" onClick={() => context.signOut()}>
              Sign out
            </button>
          </>
        )}
      </header>
      <main>
        <Page notice={notice} onSignedIn={setSession} />
      </main>
    </SessionContext>
  );
}
