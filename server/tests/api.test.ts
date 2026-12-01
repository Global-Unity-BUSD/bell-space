// The HTTP API end to end (Fastify inject, in-memory PGlite): sign-in, the
// website cookie guard, Updates with photos, the support flow and accounts.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { buildApp } from '../src/app.ts';
import { hashPassword } from '../src/auth.ts';
import { loadConfig } from '../src/config.ts';
import { tempDir, testDb, type Who } from './helpers.ts';

const PASSWORD = 'test-password-1';
const EMAIL: Record<Who, string> = {
  sam: 'student1@bellspace.test', riley: 'student2@bellspace.test', gina: 'guide1@bellspace.test',
  omar: 'guide2@bellspace.test', uma: 'staff-updates@bellspace.test', sofia: 'staff-support@bellspace.test',
  max: 'staff-admin@bellspace.test',
};

async function setup() {
  const t = await testDb(await hashPassword(PASSWORD));
  const config = { ...loadConfig({}), dataDir: tempDir(), webDir: join(tmpdir(), 'no-web') };
  const app = await buildApp(t.db, config);
  const tokens = {} as Record<Who, string>;
  const signIn = async (who: Who) => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: EMAIL[who], password: PASSWORD, client: 'app' } });
    assert.equal(res.statusCode, 200, res.body);
    return (tokens[who] = res.json().token as string);
  };
  /** A JSON call as `who` (bearer token), or signed out. */
  const call = async (who: Who | null, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: object) => {
    const headers: Record<string, string> = {};
    if (who) headers.authorization = `Bearer ${tokens[who] ?? await signIn(who)}`;
    const res = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    return { status: res.statusCode, body: res.json() as Record<string, any> };
  };
  return { ...t, app, config, call, signIn };
}

test('sign-in: wrong password, app token, /v1/me, sign-out', async () => {
  const t = await setup();
  const bad = await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: EMAIL.sam, password: 'nope', client: 'app' } });
  assert.equal(bad.statusCode, 401);
  assert.equal((await t.call(null, 'GET', '/v1/me')).status, 401);
  const me = await t.call('gina', 'GET', '/v1/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.me.display_name, 'Gina');
  assert.deepEqual(me.body.me.guide, { topics: ['navigation', 'new_student'], languages: ['en', 'es'], active: true });
  assert.deepEqual((await t.call('max', 'GET', '/v1/me')).body.me.permissions, ['manage_accounts']);
  await t.call('gina', 'POST', '/v1/auth/sign-out');
  assert.equal((await t.call('gina', 'GET', '/v1/me')).status, 401, 'token no longer works');
});

test('sign-in: too many failures are refused for 15 minutes', async () => {
  const t = await setup();
  for (let i = 0; i < 10; i++) {
    await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: EMAIL.riley, password: 'wrong', client: 'app' } });
  }
  const res = await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: EMAIL.riley, password: PASSWORD, client: 'app' } });
  assert.equal(res.statusCode, 429);
});

test('website cookie: httpOnly, and changes need the X-Bell-Client header', async () => {
  const t = await setup();
  const res = await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', payload: { email: EMAIL.uma, password: PASSWORD, client: 'web' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().token, undefined, 'the website never sees the token');
  const set = String(res.headers['set-cookie']);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  const cookie = set.split(';')[0]!;
  assert.equal((await t.app.inject({ method: 'GET', url: '/v1/me', headers: { cookie } })).statusCode, 200);
  const noHeader = await t.app.inject({ method: 'POST', url: '/v1/updates', headers: { cookie }, payload: { title: 'x' } });
  assert.equal(noHeader.statusCode, 403);
  const withHeader = await t.app.inject({ method: 'POST', url: '/v1/updates', headers: { cookie, 'x-bell-client': 'web' }, payload: { title: 'x' } });
  assert.equal(withHeader.statusCode, 200);
});

