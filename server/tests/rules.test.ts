// Access rules, enforced by the migration itself (row-level security and
// checked functions), run against real Postgres (PGlite).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { testDb, type Who } from './helpers.ts';

type Req = { id: string; status: string; guide_id: string | null; staff_id: string | null; sensitive: boolean; topic: string };

async function setup() {
  const t = await testDb();
  const fails = (who: Who | null, sql: string, params: unknown[], pattern: RegExp) =>
    assert.rejects(t.rows(who, sql, params), pattern, `${who ?? 'signed out'}: ${sql}`);
  const ask = (who: Who, question = 'Where is room 1155?', topic = 'navigation') =>
    t.one<Req>(who, 'select * from submit_request($1, null, $2)', [topic, question]);
  const visible = async (who: Who | null, id: string) =>
    (await t.rows(who, 'select id from support_requests where id = $1', [id])).length === 1;
  // Every check reads the thread both ways: the row rule and thread_messages() must agree.
  const messages = async (who: Who, id: string) => {
    const direct = await t.rows<{ body: string; sender_role: string }>(who, 'select body, sender_role from request_messages where request_id = $1 order by id', [id]);
    const viaFunction = await t.rows<{ body: string; sender_role: string }>(who, 'select body, sender_role from thread_messages($1)', [id]);
    assert.deepEqual(viaFunction, direct, `${who}: thread_messages() and the row rule disagree`);
    return direct;
  };
  const send = (who: Who, id: string, body: string) =>
    t.one<{ sender_role: string }>(who, 'select * from send_message($1, $2)', [id, body]);
  return { ...t, fails, ask, visible, messages, send };
}

test('signed out: only published updates; no accounts, requests or writes', async () => {
  const t = await setup();
  await t.db.owner((tx) => tx.query(`insert into updates (title, status) values ('Draft', 'draft'), ('Live', 'published')`));
  assert.deepEqual((await t.rows(null, 'select title from updates')).map((r) => r.title), ['Live']);
  assert.equal((await t.rows(null, 'select * from accounts')).length, 0);
  await t.fails(null, `insert into updates (title) values ('x')`, [], /row-level security/);
  await t.fails(null, `select * from submit_request('navigation', null, 'hi')`, [], /Only students/);
});

test('updates: only staff with the updates permission create, publish and delete', async () => {
  const t = await setup();
  for (const who of ['sam', 'gina', 'sofia', 'max'] as Who[]) {
    await t.fails(who, `insert into updates (title) values ('x')`, [], /row-level security/);
  }
  const u = await t.one<{ id: string; created_by: string; published_at: string | null }>('uma',
    `insert into updates (title, status) values ('Game night', 'draft') returning *`);
  assert.equal(u.created_by, t.ids.uma);
  assert.equal(u.published_at, null);
  assert.equal((await t.rows('sam', 'select * from updates where id = $1', [u.id])).length, 0, 'draft hidden from students');
  await t.rows('uma', `update updates set status = 'published' where id = $1`, [u.id]);
  assert.equal((await t.rows('sam', 'select * from updates where id = $1', [u.id])).length, 1);
  // Others' updates/deletes silently match nothing under row-level security.
  await t.rows('sofia', 'delete from updates where id = $1', [u.id]);
  assert.equal((await t.rows('uma', 'select * from updates where id = $1', [u.id])).length, 1);
  await t.rows('uma', 'delete from updates where id = $1', [u.id]);
  assert.equal((await t.rows('uma', 'select * from updates where id = $1', [u.id])).length, 0);
});

test('accounts: own row only for students; hashes and sessions never readable', async () => {
  const t = await setup();
  assert.deepEqual((await t.rows('sam', 'select display_name from accounts')).map((r) => r.display_name), ['Sam']);
  assert.equal((await t.rows('sofia', 'select * from accounts')).length, 7, 'support staff see accounts (guide list)');
  assert.equal((await t.rows('uma', 'select * from accounts')).length, 1);
  for (const who of ['sam', 'max'] as Who[]) {
    await t.fails(who, 'select * from account_passwords', [], /permission denied/);
    await t.fails(who, 'select * from sessions', [], /permission denied/);
  }
  await t.fails('sam', `update accounts set kind = 'staff'`, [], /permission denied/);
  await t.fails('sam', `insert into staff_permissions values ($1, 'support')`, [t.ids.sam], /permission denied/);
});

