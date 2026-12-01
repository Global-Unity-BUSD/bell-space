import * as ImagePicker from 'expo-image-picker';
import * as WebBrowser from 'expo-web-browser';
import { memo, useCallback, useEffect, useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';

import { gradesLabel, GRADES, linkDomain, splitLinks, UPDATE_KINDS, updateIn, type Update as ServerUpdate, type UpdateKind } from '../../../shared/api';

import { loadUpdates, removePhoto, saveUpdate, uploadPhoto, watchUpdates, type UpdateFields } from '../backend/api';
import { useAuth } from '../backend/auth';
import { errorText } from '../backend/client';
import { BACKEND } from '../backend/mode';
import { loadUpdates as loadServerUpdates } from '../backend/server/api';
import { serverUrl } from '../backend/server/client';
import { useLive } from '../backend/server/live';
import { dateBadge, feedFilters, feedKinds, feedOrder, formatDeadline, formatRange, LIMITS, opensInBrowser, preview, SAMPLE_UPDATE,
  splitWhen, studentFeed, validateUpdate, type FeedFilter, type FeedSort, type Update, type UpdateDraft } from '../backend/updatesLogic';
import { useI18n, type Translator } from '../i18n';
import { Button, Card, Chip, Field, Notice, Segmented, StatusPill } from '../ui/controls';
import Icon from '../ui/Icon';
import PdfViewer, { openPdf, type PdfFile } from '../ui/PdfViewer';
import { SkeletonCards } from '../ui/Placeholder';
import { colors, radius, space, type } from '../ui/theme';

type Feed = Awaited<ReturnType<typeof loadUpdates>>;
type Picked = { uri: string; mimeType?: string };

// Bundled photos for sample content only (see assets/photos/README.md). Real
// updates carry their own uploaded photo.
const SAMPLE_PHOTOS: Record<string, ImageSourcePropType> = {
  'Sample event: Home football game': require('../../assets/photos/football-game.jpg'),
};

/** A photo cropped to a 16:9 frame (the frame sets the size, not the image). */
function Photo({ source, label, flush }: { source: ImageSourcePropType; label: string; flush?: boolean }) {
  return (
    <View style={[styles.photo, flush && styles.cardPhoto]}>
      {/* Explicit size: a bundled image's own dimensions would otherwise win (react-native-web). */}
      <Image source={source} style={styles.photoImage} resizeMode="cover" accessibilityIgnoresInvertColors
        accessibilityLabel={label} />
    </View>
  );
}

function DateBadge({ iso }: { iso: string | null }) {
  const { locale } = useI18n();
  const badge = dateBadge(iso, locale);
  return (
    <View style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {badge ? (
        <>
          <Text style={styles.badgeMonth}>{badge.month}</Text>
          <Text style={styles.badgeDay}>{badge.day}</Text>
        </>
      ) : <Icon name="clock" color={colors.brand} size={22} />}
    </View>
  );
}

/** Who an announcement is from: a section, or the whole school. */
const sourceName = (t: Translator['t'], f: FeedFilter) =>
  (f === 'all' ? t('updates.all') : f === 'school' ? t('updates.schoolWide') : t(`topic.${f}`));

// Announcement links are https only (checked by the server); addresses typed in the text
// may be http or https. Links that need a sign-in (Google Forms, Docs, ...) open in the
// phone's browser, where the student is signed in; the rest in a browser sheet over the app.
const openLink = (url: string) => {
  const outside = () => { Linking.openURL(url).catch(() => {}); };
  if (opensInBrowser(url)) outside();
  else WebBrowser.openBrowserAsync(url).catch(outside);
};

/** Text with its web addresses tappable. */
function LinkedText({ text }: { text: string }) {
  return (
    <Text style={styles.text}>
      {splitLinks(text).map((part, i) => (part.url
        ? <Text key={i} style={styles.link} accessibilityRole="link" onPress={() => openLink(part.url!)}>{part.text}</Text>
        : part.text))}
    </Text>
  );
}

// `onOpen`: a feed card (short text; the title and "Read more" open the whole announcement).
// Without it the card shows everything: the full text with tappable links, every photo, the
// PDFs and the links. `serverUrl` turns the server's relative file addresses into full ones.
// `onFile`: show a PDF inside the app (server announcements).
function UpdateCard({ update, photo, editor, onEdit, onOpen, fileUrl, onFile }: {
  update: Update; photo?: ImageSourcePropType; editor: boolean; onEdit: () => void; onOpen?: () => void;
  fileUrl?: (path: string) => string; onFile?: (file: PdfFile) => void;
}) {
  const { t, locale } = useI18n();
  const when = formatRange(update.starts_at, update.ends_at, locale);
  const short = onOpen ? preview(update.body) : null;
  // Server announcements say where they come from (the Supabase pilot has no sections), and their type.
  const source = update.section !== undefined
    ? [sourceName(t, update.section ?? 'school'), update.kind ? t(`kind.${update.kind}`) : null].filter(Boolean).join(' · ') : null;
  const audience = [gradesLabel(update.grades, (plural) => t(plural ? 'updates.gradesWord' : 'updates.grade')), update.audience_note]
    .filter(Boolean).join(' · ');
  const extras = Boolean(update.files?.length || update.links?.length || (update.photo_urls?.length ?? 0) > 1);
  return (
    <Card style={styles.updateCard}>
      {photo && <Photo source={photo} label={t('updates.photoFor', { title: update.title })} flush />}
      <View style={styles.updateBody}>
        {(update.sample || update.status === 'draft') && (
          <View style={styles.pills}>
            {update.sample && <StatusPill label={t('updates.sample')} tone="sample" />}
            {update.status === 'draft' && <StatusPill label={t('updates.draft')} tone="draft" />}
          </View>
        )}
        {source && <Text style={styles.source}>{source}</Text>}
        <View style={styles.headline}>
          <DateBadge iso={update.starts_at} />
          <View style={styles.headlineText}>
            {onOpen ? (
              <Pressable onPress={onOpen} accessibilityRole="button" accessibilityHint={t('updates.readMore')}
                style={({ pressed }) => pressed && styles.pressed}>
                <Text style={styles.updateTitle}>{update.title}</Text>
              </Pressable>
            ) : <Text style={styles.updateTitle} accessibilityRole="header">{update.title}</Text>}
            <View style={styles.metaRow}>
              <Icon name="clock" color={colors.textMuted} size={15} />
              <Text style={styles.meta}>{when ?? t('updates.dateTba')}</Text>
            </View>
            <View style={styles.metaRow}>
              <Icon name="pin" color={colors.textMuted} size={15} />
              <Text style={styles.meta}>{update.location || t('updates.locationTba')}</Text>
            </View>
            {!!update.deadline_at && (
              <View style={styles.metaRow}>
                <Icon name="check" color={colors.brand} size={15} />
                <Text style={[styles.meta, styles.deadline]}>{t('updates.signUpBy', { date: formatDeadline(update.deadline_at, locale) })}</Text>
              </View>
            )}
            {!!audience && (
              <View style={styles.metaRow}>
                <Icon name="user" color={colors.textMuted} size={15} />
                <Text style={styles.meta}>{audience}</Text>
              </View>
            )}
          </View>
        </View>
        {short ? (
          <>
            {!!short.text && <Text style={styles.text}>{short.text}</Text>}
            {(short.more || extras) && (
              <Pressable onPress={onOpen} accessibilityRole="button" hitSlop={8} style={({ pressed }) => pressed && styles.pressed}>
                <Text style={styles.readMore}>{t('updates.readMore')}</Text>
              </Pressable>
            )}
          </>
        ) : (
          <>
            {!!update.body && <LinkedText text={update.body} />}
            {/* The first photo is the card picture above; the others follow the text. */}
            {(update.photo_urls ?? []).slice(1).map((url) => (
              <Photo key={url} source={{ uri: fileUrl ? fileUrl(url) : url }} label={t('updates.photoFor', { title: update.title })} />
            ))}
            {(update.files ?? []).map((f) => (
              <Button key={f.path} label={t('updates.openFile', { name: f.name })} kind="secondary" icon="area"
                onPress={() => (onFile && f.url ? onFile({ name: f.name, path: f.url })
                  : openLink(fileUrl && f.url ? fileUrl(f.url) : f.url ?? ''))} />
            ))}
            {/* Each link says where it goes before it opens. */}
            {(update.links ?? []).map((l) => (
              <Button key={l.url} kind="secondary"
                label={l.label ? t('updates.linkTo', { label: l.label, domain: linkDomain(l.url) }) : t('updates.openLink', { domain: linkDomain(l.url) })}
                onPress={() => openLink(l.url)} />
            ))}
          </>
        )}
        {update.sample && <Text style={styles.caption}>{t('updates.sampleCaption')}</Text>}
        {editor && <Button label={t('updates.edit')} kind="secondary" onPress={onEdit} />}
      </View>
    </Card>
  );
}

function Editor({ update, photo, onDone }: { update: Update | null; photo?: string; onDone: () => void }) {
  const when = splitWhen(update?.starts_at ?? null);
  const [draft, setDraft] = useState<UpdateDraft>({
    title: update?.title ?? '', date: when.date, time: when.time, location: update?.location ?? '', body: update?.body ?? '',
  });
  const [picked, setPicked] = useState<Picked | null>(null);
  const [removed, setRemoved] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof UpdateDraft) => (v: string) => setDraft((d) => ({ ...d, [k]: v }));

  const pick = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [16, 9], quality: 0.7 });
    if (!result.canceled && result.assets[0]) { setPicked({ uri: result.assets[0].uri, mimeType: result.assets[0].mimeType }); setRemoved(false); }
  };
  const save = async (status: Update['status']) => {
    const checked = validateUpdate(draft);
    if ('error' in checked) { setError(checked.error); return; }
    setBusy(status); setError(null);
    try {
      let photo_path = removed ? null : update?.photo_path ?? null;
      if (picked) photo_path = await uploadPhoto(picked.uri, picked.mimeType);
      const fields: UpdateFields = { title: draft.title.trim(), starts_at: checked.starts_at, location: draft.location.trim() || null,
        body: draft.body.trim(), photo_path, status };
      await saveUpdate(update?.id ?? null, fields);
      if (update?.photo_path && update.photo_path !== photo_path) removePhoto(update.photo_path).catch(() => {});
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const shown = picked?.uri ?? (removed ? undefined : photo);
  const published = update?.status === 'published';
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.editorHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to updates" onPress={onDone} hitSlop={10}>
          <Icon name="back" color={colors.brand} size={24} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">{update ? 'Edit update' : 'New update'}</Text>
      </View>
      {update && <StatusPill label={published ? 'Published' : 'Draft'} tone={published ? 'active' : 'draft'} />}
      <Card>
        <Field label="Title" value={draft.title} onChangeText={set('title')} maxLength={LIMITS.title} />
        <View style={styles.twoUp}>
          <View style={styles.half}><Field label="Date" value={draft.date} onChangeText={set('date')} placeholder="2026-11-06"
            autoCorrect={false} keyboardType="numbers-and-punctuation" /></View>
          <View style={styles.half}><Field label="Time" value={draft.time} onChangeText={set('time')} placeholder="19:00"
            autoCorrect={false} keyboardType="numbers-and-punctuation" /></View>
        </View>
        <Text style={styles.caption}>Date and time are optional. Use 24-hour time.</Text>
        <Field label="Location" value={draft.location} onChangeText={set('location')} maxLength={LIMITS.location}
          placeholder="For example: Quad" />
        <Field label="Short text" value={draft.body} onChangeText={set('body')} multiline maxLength={LIMITS.body}
          hint={`${draft.body.length}/${LIMITS.body}`} />
        <View style={styles.group}>
          <Text style={styles.label}>Photo</Text>
          {shown && <Photo source={{ uri: shown }} label="Selected photo" />}
          <View style={styles.actions}>
            <Button label={shown ? 'Change photo' : 'Choose photo'} icon="image" kind="secondary" onPress={pick} />
            {shown && <Button label="Remove" kind="quiet" onPress={() => { setPicked(null); setRemoved(true); }} />}
          </View>
          <Text style={styles.caption}>Use only photos the school or team owns or has permission to share.</Text>
        </View>
      </Card>
      {error && <Notice text={error} tone="error" />}
      <View style={styles.actions}>
        <Button label={published ? 'Save and keep published' : 'Publish'} onPress={() => save('published')} busy={busy === 'published'} grow />
        <Button label={published ? 'Unpublish' : 'Save draft'} kind="secondary" onPress={() => save('draft')} busy={busy === 'draft'} />
      </View>
    </ScrollView>
  );
}