test('updates: editors write, everyone reads published, photos follow the update', async () => {
  const t = await setup();
  assert.equal((await t.call('sofia', 'POST', '/v1/updates', { title: 'No' })).status, 403);
  assert.equal((await t.call('sam', 'POST', '/v1/updates', { title: 'No' })).status, 403);
  assert.equal((await t.call('uma', 'POST', '/v1/updates', { title: '' })).status, 400);

  // A PNG upload (multipart), checked by its bytes.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  const boundary = 'bellboundary';
  const multipart = (name: string, bytes: Buffer) => Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="${name}"\r\nContent-Type: image/png\r\n\r\n`),
    bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const upload = async (who: Who, bytes: Buffer) => t.app.inject({
    method: 'POST', url: '/v1/updates/photos', payload: multipart('a.png', bytes),
    headers: { authorization: `Bearer ${await t.signIn(who)}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
  });
  assert.equal((await upload('uma', Buffer.from('not an image at all'))).statusCode, 400);
  assert.equal((await upload('sam', png)).statusCode, 403);
  const up = await upload('uma', png);
  assert.equal(up.statusCode, 200, up.body);
  const photo = up.json().photo_path as string;
  assert.match(photo, /\.png$/);

  const created = await t.call('uma', 'POST', '/v1/updates',
    { title: 'Football game', starts_at: '2026-11-06T20:15:00.000Z', location: 'Stadium', body: 'Go Bulldogs', photo_path: photo });
  assert.equal(created.status, 200);
  const id = created.body.update.id as string;
  assert.equal(created.body.update.status, 'draft');
  assert.equal(created.body.update.photo_url, `/v1/updates/photos/${photo}`);

  // Drafts and their photos are hidden from everyone but editors.
  assert.equal((await t.call(null, 'GET', '/v1/updates')).body.updates.length, 0);
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/updates/photos/${photo}` })).statusCode, 404);
  assert.equal((await t.call('uma', 'PATCH', `/v1/updates/${id}`, { status: 'published' })).status, 200);
  const feed = await t.call(null, 'GET', '/v1/updates');
  assert.deepEqual(feed.body.updates.map((u: { title: string }) => u.title), ['Football game']);
  const img = await t.app.inject({ method: 'GET', url: `/v1/updates/photos/${photo}` });
  assert.equal(img.statusCode, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.equal(img.rawPayload.length, png.length);

  assert.equal((await t.call('uma', 'DELETE', `/v1/updates/${id}`)).status, 200);
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/updates/photos/${photo}`,
    headers: { authorization: `Bearer ${await t.signIn('uma')}` } })).statusCode, 404, 'the unused photo file is removed');
  assert.equal((await t.call('uma', 'PATCH', `/v1/updates/${id}`, { title: 'gone' })).status, 404);
});

