import { HttpError } from './errors.ts';

// Rate limits (security audit S1.4-5). In memory: Bell Space runs as one server.
// Each key keeps the times of its recent hits; a key is "over" when more than `max`
// hits fall inside `windowMs`. The map keeps at most `maxKeys` keys and evicts the
// least recently used one, so flooding it with new keys never resets everyone's count.

export class RateLimiter {
  private hits = new Map<string, number[]>();
  readonly max: number;
  readonly windowMs: number;
  private readonly maxKeys: number;
  constructor(max: number, windowMs: number, maxKeys = 50_000) {
    this.max = max;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private recent(key: string, now: number) {
    const list = this.hits.get(key);
    if (!list) return [];
    const fresh = list.filter((t) => now - t < this.windowMs);
    // Re-insert to mark it recently used.
    this.hits.delete(key);
    if (fresh.length) this.hits.set(key, fresh);
    return fresh;
  }

  /** Over the limit already (does not count a hit). */
  over(key: string, now = Date.now()) {
    return this.recent(key, now).length >= this.max;
  }

  /** Count one hit. */
  hit(key: string, now = Date.now()) {
    const list = this.recent(key, now);
    list.push(now);
    this.hits.set(key, list.length > this.max * 2 ? list.slice(-this.max * 2) : list);
    if (this.hits.size > this.maxKeys) this.evict(now);
  }

  /**
   * Make room: drop the least recently used key that is not blocked, so flooding the map
   * with new keys cannot wipe out a blocked key's count. Only if every key looked at is
   * blocked (an attack from very many addresses) does the oldest go, to keep memory bounded.
   */
  private evict(now: number) {
    let looked = 0;
    for (const [k, list] of this.hits) {
      if (list.filter((t) => now - t < this.windowMs).length < this.max) { this.hits.delete(k); return; }
      if (++looked >= 1000) break;
    }
    this.hits.delete(this.hits.keys().next().value as string);
  }

  /** Count a hit and say whether it was allowed. */
  take(key: string, now = Date.now()) {
    if (this.over(key, now)) return false;
    this.hit(key, now);
    return true;
  }

  clear(key: string) {
    this.hits.delete(key);
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const TOO_OFTEN = 'You are doing that too often. Wait a little, then try again.';

/** One set per server (buildApp), so each server, and each test, starts with clean counts. */
export function createLimits() {
  const actions = {
    message: new RateLimiter(30, MINUTE),
    request: new RateLimiter(5, HOUR),
    report: new RateLimiter(5, 24 * HOUR),
    upload: new RateLimiter(20, HOUR),
    pin: new RateLimiter(60, MINUTE),
  };
  return {
    /** Failed sign-ins: per address and email, per email from anywhere, and per address. */
    signIn: {
      ipEmail: new RateLimiter(10, 15 * MINUTE),
      email: new RateLimiter(30, HOUR),
      ip: new RateLimiter(100, 15 * MINUTE),
    },
    /** Throw 429 when this account has done `action` too often. */
    action(action: keyof typeof actions, account: string) {
      if (!actions[action].take(account)) throw new HttpError(429, TOO_OFTEN);
    },
  };
}
export type Limits = ReturnType<typeof createLimits>;
