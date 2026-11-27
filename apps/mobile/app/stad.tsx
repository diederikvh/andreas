import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader, HEADER_HEIGHT } from '@/components/AppHeader';
import { softTap } from '@/lib/haptics';
import { useT } from '@/lib/i18n';
import { track } from '@/lib/track';
import {
  HOME_CITY_OPTIONS,
  citiesForOptions,
  optionsForCities,
  useHomeCities,
  useHomeCityStore,
} from '@/store/homeCity';
import { useMode, useRoles } from '@/store/mode';
import { fontFamily, palette } from '@/theme/tokens';

/** Jouw stad wisselen, buiten de onboarding om. Geen keuze = alle steden. */
export default function StadScreen() {
  const roles = useRoles();
  const insets = useSafeAreaInsets();
  const t = useT();
  const isNacht = useMode() === 'nacht';
  const keys = optionsForCities(useHomeCities());

  const set = (next: string[]) => {
    softTap();
    useHomeCityStore.getState().setCities(citiesForOptions(next));
    track('city_changed', { cities: next.join(',') || 'alle' });
  };

  const chip = (label: string, on: boolean, onPress: () => void, key: string) => (
    <Pressable
      key={key}
      onPress={onPress}
      style={[
        styles.chip,
        { backgroundColor: on ? `${roles.accent}26` : roles.bgLift, borderColor: on ? roles.accent : 'transparent' },
      ]}
    >
      <Text style={[styles.chipLabel, { color: roles.fg }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.root, { backgroundColor: roles.bg }]}>
      <ScrollView contentContainerStyle={{ paddingTop: insets.top + HEADER_HEIGHT + 8, paddingHorizontal: 22 }}>
        <Text style={[styles.lead, { color: roles.fgRead }]}>
          {t(
            'Avond, Nieuw en de suggesties laten alleen zien wat in deze steden speelt.',
            'Tonight, New and suggestions only show what’s on in these cities.'
          )}
        </Text>
        <View style={styles.chips}>
          {chip(t('Alle steden', 'All cities'), keys.length === 0, () => set([]), 'alle')}
          {HOME_CITY_OPTIONS.map((o) => {
            const on = keys.includes(o.key);
            return chip(o.label, on, () => set(on ? keys.filter((k) => k !== o.key) : [...keys, o.key]), o.key);
          })}
        </View>
      </ScrollView>
      <AppHeader
        title={t('Jouw stad', 'Your city')}
        hideAvatar
        rightSlot={
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            style={[styles.closeBtn, { backgroundColor: isNacht ? palette.noir2 : palette.paper2 }]}
          >
            <Ionicons name="close" size={20} color={roles.fg} />
          </Pressable>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  lead: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 23, marginBottom: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1 },
  chipLabel: { fontFamily: fontFamily.bold, fontSize: 15, letterSpacing: -0.2 },
  closeBtn: { width: 36, height: 36, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
});
