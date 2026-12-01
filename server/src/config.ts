import { join } from 'node:path';

import { pgliteDb, postgresDb, type Db } from './db.ts';

export type Config = {
  production: boolean;
  host: string;
  port: number;
  /** PostgreSQL connection string for everyday work (app_user); unset in development = embedded PGlite. */
  databaseUrl: string | null;
  /** Sign-in connection (auth_user, migration 009). Defaults to databaseUrl. */
  authDatabaseUrl: string | null;
  /** Owner connection for migrations and admin scripts. Defaults to databaseUrl. */
  ownerDatabaseUrl: string | null;
  /** Create or update the app and auth login roles at start-up (src/dbRoles.ts). */
  setupDbRoles: boolean;
  /** Photos, and the development database. */
  dataDir: string;
  /** Built staff website (web/dist), served at `/` when present. */
  webDir: string;
  /**
   * Which X-Forwarded-For hops to believe (security audit S1.3): false, a number of
   * proxies, or the proxies' addresses. Never "every hop", or clients could fake their IP.
   */
  trustProxy: false | number | string;
  cookieSecure: boolean;
  sessionDays: { app: number; web: number };
  /**
   * Other origins allowed to call the API with a bearer token (e.g. the app's
   * web build, http://localhost:8081). Cookies are never allowed cross-origin.
   */
  corsOrigins: string[];
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.BELL_ENV === 'production';
  const databaseUrl = env.DATABASE_URL?.trim() || null;
  if (production && !databaseUrl) throw new Error('DATABASE_URL is required when BELL_ENV=production.');
  const root = join(import.meta.dirname, '..');
  return {
    production,
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    port: Number(env.PORT ?? 8787),
    databaseUrl,
    authDatabaseUrl: env.AUTH_DATABASE_URL?.trim() || null,
    ownerDatabaseUrl: env.MIGRATE_DATABASE_URL?.trim() || null,
    setupDbRoles: env.DB_SETUP_ROLES === 'true',
    dataDir: env.DATA_DIR ?? join(root, 'data'),
    webDir: env.WEB_DIR ?? join(root, '..', 'web', 'dist'),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : production,
    sessionDays: { app: Number(env.APP_SESSION_DAYS ?? 60), web: Number(env.WEB_SESSION_DAYS ?? 1) },
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean),
  };
}

/** "true" = one proxy; "2" = two; "10.0.0.5,10.0.0.6" = those addresses; anything else = none. */
export function parseTrustProxy(value: string | undefined): false | number | string {
  const v = value?.trim() ?? '';
  if (!v || v === 'false') return false;
  if (v === 'true') return 1;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^[\d.:a-fA-F/, ]+$/.test(v)) return v;
  throw new Error(`TRUST_PROXY must be true, false, a number of proxies, or proxy addresses (got "${v}").`);
}

export function openDb(config: Config): Promise<Db> {
  return config.databaseUrl
    ? Promise.resolve(postgresDb({ app: config.databaseUrl, auth: config.authDatabaseUrl, owner: config.ownerDatabaseUrl }))
    : pgliteDb(join(config.dataDir, 'dev-db'));
}
