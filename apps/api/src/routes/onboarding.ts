/**
 * Wat de onboarding nodig heeft en nergens anders bestond:
 *
 *  - `POST /onboarding/genres` — muziekstromingen die je leuk vindt naar
 *    `genre_prefs` (tot nu toe kon alleen de MCP daar schrijven). Vervangt
 *    je likes; wat je niet leuk vindt blijft staan.
 *  - `GET /onboarding/artists` — artiesten die het komende halfjaar in je
 *    stad spelen en bij je stromingen en smaak passen, om meteen te
 *    volgen. Met `offset` om door te scrollen.
 *
 * Zalen volgen gaat via de bestaande `/venue-follows/bulk`.
 */
import { and, eq, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { GENRE_KEYS, type GenreKey } from '../alerts/genres.js';
import { GENRE_ALIAS_CTE, hasGenre } from '../alerts/match.js';
import { auth } from '../auth.js';
import { db, schema } from '../db/index.js';
import { parseCities } from './_helpers.js';

async function requireUserId(c: Context): Promise<string | Response> {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: 'unauthorized' }, 401);
  return session.user.id;
}

const isGenreKey = (k: string): k is GenreKey => (GENRE_KEYS as string[]).includes(k);

export const onboardingRoute = new Hono();

onboardingRoute.post('/genres', async (c) => {
  const me = await requireUserId(c);
  if (typeof me !== 'string') return me;
  const parsed = z
    .object({ likes: z.array(z.string().max(40)).max(60) })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid' }, 400);
  const likes = [...new Set(parsed.data.likes.filter(isGenreKey))];

  await db.transaction(async (tx) => {
    await tx
      .delete(schema.genrePrefs)
      .where(and(eq(schema.genrePrefs.userId, me), eq(schema.genrePrefs.sentiment, 'like')));
    if (likes.length > 0) {
      await tx
        .insert(schema.genrePrefs)
        .values(likes.map((genre) => ({ userId: me, genre, sentiment: 'like' as const })))
        // Stond hij op "niet leuk", dan wint de nieuwe keuze.
        .onConflictDoUpdate({
          target: [schema.genrePrefs.userId, schema.genrePrefs.genre],
          set: { sentiment: 'like' },
        });
    }
  });
  return c.json({ likes });
});

const SCENES = ['dansen', 'concerten', 'klassiek_jazz', 'theater', 'film', 'kunst', 'lezingen'] as const;
const FLAVORS = ['mainstream', 'alternatief', 'niche'] as const;

/**
 * In welk smaakvakje een zaal valt. Mainstream is geen smaak die je kiest
 * maar iets wat je uitzet: de arena's (capaciteit `xl`: Ziggo Dome, Johan
 * Cruijff ArenA, AFAS Live, Ahoy). Niche = underground en fringe. De rest
 * is alternatief, ook als `venues.scene` "mainstream" zegt: Paradiso en
 * Melkweg zijn voor deze vraag gewoon alternatief (Diederik, 27 nov 2026).
 */
const FLAVOR_OF = (alias: string) => sql.raw(`(CASE
  WHEN ${alias}.capacity = 'xl' THEN 'mainstream'
  WHEN ${alias}.scene::text IN ('underground', 'fringe') THEN 'niche'
  ELSE 'alternatief' END)`);

/** `?flavors=alternatief,niche` → de gekozen vakjes; leeg = alles. */
const parseFlavors = (c: Context) => {
  const raw = (c.req.query('flavors') ?? '').split(',');
  const picked = FLAVORS.filter((f) => raw.includes(f));
  return picked.length > 0 ? picked : [...FLAVORS];
};
const flavorIn = (alias: string, flavors: string[]) =>
  sql`${FLAVOR_OF(alias)} IN (${sql.join(flavors.map((f) => sql`${f}`), sql`, `)})`;

