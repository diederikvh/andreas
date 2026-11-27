/**
 * Wat mensen in de app doen, naar onze eigen API (`POST /track`, tabel
 * `app_events`). Geen analytics-SaaS. Events gaan gebundeld: elke 15 s,
 * bij 20 stuks, of als de app naar de achtergrond gaat.
 *
 * ponytail: wachtrij leeft alleen in het geheugen; wat er bij een harde
 * kill nog in zit is weg. Prima voor tellingen; AsyncStorage pas als dat
 * merkbaar gaten geeft.
 */
import { AppState } from 'react-native';

import { postTrack, type TrackEvent } from './api';

const FLUSH_MS = 15_000;
const MAX_BATCH = 20;
const MAX_QUEUE = 200;

let queue: TrackEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let sending = false;

async function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (sending || queue.length === 0) return;
  sending = true;
  const batch = queue.slice(0, 50);
  try {
    await postTrack(batch);
    queue = queue.slice(batch.length);
  } catch {
    // Offline of serverfout: bewaren voor de volgende keer, begrensd.
    queue = queue.slice(-MAX_QUEUE);
  } finally {
    sending = false;
  }
}

export function track(name: string, props?: TrackEvent['props']) {
  queue.push({ name, props, at: new Date().toISOString() });
  if (queue.length >= MAX_BATCH) void flush();
  else if (!timer) timer = setTimeout(() => void flush(), FLUSH_MS);
}

AppState.addEventListener('change', (s) => {
  if (s !== 'active') void flush();
});
