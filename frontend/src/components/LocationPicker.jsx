import { useRef, useState } from 'react';
import { useAction } from '../hooks.js';
import { CITY_CENTRE, DEMO } from '../settings.js';
import { ErrorNote } from './ErrorNote.jsx';
import { MapView } from './MapView.jsx';

const locate = () =>
  new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => reject(new Error('Your location is not available. Choose a point on the map.')),
      // A recent reading is good enough, and arrives at once while the device is being followed.
      { timeout: 10_000, maximumAge: 60_000 },
    );
  });

export function LocationPicker({ label, kind, value, onChange, markers = [] }) {
  const centre = useRef(CITY_CENTRE);
  const [focus, setFocus] = useState(0);
  const choose = (position) => {
    onChange(position);
    setFocus((count) => count + 1);
  };
  const device = useAction(async () => choose(await locate()));
  const chosen = value ? [{ id: 'chosen', kind, label, position: value }] : [];

  return (
    <fieldset>
      <legend>{label}</legend>
      <MapView
        label={`Map: ${label}`}
        markers={[...chosen, ...markers]}
        focus={focus}
        onPick={({ lat, lng }) => onChange({ lat, lng })}
        onMove={({ lat, lng }) => {
          centre.current = { lat, lng };
        }}
      />
      <div className="row">
        <span className="muted wide">
          {value
            ? `Chosen: ${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}`
            : 'Click the map to choose a point.'}
        </span>
        <button type="button" onClick={device.run} disabled={device.pending}>
          {device.pending ? 'Locating…' : 'Use my location'}
        </button>
        <button type="button" onClick={() => onChange(centre.current)}>
          Use map centre
        </button>
        {DEMO && (
          <button type="button" onClick={() => choose(CITY_CENTRE)}>
            Use demo area
          </button>
        )}
      </div>
      <ErrorNote error={device.error} />
    </fieldset>
  );
}