test('students submit (guides too), at most two open; staff cannot ask', async () => {
  const t = await setup();
  await t.ask('sam', 'one');
  await t.ask('sam', 'two');
  await t.fails('sam', `select * from submit_request('clubs_events', null, 'three')`, [], /two open requests/);
  const g = await t.ask('gina', 'A guide asking for help');
  assert.equal(g.status, 'submitted');
  await t.fails('sofia', `select * from submit_request('clubs_events', null, 'staff?')`, [], /Only students/);
  await t.fails('sam', `insert into support_requests (student_id, student_name, topic, question) values ($1, 'Sam', 'clubs_events', 'x')`,
    [t.ids.sam], /permission denied/);
});

test('who sees a request: the student, support staff, and the guide only once assigned', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  assert.equal(await t.visible('sam', r.id), true);
  assert.equal(await t.visible('sofia', r.id), true);
  for (const who of ['riley', 'gina', 'omar', 'uma', 'max', null] as (Who | null)[]) {
    assert.equal(await t.visible(who, r.id), false, `${who} must not see it`);
  }
  // Only support staff assign; nothing is matched automatically.
  await t.fails('gina', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina], /Only support staff/);
  await t.fails('max', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina], /Only support staff/);
  await t.fails('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.riley], /not an active guide/);
  const a = await t.one<Req>('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  assert.equal(a.status, 'with_guide');
  assert.equal(await t.visible('gina', r.id), true);
  assert.equal(await t.visible('omar', r.id), false);
  await t.fails('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.omar], /not waiting for review/);
});

test('a guide is never assigned their own request', async () => {
  const t = await setup();
  const r = await t.ask('gina');
  await t.fails('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina], /their own request/);
});

test('messages only inside an assigned, open request, from its people', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.fails('sam', 'select * from send_message($1, $2)', [r.id, 'hello?'], /only while the request is open/);
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  assert.equal((await t.send('sam', r.id, 'Hi Gina')).sender_role, 'student');
  assert.equal((await t.send('gina', r.id, 'Hi Sam, 1155 is by the Quad')).sender_role, 'guide');
  assert.equal((await t.send('sofia', r.id, 'Staff here, all good')).sender_role, 'staff');
  for (const who of ['riley', 'omar', 'uma', 'max'] as Who[]) {
    await t.fails(who, 'select * from send_message($1, $2)', [r.id, 'x'], /Not your request/);
    assert.equal((await t.messages(who, r.id)).length, 0);
  }
  await t.fails('sam', `insert into request_messages (request_id, sender_id, sender_role, sender_name, body)
    values ($1, $2, 'staff', 'Fake', 'x')`, [r.id, t.ids.sam], /permission denied/);
  assert.deepEqual((await t.messages('sam', r.id)).map((m) => m.sender_role), ['student', 'guide', 'staff']);
});

test('decline returns the request to staff and removes the guide', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  await t.send('sam', r.id, 'Hi');
  await t.fails('omar', 'select * from decline_request($1, null)', [r.id], /Only the assigned guide/);
  const d = await t.one<Req>('gina', 'select * from decline_request($1, $2)', [r.id, 'Not my topic']);
  assert.equal(d.status, 'submitted');
  assert.equal(d.guide_id, null);
  assert.equal(await t.visible('gina', r.id), false);
  assert.equal((await t.messages('gina', r.id)).length, 0);
  const events = await t.rows<{ kind: string; detail: string | null }>('sofia',
    'select kind, detail from request_events where request_id = $1 order by id', [r.id]);
  assert.deepEqual(events.map((e) => e.kind), ['submitted', 'assigned', 'declined']);
  assert.equal(events[2]!.detail, 'Not my topic');
  // Staff can now assign someone else.
  assert.equal((await t.one<Req>('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.omar])).status, 'with_guide');
});

test('guide done → staff follow-up in the same thread → resolved, then closed to messages', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  const done = await t.one<Req>('gina', 'select * from mark_guide_done($1, $2)', [r.id, 'Showed the way']);
  assert.equal(done.status, 'follow_up');
  const s = await t.send('sofia', r.id, 'Did that help, Sam?');
  assert.equal(s.sender_role, 'staff');
  assert.equal((await t.one<Req>('sofia', 'select * from support_requests where id = $1', [r.id])).staff_id, t.ids.sofia);
  await t.send('sam', r.id, 'Yes, thanks');
  await t.fails('gina', 'select * from resolve_request($1, null)', [r.id], /Only support staff/);
  assert.equal((await t.one<Req>('sofia', 'select * from resolve_request($1, $2)', [r.id, 'Found the room'])).status, 'resolved');
  await t.fails('sam', 'select * from send_message($1, $2)', [r.id, 'one more'], /only while the request is open/);
  // Resolved requests no longer count toward the limit.
  await t.ask('sam', 'a'); await t.ask('sam', 'b');
});

test('ending a conversation: the student or the assigned guide, to staff follow-up; the guide then stops writing', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.fails('sam', 'select * from end_conversation($1, null)', [r.id], /Only the student or the assigned guide/);
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  for (const who of ['riley', 'omar', 'sofia'] as Who[]) {
    await t.fails(who, 'select * from end_conversation($1, null)', [r.id], /Only the student or the assigned guide/);
  }
  const ended = await t.one<Req>('gina', 'select * from end_conversation($1, $2)', [r.id, 'Showed the way']);
  assert.equal(ended.status, 'follow_up');
  await t.fails('gina', 'select * from send_message($1, $2)', [r.id, 'one more thing'], /conversation has ended/);
  await t.fails('gina', 'select * from end_conversation($1, null)', [r.id], /Only the student/);
  // The student still reaches staff in the same thread.
  assert.equal((await t.send('sam', r.id, 'It did not really help')).sender_role, 'student');
  assert.equal((await t.send('sofia', r.id, 'Staff here, let us fix that')).sender_role, 'staff');
  const events = await t.rows<{ kind: string; detail: string | null; actor_name: string }>('sofia',
    'select kind, detail, actor_name from request_events where request_id = $1 order by id', [r.id]);
  assert.deepEqual(events.at(-1), { kind: 'ended', detail: 'Showed the way', actor_name: events.at(-1)!.actor_name });
  assert.equal((await t.rows<{ id: string }>('sofia', 'select unread_requests() as id', [])).length, 1, 'ending is new for staff');

  // The student can end it too, with a guide or with staff.
  const r2 = await t.ask('sam', 'Where is the library?');
  await t.rows('sofia', 'select * from keep_with_staff($1)', [r2.id]);
  assert.equal((await t.one<Req>('sam', 'select * from end_conversation($1, null)', [r2.id])).status, 'follow_up');
});

test('reports: while open and for 7 days after resolution, once at a time; the app learns its report is open', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  await t.rows('gina', 'select * from end_conversation($1, null)', [r.id]);
  await t.rows('sofia', 'select * from resolve_request($1, null)', [r.id]);
  const open = async (who: Who) => (await t.one<{ my_report_open: boolean }>(who, 'select my_report_open($1)', [r.id])).my_report_open;
  assert.equal(await open('sam'), false);
  await t.rows('sam', 'select report_request($1, $2)', [r.id, 'The guide ended it without answering']);
  assert.equal(await open('sam'), true);
  assert.equal(await open('gina'), false, 'only your own report');
  await t.fails('sam', 'select report_request($1, $2)', [r.id, 'again'], /already reported/);
  assert.deepEqual((await t.rows<{ id: string }>('sofia', 'select unread_requests() as id', [])).map((x) => x.id), [r.id],
    'a report on a resolved conversation is new for staff');
  const [report] = await t.rows<{ id: string }>('sofia', 'select id from reports where request_id = $1', [r.id]);
  await t.rows('sofia', 'select resolve_report($1)', [report!.id]);
  assert.equal(await open('sam'), false);
  // 8 days after resolution: too late.
  await t.db.owner((tx) => tx.query(`update support_requests set resolved_at = now() - interval '8 days' where id = $1`, [r.id]));
  await t.fails('sam', 'select report_request($1, $2)', [r.id, 'late'], /more than 7 days ago/);
});

