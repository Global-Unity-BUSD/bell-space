// Types and rules shared by the Bell Space server, staff website and app.
// Plain TypeScript with no imports, so every package can use it by relative path.
// The server's /v1/ API returns these shapes; fields are only ever added.

export type AccountKind = 'student' | 'staff';
export type StaffPermission = 'updates' | 'support' | 'manage_accounts';
/** What a request is about. The first four are sections: only staff assigned to that section see them (server/migrations/007_sections.sql). */
export type Topic = 'academics' | 'college_career' | 'sports' | 'clubs_events' | 'navigation' | 'new_student' | 'other';
export type RequestStatus = 'submitted' | 'with_guide' | 'follow_up' | 'with_staff' | 'resolved';
export type SupervisionMode = 'all_requests' | 'reported_only';

export type GuideProfile = { topics: Topic[]; languages: string[]; active: boolean };

export type Me = {
  id: string;
  email: string;
  display_name: string;
  kind: AccountKind;
  permissions: StaffPermission[];
  guide: GuideProfile | null;
  /** Staff: the sections they handle; none = the general topics. */
  sections?: Topic[];
};

export type SupportRequest = {
  id: string;
  student_id: string;
  student_name: string;
  topic: Topic;
  language: string | null;
  question: string;
  status: RequestStatus;
  guide_id: string | null;
  guide_name: string | null;
  assigned_at: string | null;
  staff_id: string | null;
  staff_name: string | null;
  sensitive: boolean;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
};

export type RequestMessage = {
  id: number;
  request_id: string;
  sender_id: string;
  sender_role: 'student' | 'guide' | 'staff';
  sender_name: string;
  body: string;
  created_at: string;
};

export type RequestEvent = {
  id: number;
  kind: string;
  actor_name: string | null;
  detail: string | null;
  created_at: string;
};

export type Report = {
  id: string;
  request_id: string;
  reporter_name: string;
  reason: string;
  created_at: string;
  resolved_at: string | null;
};

export type Guide = { id: string; display_name: string; topics: Topic[]; languages: string[]; open_requests: number };

export type Update = {
  id: string;
  title: string;
  starts_at: string | null;
  location: string | null;
  body: string;
  photo_path: string | null;
  /** Relative to the server, e.g. /v1/updates/photos/<file>. */
  photo_url: string | null;
  sample: boolean;
  status: 'draft' | 'published';
  published_at: string | null;
  updated_at: string;
  /** Versions staff wrote in other languages; any missing part shows the English. */
  translations: UpdateTranslations;
  /** The chat section it comes from (its staff edit it), or null for school-wide. */
  section?: Topic | null;
  // Details (migration 012). Optional: older servers send none.
  /** When a multi-day event or a period (for example a volunteer window) ends. */
  ends_at?: string | null;
  /** Sign up or apply by. */
  deadline_at?: string | null;
  /** What kind of announcement it is (UPDATE_KINDS), or null. */
  kind?: UpdateKind | null;
  /** Grades it is for (9-12); empty means everyone. */
  grades?: number[];
  /** A short note on who it is for, for example "Age 16+" or "Dual enrollment students". */
  audience_note?: string | null;
  /** Photos in order; the first is the card picture (also photo_path, for older apps). */
  photos?: string[];
  /** URLs of the photos, relative to the server. */
  photo_urls?: string[];
  /** PDF files (flyers, instructions). */
  files?: UpdateFile[];
  /** Labeled https links (for example "Sign-up form"). */
  links?: UpdateLink[];
};
export type UpdateFile = { path: string; name: string; size: number; url?: string };
export type UpdateLink = { label: string; url: string };