/**
 * `GET /onboarding/venues` — zalen in je stad die passen bij wat je
 * trekt. Anders dan de Aanbevolen-suggesties:
 *
 *  - Wat een zaal doet komt uit het échte programma (wat er de komende 90
 *    dagen speelt), niet alleen uit `venues.categories`. Die is bij lang
 *    niet elke zaal ingevuld; Melkweg en Tolhuistuin vielen er zo buiten.
 *  - Smaak is meerkeuze en sluit uit: zie FLAVOR_OF.
 *  - De bekende zalen bovenaan: volgers en drukte wegen mee. Met `offset`
 *    om door te scrollen naar de kleinere.
 *  - Zalen die je al volgt of blokkeert blijven staan (`following`,
 *    `blocked`). Een geblokkeerde zaal hier aanvinken = weer volgen; de
 *    onboarding is een nieuwe keuze.
 */
onboardingRoute.get('/venues', async (c) => {
  const me = await requireUserId(c);
  if (typeof me !== 'string') return me;
  const scenes = (c.req.query('scenes') ?? '').split(',').filter((s) => (SCENES as readonly string[]).includes(s));
  if (scenes.length === 0) return c.json({ venues: [] });
  const flavors = parseFlavors(c);
  const cities = parseCities(c);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 15, 1), 40);
  const offset = Math.min(Math.max(Number(c.req.query('offset')) || 0, 0), 500);

  const upcoming = (cats: string[]) => sql`EXISTS (
    SELECT 1 FROM ${schema.events} e JOIN ${schema.occurrences} o ON o.event_id = e.id
    WHERE e.venue_id = v.id AND e.published AND o.status <> 'cancelled'
      AND o.starts_at > NOW() AND o.starts_at < NOW() + INTERVAL '90 days'
      AND e.category::text IN (${sql.join(cats.map((x) => sql`${x}`), sql`, `)}))`;
  const classical = sql`v.subtype && ARRAY['klassiek','jazz','opera','hedendaags']::text[]`;
  const sceneCond: Record<string, ReturnType<typeof sql>> = {
    dansen: sql`v.type = 'club'`,
    // Minstens de helft van het programma muziek: anders komt elk theater
    // met af en toe een concert mee.
    concerten: sql`(v.type = 'podium' AND NOT COALESCE(${classical}, false) AND (
      SELECT COUNT(*) FILTER (WHERE e.category = 'Muziek') >= 0.5 * COUNT(*) AND COUNT(*) > 0
      FROM ${schema.events} e JOIN ${schema.occurrences} o ON o.event_id = e.id
      WHERE e.venue_id = v.id AND e.published AND o.status <> 'cancelled'
        AND o.starts_at > NOW() AND o.starts_at < NOW() + INTERVAL '90 days'))`,
    klassiek_jazz: sql`(${classical} AND (v.categories && ARRAY['Muziek']::event_category[] OR ${upcoming(['Muziek'])}))`,
    theater: sql`(v.categories && ARRAY['Theater']::event_category[] OR ${upcoming(['Theater'])})`,
    film: sql`(v.categories && ARRAY['Film']::event_category[] OR ${upcoming(['Film'])})`,
    kunst: sql`(v.categories && ARRAY['Kunst']::event_category[] OR ${upcoming(['Kunst'])})`,
    lezingen: sql`(v.categories && ARRAY['Lezing','Literatuur']::event_category[] OR ${upcoming(['Lezing', 'Literatuur'])})`,
  };
  const anyScene = sql.join(scenes.map((s) => sceneCond[s]), sql` OR `);
  const cityCond =
    cities.length > 0 ? sql`AND v.city::text IN (${sql.join(cities.map((x) => sql`${x}`), sql`, `)})` : sql``;

  const rows = await db.execute<{
    id: string;
    slug: string;
    name: string;
    city: string;
    image_url: string | null;
    following: boolean;
    blocked: boolean;
  }>(sql`
    SELECT v.id, v.slug, v.name, v.city::text AS city, v.image_url,
      EXISTS (SELECT 1 FROM ${schema.venueFollows} f
              WHERE f.venue_id = v.id AND f.user_id = ${me} AND f.state = 'volgen') AS following,
      EXISTS (SELECT 1 FROM ${schema.venueFollows} f
              WHERE f.venue_id = v.id AND f.user_id = ${me} AND f.state = 'blokken') AS blocked
    FROM ${schema.venues} v
    WHERE v.published ${cityCond} AND (${anyScene}) AND ${flavorIn('v', flavors)}
    ORDER BY
      (SELECT COUNT(*) FROM ${schema.venueFollows} f WHERE f.venue_id = v.id AND f.state = 'volgen') * 4
      + LEAST((SELECT COUNT(*) FROM ${schema.events} e JOIN ${schema.occurrences} o ON o.event_id = e.id
               WHERE e.venue_id = v.id AND e.published
                 AND o.starts_at > NOW() AND o.starts_at < NOW() + INTERVAL '90 days'), 40) / 4.0
      DESC, v.name, v.id
    LIMIT ${limit} OFFSET ${offset}
  `);
  return c.json({
    venues: rows.rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      city: r.city,
      imageUrl: r.image_url,
      following: r.following,
      blocked: r.blocked,
    })),
  });
});