test('pins: your own, only conversations you can see, at most 5, gone when access ends', async () => {
  const t = await setup();
  const pins = async (who: Who) => (await t.rows<{ id: string }>(who, 'select my_pins() as id', [])).map((x) => x.id);
  const pin = (who: Who, id: string, on = true) => t.rows(who, 'select set_request_pin($1, $2)', [id, on]);
  const a = await t.ask('sam', 'a');
  const b = await t.ask('sam', 'b');
  await pin('sam', a.id);
  await pin('sam', a.id); // twice is fine
  await pin('sam', b.id);
  assert.deepEqual(await pins('sam'), [b.id, a.id], 'newest pin first');
  assert.deepEqual(await pins('sofia'), [], 'pins are per person');
  await pin('sofia', a.id);
  assert.deepEqual(await pins('sofia'), [a.id]);
  await t.fails('riley', 'select set_request_pin($1, true)', [a.id], /Not your request/);
  await t.fails('gina', 'select set_request_pin($1, true)', [a.id], /Not your request/);
  await t.fails('sam', 'select * from request_pins', [], /permission denied/);
  await pin('sam', a.id, false);
  assert.deepEqual(await pins('sam'), [b.id]);

  // At most 5 (staff see many conversations; withdrawn ones stay visible to them).
  const many: string[] = [];
  for (let i = 0; i < 6; i++) {
    const r = await t.ask('riley', `question ${i}`);
    await t.rows('riley', 'select * from withdraw_request($1)', [r.id]);
    many.push(r.id);
  }
  await pin('sofia', a.id, false);
  for (const id of many.slice(0, 5)) await pin('sofia', id);
  await t.fails('sofia', 'select set_request_pin($1, true)', [many[5]!], /up to 5/);

  // Forwarded to a section Sofia does not handle: her pin stops showing and no longer counts.
  const fresh = await t.ask('riley', 'When are soccer tryouts?');
  await pin('sofia', many[0]!, false);
  await pin('sofia', fresh.id);
  await t.rows('sofia', 'select * from forward_request($1, $2)', [fresh.id, 'sports']);
  assert.ok(!(await pins('sofia')).includes(fresh.id), 'a pin vanishes when access ends');
  await pin('sofia', many[5]!);
  assert.equal((await pins('sofia')).length, 5, 'the vanished pin does not count toward 5');
  // Deleted with the conversation.
  await t.db.owner((tx) => tx.query('delete from support_requests where id = $1', [many[1]!]));
  assert.equal((await pins('sofia')).length, 4);
});

