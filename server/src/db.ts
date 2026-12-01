import { mkdirSync } from 'node:fs';

import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

// One small interface over PostgreSQL (production) and PGlite (development and
// tests), so the same SQL and the same access rules run in both.

export type Row = Record<string, unknown>;

export interface Tx {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Several statements, no parameters (migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db {
  /**
   * Run `fn` in one transaction as the `app_user` role, signed in as `account`
   * (null when signed out). Row-level security applies to everything inside.
   */
  as<T>(account: string | null, fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Run in one transaction as the `auth_user` role: the sign-in functions only (migration 009). */
  auth<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Run as the owner role, for migrations and admin scripts only. */
  owner<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Close the owner connection once migrations are done (the server never needs it again). */
  closeOwner(): Promise<void>;
  /** Subscribe to NOTIFY on `channel`. `onReconnect` runs after a dropped listener reconnects. */
  listen(channel: string, onPayload: (payload: string) => void, onReconnect?: () => void): Promise<() => Promise<void>>;
  close(): Promise<void>;
}

/** How a transaction starts: as app_user signed in as an account, as auth_user, or as the owner. */
type Mode = { role: 'app'; account: string | null } | { role: 'auth' } | { role: 'owner' };

async function enter(tx: Tx, mode: Mode) {
  if (mode.role === 'app') {
    await tx.exec('set local role app_user');
    await tx.query("select set_config('app.account_id', $1, true)", [mode.account ?? '']);
  } else if (mode.role === 'auth') {
    await tx.exec('set local role auth_user');
  }
}

// ---------------------------------------------------------------- PostgreSQL

/**
 * Connection strings. In production each is a different login role (deploy/README.md):
 *   app   — bellspace_app, member of app_user only (everything at runtime);
 *   auth  — bellspace_auth, member of auth_user only (sign-in);
 *   owner — owns the schema (migrations and admin scripts; closed after start-up).
 * In development one string can serve all three.
 */
export type DbUrls = { app: string; auth?: string | null; owner?: string | null };

export function postgresDb(urls: DbUrls | string): Db {
  const { app, auth, owner } = typeof urls === 'string' ? { app: urls, auth: null, owner: null } : urls;
  const appPool = new pg.Pool({ connectionString: app, max: 10 });
  const authPool = auth && auth !== app ? new pg.Pool({ connectionString: auth, max: 3 }) : appPool;
  let ownerPool: pg.Pool | null = null;
  const poolFor = (mode: Mode) => {
    if (mode.role === 'app') return appPool;
    if (mode.role === 'auth') return authPool;
    ownerPool ??= owner && owner !== app ? new pg.Pool({ connectionString: owner, max: 2 }) : appPool;
    return ownerPool;
  };
  const wrap = (client: pg.PoolClient): Tx => ({
    query: async <T>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
    exec: async (sql) => { await client.query(sql); },
  });
  const run = async <T>(fn: (tx: Tx) => Promise<T>, mode: Mode) => {
    const client = await poolFor(mode).connect();
    try {
      await client.query('begin');
      const tx = wrap(client);
      await enter(tx, mode);
      const result = await fn(tx);
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };
  const closeOwner = async () => {
    if (ownerPool && ownerPool !== appPool) await ownerPool.end();
    ownerPool = null;
  };
  return {
    as: (account, fn) => run(fn, { role: 'app', account }),
    auth: (fn) => run(fn, { role: 'auth' }),
    owner: (fn) => run(fn, { role: 'owner' }),
    closeOwner,
    async listen(channel, onPayload, onReconnect) {
      if (!/^[a-z_]+$/.test(channel)) throw new Error('Bad channel name');
      let client: pg.Client | null = null;
      let stopped = false;
      const connect = async (isRetry: boolean) => {
        if (stopped) return;
        const c = new pg.Client({ connectionString: app });
        c.on('notification', (n) => { if (n.channel === channel && n.payload) onPayload(n.payload); });
        c.on('error', () => {
          // Reconnect, then tell the caller that hints may have been missed.
          c.end().catch(() => {});
          if (!stopped) setTimeout(() => { connect(true).catch(() => {}); }, 2000);
        });
        try {
          await c.connect();
          await c.query(`listen ${channel}`);
          client = c;
          if (isRetry) onReconnect?.();
        } catch {
          c.end().catch(() => {});
          if (!stopped) setTimeout(() => { connect(true).catch(() => {}); }, 2000);
        }
      };
      await connect(false);
      return async () => { stopped = true; await client?.end().catch(() => {}); };
    },
    async close() {
      await closeOwner();
      if (authPool !== appPool) await authPool.end();
      await appPool.end();
    },
  };
}

// ---------------------------------------------------------------- PGlite

/** `dataDir` null = in memory (tests). */
export async function pgliteDb(dataDir: string | null): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const db = dataDir ? await PGlite.create(dataDir) : await PGlite.create();
  const run = <T>(fn: (tx: Tx) => Promise<T>, mode: Mode) =>
    db.transaction(async (t) => {
      const tx: Tx = {
        query: async <R>(sql: string, params?: unknown[]) => (await t.query(sql, params)).rows as R[],
        exec: async (sql) => { await t.exec(sql); },
      };
      await enter(tx, mode);
      return fn(tx);
    });
  return {
    as: (account, fn) => run(fn, { role: 'app', account }),
    auth: (fn) => run(fn, { role: 'auth' }),
    owner: (fn) => run(fn, { role: 'owner' }),
    closeOwner: async () => {},
    async listen(channel, onPayload) {
      const stop = await db.listen(channel, onPayload);
      return async () => { await stop(); };
    },
    close: () => db.close(),
  };
}
