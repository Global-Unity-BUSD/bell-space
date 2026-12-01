import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useI18n, type Key } from '../i18n';
import Icon, { type IconName } from './Icon';
import { colors } from './theme';

export type TabId = 'updates' | 'navigation' | 'chat' | 'qa' | 'settings';
export const TABS: { id: TabId; label: Key; icon: IconName }[] = [
  { id: 'updates', label: 'tabs.updates', icon: 'updates' },
  { id: 'navigation', label: 'tabs.navigation', icon: 'navigation' },
  { id: 'chat', label: 'tabs.chat', icon: 'chat' },
  { id: 'qa', label: 'tabs.qa', icon: 'qa' },
  { id: 'settings', label: 'tabs.settings', icon: 'settings' },
];

export default function TabBar({ active, onChange }: { active: TabId; onChange: (tab: TabId) => void }) {
  const insets = useSafeAreaInsets();
  const { t } = useI18n();
  return (
    <View accessibilityRole="tablist" style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {TABS.map((tab) => {
        const selected = tab.id === active;
        const color = selected ? colors.brand : colors.textMuted;
        const label = t(tab.label);
        return (
          <Pressable key={tab.id} accessibilityRole="tab" accessibilityState={{ selected }}
            // Switch on finger-down for instant feedback; onPress covers screen
            // readers, which activate without a press-in.
            accessibilityLabel={label} onPressIn={() => onChange(tab.id)} onPress={() => onChange(tab.id)}
            style={({ pressed }) => [styles.tab, pressed && styles.pressed]}>
            <View style={[styles.iconWrap, selected && styles.iconWrapSelected]}>
              <Icon name={tab.icon} color={color} size={24} strokeWidth={selected ? 2.2 : 1.8} />
            </View>
            {/* Long words (Ընտրանքներ, Announcements) get a smaller size so the whole word always fits the tab. */}
            <Text style={[styles.label, label.length > 9 && styles.longLabel, label.length > 12 && styles.longerLabel, { color },
              selected && styles.selectedLabel]}
              numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row', backgroundColor: colors.surface, paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
  },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 50, gap: 2 },
  pressed: { opacity: 0.6 },
  // The selected highlight is a pill with fully round ends.
  iconWrap: { width: 56, height: 32, borderRadius: 16, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  iconWrapSelected: { backgroundColor: colors.brandSoft },
  label: { fontSize: 11.5, fontWeight: '500' },
  longLabel: { fontSize: 10.5 },
  longerLabel: { fontSize: 9.5, letterSpacing: -0.2 },
  selectedLabel: { fontWeight: '700' },
});