test('staff can message during review: the request moves to With staff (not sensitive), a guide can still be assigned', async () => {
  const t = await setup();
  const r = await t.ask('sam', 'Where is my class?');
  // Only support staff can write before review; students, guides and Updates-only staff cannot.
  for (const who of ['sam', 'gina', 'uma'] as Who[]) {
    await t.fails(who, 'select * from send_message($1, $2)', [r.id, 'x'], /only while the request is open|Not your request/);
  }
  assert.equal((await t.one<Req>('sofia', 'select * from support_requests where id = $1', [r.id])).status, 'submitted');

  assert.equal((await t.send('sofia', r.id, 'Which room is on your schedule?')).sender_role, 'staff');
  const taken = await t.one<Req>('sofia', 'select * from support_requests where id = $1', [r.id]);
  assert.equal(taken.status, 'with_staff');
  assert.equal(taken.sensitive, false);
  assert.equal(taken.staff_id, t.ids.sofia);
  await t.send('sam', r.id, 'Room 1155');
  await t.fails('sofia', 'select * from keep_with_staff($1)', [r.id], /not waiting for review/);

  // Staff then hand it to a guide, who sees the whole thread.
  assert.equal((await t.one<Req>('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina])).status, 'with_guide');
  assert.deepEqual((await t.messages('gina', r.id)).map((m) => m.body), ['Which room is on your schedule?', 'Room 1155']);
  assert.equal((await t.send('gina', r.id, '1155 is by the Quad')).sender_role, 'guide');
  const events = await t.rows<{ kind: string }>('sofia', 'select kind from request_events where request_id = $1 and kind <> $2 order by id', [r.id, 'viewed']);
  assert.deepEqual(events.map((e) => e.kind), ['submitted', 'taken_by_staff', 'assigned']);

  // Also with supervision set to reported requests only: the staff member who took it can read it.
  await t.rows('max', `select set_supervision_mode('reported_only')`);
  const r2 = await t.ask('riley');
  await t.send('sofia', r2.id, 'Hi Riley, a quick question first');
  assert.equal((await t.messages('sofia', r2.id)).length, 1);
});

test('unread indicators: per staff member, from student and guide activity only, cleared by opening', async () => {
  const t = await setup();
  const unread = async (who: Who) => (await t.rows<{ id: string }>(who, 'select unread_requests() as id', [])).map((r) => r.id);
  const open = (who: Who, id: string) => t.rows(who, 'select mark_request_read($1)', [id]);
  // A second support staff member (in the fixtures Max manages accounts only).
  await t.db.owner((tx) => tx.query(`insert into staff_permissions (account_id, permission) values ($1, 'support')`, [t.ids.max]));
  const r = await t.ask('sam');
  assert.deepEqual(await unread('sofia'), [r.id], 'a new question is unread');
  assert.deepEqual(await unread('max'), [r.id]);
  await open('sofia', r.id);
  assert.deepEqual(await unread('sofia'), [], 'opening clears it for that staff member');
  assert.deepEqual(await unread('max'), [r.id], '... and only for them');

  // Staff actions never make it unread.
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  await t.send('sofia', r.id, 'Staff here');
  assert.deepEqual(await unread('sofia'), []);
  // A student or guide message does.
  await t.send('gina', r.id, 'Hi Sam');
  assert.deepEqual(await unread('sofia'), [r.id]);
  await open('sofia', r.id);
  await t.send('sam', r.id, 'Thanks');
  assert.deepEqual(await unread('sofia'), [r.id]);
  await open('sofia', r.id);
  // The guide marking it done, and a report.
  await t.rows('gina', 'select * from mark_guide_done($1, null)', [r.id]);
  assert.deepEqual(await unread('sofia'), [r.id]);
  await open('sofia', r.id);
  await t.rows('sam', 'select * from report_request($1, $2)', [r.id, 'Not helpful']);
  assert.deepEqual(await unread('sofia'), [r.id]);
  // Resolved requests are never unread.
  await t.rows('sofia', 'select * from resolve_request($1, null)', [r.id]);
  assert.deepEqual(await unread('sofia'), []);
  assert.deepEqual(await unread('max'), []);

  // Students, guides and Updates-only staff get nothing, and marking read does nothing for them.
  const r2 = await t.ask('riley');
  for (const who of ['sam', 'gina', 'uma'] as Who[]) {
    assert.deepEqual(await unread(who), []);
    await open(who, r2.id);
  }
  // Nobody reads or writes the table directly, staff included.
  await t.fails('sofia', 'select * from request_reads', [], /permission denied/);

  // Reported-only supervision: guide messages staff cannot read do not count.
  await t.rows('max', `select set_supervision_mode('reported_only')`);
  await open('sofia', r2.id);
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r2.id, t.ids.omar]);
  await t.send('omar', r2.id, 'Hi Riley');
  assert.deepEqual(await unread('sofia'), []);
  await t.rows('omar', 'select * from mark_guide_done($1, null)', [r2.id]);
  assert.deepEqual(await unread('sofia'), [r2.id], 'follow-up is staff work, so it shows');
});

test('deleting requests: account managers only, test accounts only, everything attached goes, and it is logged', async () => {
  const t = await setup();
  // Sam is a real student here; Riley is a test account.
  await t.db.owner((tx) => tx.query('update accounts set test_account = true where id = $1', [t.ids.riley]));
  const real = await t.ask('sam', 'A real question');
  const test = await t.ask('riley', 'Testing the flow');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [test.id, t.ids.gina]);
  await t.send('riley', test.id, 'Hi');
  await t.rows('riley', 'select * from report_request($1, $2)', [test.id, 'Just testing']);

  const canDelete = async (who: Who, id: string) => (await t.one<{ ok: boolean }>(who, 'select can_delete_request($1) as ok', [id])).ok;
  assert.equal(await canDelete('max', test.id), true);
  assert.equal(await canDelete('max', real.id), false, 'real students cannot be deleted');
  assert.equal(await canDelete('sofia', test.id), false, 'support staff cannot delete');

  for (const who of ['sofia', 'uma', 'riley', 'gina'] as Who[]) {
    await t.fails(who, 'select delete_test_request($1)', [test.id], /manage accounts/);
  }
  await t.fails('max', 'select delete_test_request($1)', [real.id], /Only requests from test accounts/);
  // No direct deletes either.
  await t.fails('sofia', 'delete from support_requests where id = $1', [test.id], /permission denied/);

  await t.rows('max', 'select delete_test_request($1)', [test.id]);
  const left = await t.db.owner((tx) => tx.query<{ n: number }>(
    `select (select count(*) from support_requests where id = $1) + (select count(*) from request_messages where request_id = $1)
      + (select count(*) from request_events where request_id = $1) + (select count(*) from reports where request_id = $1) as n`, [test.id]));
  assert.equal(Number(left[0]!.n), 0, 'messages, history and reports go with it');
  assert.equal(await t.visible('sam', real.id), true, 'other requests stay');
  const [entry] = await t.rows<{ action: string; detail: { question: string; messages: number } }>('max',
    `select action, detail from audit_log where action = 'delete_test_request'`);
  assert.equal(entry!.detail.question, 'Testing the flow');
  assert.equal(entry!.detail.messages, 1);
  await t.fails('max', 'select delete_test_request($1)', [test.id], /does not exist/);
});

