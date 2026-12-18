/**
 * Lapwing Intervals.icu sync server: polls Intervals.icu in the background and
 * pushes new runs to `sync/server.py`, so every device gets them automatically.
 *
 *   npm run intervals        # development: reads .env, listens on 127.0.0.1:8002
 *   npm run build:intervals  # bundles into intervals/dist/server.mjs (no node_modules)
 *   node intervals/dist/server.mjs
 *
 * Environment:
 *   INTERVALS_KEY            required (alias: INTERVALS_API_KEY)
 *   INTERVALS_ATHLETE_ID     default "0" (athlete tied to the API key)
 *   INTERVALS_SYNC_URL       default http://127.0.0.1:8000 (http://sync:8000 in Docker)
 *   INTERVALS_POLL_MINUTES   default 15 (0 disables background polling)
 *   INTERVALS_LOOKBACK_DAYS  default 30 (0 fetches all history)
 *   INTERVALS_STATE          optional JSON file to remember handled activity IDs
 *   INTERVALS_PORT           default 8002
 *   INTERVALS_HOST           default 127.0.0.1 (0.0.0.0 in Docker)
 */
import { createServer } from 'node:http';
import { createIntervalsHandler } from './app';
import { IntervalsSyncer } from './sync';

function intEnv(name: string, fallback: number, allowZero = false): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) return fallback;
  return allowZero ? (value >= 0 ? value : fallback) : value > 0 ? value : fallback;
}

const apiKey = (process.env.INTERVALS_KEY ?? process.env.INTERVALS_API_KEY ?? '').trim();
const syncUrl = (process.env.INTERVALS_SYNC_URL ?? 'http://127.0.0.1:8000').trim();
const pollMinutes = intEnv('INTERVALS_POLL_MINUTES', 15, true);
const lookbackDays = intEnv('INTERVALS_LOOKBACK_DAYS', 30, true);
const stateFile = process.env.INTERVALS_STATE?.trim() || undefined;
const athleteId = process.env.INTERVALS_ATHLETE_ID?.trim() || '0';

const syncer = new IntervalsSyncer({
  apiKey,
  athleteId,
  syncUrl,
  pollMinutes,
  lookbackDays,
  stateFile,
});

const port = intEnv('INTERVALS_PORT', 8002);
const host = process.env.INTERVALS_HOST?.trim() || '127.0.0.1';
const handle = createIntervalsHandler(syncer);
const server = createServer((req, res) => void handle(req, res));

let pollTimer: ReturnType<typeof setInterval> | undefined;
let bootTimer: ReturnType<typeof setTimeout> | undefined;

async function runPoll(): Promise<void> {
  try {
    const res = await syncer.sync();
    if (res.imported > 0 || res.failed > 0) {
      console.log(
        `intervals: synced (imported=${res.imported}, duplicates=${res.duplicates}, skipped=${res.skipped}, failed=${res.failed})`,
      );
    }
  } catch (err) {
    console.error(`intervals: poll failed: ${err instanceof Error ? err.message : err}`);
  }
}

server.listen(port, host, () => {
  console.log(
    `Lapwing intervals on http://${host}:${port} (sync ${syncUrl}, poll ${pollMinutes}m, lookback ${lookbackDays}d${
      syncer.configured ? '' : ', NO API KEY: set INTERVALS_KEY'
    })`,
  );
  if (syncer.configured && pollMinutes > 0) {
    // Wait briefly on startup so the sync container has time to come up.
    bootTimer = setTimeout(() => void runPoll(), 5_000);
    pollTimer = setInterval(() => void runPoll(), pollMinutes * 60_000);
  }
});

const stop = () => {
  clearTimeout(bootTimer);
  clearInterval(pollTimer);
  server.close(() => process.exit(0));
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
