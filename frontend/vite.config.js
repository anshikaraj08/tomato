import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The backend allows one exact origin, so never move to another port silently.
  server: { port: 5173, strictPort: true },
});
