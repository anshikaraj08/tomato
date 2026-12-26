import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { CITY_CENTRE } from '../settings.js';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const ZOOM = 14;
const SYMBOLS = { home: '🏠', restaurant: '🍽️', rider: '🛵' };

const icon = (kind) =>
  L.divIcon({ className: `pin pin-${kind}`, html: SYMBOLS[kind], iconSize: [34, 34] });

// markers: [{ id, kind, label, position: { lat, lng } }]
export function MapView({ label, markers, onPick, onMove }) {
  const element = useRef(null);
  const map = useRef(null);
  const drawn = useRef(new Map());
  const handlers = useRef({});
  useEffect(() => {
    handlers.current = { onPick, onMove };
  });

  useEffect(() => {
    const created = L.map(element.current).setView(CITY_CENTRE, ZOOM);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(created);
    const point = ({ lat, lng }) => L.latLng(lat, lng).wrap();
    created.on('click', (event) => handlers.current.onPick?.(point(event.latlng)));
    created.on('moveend', () => handlers.current.onMove?.(point(created.getCenter())));
    map.current = created;
    return () => {
      created.remove();
      drawn.current.clear();
    };
  }, []);

  // Compared by value, so a parent re-render does not move the map under the user.
  const content = JSON.stringify(markers);
  useEffect(() => {
    const wanted = new Map(JSON.parse(content).map((marker) => [marker.id, marker]));
    let changed = false;
    for (const [id, marker] of drawn.current) {
      if (wanted.has(id)) continue;
      marker.remove();
      drawn.current.delete(id);
    }
    for (const { id, kind, label: name, position } of wanted.values()) {
      if (drawn.current.has(id)) {
        drawn.current.get(id).setLatLng(position);
        continue;
      }
      changed = true;
      const options = { icon: icon(kind), title: name, alt: name, keyboard: false };
      drawn.current.set(id, L.marker(position, options).addTo(map.current));
    }
    if (!wanted.size) return;
    const bounds = L.latLngBounds([...wanted.values()].map((marker) => marker.position));
    if (changed || !map.current.getBounds().contains(bounds)) {
      map.current.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
  }, [content]);

  return <section ref={element} className="map" aria-label={label} />;
}
