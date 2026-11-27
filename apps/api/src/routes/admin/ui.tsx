import { randomBytes } from 'node:crypto';
import { and, asc, count, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';

import { db, schema } from '../../db/index.js';
import {
  checkPassword,
  clearSessionCookie,
  isAuthedByCookie,
  requireAdminCookie,
  setSessionCookie,
} from './auth.js';
import {
  Layout,
  PublishedPill,
  fmtDate,
  fromDateTimeLocal,
  toDateTimeLocal,
} from './layout.js';
import { GENRES } from '../../alerts/genres.js';
import { linkEventArtists } from '../../jobs/eventArtists.js';
import { ensureArtistByName } from '../artist-follows.js';
import { generateCaption } from '../../social/caption.js';
import { runGenerate, runPublish } from './social.js';
import { publishReel } from '../../social/publisher.js';
import { renderVideo } from '../../social/render-video.js';
import {
  fetchPublishStatus as fetchTikTokStatus,
  getTikTokConnection,
  publishTikTokInbox,
  publishTikTokPhotos,
} from '../../social/tiktok.js';
import {
  sendDailyNewPush,
  sendNewPushToUserIds,
} from '../../jobs/daily-new-push.js';
import {
  applyBlockedTerms,
  listBlockedTerms,
  normalizeTerm,
} from '../../jobs/blockedTerms.js';
import { uploadToBunny } from '../../storage/bunny.js';
import {
  THEMES,
  getThemeByKey,
  getThemeForDate,
  type Theme,
} from '../../social/themes.js';

function shortId(): string {
  return randomBytes(5).toString('hex');
}

const CATEGORIES = ['Muziek', 'Theater', 'Literatuur', 'Film', 'Kunst', 'Lezing', 'Activiteit'] as const;
type Category = (typeof CATEGORIES)[number];

const VENUE_TYPES = [
  'galerie',
  'museum',
  'podium',
  'club',
  'film',
  'ruimte',
  'boekhandel-cafe',
] as const;
type VenueType = (typeof VENUE_TYPES)[number];

const DAY_NIGHT = ['day', 'night', 'both'] as const;
type DayNight = (typeof DAY_NIGHT)[number];

const CITIES = [
  'amsterdam',
  'amstelveen',
  'diemen',
  'zaandam',
  'haarlem',
  'utrecht',
  'rotterdam',
  'den-haag',
  'eindhoven',
  'tilburg',
  'nijmegen',
  'groningen',
  'antwerpen',
] as const;
type City = (typeof CITIES)[number];

/** Stadsdelen bínnen een stad. De buitengemeenten die hier tot
    migratie 0058 in stonden zijn nu een `City`. */
const WIJKEN = [
  'centrum',
  'noord',
  'oost',
  'west',
  'zuid',
  'zuidoost',
  'nieuw-west',
] as const;
type Wijk = (typeof WIJKEN)[number];

const SCENES = ['mainstream', 'alternatief', 'underground', 'fringe'] as const;
type Scene = (typeof SCENES)[number];

const CAPACITIES = ['klein', 'middel', 'groot', 'xl'] as const;
type Capacity = (typeof CAPACITIES)[number];

function parseEnumField<T extends string>(
  list: readonly T[],
  value: string | undefined
): T | null {
  if (!value) return null;
  return (list as readonly string[]).includes(value) ? (value as T) : null;
}

function parseTagsField(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function normalizeInstagram(value: string): string {
  return value
    .trim()
    .replace(/^@+/, '')
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
    .replace(/\/.*$/, '')
    .trim();
}

/**
 * Image-URL veld met file-picker + auto-upload. File-select stuurt het
 * bestand naar /admin/api/uploads (cookie-auth) en zet de CDN-URL in
 * het verborgen url-veld + preview. Vergeet niet daarna op `Opslaan`
 * te klikken om het record te updaten.
 */
function ImageUrlField({
  name,
  kind,
  currentUrl,
}: {
  name: string;
  kind: 'venues' | 'events' | 'series';
  currentUrl: string;
}) {
  const id = `img-${name}-${Math.random().toString(36).slice(2, 8)}`;
  const script = `
(function () {
  const file = document.getElementById('${id}-file');
  const url = document.getElementById('${id}-url');
  const preview = document.getElementById('${id}-preview');
  const status = document.getElementById('${id}-status');
  file.addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    status.textContent = 'Uploaden…';
    status.style.color = '';
    const fd = new FormData();
    fd.append('file', f);
    fd.append('kind', '${kind}');
    try {
      const r = await fetch('/admin/api/uploads', { method: 'POST', body: fd, credentials: 'same-origin' });
      if (!r.ok) {
        const err = await r.json().catch(() => ({}));
        throw new Error(err.error || ('HTTP ' + r.status));
      }
      const data = await r.json();
      url.value = data.url;
      if (preview) {
        preview.src = data.url;
        preview.style.display = 'block';
      }
      status.textContent = '✓ Geüpload — klik op Opslaan om vast te zetten';
      status.style.color = '#9fe88a';
    } catch (err) {
      status.textContent = '✗ Upload mislukt: ' + err.message;
      status.style.color = '#f3b6b6';
    }
  });
})();
`;
  return (
    <div style="margin-bottom:1rem;">
      <label style="margin-bottom:0.25rem;display:block;">Afbeelding</label>
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:8px;">
        <img
          id={`${id}-preview`}
          src={currentUrl || ''}
          alt=""
          style={`width:96px;height:64px;object-fit:cover;border-radius:6px;background:var(--pico-card-background-color);${currentUrl ? '' : 'display:none;'}`}
        />
        <div style="flex:1;">
          <input
            type="file"
            id={`${id}-file`}
            accept="image/*"
            style="display:block;font-size:13px;"
          />
          <div
            id={`${id}-status`}
            style="font-size:11px;opacity:0.75;margin-top:4px;min-height:14px;"
          ></div>
        </div>
      </div>
      <input
        type="url"
        id={`${id}-url`}
        name={name}
        value={currentUrl}
        placeholder="https://… (of upload hierboven)"
        style="font-size:12px;"
      />
      <script dangerouslySetInnerHTML={{ __html: script }} />
    </div>
  );
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function parseCategoriesField(value: string | undefined): Category[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is Category => (CATEGORIES as readonly string[]).includes(s));
}

export const adminUi = new Hono();

// ─── Login / logout ─────────────────────────────────────────────────────

adminUi.get('/login', (c) => {
  if (isAuthedByCookie(c)) return c.redirect('/admin');
  const error = c.req.query('error');
  return c.html(
    <Layout title="Inloggen">
      <article style="max-width:380px;margin:3rem auto;">
        <h2>Andreas admin</h2>
        <p>Voer je wachtwoord in.</p>
        {error && (
          <p style="color:#f3b6b6;font-size:13px;">Wachtwoord onjuist.</p>
        )}
        <form method="post" action="/admin/login">
          <input
            type="password"
            name="password"
            autoFocus
            required
            placeholder="wachtwoord"
            autoComplete="current-password"
          />
          <button type="submit">Inloggen</button>
        </form>
      </article>
    </Layout>
  );
});

adminUi.post('/login', async (c) => {
  const form = await c.req.parseBody();
  const password = String(form.password ?? '');
  if (!checkPassword(password)) {
    return c.redirect('/admin/login?error=1');
  }
  setSessionCookie(c);
  return c.redirect('/admin');
});

adminUi.post('/logout', (c) => {
  clearSessionCookie(c);
  return c.redirect('/admin/login');
});

// ─── Auth gate voor alles wat hierna komt ───────────────────────────────

adminUi.use('*', requireAdminCookie);

// ─── Dashboard ──────────────────────────────────────────────────────────

adminUi.get('/', async (c) => {
  const now = new Date();
  const [eventsTotal] = await db
    .select({ n: count() })
    .from(schema.events);
  const [eventsLive] = await db
    .select({ n: count() })
    .from(schema.events)
    .where(eq(schema.events.published, true));
  // "Komend" telt distinct events met minstens één toekomstige (of nog
  // lopende, voor exhibitions) occurrence. Eén event met 100 voorstellingen
  // telt als 1.
  const upcomingDistinct = await db
    .selectDistinct({ id: schema.events.id })
    .from(schema.events)
    .innerJoin(
      schema.occurrences,
      eq(schema.occurrences.eventId, schema.events.id)
    )
    .where(
      and(
        eq(schema.events.published, true),
        sql`COALESCE(${schema.occurrences.endsAt}, ${schema.occurrences.startsAt}) >= ${now}`,
        sql`${schema.occurrences.status} <> 'cancelled'`
      )
    );
  const eventsUpcoming = { n: upcomingDistinct.length };
  const [venuesTotal] = await db
    .select({ n: count() })
    .from(schema.venues);
  const [seriesTotal] = await db
    .select({ n: count() })
    .from(schema.series);
  const [savesTotal] = await db
    .select({ n: count() })
    .from(schema.saves);
  const [usersTotal] = await db
    .select({ n: count() })
    .from(schema.users);

  // Uitkomst van een handmatige trigger, teruggegeven via de redirect.
  const pushParam = c.req.query('push');
  const pushResult = (() => {
    if (!pushParam) return null;
    // `people` en niet `sent`: bij een droge run is er per definitie
    // niks verstuurd, maar wil je juist weten hoeveel mensen 'm zouden
    // krijgen.
    const people = Number(c.req.query('people') ?? 0);
    const min = Number(c.req.query('min') ?? 0);
    const max = Number(c.req.query('max') ?? 0);
    return {
      dryRun: pushParam === 'dry',
      people,
      range:
        people === 0
          ? ''
          : min === max
            ? `${min} nieuwe aanwinsten per persoon`
            : `${min} tot ${max} nieuwe aanwinsten per persoon`,
    };
  })();

  return c.html(
    <Layout title="Overzicht" active="home">
      <h2>Overzicht</h2>
      <div class="grid-3">
        <div class="stat">
          <small>Events</small>
          <strong>{eventsUpcoming.n}</strong>
          <span style="font-size:12px;opacity:0.7;">
            komend · {eventsLive.n} live · {eventsTotal.n} totaal
          </span>
        </div>
        <div class="stat">
          <small>Venues</small>
          <strong>{venuesTotal.n}</strong>
        </div>
        <div class="stat">
          <small>Series</small>
          <strong>{seriesTotal.n}</strong>
        </div>
        <div class="stat">
          <small>Users</small>
          <strong>{usersTotal.n}</strong>
        </div>
        <div class="stat">
          <small>Saves</small>
          <strong>{savesTotal.n}</strong>
        </div>
      </div>

      <h3 style="margin-top:32px;">Dagelijkse aanwinsten-push</h3>
      <p style="opacity:0.7;font-size:14px;margin-top:-8px;">
        Gaat elke ochtend om 10:00 automatisch. Alleen naar wie de app
        vandaag nog niet open had én voor wie er iets nieuws klaarstaat;
        één keer per dag per persoon. Droog draaien telt wie 'm zou
        krijgen zonder iets te versturen.
      </p>
      {pushResult ? (
        <article style="padding:12px 16px;">
          <strong>
            {pushResult.people === 0
              ? 'Niemand komt in aanmerking'
              : pushResult.dryRun
                ? `Droog: ${pushResult.people} zouden er één krijgen`
                : `Verstuurd naar ${pushResult.people}`}
          </strong>
          <div style="font-size:13px;opacity:0.75;margin-top:6px;">
            {pushResult.people === 0
              ? 'Er staat voor niemand iets nieuws klaar, of iedereen had de app vandaag al open.'
              : pushResult.range}
          </div>
        </article>
      ) : null}
      <div style="display:flex;gap:10px;">
        <form method="post" action="/admin/push/daily-new?dry=1">
          <button class="secondary" type="submit">
            Droog draaien
          </button>
        </form>
        <form
          method="post"
          action="/admin/push/daily-new"
          onsubmit="return confirm('Nu echt versturen naar iedereen die in aanmerking komt?')"
        >
          <button type="submit">Nu versturen</button>
        </form>
      </div>
    </Layout>
  );
});

/**
 * Handmatige trigger vanuit het dashboard. Dezelfde job als de planner
 * om 10:00 draait, dus dit is ook de manier om 'm na een storing alsnog
 * de deur uit te krijgen — `lastDailyPushAt` voorkomt dubbel verzenden.
 *
 * Het resultaat komt via een redirect terug als query-params in plaats
 * van een eigen resultaatpagina: dan blijf je op het dashboard en is een
 * refresh geen tweede verzending.
 */
adminUi.post('/push/daily-new', async (c) => {
  const dryRun = c.req.query('dry') === '1';
  const result = await sendDailyNewPush({ dryRun });
  // Alleen de samenvatting mee, niet elke telling: met duizend
  // gebruikers zou de URL kilobytes lang worden en afkappen.
  const counts = result.counts.map((x) => x.newCount);
  const qs = new URLSearchParams({
    push: dryRun ? 'dry' : 'sent',
    people: String(counts.length),
    min: String(counts.length ? Math.min(...counts) : 0),
    max: String(counts.length ? Math.max(...counts) : 0),
  });
  // Zonder slash: `/admin/` bestaat niet als route en geeft 404.
  return c.redirect(`/admin?${qs.toString()}`);
});

// ─── Events ─────────────────────────────────────────────────────────────

adminUi.get('/events', async (c) => {
  const filter = c.req.query('filter') ?? 'upcoming'; // upcoming | all | unpublished

  // We laden alle events die aan het filter voldoen, plus per event de
  // eerstvolgende occurrence. Voor 'upcoming' filteren we events die
  // geen toekomstige occurrence hebben weg.
  const conditions = [];
  if (filter === 'unpublished') {
    conditions.push(eq(schema.events.published, false));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const eventRows = await db
    .select({
      id: schema.events.id,
      title: schema.events.title,
      kind: schema.events.kind,
      category: schema.events.category,
      featured: schema.events.featured,
      published: schema.events.published,
      venueName: schema.venues.name,
      venueSlug: schema.venues.slug,
    })
    .from(schema.events)
    .innerJoin(schema.venues, eq(schema.events.venueId, schema.venues.id))
    .where(where);

  const allOcc = eventRows.length === 0
    ? []
    : await db
        .select()
        .from(schema.occurrences)
        .where(inArray(schema.occurrences.eventId, eventRows.map((r) => r.id)))
        .orderBy(asc(schema.occurrences.startsAt));

  const occByEvent = new Map<
    string,
    { next: (typeof allOcc)[number] | null; count: number }
  >();
  for (const o of allOcc) {
    let entry = occByEvent.get(o.eventId);
    if (!entry) {
      entry = { next: null, count: 0 };
      occByEvent.set(o.eventId, entry);
    }
    entry.count += 1;
    const stillFuture =
      (o.endsAt ?? o.startsAt).getTime() >= Date.now() &&
      o.status !== 'cancelled';
    if (entry.next === null && stillFuture) entry.next = o;
  }

  const rows = eventRows
    .map((r) => {
      const entry = occByEvent.get(r.id);
      return {
        ...r,
        startsAt: entry?.next?.startsAt ?? null,
        occurrenceCount: entry?.count ?? 0,
      };
    })
    .filter((r) => filter !== 'upcoming' || r.startsAt !== null)
    .sort((a, b) => {
      const aT = a.startsAt?.getTime() ?? Infinity;
      const bT = b.startsAt?.getTime() ?? Infinity;
      return aT - bT;
    });

  return c.html(
    <Layout title="Events" active="events">
      <div class="toolbar">
        <h2>Events</h2>
        <a href="/admin/events/new" role="button">+ Nieuw event</a>
      </div>
      <nav>
        <ul>
          <li>
            <a href="/admin/events?filter=upcoming" aria-current={filter === 'upcoming' ? 'page' : undefined}>
              Komend
            </a>
          </li>
          <li>
            <a href="/admin/events?filter=all" aria-current={filter === 'all' ? 'page' : undefined}>
              Alles
            </a>
          </li>
          <li>
            <a href="/admin/events?filter=unpublished" aria-current={filter === 'unpublished' ? 'page' : undefined}>
              Uitgezet
            </a>
          </li>
        </ul>
      </nav>
      <table>
        <thead>
          <tr>
            <th>Wanneer</th>
            <th>Titel</th>
            <th>Venue</th>
            <th>Categorie</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr class={r.published ? '' : 'row-unpub'}>
              <td style="white-space:nowrap;">
                {r.startsAt ? fmtDate(r.startsAt) : '—'}
                {r.occurrenceCount > 1 && (
                  <small style="opacity:0.6;"> +{r.occurrenceCount - 1}</small>
                )}
              </td>
              <td>
                <a href={`/admin/events/${encodeURIComponent(r.id)}`}>{r.title}</a>
                {r.kind === 'exhibition' && ' (tentoonstelling)'}
                {r.featured && ' ★'}
              </td>
              <td>{r.venueName}</td>
              <td>{r.category}</td>
              <td><PublishedPill published={r.published} /></td>
              <td class="actions">
                <form method="post" action={`/admin/events/${encodeURIComponent(r.id)}/toggle`}>
                  <button type="submit" class="secondary outline">
                    {r.published ? 'Uitzetten' : 'Aanzetten'}
                  </button>
                </form>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={6} style="text-align:center;opacity:0.6;padding:2rem;">
                Geen events.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Layout>
  );
});

adminUi.get('/events/new', async (c) => {
  const venues = await db
    .select({ id: schema.venues.id, name: schema.venues.name })
    .from(schema.venues)
    .orderBy(asc(schema.venues.name));
  // Kom je hier vanaf een aanmelding, dan staan titel, venue, datum en
  // tijd al ingevuld — die heeft de gebruiker al een keer getypt. `sub`
  // reist mee zodat opslaan de aanmelding meteen koppelt.
  const sub = c.req.query('sub');
  const date = c.req.query('date');
  const time = c.req.query('time');
  const prefill = sub
    ? {
        sub,
        title: c.req.query('title') ?? undefined,
        venueId: c.req.query('venueId') ?? undefined,
        startsAt: date ? `${date}T${time ?? '20:00'}` : undefined,
      }
    : undefined;
  return c.html(
    <Layout title="Nieuw event" active="events">
      <h2>Nieuw event</h2>
      <UrlFillBar kind="event" />
      {sub ? (
        <p style="opacity:0.7">
          Uit een aanmelding van een gebruiker. Opslaan koppelt de
          aanmelding aan dit event en zet het bij iedereen die erop wacht
          in de plannen.
        </p>
      ) : null}
      <EventForm venues={venues} prefill={prefill} />
    </Layout>
  );
});

adminUi.post('/events/new', async (c) => {
  const form = await c.req.parseBody();
  const id = String(form.id ?? '').trim() || `evt-${shortId()}`;
  const title = String(form.title ?? '').trim();
  const venueId = String(form.venueId ?? '');
  const occurrences = parseOccurrenceForms(form);
  if (!title || !venueId) {
    return c.html(<Layout title="Fout"><p>Titel en venue verplicht.</p></Layout>, 400);
  }
  if (occurrences.length === 0) {
    return c.html(
      <Layout title="Fout"><p>Minstens één moment (occurrence) verplicht.</p></Layout>,
      400
    );
  }
  const kind = String(form.kind ?? '') === 'exhibition' ? 'exhibition' : 'show';
  await db.transaction(async (tx) => {
    await tx.insert(schema.events).values({
      id,
      title,
      venueId,
      kind,
      description: (form.description as string) || null,
      imageUrl: (form.imageUrl as string) || null,
      category: (CATEGORIES as readonly string[]).includes(String(form.category))
        ? (String(form.category) as Category)
        : 'Muziek',
      featured: form.featured === 'on',
      genres: parseTagsField(String(form.genres ?? '')),
      published: form.published !== 'off',
    });
    await tx.insert(schema.occurrences).values(
      occurrences.map((o) => ({
        id: o.id || `occ-${shortId()}`,
        eventId: id,
        startsAt: o.startsAt,
        endsAt: o.endsAt,
        priceCents: o.priceCents,
        priceNote: o.priceNote,
        ticketUrl: o.ticketUrl,
        room: o.room,
        status: o.status,
      }))
    );
  });
  // Kwam dit event uit een aanmelding? Dan is dat nu geen aanmelding meer
  // maar een event, en verhuist iedereen die erop wachtte mee.
  const sub = String(form.sub ?? '').trim();
  if (sub) {
    await linkSubmissionToEvent(sub, id);
    return c.redirect('/admin/aanmeldingen');
  }
  return c.redirect(`/admin/events/${encodeURIComponent(id)}`);
});

/**
 * Parse de dynamische occurrence-rijen uit het admin-form. Elke rij heeft
 * inputs als `occurrences[i].startsAt` etc. — we lopen door tot we geen
 * geldige startsAt meer vinden.
 */
type ParsedOccurrence = {
  id: string;
  startsAt: Date;
  endsAt: Date | null;
  priceCents: number | null;
  priceNote: string | null;
  ticketUrl: string | null;
  room: string | null;
  status: 'scheduled' | 'cancelled' | 'sold_out';
};
function parseOccurrenceForms(
  form: Record<string, string | File>
): ParsedOccurrence[] {
  const out: ParsedOccurrence[] = [];
  for (let i = 0; i < 200; i++) {
    const startsAtRaw = form[`occurrences[${i}].startsAt`];
    if (typeof startsAtRaw !== 'string' || !startsAtRaw) continue;
    const startsAt = fromDateTimeLocal(startsAtRaw);
    if (!startsAt) continue;
    const endsAt = fromDateTimeLocal(
      String(form[`occurrences[${i}].endsAt`] ?? '')
    );
    const idVal = String(form[`occurrences[${i}].id`] ?? '').trim();
    const priceCentsRaw = form[`occurrences[${i}].priceCents`];
    const statusRaw = String(form[`occurrences[${i}].status`] ?? 'scheduled');
    const status =
      statusRaw === 'cancelled' || statusRaw === 'sold_out' || statusRaw === 'scheduled'
        ? statusRaw
        : 'scheduled';
    out.push({
      id: idVal,
      startsAt,
      endsAt,
      priceCents:
        priceCentsRaw && String(priceCentsRaw).trim() !== ''
          ? Number(priceCentsRaw)
          : null,
      priceNote: String(form[`occurrences[${i}].priceNote`] ?? '').trim() || null,
      ticketUrl: String(form[`occurrences[${i}].ticketUrl`] ?? '').trim() || null,
      room: String(form[`occurrences[${i}].room`] ?? '').trim() || null,
      status,
    });
  }
  return out;
}

adminUi.get('/events/:id', async (c) => {
  const id = c.req.param('id');
  const [event] = await db
    .select()
    .from(schema.events)
    .where(eq(schema.events.id, id))
    .limit(1);
  if (!event) return c.notFound();
  const venues = await db
    .select({ id: schema.venues.id, name: schema.venues.name })
    .from(schema.venues)
    .orderBy(asc(schema.venues.name));
  const occurrences = await db
    .select()
    .from(schema.occurrences)
    .where(eq(schema.occurrences.eventId, id))
    .orderBy(asc(schema.occurrences.startsAt));
  const linkedSeries = await db
    .select({
      id: schema.series.id,
      slug: schema.series.slug,
      name: schema.series.name,
    })
    .from(schema.eventsInSeries)
    .innerJoin(schema.series, eq(schema.series.id, schema.eventsInSeries.seriesId))
    .where(eq(schema.eventsInSeries.eventId, id))
    .orderBy(asc(schema.series.name));
  const linked = (
    await db.execute<LinkedArtist>(sql`
      SELECT ea.artist_id, ar.name, ea.role, ea.source FROM event_artists ea
      JOIN artists ar ON ar.id = ea.artist_id
      WHERE ea.event_id = ${id}
      ORDER BY ea.source = 'admin' DESC, ea.role = 'geen', lower(ar.name)`)
  ).rows;
  const dupOf = event.duplicateOf
    ? (await db.select({ id: schema.events.id, title: schema.events.title }).from(schema.events).where(eq(schema.events.id, event.duplicateOf)).limit(1))[0]
    : undefined;

  return c.html(
    <Layout title={event.title} active="events">
      <div class="toolbar">
        <h2>{event.title}</h2>
        <PublishedPill published={event.published} />
      </div>
      {dupOf && (
        <article style="padding:12px 16px;">
          Offline gehaald als dubbel van <a href={`/admin/events/${encodeURIComponent(dupOf.id)}`}>{dupOf.title}</a>.
          Toch apart? Zet hem hieronder weer online; de dubbelcheck laat hem dan met rust.
        </article>
      )}
      <EventArtists eventId={event.id} rows={linked} />
      <EventForm event={event} occurrences={occurrences} venues={venues} />
      {linkedSeries.length > 0 && (
        <article style="margin-top:1.5rem;">
          <header>Onderdeel van</header>
          <ul>
            {linkedSeries.map((s) => (
              <li>
                <a href={`/admin/series/${s.id}`}>{s.name}</a>
              </li>
            ))}
          </ul>
          <small style="opacity:0.7;">Beheer series-koppelingen op de serie-pagina.</small>
        </article>
      )}
      <details style="margin-top:2rem;">
        <summary>Verwijderen</summary>
        <form
          method="post"
          action={`/admin/events/${encodeURIComponent(event.id)}/delete`}
          onsubmit="return confirm('Echt verwijderen? Saves en invites gaan ook weg.');"
        >
          <button type="submit" class="contrast outline">Permanent verwijderen</button>
        </form>
      </details>
    </Layout>
  );
});

adminUi.post('/events/:id', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  const occurrences = parseOccurrenceForms(form);
  if (occurrences.length === 0) {
    return c.html(
      <Layout title="Fout"><p>Minstens één moment (occurrence) verplicht.</p></Layout>,
      400
    );
  }
  const kind = String(form.kind ?? '') === 'exhibition' ? 'exhibition' : 'show';

  await db.transaction(async (tx) => {
    await tx
      .update(schema.events)
      .set({
        title: String(form.title ?? '').trim(),
        venueId: String(form.venueId ?? ''),
        kind,
        description: (form.description as string) || null,
        imageUrl: (form.imageUrl as string) || null,
        category: (CATEGORIES as readonly string[]).includes(String(form.category))
          ? (String(form.category) as Category)
          : 'Muziek',
        featured: form.featured === 'on',
        genres: parseTagsField(String(form.genres ?? '')),
        published: form.published !== 'off',
      })
      .where(eq(schema.events.id, id));

    // Sync occurrences. Strategie: alle bestaande occurrences voor dit
    // event verwijderen die niet meer in de form zitten, dan upsert per
    // form-rij. We bewaren bestaande IDs zodat invites die ernaar
    // verwijzen blijven werken (FK is cascade — verwijderen zou invites
    // ook stilletjes droppen).
    const formIds = new Set(occurrences.map((o) => o.id).filter(Boolean));
    if (formIds.size > 0) {
      await tx
        .delete(schema.occurrences)
        .where(
          and(
            eq(schema.occurrences.eventId, id),
            sql`${schema.occurrences.id} NOT IN (${sql.join(
              [...formIds].map((x) => sql`${x}`),
              sql`, `
            )})`
          )
        );
    } else {
      await tx
        .delete(schema.occurrences)
        .where(eq(schema.occurrences.eventId, id));
    }

    for (const occ of occurrences) {
      const occId = occ.id || `occ-${shortId()}`;
      const values = {
        eventId: id,
        startsAt: occ.startsAt,
        endsAt: occ.endsAt,
        priceCents: occ.priceCents,
        priceNote: occ.priceNote,
        ticketUrl: occ.ticketUrl,
        room: occ.room,
        status: occ.status,
      };
      if (occ.id) {
        await tx
          .update(schema.occurrences)
          .set(values)
          .where(eq(schema.occurrences.id, occ.id));
      } else {
        await tx.insert(schema.occurrences).values({ id: occId, ...values });
      }
    }
  });
  return c.redirect(`/admin/events/${encodeURIComponent(id)}`);
});

/**
 * Welke artiest bij dit event hoort, met de hand bijsturen. Een keuze hier
 * wordt een koppeling met bron `admin`, en die laat de koppeljob staan
 * (jobs/eventArtists.ts). "geen" blokkeert een koppeling die de job wel
 * zou maken (naamgenoot, een naam in een bio). "Automatisch" haalt de
 * handmatige keuze weg; de job rekent het dan meteen opnieuw uit.
 */
adminUi.post('/events/:id/artists', async (c) => {
  const eventId = c.req.param('id');
  const form = await c.req.parseBody();
  const role = String(form.role ?? '');
  let artistId = String(form.artistId ?? '');
  if (!artistId && String(form.name ?? '').trim()) {
    artistId = (await ensureArtistByName(String(form.name).trim())) ?? '';
  }
  if (!artistId) return c.redirect(`/admin/events/${encodeURIComponent(eventId)}`);
  if (role === 'auto') {
    await db.execute(sql`DELETE FROM event_artists WHERE event_id = ${eventId} AND artist_id = ${artistId} AND source = 'admin'`);
    await linkEventArtists();
  } else if ((ARTIST_ROLES as readonly string[]).includes(role)) {
    await db.execute(sql`
      INSERT INTO event_artists (event_id, artist_id, role, source)
      VALUES (${eventId}, ${artistId}, ${role}, 'admin')
      ON CONFLICT (event_id, artist_id) DO UPDATE SET role = EXCLUDED.role, source = 'admin'`);
  }
  return c.redirect(`/admin/events/${encodeURIComponent(eventId)}#artiesten`);
});

type LinkedArtist = { artist_id: string; name: string; role: string; source: string };
const ARTIST_ROLES = ['optreden', 'tribute', 'werk_van', 'covers', 'geen'] as const;
const ROLE_LABEL: Record<string, string> = {
  optreden: 'optreden',
  tribute: 'tribute',
  werk_van: 'werk van',
  covers: 'covers van',
  geen: 'geen (geblokkeerd)',
};
const SOURCE_LABEL: Record<string, string> = {
  lineup: 'line-up',
  titel: 'titel',
  programma: 'programma',
  admin: 'met de hand',
};

function EventArtists({ eventId, rows }: { eventId: string; rows: LinkedArtist[] }) {
  const action = `/admin/events/${encodeURIComponent(eventId)}/artists`;
  const roleSelect = (current?: string, withAuto = false) => (
    <select name="role" style="margin:0;width:auto;">
      {ARTIST_ROLES.map((r) => (
        <option value={r} selected={r === current}>
          {ROLE_LABEL[r]}
        </option>
      ))}
      {withAuto && <option value="auto">automatisch</option>}
    </select>
  );
  return (
    <article id="artiesten" style="margin-bottom:1.5rem;">
      <header>
        Artiesten <small style="opacity:0.7;">— wie bij dit event hoort, voor meldingen, Komt eraan en de MCP</small>
      </header>
      {rows.length === 0 ? (
        <p style="opacity:0.7;">Nog geen artiest gekoppeld.</p>
      ) : (
        <table>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td>
                  {r.role === 'geen' ? <s>{r.name}</s> : r.name}
                  <div style="font-size:12px;opacity:0.6;">{SOURCE_LABEL[r.source] ?? r.source}</div>
                </td>
                <td class="actions">
                  <form method="post" action={action} style="display:flex;gap:6px;margin:0;">
                    <input type="hidden" name="artistId" value={r.artist_id} />
                    {roleSelect(r.role, r.source === 'admin')}
                    <button type="submit" class="secondary outline" style="width:auto;margin:0;font-size:13px;">
                      Opslaan
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form method="post" action={action} style="display:flex;gap:6px;margin:0;flex-wrap:wrap;">
        <input type="text" name="name" placeholder="artiest toevoegen" aria-label="Artiest" style="margin:0;flex:1;min-width:12rem;" />
        {roleSelect('optreden')}
        <button type="submit" class="secondary outline" style="width:auto;margin:0;font-size:13px;">
          + koppelen
        </button>
      </form>
    </article>
  );
}

adminUi.post('/events/:id/toggle', async (c) => {
  const id = c.req.param('id');
  const [event] = await db
    .select({ published: schema.events.published })
    .from(schema.events)
    .where(eq(schema.events.id, id))
    .limit(1);
  if (!event) return c.notFound();
  await db
    .update(schema.events)
    .set({ published: !event.published })
    .where(eq(schema.events.id, id));
  return c.redirect(c.req.header('referer') ?? '/admin/events');
});

adminUi.post('/events/:id/delete', async (c) => {
  const id = c.req.param('id');
  await db.delete(schema.events).where(eq(schema.events.id, id));
  return c.redirect('/admin/events');
});

function EventForm({
  event,
  occurrences,
  venues,
  prefill,
}: {
  event?: typeof schema.events.$inferSelect;
  occurrences?: (typeof schema.occurrences.$inferSelect)[];
  venues: { id: string; name: string }[];
  /** Voorgevulde waarden bij een nieuw event. Komt van een aanmelding uit
      de app: de gebruiker heeft titel, venue, datum en tijd al ingevuld,
      en die twee keer intypen is precies het werk dat je niet wil. `sub`
      reist mee als hidden veld zodat het opslaan de aanmelding meteen aan
      het nieuwe event hangt. */
  prefill?: {
    sub?: string;
    title?: string;
    venueId?: string;
    startsAt?: string;
  };
}) {
  const action = event ? `/admin/events/${encodeURIComponent(event.id)}` : '/admin/events/new';
  // Bij nieuw event: één lege occurrence-rij. Bij bestaand event: alle
  // bestaande occurrences renderen.
  const initialOcc = occurrences && occurrences.length > 0 ? occurrences : [null];

  return (
    <form method="post" action={action}>
      <label>
        Titel
        <input
          type="text"
          name="title"
          required
          value={event?.title ?? prefill?.title ?? ''}
        />
      </label>
      <div class="grid-2">
        <label>
          Venue
          <select name="venueId" required>
            {venues.map((v) => (
              <option
                value={v.id}
                selected={(event?.venueId ?? prefill?.venueId) === v.id}
              >
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Categorie
          <select name="category">
            {CATEGORIES.map((cat) => (
              <option value={cat} selected={event?.category === cat}>{cat}</option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>Type</legend>
        <label>
          <input
            type="radio"
            name="kind"
            value="show"
            checked={(event?.kind ?? 'show') === 'show'}
          />
          Show — concert, club, voorstelling, film, opening (één of meer momenten)
        </label>
        <label>
          <input
            type="radio"
            name="kind"
            value="exhibition"
            checked={event?.kind === 'exhibition'}
          />
          Tentoonstelling — doorlopend (één lange occurrence van begin tot eind)
        </label>
      </fieldset>
      <label>
        Beschrijving
        <textarea name="description" rows={4}>{event?.description ?? ''}</textarea>
      </label>
      <ImageUrlField
        name="imageUrl"
        kind="events"
        currentUrl={event?.imageUrl ?? ''}
      />
      <label>
        Genres (comma-separated, vrij — bv. techno, hip-hop, ambient)
        <input
          type="text"
          name="genres"
          value={(event?.genres ?? []).join(', ')}
        />
      </label>
      {!event && (
        <label>
          ID (optioneel — leeg laten voor auto)
          <input type="text" name="id" placeholder="evt-…" />
        </label>
      )}
      <fieldset>
        <label>
          <input type="checkbox" name="featured" checked={event?.featured} />
          Featured op Avond
        </label>
        <label>
          <input type="checkbox" name="published" checked={event?.published ?? true} />
          Live (verschijnt in de app)
        </label>
      </fieldset>

      <article>
        <header style="display:flex;justify-content:space-between;align-items:center;">
          <strong>Momenten ({initialOcc.length})</strong>
          <small style="opacity:0.7;">Voor films/wekelijkse feesten: meerdere rijen. Voor tentoonstellingen: één rij met start- en einddatum.</small>
        </header>
        <div id="occurrences">
          {initialOcc.map((occ, i) => (
            <OccurrenceRow
              occ={occ}
              index={i}
              startsAt={i === 0 ? prefill?.startsAt : undefined}
            />
          ))}
        </div>
        <button
          type="button"
          class="secondary outline"
          onclick="addOccurrenceRow()"
        >
          + Moment toevoegen
        </button>
      </article>

      {prefill?.sub ? (
        <input type="hidden" name="sub" value={prefill.sub} />
      ) : null}
      <button type="submit">{event ? 'Opslaan' : 'Event aanmaken'}</button>

      <script
        dangerouslySetInnerHTML={{
          __html: `
            window.__occCount = ${initialOcc.length};
            function addOccurrenceRow() {
              const i = window.__occCount++;
              const tpl = document.getElementById('occ-template').innerHTML;
              const html = tpl.replace(/__INDEX__/g, String(i));
              document.getElementById('occurrences').insertAdjacentHTML('beforeend', html);
            }
            function removeOccurrenceRow(btn) {
              const row = btn.closest('[data-occ-row]');
              if (row) row.remove();
            }
          `,
        }}
      />
      <template id="occ-template" dangerouslySetInnerHTML={{ __html: occurrenceRowTemplate() }} />
    </form>
  );
}

function OccurrenceRow({
  occ,
  index,
  startsAt,
}: {
  occ: typeof schema.occurrences.$inferSelect | null;
  index: number;
  /** Voorgevulde starttijd (`YYYY-MM-DDTHH:MM`) bij een nieuw event uit
      een aanmelding. */
  startsAt?: string;
}) {
  const prefix = `occurrences[${index}].`;
  return (
    <div
      data-occ-row
      style="border:1px solid var(--pico-muted-border-color, #ddd);padding:1rem;margin-top:0.75rem;border-radius:4px;"
    >
      <input type="hidden" name={`${prefix}id`} value={occ?.id ?? ''} />
      <div class="grid-2">
        <label>
          Start
          <input
            type="datetime-local"
            name={`${prefix}startsAt`}
            required
            value={occ ? toDateTimeLocal(occ.startsAt) : (startsAt ?? '')}
          />
        </label>
        <label>
          Eind (optioneel — verplicht voor tentoonstelling)
          <input
            type="datetime-local"
            name={`${prefix}endsAt`}
            value={toDateTimeLocal(occ?.endsAt ?? null)}
          />
        </label>
      </div>
      <div class="grid-2">
        <label>
          Prijs (cents) — leeg = "—", 0 = "Gratis"
          <input
            type="number"
            name={`${prefix}priceCents`}
            min="0"
            step="50"
            value={occ?.priceCents ?? ''}
          />
        </label>
        <label>
          Zaal (optioneel)
          <input
            type="text"
            name={`${prefix}room`}
            value={occ?.room ?? ''}
            placeholder="bv. Kleine Zaal"
          />
        </label>
      </div>
      <label>
        Prijs-noot
        <input
          type="text"
          name={`${prefix}priceNote`}
          value={occ?.priceNote ?? ''}
          placeholder="leeg = erf van event/venue"
        />
      </label>
      <label>
        Ticket URL
        <input type="url" name={`${prefix}ticketUrl`} value={occ?.ticketUrl ?? ''} />
      </label>
      <label>
        Status
        <select name={`${prefix}status`}>
          <option value="scheduled" selected={(occ?.status ?? 'scheduled') === 'scheduled'}>Scheduled</option>
          <option value="sold_out" selected={occ?.status === 'sold_out'}>Sold out</option>
          <option value="cancelled" selected={occ?.status === 'cancelled'}>Cancelled</option>
        </select>
      </label>
      <button
        type="button"
        class="contrast outline"
        onclick="removeOccurrenceRow(this)"
        style="margin-top:0.25rem;"
      >
        Verwijder dit moment
      </button>
    </div>
  );
}

/**
 * Template-string voor dynamisch toegevoegde occurrence-rijen via JS.
 * `__INDEX__` wordt bij toevoegen vervangen door een uniek nummer.
 */
function occurrenceRowTemplate(): string {
  return `
    <div data-occ-row style="border:1px solid #ddd;padding:1rem;margin-top:0.75rem;border-radius:4px;">
      <input type="hidden" name="occurrences[__INDEX__].id" value="" />
      <div class="grid-2">
        <label>Start
          <input type="datetime-local" name="occurrences[__INDEX__].startsAt" required />
        </label>
        <label>Eind (optioneel)
          <input type="datetime-local" name="occurrences[__INDEX__].endsAt" />
        </label>
      </div>
      <div class="grid-2">
        <label>Prijs (cents)
          <input type="number" name="occurrences[__INDEX__].priceCents" min="0" step="50" />
        </label>
        <label>Zaal
          <input type="text" name="occurrences[__INDEX__].room" placeholder="bv. Kleine Zaal" />
        </label>
      </div>
      <label>Prijs-noot
        <input type="text" name="occurrences[__INDEX__].priceNote" />
      </label>
      <label>Ticket URL
        <input type="url" name="occurrences[__INDEX__].ticketUrl" />
      </label>
      <label>Status
        <select name="occurrences[__INDEX__].status">
          <option value="scheduled" selected>Scheduled</option>
          <option value="sold_out">Sold out</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </label>
      <button type="button" class="contrast outline" onclick="removeOccurrenceRow(this)" style="margin-top:0.25rem;">Verwijder dit moment</button>
    </div>
  `;
}

// ─── Venues ─────────────────────────────────────────────────────────────

adminUi.get('/venues', async (c) => {
  const rows = await db
    .select()
    .from(schema.venues)
    .orderBy(asc(schema.venues.name));

  // Aantal events per venue + aantal upcoming occurrences per venue.
  // Twee aparte queries, samengevoegd in Maps in JS — sneller en simpeler
  // dan één join met conditional count.
  const eventCounts = await db
    .select({
      venueId: schema.events.venueId,
      total: count(schema.events.id),
    })
    .from(schema.events)
    .groupBy(schema.events.venueId);
  const upcomingCounts = await db
    .select({
      venueId: schema.events.venueId,
      total: count(schema.occurrences.id),
    })
    .from(schema.occurrences)
    .innerJoin(schema.events, eq(schema.occurrences.eventId, schema.events.id))
    .where(gte(schema.occurrences.startsAt, sql`now()`))
    .groupBy(schema.events.venueId);
  const eventMap = new Map(eventCounts.map((r) => [r.venueId, Number(r.total)]));
  const upcomingMap = new Map(upcomingCounts.map((r) => [r.venueId, Number(r.total)]));

  const typeCounts = new Map<string, number>();
  let untypedCount = 0;
  for (const v of rows) {
    if (v.type) typeCounts.set(v.type, (typeCounts.get(v.type) ?? 0) + 1);
    else untypedCount++;
  }

  // Inline JS voor:
  //   • zoek-filter (naam), image-filter (alle / zonder / met),
  //     events-filter (met / zonder / upcoming / geen upcoming),
  //     en sortering (naam / events / upcoming).
  //   • drag-and-drop image-upload per rij — drop een file op een
  //     rij-thumbnail en de file gaat direct naar /admin/api/uploads,
  //     daarna PATCH naar /admin/api/venues/:id met de nieuwe URL.
  const script = `
(function () {
  const search = document.getElementById('venue-search');
  const filter = document.getElementById('venue-imgfilter');
  const eventsFilter = document.getElementById('venue-eventsfilter');
  const typeFilter = document.getElementById('venue-typefilter');
  const sort = document.getElementById('venue-sort');
  const tbody = document.querySelector('table tbody');
  const rows = Array.from(document.querySelectorAll('[data-venue-row]'));

  function applyFilter() {
    const q = (search.value || '').trim().toLowerCase();
    const f = filter.value;
    const ef = eventsFilter.value;
    const tf = typeFilter.value;
    let visible = 0;
    for (const r of rows) {
      const name = r.dataset.name || '';
      const hasImg = r.dataset.hasimage === '1';
      const events = Number(r.dataset.events || '0');
      const upcoming = Number(r.dataset.upcoming || '0');
      const type = r.dataset.type || '';
      let show = true;
      if (q && !name.toLowerCase().includes(q)) show = false;
      if (f === 'noimg' && hasImg) show = false;
      if (f === 'hasimg' && !hasImg) show = false;
      if (ef === 'has-events' && events === 0) show = false;
      if (ef === 'no-events' && events > 0) show = false;
      if (ef === 'has-upcoming' && upcoming === 0) show = false;
      if (ef === 'no-upcoming' && upcoming > 0) show = false;
      if (tf === '__none' && type !== '') show = false;
      else if (tf && tf !== 'all' && tf !== '__none' && type !== tf) show = false;
      r.style.display = show ? '' : 'none';
      if (show) visible++;
    }
    document.getElementById('venue-count').textContent = visible + ' / ' + rows.length;
  }
  function applySort() {
    const s = sort.value;
    const sorted = rows.slice().sort((a, b) => {
      if (s === 'events-desc') {
        return Number(b.dataset.events) - Number(a.dataset.events)
          || a.dataset.name.localeCompare(b.dataset.name);
      }
      if (s === 'upcoming-desc') {
        return Number(b.dataset.upcoming) - Number(a.dataset.upcoming)
          || a.dataset.name.localeCompare(b.dataset.name);
      }
      return a.dataset.name.localeCompare(b.dataset.name);
    });
    for (const r of sorted) tbody.appendChild(r);
  }
  // Persist + restore filters/sort via localStorage zodat ze blijven
  // staan als je naar een venue-detail klikt en terugkomt.
  const STORAGE_KEY = 'andreas-admin-venues-filters';
  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        search: search.value,
        img: filter.value,
        events: eventsFilter.value,
        type: typeFilter.value,
        sort: sort.value,
      }));
    } catch {}
  }
  function restoreState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const v = JSON.parse(raw);
      if (typeof v.search === 'string') search.value = v.search;
      if (typeof v.img === 'string') filter.value = v.img;
      if (typeof v.events === 'string') eventsFilter.value = v.events;
      if (typeof v.type === 'string') typeFilter.value = v.type;
      if (typeof v.sort === 'string') sort.value = v.sort;
    } catch {}
  }
  restoreState();
  applySort();
  applyFilter();

  search.addEventListener('input', () => { saveState(); applyFilter(); });
  filter.addEventListener('change', () => { saveState(); applyFilter(); });
  eventsFilter.addEventListener('change', () => { saveState(); applyFilter(); });
  typeFilter.addEventListener('change', () => { saveState(); applyFilter(); });
  sort.addEventListener('change', () => { saveState(); applySort(); });

  // Drag-drop per rij. We luisteren op de hele <tr> zodat het hele
  // gebied als drop-target werkt — niet alleen de thumb-cell.
  for (const row of rows) {
    const id = row.dataset.venueId;
    const thumb = row.querySelector('[data-thumb]');
    const status = row.querySelector('[data-status]');

    row.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      row.classList.add('row-drag');
    });
    row.addEventListener('dragleave', () => row.classList.remove('row-drag'));
    row.addEventListener('drop', async (e) => {
      e.preventDefault();
      row.classList.remove('row-drag');
      const file = e.dataTransfer.files[0];
      if (!file || !file.type.startsWith('image/')) return;
      status.textContent = 'Uploaden…';
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('kind', 'venues');
        const upRes = await fetch('/admin/api/uploads', {
          method: 'POST',
          body: fd,
          credentials: 'same-origin',
        });
        if (!upRes.ok) throw new Error('upload failed (' + upRes.status + ')');
        const { url } = await upRes.json();
        const patchRes = await fetch('/admin/api/venues/' + encodeURIComponent(id), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ imageUrl: url }),
        });
        if (!patchRes.ok) throw new Error('patch failed (' + patchRes.status + ')');
        if (thumb) {
          thumb.src = url;
          thumb.classList.remove('empty');
        }
        row.dataset.hasimage = '1';
        status.textContent = '✓';
        status.style.color = '#9fe88a';
        setTimeout(() => { status.textContent = ''; }, 2000);
      } catch (err) {
        status.textContent = '✗ ' + (err.message || err);
        status.style.color = '#f3b6b6';
      }
    });
  }
})();
`;

  const withImage = rows.filter((v) => v.imageUrl).length;

  return c.html(
    <Layout title="Venues" active="venues">
      <style>{`
        .venue-list-toolbar {
          display: flex; gap: 8px; align-items: center;
          margin: 0 0 1rem; flex-wrap: wrap;
        }
        .venue-list-toolbar input[type=search],
        .venue-list-toolbar select {
          margin: 0; padding: 0.4rem 0.7rem; font-size: 13px; height: 36px;
        }
        .venue-list-toolbar input[type=search] { flex: 1; min-width: 180px; }
        .venue-list-toolbar select { width: auto; }
        .venue-thumb {
          width: 56px; height: 38px; border-radius: 4px;
          object-fit: cover; background: var(--pico-card-background-color);
          display: block;
        }
        .venue-thumb.empty {
          border: 1px dashed var(--pico-muted-border-color);
          background: transparent;
        }
        tr.row-drag td { background: rgba(212, 255, 58, 0.08); }
        tr.row-drag .venue-thumb {
          outline: 2px dashed #d4ff3a;
          outline-offset: 2px;
        }
        td.thumb-cell { width: 64px; padding-right: 4px; }
        td.status-cell { width: 24px; font-size: 14px; padding-left: 4px; }
        td.events-cell { font-size: 12px; white-space: nowrap; }
        .evt-zero { opacity: 0.4; }
        .evt-total { font-weight: 600; }
        .evt-upcoming { color: #9fe88a; }
        .evt-sep { opacity: 0.4; }
      `}</style>
      <div class="toolbar">
        <h2>Venues</h2>
        <a href="/admin/venues/new" role="button">+ Nieuwe venue</a>
      </div>
      <p style="font-size:13px;opacity:0.7;margin:0 0 0.5rem;">
        Sleep een afbeelding op een rij om de venue-foto direct te
        vervangen. <span id="venue-count">{`${rows.length} / ${rows.length}`}</span> ·
        {` ${withImage} met foto, ${rows.length - withImage} zonder`}
      </p>
      <div class="venue-list-toolbar">
        <input
          type="search"
          id="venue-search"
          placeholder="Zoek op naam…"
          autocomplete="off"
        />
        <select id="venue-imgfilter">
          <option value="all">Alle foto's</option>
          <option value="noimg">Zonder foto</option>
          <option value="hasimg">Met foto</option>
        </select>
        <select id="venue-eventsfilter">
          <option value="all">Alle events</option>
          <option value="has-events">Met events</option>
          <option value="no-events">Zonder events</option>
          <option value="has-upcoming">Met upcoming</option>
          <option value="no-upcoming">Zonder upcoming</option>
        </select>
        <select id="venue-typefilter">
          <option value="all">Alle types</option>
          {VENUE_TYPES.map((t) => (
            <option value={t}>{`${t} (${typeCounts.get(t) ?? 0})`}</option>
          ))}
          {untypedCount > 0 && (
            <option value="__none">{`zonder type (${untypedCount})`}</option>
          )}
        </select>
        <select id="venue-sort">
          <option value="name">Sort: naam</option>
          <option value="events-desc">Sort: events ↓</option>
          <option value="upcoming-desc">Sort: upcoming ↓</option>
        </select>
      </div>
      <table>
        <thead>
          <tr>
            <th class="thumb-cell"></th>
            <th>Naam</th>
            <th>Events</th>
            <th>Type</th>
            <th>Scene</th>
            <th>Dag/nacht</th>
            <th>Stad</th>
            <th>Wijk</th>
            <th>Status</th>
            <th class="status-cell"></th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((v) => {
            const events = eventMap.get(v.id) ?? 0;
            const upcoming = upcomingMap.get(v.id) ?? 0;
            return (
            <tr
              class={v.published ? '' : 'row-unpub'}
              data-venue-row
              data-venue-id={v.id}
              data-name={v.name}
              data-hasimage={v.imageUrl ? '1' : '0'}
              data-events={events}
              data-upcoming={upcoming}
              data-type={v.type ?? ''}
            >
              <td class="thumb-cell">
                <img
                  data-thumb
                  src={
                    v.imageUrl ??
                    'data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\'/>'
                  }
                  alt=""
                  class={`venue-thumb${v.imageUrl ? '' : ' empty'}`}
                />
              </td>
              <td><a href={`/admin/venues/${encodeURIComponent(v.id)}`}>{v.name}</a></td>
              <td class="events-cell">
                {events === 0 ? (
                  <span class="evt-zero">—</span>
                ) : (
                  <>
                    <span class="evt-total">{events}</span>
                    <span class="evt-sep"> · </span>
                    <span class={upcoming === 0 ? 'evt-zero' : 'evt-upcoming'}>
                      {upcoming} komend
                    </span>
                  </>
                )}
              </td>
              <td style="font-size:12px;">{v.type ?? '—'}</td>
              <td style="font-size:12px;">{v.scene ?? '—'}</td>
              <td style="font-size:12px;">{v.dayNight ?? '—'}</td>
              <td style="font-size:12px;">{v.city ?? '—'}</td>
              <td style="font-size:12px;">{v.wijk ?? '—'}</td>
              <td><PublishedPill published={v.published} /></td>
              <td class="status-cell"><span data-status></span></td>
              <td class="actions">
                <form method="post" action={`/admin/venues/${encodeURIComponent(v.id)}/toggle`}>
                  <button type="submit" class="secondary outline">
                    {v.published ? 'Uit' : 'Aan'}
                  </button>
                </form>
              </td>
            </tr>
            );
          })}
        </tbody>
      </table>
      <script dangerouslySetInnerHTML={{ __html: script }} />
    </Layout>
  );
});

adminUi.get('/venues/new', (c) => {
  // `?name=` komt vanaf een aanmelding waarvan we de venue niet kenden.
  const name = c.req.query('name');
  const city = c.req.query('city');
  return c.html(
    <Layout title="Nieuwe venue" active="venues">
      <h2>Nieuwe venue</h2>
      <UrlFillBar kind="venue" />
      {name ? (
        <p style="opacity:0.7">
          Uit een aanmelding: <strong>{name}</strong>
          {city ? ` (${city})` : ''}. Vul adres en coördinaten aan, daarna
          kan je het event aanmaken op{' '}
          <a href="/admin/aanmeldingen">Aanmeldingen</a>.
        </p>
      ) : null}
      <VenueForm prefillName={name} />
    </Layout>
  );
});

adminUi.post('/venues/new', async (c) => {
  const form = await c.req.parseBody();
  const name = String(form.name ?? '').trim();
  if (!name) {
    return c.html(<Layout title="Fout"><p>Naam verplicht.</p></Layout>, 400);
  }
  const id = String(form.id ?? '').trim() || slugify(name) || `venue-${shortId()}`;
  const slug = String(form.slug ?? '').trim() || slugify(name) || id;
  await db.insert(schema.venues).values({
    id,
    slug,
    name,
    address: String(form.address ?? '').trim(),
    lat: Number(form.lat ?? 0),
    lng: Number(form.lng ?? 0),
    description: (form.description as string) || null,
    imageUrl: (form.imageUrl as string) || null,
    categories: parseCategoriesField(String(form.categories ?? '')),
    type: parseEnumField(VENUE_TYPES, String(form.type ?? '')) ?? undefined,
    dayNight: parseEnumField(DAY_NIGHT, String(form.dayNight ?? '')) ?? undefined,
    city: parseEnumField(CITIES, String(form.city ?? '')) ?? 'amsterdam',
    wijk: parseEnumField(WIJKEN, String(form.wijk ?? '')) ?? undefined,
    scene: parseEnumField(SCENES, String(form.scene ?? '')) ?? undefined,
    capacity: parseEnumField(CAPACITIES, String(form.capacity ?? '')) ?? undefined,
    subtype: parseTagsField(String(form.subtype ?? '')),
    website: (form.website as string) || null,
    instagram: form.instagram ? normalizeInstagram(String(form.instagram)) : null,
    priceNote: form.priceNote ? String(form.priceNote).trim() || null : null,
    agendaUrl: form.agendaUrl ? String(form.agendaUrl).trim() || null : null,
    published: form.published !== 'off',
  });
  return c.redirect('/admin/venues');
});

adminUi.get('/venues/:id', async (c) => {
  const id = c.req.param('id');
  const [venue] = await db
    .select()
    .from(schema.venues)
    .where(eq(schema.venues.id, id))
    .limit(1);
  if (!venue) return c.notFound();

  // Events bij deze venue + alle occurrences in één join. Sort op
  // de eerstvolgende occurrence (upcoming bovenaan, dan verleden, dan
  // events zonder occurrences).
  const venueEvents = await db
    .select()
    .from(schema.events)
    .where(eq(schema.events.venueId, id))
    .orderBy(asc(schema.events.title));
  const eventIds = venueEvents.map((e) => e.id);
  const allOccurrences = eventIds.length
    ? await db
        .select()
        .from(schema.occurrences)
        .where(inArray(schema.occurrences.eventId, eventIds))
        .orderBy(asc(schema.occurrences.startsAt))
    : [];
  const occByEvent = new Map<string, typeof allOccurrences>();
  for (const o of allOccurrences) {
    const list = occByEvent.get(o.eventId) ?? [];
    list.push(o);
    occByEvent.set(o.eventId, list);
  }
  const now = Date.now();
  type EventRow = (typeof venueEvents)[number];
  type OccRow = (typeof allOccurrences)[number];
  function nextOcc(evId: string): OccRow | null {
    const list = occByEvent.get(evId) ?? [];
    return list.find((o) => o.startsAt.getTime() >= now) ?? null;
  }
  function eventSortKey(e: EventRow): number {
    const next = nextOcc(e.id);
    if (next) return next.startsAt.getTime();
    const list = occByEvent.get(e.id) ?? [];
    if (list.length === 0) return Number.MAX_SAFE_INTEGER; // geen occurrences → onderaan
    // alleen verleden — zet net boven "geen occurrences" met de laatste
    // datum als tiebreak (recent verleden eerst).
    const last = list[list.length - 1];
    return Number.MAX_SAFE_INTEGER - 1 - last.startsAt.getTime();
  }
  const sortedEvents = venueEvents.slice().sort((a, b) => eventSortKey(a) - eventSortKey(b));

  return c.html(
    <Layout title={venue.name} active="venues">
      <style>{`
        .venue-events { margin: 2rem 0; }
        .venue-events h3 { margin: 0 0 0.75rem; }
        .ve-row {
          display: grid;
          grid-template-columns: 56px 1fr auto;
          gap: 12px;
          padding: 10px 0;
          border-top: 1px solid var(--pico-muted-border-color);
        }
        .ve-row:last-child { border-bottom: 1px solid var(--pico-muted-border-color); }
        .ve-thumb {
          width: 56px; height: 56px; border-radius: 4px;
          object-fit: cover; background: var(--pico-card-background-color);
        }
        .ve-thumb.empty {
          border: 1px dashed var(--pico-muted-border-color);
          background: transparent;
        }
        .ve-title { font-weight: 600; }
        .ve-meta { font-size: 12px; opacity: 0.8; margin-top: 2px; }
        .ve-badges { margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap; }
        .ve-badge {
          font-size: 10px; padding: 2px 6px; border-radius: 999px;
          background: rgba(243, 182, 182, 0.15); color: #f3b6b6;
          border: 1px solid rgba(243, 182, 182, 0.3);
        }
        .ve-badge.ok { background: rgba(159, 232, 138, 0.12); color: #9fe88a; border-color: rgba(159, 232, 138, 0.3); }
        .ve-occs { margin-top: 6px; font-size: 12px; opacity: 0.85; }
        .ve-occ {
          display: inline-block; margin-right: 12px;
          font-variant-numeric: tabular-nums;
        }
        .ve-occ.past { opacity: 0.45; }
        .ve-occ.cancelled { text-decoration: line-through; opacity: 0.5; }
        .ve-occ.sold_out::after { content: ' · uitverkocht'; opacity: 0.7; }
        .ve-right { text-align: right; font-size: 12px; white-space: nowrap; }
      `}</style>
      <div class="toolbar">
        <h2>{venue.name}</h2>
        <PublishedPill published={venue.published} />
      </div>
      <p style="font-size:13px;opacity:0.7;margin:0 0 1rem;">
        <a href="/admin/venues">← Terug naar venues</a>
      </p>
      <VenueForm venue={venue} />

      <section class="venue-events">
        <h3>
          Events ({sortedEvents.length})
          {sortedEvents.length > 0 && (
            <span style="font-weight:400;font-size:13px;opacity:0.7;">
              {' · '}
              {sortedEvents.filter((e) => nextOcc(e.id)).length} met upcoming
            </span>
          )}
        </h3>
        {sortedEvents.length === 0 ? (
          <p style="opacity:0.6;font-size:13px;">Geen events bij deze venue.</p>
        ) : (
          sortedEvents.map((e) => {
            const occs = occByEvent.get(e.id) ?? [];
            const next = nextOcc(e.id);
            const past = occs.length > 0 && !next;
            return (
              <div class="ve-row">
                <img
                  src={
                    e.imageUrl ??
                    'data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\'/>'
                  }
                  alt=""
                  class={`ve-thumb${e.imageUrl ? '' : ' empty'}`}
                />
                <div>
                  <div class="ve-title">
                    <a href={`/admin/events/${encodeURIComponent(e.id)}`}>{e.title}</a>
                  </div>
                  <div class="ve-meta">
                    {e.category} · {e.kind}
                    {e.featured ? ' · ⭐ featured' : ''}
                  </div>
                  <div class="ve-badges">
                    {!e.published && <span class="ve-badge">verborgen</span>}
                    {!e.imageUrl && <span class="ve-badge">geen image</span>}
                    {!e.description && <span class="ve-badge">geen beschrijving</span>}
                    {occs.length === 0 && <span class="ve-badge">geen occurrences</span>}
                    {past && <span class="ve-badge">alleen verleden</span>}
                  </div>
                  {occs.length > 0 && (
                    <div class="ve-occs">
                      {occs.map((o) => {
                        const isPast = o.startsAt.getTime() < now;
                        const cls = `ve-occ ${o.status === 'cancelled' ? 'cancelled' : ''} ${o.status === 'sold_out' ? 'sold_out' : ''} ${isPast ? 'past' : ''}`;
                        return (
                          <span class={cls.trim()}>
                            {fmtDate(o.startsAt)}
                            {o.room ? ` · ${o.room}` : ''}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div class="ve-right">
                  <PublishedPill published={e.published} />
                  <div style="margin-top:4px;opacity:0.7;">
                    {occs.length} {occs.length === 1 ? 'moment' : 'momenten'}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </section>

      <details style="margin-top:2rem;">
        <summary>Verwijderen</summary>
        <p style="font-size:13px;opacity:0.8;">
          Cascade: alle events bij deze venue, en hun saves/invites/series-koppelingen gaan ook weg.
        </p>
        <form
          method="post"
          action={`/admin/venues/${encodeURIComponent(venue.id)}/delete`}
          onsubmit="return confirm('Echt verwijderen? Cascade naar events.');"
        >
          <button type="submit" class="contrast outline">Permanent verwijderen</button>
        </form>
      </details>
    </Layout>
  );
});

adminUi.post('/venues/:id', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  await db
    .update(schema.venues)
    .set({
      slug: String(form.slug ?? '').trim(),
      name: String(form.name ?? '').trim(),
      address: String(form.address ?? '').trim(),
      lat: Number(form.lat ?? 0),
      lng: Number(form.lng ?? 0),
      description: (form.description as string) || null,
      imageUrl: (form.imageUrl as string) || null,
      categories: parseCategoriesField(String(form.categories ?? '')),
      type: parseEnumField(VENUE_TYPES, String(form.type ?? '')),
      dayNight: parseEnumField(DAY_NIGHT, String(form.dayNight ?? '')),
      city: parseEnumField(CITIES, String(form.city ?? '')) ?? 'amsterdam',
      wijk: parseEnumField(WIJKEN, String(form.wijk ?? '')),
      scene: parseEnumField(SCENES, String(form.scene ?? '')),
      capacity: parseEnumField(CAPACITIES, String(form.capacity ?? '')),
      subtype: parseTagsField(String(form.subtype ?? '')),
      website: (form.website as string) || null,
      instagram: form.instagram ? normalizeInstagram(String(form.instagram)) : null,
      priceNote: form.priceNote ? String(form.priceNote).trim() || null : null,
      agendaUrl: form.agendaUrl ? String(form.agendaUrl).trim() || null : null,
      published: form.published !== 'off',
    })
    .where(eq(schema.venues.id, id));
  return c.redirect(`/admin/venues/${encodeURIComponent(id)}`);
});

adminUi.post('/venues/:id/toggle', async (c) => {
  const id = c.req.param('id');
  const [venue] = await db
    .select({ published: schema.venues.published })
    .from(schema.venues)
    .where(eq(schema.venues.id, id))
    .limit(1);
  if (!venue) return c.notFound();
  await db
    .update(schema.venues)
    .set({ published: !venue.published })
    .where(eq(schema.venues.id, id));
  return c.redirect(c.req.header('referer') ?? '/admin/venues');
});

adminUi.post('/venues/:id/delete', async (c) => {
  const id = c.req.param('id');
  await db.delete(schema.venues).where(eq(schema.venues.id, id));
  return c.redirect('/admin/venues');
});

/**
 * "Haal op van URL" boven een formulier.
 *
 * Plak de pagina van de zaal of van het event, en Claude vult de velden
 * in — inclusief het adres en de coördinaten uit de JSON-LD, want die
 * staan er op de meeste sites gewoon in. Leeg gebleven velden zijn velden
 * die de pagina niet gaf: liever niets dan een gok, zeker bij een adres.
 *
 * Vult alleen wat nog leeg is, tenzij je "overschrijven" aanvinkt. Zo kan
 * je 'm loslaten op een half ingevuld formulier zonder je eigen werk
 * kwijt te raken.
 */
function UrlFillBar({ kind }: { kind: 'venue' | 'event' }) {
  return (
    <article style="padding:0.9rem 1rem;margin-bottom:1.25rem">
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
        <input
          type="url"
          id="fill-url"
          placeholder={
            kind === 'venue'
              ? 'https://… pagina van de zaal'
              : 'https://… pagina van het event'
          }
          style="flex:1;min-width:18em;margin:0"
        />
        <button type="button" id="fill-btn" class="outline" style="width:auto;margin:0">
          Haal op
        </button>
        <label style="display:flex;align-items:center;gap:0.35rem;margin:0;font-size:13px">
          <input type="checkbox" id="fill-overwrite" style="margin:0" />
          overschrijven
        </label>
      </div>
      <small id="fill-status" style="display:block;margin-top:0.5rem;opacity:0.75" />
      <script
        dangerouslySetInnerHTML={{
          __html: `
(function () {
  var kind = ${JSON.stringify(kind)};
  var btn = document.getElementById('fill-btn');
  var urlEl = document.getElementById('fill-url');
  var status = document.getElementById('fill-status');
  var overwriteEl = document.getElementById('fill-overwrite');

  // Vult een veld op naam. Leeg laten wat al ingevuld is, tenzij je
  // overschrijven aanvinkt — je eigen typewerk is meer waard dan de gok
  // van een model.
  function put(name, value) {
    if (value === null || value === undefined || value === '') return false;
    var el = document.querySelector('[name="' + name + '"]');
    if (!el) return false;
    if (el.value && !overwriteEl.checked) return false;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  btn.addEventListener('click', async function () {
    var url = (urlEl.value || '').trim();
    if (!url) { status.textContent = 'Plak eerst een URL.'; return; }
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    status.textContent = 'Pagina ophalen + Claude leest mee…';
    try {
      var res = await fetch('/admin/api/import/fields-from-url', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ url: url, kind: kind }),
      });
      var data = await res.json();
      if (!res.ok) { status.textContent = 'Fout: ' + (data.error || res.status); return; }
      var f = data.fields || {};
      var filled = 0;
      if (kind === 'venue') {
        if (put('name', f.name)) filled++;
        if (put('address', f.address)) filled++;
        if (put('lat', f.lat)) filled++;
        if (put('lng', f.lng)) filled++;
        if (put('description', f.description)) filled++;
        if (put('imageUrl', f.imageUrl)) filled++;
        if (put('website', f.website)) filled++;
      } else {
        if (put('title', f.title)) filled++;
        if (put('description', f.description)) filled++;
        if (put('occurrences[0].startsAt', f.startsAt)) filled++;
        if (put('occurrences[0].endsAt', f.endsAt)) filled++;
        if (put('occurrences[0].priceCents', f.priceCents)) filled++;
        if (put('occurrences[0].ticketUrl', f.ticketUrl)) filled++;
        if (put('imageUrl', f.imageUrl)) filled++;
      }
      var leeg = Object.keys(f).filter(function (k) { return f[k] === null; });
      status.textContent =
        filled + ' veld(en) ingevuld in ' + Math.round((data.durationMs || 0) / 1000) + 's' +
        (leeg.length ? ' · niet gevonden: ' + leeg.join(', ') : '') +
        (kind === 'venue' && f.name ? ' · venue: ' + f.name : '') +
        (kind === 'event' && f.venueName ? ' · venue op de pagina: ' + f.venueName + ' (zelf kiezen)' : '');
    } catch (err) {
      status.textContent = 'Fout: ' + err.message;
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  });
})();
`,
        }}
      />
    </article>
  );
}

function VenueForm({
  venue,
  prefillName,
}: {
  venue?: typeof schema.venues.$inferSelect;
  /** Naam zoals een gebruiker 'm invulde bij een aanmelding. Die naam
      nog een keer typen is het soort werk dat niemand hoort te doen. */
  prefillName?: string;
}) {
  const action = venue ? `/admin/venues/${encodeURIComponent(venue.id)}` : '/admin/venues/new';
  return (
    <form method="post" action={action}>
      <div class="grid-2">
        <label>
          Naam
          <input
            type="text"
            name="name"
            required
            value={venue?.name ?? prefillName ?? ''}
          />
        </label>
        <label>
          Slug (URL)
          <input type="text" name="slug" pattern="[a-z0-9-]+" value={venue?.slug ?? ''} />
        </label>
      </div>
      <label>
        Adres
        <input type="text" name="address" value={venue?.address ?? ''} />
      </label>
      <div class="grid-2">
        <label>
          Latitude
          <input type="number" name="lat" step="0.000001" value={venue?.lat ?? ''} />
        </label>
        <label>
          Longitude
          <input type="number" name="lng" step="0.000001" value={venue?.lng ?? ''} />
        </label>
      </div>
      <div class="grid-3">
        <label>
          Type
          <select name="type">
            <option value="" selected={!venue?.type}>—</option>
            {VENUE_TYPES.map((t) => (
              <option value={t} selected={venue?.type === t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          Dag / nacht
          <select name="dayNight">
            <option value="" selected={!venue?.dayNight}>—</option>
            {DAY_NIGHT.map((d) => (
              <option value={d} selected={venue?.dayNight === d}>{d}</option>
            ))}
          </select>
        </label>
        <label>
          Stad
          <select name="city">
            {CITIES.map((c) => (
              <option value={c} selected={(venue?.city ?? 'amsterdam') === c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label>
          Wijk
          <select name="wijk">
            <option value="" selected={!venue?.wijk}>—</option>
            {WIJKEN.map((w) => (
              <option value={w} selected={venue?.wijk === w}>{w}</option>
            ))}
          </select>
        </label>
      </div>
      <div class="grid-2">
        <label>
          Scene
          <select name="scene">
            <option value="" selected={!venue?.scene}>—</option>
            {SCENES.map((s) => (
              <option value={s} selected={venue?.scene === s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Capacity
          <select name="capacity">
            <option value="" selected={!venue?.capacity}>—</option>
            {CAPACITIES.map((c) => (
              <option value={c} selected={venue?.capacity === c}>{c}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Categorieën (comma-separated, uit: Muziek, Theater, Literatuur, Film)
        <input
          type="text"
          name="categories"
          value={(venue?.categories ?? []).join(', ')}
        />
      </label>
      <label>
        Subtype-tags (comma-separated, vrij — bv. techno, queer, arthouse)
        <input
          type="text"
          name="subtype"
          value={(venue?.subtype ?? []).join(', ')}
        />
      </label>
      <label>
        Beschrijving
        <textarea name="description" rows={3}>{venue?.description ?? ''}</textarea>
      </label>
      <div class="grid-2">
        <label>
          Website
          <input
            type="url"
            name="website"
            placeholder="https://venue.nl"
            value={venue?.website ?? ''}
          />
        </label>
        <label>
          Instagram (handle, zonder @)
          <input
            type="text"
            name="instagram"
            placeholder="paradiso"
            value={venue?.instagram ?? ''}
          />
        </label>
      </div>
      <label>
        Prijs-noot (default voor alle events — bv. "lidmaatschap vereist")
        <input
          type="text"
          name="priceNote"
          placeholder="leeg = niets onder de prijs"
          value={venue?.priceNote ?? ''}
        />
      </label>
      <label>
        Agenda-URL (voor LLM-import — alleen musea + galleries)
        <input
          type="url"
          name="agendaUrl"
          placeholder="https://venue.nl/tentoonstellingen"
          value={venue?.agendaUrl ?? ''}
        />
        {venue?.agendaUrl && venue?.id && (
          <small>
            <a
              href={`/admin/import?venueId=${encodeURIComponent(venue.id)}&url=${encodeURIComponent(venue.agendaUrl)}`}
            >
              → Open import met deze URL
            </a>
            {venue.lastImportedAt && (
              <span style="opacity:0.7;margin-left:1em">
                Laatst gesynced: {venue.lastImportedAt.toISOString().slice(0, 10)}
              </span>
            )}
          </small>
        )}
      </label>
      <ImageUrlField
        name="imageUrl"
        kind="venues"
        currentUrl={venue?.imageUrl ?? ''}
      />
      {!venue && (
        <label>
          ID (optioneel — leeg laten voor auto uit slug)
          <input type="text" name="id" />
        </label>
      )}
      <label>
        <input type="checkbox" name="published" checked={venue?.published ?? true} />
        Live
      </label>
      <button type="submit">{venue ? 'Opslaan' : 'Venue aanmaken'}</button>
    </form>
  );
}

// ─── Series ─────────────────────────────────────────────────────────────

adminUi.get('/series', async (c) => {
  const rows = await db
    .select()
    .from(schema.series)
    .orderBy(asc(schema.series.startsAt), asc(schema.series.name));
  return c.html(
    <Layout title="Series" active="series">
      <div class="toolbar">
        <h2>Series</h2>
        <a href="/admin/series/new" role="button">+ Nieuwe serie</a>
      </div>
      <table>
        <thead>
          <tr>
            <th>Naam</th>
            <th>Periode</th>
            <th>Categorieën</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr class={s.published ? '' : 'row-unpub'}>
              <td><a href={`/admin/series/${encodeURIComponent(s.id)}`}>{s.name}</a></td>
              <td style="font-size:12px;opacity:0.8;">
                {s.startsAt ? fmtDate(s.startsAt) : '—'} → {s.endsAt ? fmtDate(s.endsAt) : '—'}
              </td>
              <td style="font-size:12px;">{s.categories.join(', ')}</td>
              <td><PublishedPill published={s.published} /></td>
              <td class="actions">
                <form method="post" action={`/admin/series/${encodeURIComponent(s.id)}/toggle`}>
                  <button type="submit" class="secondary outline">
                    {s.published ? 'Uitzetten' : 'Aanzetten'}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Layout>
  );
});

adminUi.get('/series/new', (c) =>
  c.html(
    <Layout title="Nieuwe serie" active="series">
      <h2>Nieuwe serie</h2>
      <SeriesForm />
    </Layout>
  )
);

adminUi.post('/series/new', async (c) => {
  const form = await c.req.parseBody();
  const name = String(form.name ?? '').trim();
  if (!name) {
    return c.html(<Layout title="Fout"><p>Naam verplicht.</p></Layout>, 400);
  }
  const id = String(form.id ?? '').trim() || `series-${slugify(name)}` || `series-${shortId()}`;
  const slug = String(form.slug ?? '').trim() || slugify(name) || id;
  await db.insert(schema.series).values({
    id,
    slug,
    name,
    description: (form.description as string) || null,
    imageUrl: (form.imageUrl as string) || null,
    startsAt: fromDateTimeLocal(String(form.startsAt ?? '')),
    endsAt: fromDateTimeLocal(String(form.endsAt ?? '')),
    categories: parseCategoriesField(String(form.categories ?? '')),
    published: form.published === 'on',
    featured: form.featured === 'on',
  });
  return c.redirect(`/admin/series/${encodeURIComponent(id)}`);
});

adminUi.get('/series/:id', async (c) => {
  const id = c.req.param('id');
  const [series] = await db
    .select()
    .from(schema.series)
    .where(eq(schema.series.id, id))
    .limit(1);
  if (!series) return c.notFound();

  // Gekoppelde events (alle, ook verleden). startsAt komt uit de
  // eerstvolgende occurrence (of de oudste als alle voorbij zijn).
  const linkedRaw = await db
    .select({
      id: schema.events.id,
      title: schema.events.title,
      startsAt: schema.occurrences.startsAt,
      published: schema.events.published,
      venueName: schema.venues.name,
    })
    .from(schema.eventsInSeries)
    .innerJoin(schema.events, eq(schema.events.id, schema.eventsInSeries.eventId))
    .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .leftJoin(
      schema.occurrences,
      eq(schema.occurrences.eventId, schema.events.id)
    )
    .where(eq(schema.eventsInSeries.seriesId, id))
    .orderBy(asc(schema.occurrences.startsAt));
  // Eén rij per event (eerste occurrence). leftJoin geeft mogelijk
  // meerdere rijen per event als er meerdere occurrences zijn.
  const seenLinked = new Set<string>();
  const linked = linkedRaw.filter((r) => {
    if (seenLinked.has(r.id)) return false;
    seenLinked.add(r.id);
    return true;
  });

  // Beschikbare events om te koppelen — toekomst-only.
  const linkedIds = new Set(linked.map((l) => l.id));
  const availableRaw = await db
    .select({
      id: schema.events.id,
      title: schema.events.title,
      startsAt: schema.occurrences.startsAt,
      venueName: schema.venues.name,
    })
    .from(schema.events)
    .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .innerJoin(
      schema.occurrences,
      eq(schema.occurrences.eventId, schema.events.id)
    )
    .where(gte(schema.occurrences.startsAt, new Date()))
    .orderBy(asc(schema.occurrences.startsAt));
  const seenAvail = new Set<string>();
  const available = availableRaw.filter((e) => {
    if (linkedIds.has(e.id)) return false;
    if (seenAvail.has(e.id)) return false;
    seenAvail.add(e.id);
    return true;
  });

  return c.html(
    <Layout title={series.name} active="series">
      <div class="toolbar">
        <h2>{series.name}</h2>
        <PublishedPill published={series.published} />
      </div>
      <SeriesForm series={series} />

      <article style="margin-top:1.5rem;">
        <header>Gekoppelde events ({linked.length})</header>
        {linked.length === 0 ? (
          <p style="opacity:0.7;">Nog geen events gekoppeld.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Wanneer</th>
                <th>Titel</th>
                <th>Venue</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {linked.map((e) => (
                <tr class={e.published ? '' : 'row-unpub'}>
                  <td style="white-space:nowrap;">{fmtDate(e.startsAt)}</td>
                  <td><a href={`/admin/events/${encodeURIComponent(e.id)}`}>{e.title}</a></td>
                  <td>{e.venueName}</td>
                  <td class="actions">
                    <form method="post" action={`/admin/series/${encodeURIComponent(series.id)}/unlink`}>
                      <input type="hidden" name="eventId" value={e.id} />
                      <button type="submit" class="contrast outline">Ontkoppelen</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form method="post" action={`/admin/series/${encodeURIComponent(series.id)}/link`} style="margin-top:1rem;">
          <div class="grid-2" style="grid-template-columns: 1fr auto;">
            <select name="eventId" required>
              <option value="">— kies event —</option>
              {available.map((e) => (
                <option value={e.id}>
                  {fmtDate(e.startsAt)} — {e.title} ({e.venueName})
                </option>
              ))}
            </select>
            <button type="submit">Koppelen</button>
          </div>
        </form>
      </article>

      <details style="margin-top:2rem;">
        <summary>Verwijderen</summary>
        <p style="font-size:13px;opacity:0.8;">
          Verwijdert de serie + alle koppelingen. Events zelf blijven.
        </p>
        <form
          method="post"
          action={`/admin/series/${encodeURIComponent(series.id)}/delete`}
          onsubmit="return confirm('Echt verwijderen?');"
        >
          <button type="submit" class="contrast outline">Permanent verwijderen</button>
        </form>
      </details>
    </Layout>
  );
});

adminUi.post('/series/:id', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  await db
    .update(schema.series)
    .set({
      slug: String(form.slug ?? '').trim(),
      name: String(form.name ?? '').trim(),
      description: (form.description as string) || null,
      imageUrl: (form.imageUrl as string) || null,
      startsAt: fromDateTimeLocal(String(form.startsAt ?? '')),
      endsAt: fromDateTimeLocal(String(form.endsAt ?? '')),
      categories: parseCategoriesField(String(form.categories ?? '')),
      published: form.published === 'on',
      featured: form.featured === 'on',
    })
    .where(eq(schema.series.id, id));
  return c.redirect(`/admin/series/${encodeURIComponent(id)}`);
});

adminUi.post('/series/:id/toggle', async (c) => {
  const id = c.req.param('id');
  const [series] = await db
    .select({ published: schema.series.published })
    .from(schema.series)
    .where(eq(schema.series.id, id))
    .limit(1);
  if (!series) return c.notFound();
  await db
    .update(schema.series)
    .set({ published: !series.published })
    .where(eq(schema.series.id, id));
  return c.redirect(c.req.header('referer') ?? '/admin/series');
});

adminUi.post('/series/:id/delete', async (c) => {
  const id = c.req.param('id');
  await db.delete(schema.series).where(eq(schema.series.id, id));
  return c.redirect('/admin/series');
});

adminUi.post('/series/:id/link', async (c) => {
  const seriesId = c.req.param('id');
  const form = await c.req.parseBody();
  const eventId = String(form.eventId ?? '');
  if (!eventId) return c.redirect(`/admin/series/${encodeURIComponent(seriesId)}`);
  await db
    .insert(schema.eventsInSeries)
    .values({ eventId, seriesId })
    .onConflictDoNothing();
  return c.redirect(`/admin/series/${encodeURIComponent(seriesId)}`);
});

adminUi.post('/series/:id/unlink', async (c) => {
  const seriesId = c.req.param('id');
  const form = await c.req.parseBody();
  const eventId = String(form.eventId ?? '');
  await db
    .delete(schema.eventsInSeries)
    .where(
      and(
        eq(schema.eventsInSeries.seriesId, seriesId),
        eq(schema.eventsInSeries.eventId, eventId)
      )
    );
  return c.redirect(`/admin/series/${encodeURIComponent(seriesId)}`);
});

function SeriesForm({
  series,
}: {
  series?: typeof schema.series.$inferSelect;
}) {
  const action = series ? `/admin/series/${encodeURIComponent(series.id)}` : '/admin/series/new';
  return (
    <form method="post" action={action}>
      <div class="grid-2">
        <label>
          Naam
          <input type="text" name="name" required value={series?.name ?? ''} />
        </label>
        <label>
          Slug (URL)
          <input type="text" name="slug" pattern="[a-z0-9-]+" value={series?.slug ?? ''} />
        </label>
      </div>
      <div class="grid-2">
        <label>
          Start (optioneel)
          <input
            type="datetime-local"
            name="startsAt"
            value={toDateTimeLocal(series?.startsAt ?? null)}
          />
        </label>
        <label>
          Eind (optioneel — leeg = doorlopend)
          <input
            type="datetime-local"
            name="endsAt"
            value={toDateTimeLocal(series?.endsAt ?? null)}
          />
        </label>
      </div>
      <label>
        Categorieën (comma-separated)
        <input
          type="text"
          name="categories"
          value={(series?.categories ?? []).join(', ')}
        />
      </label>
      <label>
        Beschrijving
        <textarea name="description" rows={3}>{series?.description ?? ''}</textarea>
      </label>
      <ImageUrlField
        name="imageUrl"
        kind="series"
        currentUrl={series?.imageUrl ?? ''}
      />
      {!series && (
        <label>
          ID (optioneel — leeg laten voor auto)
          <input type="text" name="id" placeholder="series-…" />
        </label>
      )}
      <fieldset>
        <label>
          <input type="checkbox" name="published" checked={series?.published ?? true} />
          Live (verschijnt in de app)
        </label>
        <label>
          <input type="checkbox" name="featured" checked={series?.featured ?? false} />
          Featured — top-strook in Venues-tab (alleen voor periode-festivals zoals ADE/IDFA/Holland Festival; mini-series rond een opening uitlaten)
        </label>
      </fieldset>
      <button type="submit">{series ? 'Opslaan' : 'Serie aanmaken'}</button>
    </form>
  );
}

// ─── Import (LLM-extract van URL) ──────────────────────────────────

adminUi.get('/import', async (c) => {
  // Lijst alle musea + galleries voor de venue-selector. Andere
  // venue-types horen niet bij dit flow (die hebben event-feeds).
  const venues = await db
    .select({
      id: schema.venues.id,
      name: schema.venues.name,
      type: schema.venues.type,
      agendaUrl: schema.venues.agendaUrl,
      lastImportedAt: schema.venues.lastImportedAt,
    })
    .from(schema.venues)
    .where(inArray(schema.venues.type, ['museum', 'galerie']))
    .orderBy(asc(schema.venues.name));

  // Querystring-prefill: ?venueId=…&url=… (komt vanaf venue-pagina).
  const preselectedId = c.req.query('venueId') ?? '';
  const preselectedUrl = c.req.query('url') ?? '';

  // Inline data-map voor de client-side: venueId → agendaUrl, zodat
  // we de URL automatisch invullen bij venue-keuze.
  const venueAgendaMap: Record<string, string> = {};
  for (const v of venues) {
    if (v.agendaUrl) venueAgendaMap[v.id] = v.agendaUrl;
  }

  // Aanmeldingen uit de importflow in de app (fase 6). Openstaande eerst,
  // daarna de afgehandelde — je komt hier om de nieuwe te doen.
  const submissions = await db
    .select({
      id: schema.eventSubmissions.id,
      title: schema.eventSubmissions.title,
      artists: schema.eventSubmissions.artists,
      venueName: schema.eventSubmissions.venueName,
      venueId: schema.eventSubmissions.venueId,
      date: schema.eventSubmissions.date,
      time: schema.eventSubmissions.time,
      city: schema.eventSubmissions.city,
      source: schema.eventSubmissions.source,
      status: schema.eventSubmissions.status,
      eventId: schema.eventSubmissions.eventId,
      createdAt: schema.eventSubmissions.createdAt,
      /** Hoeveel mensen hier al "ik ga" op hebben. Dat is het signaal dat
          dit geen typefout is maar een avond waar mensen op wachten. */
      waiting: sql<number>`(
        select count(*)::int from submission_going
        where submission_going.submission_id = ${schema.eventSubmissions.id}
      )`,
    })
    .from(schema.eventSubmissions)
    .orderBy(
      sql`case when ${schema.eventSubmissions.status} = 'new' then 0 else 1 end`,
      desc(schema.eventSubmissions.createdAt)
    )
    .limit(50);
  const openCount = submissions.filter((s) => s.status === 'new').length;

  return c.html(
    <Layout title="Import" active="import">
      <h2>LLM-import voor tentoonstellingen</h2>
      <p style="opacity:0.7;max-width:60ch">
        Plak een URL van een museum- of galerie-agenda. De server haalt
        de pagina op (Playwright als 't een SPA is) en laat Claude alle
        tentoonstellingen extraheren — titel, datums, beschrijving,
        image. Daarna kun je per-item bevestigen en bulk-inserten.
      </p>
      <form id="extract-form">
        <label>
          Venue (museum of galerie)
          <input
            type="text"
            list="venue-list"
            name="venueLabel"
            id="venueLabel"
            placeholder="Begin te typen…"
            autocomplete="off"
            value={
              preselectedId
                ? venues.find((v) => v.id === preselectedId)?.name ?? ''
                : ''
            }
            required
          />
          <datalist id="venue-list">
            {venues.map((v) => (
              <option
                value={`${v.name} — ${v.type} · laatst: ${fmtRelative(v.lastImportedAt)}`}
                data-id={v.id}
              />
            ))}
          </datalist>
          <input type="hidden" name="venueId" id="venueId" value={preselectedId} />
          <small style="opacity:0.7">
            Datalist met alle {venues.length} musea + galleries — typ naam om te zoeken.
          </small>
        </label>
        <label>
          URL van de agenda-/tentoonstellings-pagina
          <input
            type="url"
            name="url"
            id="urlField"
            placeholder="https://www.stedelijk.nl/nl/nu-te-zien"
            value={preselectedUrl}
            required
          />
          <small style="opacity:0.7">
            Wordt automatisch ingevuld als de venue een opgeslagen agenda-URL heeft.
          </small>
        </label>
        <button type="submit" id="extract-btn">
          Pak tentoonstellingen op
        </button>
      </form>

      <script
        dangerouslySetInnerHTML={{
          __html: `window.__venueAgendaMap = ${JSON.stringify(venueAgendaMap)};
window.__venueLabelToId = ${JSON.stringify(
            Object.fromEntries(
              venues.map((v) => [
                `${v.name} — ${v.type} · laatst: ${fmtRelative(v.lastImportedAt)}`,
                v.id,
              ]),
            ),
          )};
const venueLabel = document.getElementById('venueLabel');
const venueId = document.getElementById('venueId');
const urlField = document.getElementById('urlField');
venueLabel.addEventListener('input', () => {
  const id = window.__venueLabelToId[venueLabel.value];
  if (id) {
    venueId.value = id;
    const url = window.__venueAgendaMap[id];
    if (url && !urlField.value) urlField.value = url;
  } else {
    venueId.value = '';
  }
});`,
        }}
      />

      <div id="status" style="margin-top:1em"></div>
      <div id="result" style="margin-top:1em"></div>

      <script
        dangerouslySetInnerHTML={{
          __html: `
const form = document.getElementById('extract-form');
const btn = document.getElementById('extract-btn');
const status = document.getElementById('status');
const result = document.getElementById('result');

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const url = fd.get('url');
  const venueId = fd.get('venueId');
  if (!url || !venueId) {
    status.innerHTML = '<mark>Kies eerst een venue uit de lijst (typen → selecteer een suggestie).</mark>';
    return;
  }
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  status.textContent = 'Pagina ophalen + Claude analyseert…';
  result.innerHTML = '';
  try {
    const res = await fetch('/admin/api/import/extract-from-url', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (!res.ok) {
      status.innerHTML = '<mark>Fout: ' + esc(data.error || res.status) + '</mark>';
      return;
    }
    status.innerHTML = 'Klaar in ' + Math.round(data.durationMs/1000) + 's · fetch=' + data.fetchMethod + ' · ' + data.exhibitions.length + ' items · ' + data.promptTokens + ' tokens in / ' + data.completionTokens + ' uit';

    // Render review-tabel
    const items = data.exhibitions;
    if (items.length === 0) {
      result.innerHTML = '<p><em>Geen tentoonstellingen gevonden.</em></p>';
      return;
    }
    let html = '<form id="import-form"><table><thead><tr><th></th><th>Titel</th><th>Datums</th><th>Cat</th><th>Beschrijving</th><th>Image</th></tr></thead><tbody>';
    items.forEach((it, idx) => {
      html += '<tr>';
      html += '<td><input type="checkbox" name="pick" value="' + idx + '" checked></td>';
      html += '<td><input type="text" name="title-' + idx + '" value="' + esc(it.title) + '" style="width:200px"></td>';
      html += '<td><input type="date" name="startDate-' + idx + '" value="' + esc(it.startDate || '') + '" style="width:140px"> – <input type="date" name="endDate-' + idx + '" value="' + esc(it.endDate || '') + '" style="width:140px"></td>';
      html += '<td><select name="category-' + idx + '">' + ['Kunst','Theater','Literatuur','Film','Muziek'].map(c => '<option' + (c === it.category ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></td>';
      html += '<td><textarea name="description-' + idx + '" rows="2" style="width:280px">' + esc(it.description || '') + '</textarea></td>';
      html += '<td>' + (it.imageUrl ? '<img src="' + esc(it.imageUrl) + '" style="max-width:80px;max-height:60px">' : '—') + '<input type="hidden" name="imageUrl-' + idx + '" value="' + esc(it.imageUrl || '') + '"><input type="hidden" name="sourceUrl-' + idx + '" value="' + esc(it.sourceUrl || '') + '"></td>';
      html += '</tr>';
    });
    html += '</tbody></table>';
    html += '<button type="submit" id="import-btn">Importeer geselecteerde</button>';
    html += '</form>';
    result.innerHTML = html;

    document.getElementById('import-form').addEventListener('submit', async (e2) => {
      e2.preventDefault();
      const fd2 = new FormData(e2.target);
      const picked = fd2.getAll('pick');
      const exhibitions = picked.map(idx => ({
        title: fd2.get('title-' + idx),
        startDate: fd2.get('startDate-' + idx) || null,
        endDate: fd2.get('endDate-' + idx) || null,
        description: fd2.get('description-' + idx) || null,
        imageUrl: fd2.get('imageUrl-' + idx) || null,
        sourceUrl: fd2.get('sourceUrl-' + idx) || null,
        category: fd2.get('category-' + idx),
      }));
      const importBtn = document.getElementById('import-btn');
      importBtn.disabled = true;
      importBtn.setAttribute('aria-busy', 'true');
      const r2 = await fetch('/admin/api/import/exhibitions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ venueId, exhibitions }),
      });
      const d2 = await r2.json();
      importBtn.removeAttribute('aria-busy');
      importBtn.disabled = false;
      if (!r2.ok) {
        status.innerHTML += '<br><mark>Import-fout: ' + esc(d2.error || r2.status) + '</mark>';
        return;
      }
      status.innerHTML += '<br><strong>Klaar:</strong> ' + d2.inserted + ' inserted, ' + d2.updated + ' updated, ' + d2.errors.length + ' errors';
      if (d2.errors.length > 0) {
        status.innerHTML += '<br>' + d2.errors.map(e => esc(e.title) + ': ' + esc(e.error)).join('<br>');
      }
    });
  } catch (err) {
    status.innerHTML = '<mark>Fout: ' + esc(err.message) + '</mark>';
  } finally {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
  }
});
`,
        }}
      />

      <hr />

      <p style="opacity:0.7">
        Wat gebruikers zelf aanmelden heeft z'n eigen pagina:{' '}
        <a href="/admin/aanmeldingen">Aanmeldingen</a>.
      </p>
    </Layout>,
  );
});

/**
 * Aanmelding afvinken. Twee statussen: `handled` (event aangemaakt of
 * anders afgedaan) en `rejected` (geen event). Meer smaken heeft dit niet
 * nodig — de lijst is een werkvoorraad, geen administratie.
 */
/** "3d geleden" — stond eerst binnen de import-handler, maar de
    aanmeldingen-pagina heeft 'm ook nodig. */
function fmtRelative(d: Date | null): string {
  if (!d) return 'nooit';
  const days = Math.floor((Date.now() - d.getTime()) / (24 * 3600_000));
  if (days < 1) return 'vandaag';
  if (days < 7) return `${days}d geleden`;
  if (days < 30) return `${Math.floor(days / 7)}w geleden`;
  if (days < 365) return `${Math.floor(days / 30)}m geleden`;
  return `${Math.floor(days / 365)}j geleden`;
}

/* ═══════════════════════════════════════════════════════════════════════
 * /admin/aanmeldingen — wat gebruikers zelf aanmeldden
 * ═══════════════════════════════════════════════════════════════════ */

/**
 * Events die iemand via de share-sheet of de poster-scanner aanmeldde
 * omdat Andreas ze nog niet kende.
 *
 * Dit is een werkvoorraad, geen administratie: openstaande bovenaan, en
 * per rij de drie dingen die je kan doen. "Maak event" is de hoofdweg en
 * neemt alles mee wat de gebruiker al invulde — opslaan koppelt de
 * aanmelding en zet het event bij iedereen die erop wacht in de plannen.
 *
 * Kennen we de venue niet, dan staat dat er, met een knop die 'm alvast
 * voorgevuld aanmaakt. Zonder venue kan je namelijk geen event opslaan.
 */
adminUi.get('/aanmeldingen', async (c) => {
  const rows = await db
    .select({
      id: schema.eventSubmissions.id,
      title: schema.eventSubmissions.title,
      artists: schema.eventSubmissions.artists,
      venueName: schema.eventSubmissions.venueName,
      venueId: schema.eventSubmissions.venueId,
      date: schema.eventSubmissions.date,
      time: schema.eventSubmissions.time,
      city: schema.eventSubmissions.city,
      source: schema.eventSubmissions.source,
      status: schema.eventSubmissions.status,
      eventId: schema.eventSubmissions.eventId,
      createdAt: schema.eventSubmissions.createdAt,
      waiting: sql<number>`(
        select count(*)::int from submission_going
        where submission_going.submission_id = ${schema.eventSubmissions.id}
      )`,
    })
    .from(schema.eventSubmissions)
    .orderBy(
      sql`case when ${schema.eventSubmissions.status} = 'new' then 0 else 1 end`,
      desc(schema.eventSubmissions.createdAt)
    )
    .limit(100);
  const open = rows.filter((r) => r.status === 'new').length;
  const fout = c.req.query('fout');

  return c.html(
    <Layout title="Aanmeldingen" active="aanmeldingen">
      <div class="toolbar">
        <h2>
          Aanmeldingen {open > 0 ? <mark>{open} open</mark> : null}
        </h2>
      </div>
      <p style="opacity:0.7;max-width:70ch">
        Events die gebruikers zelf toevoegden omdat Andreas ze nog niet
        kende. Dit zijn <em>aanmeldingen</em>, geen events: alleen de velden
        die de privacygrens doorkomen (titel, artiest, venue, datum, tijd,
        stad). Het gedeelde bestand en de OCR-tekst blijven op het toestel
        van de gebruiker — hun ticket zien wij dus nooit.
      </p>
      <p style="opacity:0.7;max-width:70ch">
        Wie een aanmelding deed heeft die avond <strong>al in z'n
        plannen</strong> staan, met z'n ticket eraan. Maak je er een event
        van, dan verhuist dat plan mee naar een echte voorstelling. Wijs je
        het af, dan verdwijnt het uit hun agenda — doe dat dus alleen als
        het echt geen event is.
      </p>
      {fout === 'event' ? (
        <p>
          <mark>Dat event-id bestaat niet.</mark>
        </p>
      ) : null}

      {rows.length === 0 ? (
        <p style="opacity:0.6">Nog niets aangemeld.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Wat</th>
              <th>Waar</th>
              <th>Wanneer</th>
              <th>Via</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((sub) => {
              const newEventUrl =
                `/admin/events/new?sub=${encodeURIComponent(sub.id)}` +
                `&title=${encodeURIComponent(sub.title ?? '')}` +
                `&venueId=${encodeURIComponent(sub.venueId ?? '')}` +
                `&date=${encodeURIComponent(sub.date ?? '')}` +
                `&time=${encodeURIComponent(sub.time ?? '')}`;
              const newVenueUrl =
                `/admin/venues/new?name=${encodeURIComponent(sub.venueName ?? '')}` +
                `&city=${encodeURIComponent(sub.city ?? '')}`;
              return (
                <tr style={sub.status === 'new' ? '' : 'opacity:0.45'}>
                  <td>
                    <strong>{sub.title ?? '—'}</strong>
                    {sub.artists.length > 0 ? (
                      <>
                        <br />
                        <small style="opacity:0.7">
                          {sub.artists.join(', ')}
                        </small>
                      </>
                    ) : null}
                  </td>
                  <td>
                    {sub.venueName ?? '—'}
                    <br />
                    {sub.venueId ? (
                      <small style="opacity:0.6">bekende venue ✓</small>
                    ) : sub.venueName ? (
                      <small>
                        <mark>onbekend</mark>{' '}
                        <a href={newVenueUrl}>venue aanmaken →</a>
                      </small>
                    ) : (
                      <small style="opacity:0.6">geen venue ingevuld</small>
                    )}
                    {sub.city ? (
                      <>
                        <br />
                        <small style="opacity:0.7">{sub.city}</small>
                      </>
                    ) : null}
                  </td>
                  <td>
                    {sub.date ?? '—'}
                    {sub.time ? ` · ${sub.time}` : ''}
                    <br />
                    <small style="opacity:0.6">
                      {fmtRelative(sub.createdAt)}
                    </small>
                  </td>
                  <td>
                    <small>{sub.source ?? '—'}</small>
                    {sub.waiting > 0 ? (
                      <>
                        <br />
                        <small style="opacity:0.6">
                          {sub.waiting}{' '}
                          {sub.waiting === 1 ? 'wachtende' : 'wachtenden'}
                        </small>
                      </>
                    ) : null}
                  </td>
                  {/* `white-space:normal` omdat deze cel drie acties én
                      een invoerveld draagt: met nowrap duwt dat de tabel
                      het scherm uit in plaats van netjes te wikkelen. */}
                  <td class="actions" style="text-align:right;white-space:normal">
                    {sub.status === 'new' ? (
                      <>
                        <a
                          href={newEventUrl}
                          role="button"
                        >
                          Maak event
                        </a>{' '}
                        <form
                          method="post"
                          action={`/admin/aanmeldingen/${encodeURIComponent(sub.id)}/link`}
                        >
                          <input
                            type="text"
                            name="eventId"
                            placeholder="bestaand event-id"
                            required
                            class="inline-input"
                          />{' '}
                          <button type="submit" class="outline">
                            Koppel
                          </button>
                        </form>{' '}
                        <form
                          method="post"
                          action={`/admin/aanmeldingen/${encodeURIComponent(sub.id)}/rejected`}
                        >
                          <button type="submit" class="outline secondary">
                            Geen event
                          </button>
                        </form>
                      </>
                    ) : sub.eventId ? (
                      <a
                        href={`/admin/events/${encodeURIComponent(sub.eventId)}`}
                      >
                        <small>naar event →</small>
                      </a>
                    ) : (
                      <small style="opacity:0.6">{sub.status}</small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Layout>
  );
});

/**
 * Koppel een aanmelding aan een echt event.
 *
 * Dit is de brug uit de wachtkamer: iedereen die "ik ga" op de aanmelding
 * had, krijgt een echte `attendance`-rij op de eerstvolgende voorstelling
 * van dat event. Zonder deze stap blijft hun plan voor altijd staan op iets
 * dat nooit een event wordt, en dat is precies de belofte die we niet
 * willen breken.
 */
async function linkSubmissionToEvent(
  submissionId: string,
  eventId: string
): Promise<void> {
  // De eerstvolgende voorstelling; is alles geweest, dan de laatste. Een
  // aanmelding gaat over één avond, maar wélke weet alleen een mens — en
  // die heeft net het event aangemaakt.
  const occurrences = await db
    .select({ id: schema.occurrences.id, startsAt: schema.occurrences.startsAt })
    .from(schema.occurrences)
    .where(eq(schema.occurrences.eventId, eventId))
    .orderBy(schema.occurrences.startsAt);
  const now = Date.now();
  const target =
    occurrences.find((o) => o.startsAt.getTime() >= now) ??
    occurrences[occurrences.length - 1];

  await db
    .update(schema.eventSubmissions)
    .set({ status: 'handled', handledAt: new Date(), eventId })
    .where(eq(schema.eventSubmissions.id, submissionId));

  if (!target) return;
  const waiting = await db
    .select({ userId: schema.submissionGoing.userId })
    .from(schema.submissionGoing)
    .where(eq(schema.submissionGoing.submissionId, submissionId));
  if (waiting.length === 0) return;
  await db
    .insert(schema.attendance)
    .values(
      waiting.map((w) => ({
        userId: w.userId,
        occurrenceId: target.id,
        source: 'share' as const,
      }))
    )
    .onConflictDoNothing();
}

/** Koppelen op een event-id dat je zelf intypt of plakt. */
adminUi.post('/aanmeldingen/:id/link', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  const key = typeof form.eventId === 'string' ? form.eventId.trim() : '';
  if (!key) return c.redirect('/admin/aanmeldingen');

  const [event] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(eq(schema.events.id, key))
    .limit(1);
  if (!event) return c.redirect('/admin/aanmeldingen?fout=event');

  await linkSubmissionToEvent(id, event.id);
  return c.redirect('/admin/aanmeldingen');
});

adminUi.post('/aanmeldingen/:id/:status', async (c) => {
  const id = c.req.param('id');
  const status = c.req.param('status');
  if (status !== 'handled' && status !== 'rejected') {
    return c.redirect('/admin/aanmeldingen');
  }
  await db
    .update(schema.eventSubmissions)
    .set({ status, handledAt: new Date() })
    .where(eq(schema.eventSubmissions.id, id));
  return c.redirect('/admin/aanmeldingen');
});

/* ═══════════════════════════════════════════════════════════════════════
 * /admin/insights — geaggregeerde inzichten voor het Andreas-team.
 * Quick wins eerst: discovery-channel mix, trending events + venues,
 * genre/cat-trends per maand. Slow cadence (refresh op page-load,
 * geen realtime). Privacy: alleen totals + counts, geen user-IDs.
 * ═══════════════════════════════════════════════════════════════════ */

const NL_MONTHS_SHORT = [
  'jan', 'feb', 'mrt', 'apr', 'mei', 'jun',
  'jul', 'aug', 'sep', 'okt', 'nov', 'dec',
];

function ymToLabel(ym: string): string {
  // ym = "2026-05"
  const [y, m] = ym.split('-');
  const mi = Math.max(0, Math.min(11, Number(m) - 1));
  return `${NL_MONTHS_SHORT[mi]} '${y.slice(2)}`;
}

adminUi.get('/insights', async (c) => {
  // ─── 0. Growth — DAU / WAU / MAU ──────────────────────────────────
  // Actieve users op `users.last_seen_at` (NULL = nooit gezien sinds
  // tracking begon), gesplitst op anoniem versus account.
  //
  // Die splitsing is niet cosmetisch: sinds anoniem-eerst krijgt élke
  // installatie een user-rij. Zonder splitsing tellen deze tegels
  // installaties in plaats van mensen, en dan zegt "MAU" niets meer.
  const [growth] = (
    await db.execute(sql`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE NOT is_anonymous)::int AS accounts,
        COUNT(*) FILTER (WHERE is_anonymous)::int AS anon,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '24 hours'
        )::int AS dau,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '24 hours' AND NOT is_anonymous
        )::int AS dau_accounts,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '7 days'
        )::int AS wau,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '7 days' AND NOT is_anonymous
        )::int AS wau_accounts,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '30 days'
        )::int AS mau,
        COUNT(*) FILTER (
          WHERE last_seen_at >= NOW() - INTERVAL '30 days' AND NOT is_anonymous
        )::int AS mau_accounts
      FROM users
    `)
  ).rows as Array<{
    total: number;
    accounts: number;
    anon: number;
    dau: number;
    dau_accounts: number;
    wau: number;
    wau_accounts: number;
    mau: number;
    mau_accounts: number;
  }>;

  // Nieuwe signups en saves per dag — 30 dagen terug. Generate_series
  // vult lege dagen met 0 zodat de tabel monotoon scrollt.
  const dailyActivityRows = await db.execute(sql`
    WITH days AS (
      SELECT generate_series(
        DATE_TRUNC('day', NOW() - INTERVAL '29 days'),
        DATE_TRUNC('day', NOW()),
        INTERVAL '1 day'
      )::date AS day
    ),
    signups AS (
      SELECT DATE_TRUNC('day', created_at)::date AS day,
             COUNT(*)::int AS n,
             COUNT(*) FILTER (WHERE NOT is_anonymous)::int AS n_accounts
      FROM users
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY day
    ),
    saves_daily AS (
      SELECT DATE_TRUNC('day', created_at)::date AS day, COUNT(*)::int AS n
      FROM saves
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY day
    )
    SELECT
      d.day::text AS day,
      COALESCE(s.n, 0) AS signups,
      COALESCE(s.n_accounts, 0) AS signup_accounts,
      COALESCE(sd.n, 0) AS saves
    FROM days d
    LEFT JOIN signups s ON s.day = d.day
    LEFT JOIN saves_daily sd ON sd.day = d.day
    ORDER BY d.day DESC
  `);
  const dailyActivity = dailyActivityRows.rows as Array<{
    day: string;
    signups: number;
    signup_accounts: number;
    saves: number;
  }>;
  const maxSignups = Math.max(1, ...dailyActivity.map((r) => r.signups));
  const maxSaves = Math.max(1, ...dailyActivity.map((r) => r.saves));

  // ─── 1. Discovery-channel mix ─────────────────────────────────────
  // Per save-source: hoeveel saves zijn er via dat scherm gemaakt?
  // Legacy saves (vóór source-attributie, mei 2026) tellen we apart als
  // "onbekend" zodat de mix transparant is.
  const discoveryRows = await db.execute(sql`
    SELECT
      COALESCE(source::text, 'onbekend') AS source,
      COUNT(*)::int AS n
    FROM saves
    GROUP BY source
    ORDER BY n DESC
  `);
  const discovery = discoveryRows.rows as Array<{
    source: string;
    n: number;
  }>;
  const discoveryTotal = discovery.reduce((s, r) => s + r.n, 0);

  // ─── 2. Trending events (laatste 7 dagen) ─────────────────────────
  // Save-velocity: events met meeste saves in de laatste 7 dagen, plus
  // hoeveel unieke users + of er nog upcoming occurrences zijn (zodat
  // de redactie weet of 't actionable is om te pushen).
  const trendingEventsRows = await db.execute(sql`
    WITH recent AS (
      SELECT
        e.id,
        e.title,
        e.category::text AS category,
        v.name AS venue_name,
        v.slug AS venue_slug,
        COUNT(*)::int AS recent_saves,
        COUNT(DISTINCT s.user_id)::int AS unique_users
      FROM saves s
      JOIN occurrences o ON o.id = s.occurrence_id
      JOIN events e ON e.id = o.event_id
      JOIN venues v ON v.id = e.venue_id
      WHERE s.created_at >= NOW() - INTERVAL '7 days'
        AND e.published = true
        AND v.published = true
      GROUP BY e.id, e.title, e.category, v.name, v.slug
    )
    SELECT
      r.*,
      EXISTS (
        SELECT 1 FROM occurrences o2
        WHERE o2.event_id = r.id
          AND COALESCE(o2.ends_at, o2.starts_at + INTERVAL '4 hours') >= NOW()
          AND o2.status <> 'cancelled'
      ) AS has_upcoming
    FROM recent r
    ORDER BY recent_saves DESC, unique_users DESC
    LIMIT 25
  `);
  const trendingEvents = trendingEventsRows.rows as Array<{
    id: string;
    title: string;
    category: string;
    venue_name: string;
    venue_slug: string;
    recent_saves: number;
    unique_users: number;
    has_upcoming: boolean;
  }>;

  // ─── 3. Trending venues ───────────────────────────────────────────
  // Follower-groei (30d) + save-conversion (saves-totaal / followers-
  // totaal). Een hoge ratio = volgers zetten hun follow vaak om in een
  // concrete save. Lage ratio = followers maar weinig conversie.
  const trendingVenuesRows = await db.execute(sql`
    WITH followers AS (
      SELECT
        venue_id,
        COUNT(*)::int AS total_followers,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int
          AS new_30d
      FROM venue_follows
      WHERE state = 'volgen'
      GROUP BY venue_id
    ),
    venue_saves AS (
      SELECT e.venue_id, COUNT(*)::int AS total_saves
      FROM saves s
      JOIN occurrences o ON o.id = s.occurrence_id
      JOIN events e ON e.id = o.event_id
      GROUP BY e.venue_id
    )
    SELECT
      v.id, v.name, v.slug, v.type::text AS type,
      COALESCE(f.total_followers, 0) AS followers,
      COALESCE(f.new_30d, 0) AS new_followers_30d,
      COALESCE(vs.total_saves, 0) AS total_saves
    FROM venues v
    LEFT JOIN followers f ON f.venue_id = v.id
    LEFT JOIN venue_saves vs ON vs.venue_id = v.id
    WHERE v.published = true
      AND (COALESCE(f.total_followers, 0) > 0
           OR COALESCE(vs.total_saves, 0) > 0)
    ORDER BY new_followers_30d DESC, total_saves DESC, followers DESC
    LIMIT 25
  `);
  const trendingVenues = trendingVenuesRows.rows as Array<{
    id: string;
    name: string;
    slug: string;
    type: string | null;
    followers: number;
    new_followers_30d: number;
    total_saves: number;
  }>;

  // ─── 4. Genre/cat-trends per maand (6 maanden) ────────────────────
  // Per kalender-maand totaal saves per category. UI rendert als grid:
  // rij = maand, kolom = category. Mensen zien zo direct welke cat
  // bovenkomt seizoen-op-seizoen.
  const catTrendsRows = await db.execute(sql`
    SELECT
      TO_CHAR(DATE_TRUNC('month', s.created_at), 'YYYY-MM') AS month,
      e.category::text AS category,
      COUNT(*)::int AS n
    FROM saves s
    JOIN occurrences o ON o.id = s.occurrence_id
    JOIN events e ON e.id = o.event_id
    WHERE s.created_at >= DATE_TRUNC('month', NOW()) - INTERVAL '5 months'
    GROUP BY DATE_TRUNC('month', s.created_at), e.category
    ORDER BY month DESC, n DESC
  `);
  const catTrends = catTrendsRows.rows as Array<{
    month: string;
    category: string;
    n: number;
  }>;
  // Pivot: months × categories
  const monthsSet = new Set<string>();
  const catSet = new Set<string>();
  const cellMap = new Map<string, number>(); // key `${month}|${cat}` → n
  for (const r of catTrends) {
    monthsSet.add(r.month);
    catSet.add(r.category);
    cellMap.set(`${r.month}|${r.category}`, r.n);
  }
  const months = [...monthsSet].sort().reverse(); // newest first
  const cats = [...catSet].sort();

  // ─── 5. Wijken-heatmap — saves per stadsdeel per maand ────────────
  // Beleids-/cureer-input: welke stadsdelen worden meer of minder
  // bezocht over tijd. Venues zonder wijk vallen weg (NULL).
  const wijkRows = await db.execute(sql`
    SELECT
      TO_CHAR(DATE_TRUNC('month', s.created_at), 'YYYY-MM') AS month,
      v.wijk::text AS wijk,
      COUNT(*)::int AS n
    FROM saves s
    JOIN occurrences o ON o.id = s.occurrence_id
    JOIN events e ON e.id = o.event_id
    JOIN venues v ON v.id = e.venue_id
    WHERE s.created_at >= DATE_TRUNC('month', NOW()) - INTERVAL '5 months'
      AND v.wijk IS NOT NULL
    GROUP BY DATE_TRUNC('month', s.created_at), v.wijk
    ORDER BY month DESC, n DESC
  `);
  const wijkData = wijkRows.rows as Array<{
    month: string;
    wijk: string;
    n: number;
  }>;
  const wijkMonthsSet = new Set<string>();
  const wijkSet = new Set<string>();
  const wijkCellMap = new Map<string, number>();
  let wijkMaxCell = 0;
  for (const r of wijkData) {
    wijkMonthsSet.add(r.month);
    wijkSet.add(r.wijk);
    wijkCellMap.set(`${r.month}|${r.wijk}`, r.n);
    if (r.n > wijkMaxCell) wijkMaxCell = r.n;
  }
  const wijkMonths = [...wijkMonthsSet].sort().reverse();
  // Wijken in vaste volgorde: centrum / noord / oost / west / zuid /
  // zuidoost / nieuw-west / outer (zelfde als enum-definitie).
  const WIJK_ORDER = [
    'centrum',
    'noord',
    'oost',
    'west',
    'zuid',
    'zuidoost',
    'nieuw-west',
    'diemen',
    'amstelveen',
    'haarlem',
    'zaandam',
    'haarlemmermeer',
  ];
  const wijken = WIJK_ORDER.filter((w) => wijkSet.has(w)).concat(
    [...wijkSet].filter((w) => !WIJK_ORDER.includes(w))
  );

  // ─── 6. Editorial radar — niet-clique-saves ────────────────────────
  // Events met ≥5 saves in 7d waar de savers in ≥3 verschillende
  // vriend-clusters zitten. Hoog cluster-aantal = breed signaal (niet
  // één vriend-groep die elkaar napt) → kandidaat voor newsletter-pickup.
  const radarCandidatesRows = await db.execute(sql`
    SELECT
      e.id,
      e.title,
      e.category::text AS category,
      v.name AS venue_name,
      v.slug AS venue_slug,
      ARRAY_AGG(DISTINCT s.user_id) AS user_ids
    FROM saves s
    JOIN occurrences o ON o.id = s.occurrence_id
    JOIN events e ON e.id = o.event_id
    JOIN venues v ON v.id = e.venue_id
    WHERE s.created_at >= NOW() - INTERVAL '7 days'
      AND e.published = true
      AND v.published = true
    GROUP BY e.id, e.title, e.category, v.name, v.slug
    HAVING COUNT(DISTINCT s.user_id) >= 5
  `);
  const radarCandidates = radarCandidatesRows.rows as Array<{
    id: string;
    title: string;
    category: string;
    venue_name: string;
    venue_slug: string;
    user_ids: string[];
  }>;

  // Verzamel alle unieke savers en hun friendships in één query.
  const allSavers = new Set<string>();
  for (const c of radarCandidates) {
    for (const id of c.user_ids) allSavers.add(id);
  }
  type Edge = { a: string; b: string };
  const friendEdges: Edge[] = [];
  if (allSavers.size > 0) {
    // Parameter-gebonden i.p.v. sql.raw met string-concat — id's kunnen dan
    // nooit als SQL geïnterpreteerd worden (robuust, ook al zijn 't DB-id's).
    const saversArray = sql`ARRAY[${sql.join(
      [...allSavers].map((id) => sql`${id}`),
      sql`, `
    )}]::text[]`;
    const friendsRows = await db.execute(sql`
      SELECT from_user_id, to_user_id
      FROM friendships
      WHERE status = 'accepted'
        AND from_user_id = ANY(${saversArray})
        AND to_user_id   = ANY(${saversArray})
    `);
    for (const f of friendsRows.rows as Array<{
      from_user_id: string;
      to_user_id: string;
    }>) {
      friendEdges.push({ a: f.from_user_id, b: f.to_user_id });
    }
  }

  // Per kandidaat: bouw friend-graph op subset van savers, tel
  // connected components via union-find.
  function countComponents(userIds: string[]): number {
    const parent = new Map<string, string>();
    for (const u of userIds) parent.set(u, u);
    const find = (x: string): string => {
      let cur = x;
      while (parent.get(cur) !== cur) cur = parent.get(cur)!;
      // path compression
      let p = x;
      while (parent.get(p) !== cur) {
        const next = parent.get(p)!;
        parent.set(p, cur);
        p = next;
      }
      return cur;
    };
    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };
    const userSet = new Set(userIds);
    for (const e of friendEdges) {
      if (userSet.has(e.a) && userSet.has(e.b)) union(e.a, e.b);
    }
    const roots = new Set<string>();
    for (const u of userIds) roots.add(find(u));
    return roots.size;
  }

  const radar = radarCandidates
    .map((c) => ({
      ...c,
      saves: c.user_ids.length,
      components: countComponents(c.user_ids),
    }))
    .filter((c) => c.components >= 3)
    .sort((a, b) => {
      if (b.components !== a.components) return b.components - a.components;
      return b.saves - a.saves;
    })
    .slice(0, 20);

  // ─── 7. Zoekvraag & gaten in 't aanbod (zoek_logs: gids + MCP) ────
  // Wat mensen zochten (want-termen) en welke zoekopdrachten niets
  // opleverden (shownEventIds leeg) — dat laatste wijst op gaten in 't
  // aanbod die we via scraping kunnen dichten (brief §10).
  const zoekSince = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const zoekRows = await db
    .select({
      profile: schema.zoekLogs.profile,
      shownEventIds: schema.zoekLogs.shownEventIds,
    })
    .from(schema.zoekLogs)
    .where(gte(schema.zoekLogs.createdAt, zoekSince))
    .orderBy(desc(schema.zoekLogs.createdAt))
    .limit(2000);
  const termTotal = new Map<string, number>();
  const termZero = new Map<string, number>();
  let zoekTotal = 0;
  let zoekZero = 0;
  for (const r of zoekRows) {
    zoekTotal += 1;
    const noResults = (r.shownEventIds?.length ?? 0) === 0;
    if (noResults) zoekZero += 1;
    const want = (r.profile as { want?: string[] } | null)?.want ?? [];
    const seen = new Set<string>();
    for (const term of want) {
      const key = term.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      termTotal.set(key, (termTotal.get(key) ?? 0) + 1);
      if (noResults) termZero.set(key, (termZero.get(key) ?? 0) + 1);
    }
  }
  const topTerms = [...termTotal.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15);
  const zoekZeroPct = zoekTotal > 0 ? Math.round((100 * zoekZero) / zoekTotal) : 0;

  // Echte gaten ≠ tijds-toeval. Een term is pas een gat als 'ie (a) ≥2× leeg
  // terugkwam (geen eenmalige misser) én (b) er geen aanbod voor bestaat in
  // de komende catalogus. We checken (b) tegen alle toekomstige events
  // (genre-element of titel bevat de term), zodat "drum n bass deze week was
  // toevallig leeg" niet als gat telt, maar "micha" (niet in aanbod) wel.
  const MIN_EMPTY = 2;
  const gapCandidates = [...termZero.entries()]
    .filter(([, n]) => n >= MIN_EMPTY)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30);
  let gapTerms: [string, number][] = [];
  if (gapCandidates.length > 0) {
    const upcoming = await db
      .selectDistinct({
        title: schema.events.title,
        genres: schema.events.genres,
      })
      .from(schema.events)
      .innerJoin(
        schema.occurrences,
        eq(schema.occurrences.eventId, schema.events.id)
      )
      .where(
        and(
          eq(schema.events.published, true),
          gte(schema.occurrences.startsAt, new Date())
        )
      )
      .limit(5000);
    const supplyIdx = upcoming.map((u) => ({
      title: (u.title ?? '').toLowerCase(),
      genres: (u.genres ?? []).map((g) => g.toLowerCase()),
    }));
    // Consistent met hoe de zoek matcht: trefwoord-substring op titel/genre
    // (niet exact element). Zo telt "drum n bass" als aanbod zodra er een
    // "drum & bass"-event is — dat was timing, geen gat.
    const hasSupply = (term: string): boolean => {
      const tokens = term.split(/[^a-z0-9à-ÿ]+/).filter((t) => t.length >= 3);
      return supplyIdx.some(
        (u) =>
          u.title.includes(term) ||
          tokens.some(
            (tok) => u.title.includes(tok) || u.genres.some((g) => g.includes(tok))
          )
      );
    };
    gapTerms = gapCandidates.filter(([term]) => !hasSupply(term)).slice(0, 15);
  }

  // ─── Schermen (app_events, migratie 0083) ─────────────────────────
  // Welke schermen mensen openen, 7 dagen. Unieke mensen naast het aantal
  // weergaven: één persoon die twintig keer Agenda opent zegt iets anders
  // dan twintig mensen die het één keer doen.
  const screens = (
    await db.execute(sql`
      SELECT props->>'route' AS route,
             COUNT(*)::int AS views,
             COUNT(DISTINCT user_id)::int AS people,
             COUNT(DISTINCT user_id) FILTER (WHERE NOT u.is_anonymous)::int AS accounts
      FROM app_events a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE a.name = 'screen' AND a.created_at > NOW() - INTERVAL '7 days'
      GROUP BY 1
      ORDER BY people DESC, views DESC
      LIMIT 30
    `)
  ).rows as Array<{ route: string; views: number; people: number; accounts: number }>;

  // Met welke instellingen: per persoon het laatste `session`-event van de
  // afgelopen 30 dagen, zodat iemand die tien keer opent één keer telt.
  const SETTING_LABELS: Record<string, string> = {
    city: 'Stad', lang: 'Taal', lang_pref: 'Taalkeuze', mode: 'Nacht/dag', platform: 'Toestel',
    app: 'App-versie', ota: 'Update', push: 'Meldingen',
  };
  const settingRows = (
    await db.execute(sql`
      WITH latest AS (
        SELECT DISTINCT ON (COALESCE(user_id, id::text)) props
        FROM app_events
        WHERE name = 'session' AND created_at > NOW() - INTERVAL '30 days'
        ORDER BY COALESCE(user_id, id::text), created_at DESC
      )
      SELECT kv.key, kv.value, COUNT(*)::int AS people
      FROM latest, jsonb_each_text(latest.props) kv
      WHERE kv.key IN ('city','lang','lang_pref','mode','platform','app','ota','push')
      GROUP BY 1, 2
      ORDER BY 1, people DESC
    `)
  ).rows as Array<{ key: string; value: string; people: number }>;
  // Eerste sessie: wat nieuwe mensen in hun eerste uur zien, en waar wie
  // nooit terugkomt het laatst was. Alleen wie na de start van de tracking
  // (27 nov 2026) installeerde en minstens een dag oud is, anders tel je
  // mensen als "weg" die gewoon nog niet terug konden zijn.
  const FIRST_SESSION = sql`
    WITH nieuw AS (
      SELECT u.id, MIN(a.created_at) AS t0
      FROM users u JOIN app_events a ON a.user_id = u.id
      WHERE u.created_at >= '2026-11-27' AND u.created_at > NOW() - INTERVAL '30 days'
        AND u.created_at <= NOW() - INTERVAL '1 day'
      GROUP BY u.id
    ),
    eerste AS (
      SELECT n.id, a.props->>'route' AS route, a.created_at,
        NOT EXISTS (
          SELECT 1 FROM app_events b
          WHERE b.user_id = n.id AND b.created_at > n.t0 + INTERVAL '1 hour'
        ) AS weg
      FROM nieuw n JOIN app_events a ON a.user_id = n.id
        AND a.name = 'screen' AND a.created_at <= n.t0 + INTERVAL '1 hour'
    )`;
  const [firstTotals] = (
    await db.execute(sql`${FIRST_SESSION}
      SELECT COUNT(DISTINCT id)::int AS nieuw, COUNT(DISTINCT id) FILTER (WHERE weg)::int AS weg
      FROM eerste`)
  ).rows as Array<{ nieuw: number; weg: number }>;
  const firstScreens = (
    await db.execute(sql`${FIRST_SESSION}
      SELECT route, COUNT(DISTINCT id)::int AS people,
        COUNT(DISTINCT id) FILTER (WHERE weg)::int AS gone
      FROM eerste GROUP BY route ORDER BY people DESC LIMIT 20`)
  ).rows as Array<{ route: string; people: number; gone: number }>;
  const lastScreens = (
    await db.execute(sql`${FIRST_SESSION}
      SELECT route, COUNT(*)::int AS people FROM (
        SELECT DISTINCT ON (id) id, route FROM eerste WHERE weg ORDER BY id, created_at DESC
      ) l GROUP BY route ORDER BY people DESC LIMIT 15`)
  ).rows as Array<{ route: string; people: number }>;

  // ─── Smaak: wat mensen volgen en leuk vinden ─────────────────────
  // Uit de tabellen zelf, niet uit app_events: zo telt ook alles van vóór
  // de onboarding mee (hartjes op zalen, Spotify-imports, MCP).
  const [tasteTotals] = (
    await db.execute(sql`SELECT
      (SELECT COUNT(DISTINCT user_id) FROM venue_follows WHERE state = 'volgen')::int AS venue_people,
      (SELECT COUNT(DISTINCT user_id) FROM artist_follows)::int AS artist_people,
      (SELECT COUNT(DISTINCT user_id) FROM genre_prefs)::int AS genre_people`)
  ).rows as Array<{ venue_people: number; artist_people: number; genre_people: number }>;
  const topVenues = (
    await db.execute(sql`
      SELECT v.name, v.city::text AS city,
        COUNT(*) FILTER (WHERE f.state = 'volgen')::int AS followers,
        COUNT(*) FILTER (WHERE f.state = 'volgen' AND f.created_at > NOW() - INTERVAL '30 days')::int AS recent,
        COUNT(*) FILTER (WHERE f.state = 'blokken')::int AS blocked
      FROM venue_follows f JOIN venues v ON v.id = f.venue_id
      GROUP BY v.id ORDER BY followers DESC, blocked DESC, v.name LIMIT 20`)
  ).rows as Array<{ name: string; city: string; followers: number; recent: number; blocked: number }>;
  const topArtists = (
    await db.execute(sql`
      SELECT a.name, COUNT(*)::int AS followers,
        COUNT(*) FILTER (WHERE f.created_at > NOW() - INTERVAL '30 days')::int AS recent
      FROM artist_follows f JOIN artists a ON a.id = f.artist_id
      GROUP BY a.id ORDER BY followers DESC, a.name LIMIT 20`)
  ).rows as Array<{ name: string; followers: number; recent: number }>;
  const genreTaste = (
    await db.execute(sql`
      SELECT genre,
        COUNT(*) FILTER (WHERE sentiment = 'like')::int AS likes,
        COUNT(*) FILTER (WHERE sentiment = 'dislike')::int AS dislikes
      FROM genre_prefs GROUP BY genre ORDER BY likes DESC, dislikes DESC LIMIT 25`)
  ).rows as Array<{ genre: string; likes: number; dislikes: number }>;
  const genreLabel = (k: string) => (GENRES as Record<string, { label: string }>)[k]?.label ?? k;

  const settings = Object.keys(SETTING_LABELS)
    .map((key) => ({ key, rows: settingRows.filter((r) => r.key === key) }))
    .filter((s) => s.rows.length > 0);

  return c.html(
    <Layout title="Insights" active="insights">
      <h2>Insights</h2>
      <p style="opacity:0.7;margin-top:-0.5rem;font-size:13px;">
        Snapshot van vandaag. Aggregaten over alle users — geen persoonlijke
        identifiers.
      </p>

      {/* ── Schermen ── */}
      <section style="margin-top:1.5rem;">
        <h3>Schermen · 7 dagen</h3>
        <p style="opacity:0.7;font-size:13px;">
          Welke schermen mensen openen, gesorteerd op het aantal mensen.
          &ldquo;Met account&rdquo; is het deel daarvan dat is ingelogd.
        </p>
        {screens.length === 0 ? (
          <p style="opacity:0.6;font-size:13px;">Nog geen data: de app stuurt dit vanaf de update van 27 nov 2026.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Scherm</th>
                <th style="text-align:right;">Mensen</th>
                <th style="text-align:right;">Met account</th>
                <th style="text-align:right;">Weergaven</th>
              </tr>
            </thead>
            <tbody>
              {screens.map((s) => (
                <tr>
                  <td>{s.route}</td>
                  <td style="text-align:right;">{s.people}</td>
                  <td style="text-align:right;">{s.accounts}</td>
                  <td style="text-align:right;">{s.views}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Eerste sessie ── */}
      <section style="margin-top:1.5rem;">
        <h3>Eerste sessie · nieuwe mensen, 30 dagen</h3>
        <p style="opacity:0.7;font-size:13px;">
          Wat nieuwe mensen in hun eerste uur zien. &ldquo;Weg&rdquo; = daarna
          nooit meer geopend. Telt pas wie minstens een dag geleden installeerde.
        </p>
        {!firstTotals || firstTotals.nieuw === 0 ? (
          <p style="opacity:0.6;font-size:13px;">Nog geen nieuwe mensen sinds de tracking (27 nov 2026) die al een dag oud zijn.</p>
        ) : (
          <>
            <div class="grid-3">
              <div class="stat">
                <small>Nieuwe mensen</small>
                <strong>{firstTotals.nieuw}</strong>
              </div>
              <div class="stat">
                <small>Na eerste sessie weg</small>
                <strong>{firstTotals.weg}</strong>
                <span style="font-size:12px;opacity:0.7;">
                  {Math.round((100 * firstTotals.weg) / firstTotals.nieuw)}%
                </span>
              </div>
            </div>
            <div class="grid-2" style="margin-top:1rem;">
              <div>
                <h4 style="margin-bottom:0.5rem;">Gezien in het eerste uur</h4>
                <table>
                  <thead>
                    <tr>
                      <th>Scherm</th>
                      <th style="text-align:right;">Mensen</th>
                      <th style="text-align:right;">Daarvan weg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {firstScreens.map((s) => (
                      <tr>
                        <td>{s.route}</td>
                        <td style="text-align:right;">{s.people}</td>
                        <td style="text-align:right;">{s.gone}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div>
                <h4 style="margin-bottom:0.5rem;">Laatste scherm voor ze stopten</h4>
                <table>
                  <thead>
                    <tr>
                      <th>Scherm</th>
                      <th style="text-align:right;">Mensen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lastScreens.map((s) => (
                      <tr>
                        <td>{s.route}</td>
                        <td style="text-align:right;">{s.people}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>

      {/* ── Instellingen ── */}
      <section style="margin-top:1.5rem;">
        <h3>Instellingen · 30 dagen</h3>
        <p style="opacity:0.7;font-size:13px;">
          Per persoon de laatste keer dat de app openging. &ldquo;Taalkeuze
          auto&rdquo; = volgt de telefoon.
        </p>
        {settings.length === 0 ? (
          <p style="opacity:0.6;font-size:13px;">Nog geen data: de app stuurt dit vanaf de update van 27 nov 2026.</p>
        ) : (
          <div class="grid-3">
            {settings.map((s) => (
              <table>
                <thead>
                  <tr>
                    <th>{SETTING_LABELS[s.key]}</th>
                    <th style="text-align:right;">Mensen</th>
                  </tr>
                </thead>
                <tbody>
                  {s.rows.map((r) => (
                    <tr>
                      <td>{r.value}</td>
                      <td style="text-align:right;">{r.people}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        )}
      </section>

      {/* ── Smaak ── */}
      <section style="margin-top:1.5rem;">
        <h3>Smaak</h3>
        <p style="opacity:0.7;font-size:13px;">
          Wat mensen volgen en leuk vinden, alles bij elkaar (onboarding,
          hartjes, Spotify, MCP). &ldquo;30d&rdquo; = er de afgelopen 30 dagen bij gekomen.
        </p>
        <div class="grid-3">
          <div class="stat">
            <small>Volgen een zaal</small>
            <strong>{tasteTotals?.venue_people ?? 0}</strong>
          </div>
          <div class="stat">
            <small>Volgen een artiest</small>
            <strong>{tasteTotals?.artist_people ?? 0}</strong>
          </div>
          <div class="stat">
            <small>Hebben stromingen</small>
            <strong>{tasteTotals?.genre_people ?? 0}</strong>
          </div>
        </div>
        <div class="grid-3" style="margin-top:1rem;">
          <div>
            <h4 style="margin-bottom:0.5rem;">Zalen</h4>
            <table>
              <thead>
                <tr>
                  <th>Zaal</th>
                  <th style="text-align:right;">Volgers</th>
                  <th style="text-align:right;">30d</th>
                  <th style="text-align:right;">Blok</th>
                </tr>
              </thead>
              <tbody>
                {topVenues.map((v) => (
                  <tr>
                    <td>{v.name} <small style="opacity:0.6;">{v.city}</small></td>
                    <td style="text-align:right;">{v.followers}</td>
                    <td style="text-align:right;">{v.recent || ''}</td>
                    <td style="text-align:right;">{v.blocked || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h4 style="margin-bottom:0.5rem;">Artiesten</h4>
            {topArtists.length === 0 ? (
              <p style="opacity:0.6;font-size:13px;">Nog niemand.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Artiest</th>
                    <th style="text-align:right;">Volgers</th>
                    <th style="text-align:right;">30d</th>
                  </tr>
                </thead>
                <tbody>
                  {topArtists.map((a) => (
                    <tr>
                      <td>{a.name}</td>
                      <td style="text-align:right;">{a.followers}</td>
                      <td style="text-align:right;">{a.recent || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <h4 style="margin-bottom:0.5rem;">Stromingen</h4>
            {genreTaste.length === 0 ? (
              <p style="opacity:0.6;font-size:13px;">Nog niemand.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Stroming</th>
                    <th style="text-align:right;">Leuk</th>
                    <th style="text-align:right;">Niet</th>
                  </tr>
                </thead>
                <tbody>
                  {genreTaste.map((g) => (
                    <tr>
                      <td>{genreLabel(g.genre)}</td>
                      <td style="text-align:right;">{g.likes}</td>
                      <td style="text-align:right;">{g.dislikes || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {/* ── Zoekvraag & gaten in 't aanbod ── */}
      <section style="margin-top:1.5rem;">
        <h3>Zoekvraag &amp; gaten in &lsquo;t aanbod</h3>
        <p style="opacity:0.7;font-size:13px;">
          Wat mensen via de gids &amp; MCP zochten (laatste 30 dagen). &ldquo;Gaten&rdquo;
          = termen die ≥2× niets opleverden én waar géén aanbod voor is in de
          komende catalogus (dus geen tijds-toeval) — kandidaten om aanbod
          voor te scrapen.
        </p>
        <div class="grid-3">
          <div class="stat">
            <small>Zoekopdrachten · 30d</small>
            <strong>{zoekTotal}</strong>
          </div>
          <div class="stat">
            <small>Zonder resultaat</small>
            <strong>{zoekZero}</strong>
            <span style="font-size:12px;opacity:0.7;">{zoekZeroPct}% van de zoekopdrachten</span>
          </div>
        </div>
        <div class="grid-2" style="margin-top:1rem;">
          <div>
            <h4 style="margin-bottom:0.5rem;">Meest gezocht</h4>
            {topTerms.length === 0 ? (
              <p style="opacity:0.6;font-size:13px;">Nog geen zoekdata.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Term</th>
                    <th style="text-align:right;">Aantal</th>
                  </tr>
                </thead>
                <tbody>
                  {topTerms.map(([term, n]) => (
                    <tr>
                      <td>{term}</td>
                      <td style="text-align:right;">{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <h4 style="margin-bottom:0.5rem;">Echte gaten in 't aanbod</h4>
            {gapTerms.length === 0 ? (
              <p style="opacity:0.6;font-size:13px;">Geen echte gaten — herhaalde zoekopdrachten hebben aanbod 🎉</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Term</th>
                    <th style="text-align:right;">Leeg</th>
                  </tr>
                </thead>
                <tbody>
                  {gapTerms.map(([term, n]) => (
                    <tr>
                      <td>{term}</td>
                      <td style="text-align:right;">{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {/* ── Growth ── */}
      <section style="margin-top:1.5rem;">
        <h3>Growth</h3>
        <p style="opacity:0.7;font-size:13px;">
          Actieve users op basis van laatste app-launch / tab-focus.
          `lastSeenAt` wordt 1× per uur per user bijgewerkt. Het grote
          getal is iedereen; eronder staat hoeveel daarvan een account
          heeft. Sinds anoniem-eerst krijgt elke installatie een user-rij,
          dus zonder die splitsing tel je installaties in plaats van
          mensen.
        </p>
        <div class="grid-3" style="grid-template-columns:repeat(5,1fr);">
          <div class="stat">
            <small>DAU · 24h</small>
            <strong>{growth?.dau ?? 0}</strong>
            <small style="opacity:0.6;">
              {growth?.dau_accounts ?? 0} met account
            </small>
          </div>
          <div class="stat">
            <small>WAU · 7d</small>
            <strong>{growth?.wau ?? 0}</strong>
            <small style="opacity:0.6;">
              {growth?.wau_accounts ?? 0} met account
            </small>
          </div>
          <div class="stat">
            <small>MAU · 30d</small>
            <strong>{growth?.mau ?? 0}</strong>
            <small style="opacity:0.6;">
              {growth?.mau_accounts ?? 0} met account
            </small>
          </div>
          <div class="stat">
            <small>Accounts</small>
            <strong>{growth?.accounts ?? 0}</strong>
            <small style="opacity:0.6;">van {growth?.total ?? 0} totaal</small>
          </div>
          <div class="stat">
            <small>Anoniem</small>
            <strong>{growth?.anon ?? 0}</strong>
            <small style="opacity:0.6;">nu zonder account</small>
          </div>
        </div>
        <details style="margin-top:1rem;">
          <summary style="font-size:13px;opacity:0.7;">
            Dagelijkse activiteit · laatste 30 dagen
          </summary>
          <p style="opacity:0.7;font-size:12px;margin-top:0.5rem;">
            Let op: dit telt user-rijen zoals ze nú bestaan. Koppelt een
            anonieme installatie later aan een telefoonnummer, dan ruimt
            better-auth de anonieme rij op — die installatie verschuift
            dus met terugwerkende kracht van z'n installatiedag naar de
            dag van het account. Voor echte installatie-historie is een
            apart event-log nodig.
          </p>
          <table style="margin-top:0.75rem;">
            <thead>
              <tr>
                <th>Dag</th>
                <th style="text-align:right;">Nieuw</th>
                <th style="text-align:right;">wv. account</th>
                <th style="width:26%;">Nieuw bar</th>
                <th style="text-align:right;">Saves</th>
                <th style="width:30%;">Saves bar</th>
              </tr>
            </thead>
            <tbody>
              {dailyActivity.map((r) => (
                <tr>
                  <td style="font-family:monospace;font-size:12px;">{r.day}</td>
                  <td style="text-align:right;">
                    {r.signups > 0 ? r.signups : (
                      <span style="opacity:0.3;">·</span>
                    )}
                  </td>
                  <td style="text-align:right;">
                    {r.signup_accounts > 0 ? r.signup_accounts : (
                      <span style="opacity:0.3;">·</span>
                    )}
                  </td>
                  <td>
                    {r.signups > 0 && (
                      <div
                        style={`background:#5a8a5a;height:8px;border-radius:4px;width:${(r.signups / maxSignups) * 100}%;min-width:2px;`}
                      />
                    )}
                  </td>
                  <td style="text-align:right;">
                    {r.saves > 0 ? r.saves : (
                      <span style="opacity:0.3;">·</span>
                    )}
                  </td>
                  <td>
                    {r.saves > 0 && (
                      <div
                        style={`background:#7c6cd2;height:8px;border-radius:4px;width:${(r.saves / maxSaves) * 100}%;min-width:2px;`}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      {/* ── Discovery-channel mix ── */}
      <section style="margin-top:2rem;">
        <h3>Discovery-channel mix</h3>
        <p style="opacity:0.7;font-size:13px;">
          Welk scherm levert saves op? Onbekend = saves van vóór de
          source-attributie (mei 2026).
        </p>
        {discoveryTotal === 0 ? (
          <p style="opacity:0.6;">Nog geen saves.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th style="text-align:right;">Saves</th>
                <th style="text-align:right;">Aandeel</th>
              </tr>
            </thead>
            <tbody>
              {discovery.map((d) => (
                <tr>
                  <td>{d.source}</td>
                  <td style="text-align:right;">{d.n}</td>
                  <td style="text-align:right;">
                    {((d.n / discoveryTotal) * 100).toFixed(0)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Trending events (7d) ── */}
      <section style="margin-top:2rem;">
        <h3>Trending events · laatste 7 dagen</h3>
        <p style="opacity:0.7;font-size:13px;">
          Events met de meeste saves in de laatste 7 dagen. ✓ = nog
          upcoming occurrence, actionable om te featuren.
        </p>
        {trendingEvents.length === 0 ? (
          <p style="opacity:0.6;">Nog geen saves deze week.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Event</th>
                <th>Venue</th>
                <th>Cat</th>
                <th style="text-align:right;">Saves</th>
                <th style="text-align:right;">Uniek</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {trendingEvents.map((e, i) => (
                <tr>
                  <td style="opacity:0.5;">{i + 1}</td>
                  <td>
                    <a href={`/admin/events/${e.id}`}>{e.title}</a>
                  </td>
                  <td>
                    <a href={`/admin/venues/${e.venue_slug}`}>{e.venue_name}</a>
                  </td>
                  <td>
                    <small>{e.category}</small>
                  </td>
                  <td style="text-align:right;">
                    <strong>{e.recent_saves}</strong>
                  </td>
                  <td style="text-align:right;">{e.unique_users}</td>
                  <td>
                    {e.has_upcoming ? (
                      <span class="pill pill-pub">✓ live</span>
                    ) : (
                      <span class="pill pill-unpub">voorbij</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Trending venues ── */}
      <section style="margin-top:2rem;">
        <h3>Trending venues</h3>
        <p style="opacity:0.7;font-size:13px;">
          Nieuwe volgers in de laatste 30 dagen + cumulatieve save-conversion
          (saves/volger).
        </p>
        {trendingVenues.length === 0 ? (
          <p style="opacity:0.6;">Nog geen volgers of saves.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Venue</th>
                <th>Type</th>
                <th style="text-align:right;">Volgers</th>
                <th style="text-align:right;">+30d</th>
                <th style="text-align:right;">Saves</th>
                <th style="text-align:right;">Saves/volger</th>
              </tr>
            </thead>
            <tbody>
              {trendingVenues.map((v, i) => {
                const ratio =
                  v.followers > 0
                    ? (v.total_saves / v.followers).toFixed(1)
                    : '—';
                return (
                  <tr>
                    <td style="opacity:0.5;">{i + 1}</td>
                    <td>
                      <a href={`/admin/venues/${v.slug}`}>{v.name}</a>
                    </td>
                    <td>
                      <small>{v.type ?? '—'}</small>
                    </td>
                    <td style="text-align:right;">{v.followers}</td>
                    <td style="text-align:right;">
                      {v.new_followers_30d > 0 ? (
                        <strong>+{v.new_followers_30d}</strong>
                      ) : (
                        <span style="opacity:0.4;">0</span>
                      )}
                    </td>
                    <td style="text-align:right;">{v.total_saves}</td>
                    <td style="text-align:right;">{ratio}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Genre/cat-trends per maand ── */}
      <section style="margin-top:2rem;">
        <h3>Cat-trends · laatste 6 maanden</h3>
        <p style="opacity:0.7;font-size:13px;">
          Saves per category per kalender-maand. Bovenste rij = huidige
          maand (loopt nog).
        </p>
        {months.length === 0 ? (
          <p style="opacity:0.6;">Geen saves in de laatste 6 maanden.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Maand</th>
                {cats.map((c) => (
                  <th style="text-align:right;">{c}</th>
                ))}
                <th style="text-align:right;">Totaal</th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => {
                const row = cats.map((cat) => cellMap.get(`${m}|${cat}`) ?? 0);
                const total = row.reduce((s, n) => s + n, 0);
                return (
                  <tr>
                    <td>{ymToLabel(m)}</td>
                    {row.map((n) => (
                      <td style="text-align:right;">
                        {n > 0 ? n : <span style="opacity:0.3;">·</span>}
                      </td>
                    ))}
                    <td style="text-align:right;">
                      <strong>{total}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Wijken-heatmap ── */}
      <section style="margin-top:2rem;">
        <h3>Wijken · laatste 6 maanden</h3>
        <p style="opacity:0.7;font-size:13px;">
          Saves per stadsdeel per maand. Cellen kleuren met intensiteit
          relatief aan de hoogste cel in de matrix.
        </p>
        {wijkMonths.length === 0 ? (
          <p style="opacity:0.6;">Nog geen saves bij venues met wijk.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Maand</th>
                {wijken.map((w) => (
                  <th style="text-align:right;font-size:11px;">{w}</th>
                ))}
                <th style="text-align:right;">Totaal</th>
              </tr>
            </thead>
            <tbody>
              {wijkMonths.map((m) => {
                const row = wijken.map((w) => wijkCellMap.get(`${m}|${w}`) ?? 0);
                const total = row.reduce((s, n) => s + n, 0);
                return (
                  <tr>
                    <td>{ymToLabel(m)}</td>
                    {row.map((n) => {
                      const intensity = wijkMaxCell > 0 ? n / wijkMaxCell : 0;
                      // 0 → transparant, 1 → vol acid-tint. Pico-dark
                      // achtergrond is #131316, dus we overlay'en met
                      // een halftransparante acid.
                      const bg = intensity > 0
                        ? `rgba(212,255,58,${(0.08 + intensity * 0.35).toFixed(2)})`
                        : 'transparent';
                      return (
                        <td
                          style={`text-align:right;background:${bg};`}
                        >
                          {n > 0 ? n : (
                            <span style="opacity:0.25;">·</span>
                          )}
                        </td>
                      );
                    })}
                    <td style="text-align:right;">
                      <strong>{total}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* ── Editorial radar ── */}
      <section style="margin-top:2rem;">
        <h3>Editorial radar</h3>
        <p style="opacity:0.7;font-size:13px;">
          Events met ≥5 saves in 7d waarvan de savers in ≥3 verschillende
          vriend-clusters zitten. Hoog clusters-getal = breed signaal, geen
          echo-kamer-effect. Kandidaten om editorial op te pikken.
        </p>
        {radar.length === 0 ? (
          <p style="opacity:0.6;">
            Geen events met breed signaal deze week.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th></th>
                <th>Event</th>
                <th>Venue</th>
                <th>Cat</th>
                <th style="text-align:right;">Clusters</th>
                <th style="text-align:right;">Saves</th>
              </tr>
            </thead>
            <tbody>
              {radar.map((r, i) => (
                <tr>
                  <td style="opacity:0.5;">{i + 1}</td>
                  <td>
                    <a href={`/admin/events/${r.id}`}>{r.title}</a>
                  </td>
                  <td>
                    <a href={`/admin/venues/${r.venue_slug}`}>
                      {r.venue_name}
                    </a>
                  </td>
                  <td>
                    <small>{r.category}</small>
                  </td>
                  <td style="text-align:right;">
                    <strong>{r.components}</strong>
                  </td>
                  <td style="text-align:right;">{r.saves}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </Layout>,
  );
});

/* ═══════════════════════════════════════════════════════════════════════
 * /admin/social — IG-post-generator, draft-overzicht, approve-flow.
 *
 * Mens-in-de-loop voor de eerste week: genereer een draft, bekijk
 * caption + slides, approve of skip. De cron-publisher pakt later
 * alleen wat status='approved' is.
 *
 * Geen full preview hier — voor de tijdelijke debug-page zie
 * /admin/api/social/preview?slot=evening (Bearer/cookie auth).
 * ═══════════════════════════════════════════════════════════════════ */

/** Label voor een post in de admin-UI. Pakt de theme uit slot-kolom
    (nieuwe posts schrijven theme-key in slot) en valt terug op de
    raw slot voor legacy morning/evening posts. */
function slotToLabel(slot: string): string {
  const theme = getThemeByKey(slot);
  if (theme) return `${theme.label.nl} · ${theme.windowLabel.nl}`;
  // Legacy fallback
  if (slot === 'morning') return 'Ochtend (legacy)';
  if (slot === 'evening') return 'Avond (legacy)';
  return slot;
}

const SOCIAL_STATUS_LABEL: Record<string, string> = {
  draft: 'concept',
  approved: 'klaar voor publicatie',
  posted: 'gepost',
  skipped: 'overgeslagen',
  failed: 'mislukt',
};

function socialStatusPillStyle(status: string): string {
  const base = 'display:inline-block;padding:0.15rem 0.55rem;border-radius:999px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.05em;';
  switch (status) {
    case 'draft':
      return base + 'background:#3a3a1d;color:#f3eab6;';
    case 'approved':
      return base + 'background:#d4ff3a;color:#0a0a0b;';
    case 'posted':
      return base + 'background:#1d3a4d;color:#b6d8f3;';
    case 'skipped':
      return base + 'background:#2a2a2e;color:#9a9a94;';
    case 'failed':
      return base + 'background:#ffe2dd;color:#7a1f15;border:1px solid #c9453a;';
    default:
      return base + 'background:#2a2a2e;color:#9a9a94;';
  }
}

interface SocialPostRow {
  id: string;
  slot: string;
  status: string;
  scheduledFor: Date;
  createdAt: Date;
  postedAt: Date | null;
  caption: string | null;
  imageUrls: string[];
  eventIds: string[];
  igMediaId: string | null;
  error: string | null;
  meta: {
    occurrenceIds?: string[];
    templateVersion?: string;
    scoreBreakdown?: Record<string, number>;
    skippedEventIds?: string[];
    permalink?: string;
  } | null;
}

// ─── Gebruikers ─────────────────────────────────────────────────────────

adminUi.get('/users', async (c) => {
  const q = (c.req.query('q') ?? '').trim();
  const needle = `%${q}%`;

  // `push`: alles | kan | kan-niet. "Kan ontvangen" = er staat minstens
  // één device-token op deze user; zonder token komt er niets aan, hoe
  // graag je ook wilt.
  const pushFilter = c.req.query('push') ?? 'alles';

  const rowsRaw = await db
    .select({
      id: schema.users.id,
      handle: schema.users.handle,
      name: schema.users.name,
      phoneNumber: schema.users.phoneNumber,
      createdAt: schema.users.createdAt,
    })
    .from(schema.users)
    .where(
      // Anonieme rijen weglaten. Sinds anoniem-eerst is dat elke
      // installatie, en die zijn hier ruis: deze tabel is om een
      // persoon te vinden en z'n gids-toegang te zetten. Hoeveel er
      // anoniem rondlopen staat op de Growth-tegels.
      q.length > 0
        ? and(
            eq(schema.users.isAnonymous, false),
            or(
              ilike(schema.users.handle, needle),
              ilike(schema.users.name, needle),
              ilike(schema.users.phoneNumber, needle)
            )
          )
        : eq(schema.users.isAnonymous, false)
    )
    .orderBy(desc(schema.users.createdAt))
    .limit(100);

  // Uitkomst van een selectie-push, teruggegeven via de redirect.
  const pushParam = c.req.query('push');
  const pushResult = pushParam
    ? {
        dryRun: pushParam === 'dry',
        people: Number(c.req.query('people') ?? 0),
        picked: Number(c.req.query('picked') ?? 0),
        range: (() => {
          const min = Number(c.req.query('min') ?? 0);
          const max = Number(c.req.query('max') ?? 0);
          return min === max
            ? `${min} nieuwe aanwinsten per persoon`
            : `${min} tot ${max} nieuwe aanwinsten per persoon`;
        })(),
      }
    : null;

  // Device-tokens apart ophalen en in JS koppelen. Als gecorreleerde
  // subquery in de select kwam de waarde er niet doorheen — één losse
  // gegroepeerde query is net zo goedkoop en laat geen twijfel bestaan.
  const tokenRows = await db
    .select({
      userId: schema.pushTokens.userId,
      n: count(),
    })
    .from(schema.pushTokens)
    .groupBy(schema.pushTokens.userId);
  const tokensByUser = new Map(tokenRows.map((r) => [r.userId, Number(r.n)]));
  const rows = rowsRaw.map((u) => ({
    ...u,
    tokens: tokensByUser.get(u.id) ?? 0,
  }));

  const visible = rows.filter((u) =>
    pushFilter === 'kan'
      ? u.tokens > 0
      : pushFilter === 'kan-niet'
        ? u.tokens === 0
        : true
  );
  const canReceive = rows.filter((u) => u.tokens > 0).length;


  return c.html(
    <Layout title="Gebruikers" active="users">
      <div class="toolbar">
        <h2>Gebruikers</h2>
        <a href="/admin/insights" role="button" class="outline">Insights →</a>
      </div>

      <form method="get" action="/admin/users" style="margin:1.5rem 0 0.5rem;">
        <input
          type="search"
          name="q"
          value={q}
          placeholder="Zoek op handle, naam of telefoonnummer…"
          aria-label="Zoek gebruikers"
        />
        {pushFilter !== 'alles' ? (
          <input type="hidden" name="push" value={pushFilter} />
        ) : null}
      </form>

      {pushResult ? (
        <article style="padding:12px 16px;">
          <strong>
            {pushResult.people === 0
              ? `Niemand van de ${pushResult.picked} aangevinkten komt in aanmerking`
              : pushResult.dryRun
                ? `Droog: ${pushResult.people} van ${pushResult.picked} zouden er één krijgen`
                : `Verstuurd naar ${pushResult.people} van ${pushResult.picked}`}
          </strong>
          <div style="font-size:13px;opacity:0.75;margin-top:6px;">
            {pushResult.people === 0
              ? 'Voor niemand staat er iets nieuws klaar dat nog niet beoordeeld is.'
              : pushResult.range}
          </div>
        </article>
      ) : null}

      {/* Filter op wie überhaupt bereikbaar is. Zonder device-token komt
          er niets aan, dus dat onderscheid staat los van of iemand nu
          iets nieuws heeft. */}
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:1rem;font-size:14px;">
        {(
          [
            ['alles', `Alles (${rows.length})`],
            ['kan', `Kan push krijgen (${canReceive})`],
            ['kan-niet', `Geen device (${rows.length - canReceive})`],
          ] as const
        ).map(([key, label]) => (
          <a
            href={`/admin/users?${new URLSearchParams({ ...(q ? { q } : {}), push: key }).toString()}`}
            role="button"
            class={pushFilter === key ? '' : 'outline secondary'}
            style="padding:4px 12px;font-size:13px;"
          >
            {label}
          </a>
        ))}
      </div>

      {/* Eén form om de tabel heen: de vinkjes en de verzendknop zitten
          in dezelfde submit. */}
      <form method="post" action="/admin/push/selection">
        <table>
          <thead>
            <tr>
              <th style="width:36px;"></th>
              <th>Gebruiker</th>
              <th>Telefoon</th>
              <th>Push</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((u) => (
              <tr>
                <td>
                  <input
                    type="checkbox"
                    name="userId"
                    value={u.id}
                    disabled={u.tokens === 0}
                    aria-label={`Selecteer ${u.handle ?? u.name ?? u.id}`}
                  />
                </td>
                <td>
                  <strong>{u.handle ? `@${u.handle}` : u.name || '—'}</strong>
                  {u.handle && u.name ? (
                    <span style="opacity:0.6;"> · {u.name}</span>
                  ) : null}
                </td>
                <td>{u.phoneNumber}</td>
                <td>
                  <span class={`pill ${u.tokens > 0 ? 'pill-pub' : 'pill-unpub'}`}>
                    {u.tokens > 0 ? `${u.tokens} device` : 'geen'}
                  </span>
                </td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr>
                <td colspan={4} style="opacity:0.6;">
                  Geen gebruikers gevonden{q ? ` voor “${q}”` : ''}.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>

        <div style="display:flex;gap:10px;align-items:center;margin-top:12px;">
          <button
            type="submit"
            formaction="/admin/push/selection?dry=1"
            class="secondary"
          >
            Droog draaien voor selectie
          </button>
          <button
            type="submit"
            onclick="return confirm('Push versturen naar de aangevinkte gebruikers?')"
          >
            Push naar selectie
          </button>
          <span style="font-size:13px;opacity:0.7;">
            Kijkt 24 uur terug, ongeacht wanneer iemand voor het laatst in
            de app was. Alleen wie in die periode iets nieuws heeft bij een
            venue die hij volgt krijgt 'm — de rest valt vanzelf af.
          </span>
        </div>
      </form>
    </Layout>
  );
});

/**
 * Push naar een aangevinkte selectie. Andere ingang dan de dagelijkse
 * knop op het dashboard: hier tellen "app vandaag al open gehad",
 * "vandaag al gepusht" én het persoonlijke venster niet mee, want jij
 * kiest expliciet wie. Dat laatste is wat deze knop bruikbaar maakt —
 * met het gewone venster levert iedereen die net in de app keek nul op.
 * Wat wél blijft: het moet bij een gevolgde venue zijn, en er moet iets
 * zijn.
 */
adminUi.post('/push/selection', async (c) => {
  const dryRun = c.req.query('dry') === '1';
  // `formData().getAll()` en niet `parseBody`: die laatste geeft bij
  // herhaalde velden zonder `[]`-suffix alleen de laatste terug, dus
  // kwam er van drie vinkjes één (of nul) aan.
  // Een request zonder form-body laat `formData()` gooien, en dat gaf
  // een 500 op de admin in plaats van "niemand geselecteerd".
  const userIds = await c.req
    .formData()
    .then((f) => f.getAll('userId').map(String).filter(Boolean))
    .catch(() => [] as string[]);

  const result = await sendNewPushToUserIds(userIds, { dryRun });
  const counts = result.counts.map((x) => x.newCount);
  const qs = new URLSearchParams({
    push: dryRun ? 'dry' : 'sent',
    people: String(counts.length),
    min: String(counts.length ? Math.min(...counts) : 0),
    max: String(counts.length ? Math.max(...counts) : 0),
    picked: String(userIds.length),
  });
  return c.redirect(`/admin/users?${qs.toString()}`);
});

adminUi.get('/social', async (c) => {
  const flash = c.req.query('flash');
  const error = c.req.query('error');

  const rows = (await db
    .select()
    .from(schema.socialPosts)
    .orderBy(desc(schema.socialPosts.createdAt))
    .limit(50)) as SocialPostRow[];

  // TikTok-connection-state — wordt gebruikt om wel/geen "Verbind" knop te tonen.
  let tiktokConn: Awaited<ReturnType<typeof getTikTokConnection>> = {
    connected: false,
    displayName: null,
    openId: null,
  };
  try {
    tiktokConn = await getTikTokConnection();
  } catch {
    // Geen TikTok-config → val terug op default (niet verbonden)
  }

  return c.html(
    <Layout title="Social" active="social">
      <div class="toolbar">
        <h2>Social</h2>
      </div>

      {flash && (
        <p
          style="background:#d4ff3a;color:#0a0a0b;padding:0.6rem 0.9rem;border-radius:6px;font-size:13px;margin-bottom:1rem;"
        >
          {flash}
        </p>
      )}
      {error && (
        <p
          style="background:#ffe2dd;color:#7a1f15;border:1px solid #c9453a;padding:0.6rem 0.9rem;border-radius:6px;font-size:13px;margin-bottom:1rem;"
        >
          {error}
        </p>
      )}

      <div class="social-actions">
      <article>
        <h3 style="margin-top:0;">Video genereren (lokaal)</h3>
        <p style="font-size:13px;color:var(--pico-muted-color);margin-bottom:0.75rem;">
          Rendert lokaal via Remotion + uploadt naar Bunny. Maakt een
          draft-post die je hierna kan bekijken en publiceren wanneer je
          wil. Duurt ~30s. Vereist dat de API <strong>op je laptop</strong> draait.
        </p>
        <form
          method="post"
          action="/admin/social/run-video-ui"
          style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;"
          onsubmit="this.querySelector('button').disabled=true;this.querySelector('button').innerText='Renderen…';"
        >
          <select name="selection" style="max-width:280px;">
            <option value="justin">JustIn — Net bekend</option>
            {THEMES.map((t) => (
              <option value={`daily:${t.key}`}>
                {`DailyFilms5 — ${t.label.nl}`}
              </option>
            ))}
          </select>
          <button type="submit">Genereer video</button>
        </form>
      </article>

      <article>
        <h3 style="margin-top:0;">Nieuwe carousel genereren</h3>
        <p style="font-size:13px;color:var(--pico-muted-color);margin-bottom:0.75rem;">
          Eén post per dag met een week-thema. De cron pakt 's ochtends
          vanzelf vandaag's thema; hieronder kan je per-dag handmatig
          (re)genereren.
        </p>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
          {THEMES.map((theme) => {
            const isToday =
              theme.key === getThemeForDate(new Date())?.key;
            return (
              <form method="post" action="/admin/social/generate" style="margin:0;">
                <input type="hidden" name="theme" value={theme.key} />
                <button
                  type="submit"
                  class={isToday ? '' : 'secondary'}
                  title={`${theme.label.nl} · ${theme.windowLabel.nl}`}
                >
                  {isToday ? '★ ' : ''}{theme.label.nl}
                </button>
              </form>
            );
          })}
          <form method="post" action="/admin/social/generate-just-in" style="margin:0;">
            <button
              type="submit"
              class="secondary"
              title="Top 6 net aangekondigd — news-ticker stijl"
            >
              JustIn
            </button>
          </form>
        </div>
      </article>

      <article>
        <h3 style="margin-top:0;">TikTok-koppeling</h3>
        {tiktokConn.connected ? (
          <>
            <p style="font-size:13px;color:var(--pico-muted-color);margin:0 0 0.5rem 0;">
              Verbonden met <strong>{tiktokConn.displayName ?? tiktokConn.openId}</strong>.
            </p>
            <form
              method="post"
              action="/admin/social/tiktok-disconnect"
              onsubmit="return confirm('TikTok-koppeling verbreken? Je moet daarna opnieuw inloggen om video\\'s te kunnen posten.');"
            >
              <button type="submit" class="secondary outline" style="font-size:13px;padding:0.25rem 0.75rem;">
                Ontkoppel TikTok
              </button>
            </form>
          </>
        ) : (
          <>
            <p style="font-size:13px;color:var(--pico-muted-color);margin-bottom:0.5rem;">
              Geen TikTok-account verbonden.
            </p>
            <a href="/admin/api/social/tiktok/connect" role="button" class="outline">
              Verbind TikTok
            </a>
          </>
        )}
      </article>
      </div>

      {rows.length === 0 ? (
        <p style="color:var(--pico-muted-color);">
          Nog geen posts. Klik hierboven op een slot om je eerste carousel te genereren.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th style="width:90px;">Status</th>
              <th>Slot · gepland</th>
              <th style="width:120px;">Slides</th>
              <th>Caption</th>
              <th style="width:240px;">Acties</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((post) => {
              const slotLabel = slotToLabel(post.slot);
              const statusLabel = SOCIAL_STATUS_LABEL[post.status] ?? post.status;
              const captionPreview = post.caption
                ? post.caption.length > 140
                  ? post.caption.slice(0, 140) + '…'
                  : post.caption
                : '—';
              const firstImage = post.imageUrls[0];
              return (
                <tr>
                  <td>
                    <span style={socialStatusPillStyle(post.status)}>{statusLabel}</span>
                    {post.error && (
                      <div
                        style="font-size:11px;color:#f3b6b6;margin-top:4px;max-width:200px;"
                        title={post.error}
                      >
                        {post.error.length > 50 ? post.error.slice(0, 50) + '…' : post.error}
                      </div>
                    )}
                  </td>
                  <td>
                    <strong>{slotLabel}</strong>
                    <br />
                    <small style="color:var(--pico-muted-color);">
                      {fmtDate(post.scheduledFor)}
                    </small>
                    {post.postedAt && (
                      <>
                        <br />
                        <small style="color:#b6d8f3;">
                          gepost {fmtDate(post.postedAt)}
                        </small>
                      </>
                    )}
                  </td>
                  <td>
                    {(post.meta as { kind?: string } | null)?.kind === 'reel' ? (
                      <a
                        href={`/admin/social/${post.id}`}
                        title="Reel-video"
                        style="display:flex;width:60px;height:75px;border-radius:4px;background:#1a1a1d;align-items:center;justify-content:center;color:var(--pico-muted-color);font-size:11px;"
                      >
                        ▶ video
                      </a>
                    ) : firstImage ? (
                      <a
                        href={`/admin/social/${post.id}`}
                        title={`${post.imageUrls.length} slides`}
                      >
                        <img
                          src={firstImage}
                          alt=""
                          style="width:60px;height:75px;object-fit:cover;border-radius:4px;display:block;"
                        />
                      </a>
                    ) : (
                      <small style="color:var(--pico-muted-color);">geen slides</small>
                    )}
                    <small style="display:block;color:var(--pico-muted-color);margin-top:2px;font-size:11px;">
                      {(post.meta as { kind?: string } | null)?.kind === 'reel'
                        ? 'Reel'
                        : `${post.imageUrls.length} slides · ${post.eventIds.length} events`}
                    </small>
                  </td>
                  <td style="font-size:13px;max-width:340px;">
                    <pre style="margin:0;font-family:inherit;white-space:pre-wrap;font-size:12px;line-height:1.4;">
                      {captionPreview}
                    </pre>
                  </td>
                  <td class="actions">
                    <a
                      href={`/admin/social/${post.id}`}
                      role="button"
                      class="outline"
                      style="padding:0.25rem 0.6rem;font-size:12px;"
                    >
                      Bekijk
                    </a>
                    {post.status === 'draft' && (
                      <>
                        <form
                          method="post"
                          action={`/admin/social/${post.id}/approve`}
                        >
                          <button type="submit">Goedkeuren</button>
                        </form>
                        <form
                          method="post"
                          action={`/admin/social/${post.id}/approve-and-publish`}
                          onsubmit="return confirm('Goedkeuren én direct publiceren naar Instagram?');"
                        >
                          <button type="submit">Publiceer nu</button>
                        </form>
                        <form
                          method="post"
                          action={`/admin/social/${post.id}/regenerate`}
                          onsubmit="return confirm('Slides + caption opnieuw genereren? Dit overschrijft de huidige.');"
                        >
                          <button type="submit" class="secondary outline">
                            Opnieuw
                          </button>
                        </form>
                      </>
                    )}
                    {post.status === 'approved' && (
                      <form
                        method="post"
                        action={`/admin/social/${post.id}/publish`}
                        onsubmit="return confirm('Nu publiceren naar Instagram?');"
                      >
                        <button type="submit">Publiceer</button>
                      </form>
                    )}
                    {post.status !== 'posted' && (
                      <form
                        method="post"
                        action={`/admin/social/${post.id}/delete`}
                        onsubmit="return confirm('Deze post definitief verwijderen?');"
                      >
                        <button type="submit" class="secondary outline">
                          Verwijder
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Layout>,
  );
});

adminUi.get('/social/:id', async (c) => {
  const id = c.req.param('id');
  const flash = c.req.query('flash');
  const error = c.req.query('error');
  const [post] = (await db
    .select()
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id))) as SocialPostRow[];
  if (!post) {
    return c.html(
      <Layout title="Social — niet gevonden" active="social">
        <p>Post niet gevonden. <a href="/admin/social">Terug</a></p>
      </Layout>,
      404,
    );
  }
  const slotLabel = slotToLabel(post.slot);
  const statusLabel = SOCIAL_STATUS_LABEL[post.status] ?? post.status;
  return c.html(
    <Layout title={`Social · ${slotLabel}`} active="social">
      <div class="toolbar">
        <h2>
          {slotLabel}{' '}
          <span style={socialStatusPillStyle(post.status)}>{statusLabel}</span>
        </h2>
        <a href="/admin/social" role="button" class="outline">
          Terug
        </a>
      </div>

      {flash && (
        <p style="background:#d4ff3a;color:#0a0a0b;padding:0.6rem 0.9rem;border-radius:6px;font-size:13px;margin-bottom:1rem;">
          {flash}
        </p>
      )}
      {error && (
        <p style="background:#ffe2dd;color:#7a1f15;border:1px solid #c9453a;padding:0.6rem 0.9rem;border-radius:6px;font-size:13px;margin-bottom:1rem;">
          {error}
        </p>
      )}

      <p style="color:var(--pico-muted-color);font-size:13px;margin-top:-0.5rem;">
        ID <code>{post.id}</code> · gepland {fmtDate(post.scheduledFor)} · aangemaakt{' '}
        {fmtDate(post.createdAt)}
        {post.postedAt && <> · gepost {fmtDate(post.postedAt)}</>}
      </p>

      {post.error && (
        <article style="background:#ffe2dd;color:#7a1f15;border:1px solid #c9453a;">
          <strong>Fout:</strong> {post.error}
        </article>
      )}

      {post.status === 'approved' && (
        <p
          style="background:#d4ff3a;color:#0a0a0b;padding:0.6rem 0.9rem;border-radius:6px;font-size:13px;"
        >
          Publiceert automatisch op {fmtDate(post.scheduledFor)} via de
          publish-cron. "Nu publiceren" forceert direct.
        </p>
      )}

      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:1.5rem;">
        {post.status === 'draft' && (
          <>
            <form method="post" action={`/admin/social/${post.id}/approve`} style="margin:0;">
              <button type="submit">Goedkeuren</button>
            </form>
            <form
              method="post"
              action={`/admin/social/${post.id}/approve-and-publish`}
              style="margin:0;"
              onsubmit="return confirm('Goedkeuren én direct publiceren naar Instagram?');"
            >
              <button type="submit">Publiceer nu</button>
            </form>
            <form
              method="post"
              action={`/admin/social/${post.id}/regenerate`}
              style="margin:0;"
              onsubmit="return confirm('Slides + caption opnieuw genereren? Dit overschrijft de huidige.');"
            >
              <button type="submit" class="secondary outline">
                Opnieuw genereren
              </button>
            </form>
          </>
        )}
        {post.status === 'approved' && (
          <form
            method="post"
            action={`/admin/social/${post.id}/publish`}
            style="margin:0;"
            onsubmit="return confirm('Direct publiceren (in plaats van wachten op de geplande tijd)?');"
          >
            <button type="submit" class="outline">Nu publiceren</button>
          </form>
        )}
        {post.imageUrls.length > 0 && (
          <form
            method="post"
            action={`/admin/social/${post.id}/tiktok-draft`}
            style="margin:0;"
            onsubmit="if(!confirm('Als draft naar TikTok sturen? Komt in je TikTok-app onder Drafts.')) return false; const b=this.querySelector('button'); b.disabled=true; b.innerText='Sturen naar TikTok…';"
          >
            <button type="submit" class="outline">Naar TikTok-drafts</button>
          </form>
        )}
        {post.status === 'posted' && post.meta?.permalink && (
          <a
            href={post.meta.permalink}
            role="button"
            class="secondary outline"
            target="_blank"
            rel="noreferrer"
          >
            Bekijk op Instagram ↗
          </a>
        )}
        {post.status !== 'posted' && (
          <form
            method="post"
            action={`/admin/social/${post.id}/delete`}
            style="margin:0;"
            onsubmit="return confirm('Deze post definitief verwijderen?');"
          >
            <button type="submit" class="secondary outline">
              Verwijderen
            </button>
          </form>
        )}
      </div>

      {post.status === 'posted' && post.igMediaId && (
        <p style="color:var(--pico-muted-color);font-size:13px;">
          Instagram media-id: <code>{post.igMediaId}</code>
        </p>
      )}
      {(post.meta as { tiktokPublishId?: string; tiktokSentAt?: string } | null)?.tiktokPublishId && (
        <div style="color:var(--pico-muted-color);font-size:13px;display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;margin:0.5rem 0;">
          <span>
            TikTok publish-id: <code>{(post.meta as { tiktokPublishId?: string }).tiktokPublishId}</code>
            {(post.meta as { tiktokSentAt?: string }).tiktokSentAt && (
              <> · verstuurd {fmtDate((post.meta as { tiktokSentAt: string }).tiktokSentAt)}</>
            )}
          </span>
          <form method="post" action={`/admin/social/${post.id}/tiktok-status`} style="margin:0;">
            <button type="submit" class="secondary outline" style="font-size:12px;padding:0.2rem 0.5rem;">
              Check status
            </button>
          </form>
        </div>
      )}

      <div style="display:flex;align-items:center;gap:0.75rem;margin-top:0.5rem;">
        <h3 style="margin:0;">Caption</h3>
        {post.status === 'draft' && (
          <form
            method="post"
            action={`/admin/social/${post.id}/regenerate-caption`}
            style="margin:0;"
          >
            <button
              type="submit"
              class="secondary outline"
              style="padding:0.2rem 0.55rem;font-size:12px;margin:0;"
            >
              Probeer een alternatief
            </button>
          </form>
        )}
      </div>
      <pre style="background:#f5f1e8;color:#0a0a0b;padding:1rem;border-radius:6px;border:1px solid #d8d2c2;white-space:pre-wrap;font-family:inherit;font-size:14px;line-height:1.5;">
        {post.caption ?? '(geen caption)'}
      </pre>

      {(post.meta as { kind?: string } | null)?.kind === 'reel' ? (
        <>
          <h3 style="margin-top:1.5rem;">Video-preview</h3>
          <video
            src={post.imageUrls[0]}
            controls
            playsinline
            style="width:min(360px,80vw);aspect-ratio:9/16;height:auto;border-radius:8px;display:block;background:#0a0a0b;"
          />
        </>
      ) : (
        <>
          <h3 style="margin-top:1.5rem;">Slides ({post.imageUrls.length})</h3>
          <div style="display:flex;flex-wrap:wrap;gap:12px;">
            {post.imageUrls.map((url, i) => (
              <figure style="margin:0;flex:0 0 auto;">
                <img
                  src={url}
                  alt={`slide ${i + 1}`}
                  style="width:min(260px,45vw);aspect-ratio:1080/1350;height:auto;object-fit:cover;border-radius:8px;display:block;background:#0a0a0b;"
                />
                <figcaption style="font-size:11px;color:var(--pico-muted-color);text-align:center;margin-top:4px;">
                  slide {i + 1}
                </figcaption>
              </figure>
            ))}
          </div>
        </>
      )}

      <h3 style="margin-top:1.5rem;">Events ({post.eventIds.length})</h3>
      <ul style="list-style:none;padding:0;">
        {post.eventIds.map((eid) => (
          <li style="display:flex;align-items:center;gap:0.75rem;padding:0.4rem 0;border-bottom:1px solid var(--pico-muted-border-color);">
            <a href={`/admin/events/${eid}`} style="flex:1;">
              <code>{eid}</code>
            </a>
            {post.status === 'draft' && (
              <form
                method="post"
                action={`/admin/social/${post.id}/regenerate`}
                style="margin:0;"
                onsubmit="return confirm('Dit event skippen en een alternatief kiezen?');"
              >
                <input type="hidden" name="skip" value={eid} />
                <button
                  type="submit"
                  class="secondary outline"
                  style="padding:0.25rem 0.6rem;font-size:12px;margin:0;"
                >
                  Skip & probeer alternatief
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>

      {(post.meta?.skippedEventIds?.length ?? 0) > 0 && (
        <section style="margin-top:1.25rem;padding:0.75rem 1rem;background:#1a1a1d;border-radius:6px;">
          <strong style="font-size:13px;">
            Eerder geskipt ({post.meta?.skippedEventIds?.length})
          </strong>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:0.5rem;">
            {(post.meta?.skippedEventIds ?? []).map((eid) => (
              <a
                href={`/admin/events/${eid}`}
                style="font-size:11px;font-family:ui-monospace,Menlo,monospace;background:#2a2a2e;color:#9a9a94;padding:0.15rem 0.5rem;border-radius:4px;text-decoration:none;"
              >
                {eid}
              </a>
            ))}
          </div>
          {post.status === 'draft' && (
            <form
              method="post"
              action={`/admin/social/${post.id}/regenerate`}
              style="margin:0.75rem 0 0 0;"
              onsubmit="return confirm('Skip-lijst wissen en alle events weer mogelijk maken?');"
            >
              <input type="hidden" name="reset" value="1" />
              <button
                type="submit"
                class="secondary outline"
                style="padding:0.25rem 0.6rem;font-size:12px;margin:0;"
              >
                Skip-lijst wissen
              </button>
            </form>
          )}
        </section>
      )}
    </Layout>,
  );
});

/**
 * Upload + post als Reel. Wordt aangeroepen door het form op /admin/social
 * (multipart). Doorgestuurd naar de JSON-endpoint `/admin/api/social/post-video`
 * via een interne fetch zou roundtrip-overhead toevoegen — daarom hier
 * direct inline.
 */
/**
 * UI-handler die de gehele render+post-pipeline aanroept en daarna naar
 * /admin/social redirect. Roept dezelfde logica aan als de JSON-endpoint
 * `/admin/api/social/run-video`, maar dan via een form-POST.
 */
/**
 * Render + upload-only flow (geen publish). Maakt een draft-rij aan met
 * de video-URL in imageUrls[0]; vanaf de detail-page kan je 'm bekijken
 * en dan met de "Publiceer"-knop naar IG sturen.
 */
adminUi.post('/social/:id/tiktok-status', async (c) => {
  const id = c.req.param('id');
  const [post] = (await db
    .select()
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id))) as SocialPostRow[];
  const publishId = (post?.meta as { tiktokPublishId?: string } | null)?.tiktokPublishId;
  if (!publishId) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent('Geen TikTok publish-id'),
    );
  }
  try {
    const status = await fetchTikTokStatus(publishId);
    const msg = status.failReason
      ? `TikTok status: ${status.status} — ${status.failReason}`
      : `TikTok status: ${status.status}`;
    return c.redirect(`/admin/social/${id}?flash=` + encodeURIComponent(msg));
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/tiktok-disconnect', async (c) => {
  await db.delete(schema.tiktokTokens).where(eq(schema.tiktokTokens.id, 'main'));
  return c.redirect(
    '/admin/social?flash=' + encodeURIComponent('TikTok ontkoppeld'),
  );
});

adminUi.post('/social/:id/tiktok-draft', async (c) => {
  const id = c.req.param('id');
  const [post] = (await db
    .select()
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id))) as SocialPostRow[];
  if (!post) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('Post niet gevonden'));
  }
  if (post.imageUrls.length === 0) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent('Geen media'),
    );
  }
  const isReel = (post.meta as { kind?: string } | null)?.kind === 'reel';
  // Voor TikTok-photo-carousels gebruiken we de 9:16-set die parallel
  // met de IG-set (4:5) is gerenderd. Oude posts (vóór dubbele render)
  // vallen terug op de IG-set — die werkt op TikTok maar met letterbox.
  const tiktokUrls =
    (post.meta as { tiktokImageUrls?: string[] } | null)?.tiktokImageUrls ??
    post.imageUrls;
  try {
    const result = isReel
      ? await publishTikTokInbox({
          videoUrl: post.imageUrls[0],
          caption: post.caption ?? undefined,
        })
      : await publishTikTokPhotos({
          imageUrls: tiktokUrls,
          caption: post.caption ?? undefined,
        });

    // Bewaar publish_id + sent_at in meta — UI toont 't dan op detail-page.
    const existingMeta = (post.meta ?? {}) as Record<string, unknown>;
    const newMeta = {
      ...existingMeta,
      tiktokPublishId: result.publishId,
      tiktokSentAt: new Date().toISOString(),
    } as Record<string, unknown>;
    await db
      .update(schema.socialPosts)
      .set({
        meta: newMeta as never,
        updatedAt: new Date(),
      })
      .where(eq(schema.socialPosts.id, id));

    return c.redirect(
      `/admin/social/${id}?flash=` +
        encodeURIComponent(
          `Naar TikTok gestuurd (publish_id ${result.publishId}). Check je TikTok-app voor de notificatie.`,
        ),
    );
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/run-video-ui', async (c) => {
  const form = await c.req.parseBody();
  // Selection-format: "justin" of "daily:<theme-key>" (bv. daily:film).
  const selection = typeof form.selection === 'string' ? form.selection : 'justin';

  try {
    let compositionId: string;
    let props: unknown;
    let caption: string;

    if (selection === 'justin') {
      const { fetchJustInPropsForUi } = await import('../../social/justin-data.js');
      compositionId = 'JustIn';
      props = await fetchJustInPropsForUi();
      caption =
        'De 5 events die net bekend zijn in Amsterdam. Bewaar voor later op andreas.amsterdam';
    } else if (selection.startsWith('daily:')) {
      const themeKey = selection.slice('daily:'.length);
      const { fetchDailyFilms5Props } = await import('../../social/dailyfilms5-data.js');
      const { selectPicksForTheme } = await import('./social.js');
      compositionId = 'DailyFilms5';
      props = await fetchDailyFilms5Props(themeKey, selectPicksForTheme);
      caption = (props as { hook?: string }).hook ?? 'Vandaag in Amsterdam';
      caption += '. Meer op andreas.amsterdam';
    } else {
      return c.redirect(
        '/admin/social?error=' + encodeURIComponent(`onbekende selection: ${selection}`),
      );
    }

    const mp4 = await renderVideo({ compositionId, props });
    const ymd = new Date().toISOString().slice(0, 10);
    const uploadId = randomBytes(6).toString('hex');
    const path = `social-videos/${ymd}-${compositionId.toLowerCase()}-${uploadId}.mp4`;
    const videoUrl = await uploadToBunny(path, mp4, 'video/mp4');

    const postId = `sp-${randomBytes(6).toString('hex')}`;
    await db.insert(schema.socialPosts).values({
      id: postId,
      slot: 'evening',
      status: 'draft',
      caption,
      imageUrls: [videoUrl],
      eventIds: [],
      scheduledFor: new Date(),
      meta: { kind: 'reel', themeKey: selection } as Record<string, unknown>,
    });
    return c.redirect(
      `/admin/social/${postId}?flash=` +
        encodeURIComponent('Video gerenderd — bekijk en publiceer wanneer je wil'),
    );
  } catch (e) {
    return c.redirect(
      '/admin/social?error=' + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/post-video', async (c) => {
  const form = await c.req.parseBody();
  const file = form.video;
  const caption = typeof form.caption === 'string' ? form.caption : '';
  const themeKey = typeof form.theme === 'string' ? form.theme : null;

  if (!file || !(file instanceof File)) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('video-bestand ontbreekt'));
  }
  if (!caption.trim()) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('caption is verplicht'));
  }

  try {
    const ymd = new Date().toISOString().slice(0, 10);
    const id = randomBytes(6).toString('hex');
    const path = `social-videos/${ymd}-${themeKey ?? 'video'}-${id}.mp4`;
    const buf = await file.arrayBuffer();
    const videoUrl = await uploadToBunny(path, buf, 'video/mp4');

    const { igMediaId, permalink } = await publishReel({
      videoUrl,
      caption,
      shareToFeed: true,
    });

    const postId = `sp-${randomBytes(6).toString('hex')}`;
    await db.insert(schema.socialPosts).values({
      id: postId,
      slot: 'evening',
      status: 'posted',
      caption,
      imageUrls: [videoUrl],
      eventIds: [],
      scheduledFor: new Date(),
      postedAt: new Date(),
      igMediaId,
      meta: {
        ...(permalink ? { permalink } : {}),
        ...(themeKey ? { themeKey } : {}),
      },
    });
    return c.redirect(
      '/admin/social?flash=' +
        encodeURIComponent(`Reel geplaatst (media-id ${igMediaId})`),
    );
  } catch (e) {
    return c.redirect(
      '/admin/social?error=' + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/generate', async (c) => {
  const form = await c.req.parseBody();
  const themeKey = String(form.theme ?? '');
  const theme: Theme | null = themeKey
    ? getThemeByKey(themeKey)
    : getThemeForDate(new Date());
  if (!theme) {
    return c.redirect(
      '/admin/social?error=' + encodeURIComponent('Ongeldig thema'),
    );
  }
  try {
    const { post, warnings } = await runGenerate(theme);
    const flash =
      `Concept aangemaakt voor ${theme.label.nl}.` +
      (warnings.length > 0 ? ' Let op: ' + warnings.join('; ') : '');
    return c.redirect(
      `/admin/social/${post.id}?flash=${encodeURIComponent(flash)}`,
    );
  } catch (e) {
    return c.redirect(
      '/admin/social?error=' + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/generate-just-in', async (c) => {
  try {
    const { runJustInCarouselGenerate } = await import('./social.js');
    const { post, warnings } = await runJustInCarouselGenerate();
    const flash =
      'JustIn-carousel aangemaakt.' +
      (warnings.length > 0 ? ' Let op: ' + warnings.join('; ') : '');
    return c.redirect(
      `/admin/social/${post.id}?flash=${encodeURIComponent(flash)}`,
    );
  } catch (e) {
    return c.redirect(
      '/admin/social?error=' + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/:id/approve', async (c) => {
  const id = c.req.param('id');
  const [updated] = await db
    .update(schema.socialPosts)
    .set({ status: 'approved', updatedAt: new Date() })
    .where(
      and(
        eq(schema.socialPosts.id, id),
        eq(schema.socialPosts.status, 'draft'),
      ),
    )
    .returning();
  if (!updated) {
    return c.redirect(
      '/admin/social?error=' +
        encodeURIComponent('Alleen concepten kunnen worden goedgekeurd'),
    );
  }
  return c.redirect(
    '/admin/social?flash=' + encodeURIComponent('Goedgekeurd — wacht op publish-cron'),
  );
});

/**
 * Goedkeuren + direct publiceren in één klik. Handig voor ad-hoc
 * posts waar je niet op de geplande cron-tijd wilt wachten — én voor
 * snel debuggen van IG API-issues. Faalt de publish, dan blijft de
 * status 'failed' staan (zoals runPublish doet) zodat je 't kan
 * retryen.
 */
adminUi.post('/social/:id/approve-and-publish', async (c) => {
  const id = c.req.param('id');
  const [updated] = await db
    .update(schema.socialPosts)
    .set({ status: 'approved', updatedAt: new Date() })
    .where(
      and(
        eq(schema.socialPosts.id, id),
        eq(schema.socialPosts.status, 'draft'),
      ),
    )
    .returning();
  if (!updated) {
    return c.redirect(
      '/admin/social?error=' +
        encodeURIComponent('Alleen concepten kunnen worden goedgekeurd'),
    );
  }
  try {
    const { igMediaId } = await runPublish(id);
    return c.redirect(
      `/admin/social/${id}?flash=` +
        encodeURIComponent(`Gepubliceerd op Instagram (media-id ${igMediaId})`),
    );
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/:id/publish', async (c) => {
  const id = c.req.param('id');
  try {
    const { igMediaId } = await runPublish(id);
    return c.redirect(
      `/admin/social/${id}?flash=` +
        encodeURIComponent(`Gepubliceerd op Instagram (media-id ${igMediaId})`),
    );
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/:id/delete', async (c) => {
  const id = c.req.param('id');
  const [existing] = await db
    .select({ status: schema.socialPosts.status })
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id));
  if (!existing) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('Niet gevonden'));
  }
  if (existing.status === 'posted') {
    return c.redirect(
      '/admin/social?error=' +
        encodeURIComponent('Geposte berichten kunnen niet worden verwijderd'),
    );
  }
  await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, id));
  return c.redirect('/admin/social?flash=' + encodeURIComponent('Verwijderd'));
});

/** Alleen de caption opnieuw vragen aan Claude — slides en picks blijven. */
adminUi.post('/social/:id/regenerate-caption', async (c) => {
  const id = c.req.param('id');
  const [existing] = (await db
    .select()
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id))) as SocialPostRow[];
  if (!existing) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('Niet gevonden'));
  }
  if (existing.status !== 'draft') {
    return c.redirect(
      `/admin/social/${id}?error=` +
        encodeURIComponent('Alleen concepten kunnen worden aangepast'),
    );
  }
  const occurrenceIds = existing.meta?.occurrenceIds ?? [];
  if (occurrenceIds.length === 0) {
    return c.redirect(
      `/admin/social/${id}?error=` +
        encodeURIComponent('Geen occurrence-IDs opgeslagen voor deze post'),
    );
  }

  const rows = await db
    .select({
      occurrenceId: schema.occurrences.id,
      startsAt: schema.occurrences.startsAt,
      endsAt: schema.occurrences.endsAt,
      title: schema.events.title,
      category: schema.events.category,
      venueName: schema.venues.name,
      venueType: schema.venues.type,
      venueInstagram: schema.venues.instagram,
    })
    .from(schema.occurrences)
    .innerJoin(schema.events, eq(schema.events.id, schema.occurrences.eventId))
    .innerJoin(schema.venues, eq(schema.venues.id, schema.events.venueId))
    .where(inArray(schema.occurrences.id, occurrenceIds));

  // Herstel oorspronkelijke volgorde uit meta zodat Claude dezelfde lijst ziet
  const ordered = occurrenceIds
    .map((oid) => rows.find((r) => r.occurrenceId === oid))
    .filter((r): r is NonNullable<typeof r> => r != null);

  if (ordered.length === 0) {
    return c.redirect(
      `/admin/social/${id}?error=` +
        encodeURIComponent('Bijbehorende events kunnen niet meer worden gevonden'),
    );
  }

  try {
    const result = await generateCaption({
      date: existing.scheduledFor,
      picks: ordered.map((r) => ({
        title: r.title,
        venueName: r.venueName,
        venueType: r.venueType,
        venueInstagram: r.venueInstagram,
        category: r.category,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
      })),
    });
    await db
      .update(schema.socialPosts)
      .set({ caption: result.caption, updatedAt: new Date() })
      .where(eq(schema.socialPosts.id, id));
    const flashText =
      result.source === 'fallback'
        ? 'Caption ververst (fallback — Claude niet bereikt)'
        : 'Caption ververst';
    return c.redirect(`/admin/social/${id}?flash=` + encodeURIComponent(flashText));
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

adminUi.post('/social/:id/regenerate', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  const skipParam = String(form.skip ?? '').trim();
  const resetSkips = String(form.reset ?? '') === '1';

  const [existing] = await db
    .select()
    .from(schema.socialPosts)
    .where(eq(schema.socialPosts.id, id));
  if (!existing) {
    return c.redirect('/admin/social?error=' + encodeURIComponent('Niet gevonden'));
  }
  if (existing.status !== 'draft') {
    return c.redirect(
      '/admin/social?error=' +
        encodeURIComponent('Alleen concepten kunnen worden regenererd'),
    );
  }

  const accumulated = new Set<string>(
    resetSkips ? [] : (existing.meta?.skippedEventIds ?? []),
  );
  for (const raw of skipParam.split(',').map((s) => s.trim()).filter(Boolean)) {
    accumulated.add(raw);
  }

  try {
    const themeKey =
      (existing.meta?.themeKey as string | undefined) ?? existing.slot;
    const theme =
      getThemeByKey(themeKey) ??
      getThemeForDate(new Date()) ??
      THEMES[0]; // weekend → fallback op eerste theme i.p.v. crash
    await runGenerate(theme, {
      existingId: id,
      skipIds: accumulated,
    });
    const flashText = resetSkips
      ? 'Skip-lijst gewist en opnieuw gegenereerd'
      : skipParam
        ? `Event geskipt, alternatief gekozen`
        : 'Opnieuw gegenereerd';
    return c.redirect(
      `/admin/social/${id}?flash=` + encodeURIComponent(flashText),
    );
  } catch (e) {
    return c.redirect(
      `/admin/social/${id}?error=` + encodeURIComponent((e as Error).message),
    );
  }
});

// ─── Trefwoorden ────────────────────────────────────────────────────────

/**
 * De lijst woorden die een event op niet-live zet.
 *
 * Twee dingen op één pagina, met opzet in deze volgorde: eerst een woord
 * uitproberen, daarna de lijst. Een trefwoord is namelijk gevaarlijker dan
 * het lijkt — "art" pakt ook Mozart — dus de droge run is hier geen extra
 * knop maar de weg naar binnen. Je ziet wat een woord raakt vóór je 'm
 * bewaart.
 *
 * Wat je hier doet werkt terug én vooruit: uitzetten geldt voor het aanbod
 * dat er nu staat, en na elke sync draait dezelfde lijst nog een keer over
 * wat er nieuw is binnengekomen.
 */
adminUi.get('/trefwoorden', async (c) => {
  const terms = await listBlockedTerms();
  // Wat mensen zochten en niet vonden. Dezelfde pagina, want het is
  // dezelfde vraag van twee kanten: wat hoort er niet in de catalogus, en
  // wat mist er juist in.
  const misses = await db
    .select()
    .from(schema.searchMisses)
    .orderBy(desc(schema.searchMisses.hits))
    .limit(25);
  const off = Number(c.req.query('off') ?? 0);
  const added = c.req.query('added');
  const removed = c.req.query('removed');

  return c.html(
    <Layout title="Trefwoorden" active="trefwoorden">
      <h2>Trefwoorden</h2>
      <p style="opacity:0.7;font-size:14px;margin-top:-8px;">
        Woorden die niet in het aanbod horen. Een event met zo'n woord in de
        titel of in de line-up gaat op <strong>niet-live</strong> — het blijft
        wel bestaan, dus je kan het altijd terugzetten. De lijst draait na
        elke sync automatisch over wat er nieuw binnenkwam.
      </p>

      {added ? (
        <article style="padding:12px 16px;">
          <strong>"{added}" toegevoegd</strong>
          <div style="font-size:13px;opacity:0.75;margin-top:6px;">
            {off === 0
              ? 'Er stond niets live dat hierop matcht.'
              : `${off} event${off === 1 ? '' : 's'} op niet-live gezet.`}
          </div>
        </article>
      ) : null}
      {removed ? (
        <article style="padding:12px 16px;">
          <strong>"{removed}" weggehaald</strong>
          <div style="font-size:13px;opacity:0.75;margin-top:6px;">
            Events die dit woord had uitgezet blijven uit — die zet je zelf
            weer aan waar je ze wil hebben.
          </div>
        </article>
      ) : null}
      {!added && !removed && c.req.query('off') ? (
        <article style="padding:12px 16px;">
          <strong>
            {off === 0
              ? 'Niets te doen'
              : `${off} event${off === 1 ? '' : 's'} op niet-live gezet`}
          </strong>
        </article>
      ) : null}

      <h3 style="margin-top:32px;">Woord uitproberen</h3>
      <form method="post" action="/admin/trefwoorden/check">
        <div class="grid">
          <label>
            Woord
            <input
              type="text"
              name="term"
              placeholder="lunch"
              required
              autofocus
            />
          </label>
          <label>
            Waarom (optioneel)
            <input type="text" name="note" placeholder="geen lunchconcerten" />
          </label>
        </div>
        <button type="submit" style="width:auto;">
          Kijken wat dit raakt
        </button>
      </form>

      <h3 style="margin-top:32px;">Lijst ({terms.length})</h3>
      {terms.length === 0 ? (
        <p style="opacity:0.7;font-size:14px;">Nog geen trefwoorden.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Woord</th>
              <th>Waarom</th>
              <th>Sinds</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {terms.map((t) => (
              <tr>
                <td>
                  <strong>{t.term}</strong>
                </td>
                <td style="opacity:0.75;">{t.note ?? ''}</td>
                <td style="opacity:0.6;font-size:13px;">
                  {fmtDate(t.createdAt)}
                </td>
                <td style="text-align:right;">
                  <form method="post" action="/admin/trefwoorden/delete">
                    <input type="hidden" name="term" value={t.term} />
                    <button
                      class="secondary outline"
                      type="submit"
                      style="padding:4px 10px;font-size:13px;"
                    >
                      Weghalen
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 style="margin-top:36px;">Gezocht, niets gevonden</h3>
      <p style="opacity:0.7;font-size:14px;margin-top:-8px;">
        Wat mensen intypten waar geen enkel event, zaal of artiest bij
        hoorde. Het eerlijkste signaal dat er is over wat er mist: iemand
        nam de moeite te zoeken en kreeg een leeg scherm. Staat er een
        artiest bij die vaak terugkomt, dan weet je welke zaal je moet
        bellen.
      </p>
      {misses.length === 0 ? (
        <p style="opacity:0.7;font-size:14px;">
          Nog niets — of iedereen vindt wat hij zoekt.
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Gezocht op</th>
              <th>Keer</th>
              <th>Laatst</th>
            </tr>
          </thead>
          <tbody>
            {misses.map((m) => (
              <tr>
                <td>
                  <strong>{m.q}</strong>
                </td>
                <td>{m.hits}</td>
                <td style="opacity:0.6;font-size:13px;">{fmtDate(m.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {terms.length > 0 ? (
        <div style="display:flex;gap:10px;margin-top:16px;">
          <form method="post" action="/admin/trefwoorden/check">
            <input type="hidden" name="all" value="1" />
            <button class="secondary" type="submit">
              Hele lijst droog draaien
            </button>
          </form>
          <form
            method="post"
            action="/admin/trefwoorden/run"
            onsubmit="return confirm('Hele lijst nu toepassen op het bestaande aanbod?')"
          >
            <button type="submit">Hele lijst nu uitzetten</button>
          </form>
        </div>
      ) : null}
    </Layout>
  );
});

/**
 * De droge run. Verandert niets en rendert z'n eigen uitkomst in plaats van
 * terug te sturen met query-params: een lijst titels past niet in een URL,
 * en een refresh doet hier niets dan opnieuw kijken.
 */
adminUi.post('/trefwoorden/check', async (c) => {
  const form = await c.req.parseBody();
  const whole = String(form.all ?? '') === '1';
  const term = normalizeTerm(String(form.term ?? ''));
  const note = String(form.note ?? '').trim();

  if (!whole && term.length === 0) {
    return c.redirect('/admin/trefwoorden');
  }

  const { hits } = await applyBlockedTerms({
    dryRun: true,
    terms: whole ? undefined : [term],
  });

  return c.html(
    <Layout title="Droog gedraaid" active="trefwoorden">
      <h2>{whole ? 'Hele lijst, droog' : `"${term}", droog`}</h2>
      <p style="opacity:0.7;font-size:14px;margin-top:-8px;">
        Er is niets gewijzigd. Dit is wat er op niet-live zou gaan.
      </p>

      <article style="padding:12px 16px;">
        <strong>
          {hits.length === 0
            ? 'Geen enkel live event matcht'
            : `${hits.length} event${hits.length === 1 ? '' : 's'}`}
        </strong>
      </article>

      {hits.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Event</th>
              <th>Zaal</th>
              <th>Woord</th>
              <th>Gevonden in</th>
            </tr>
          </thead>
          <tbody>
            {hits.map((h) => (
              <tr>
                <td>
                  <a href={`/admin/events/${h.eventId}`}>{h.title}</a>
                </td>
                <td style="opacity:0.75;">{h.venue}</td>
                <td>
                  <code>{h.term}</code>
                </td>
                <td style="opacity:0.6;font-size:13px;">{h.found}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <div style="display:flex;gap:10px;margin-top:20px;">
        {whole ? (
          <form
            method="post"
            action="/admin/trefwoorden/run"
            onsubmit="return confirm('Deze events nu op niet-live zetten?')"
          >
            <button type="submit" disabled={hits.length === 0}>
              Nu uitzetten
            </button>
          </form>
        ) : (
          <form method="post" action="/admin/trefwoorden/add">
            <input type="hidden" name="term" value={term} />
            <input type="hidden" name="note" value={note} />
            <button type="submit">
              {hits.length === 0
                ? 'Toch toevoegen aan de lijst'
                : 'Toevoegen en uitzetten'}
            </button>
          </form>
        )}
        <a href="/admin/trefwoorden" role="button" class="secondary outline">
          Terug
        </a>
      </div>
    </Layout>
  );
});

/** Woord opslaan én meteen toepassen — anders sta je met een lijst die
    pas bij de volgende sync iets doet. */
adminUi.post('/trefwoorden/add', async (c) => {
  const form = await c.req.parseBody();
  const term = normalizeTerm(String(form.term ?? ''));
  const note = String(form.note ?? '').trim();
  if (term.length === 0) return c.redirect('/admin/trefwoorden');

  await db
    .insert(schema.blockedTerms)
    .values({ term, note: note || null })
    .onConflictDoUpdate({
      target: schema.blockedTerms.term,
      set: { note: note || null },
    });

  const { unpublished } = await applyBlockedTerms({ terms: [term] });
  const qs = new URLSearchParams({
    added: term,
    off: String(unpublished),
  });
  return c.redirect(`/admin/trefwoorden?${qs.toString()}`);
});

adminUi.post('/trefwoorden/delete', async (c) => {
  const form = await c.req.parseBody();
  const term = normalizeTerm(String(form.term ?? ''));
  if (term.length === 0) return c.redirect('/admin/trefwoorden');
  await db
    .delete(schema.blockedTerms)
    .where(eq(schema.blockedTerms.term, term));
  return c.redirect(
    `/admin/trefwoorden?removed=${encodeURIComponent(term)}`
  );
});

adminUi.post('/trefwoorden/run', async (c) => {
  const { unpublished } = await applyBlockedTerms();
  return c.redirect(`/admin/trefwoorden?off=${unpublished}`);
});
