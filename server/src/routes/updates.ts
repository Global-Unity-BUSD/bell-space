import { createReadStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import type { FastifyInstance } from 'fastify';

import {
  cleanTranslations, GRADES, linkProblem, SECTION_TOPICS, UPDATE_KINDS, UPDATE_LIMITS, type Me, type Update, type UpdateFile,
  type UpdateTranslations,
} from '../../../shared/api.ts';
import { need } from '../auth.ts';
import type { Config } from '../config.ts';
import type { Db, Tx } from '../db.ts';
import { HttpError } from '../errors.ts';
import type { Limits } from '../limits.ts';

// Match the checks on updates.photo_path / photos / files in the migrations.
const PHOTO_NAME = /^[a-z0-9-]{8,80}\.(jpg|png|webp|heic)$/;
const FILE_NAME = /^[a-z0-9-]{8,80}\.pdf$/;
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf' };
// Photos and PDFs: up to 10 MB each.
export const MAX_PHOTO_BYTES = UPDATE_LIMITS.fileBytes;

/** The image type from the file's first bytes (not from what the browser claims). */
function sniffImage(b: Buffer): keyof typeof MIME | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1)$/.test(b.toString('latin1', 8, 12))) return 'heic';
  return null;
}

const FIELDS = ['title', 'starts_at', 'location', 'body', 'photo_path', 'status', 'translations', 'section',
  'ends_at', 'deadline_at', 'kind', 'grades', 'audience_note', 'photos', 'files', 'links'] as const;
const JSON_FIELDS = new Set(['translations', 'files', 'links']);

/**
 * Staff who may post updates: the Updates permission (every update), or a chat
 * section (that section's updates only; the database checks which, migration 008).
 */
function needEditor(req: Parameters<typeof need>[0]): Me {
  const me = need(req);
  if (!me.permissions.includes('updates') && !me.sections?.length) throw new HttpError(403, 'Your account does not have access to this.');
  return me;
}
// The same limits as the English parts (and the check in migration 003).
const PART_LIMIT = { title: 120, location: 120, body: 600 } as const;
const LANG_CODES = new Set(['es', 'hy', 'ru']);

/** Checked here, not in the schema: the schema would silently drop an unknown language instead of refusing it. */
function checkTranslations(t: unknown) {
  const bad = (why: string) => { throw new HttpError(400, `Translations: ${why}`); };
  if (!t || typeof t !== 'object' || Array.isArray(t)) bad('expected an object by language.');
  for (const [lang, version] of Object.entries(t as Record<string, unknown>)) {
    if (!LANG_CODES.has(lang)) bad(`unknown language "${lang}".`);
    if (!version || typeof version !== 'object' || Array.isArray(version)) bad(`"${lang}" must be an object.`);
    for (const [part, text] of Object.entries(version as Record<string, unknown>)) {
      if (!(part in PART_LIMIT)) bad(`unknown part "${part}".`);
      if (typeof text !== 'string') bad(`"${lang}.${part}" must be text.`);
      if ((text as string).trim().length > PART_LIMIT[part as keyof typeof PART_LIMIT]) bad(`"${lang}.${part}" is too long.`);
    }
  }
}
const updateBody = {
  type: 'object', additionalProperties: false,
  properties: {
    title: { type: 'string', maxLength: 120 },
    starts_at: { type: ['string', 'null'], format: 'date-time' },
    location: { type: ['string', 'null'], maxLength: 120 },
    body: { type: 'string', maxLength: 600 },
    photo_path: { type: ['string', 'null'], pattern: PHOTO_NAME.source },
    status: { enum: ['draft', 'published'] },
    translations: { type: 'object' },
    // A chat section, or null for school-wide (staff with the Updates permission only).
    section: { enum: [...SECTION_TOPICS, null] },
    // Details (migration 012); links are checked in values() and by the database.
    ends_at: { type: ['string', 'null'], format: 'date-time' },
    deadline_at: { type: ['string', 'null'], format: 'date-time' },
    kind: { enum: [...UPDATE_KINDS.map((k) => k.id), null] },
    grades: { type: 'array', uniqueItems: true, maxItems: GRADES.length, items: { enum: [...GRADES] } },
    audience_note: { type: ['string', 'null'], maxLength: UPDATE_LIMITS.audienceNote },
    photos: { type: 'array', uniqueItems: true, maxItems: UPDATE_LIMITS.photos, items: { type: 'string', pattern: PHOTO_NAME.source } },
    files: {
      type: 'array', maxItems: UPDATE_LIMITS.files,
      items: {
        type: 'object', additionalProperties: false, required: ['path', 'name', 'size'],
        properties: {
          path: { type: 'string', pattern: FILE_NAME.source },
          name: { type: 'string', minLength: 1, maxLength: UPDATE_LIMITS.fileName },
          size: { type: 'integer', minimum: 0, maximum: UPDATE_LIMITS.fileBytes },
        },
      },
    },
    links: {
      type: 'array', maxItems: UPDATE_LIMITS.links,
      items: {
        type: 'object', additionalProperties: false, required: ['url'],
        properties: { label: { type: 'string', maxLength: UPDATE_LIMITS.linkLabel }, url: { type: 'string', maxLength: 520 } },
      },
    },
  },
};

