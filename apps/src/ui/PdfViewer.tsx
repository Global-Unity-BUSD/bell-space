import { useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { serverUrl } from '../backend/server/client';
import { useI18n } from '../i18n';
import { Button } from './controls';
import Icon from './Icon';
import { colors, space, type } from './theme';

// An announcement's PDF, shown inside the app. No sign-in: published files are public.
// iPhone's WebView shows PDFs itself; Android's cannot, so it opens the server's small
// pdf.js page (web/pdf-viewer.html). The viewer stays on the Bell Space server: any
// other address (a link inside the PDF) opens in the phone's browser instead.
// The app's web build has no WebView, so there the file opens in a new browser tab.

export type PdfFile = { name: string; path: string };

const pageFor = (path: string) =>
  serverUrl(Platform.OS === 'android' ? `/pdf-viewer.html?file=${encodeURIComponent(path)}` : path);

export function openPdf(file: PdfFile, show: (f: PdfFile) => void) {
  if (Platform.OS === 'web') Linking.openURL(serverUrl(file.path)).catch(() => {});
  else show(file);
}

export default function PdfViewer({ file, onClose }: { file: PdfFile | null; onClose: () => void }) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading');
  const close = () => { setState('loading'); onClose(); };
  const openOutside = () => { if (file) Linking.openURL(serverUrl(file.path)).catch(() => {}); };
  // Stay on the server; send anything else (links inside the PDF) to the browser.
  const keepInside = (req: WebViewNavigation) => {
    if (req.url.startsWith(serverUrl('/')) || req.url === 'about:blank') return true;
    Linking.openURL(req.url).catch(() => {});
    return false;
  };
  return (
    <Modal visible={file !== null} animationType="slide" presentationStyle="fullScreen" onRequestClose={close}>
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('updates.closeFile')}
            style={styles.close}>
            <Icon name="close" color={colors.brand} size={22} />
          </Pressable>
          <Text style={styles.title} numberOfLines={2}>{file?.name}</Text>
        </View>
        <View style={styles.body}>
          {file && state !== 'failed' && (
            <WebView source={{ uri: pageFor(file.path) }} style={styles.web}
              originWhitelist={['http://*', 'https://*']} onShouldStartLoadWithRequest={keepInside}
              javaScriptEnabled={Platform.OS === 'android'} allowFileAccess={false} setSupportMultipleWindows={false}
              // iPhone: loaded means shown. Android: the viewer page says when the PDF is drawn.
              onLoadEnd={() => { if (Platform.OS !== 'android') setState((s) => (s === 'loading' ? 'shown' : s)); }}
              onMessage={(e) => setState(e.nativeEvent.data === 'loaded' ? 'shown' : 'failed')}
              onError={() => setState('failed')} onHttpError={() => setState('failed')} />
          )}
          {state === 'loading' && (
            <View style={styles.cover} pointerEvents="none">
              <ActivityIndicator color={colors.brand} size="large" />
              <Text style={styles.note}>{t('updates.fileLoading')}</Text>
            </View>
          )}
          {state === 'failed' && (
            <View style={styles.failed}>
              <Text style={styles.note}>{t('updates.fileFailed')}</Text>
              <Button label={t('updates.openInBrowser')} kind="secondary" onPress={openOutside} />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.surface,
  },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  title: { ...type.body, fontWeight: '600', flex: 1 },
  body: { flex: 1 },
  web: { flex: 1, backgroundColor: colors.canvas },
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: space.md },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: space.xl },
  note: { ...type.bodyMuted, textAlign: 'center' },
});