/** Kinds of announcement (from what the College and Career Center posts), in the order staff pick them. */
export type UpdateKind = 'event' | 'college_visit' | 'volunteer' | 'program' | 'scholarship' | 'job' | 'dual_enrollment' | 'reminder';
export const UPDATE_KINDS: { id: UpdateKind; label: string }[] = [
  { id: 'event', label: 'Event' },
  { id: 'college_visit', label: 'College visit' },
  { id: 'volunteer', label: 'Volunteer / service hours' },
  { id: 'program', label: 'Program or internship' },
  { id: 'scholarship', label: 'Scholarship / financial aid' },
  { id: 'job', label: 'Job / work permit' },
  { id: 'dual_enrollment', label: 'Dual enrollment' },
  { id: 'reminder', label: 'Deadline / reminder' },
];
export const GRADES = [9, 10, 11, 12] as const;
/** Limits on an announcement's details (the server and the database check them too). */
export const UPDATE_LIMITS = { photos: 4, files: 4, links: 4, linkLabel: 60, audienceNote: 80, fileName: 100, fileBytes: 10 * 1024 * 1024 };
/** "Grades 11-12", "Grades 9, 11", "Grade 12": a short label for a list of grades. */
export function gradesLabel(grades: readonly number[] | undefined, word: (plural: boolean) => string = (plural) => (plural ? 'Grades' : 'Grade')) {
  const g = [...new Set(grades ?? [])].sort((a, b) => a - b);
  if (!g.length || g.length === GRADES.length) return null;
  const consecutive = g.every((n, i) => i === 0 || n === g[i - 1]! + 1);
  const list = g.length >= 2 && consecutive ? `${g[0]}-${g.at(-1)}` : g.join(', ');
  return `${word(g.length > 1)} ${list}`;
}

/** Languages staff can write an update in, besides English (the app's languages). */
export type UpdateLang = 'es' | 'hy' | 'ru';
export const UPDATE_LANGUAGES: { id: UpdateLang; name: string; english: string }[] = [
  { id: 'es', name: 'Español', english: 'Spanish' },
  { id: 'hy', name: 'Հայերեն', english: 'Armenian' },
  { id: 'ru', name: 'Русский', english: 'Russian' },
];
export type UpdateText = { title?: string; location?: string; body?: string };
export type UpdateTranslations = Partial<Record<UpdateLang, UpdateText>>;

/** Keep only filled-in parts, trimmed; drop languages with nothing written. */
export function cleanTranslations(t: UpdateTranslations | null | undefined): UpdateTranslations {
  const out: UpdateTranslations = {};
  for (const { id } of UPDATE_LANGUAGES) {
    const v = t?.[id];
    if (!v) continue;
    const kept: UpdateText = {};
    for (const part of ['title', 'location', 'body'] as const) {
      const text = v[part]?.trim();
      if (text) kept[part] = text;
    }
    if (Object.keys(kept).length) out[id] = kept;
  }
  return out;
}

/** An update's title, location and text in `lang`, each part falling back to the English. */
export function updateIn(u: Pick<Update, 'title' | 'location' | 'body' | 'translations'>, lang: string) {
  const t = (u.translations as Record<string, UpdateText | undefined> | undefined)?.[lang] ?? {};
  return {
    title: t.title || u.title,
    location: t.location || u.location,
    body: t.body || u.body,
    translated: Boolean(t.title || t.location || t.body),
  };
}

export type AccountRow = {
  id: string;
  email: string;
  display_name: string;
  kind: AccountKind;
  disabled: boolean;
  test_account: boolean;
  created_at: string;
  permissions: StaffPermission[];
  guide: GuideProfile | null;
  sections: Topic[];
};

export type AuditEntry = { id: number; actor_name: string | null; action: string; target_name: string | null; detail: Record<string, unknown>; created_at: string };

/** Hints sent over /v1/live. Clients fetch the content through the API. */
export type LiveHint =
  | { t: 'ready'; signed_in: boolean }
  | { t: 'updates' }
  | { t: 'request'; id: string }
  | { t: 'message'; request: string; id: number }
  | { t: 'resync' };

// ---------------------------------------------------------------- labels and limits