/**
 * Clean the details in place: trimmed links (each checked), a blank audience note as null,
 * and photo_path and photos kept in step (newer clients send photos; older ones photo_path).
 */
function cleanDetails(body: Record<string, unknown>) {
  if (Array.isArray(body.links)) {
    body.links = (body.links as { label?: string; url: string }[]).map((l) => {
      const url = l.url.trim();
      const problem = linkProblem(url);
      if (problem) throw new HttpError(400, `${problem} (${url || 'empty link'})`);
      return { label: (l.label ?? '').trim(), url };
    });
  }
  if (typeof body.audience_note === 'string') body.audience_note = body.audience_note.trim() || null;
  if (Array.isArray(body.files)) {
    body.files = (body.files as UpdateFile[]).map((f) => ({ path: f.path, name: f.name.trim().slice(0, UPDATE_LIMITS.fileName) || 'File.pdf', size: f.size }));
  }
  if (Array.isArray(body.photos)) body.photo_path = (body.photos as string[])[0] ?? null;
  else if ('photo_path' in body) body.photos = body.photo_path ? [body.photo_path] : [];
  if (typeof body.ends_at === 'string' && typeof body.starts_at === 'string' && body.ends_at < body.starts_at) {
    throw new HttpError(400, 'The end must be after the start.');
  }
}

/** Column values for an insert or update: translations are cleaned; JSON columns are sent as JSON. */
const values = (keys: readonly (typeof FIELDS)[number][], body: Record<string, unknown>) => {
  if ('translations' in body) checkTranslations(body.translations);
  return keys.map((k) => (k === 'translations' ? JSON.stringify(cleanTranslations(body[k] as UpdateTranslations))
    : JSON_FIELDS.has(k) ? JSON.stringify(body[k]) : body[k]));
};
const placeholder = (k: string, n: number) => (JSON_FIELDS.has(k) ? `$${n}::jsonb` : `$${n}`);
/** The fields present in a request body, after cleaning (which may add photo_path or photos). */
const fieldsOf = (body: Record<string, unknown>) => { cleanDetails(body); return FIELDS.filter((k) => k in body); };

const withUrl = (u: Omit<Update, 'photo_url'>): Update => ({
  ...u,
  photo_url: u.photo_path ? `/v1/updates/photos/${u.photo_path}` : null,
  photo_urls: (u.photos ?? []).map((p) => `/v1/updates/photos/${p}`),
  files: (u.files ?? []).map((f) => ({ ...f, url: `/v1/updates/files/${f.path}` })),
});
/** Every photo and file name an update uses. */
const namesOf = (u: { photo_path?: string | null; photos?: string[]; files?: UpdateFile[] } | undefined) =>
  u ? [...new Set([...(u.photo_path ? [u.photo_path] : []), ...(u.photos ?? []), ...(u.files ?? []).map((f) => f.path)])] : [];
const COLUMNS = `id, title, starts_at, location, body, photo_path, sample, status, published_at, updated_at, translations, section,
  ends_at, deadline_at, kind, grades, audience_note, photos, files, links`;

