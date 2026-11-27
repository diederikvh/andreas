import { useGlobalSearchParams, useSegments } from 'expo-router';
import { useEffect } from 'react';

import { track } from '@/lib/track';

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

  return null;
}