export const TOPICS: { id: Topic; label: string }[] = [
  { id: 'academics', label: 'Classes & Academic Planning' },
  { id: 'college_career', label: 'College & Career' },
  { id: 'sports', label: 'Sports' },
  { id: 'navigation', label: 'Navigation' },
  { id: 'new_student', label: 'New student help' },
  { id: 'clubs_events', label: 'Clubs & School Events' },
  { id: 'other', label: 'Other' },
];
export const LANGUAGES: { id: string; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Spanish' },
  { id: 'hy', label: 'Armenian' },
];
export const STATUS_LABEL: Record<RequestStatus, string> = {
  submitted: 'Waiting for staff review',
  with_guide: 'With a student guide',
  follow_up: 'Staff follow-up',
  with_staff: 'With staff',
  resolved: 'Resolved',
};
export const PERMISSION_LABEL: Record<StaffPermission, string> = {
  updates: 'Announcements',
  support: 'Chats',
  manage_accounts: 'Accounts',
};
/**
 * The two kinds of website staff. The server keeps three permissions; the
 * website offers only these combinations. "Chats + Announcements" also manages
 * accounts and the supervision setting.
 */
export const STAFF_TYPES: { id: 'chats' | 'chats_updates'; label: string; permissions: StaffPermission[]; description: string }[] = [
  { id: 'chats', label: 'Chats', permissions: ['support'],
    description: 'Reviews student requests, assigns guides, follows up and handles reports.' },
  { id: 'chats_updates', label: 'Chats + Announcements', permissions: ['support', 'updates', 'manage_accounts'],
    description: 'Everything in Chats, plus posting Announcements, staff accounts and the supervision setting.' },
];

/** "Chats", "Chats + Announcements", or the raw list for any other combination. */
export function staffTypeLabel(permissions: StaffPermission[]) {
  const set = [...permissions].sort().join(',');
  const match = STAFF_TYPES.find((t) => [...t.permissions].sort().join(',') === set);
  if (match) return match.label;
  return permissions.length ? permissions.map((p) => PERMISSION_LABEL[p]).join(', ') : 'No access';
}

export const LIMITS = { message: 1000, question: 1000, reason: 500, note: 1000, title: 120, location: 120, body: 600, name: 60, link: 500 };

// An announcement link: https only, with a real host name (the same rule as the database,
// migration 012). Regular expressions rather than URL(): React Native's URL has no hostname.
const LINK = /^https:\/\/([A-Za-z0-9.-]+\.[A-Za-z]{2,})(:[0-9]+)?([/?#]\S*)?$/;
/** Why a link cannot be used, or null when it is fine. */
export function linkProblem(url: string): string | null {
  if (url.length > LIMITS.link) return 'The link is too long.';
  if (!url.startsWith('https://')) return 'Links must start with https://';
  return LINK.test(url) ? null : 'That link is not a web address.';
}
/** "forms.gle" for https://www.forms.gle/abc: shown before a link is opened. */
export function linkDomain(url: string) {
  return LINK.exec(url)?.[1]!.toLowerCase().replace(/^www\./, '') ?? '';
}
/**
 * Text split into plain parts and web links (http or https), so links typed in an
 * announcement can be tapped. Punctuation right after a link is not part of it.
 */
export function splitLinks(text: string): { text: string; url?: string }[] {
  const parts: { text: string; url?: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]'"]+$/, '');
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ text: url, url });
    last = m.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export const topicLabel = (t: Topic) => TOPICS.find((x) => x.id === t)?.label ?? 'Other';
export const TOPIC_IDS = TOPICS.map((t) => t.id);
/** Sections: requests only that section's staff see. Staff with no section get the other topics. */
export const SECTION_TOPICS: Topic[] = ['academics', 'college_career', 'sports', 'clubs_events'];
export const isSection = (t: Topic) => SECTION_TOPICS.includes(t);
export const languageLabel = (l: string | null) => (l ? LANGUAGES.find((x) => x.id === l)?.label ?? l : 'Any language');

/** null when fine, otherwise a short message for the person typing. */
export function checkText(text: string, max: number, what = 'a message'): string | null {
  const t = text.trim();
  if (!t) return `Write ${what} first.`;
  if (t.length > max) return `Keep it under ${max} characters.`;
  return null;
}
