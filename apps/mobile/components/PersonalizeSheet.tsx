import { Ionicons } from '@expo/vector-icons';
import { router, useGlobalSearchParams, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Modal, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { softTap } from '@/lib/haptics';
import { useT } from '@/lib/i18n';
import { track } from '@/lib/track';
import { useHomeCityStore } from '@/store/homeCity';
import { useHasOnboarded, useRoles } from '@/store/mode';
import { fontFamily } from '@/theme/tokens';

/**
 * Voor wie de app al had vóór de onboarding met stad en smaak: een sheet
 * van onder, één keer, met één knop naar die onboarding. Iedereen krijgt
 * 'm, ook wie al volgt: de stadkeuze en de artiesten zijn nieuw, en wat je
 * al volgt staat in de onboarding gewoon als "volg je al".
 *
 * Eén keer betekent één keer: wegslepen of ernaast tikken telt ook als
 * "gezien". Geen kruisje: het greepje zegt al dat je 'm weg kan slepen.
 */
export function PersonalizeSheet() {
  const roles = useRoles();
  const insets = useSafeAreaInsets();
  const t = useT();
  const hasOnboarded = useHasOnboarded();
  const offered = useHomeCityStore((s) => s.personalizeOffered);
  const segments = useSegments();
  const onHome = segments[segments.length - 1] === 'avond';
  // Alleen in de dev-build: `andreas://avond?personalize=1` toont 'm
  // altijd, om het sheet te kunnen bekijken met een account dat al volgt.
  const { personalize } = useGlobalSearchParams<{ personalize?: string }>();
  const forced = __DEV__ && personalize === '1' && onHome;
  const eligible = onHome && hasOnboarded && !offered;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (forced) {
      setOpen(true);
      return;
    }
    if (!onHome) setOpen(false);
    if (!eligible) return;
    // Even laten landen op de homepage, dan pas omhoog. Pas als de opslag
    // geladen is: anders denkt een verse start dat je 'm nooit zag.
    const id = setTimeout(() => {
      const store = useHomeCityStore;
      if (!store.persist.hasHydrated() || store.getState().personalizeOffered) return;
      setOpen(true);
      track('personalize_sheet', { action: 'view' });
    }, 1200);
    return () => clearTimeout(id);
  }, [forced, eligible, onHome]);

  const close = (action: 'start' | 'close') => {
    softTap();
    useHomeCityStore.getState().markPersonalizeOffered();
    track('personalize_sheet', { action });
    setOpen(false);
    if (action === 'start') router.push('/onboarding' as never);
  };

  // Naar beneden slepen sluit; een klein stukje veert terug.
  const dragY = useRef(new Animated.Value(0)).current;
  const pan = useRef(
    PanResponder.create({
      // Meteen claimen op de kaart zelf (de knop vangt z'n eigen tik nog
      // steeds), en een sleep die op de knop begint ook overnemen.
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: (_, g) => g.dy > 6,
      onPanResponderMove: (_, g) => dragY.setValue(Math.max(0, g.dy)),
      onPanResponderRelease: (_, g) => {
        if (g.dy > 120 || g.vy > 1) close('close');
        else Animated.spring(dragY, { toValue: 0, useNativeDriver: true }).start();
      },
    })
  ).current;
  useEffect(() => {
    if (open) dragY.setValue(0);
  }, [open, dragY]);

  if (!open) return null;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => close('close')}>
      <Pressable style={styles.backdrop} onPress={() => close('close')} />
      <Animated.View
        {...pan.panHandlers}
        style={[
          styles.sheet,
          { backgroundColor: roles.bgLift, paddingBottom: Math.max(insets.bottom + 12, 28), transform: [{ translateY: dragY }] },
        ]}
      >
        <View style={[styles.grabber, { backgroundColor: roles.bgChip }]} />
        <View style={styles.icons}>
          {(['location-outline', 'business-outline', 'musical-notes-outline'] as const).map((name) => (
            <View key={name} style={[styles.iconTile, { backgroundColor: `${roles.accent}26` }]}>
              <Ionicons name={name} size={24} color={roles.accent} />
            </View>
          ))}
        </View>
        <Text style={[styles.title, { color: roles.fg }]}>{t('Personaliseer je Andreas', 'Personalise your Andreas')}</Text>
        <Pressable onPress={() => close('start')} style={[styles.primary, { backgroundColor: roles.accent }]}>
          <Text style={[styles.primaryLabel, { color: roles.onAccent }]}>{t('Begin', 'Start')}</Text>
        </Pressable>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 22,
    paddingTop: 10,
    alignItems: 'center',
  },
  grabber: { width: 40, height: 5, borderRadius: 3, marginBottom: 18 },
  icons: { flexDirection: 'row', gap: 12, marginTop: 8, marginBottom: 20 },
  iconTile: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  title: {
    fontFamily: fontFamily.displayBold,
    fontSize: 28,
    letterSpacing: -0.56,
    lineHeight: 32,
    textAlign: 'center',
    marginBottom: 24,
  },
  primary: { alignSelf: 'stretch', paddingVertical: 15, borderRadius: 12, alignItems: 'center' },
  primaryLabel: { fontFamily: fontFamily.bold, fontSize: 16, letterSpacing: -0.3 },
});
