import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';

import {
  cleanTranslations, GRADES, gradesLabel, LIMITS, linkDomain, linkProblem, SECTION_TOPICS, topicLabel, UPDATE_KINDS, UPDATE_LANGUAGES,
  UPDATE_LIMITS, type Me, type Topic, type Update, type UpdateFile, type UpdateKind, type UpdateLang,
} from '../../shared/api.ts';
import { api, errorText, formatDateTime, joinDateTime, splitDateTime, timeAgo, useLive } from './api.ts';

type Text = { title: string; location: string; body: string };
type When = { date: string; time: string };
type Photo = { path: string; url: string };
type Draft = Text & {
  start: When; end: When; deadline: When;
  kind: UpdateKind | ''; grades: number[]; audience: string;
  photos: Photo[]; files: UpdateFile[]; links: { label: string; url: string }[];
  tr: Record<UpdateLang, Text>;
};
// The English tab, or one of the languages staff can also write the update in.
type Tab = 'en' | UpdateLang;

const blankText: Text = { title: '', location: '', body: '' };
const blankWhen: When = { date: '', time: '' };
const blankTr = (): Record<UpdateLang, Text> => ({ es: { ...blankText }, hy: { ...blankText }, ru: { ...blankText } });
const blank: Draft = {
  ...blankText, start: blankWhen, end: blankWhen, deadline: blankWhen, kind: '', grades: [], audience: '',
  photos: [], files: [], links: [], tr: blankTr(),
};
const toDraft = (u: Update): Draft => {
  const tr = blankTr();
  for (const { id } of UPDATE_LANGUAGES) tr[id] = { ...blankText, ...u.translations?.[id] };
  const photos = (u.photos ?? (u.photo_path ? [u.photo_path] : [])).map((path, i) => ({ path, url: u.photo_urls?.[i] ?? `/v1/updates/photos/${path}` }));
  return {
    title: u.title, location: u.location ?? '', body: u.body,
    start: splitDateTime(u.starts_at), end: splitDateTime(u.ends_at ?? null), deadline: splitDateTime(u.deadline_at ?? null),
    kind: u.kind ?? '', grades: u.grades ?? [], audience: u.audience_note ?? '',
    photos, files: u.files ?? [], links: (u.links ?? []).map((l) => ({ ...l })), tr,
  };
};
// An end or deadline without a time means the end of that day.
const endOfDay = (w: When) => joinDateTime(w.date, w.time || '23:59');
const hasText = (t: Text) => Boolean(t.title.trim() || t.location.trim() || t.body.trim());
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const megabytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
/** Staff with the Updates permission manage every update; section staff only their sections' (the server checks too). */
const managesAll = (me: Me) => me.permissions.includes('updates');
const canEdit = (me: Me, u: Update) => managesAll(me) || Boolean(u.section && me.sections?.includes(u.section));
const sectionName = (s: Topic | null | undefined) => (s ? topicLabel(s) : 'School-wide');
const kindName = (k: UpdateKind | null | undefined) => UPDATE_KINDS.find((x) => x.id === k)?.label;
/** "Español, Русский": the languages an update is also written in. */
const alsoIn = (u: Update) => UPDATE_LANGUAGES.filter((l) => u.translations?.[l.id]).map((l) => l.name).join(', ');

function DateTime({ label, hint, value, onChange }: { label: string; hint: string; value: When; onChange: (w: When) => void }) {
  return (
    <div className="field">{label} <span className="hint">{hint}</span>
      <div className="fields-2">
        <input type="date" aria-label={`${label} date`} value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} />
        <input type="time" aria-label={`${label} time`} value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
      </div>
    </div>
  );
}