test('sections: only that section’s staff see and act on a conversation; general staff get the other topics; forwarding', async () => {
  const t = await setup();
  // Sofia handles Sports, Max (also the account manager) Classes & Academic Planning, Uma is general Chats staff.
  await t.db.owner(async (tx) => {
    await tx.query(`insert into staff_permissions (account_id, permission) values ($1, 'support'), ($2, 'support')`, [t.ids.max, t.ids.uma]);
  });
  await t.fails('sofia', `select set_staff_sections($1, '{sports}')`, [t.ids.sofia], /manage accounts/);
  await t.rows('max', `select set_staff_sections($1, '{sports}')`, [t.ids.sofia]);
  await t.rows('max', `select set_staff_sections($1, '{academics}')`, [t.ids.max]);
  await t.fails('max', `select set_staff_sections($1, '{library}')`, [t.ids.sofia], /Unknown section/);
  await t.fails('max', `select set_staff_sections($1, '{sports}')`, [t.ids.sam], /Sections are for staff/);

  const sports = await t.ask('sam', 'When are soccer tryouts?', 'sports');
  const general = await t.ask('sam', 'Where is room 1155?', 'navigation');
  const classes = await t.ask('riley', 'Can I change my math class?', 'academics');
  const clubs = await t.ask('riley', 'How do I join robotics?', 'clubs_events');
  const ids = async (who: Who) => (await t.rows<{ id: string }>(who, 'select id from support_requests order by created_at', [])).map((r) => r.id);
  assert.deepEqual(await ids('sofia'), [sports.id], 'Sports staff see only Sports');
  assert.deepEqual(await ids('max'), [classes.id], 'Academics staff see only Classes & Academic Planning');
  assert.deepEqual(await ids('uma'), [general.id], 'general staff see only the general topics');
  for (const who of ['sofia', 'max', 'uma'] as Who[]) assert.ok(!(await ids(who)).includes(clubs.id), 'nobody outside Clubs sees it');
  assert.deepEqual(await ids('riley'), [classes.id, clubs.id], 'students still see their own');

  // No acting on another section's conversation, even by id.
  await t.fails('sofia', 'select * from assign_guide($1, $2)', [classes.id, t.ids.gina], /Not your request/);
  await t.fails('sofia', 'select * from keep_with_staff($1)', [classes.id], /Not your request/);
  await t.fails('sofia', 'select * from resolve_request($1, null)', [classes.id], /Not your request/);
  await t.fails('sofia', 'select * from send_message($1, $2)', [classes.id, 'Hi'], /Not your request/);
  await t.fails('sofia', 'select * from forward_request($1, $2)', [classes.id, 'sports'], /Not your request/);
  assert.equal((await t.messages('sofia', classes.id)).length, 0);
  assert.deepEqual(await t.rows('sofia', 'select id from request_events where request_id = $1', [classes.id]), []);
  assert.deepEqual((await t.rows<{ id: string }>('sofia', 'select unread_requests() as id', [])).map((r) => r.id), [sports.id]);
  await t.rows('riley', 'select * from report_request($1, $2)', [classes.id, 'Test report']);
  assert.deepEqual(await t.rows('sofia', 'select id from reports', []), [], 'reports stay in their section');
  assert.equal((await t.rows('max', 'select id from reports', [])).length, 1);

  // The section's own staff work as before: assign a guide, message, resolve.
  assert.equal((await t.one<Req>('sofia', 'select * from assign_guide($1, $2)', [sports.id, t.ids.gina])).status, 'with_guide');
  assert.equal((await t.send('sofia', sports.id, 'Gina will help you')).sender_role, 'staff');

  // Forwarding: only while in To review, only to a different section, and the sender then loses access.
  await t.fails('sofia', 'select * from forward_request($1, $2)', [sports.id, 'academics'], /still in To review/);
  await t.fails('uma', 'select * from forward_request($1, $2)', [general.id, 'navigation'], /already in that section/);
  const moved = await t.one<Req>('uma', 'select * from forward_request($1, $2)', [general.id, 'sports']);
  assert.equal(moved.topic, 'sports');
  assert.deepEqual(await ids('uma'), [], 'general staff no longer see it');
  assert.deepEqual(await ids('sofia'), [sports.id, general.id], 'Sports staff now do');
  assert.ok((await t.rows<{ id: string }>('sofia', 'select unread_requests() as id', [])).some((r) => r.id === general.id), 'and it is new to them');
  const forwarded = await t.rows<{ detail: string }>('sofia', `select detail from request_events where request_id = $1 and kind = 'forwarded'`, [general.id]);
  assert.deepEqual(forwarded.map((e) => e.detail), ['navigation > sports']);
  await t.fails('sam', 'select * from forward_request($1, $2)', [general.id, 'other'], /Not your request/);
});