export function registerUpdates(app: FastifyInstance, db: Db, config: Config, limits: Limits) {
  const photoDir = join(config.dataDir, 'photos');

  /** Delete photo and PDF files no update uses any more. */
  const dropUnused = async (tx: Tx, names: string[]) => {
    for (const name of names) {
      const [{ used } = { used: true }] = await tx.query<{ used: boolean }>(
        `select exists (select 1 from updates where photo_path = $1 or $1 = any (photos)
           or files @> jsonb_build_array(jsonb_build_object('path', $1::text))) as used`, [name]);
      if (!used) await unlink(join(photoDir, name)).catch(() => {});
    }
  };

  // Published updates for everyone; editors also get drafts.
  app.get('/v1/updates', async (req) => {
    const list = await db.as(req.me?.id ?? null, (tx) => tx.query<Omit<Update, 'photo_url'>>(
      `select ${COLUMNS}
       from updates order by status = 'published', published_at desc nulls first, updated_at desc limit 100`));
    return { updates: list.map(withUrl) };
  });

  app.post('/v1/updates', { schema: { body: { ...updateBody, required: ['title'] } } }, async (req) => {
    const me = needEditor(req);
    const body = req.body as Record<string, unknown>;
    const keys = fieldsOf(body);
    const row = await db.as(me.id, async (tx) => (await tx.query<Omit<Update, 'photo_url'>>(
      `insert into updates (${keys.join(', ')}) values (${keys.map((k, i) => placeholder(k, i + 1)).join(', ')}) returning ${COLUMNS}`,
      values(keys, body)))[0]!);
    return { update: withUrl(row) };
  });

  app.patch('/v1/updates/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, body: updateBody },
  }, async (req) => {
    const me = needEditor(req);
    const { id } = req.params as { id: string };
    const body = req.body as Record<string, unknown>;
    const keys = fieldsOf(body);
    if (!keys.length) throw new HttpError(400, 'Nothing to change.');
    const row = await db.as(me.id, async (tx) => {
      const [old] = await tx.query<Omit<Update, 'photo_url'>>(`select ${COLUMNS} from updates where id = $1`, [id]);
      if (!old) throw new HttpError(404, 'That update does not exist.');
      const [next] = await tx.query<Omit<Update, 'photo_url'>>(
        `update updates set ${keys.map((k, i) => `${k} = ${placeholder(k, i + 2)}`).join(', ')} where id = $1 returning ${COLUMNS}`,
        [id, ...values(keys, body)]);
      // Visible but not editable (another section's published update), or moved into a section that isn't yours.
      if (!next) throw new HttpError(403, 'You can only edit updates for your own section.');
      const kept = new Set(namesOf(next));
      await dropUnused(tx, namesOf(old).filter((n) => !kept.has(n)));
      return next;
    });
    return { update: withUrl(row) };
  });

  app.delete('/v1/updates/:id', {
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } },
  }, async (req) => {
    const me = needEditor(req);
    const { id } = req.params as { id: string };
    await db.as(me.id, async (tx) => {
      const [gone] = await tx.query<Omit<Update, 'photo_url'>>(`delete from updates where id = $1 returning ${COLUMNS}`, [id]);
      if (!gone) {
        const [visible] = await tx.query('select 1 from updates where id = $1', [id]);
        throw visible ? new HttpError(403, 'You can only delete updates for your own section.') : new HttpError(404, 'That update does not exist.');
      }
      await dropUnused(tx, namesOf(gone));
    });
    return { ok: true };
  });

  // Upload a photo for an update (multipart field "photo"). Returns its name for photo_path.
  app.post('/v1/updates/photos', async (req) => {
    limits.action('upload', needEditor(req).id);
    const file = await req.file({ limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
    if (!file) throw new HttpError(400, 'Choose a photo first.');
    const bytes = await file.toBuffer();
    const ext = sniffImage(bytes);
    if (!ext) throw new HttpError(400, 'Use a JPEG, PNG, WebP or HEIC photo.');
    const name = `${randomUUID()}.${ext}`;
    await mkdir(photoDir, { recursive: true });
    await writeFile(join(photoDir, name), bytes, { flag: 'wx' });
    return { photo_path: name, photo_url: `/v1/updates/photos/${name}` };
  });

  // Upload a PDF for an update (multipart field "file"). Returns what goes into `files`.
  app.post('/v1/updates/files', async (req) => {
    limits.action('upload', needEditor(req).id);
    const file = await req.file({ limits: { fileSize: UPDATE_LIMITS.fileBytes, files: 1 } });
    if (!file) throw new HttpError(400, 'Choose a PDF first.');
    const bytes = await file.toBuffer();
    if (file.file.truncated) throw new HttpError(400, 'That file is larger than 10 MB.');
    // Checked from the file's first bytes, not from what the browser claims.
    if (bytes.toString('latin1', 0, 5) !== '%PDF-') throw new HttpError(400, 'Use a PDF file.');
    const path = `${randomUUID()}.pdf`;
    await mkdir(photoDir, { recursive: true });
    await writeFile(join(photoDir, path), bytes, { flag: 'wx' });
    // The original name is shown to students; only its last part, without odd characters.
    const name = (file.filename.split(/[\\/]/).pop() ?? '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, UPDATE_LIMITS.fileName) || 'File.pdf';
    return { file: { path, name, size: bytes.length, url: `/v1/updates/files/${path}` } };
  });

  // A photo or PDF is visible when a visible update uses it (drafts: editors only), or to editors.
  const serve = (pattern: RegExp, prefix: string) => app.get(`/v1/updates/${prefix}/:name`, async (req, reply) => {
    const { name } = req.params as { name: string };
    if (!pattern.test(name)) throw new HttpError(404, 'Not found.');
    const uses = `(photo_path = $1 or $1 = any (photos) or files @> jsonb_build_array(jsonb_build_object('path', $1::text)))`;
    const [{ ok, published } = { ok: false, published: false }] = await db.as(req.me?.id ?? null, (tx) =>
      tx.query<{ ok: boolean; published: boolean }>(
        `select exists (select 1 from updates where ${uses}) or can_post_updates() as ok,
                exists (select 1 from updates where ${uses} and status = 'published') as published`, [name]));
    if (!ok) throw new HttpError(404, 'Not found.');
    const path = join(photoDir, name);
    const info = await stat(path).catch(() => null);
    if (!info) throw new HttpError(404, 'Not found.');
    reply.header('content-type', MIME[name.split('.').pop()!]!);
    reply.header('content-length', info.size);
    reply.header('cache-control', published ? 'public, max-age=3600' : 'private, no-store');
    // PDFs open in the phone's or browser's viewer (the type is checked at upload; nosniff is set for every reply).
    if (prefix === 'files') reply.header('content-disposition', 'inline');
    return reply.send(createReadStream(path));
  });
  serve(PHOTO_NAME, 'photos');
  serve(FILE_NAME, 'files');
}
