import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useGlobalSearchParams, useSegments } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { useLocaleStore } from '@/lib/i18n';
import { optionsForCities, useHomeCityStore } from '@/store/homeCity';
import { track } from '@/lib/track';
import { useModeStore } from '@/store/mode';

/** Na zo lang op de achtergrond telt terugkomen als een nieuwe sessie. */
const SESSION_GAP_MS = 30 * 60 * 1000;

/**
 * `session`-event bij openen (en terugkomen na 30 min): met welke
 * instellingen mensen de app gebruiken. Taal, gekozen of automatisch,
 * nacht/dag, toestel, versies en of meldingen aan staan.
 */
async function trackSession() {
  const { locale, preference } = useLocaleStore.getState();
  let push = 'unknown';
  try {
    push = (await Notifications.getPermissionsAsync()).status;
  } catch {
    // geen push-module: laat 'unknown' staan
  }
  track('session', {
    lang: locale,
    lang_pref: preference,
    mode: useModeStore.getState().mode,
    city: optionsForCities(useHomeCityStore.getState().cities).join(',') || 'alle',
    platform: Platform.OS,
    os: String(Platform.Version),
    app: Constants.expoConfig?.version ?? '?',
    ota: Updates.updateId?.slice(0, 8) ?? 'embedded',
    push,
  });
}

/**
 * Eén `screen`-event per schermwissel. De route is het patroon
 * (`event/[id]`, `(tabs)/agenda`), niet het pad, zodat alle events op
 * één regel tellen; het id gaat apart mee.
 */
export function ScreenTracker() {
  const segments = useSegments();
  const { id } = useGlobalSearchParams<{ id?: string }>();
  const route = segments.join('/') || 'index';

  useEffect(() => {
    track('screen', typeof id === 'string' ? { route, id } : { route });
  }, [route, id]);

  useEffect(() => {
    void trackSession();
    let leftAt = 0;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') leftAt = Date.now();
      else if (leftAt && Date.now() - leftAt > SESSION_GAP_MS) void trackSession();
    });
    return () => sub.remove();
  }, []);

  return null;
}