test('updates by section: section staff write only their section, Updates staff everything, students read all published', async () => {
  const t = await setup();
  await t.rows('max', `select set_staff_sections($1, '{sports}')`, [t.ids.sofia]);
  const insert = (who: Who, title: string, section: string | null, status = 'draft') =>
    t.rows<{ id: string }>(who, 'insert into updates (title, section, status) values ($1, $2, $3) returning id', [title, section, status]);

  // Sofia (Sports) posts Sports updates only: not school-wide, not another section.
  const [mine] = await insert('sofia', 'Soccer tryouts', 'sports');
  await t.fails('sofia', 'insert into updates (title, section) values ($1, $2)', ['School-wide', null], /row-level security/);
  await t.fails('sofia', 'insert into updates (title, section) values ($1, $2)', ['Club fair', 'clubs_events'], /row-level security/);
  // Uma (Updates permission) posts anything.
  const [clubs] = await insert('uma', 'Club fair', 'clubs_events', 'published');
  const [schoolDraft] = await insert('uma', 'Picture day', null);
  // Drafts: only editors of that section see them.
  const titles = async (who: Who | null) => (await t.rows<{ title: string }>(who, 'select title from updates order by title', [])).map((r) => r.title);
  assert.deepEqual(await titles('sofia'), ['Club fair', 'Soccer tryouts'], 'own drafts and everything published');
  assert.deepEqual(await titles('uma'), ['Club fair', 'Picture day', 'Soccer tryouts']);
  assert.deepEqual(await titles('sam'), ['Club fair']);
  assert.deepEqual(await titles(null), ['Club fair']);

  // No editing or deleting another section's update, and no moving yours out of your section.
  assert.equal((await t.rows('sofia', `update updates set title = 'x' where id = $1 returning id`, [clubs!.id])).length, 0);
  assert.equal((await t.rows('sofia', `delete from updates where id = $1 returning id`, [clubs!.id])).length, 0);
  assert.equal((await t.rows('sofia', `update updates set title = 'x' where id = $1 returning id`, [schoolDraft!.id])).length, 0);
  await t.fails('sofia', `update updates set section = 'clubs_events' where id = $1`, [mine!.id], /row-level security/);
  assert.equal((await t.rows('sofia', `update updates set status = 'published' where id = $1 returning id`, [mine!.id])).length, 1);
  assert.equal((await t.rows('sofia', `delete from updates where id = $1 returning id`, [mine!.id])).length, 1);
  // Staff with no section and no Updates permission post nothing.
  await t.fails('max', 'insert into updates (title, section) values ($1, $2)', ['x', 'sports'], /row-level security/);
});

