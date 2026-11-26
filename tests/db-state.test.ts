import { describe, expect, it, vi } from 'vitest';

// A fake indexedDB that lets the test drive each open request by hand.
interface FakeRequest {
  result?: unknown;
  onblocked?: () => void;
  onsuccess?: () => void;
  onerror?: () => void;
  onupgradeneeded?: (e: { oldVersion: number }) => void;
}
const requests: FakeRequest[] = [];
vi.stubGlobal('indexedDB', {
  open: () => {
    const req: FakeRequest = {};
    requests.push(req);
    return req;
  },
  databases: async () => [],
  deleteDatabase: () => ({}),
});

const db = await import('../src/data/db');

const fakeDb = () => ({
  close: vi.fn(),
  onversionchange: null as null | (() => void),
  transaction: () => {
    throw new Error('not needed here');
  },
});

describe('database connection state', () => {
  it('reports a blocked upgrade, then gives way to a newer version and reopens', async () => {
    const states: string[] = [];
    db.onDbState((s) => states.push(s));

    const first = db.getAll('goals').catch(() => {});
    expect(requests).toHaveLength(1);
    // Another tab still has the old version open.
    requests[0].onblocked!();
    expect(states).toEqual(['blocked']);

    const conn = fakeDb();
    requests[0].result = conn;
    requests[0].onsuccess!();
    await first;
    expect(states).toEqual(['blocked', 'ready']);

    // A newer version opened elsewhere: close, so it can upgrade, and say so.
    conn.onversionchange!();
    expect(conn.close).toHaveBeenCalled();
    expect(states).toEqual(['blocked', 'ready', 'replaced']);

    // The next access opens a new connection instead of using the closed one.
    void db.getAll('goals').catch(() => {});
    expect(requests).toHaveLength(2);
  });
});
