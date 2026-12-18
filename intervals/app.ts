/**
 * HTTP handler of the Intervals.icu sync server (see intervals/server.ts).
 *
 *   GET  /healthz               -> ok
 *   GET  /api/intervals/status  -> IntervalsStatus JSON
 *   POST /api/intervals/sync    {days?} -> IntervalsStatus & { result }
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { IntervalsError, IntervalsSyncer } from './sync';

export const PREFIX = '/api/intervals';
export const APP = 'lapwing-intervals';
const MAX_BODY = 4096;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

async function readOptionalJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_BODY) throw new HttpError(413, 'too_large', 'Request body is too large.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'too_large', 'Request body is too large.');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new HttpError(400, 'bad_request', 'Body must be a JSON object.');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'bad_request', 'Body is not valid JSON.');
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function createIntervalsHandler(syncer: IntervalsSyncer) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];
    try {
      if (req.method === 'GET' && path === '/healthz') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok\n');
      } else if (req.method === 'GET' && path === `${PREFIX}/status`) {
        sendJson(res, 200, syncer.status());
      } else if (path === `${PREFIX}/sync`) {
        if (req.method !== 'POST') throw new HttpError(405, 'method', 'Use POST.');
        if (!syncer.configured) {
          throw new HttpError(503, 'not_configured', 'Intervals.icu API key is not configured (INTERVALS_KEY).');
        }
        const body = await readOptionalJson(req);
        let days: number | undefined;
        if (body.days !== undefined) {
          if (typeof body.days !== 'number' || !Number.isInteger(body.days) || body.days < 0 || body.days > 10_000) {
            throw new HttpError(400, 'bad_request', 'days must be an integer between 0 and 10000.');
          }
          days = body.days;
        }
        const result = await syncer.sync({ days, force: true });
        sendJson(res, 200, { ...syncer.status(), result });
      } else {
        throw new HttpError(404, 'not_found', 'Not found.');
      }
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { code: err.code, message: err.message });
      } else if (err instanceof IntervalsError) {
        const status = err.code === 'auth' ? 502 : err.code === 'rate_limit' ? 429 : 502;
        sendJson(res, status, { code: err.code, message: err.message });
      } else {
        console.error('intervals: unexpected error', err);
        sendJson(res, 500, { code: 'internal', message: 'Internal error.' });
      }
    }
  };
}