// Realtime covers new and edited updates. An unpublished one stops being
// visible to students, so no event reaches them: also refresh on open and
// every minute.
const FEED_REFRESH_MS = 60_000;

/** The Supabase pilot feed, with the in-app editor for admins (fallback backend). */
function SupabaseUpdates({ active }: { active: boolean }) {
  const { configured, profile } = useAuth();
  const { t } = useI18n();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Update | 'new' | null>(null);
  const editor = profile?.role === 'admin';
  const refresh = useCallback(() => {
    loadUpdates().then((f) => { setFeed(f); setError(null); }).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    if (!configured || !active) return;
    refresh();
    const stop = watchUpdates(refresh);
    const id = setInterval(refresh, FEED_REFRESH_MS);
    return () => { stop(); clearInterval(id); };
    // The feed changes for editors (drafts) when the account changes.
  }, [configured, active, refresh, profile?.id]);

  if (editing) {
    const u = editing === 'new' ? null : editing;
    return <Editor update={u} photo={u?.photo_path ? feed?.photos[u.photo_path] : undefined}
      onDone={() => { setEditing(null); refresh(); }} />;
  }
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">{t('updates.title')}</Text>
        <Text style={styles.muted}>{t('updates.subtitle')}</Text>
      </View>
      {editor && <Button label={t('updates.new')} icon="plus" onPress={() => setEditing('new')} />}
      {error && <Notice text={error} tone="error" />}
      {configured && !feed && !error && <SkeletonCards />}
      {feed && feed.list.length === 0 && <Notice text={t('updates.empty')} />}
      {(configured ? feedOrder(feed?.list ?? []) : [SAMPLE_UPDATE]).map((u) => (
        <UpdateCard key={u.id} update={u} editor={editor} onEdit={() => setEditing(u)}
          photo={u.photo_path && feed?.photos[u.photo_path] ? { uri: feed.photos[u.photo_path] } : u.sample ? SAMPLE_PHOTOS[u.title] : undefined} />
      ))}
      {!configured && <Text style={styles.caption}>{t('updates.notConnected')}</Text>}
    </ScrollView>
  );
}