test('announcement details: dates, kind, audience, photos, PDFs and links, checked by the server and the database', async () => {
  const t = await setup();
  const boundary = 'bellboundary';
  const upload = async (url: string, field: string, name: string, type: string, bytes: Buffer, who: Who = 'uma') => t.app.inject({
    method: 'POST', url, headers: { authorization: `Bearer ${await t.signIn(who)}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
      bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  });
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
  // PDFs: checked by their bytes, editors only, the original name kept (cleaned).
  assert.equal((await upload('/v1/updates/files', 'file', 'x.pdf', 'application/pdf', png)).statusCode, 400, 'not a PDF');
  assert.equal((await upload('/v1/updates/files', 'file', 'x.pdf', 'application/pdf', pdf, 'sam')).statusCode, 403);
  const up = await upload('/v1/updates/files', 'file', 'C:\\fake\\Club <Fair> Flyer.pdf', 'application/pdf', pdf);
  assert.equal(up.statusCode, 200, up.body);
  const file = up.json().file;
  assert.equal(file.name, 'Club Fair Flyer.pdf');
  assert.equal(file.size, pdf.length);
  const photo1 = (await upload('/v1/updates/photos', 'photo', 'a.png', 'image/png', png)).json().photo_path as string;
  const photo2 = (await upload('/v1/updates/photos', 'photo', 'b.png', 'image/png', png)).json().photo_path as string;

  const fields = {
    title: 'Club fair', status: 'published', starts_at: '2026-12-03T20:00:00.000Z', ends_at: '2026-12-03T23:00:00.000Z',
    deadline_at: '2026-12-01T07:59:00.000Z', kind: 'event', grades: [11, 12], audience_note: '  Age 16+  ',
    photos: [photo1, photo2], files: [{ path: file.path, name: file.name, size: file.size }],
    links: [{ label: ' Sign-up form ', url: ' https://forms.gle/abc123?x=1#y ' }, { label: '', url: 'https://bhs.org' }],
  };
  const made = await t.call('uma', 'POST', '/v1/updates', fields);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const u = made.body.update;
  assert.equal(u.photo_path, photo1, 'the first photo is the card picture (older apps)');
  assert.deepEqual(u.photo_urls, [`/v1/updates/photos/${photo1}`, `/v1/updates/photos/${photo2}`]);
  assert.deepEqual(u.links, [{ label: 'Sign-up form', url: 'https://forms.gle/abc123?x=1#y' }, { label: '', url: 'https://bhs.org' }]);
  assert.equal(u.audience_note, 'Age 16+');
  assert.deepEqual(u.grades, [11, 12]);
  assert.equal(u.files[0].url, `/v1/updates/files/${file.path}`);
  // Everyone can open a published announcement's PDF.
  const got = await t.app.inject({ method: 'GET', url: u.files[0].url });
  assert.equal(got.statusCode, 200);
  assert.equal(got.headers['content-type'], 'application/pdf');
  assert.equal(got.rawPayload.toString('latin1', 0, 5), '%PDF-');

  for (const bad of [
    { links: [{ label: 'x', url: 'http://forms.gle/a' }] }, { links: [{ url: 'javascript:alert(1)' }] }, { links: [{ url: 'https://evil.com@good.com' }] },
    { links: Array.from({ length: 5 }, (_, i) => ({ url: `https://a${i}.org` })) }, { grades: [8] }, { grades: [9, 9] }, { kind: 'party' },
    { audience_note: 'x'.repeat(81) }, { photos: ['../../etc/passwd'] }, { files: [{ path: 'x.exe', name: 'x', size: 1 }] },
    { starts_at: '2026-12-03T20:00:00.000Z', ends_at: '2026-12-02T20:00:00.000Z' },
  ]) {
    const res = await t.call('uma', 'POST', '/v1/updates', { title: 'Bad', ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  // Removing a photo and the PDF deletes the files nobody uses any more.
  const edited = await t.call('uma', 'PATCH', `/v1/updates/${u.id}`, { photos: [photo2], files: [] });
  assert.equal(edited.body.update.photo_path, photo2);
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/updates/files/${file.path}`,
    headers: { authorization: `Bearer ${await t.signIn('uma')}` } })).statusCode, 404, 'the unused PDF is removed');
  // An older client sending only photo_path keeps photos in step.
  assert.deepEqual((await t.call('uma', 'PATCH', `/v1/updates/${u.id}`, { photo_path: null })).body.update.photos, []);
  // The database refuses bad details even if the server's checks were skipped.
  await assert.rejects(t.db.owner((tx) => tx.query(`update updates set links = '[{"url":"javascript:alert(1)"}]' where id = $1`, [u.id])),
    /valid_update_links|check constraint/);
  await assert.rejects(t.db.owner((tx) => tx.query(`update updates set ends_at = starts_at - interval '1 day' where id = $1`, [u.id])),
    /updates_ends_after_start/);
});

test('updates in other languages: staff-written, cleaned, checked, and hidden with their draft', async () => {
  const t = await setup();
  const created = await t.call('uma', 'POST', '/v1/updates', {
    title: 'Club fair', location: 'Quad', body: 'Meet every club at lunch.',
    translations: { es: { title: ' Feria de clubes ', body: 'Conoce todos los clubes en el almuerzo.', location: '' }, hy: { title: '' } },
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  // Blank parts and empty languages are dropped; the rest is trimmed.
  assert.deepEqual(created.body.update.translations, { es: { title: 'Feria de clubes', body: 'Conoce todos los clubes en el almuerzo.' } });
  const id = created.body.update.id as string;
  // A draft's translations are as private as the draft.
  assert.equal((await t.call('sam', 'GET', '/v1/updates')).body.updates.length, 0);

  assert.equal((await t.call('uma', 'PATCH', `/v1/updates/${id}`, {
    status: 'published', translations: { es: { title: 'Feria de clubes' }, ru: { title: 'Ярмарка клубов', location: 'Quad' } },
  })).status, 200);
  const [shown] = (await t.call('sam', 'GET', '/v1/updates')).body.updates;
  assert.deepEqual(shown.translations, { es: { title: 'Feria de clubes' }, ru: { title: 'Ярмарка клубов', location: 'Quad' } });

  // Only the app's languages and the three parts, within the English limits.
  for (const translations of [{ fr: { title: 'Salon' } }, { es: { title: 'x', photo: 'y' } }, { es: { title: 'x'.repeat(121) } }, { es: 'x' }]) {
    assert.equal((await t.call('uma', 'PATCH', `/v1/updates/${id}`, { translations })).status, 400, JSON.stringify(translations));
  }
  // The database refuses the same even without the API's checks.
  await assert.rejects(t.db.owner((tx) => tx.query(`update updates set translations = '{"fr": {"title": "Salon"}}' where id = $1`, [id])),
    /check constraint/);
  assert.equal((await t.call('sofia', 'PATCH', `/v1/updates/${id}`, { translations: {} })).status, 403);
  // Clearing them leaves the English only.
  assert.deepEqual((await t.call('uma', 'PATCH', `/v1/updates/${id}`, { translations: {} })).body.update.translations, {});
});

test('unread over HTTP: the staff list says what is new, opening a request clears it', async () => {
  const t = await setup();
  const asked = await t.call('sam', 'POST', '/v1/support/requests', { topic: 'navigation', question: 'Where is 1155?' });
  const id = asked.body.request.id as string;
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/support')).body.unread, [id]);
  assert.equal((await t.call('sofia', 'GET', `/v1/support/requests/${id}`)).status, 200);
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/support')).body.unread, []);
  // Students never get an unread list.
  assert.equal((await t.call('sam', 'GET', '/v1/support')).body.unread, undefined);
});

test('ending, reporting and pins over HTTP', async () => {
  const t = await setup();
  const asked = await t.call('sam', 'POST', '/v1/support/requests', { topic: 'navigation', question: 'Where is 1155?' });
  const id = asked.body.request.id as string;
  await t.call('sofia', 'POST', `/v1/support/requests/${id}/assign`, { guide_id: t.ids.gina });
  const ended = await t.call('gina', 'POST', `/v1/support/requests/${id}/end`, { reason: 'Answered' });
  assert.equal(ended.status, 200);
  assert.equal(ended.body.request.status, 'follow_up');
  const late = await t.call('gina', 'POST', `/v1/support/requests/${id}/messages`, { body: 'one more' });
  assert.equal(late.status, 409);
  assert.match(late.body.error, /conversation has ended/);
  assert.equal((await t.call('sam', 'GET', `/v1/support/requests/${id}`)).body.my_report_open, false);
  assert.equal((await t.call('sam', 'POST', `/v1/support/requests/${id}/report`, { reason: 'Not answered' })).status, 200);
  assert.equal((await t.call('sam', 'GET', `/v1/support/requests/${id}`)).body.my_report_open, true);
  const pinned = await t.call('sam', 'POST', `/v1/support/requests/${id}/pin`, { pinned: true });
  assert.deepEqual(pinned.body.pinned, [id]);
  assert.deepEqual((await t.call('sam', 'GET', '/v1/support')).body.pinned, [id]);
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/support')).body.pinned, [], 'pins are per person');
  assert.equal((await t.call('riley', 'POST', `/v1/support/requests/${id}/pin`, { pinned: true })).status, 403);
  assert.equal((await t.call('sam', 'POST', `/v1/support/requests/${id}/pin`, { on: true })).status, 400, 'checked body');
  assert.deepEqual((await t.call('sam', 'POST', `/v1/support/requests/${id}/pin`, { pinned: false })).body.pinned, []);
});

test('delete over HTTP: account managers delete test requests; the detail says whether you may', async () => {
  const t = await setup();
  await t.db.owner((tx) => tx.query(`update accounts set test_account = true where email = 'student2@bellspace.test'`));
  const id = (await t.call('riley', 'POST', '/v1/support/requests', { topic: 'other', question: 'Test' })).body.request.id as string;
  assert.equal((await t.call('sofia', 'GET', `/v1/support/requests/${id}`)).body.can_delete, false);
  assert.equal((await t.call('sofia', 'DELETE', `/v1/support/requests/${id}`)).status, 403);
  assert.equal((await t.call('max', 'DELETE', `/v1/support/requests/${id}`)).status, 200);
  assert.equal((await t.call('sofia', 'GET', `/v1/support/requests/${id}`)).status, 404);
  const sam = (await t.call('sam', 'POST', '/v1/support/requests', { topic: 'other', question: 'Real' })).body.request.id as string;
  const refused = await t.call('max', 'DELETE', `/v1/support/requests/${sam}`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /test accounts/);
});

test('sections over HTTP: managers assign sections, staff see theirs, forward moves a request; old "clubs" still accepted', async () => {
  const t = await setup();
  assert.equal((await t.call('max', 'PATCH', `/v1/admin/accounts/${t.ids.sofia}`, { sections: ['sports'] })).status, 200);
  assert.equal((await t.call('max', 'PATCH', `/v1/admin/accounts/${t.ids.sofia}`, { sections: ['library'] })).status, 400);
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/me')).body.me.sections, ['sports']);
  assert.equal((await t.call('sam', 'GET', '/v1/me')).body.me.sections, undefined);
  const accounts = (await t.call('max', 'GET', '/v1/admin/accounts')).body.accounts as { id: string; sections: string[] }[];
  assert.deepEqual(accounts.find((a) => a.id === t.ids.sofia)!.sections, ['sports']);

  const old = await t.call('riley', 'POST', '/v1/support/requests', { topic: 'clubs', question: 'Robotics?' });
  assert.equal(old.body.request.topic, 'clubs_events');
  const id = (await t.call('sam', 'POST', '/v1/support/requests', { topic: 'navigation', question: 'Tryouts?' })).body.request.id as string;
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/support')).body.requests, []);
  // Sofia (Sports) cannot touch a general request; Uma would, but here we give it to Sports via a general staff member.
  assert.equal((await t.call('sofia', 'POST', `/v1/support/requests/${id}/forward`, { topic: 'other' })).status, 403);
  await t.db.owner((tx) => tx.query(`insert into staff_permissions (account_id, permission) values ($1, 'support')`, [t.ids.uma]));
  assert.equal((await t.call('uma', 'POST', `/v1/support/requests/${id}/forward`, { topic: 'sports' })).body.request.topic, 'sports');
  assert.deepEqual((await t.call('sofia', 'GET', '/v1/support')).body.requests.map((r: { id: string }) => r.id), [id]);
  assert.equal((await t.call('uma', 'POST', `/v1/support/requests/${id}/forward`, { topic: 'nowhere' })).status, 400);
});

test('section updates over HTTP: section staff post and edit only their own section', async () => {
  const t = await setup();
  assert.equal((await t.call('sofia', 'POST', '/v1/updates', { title: 'Nope' })).status, 403, 'no section yet: no Updates access');
  await t.call('max', 'PATCH', `/v1/admin/accounts/${t.ids.sofia}`, { sections: ['sports'] });
  const mine = await t.call('sofia', 'POST', '/v1/updates', { title: 'Tryouts', section: 'sports', status: 'published' });
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.update.section, 'sports');
  assert.equal((await t.call('sofia', 'POST', '/v1/updates', { title: 'Everyone', section: null })).status, 403);
  assert.equal((await t.call('sofia', 'POST', '/v1/updates', { title: 'Clubs', section: 'clubs_events' })).status, 403);
  const other = (await t.call('uma', 'POST', '/v1/updates', { title: 'Club fair', section: 'clubs_events', status: 'published' })).body.update.id as string;
  const edit = await t.call('sofia', 'PATCH', `/v1/updates/${other}`, { title: 'Mine now' });
  assert.equal(edit.status, 403);
  assert.match(edit.body.error, /your own section/);
  assert.equal((await t.call('sofia', 'DELETE', `/v1/updates/${other}`)).status, 403);
  assert.equal((await t.call('sofia', 'PATCH', `/v1/updates/${mine.body.update.id}`, { title: 'Tryouts moved' })).status, 200);
  const feed = (await t.call(null, 'GET', '/v1/updates')).body.updates as { title: string; section: string | null }[];
  assert.deepEqual(feed.map((u) => [u.title, u.section]).sort(), [['Club fair', 'clubs_events'], ['Tryouts moved', 'sports']]);
});

test('rate limits: flooding the limiter never resets a count; time windows; sign-in spraying; messages', async () => {
  const { RateLimiter } = await import('../src/limits.ts');
  const l = new RateLimiter(3, 1000, 10);
  for (let i = 0; i < 3; i++) assert.equal(l.take('victim', 0), true);
  assert.equal(l.take('victim', 10), false, 'over the limit');
  for (let i = 0; i < 100; i++) l.take(`junk-${i}`, 20);
  assert.equal(l.over('victim', 40), true, 'flooding with new keys does not evict a blocked key');
  assert.equal(l.take('victim', 2000), true, 'the window passes');

  const t = await setup();
  // One email from many addresses (password spraying): blocked once the email limit (30/hour) is reached.
  for (let i = 0; i < 30; i++) {
    await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', remoteAddress: `198.51.100.${i}`,
      payload: { email: EMAIL.omar, password: 'wrong', client: 'app' } });
  }
  const sprayed = await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in', remoteAddress: '198.51.100.200',
    payload: { email: EMAIL.omar, password: PASSWORD, client: 'app' } });
  assert.equal(sprayed.statusCode, 429);

  // Messages: 30 a minute per account.
  const id = (await t.call('sam', 'POST', '/v1/support/requests', { topic: 'navigation', question: 'Where?' })).body.request.id as string;
  await t.call('sofia', 'POST', `/v1/support/requests/${id}/assign`, { guide_id: t.ids.gina });
  let last = 0;
  for (let i = 0; i < 31; i++) last = (await t.call('sam', 'POST', `/v1/support/requests/${id}/messages`, { body: `m${i}` })).status;
  assert.equal(last, 429);
  assert.equal((await t.call('gina', 'POST', `/v1/support/requests/${id}/messages`, { body: 'hi' })).status, 200, 'per account');

  // Reports: a second open report on the same conversation is refused.
  assert.equal((await t.call('gina', 'POST', `/v1/support/requests/${id}/report`, { reason: 'Spam' })).status, 200);
  const again = await t.call('gina', 'POST', `/v1/support/requests/${id}/report`, { reason: 'Spam again' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already reported/);
});

test('trusted proxy: the client address comes from the nearest proxy, never from a spoofed header', async () => {
  const { parseTrustProxy } = await import('../src/config.ts');
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy('true'), 1);
  assert.equal(parseTrustProxy('2'), 2);
  assert.equal(parseTrustProxy('10.0.0.5, 10.0.0.6'), '10.0.0.5, 10.0.0.6');
  assert.throws(() => parseTrustProxy('everyone'));
  const ipFor = async (trust: string | undefined) => {
    const t = await testDb();
    const app = await buildApp(t.db, { ...loadConfig({ TRUST_PROXY: trust }), dataDir: tempDir(), webDir: join(tmpdir(), 'no-web') });
    app.get('/v1/test-ip', async (req) => ({ ip: req.ip }));
    // The client wrote 6.6.6.6 itself; the proxy (127.0.0.1) appended the real address 203.0.113.9.
    const res = await app.inject({ method: 'GET', url: '/v1/test-ip', remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } });
    return res.json().ip as string;
  };
  assert.equal(await ipFor('true'), '203.0.113.9', 'one proxy: the address it saw');
  assert.equal(await ipFor(undefined), '127.0.0.1', 'no proxy trusted: the socket address');
});

test('support flow over HTTP: submit → assign → chat → decline → reassign → done → follow-up → resolve', async () => {
  const t = await setup();
  const asked = await t.call('sam', 'POST', '/v1/support/requests', { topic: 'navigation', question: 'Where is the library?' });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  const id = asked.body.request.id as string;

  const queue = await t.call('sofia', 'GET', '/v1/support');
  assert.equal(queue.body.requests.length, 1);
  assert.deepEqual(queue.body.guides.map((g: { display_name: string }) => g.display_name), ['Gina', 'Omar']);
  assert.equal((await t.call('gina', 'GET', '/v1/support')).body.requests.length, 0);
  assert.equal((await t.call('gina', 'GET', '/v1/support')).body.guides, undefined, 'guide list is staff-only');

  const early = await t.call('sam', 'POST', `/v1/support/requests/${id}/messages`, { body: 'hello?' });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /only while the request is open/);

  const gina = queue.body.guides[0].id as string;
  const omar = queue.body.guides[1].id as string;
  assert.equal((await t.call('gina', 'POST', `/v1/support/requests/${id}/assign`, { guide_id: gina })).status, 403);
  assert.equal((await t.call('sofia', 'POST', `/v1/support/requests/${id}/assign`, { guide_id: gina })).body.request.status, 'with_guide');
  await t.call('gina', 'POST', `/v1/support/requests/${id}/messages`, { body: 'Hi Sam!' });
  assert.equal((await t.call('riley', 'GET', `/v1/support/requests/${id}`)).status, 404);

  const declined = await t.call('gina', 'POST', `/v1/support/requests/${id}/decline`, { reason: 'Busy with class' });
  assert.equal(declined.body.request.status, 'submitted');
  await t.call('sofia', 'POST', `/v1/support/requests/${id}/assign`, { guide_id: omar });
  const m1 = await t.call('omar', 'POST', `/v1/support/requests/${id}/messages`, { body: 'The library is next to the Career Center.' });
  assert.equal(m1.body.message.sender_role, 'guide');
  assert.equal((await t.call('omar', 'POST', `/v1/support/requests/${id}/done`, { note: 'Answered' })).body.request.status, 'follow_up');
  await t.call('sofia', 'POST', `/v1/support/requests/${id}/messages`, { body: 'Sam, did you find it?' });

  // The student sees the whole thread, and only new messages with ?after=.
  const thread = await t.call('sam', 'GET', `/v1/support/requests/${id}`);
  assert.deepEqual(thread.body.messages.map((m: { sender_role: string; sender_name: string }) => `${m.sender_role}:${m.sender_name}`),
    ['guide:Gina', 'guide:Omar', 'staff:Sofia (Support)']);
  assert.equal(thread.body.events, undefined, 'history is staff-only');
  const lastId = thread.body.messages.at(-1).id as number;
  assert.equal(typeof lastId, 'number');
  assert.equal((await t.call('sam', 'GET', `/v1/support/requests/${id}?after=${lastId}`)).body.messages.length, 0);

  assert.equal((await t.call('sofia', 'POST', `/v1/support/requests/${id}/resolve`, { note: 'Found it' })).body.request.status, 'resolved');
  const staffView = await t.call('sofia', 'GET', `/v1/support/requests/${id}`);
  assert.deepEqual(staffView.body.events.map((e: { kind: string }) => e.kind),
    ['submitted', 'assigned', 'declined', 'assigned', 'guide_done', 'resolved']);
});

test('support: reports, sensitive requests and the supervision setting', async () => {
  const t = await setup();
  const s = await t.call('sam', 'POST', '/v1/support/requests', { topic: 'other', question: 'I need to talk to someone' });
  const id = s.body.request.id as string;
  assert.equal((await t.call('sofia', 'POST', `/v1/support/requests/${id}/keep`, {})).body.request.status, 'with_staff');
  assert.equal((await t.call('sofia', 'POST', `/v1/support/requests/${id}/messages`, { body: 'I am here.' })).status, 200);

  const r = await t.call('riley', 'POST', '/v1/support/requests', { topic: 'other', question: 'Robotics club?' });
  const rid = r.body.request.id as string;
  const guides = (await t.call('sofia', 'GET', '/v1/support')).body.guides;
  await t.call('sofia', 'POST', `/v1/support/requests/${rid}/assign`, { guide_id: guides[1].id });
  await t.call('omar', 'POST', `/v1/support/requests/${rid}/messages`, { body: 'Room 2101 on Thursdays' });

  assert.equal((await t.call('sofia', 'PUT', '/v1/admin/settings/supervision', { mode: 'reported_only' })).status, 403);
  assert.equal((await t.call('max', 'PUT', '/v1/admin/settings/supervision', { mode: 'reported_only' })).status, 200);
  const hidden = await t.call('sofia', 'GET', `/v1/support/requests/${rid}`);
  assert.equal(hidden.body.thread_hidden, true);
  assert.equal(hidden.body.messages.length, 0);
  assert.equal((await t.call('sam', 'GET', '/v1/support')).body.supervision_mode, 'reported_only');

  assert.equal((await t.call('riley', 'POST', `/v1/support/requests/${rid}/report`, { reason: 'Felt uncomfortable' })).status, 200);
  const shown = await t.call('sofia', 'GET', `/v1/support/requests/${rid}`);
  assert.equal(shown.body.thread_hidden, false);
  assert.equal(shown.body.messages.length, 1);
  assert.equal(shown.body.reports.length, 1);
  const reportId = shown.body.reports[0].id as string;
  assert.equal((await t.call('omar', 'POST', `/v1/support/reports/${reportId}/resolve`)).status, 403);
  assert.equal((await t.call('sofia', 'POST', `/v1/support/reports/${reportId}/resolve`)).status, 200);
  assert.ok((await t.call('sofia', 'GET', '/v1/support')).body.reports[0].resolved_at);
});

test('accounts: managers create, change roles, reset passwords and disable', async () => {
  const t = await setup();
  const payload = { email: 'Teacher@BellSpace.test', display_name: 'Ms. Test', kind: 'staff', password: 'long-enough-pw', permissions: ['support'] };
  assert.equal((await t.call('sofia', 'POST', '/v1/admin/accounts', payload)).status, 403);
  assert.equal((await t.call('max', 'POST', '/v1/admin/accounts', { ...payload, password: 'short' })).status, 400);
  const made = await t.call('max', 'POST', '/v1/admin/accounts', payload);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await t.call('max', 'POST', '/v1/admin/accounts', payload)).status, 409, 'email already used');

  const signIn = await t.app.inject({ method: 'POST', url: '/v1/auth/sign-in',
    payload: { email: 'teacher@bellspace.test', password: 'long-enough-pw', client: 'app' } });
  assert.equal(signIn.statusCode, 200);
  assert.deepEqual(signIn.json().me.permissions, ['support']);

  const list = await t.call('max', 'GET', '/v1/admin/accounts');
  const riley = list.body.accounts.find((a: { email: string }) => a.email === EMAIL.riley);
  assert.equal(riley.guide, null);
  assert.equal((await t.call('max', 'PATCH', `/v1/admin/accounts/${riley.id}`,
    { guide: { topics: ['clubs_events'], languages: ['en'], active: true } })).status, 200);
  assert.equal((await t.call('riley', 'GET', '/v1/me')).body.me.guide.topics[0], 'clubs_events');
  assert.equal((await t.call('max', 'PATCH', `/v1/admin/accounts/${riley.id}`, { disabled: true })).status, 200);
  assert.equal((await t.call('riley', 'GET', '/v1/me')).status, 401, 'disabled account is signed out');

  const audit = await t.call('max', 'GET', '/v1/admin/audit');
  assert.deepEqual(audit.body.audit.map((a: { action: string }) => a.action).slice(0, 2), ['disable_account', 'set_guide_profile']);
});

test('CORS: only listed origins, bearer tokens only (never credentials)', async () => {
  const t = await testDb();
  const config = { ...loadConfig({ CORS_ORIGINS: 'http://localhost:8081' }), dataDir: tempDir(), webDir: join(tmpdir(), 'no-web') };
  const app = await buildApp(t.db, config);
  const pre = await app.inject({ method: 'OPTIONS', url: '/v1/support', headers: { origin: 'http://localhost:8081', 'access-control-request-method': 'GET' } });
  assert.equal(pre.statusCode, 204);
  assert.equal(pre.headers['access-control-allow-origin'], 'http://localhost:8081');
  assert.equal(pre.headers['access-control-allow-credentials'], undefined);
  const other = await app.inject({ method: 'GET', url: '/v1/updates', headers: { origin: 'https://evil.example' } });
  assert.equal(other.headers['access-control-allow-origin'], undefined);
});

test('website files: a rebuild is served without a restart; a missing file is a 404, not the page', async () => {
  const t = await testDb();
  const webDir = tempDir('bell-web-');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  writeFileSync(join(webDir, 'index.html'), '<!doctype html><div id="root"></div>');
  const app = await buildApp(t.db, { ...loadConfig({}), dataDir: tempDir(), webDir });
  // Built after the server started, with a new hashed name.
  mkdirSync(join(webDir, 'assets'));
  writeFileSync(join(webDir, 'assets', 'index-new.js'), 'console.log(1)');
  const js = await app.inject({ method: 'GET', url: '/assets/index-new.js' });
  assert.equal(js.statusCode, 200);
  assert.match(String(js.headers['content-type']), /javascript/);
  const missing = await app.inject({ method: 'GET', url: '/assets/index-old.js' });
  assert.equal(missing.statusCode, 404);
  const page = await app.inject({ method: 'GET', url: '/accounts' });
  assert.equal(page.statusCode, 200);
  assert.match(String(page.headers['content-type']), /html/);
});