function Editor({ me, update, onDone }: { me: Me; update: Update | null; onDone: () => void }) {
  const [d, setD] = useState<Draft>(update ? toDraft(update) : blank);
  // School-wide (null) only for staff who manage every update; section staff pick one of their sections.
  const sectionChoices: (Topic | null)[] = managesAll(me) ? [null, ...SECTION_TOPICS] : (me.sections ?? []);
  const [section, setSection] = useState<Topic | null>(update ? update.section ?? null : sectionChoices[0] ?? null);
  const [tab, setTab] = useState<Tab>('en');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Title, location and text of the open tab: the English fields, or that language's version.
  const text: Text = tab === 'en' ? d : d.tr[tab];
  const setText = (k: keyof Text) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD(tab === 'en'
    ? { ...d, [k]: e.target.value }
    : { ...d, tr: { ...d.tr, [tab]: { ...d.tr[tab], [k]: e.target.value } } });
  const lang = UPDATE_LANGUAGES.find((l) => l.id === tab);
  const published = update?.status === 'published';

  // A file dropped outside the drop zone must not make the browser leave the page to open it.
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', stop); };
  }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  /** Upload photos and PDFs (from the picker or dropped), one by one, within the limits. */
  const addFiles = async (list: FileList | File[]) => {
    setError(null);
    const problems: string[] = [];
    let photos = d.photos.length;
    let files = d.files.length;
    for (const file of Array.from(list)) {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const isPhoto = PHOTO_TYPES.includes(file.type) || /\.(jpe?g|png|webp|heic)$/i.test(file.name);
      if (!isPdf && !isPhoto) { problems.push(`${file.name}: only photos (JPEG, PNG, WebP, HEIC) and PDFs.`); continue; }
      if (file.size > UPDATE_LIMITS.fileBytes) { problems.push(`${file.name} is larger than 10 MB.`); continue; }
      if (isPhoto && photos >= UPDATE_LIMITS.photos) { problems.push(`${file.name}: at most ${UPDATE_LIMITS.photos} photos.`); continue; }
      if (isPdf && files >= UPDATE_LIMITS.files) { problems.push(`${file.name}: at most ${UPDATE_LIMITS.files} PDFs.`); continue; }
      if (isPhoto) photos++; else files++;
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append(isPdf ? 'file' : 'photo', file);
        if (isPdf) {
          const r = await api<{ file: UpdateFile }>('POST', '/v1/updates/files', form);
          setD((prev) => ({ ...prev, files: [...prev.files, r.file] }));
        } else {
          const r = await api<{ photo_path: string; photo_url: string }>('POST', '/v1/updates/photos', form);
          setD((prev) => ({ ...prev, photos: [...prev.photos, { path: r.photo_path, url: r.photo_url }] }));
        }
      } catch (e) {
        problems.push(`${file.name}: ${errorText(e)}`);
        if (isPhoto) photos--; else files--;
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (problems.length) setError(problems.join(' '));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };
  const movePhotoFirst = (i: number) => setD({ ...d, photos: [d.photos[i]!, ...d.photos.filter((_, j) => j !== i)] });
  const setLink = (i: number, k: 'label' | 'url', v: string) => setD({ ...d, links: d.links.map((l, j) => (j === i ? { ...l, [k]: v } : l)) });
  const toggleGrade = (g: number) => setD({ ...d, grades: d.grades.includes(g) ? d.grades.filter((x) => x !== g) : [...d.grades, g].sort((a, b) => a - b) });

  const save = (status: 'draft' | 'published') => run(async () => {
    if (!d.title.trim()) throw new Error('Add a title.');
    for (const [w, name] of [[d.start, 'start'], [d.end, 'end'], [d.deadline, 'deadline']] as const) {
      if (w.time && !w.date) throw new Error(`Add a date for the ${name} time.`);
    }
    if (d.end.date && !d.start.date) throw new Error('Add a start date for the end date.');
    const starts_at = joinDateTime(d.start.date, d.start.time);
    const ends_at = endOfDay(d.end);
    if (starts_at && ends_at && ends_at < starts_at) throw new Error('The end must be after the start.');
    const links = d.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.url || l.label);
    for (const l of links) {
      const problem = l.url ? linkProblem(l.url) : 'Add the address for each link.';
      if (problem) throw new Error(`${l.label || l.url}: ${problem}`);
    }
    const fields = {
      title: d.title.trim(), starts_at, ends_at, deadline_at: endOfDay(d.deadline), location: d.location.trim() || null,
      body: d.body.trim(), status, translations: cleanTranslations(d.tr), section,
      kind: d.kind || null, grades: d.grades, audience_note: d.audience.trim() || null,
      photos: d.photos.map((p) => p.path), files: d.files, links,
    };
    if (update) await api('PATCH', `/v1/updates/${update.id}`, fields);
    else await api('POST', '/v1/updates', fields);
    onDone();
  });

  const remove = () => {
    if (!update || !confirm(`Delete "${update.title}"? This cannot be undone.`)) return;
    run(async () => { await api('DELETE', `/v1/updates/${update.id}`); onDone(); });
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{update ? 'Edit announcement' : 'New announcement'}</h2>
        {update && <span className={`tag ${published ? 'ok' : 'warn'}`}>{published ? 'Published' : 'Draft'}</span>}
      </div>
      <div className="filters" role="tablist" aria-label="Language">
        <button role="tab" aria-selected={tab === 'en'} className={tab === 'en' ? 'active' : ''} onClick={() => setTab('en')}>English</button>
        {UPDATE_LANGUAGES.map((l) => (
          <button key={l.id} role="tab" aria-selected={tab === l.id} className={tab === l.id ? 'active' : ''} onClick={() => setTab(l.id)}
            title={l.english}>
            {l.name}{hasText(d.tr[l.id]) && <span className="n" aria-label="written">✓</span>}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {lang && (
          <p className="alert info">
            Students who chose {lang.name} ({lang.english}) in the app see this version. Leave a box blank to show the English.
            Use the place names the app shows in this language (for example Biblioteca for Library); keep people’s names as they are.
            Dates, files and links are shared by every language.
          </p>
        )}
        <div className="fields-2">
          <label className="field">Section <span className="hint">{managesAll(me) ? 'Its section staff can edit it too.' : 'Your sections.'}</span>
            <select value={section ?? ''} onChange={(e) => setSection((e.target.value || null) as Topic | null)}>
              {sectionChoices.map((s) => <option key={s ?? 'all'} value={s ?? ''}>{sectionName(s)}</option>)}
            </select>
          </label>
          <label className="field">Type <span className="hint">Students can filter by it.</span>
            <select value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as UpdateKind | '' })}>
              <option value="">No type</option>
              {UPDATE_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </label>
        </div>
        <label className="field">Title{lang && <span className="hint">Optional</span>}
          <input value={text.title} maxLength={LIMITS.title} onChange={setText('title')} lang={tab}
            placeholder={lang ? d.title || 'English title' : 'Home football game'} />
        </label>
        <DateTime label="Starts" hint="Optional. The event, or the first day." value={d.start} onChange={(start) => setD({ ...d, start })} />
        <DateTime label="Ends" hint="Optional. For several days or a period, for example a volunteer window."
          value={d.end} onChange={(end) => setD({ ...d, end })} />
        <DateTime label="Sign up or apply by" hint="Optional. Without a time: the end of that day."
          value={d.deadline} onChange={(deadline) => setD({ ...d, deadline })} />
        <label className="field">Location <span className="hint">Optional</span>
          <input value={text.location} maxLength={LIMITS.location} onChange={setText('location')} lang={tab}
            placeholder={lang ? d.location || 'English location' : 'Memorial Field'} />
        </label>
        <fieldset className="field grades">
          <legend>Who it’s for <span className="hint">No grade ticked: everyone. {gradesLabel(d.grades) ?? ''}</span></legend>
          <div className="actions">
            {GRADES.map((g) => (
              <label key={g} className="check"><input type="checkbox" checked={d.grades.includes(g)} onChange={() => toggleGrade(g)} /> Grade {g}</label>
            ))}
          </div>
          <input value={d.audience} maxLength={UPDATE_LIMITS.audienceNote} onChange={(e) => setD({ ...d, audience: e.target.value })}
            placeholder="Optional note, for example: Age 16+, or Dual enrollment students" aria-label="Who it's for, note" />
        </fieldset>
        <label className="field">Text <span className="hint">{text.body.length}/{LIMITS.body}</span>
          <textarea rows={5} value={text.body} maxLength={LIMITS.body} onChange={setText('body')} lang={tab}
            placeholder={lang ? d.body : undefined} />
        </label>

        <div className="field">Links <span className="hint">Up to {UPDATE_LIMITS.links} https:// addresses. Students see where each one goes before it opens.</span>
          {d.links.map((l, i) => {
            const problem = l.url.trim() ? linkProblem(l.url.trim()) : null;
            return (
              <div key={i} className="link-row">
                <input value={l.label} maxLength={UPDATE_LIMITS.linkLabel} onChange={(e) => setLink(i, 'label', e.target.value)}
                  placeholder="Label, for example Sign-up form" aria-label={`Link ${i + 1} label`} />
                <input type="url" inputMode="url" value={l.url} maxLength={500} onChange={(e) => setLink(i, 'url', e.target.value)}
                  placeholder="https://forms.gle/…" aria-label={`Link ${i + 1} address`} aria-invalid={Boolean(problem)} />
                <button className="btn link" onClick={() => setD({ ...d, links: d.links.filter((_, j) => j !== i) })}
                  aria-label={`Remove link ${i + 1}`}>Remove</button>
                {l.url.trim() && <span className={`hint ${problem ? 'error-text' : ''}`}>{problem ?? `Opens ${linkDomain(l.url.trim())}`}</span>}
              </div>
            );
          })}
          {d.links.length < UPDATE_LIMITS.links && (
            <div><button className="btn" onClick={() => setD({ ...d, links: [...d.links, { label: '', url: '' }] })}>Add link</button></div>
          )}
        </div>

        <div className="field">Photos and PDFs
          <span className="hint">Up to {UPDATE_LIMITS.photos} photos (JPEG, PNG, WebP, HEIC) and {UPDATE_LIMITS.files} PDFs, 10 MB each.
            The first photo is the card picture. Only photos the school may publish.</span>
          <div className={`dropzone ${dragging ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)} onDrop={onDrop}>
            <p>{uploading ? `Uploading ${uploading}…` : 'Drag photos or PDFs here, or'}</p>
            <button className="btn" disabled={Boolean(uploading)} onClick={() => picker.current?.click()}>Choose files</button>
            <input ref={picker} type="file" multiple hidden accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
          </div>
          {d.photos.length > 0 && (
            <div className="photo-grid">
              {d.photos.map((p, i) => (
                <figure key={p.path}>
                  <img src={p.url} alt="" />
                  <figcaption>
                    {i === 0 ? <span className="tag ok">Card picture</span>
                      : <button className="btn link" onClick={() => movePhotoFirst(i)}>Make card picture</button>}
                    <button className="btn link" onClick={() => setD({ ...d, photos: d.photos.filter((_, j) => j !== i) })}>Remove</button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {d.files.length > 0 && (
            <ul className="file-list">
              {d.files.map((f, i) => (
                <li key={f.path}>
                  <span aria-hidden>📄</span> {f.url ? <a href={f.url} target="_blank" rel="noreferrer">{f.name}</a> : f.name}
                  <span className="muted small"> {megabytes(f.size)}</span>
                  <span className="spacer" />
                  <button className="btn link" onClick={() => setD({ ...d, files: d.files.filter((_, j) => j !== i) })}>Remove</button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {error && <p className="alert error" role="alert">{error}</p>}
        <div className="actions">
          <button className="btn primary" disabled={busy || Boolean(uploading)} onClick={() => save('published')}>{published ? 'Save changes' : 'Publish'}</button>
          <button className="btn" disabled={busy || Boolean(uploading)} onClick={() => save('draft')}>{published ? 'Unpublish' : 'Save as draft'}</button>
          <button className="btn link" disabled={busy} onClick={onDone}>Cancel</button>
          <span className="spacer" />
          {update && <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>}
        </div>
      </div>
    </section>
  );
}

export function UpdatesPage({ me }: { me: Me }) {
  const [list, setList] = useState<Update[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Update | 'new' | null>(null);

  const load = useCallback(() => {
    api<{ updates: Update[] }>('GET', '/v1/updates').then((r) => { setList(r.updates); setError(null); }, (e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);
  useLive((h) => { if (h.t === 'updates' || h.t === 'resync') load(); });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Announcements</h1>
          <p>Published announcements appear in the Announcements tab of the app right away. Drafts are visible only here.
            You can also write each announcement in Español, Հայերեն and Русский for students who use the app in those languages.
            {!managesAll(me) && ` You post and edit announcements for ${(me.sections ?? []).map(topicLabel).join(', ')}; others are view only.`}</p>
        </div>
        <button className="btn primary" onClick={() => setEditing('new')}>New announcement</button>
      </div>
      {error && <p className="alert error">{error}</p>}
      <div className="columns">
        <section className="panel">
          {!list ? <p className="muted" style={{ padding: 14 }}>Loading…</p> : !list.length ? <p className="muted" style={{ padding: 14 }}>No announcements yet.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Title</th><th>Section</th><th>Event date</th><th>Status</th><th>Changed</th></tr></thead>
                <tbody>
                  {list.map((u) => {
                    const editable = canEdit(me, u);
                    return (
                    <tr key={u.id} className={`${editable ? 'clickable' : 'dim'} ${editing !== 'new' && editing?.id === u.id ? 'selected' : ''}`}
                      onClick={() => { if (editable) setEditing(u); }} tabIndex={editable ? 0 : -1}
                      onKeyDown={(e) => { if (editable && e.key === 'Enter') setEditing(u); }}
                      title={editable ? undefined : 'Another section’s announcement: view only'}>
                      <td><strong>{u.title}</strong>{u.location && <div className="small muted">{u.location}</div>}
                        {alsoIn(u) && <div className="small muted">Also in {alsoIn(u)}</div>}
                        {(kindName(u.kind) || gradesLabel(u.grades)) && (
                          <div className="small muted">{[kindName(u.kind), gradesLabel(u.grades)].filter(Boolean).join(' · ')}</div>
                        )}
                        {(u.files?.length || u.links?.length) ? (
                          <div className="small muted">{[u.files?.length && `${u.files.length} PDF`, u.links?.length && `${u.links.length} link${u.links.length > 1 ? 's' : ''}`].filter(Boolean).join(', ')}</div>
                        ) : null}</td>
                      <td className="small">{sectionName(u.section)}{!editable && <div className="muted">View only</div>}</td>
                      <td className="small">{u.starts_at ? formatDateTime(u.starts_at) : <span className="muted">None</span>}</td>
                      <td><span className={`tag ${u.status === 'published' ? 'ok' : 'warn'}`}>{u.status === 'published' ? 'Published' : 'Draft'}</span></td>
                      <td className="small muted" style={{ whiteSpace: 'nowrap' }}>{timeAgo(u.updated_at)}</td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
        {editing
          ? <Editor key={editing === 'new' ? 'new' : `${editing.id}-${editing.updated_at}`} me={me} update={editing === 'new' ? null : editing}
            onDone={() => { setEditing(null); load(); }} />
          : <section className="panel empty-state"><p className="muted">Select an announcement to edit it, or create a new one.</p></section>}
      </div>
    </>
  );
}
