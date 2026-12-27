import { useState } from 'react';
import { useSession } from '../api/session.js';
import { DemoAccounts } from '../components/DemoAccounts.jsx';
import { ErrorNote } from '../components/ErrorNote.jsx';
import { LocationPicker } from '../components/LocationPicker.jsx';
import { useAction } from '../hooks.js';
import { DEMO } from '../settings.js';

const MIN_PASSWORD = 8;

export function LoginPage({ notice, onSignedIn }) {
  const { api } = useSession();
  const [isNew, setIsNew] = useState(false);
  const [login, setLogin] = useState({ email: '', password: '' });
  const [role, setRole] = useState('customer');
  const [location, setLocation] = useState(null);
  const submit = useAction(async (form) => {
    const { email, password } = login;
    const capacity = form.get('capacity');
    const extra = {
      customer: {},
      restaurant: { location },
      rider: { capacity: Number(capacity) },
    };
    if (isNew && role === 'restaurant' && !location) {
      throw new Error('Choose where the restaurant is on the map.');
    }
    onSignedIn(
      isNew
        ? await api.post('/api/auth/register', { email, password, role, ...extra[role] })
        : await api.post('/api/auth/login', { email, password }),
    );
  });

  const edit = ({ target }) => setLogin({ ...login, [target.name]: target.value });

  return (
    <>
      <form
        className="card narrow"
        onSubmit={(event) => {
          event.preventDefault();
          submit.run(new FormData(event.currentTarget));
        }}
      >
        <h1>{isNew ? 'Create an account' : 'Sign in'}</h1>
        {notice && (
          <p className="note" role="status">
            {notice}
          </p>
        )}
        <label>
          Email
          <input
            name="email"
            type="email"
            autoComplete="username"
            required
            maxLength={254}
            value={login.email}
            onChange={edit}
          />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={isNew ? 'new-password' : 'current-password'}
            required
            minLength={isNew ? MIN_PASSWORD : 1}
            maxLength={128}
            value={login.password}
            onChange={edit}
          />
        </label>
        {isNew && (
          <label>
            I am a
            <select value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="customer">Customer</option>
              <option value="restaurant">Restaurant</option>
              <option value="rider">Rider</option>
            </select>
          </label>
        )}
        {isNew && role === 'rider' && (
          <label>
            Orders I can carry at once
            <input name="capacity" type="number" min={1} max={10} defaultValue={2} required />
          </label>
        )}
        {isNew && role === 'restaurant' && (
          <LocationPicker
            label="Restaurant location"
            kind="restaurant"
            value={location}
            onChange={setLocation}
          />
        )}
        <ErrorNote error={submit.error} />
        <button type="submit" className="primary" disabled={submit.pending}>
          {submit.pending ? 'Please wait…' : isNew ? 'Create account' : 'Sign in'}
        </button>
        <button type="button" className="quiet" onClick={() => setIsNew(!isNew)}>
          {isNew ? 'I already have an account' : 'Create an account'}
        </button>
      </form>
      {DEMO && (
        <DemoAccounts
          onChoose={(account) => {
            setIsNew(false);
            setLogin(account);
          }}
        />
      )}
    </>
  );
}