test('sign-in functions: only the auth role can call them; it can read nothing else', async () => {
  const t = await setup();
  // Everyday SQL (app_user), signed in or not, cannot read password hashes or mint sessions.
  for (const who of [null, 'sam', 'max'] as (Who | null)[]) {
    await t.fails(who, `select * from auth_lookup('student1@bellspace.test')`, [], /permission denied/);
    await t.fails(who, `select session_create($1, 'x', 'app', 1)`, [t.ids.sam], /permission denied/);
  }
  // The sign-in role can, and nothing more. (These fixtures have no passwords; give Sam one.)
  await t.db.owner((tx) => tx.query(`insert into account_passwords (account_id, hash) values ($1, 'test-hash')`, [t.ids.sam]));
  const [found] = await t.db.auth((tx) => tx.query<{ account_id: string }>(`select * from auth_lookup('student1@bellspace.test')`));
  assert.equal(found!.account_id, t.ids.sam);
  for (const sql of ['select * from accounts', 'select * from support_requests', 'select * from account_passwords',
    'select * from sessions', `select * from submit_request('navigation', null, 'x')`]) {
    await assert.rejects(t.db.auth((tx) => tx.query(sql)), /permission denied/, sql);
  }
});

test('sensitive requests stay with staff: no guide ever sees them', async () => {
  const t = await setup();
  const r = await t.ask('sam', 'Something private');
  const k = await t.one<Req>('sofia', 'select * from keep_with_staff($1)', [r.id]);
  assert.equal(k.status, 'with_staff');
  assert.equal(k.sensitive, true);
  await t.fails('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina], /Sensitive requests stay with staff/);
  await t.send('sofia', r.id, 'I am here to help');
  await t.send('sam', r.id, 'Thanks');
  for (const who of ['gina', 'omar'] as Who[]) assert.equal(await t.visible(who, r.id), false);
});

test('students may withdraw only while waiting for review', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.fails('riley', 'select * from withdraw_request($1)', [r.id], /can be withdrawn/);
  assert.equal((await t.one<Req>('sam', 'select * from withdraw_request($1)', [r.id])).status, 'resolved');
  const r2 = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r2.id, t.ids.gina]);
  await t.fails('sam', 'select * from withdraw_request($1)', [r2.id], /can be withdrawn/);
});