onboardingRoute.get('/artists', async (c) => {
  const me = await requireUserId(c);
  if (typeof me !== 'string') return me;
  const genres = (c.req.query('genres') ?? '').split(',').map((s) => s.trim()).filter(isGenreKey);
  const cities = parseCities(c);
  const flavors = parseFlavors(c);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 24, 1), 48);
  // Doorscrollen in de onboarding: telkens de volgende bladzijde.
  const offset = Math.min(Math.max(Number(c.req.query('offset')) || 0, 0), 500);

  // Sleutels komen uit de vaste lijst, dus inline in de SQL is veilig.
  const genreCond =
    genres.length > 0
      ? sql.raw(hasGenre(`ARRAY[${genres.map((g) => `'${g}'`).join(',')}]`, true))
      : // Geen stroming gekozen: wel muziek, maar geen klassiek en opera.
        // Wie die wil kiest "klassiek & jazz", en anders vult het
        // Concertgebouw de hele lijst.
        sql.raw(`e.category = 'Muziek' AND NOT ${hasGenre(`ARRAY['klassiek','opera']`, false)}`);
  const cityCond =
    cities.length > 0
      ? sql`AND v.city IN (${sql.join(cities.map((x) => sql`${x}`), sql`, `)})`
      : sql``;

  // Artiesten met een optreden in het komende halfjaar; met foto eerst,
  // dan wie het vaakst speelt. Wie je al volgt valt af.
  const rows = await db.execute<{
    id: string;
    name: string;
    image_url: string | null;
    shows: number;
    next_at: string;
    next_venue: string;
    following: boolean;
  }>(sql`
    WITH ${GENRE_ALIAS_CTE},
    shows AS (
      SELECT ea.artist_id, o.starts_at, v.name AS venue
      FROM ${schema.eventArtists} ea
      JOIN ${schema.events} e ON e.id = ea.event_id AND e.published
      JOIN ${schema.venues} v ON v.id = e.venue_id AND v.published ${cityCond}
      JOIN ${schema.occurrences} o ON o.event_id = e.id AND o.status <> 'cancelled'
        AND o.starts_at > NOW() AND o.starts_at < NOW() + INTERVAL '180 days'
      WHERE ea.role = 'optreden' AND ${genreCond} AND ${flavorIn('v', flavors)}
    )
    SELECT a.id, a.name, a.image_url, COUNT(*)::int AS shows,
      MIN(s.starts_at) AS next_at,
      (ARRAY_AGG(s.venue ORDER BY s.starts_at))[1] AS next_venue,
      EXISTS (SELECT 1 FROM ${schema.artistFollows} f
              WHERE f.user_id = ${me} AND f.artist_id = a.id) AS following
    FROM shows s
    JOIN ${schema.artists} a ON a.id = s.artist_id
    GROUP BY a.id
    -- Wie je al volgt eerst (zodat je ziet dat Andreas dat weet), dan met
    -- foto, dan wie het vaakst speelt. a.id als laatste: een vaste
    -- volgorde, anders schuift een artiest tussen twee bladzijdes.
    ORDER BY 7 DESC, (a.image_url IS NOT NULL) DESC, COUNT(*) DESC, MIN(s.starts_at), a.id
    LIMIT ${limit} OFFSET ${offset}
  `);

  return c.json({
    artists: rows.rows.map((r) => ({
      id: r.id,
      name: r.name,
      imageUrl: r.image_url,
      shows: r.shows,
      nextAt: r.next_at,
      nextVenue: r.next_venue,
      following: r.following,
    })),
  });
});