/** The Bell Space server feed: published announcements for everyone. Staff post them on the website. */
function ServerUpdates({ active }: { active: boolean }) {
  const { t, phrase, lang } = useI18n();
  const [list, setList] = useState<ServerUpdate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sort, setSort] = useState<FeedSort>('newest');
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [kind, setKind] = useState<UpdateKind | 'all'>('all');
  // 0: every grade.
  const [grade, setGrade] = useState(0);
  // Type and grade filters fold away so the first announcement stays near the top.
  const [moreFilters, setMoreFilters] = useState(false);
  // The announcement shown in full (its title or "Read more" was tapped).
  const [openId, setOpenId] = useState<string | null>(null);
  // The PDF shown inside the app.
  const [pdf, setPdf] = useState<PdfFile | null>(null);
  const refresh = useCallback(() => {
    loadServerUpdates().then((l) => { setList(l); setError(null); }).catch((e) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    if (!active) return;
    refresh();
    const id = setInterval(refresh, FEED_REFRESH_MS);
    return () => clearInterval(id);
  }, [active, refresh]);
  useLive(active, (h) => { if (h.t === 'updates' || h.t === 'resync') refresh(); });
  const published = (list ?? []).filter((u) => u.status === 'published');
  const filters = feedFilters(published);
  // A filter for a section with no announcements left falls back to All.
  const current = filters.includes(filter) ? filter : 'all';
  const kinds = feedKinds(published, UPDATE_KINDS.map((k) => k.id));
  const currentKind = kinds.includes(kind as UpdateKind) ? kind : 'all';
  // Grade chips only when some announcement is for particular grades.
  const byGrade = published.some((u) => u.grades?.length);
  const shown = studentFeed(published, sort, current, undefined, { kind: currentKind, grade: byGrade ? grade : 0 }) as ServerUpdate[];
  // How many of the folded filters are in use (shown on the button, so a hidden filter is never a surprise).
  const activeExtra = Number(currentKind !== 'all') + Number(byGrade && grade > 0);
  // The version staff wrote in the student's language; any blank part shows the English.
  const inLang = (u: ServerUpdate) => ({ ...u, ...updateIn(u, lang) });
  const photoOf = (u: ServerUpdate) => (u.photo_url ? { uri: serverUrl(u.photo_url) } : u.sample ? SAMPLE_PHOTOS[u.title] : undefined);
  // If the open one is unpublished meanwhile, the feed shows again.
  const open = openId ? published.find((u) => u.id === openId) : undefined;
  return (
    <View style={styles.screen}>
      {open && (
        <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
          <View style={styles.editorHeader}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('updates.back')} onPress={() => setOpenId(null)} hitSlop={10}>
              <Icon name="back" color={colors.brand} size={24} />
            </Pressable>
            <Text style={styles.backText} onPress={() => setOpenId(null)}>{t('updates.title')}</Text>
          </View>
          <UpdateCard update={inLang(open)} editor={false} onEdit={() => {}} photo={photoOf(open)} fileUrl={serverUrl}
            onFile={(f) => openPdf(f, setPdf)} />
        </ScrollView>
      )}
      <PdfViewer file={pdf} onClose={() => setPdf(null)} />
      {/* The feed stays mounted under the full view, so going back keeps its scroll position. */}
      <ScrollView style={[styles.screen, open && styles.hidden]} contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header">{t('updates.title')}</Text>
          <Text style={styles.muted}>{t('updates.subtitle')}</Text>
        </View>
        {error && <Notice text={phrase(error)} tone="error" />}
        {!list && !error && <SkeletonCards />}
        {list && published.length === 0 && <Notice text={t('updates.empty')} />}
        {published.length > 0 && (
          <View style={styles.controls}>
            <Segmented label={t('updates.sortBy')} value={sort} onChange={setSort}
              options={[{ id: 'newest', label: t('updates.newest') }, { id: 'upcoming', label: t('updates.upcoming') }]} />
            {filters.length > 0 && (
              <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={t('updates.from')}>
                {filters.map((f) => <Chip key={f} label={sourceName(t, f)} selected={f === current} onPress={() => setFilter(f)} />)}
              </View>
            )}
            {(kinds.length > 0 || byGrade) && (
              <Pressable onPress={() => setMoreFilters((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: moreFilters }}
                hitSlop={8} style={({ pressed }) => [styles.moreFilters, pressed && styles.pressed]}>
                <Text style={styles.readMore}>
                  {t(moreFilters ? 'updates.fewerFilters' : 'updates.moreFilters')}
                  {activeExtra > 0 ? ` (${activeExtra})` : ''}
                </Text>
              </Pressable>
            )}
            {moreFilters && kinds.length > 0 && (
              <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={t('updates.typeFilter')}>
                {(['all', ...kinds] as const).map((k) => (
                  <Chip key={k} label={k === 'all' ? t('updates.allTypes') : t(`kind.${k}`)} selected={k === currentKind} onPress={() => setKind(k)} />
                ))}
              </View>
            )}
            {moreFilters && byGrade && (
              <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={t('updates.gradeFilter')}>
                {[0, ...GRADES].map((g) => (
                  <Chip key={g} label={g ? `${t('updates.grade')} ${g}` : t('updates.allGrades')} selected={g === grade} onPress={() => setGrade(g)} />
                ))}
              </View>
            )}
          </View>
        )}
        {published.length > 0 && shown.length === 0 && (
          <Notice text={t(sort === 'upcoming' ? 'updates.noUpcoming' : 'updates.noneHere')} />
        )}
        {shown.map((u) => (
          <UpdateCard key={u.id} update={inLang(u)} editor={false} onEdit={() => {}} photo={photoOf(u)}
            onOpen={() => setOpenId(u.id)} />
        ))}
      </ScrollView>
    </View>
  );
}

