import { useRef } from 'react';
import { useAction } from '../hooks.js';
import { CITY_CENTRE } from '../settings.js';
import { ErrorNote } from './ErrorNote.jsx';
import { MapView } from './MapView.jsx';

const locate = () =>
  new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => reject(new Error('Your location is not available. Choose a point on the map.')),
      { timeout: 10_000 },
    );
  });

export function LocationPicker({ label, kind, value, onChange, markers = [] }) {
  const centre = useRef(CITY_CENTRE);
  const device = useAction(async () => onChange(await locate()));
  const chosen = value ? [{ id: 'chosen', kind, label, position: value }] : [];

  return (
    <fieldset>
      <legend>{label}</legend>
      <MapView
        label={`Map: ${label}`}
        markers={[...chosen, ...markers]}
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
      </div>
      <ErrorNote error={device.error} />
    </fieldset>
  );
}