test('supervision: reported_only hides unreported guide threads from staff until reported', async () => {
  const t = await setup();
  await t.fails('sofia', `select set_supervision_mode('reported_only')`, [], /manage accounts/);
  await t.rows('max', `select set_supervision_mode('reported_only')`);
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  await t.send('gina', r.id, 'Hi Sam');
  assert.equal(await t.visible('sofia', r.id), true, 'staff still see the question to assign it');
  assert.equal((await t.messages('sofia', r.id)).length, 0);
  await t.fails('sofia', 'select * from send_message($1, $2)', [r.id, 'x'], /Not your request/);
  await t.fails('riley', 'select * from report_request($1, $2)', [r.id, 'x'], /Not your request/);
  await t.rows('sam', 'select * from report_request($1, $2)', [r.id, 'Rude message']);
  assert.equal((await t.messages('sofia', r.id)).length, 1);
  assert.equal((await t.rows('sofia', 'select * from reports where request_id = $1', [r.id])).length, 1);
  assert.equal((await t.rows('sam', 'select * from reports')).length, 0);
  // Follow-up is staff work, so staff read it in either mode.
  const r2 = await t.ask('riley');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r2.id, t.ids.omar]);
  await t.send('omar', r2.id, 'Clubs fair is Friday');
  assert.equal((await t.messages('sofia', r2.id)).length, 0);
  await t.rows('omar', 'select * from mark_guide_done($1, null)', [r2.id]);
  assert.equal((await t.messages('sofia', r2.id)).length, 1);
  const audit = await t.rows<{ action: string }>('max', 'select action from audit_log');
  assert.deepEqual(audit.map((a) => a.action), ['set_supervision_mode']);
});

test('staff views of a thread are recorded, at most once per 10 minutes', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  await t.rows('sofia', 'select record_staff_view($1)', [r.id]);
  await t.rows('sofia', 'select record_staff_view($1)', [r.id]);
  await t.rows('gina', 'select record_staff_view($1)', [r.id]);
  const views = await t.rows<{ actor_id: string }>('sofia', `select actor_id from request_events where kind = 'viewed'`);
  assert.deepEqual(views.map((v) => v.actor_id), [t.ids.sofia]);
  assert.equal((await t.rows('sam', 'select * from request_events')).length, 0, 'history is staff-only');
});

test('account management: managers only; no self-lockout; disabling ends sessions', async () => {
  const t = await setup();
  await t.fails('sofia', `select create_account('new@bellspace.test', 'New', 'student')`, [], /manage accounts/);
  const { id } = await t.one<{ id: string }>('max', `select create_account('new@bellspace.test', 'New', 'student') as id`);
  await t.rows('max', 'select set_account_password($1, $2)', [id, 'scrypt$hash']);
  await t.rows('max', `select set_guide_profile($1, '{clubs_events}', '{en}', true)`, [id]);
  await t.fails('max', `select set_guide_profile($1, '{clubs_events}', '{en}', true)`, [t.ids.sofia], /Guides are student accounts/);
  await t.fails('max', `select set_staff_permissions($1, '{support}')`, [t.ids.sam], /for staff accounts/);
  await t.fails('max', `select set_staff_permissions($1, '{support}')`, [t.ids.max], /your own account management/);
  await t.rows('max', `select set_staff_permissions($1, '{support,manage_accounts}')`, [t.ids.max]);
  assert.equal((await t.rows('max', 'select * from support_requests')).length, 0);
  await t.fails('max', 'select set_account_disabled($1, true)', [t.ids.max], /your own account/);
  await t.db.owner((tx) => tx.query(`insert into sessions (token_hash, account_id, client, expires_at)
    values ('h1', $1, 'app', now() + interval '1 day')`, [t.ids.sam]));
  assert.equal((await t.rows(null, `select * from session_resolve('h1')`)).length, 1);
  await t.rows('max', 'select set_account_disabled($1, true)', [t.ids.sam]);
  assert.equal((await t.rows(null, `select * from session_resolve('h1')`)).length, 0);
  await t.fails('sam', `select * from submit_request('clubs_events', null, 'x')`, [], /Only students/);
  const audit = await t.rows<{ action: string }>('max', 'select action from audit_log order by id');
  assert.deepEqual(audit.map((a) => a.action),
    ['create_account', 'set_password', 'set_guide_profile', 'set_permissions', 'disable_account']);
});

test('thread_messages: messages after an id, at most 500, nothing when signed out', async () => {
  const t = await setup();
  const r = await t.ask('sam');
  await t.rows('sofia', 'select * from assign_guide($1, $2)', [r.id, t.ids.gina]);
  for (const body of ['one', 'two', 'three']) await t.send('gina', r.id, body);
  const all = await t.rows<{ id: string; body: string }>('sam', 'select id, body from thread_messages($1)', [r.id]);
  assert.deepEqual(all.map((m) => m.body), ['one', 'two', 'three']);
  const after = await t.rows<{ body: string }>('sam', 'select body from thread_messages($1, $2)', [r.id, all[0]!.id]);
  assert.deepEqual(after.map((m) => m.body), ['two', 'three']);
  assert.equal((await t.rows('sam', 'select * from thread_messages($1, 0, 100000)', [r.id])).length, 3);
  assert.equal((await t.rows(null, 'select * from thread_messages($1)', [r.id])).length, 0);
});
