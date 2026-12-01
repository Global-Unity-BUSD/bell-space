// Announcement ("update" in the code and API) rules that don't need the network.
import type { Topic, UpdateFile, UpdateKind, UpdateLink } from '../../../shared/api';

export type UpdateStatus = 'draft' | 'published';
export type Update = {
  id: string;
  title: string;
  starts_at: string | null;
  location: string | null;
  body: string;
  photo_path: string | null;
  sample: boolean;
  status: UpdateStatus;
  published_at: string | null;
  updated_at: string;
  /** The chat section it comes from, or null for school-wide (server only). */
  section?: Topic | null;
  // Details (server only, migration 012).
  ends_at?: string | null;
  deadline_at?: string | null;
  kind?: UpdateKind | null;
  grades?: number[];
  audience_note?: string | null;
  photo_urls?: string[];
  files?: UpdateFile[];
  links?: UpdateLink[];
};
export type UpdateDraft = { title: string; date: string; time: string; location: string; body: string };

export const LIMITS = { title: 120, location: 120, body: 600 };

// The sample football update, matching the row the migration inserts. Shown
// only when no backend is connected, so the feed is never blank; it is
// labelled as a sample and has no date, opponent or real announcement.
export const SAMPLE_UPDATE: Update = {
  id: 'sample-football', title: 'Sample event: Home football game', starts_at: null, location: null,
  body: 'This is a sample update for the Bell Space pilot. The school will post real game details, including the date and opponent.',
  photo_path: null, sample: true, status: 'published', published_at: null, updated_at: '2026-10-25T00:00:00Z',
};

/** Month and day for a card's date badge, in the phone's local time. */
export function dateBadge(iso: string | null, locale = 'en-US'): { month: string; day: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  return { month: d.toLocaleDateString(locale, { month: 'short' }).replace('.', '').toUpperCase(), day: String(d.getDate()) };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2026-11-06" + "19:30" (phone's local time) → ISO, or null when both are empty. */
export function parseWhen(date: string, time: string): { iso: string | null } | { error: string } {
  const d = date.trim(); const t = time.trim();
  if (!d && !t) return { iso: null };
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!dm) return { error: 'Date must look like 2026-11-06.' };
  const tm = t ? /^(\d{1,2}):(\d{2})$/.exec(t) : ['', '0', '00'];
  if (!tm) return { error: 'Time must look like 19:30 (24-hour).' };
  const [y, mo, da] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
  const [h, mi] = [Number(tm[1]), Number(tm[2])];
  const when = new Date(y, mo - 1, da, h, mi);
  if (when.getFullYear() !== y || when.getMonth() !== mo - 1 || when.getDate() !== da || h > 23 || mi > 59) {
    return { error: 'That date or time does not exist.' };
  }
  return { iso: when.toISOString() };
}