const UpdatesScreen = BACKEND === 'server' ? ServerUpdates : SupabaseUpdates;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: space.xl, paddingBottom: 48, gap: space.md },
  header: { gap: 4, marginBottom: space.xs },
  title: { ...type.screenTitle },
  muted: { ...type.bodyMuted },
  updateCard: { padding: 0, overflow: 'hidden', gap: 0 },
  photo: { width: '100%', aspectRatio: 16 / 9, backgroundColor: colors.surfaceMuted, borderRadius: radius.sm, overflow: 'hidden' },
  cardPhoto: { borderRadius: 0 },
  photoImage: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  updateBody: { padding: space.lg, gap: space.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  headline: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  headlineText: { flex: 1, gap: 4 },
  badge: {
    width: 54, minHeight: 58, borderRadius: radius.sm, backgroundColor: colors.brandSoft, alignItems: 'center',
    justifyContent: 'center', paddingVertical: 6,
  },
  badgeMonth: { fontSize: 12, fontWeight: '800', letterSpacing: 0.8, color: colors.brand },
  badgeDay: { fontSize: 24, fontWeight: '800', color: colors.text, lineHeight: 28 },
  updateTitle: { ...type.title, fontSize: 21, lineHeight: 26, letterSpacing: -0.3 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { fontSize: 15, color: colors.textMuted },
  text: { ...type.body },
  link: { color: colors.brand, textDecorationLine: 'underline' },
  readMore: { ...type.body, color: colors.brand, fontWeight: '600' },
  deadline: { color: colors.brand, fontWeight: '600' },
  moreFilters: { alignSelf: 'flex-start', paddingVertical: 2 },
  source: { ...type.caption, color: colors.brand, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  pressed: { opacity: 0.6 },
  hidden: { display: 'none' },
  backText: { ...type.body, color: colors.brand, fontWeight: '600' },
  controls: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  caption: { ...type.caption },
  label: { ...type.label },
  group: { gap: space.sm },
  editorHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  twoUp: { flexDirection: 'row', gap: space.md },
  half: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});

export default memo(UpdatesScreen);
