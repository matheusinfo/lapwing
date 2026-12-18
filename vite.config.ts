import { defineConfig } from 'vitest/config';
import { serviceWorker } from './scripts/sw-plugin.ts';

// Optional sync server for `npm run dev` / `npm run preview`:
//   python3 sync/server.py  (SYNC_DB=/tmp/lapwing.db SYNC_PORT=8787)
//   LAPWING_SYNC_URL=http://127.0.0.1:8787 npm run dev
//
// Optional coach server (needs ANTHROPIC_API_KEY in .env):
//   npm run coach  (COACH_PORT=8001)
//   LAPWING_COACH_URL=http://127.0.0.1:8001 npm run dev
//
// Optional Intervals.icu sync server (needs INTERVALS_KEY in .env):
//   npm run intervals  (INTERVALS_PORT=8002)
//   LAPWING_INTERVALS_URL=http://127.0.0.1:8002 npm run dev
const syncUrl = process.env.LAPWING_SYNC_URL;
const coachUrl = process.env.LAPWING_COACH_URL;
const intervalsUrl = process.env.LAPWING_INTERVALS_URL;
const proxy = {
  ...(syncUrl ? { '/api/sync': { target: syncUrl, changeOrigin: true } } : {}),
  ...(coachUrl ? { '/api/coach': { target: coachUrl, changeOrigin: true } } : {}),
  ...(intervalsUrl ? { '/api/intervals': { target: intervalsUrl, changeOrigin: true } } : {}),
};

export default defineConfig({
  // Writes dist/sw.js (offline app, updates, share target) at the end of `vite build`.
  plugins: [serviceWorker()],
  server: { proxy },
  preview: { proxy },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