/** ISO → the form's date and time fields, in the phone's local time. */
export function splitWhen(iso: string | null): { date: string; time: string } {
  if (!iso) return { date: '', time: '' };
  const d = new Date(iso);
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function formatWhen(iso: string | null, locale = 'en-US') {
  if (!iso) return null;
  const d = new Date(iso);
  const day = d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return `${day} · ${time}`;
}

export function validateUpdate(draft: UpdateDraft): { error: string } | { starts_at: string | null } {
  if (!draft.title.trim()) return { error: 'Add a title.' };
  if (draft.title.trim().length > LIMITS.title) return { error: `Keep the title under ${LIMITS.title} characters.` };
  if (draft.location.trim().length > LIMITS.location) return { error: `Keep the location under ${LIMITS.location} characters.` };
  if (draft.body.trim().length > LIMITS.body) return { error: `Keep the text under ${LIMITS.body} characters.` };
  const when = parseWhen(draft.date, draft.time);
  if ('error' in when) return when;
  return { starts_at: when.iso };
}

/** Feed order: published newest first; an editor's drafts on top. */
export function feedOrder(list: Update[]) {
  const key = (u: Update) => u.published_at ?? u.updated_at;
  return [...list].sort((a, b) => (a.status === b.status ? key(b).localeCompare(key(a)) : a.status === 'draft' ? -1 : 1));
}

// ---------------------------------------------------------------- the students' feed

export type FeedSort = 'newest' | 'upcoming';
/** 'all', 'school' (school-wide), or one section. */
export type FeedFilter = 'all' | 'school' | Topic;

/** Start of the phone's current day: Upcoming keeps today's events until the day ends. */
const startOfDay = (now: number) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** The next date that matters from `today` on: the deadline, the start or the end; null when all have passed. */
export function nextDate(u: Update, today: number) {
  const dates = [u.deadline_at, u.starts_at, u.ends_at].filter((d): d is string => Boolean(d))
    .map((d) => Date.parse(d)).filter((t) => t >= today);
  return dates.length ? Math.min(...dates) : null;
}

/**
 * The feed students see. Newest: as feedOrder. Upcoming: announcements with a deadline,
 * start or end from today on, the soonest of those first (a sign-up stays listed until its
 * deadline, a period until it ends). Then only the chosen section (or school-wide), type
 * and grade (announcements for every grade always match a grade).
 */
export function studentFeed(list: Update[], sort: FeedSort, filter: FeedFilter, now = Date.now(),
  { kind = 'all', grade = 0 }: { kind?: UpdateKind | 'all'; grade?: number } = {}) {
  const shown = list.filter((u) => (filter === 'all' || (filter === 'school' ? !u.section : u.section === filter))
    && (kind === 'all' || u.kind === kind)
    && (!grade || !u.grades?.length || u.grades.includes(grade)));
  if (sort === 'newest') return feedOrder(shown);
  const today = startOfDay(now);
  return shown.map((u) => ({ u, next: nextDate(u, today) })).filter((x) => x.next !== null)
    .sort((a, b) => a.next! - b.next!).map((x) => x.u);
}

/** The types worth offering as filters: those used, in the staff's order, when more than one is used. */
export function feedKinds(list: Update[], order: readonly UpdateKind[]): UpdateKind[] {
  const used = new Set(list.map((u) => u.kind).filter(Boolean));
  return used.size > 1 ? order.filter((k) => used.has(k)) : [];
}

/** "Thu, Dec 3 · 12:00 – 3:00 PM" (one day) or "Nov 27 – Dec 19" (several days). */
export function formatRange(start: string | null, end: string | null | undefined, locale = 'en-US') {
  if (!start) return null;
  if (!end) return formatWhen(start, locale);
  const a = new Date(start); const b = new Date(end);
  const time = (d: Date) => d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (a.toDateString() === b.toDateString()) {
    return `${a.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })} · ${time(a)} – ${time(b)}`;
  }
  const day = (d: Date) => d.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...(a.getFullYear() !== b.getFullYear() ? { year: 'numeric' } : {}) });
  return `${day(a)} – ${day(b)}`;
}

/** "Dec 19" (or "Dec 19, 3:00 PM" when a time other than the end of the day was set). */
export function formatDeadline(iso: string, locale = 'en-US') {
  const d = new Date(iso);
  const day = d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
  return d.getHours() === 23 && d.getMinutes() === 59 ? day : `${day}, ${d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}`;
}

/** The filters worth offering: All, then each source that has at least one announcement. */
export function feedFilters(list: Update[]): FeedFilter[] {
  const sources = new Set<FeedFilter>(list.map((u) => u.section ?? 'school'));
  const order: FeedFilter[] = ['school', 'academics', 'college_career', 'sports', 'clubs_events'];
  const present = order.filter((f) => sources.has(f));
  return present.length > 1 ? ['all', ...present] : [];
}

/**
 * The start of a long text for a feed card: whole words only, about `max` characters,
 * with "…" when there is more (the full announcement opens on tap).
 */
export function preview(text: string, max = 160): { text: string; more: boolean } {
  const t = text.trim();
  if (t.length <= max) return { text: t, more: false };
  const cut = t.slice(0, max + 1);
  const space = cut.search(/\s\S*$/);
  return { text: `${(space > max / 2 ? cut.slice(0, space) : t.slice(0, max)).replace(/[\s.,;:!?-]+$/, '')}…`, more: true };
}

// Links that usually need a sign-in (Google Forms, Docs, Sheets, Drive, Classroom;
// Microsoft Forms and OneDrive) open in the phone's browser, where the student is
// already signed in; the app's own browser sheet does not share that sign-in on
// iPhone. Short links (tinyurl, bit.ly, ...) may lead anywhere, so they go there too.
// Every other link opens in a browser sheet over the app.
const SIGN_IN_HOSTS = [
  'google.com', 'forms.gle', 'goo.gl', 'microsoft.com', 'office.com', 'live.com', 'sharepoint.com', 'onedrive.com',
  'tinyurl.com', 'bit.ly', 't.co', 'ow.ly', 'rebrand.ly', 'shorturl.at', 'cutt.ly',
];
/** Whether a link should open in the phone's browser instead of inside the app. */
export function opensInBrowser(url: string) {
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase();
  if (!host) return true;
  return SIGN_IN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
