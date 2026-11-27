/**
 * De enige in-process planner van de API.
 *
 * Geen cron-dependency: één timer die zichzelf steeds opnieuw zet op het
 * eerstvolgende tijdstip. Dat rekent per keer uit hoe laat het in
 * Amsterdam is, dus de zomertijd-sprong lost zichzelf op — een vaste
 * interval van 24 uur zou twee keer per jaar een uur verschuiven.
 *
 * **Vereist `min_machines_running = 1` in fly.toml.** Met autostop op
 * nul slaapt de machine tussen requests en gaat er dus niets af. Dat is
 * ook waarom de scrapers extern getriggerd worden; deze taak draait
 * bewust wél intern, zodat een push niet afhangt van een tweede systeem.
 */
import { sql } from 'drizzle-orm';

import { db } from '../db/index.js';
import { sendDailyNewPush } from './daily-new-push.js';
import { linkSubmissionsToEvents } from './linkSubmissions.js';
import { runReminders, sendDueReminders } from './reminders.js';

/** Lokale tijd waarop de aanwinsten-push de deur uit gaat. */
const PUSH_HOUR = 10;
const TZ = 'Europe/Amsterdam';

/** Het huidige uur in Amsterdam, ongeacht de tijdzone van de server. */
function amsterdamParts(at: Date): { hour: number; minute: number } {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const [h, m] = fmt.format(at).split(':');
  return { hour: Number(h), minute: Number(m) };
}

/**
 * Milliseconden tot het eerstvolgende `PUSH_HOUR:00` in Amsterdam.
 *
 * Werkt door vooruit te tellen in stappen van een minuut in plaats van
 * met een datum-berekening: simpel, en het kan niet misgaan rond de
 * klokwissel omdat elke stap opnieuw naar de lokale tijd kijkt. Het is
 * hooguit 1440 iteraties, één keer per dag.
 */
function msUntilNextRun(from: Date): number {
  const step = 60_000;
  for (let i = 1; i <= 24 * 60; i++) {
    const at = new Date(from.getTime() + i * step);
    const { hour, minute } = amsterdamParts(at);
    if (hour === PUSH_HOUR && minute === 0) return i * step;
  }
  // Onbereikbaar, maar beter een dag wachten dan een strakke lus.
  return 24 * 60 * step;
}

/**
 * Hoe vaak we naar rijpe herinneringen kijken.
 *
 * De aanwinsten-push is één keer per dag op een vast uur; herinneringen
 * vertrekken op willekeurige momenten, dus die hebben hun eigen tik. Vijf
 * minuten is fijn genoeg: "vanavond om 20:30" komt drie uur van tevoren,
 * en of dat nou 17:30 of 17:34 is merkt niemand. Elke minuut kijken zou
 * de database twaalf keer zo vaak voor niets aanspreken.
 */
const REMINDER_TICK_MS = 5 * 60_000;

export function startScheduler(): void {
  // Eigen lus, los van de dagelijkse push: die twee mogen elkaar niet
  // ophouden. Een trage aanwinsten-push zou anders de herinneringen van
  // dat uur meeslepen.
  const tickReminders = async () => {
    try {
      const { added, sent } = await runReminders();
      if (added > 0 || sent.length > 0) {
        console.log(
          `[reminders] ${added} klaargezet, ${sent.length} verstuurd`
        );
      }
    } catch (err) {
      console.error('[reminders] tik mislukt', err);
    }
  };
  setInterval(() => void tickReminders(), REMINDER_TICK_MS).unref?.();
  void tickReminders();

  const schedule = () => {
    const delay = msUntilNextRun(new Date());
    setTimeout(() => {
      void run().finally(schedule);
    }, delay).unref?.();
    const at = new Date(Date.now() + delay).toISOString();
    console.log(`[scheduler] volgende aanwinsten-push om ${at}`);
  };

  const run = async () => {
    // App-events ouder dan 12 maanden weg; zo staat het in de privacyverklaring.
    try {
      await db.execute(sql`DELETE FROM app_events WHERE created_at < NOW() - INTERVAL '12 months'`);
    } catch (err) {
      console.error('[scheduler] app_events opruimen mislukt', err);
    }

    // Eerst koppelen, dan pas de push: een aanmelding die vandaag een echt
    // event is geworden hoort in die melding thuis als het echte event, niet
    // als losse kaart.
    try {
      const linked = await linkSubmissionsToEvents();
      if (linked.length > 0) {
        console.log(
          `[scheduler] ${linked.length} aanmelding(en) gekoppeld: ` +
            linked.map((l) => `${l.title ?? l.id} → ${l.eventId}`).join(', ')
        );
      }
    } catch (err) {
      console.error('[scheduler] koppelen mislukt', err);
    }

    try {
      // Eén push om 10:00, niet twee. Eerst wie er aanwinsten heeft (zonder
      // te sturen), dan het nieuws van artiesten en meldingen met dat aantal
      // erbij, en pas dan de aanwinsten-push voor wie geen nieuws had.
      const planned = await sendDailyNewPush({ dryRun: true });
      const newCounts = new Map(planned.counts.map((c) => [c.userId, c.newCount]));
      const sent = await sendDueReminders({ morning: { newCounts } });
      const alreadyTold = new Set(
        sent.filter((r) => (r.kind === 'artiest' || r.kind === 'regel') && newCounts.has(r.userId)).map((r) => r.userId)
      );
      const result = await sendDailyNewPush({ alreadyTold });
      console.log(
        `[scheduler] ochtend: ${alreadyTold.size} samen met nieuws, ${result.sent - alreadyTold.size} alleen aanwinsten`
      );
    } catch (err) {
      // Nooit doorgooien: een mislukte push mag de planner niet stoppen,
      // anders is één storing genoeg om 'm tot de volgende deploy stil te
      // leggen. De job is idempotent per dag, dus morgen weer.
      console.error('[scheduler] aanwinsten-push mislukt', err);
    }
  };

  schedule();
}
