export const API_URL = import.meta.env.VITE_API_URL?.replace(/\/+$/, '');
if (!API_URL) throw new Error('VITE_API_URL is not set');

export const DEMO = import.meta.env.VITE_DEMO_ENABLED === 'true';

// Where maps open before a place is chosen.
export const CITY_CENTRE = { lat: 12.9716, lng: 77.5946 };

// The API has no menu, so the client sends names and prices (in minor units).
export const MENU = [
  { name: 'Tomato soup', price: 15000 },
  { name: 'Margherita pizza', price: 32000 },
  { name: 'Penne arrabbiata', price: 28000 },
  { name: 'Fresh lime soda', price: 8000 },
];
