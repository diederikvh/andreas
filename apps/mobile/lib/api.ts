/**
 * Thin fetch-wrapper voor de @andreas/api server. Zet `EXPO_PUBLIC_API_URL`
 * in `apps/mobile/.env` voor non-default hosts (bv. fysiek toestel:
 * `EXPO_PUBLIC_API_URL=http://192.168.x.y:8787`).
 *
 * `EXPO_PUBLIC_*` envs worden door Expo aan de client gehangen; alle
 * andere envs zitten alleen in build-tooling.
 */

const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8787';

export type ApiFriendBadge = {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
};

export type EventKind = 'show' | 'exhibition';

export type OccurrenceStatus = 'scheduled' | 'cancelled' | 'sold_out';

export type ApiLineupEntry = {
  name: string;
  role?: 'dj' | 'support' | 'headliner' | 'act';
  /** Pointer naar `artists.id` als de naam gematched is aan een
      canonical artist-record (via MusicBrainz-enrichment). UI maakt
      lineup-rij klikbaar naar /artist/{slug} alleen als deze set is. */
  artistId?: string;
};

export type ApiOccurrence = {
  id: string;
  startsAt: string;
  endsAt: string | null;
  priceCents: number | null;
  priceNote: string | null;
  ticketUrl: string | null;
  /** Optionele zaal binnen venue (bv. "Kleine Zaal", "Zaal 1"). */
  room: string | null;
  /** Lineup voor dit specifieke moment. Wisselt voor wekelijkse feesten,
      vaak leeg voor films. */
  lineup: ApiLineupEntry[] | null;
  status: OccurrenceStatus;
  /** Venue van dit specifieke moment. Voor films kan dit afwijken van
      `event.venue`: één 'Anora'-event heeft occurrences in verschillende
      bioscopen. Voor concerts/theater is dit gelijk aan `event.venue`.
      Nullable als fallback — UI valt dan terug op event-niveau venue.
      `lat`/`lng`/`type` worden gebruikt voor de Kaart-pin per
      occurrence (multi-venue films krijgen een pin per bioscoop). */
  venue: {
    id: string;
    slug: string;
    name: string;
    lat: number;
    lng: number;
    type: string | null;
    /** Plaats van déze venue — bij films de bioscoop, niet de venue die
        het event scrapete. Samen met `wijk` de regel onder de naam. */
    city?: VenueCity | null;
    wijk?: VenueWijk | null;
  } | null;
  /** Vrienden die specifiek díe occurrence hebben gesaved. Een save
      voor de woensdag-voorstelling laat alleen daar de pill zien, niet
      bij de overige occurrences van dezelfde film. Optioneel: list-
      endpoints vullen 'm; standalone-shapes (saves, mocks) niet. */
  friendsSaved?: ApiFriendBadge[];
  friendsSavedCount?: number;
};

export type ApiEvent = {
  id: string;
  title: string;
  description: string | null;
  /** `show` (concert/film/club/voorstelling/opening) of `exhibition`
      (doorlopende tentoonstelling). UI toont voor `exhibition` een
      "loopt t/m …" label i.p.v. een tijdslot. */
  kind: EventKind;
  /** Eerstvolgende occurrence — gedenormaliseerd zodat list-views
      (Avond/Agenda/Kaart/Gered) niet hoeven te joinen. Voor afgelopen
      events of exhibitions die net afgelopen zijn kan dit `null` zijn. */
  startsAt: string;
  endsAt: string | null;
  priceCents: number | null;
  /** Vrije korte noot bij de prijs. Overschrijft venue.priceNote. */
  priceNote?: string | null;
  ticketUrl: string | null;
  /** Aantal komende occurrences (incl. de huidige `startsAt`). UI gebruikt
      dit om "+ 4 meer" te tonen achter de eerste tijd. */
  occurrenceCount: number;
  /** Voor list-endpoints (Avond/Agenda/Kaart): alle occurrences in de
      gevraagde datum-range. UI kan per occurrence flatmappen zodat een
      multi-occurrence event op meerdere dagen verschijnt — een 3-daags
      festival komt zo op alle 3 dagen in de Agenda terug. */
  occurrencesInRange?: ApiOccurrence[];
  imageUrl: string | null;
  /** Verticale poster (TMDb of venue-poster), gemirrored naar Bunny.
      Display-prioriteit in lijst-thumbs: `posterUrl ?? imageUrl`. */
  posterUrl?: string | null;
  /** Landscape sfeerbeeld voor de detail-hero (TMDb backdrop of
      venue-still). Display-prioriteit: `stillUrl ?? imageUrl`. */
  stillUrl?: string | null;
  /** Full YouTube/Vimeo URL voor films met een official trailer.
      Alleen tonen als niet null. */
  trailerUrl?: string | null;
  category: 'Muziek' | 'Theater' | 'Literatuur' | 'Film' | 'Kunst' | 'Lezing' | 'Activiteit';
  featured: boolean;
  /** Alleen gevuld door `/events/new`: in welke baan dit event valt. */
  lane?: Lane;
  /** Alleen `/events/new`: hoeveel datums er sinds `since` bij kwamen. */
  newOccurrenceCount?: number;
  /** Alleen `/events/new`: bestond het event zelf nog niet (true), of
      kreeg een bestaand event er datums bij (false)? */
  isNewEvent?: boolean;
  /** Alleen `/events/new`: de occurrence waar een ja/nee op landt. */
  rateOccurrenceId?: string;
  /** Venue van de eerstvolgende occurrence. Voor films met multi-venue
      (Anora speelt bij Eye én Kriterion) wijkt dit af van `venue` — die
      blijft "wie scrapete dit het eerst" en is voor list-rendering vaak
      misleidend. UI rendert in lijstrijen typisch
      `nextOccurrenceVenue?.name ?? venue.name`. */
  nextOccurrenceVenue?: {
    id: string;
    slug: string;
    name: string;
    lat: number;
    lng: number;
    type: string | null;
    /** Plaats van déze venue — bij films de bioscoop, niet de venue die
        het event scrapete. Samen met `wijk` de regel onder de naam. */
    city?: VenueCity | null;
    wijk?: VenueWijk | null;
  } | null;
  venue: {
    id: string;
    slug: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    /** Venue-type (podium/club/galerie/museum/film/ruimte/boekhandel-cafe).
        Optioneel — niet alle endpoints leveren 'm; UI gebruikt 'm voor de
        venue-tone-pill in lijst-rijen. */
    type?: VenueType | null;
    /** Wijk (noord/zuid/zaandam/etc.). Optioneel — meegezonden door de
        events-list endpoints zodat de venue-header op /clubs /live
        /theater 'm naast venue-type kan tonen. */
    wijk?: VenueWijk | null;
    /** Stad van de venue. Samen met `wijk` de plaatsregel onder de naam. */
    city?: VenueCity | null;
    /** Scene (mainstream/alternatief/underground/fringe). Gebruikt door
        Vandaag-rails om galleries te splitsen op professioneel vs DIY. */
    scene?: VenueScene | null;
    /** Vrije subtype-tags op de venue (bv. ['fotografie'] voor FOAM). Vandaag
        groepeert musea hierop. */
    subtype?: string[] | null;
    description?: string | null;
    imageUrl?: string | null;
    /** Default priceNote vanuit venue (bv. "lidmaatschap vereist"). */
    priceNote?: string | null;
  };
  /** Tot 3 vrienden die dit event ook hebben opgeslagen. */
  friendsSaved?: ApiFriendBadge[];
  /** Totale telling van vrienden die dit event hebben opgeslagen. */
  friendsSavedCount?: number;
  /** Aantal non-revoked invites die ik zelf verstuurd heb voor de
      eerstvolgende occurrence. Mobile gebruikt 't voor de badge naast
      de invite-icoon op clubs/live/theater cards. */
  myInvitesCount?: number;
  /** Door mij verstuurde invites voor dit event (alleen op detail). */
  myInvites?: ApiEventInviteRecord[];
  /** Uitnodigingen aan mij verstuurd die ik geaccepteerd heb — voor de
      "connection"-markering in de crew-lijst op event-detail. */
  incomingAcceptedInvites?: ApiIncomingAcceptedInvite[];
  /** Iedereen met een 'going'-respons op invitations voor dit event
   *  waar IK ook in zit (initiator óf groepslid). Inclusief groepsleden
   *  die geen vrienden zijn. Per spec: "Bij event-detail zichtbaar:
   *  'X gaat ook'". `viaGroupName` is gezet voor groep-invites. */
  peopleGoing?: ApiPersonGoing[];
  /** Volg ik de venue van dit event? Mobile groepeert hierop. */
  venueFollowed?: boolean;
  /** Series waar dit event onderdeel van is (bv. ADE, Lenteballet). */
  series?: ApiSeriesBadge[];
  /** Specifieke genres binnen `category` (techno/hip-hop/jazz/etc).
      Vrije array. Filter scheidt clientside per categorie. */
  genres?: string[];
  /** ISO van toen 't event in onze DB landde (door scraper of admin).
      Alleen meegestuurd door endpoints die op nieuws-volgorde tonen
      (bv. `/events/new`). Voor reguliere list-endpoints null. */
  createdAt?: string;
  /** ISO van toen de nieuwste vóórstelling van dit event binnenkwam.
      Dát is waar `/events/new` op filtert en sorteert -- `createdAt`
      hierboven is het event zelf en kan maanden ouder zijn. */
  addedAt?: string;
  /** Uitlegbare aanbevelings-reden ("Omdat je vaker techno redt"). Alleen
      gevuld door `/events/for-you`. */
  reason?: string | null;
};

/** Detail-respons: event met de volledige lijst occurrences. */
export type ApiEventDetail = ApiEvent & {
  occurrences: ApiOccurrence[];
};

export type ApiGenreBucket = {
  genre: string;
  category: ApiEvent['category'];
  count: number;
};

export type ApiSeriesBadge = {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
};

/** Drie-status-respons (plus pending) sinds slice B. */
export type InvitationStatus = 'pending' | 'going' | 'maybe' | 'not_going';

export type ApiEventInviteRecord = {
  id: string;
  status: InvitationStatus;
  message: string | null;
  to: ApiPublicUser;
  /** Welke specifieke occurrence heb ik deze invitee voor uitgenodigd. */
  occurrenceId: string;
  occurrenceStartsAt: string;
  /** Niet-NULL = ik heb deze persoon al een keer herinnerd. Per spec
      maar één reminder per (invitation, ontvanger). */
  reminderSentAt: string | null;
  /** Naam van de groep waarlangs deze recipient is uitgenodigd. NULL =
      1-op-1. Voor crew-context "via Vrijdagclub". */
  viaGroupName: string | null;
};

/** Inkomende invite waarop ik 'going' heb geantwoord — voor de
 *  "Gaat mee"-pill op vrienden die mij hebben uitgenodigd én wiens
 *  uitnodiging ik heb geaccepteerd. Naam blijft `IncomingAccepted`
 *  voor minimal churn; semantiek = mijn response is 'going'. */
export type ApiIncomingAcceptedInvite = {
  id: string;
  occurrenceId: string;
  from: ApiPublicUser;
};

/** Iemand die going-respons op een gedeelde invitation heeft — voor de
 *  crew-lijst op event-detail. `viaGroupName` is de groepsnaam waarlangs
 *  ik visibility heb op deze person ("Roos · via Vrijdagclub"); null = 1-op-1. */
export type ApiPersonGoing = {
  user: ApiPublicUser;
  occurrenceId: string;
  viaGroupName: string | null;
};

export type EventsFilter = {
  featured?: boolean;
  /** ISO datestring */
  from?: string;
  /** ISO datestring */
  to?: string;
  category?: ApiEvent['category'];
  venueType?: VenueType;
  q?: string;
  /** Multi-select OR-filter — events met minstens één van deze genres. */
  genres?: string[];
  limit?: number;
  /** Strip de zware velden (description, address, scene/subtype/priceNote
      /imageUrl op venue, friendsSaved per occurrence, series-array) uit
      de response. Voor rail/lijst-rendering: ~60% payload-reductie. */
  lean?: boolean;
};

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function getEvents(
  filter: EventsFilter = {},
): Promise<ApiEvent[]> {
  const params = new URLSearchParams();
  if (filter.featured) params.set('featured', 'true');
  if (filter.from) params.set('from', filter.from);
  if (filter.to) params.set('to', filter.to);
  if (filter.category) params.set('category', filter.category);
  if (filter.venueType) params.set('venueType', filter.venueType);
  if (filter.q && filter.q.trim().length > 0) params.set('q', filter.q.trim());
  if (filter.genres && filter.genres.length > 0) {
    for (const g of filter.genres) params.append('genre', g);
  }
  if (filter.limit) params.set('limit', String(filter.limit));
  if (filter.lean) params.set('lean', '1');
  addHomeCities(params);
  const qs = params.toString();
  // authedRequest stuurt de bearer mee als die er is, anders niet —
  // /events werkt voor uitgelogde users (zonder friendsSaved data) en
  // ingelogde users (mét friendsSaved).
  const { events } = await authedRequest<{ events: ApiEvent[] }>(
    `/events${qs ? `?${qs}` : ''}`,
  );
  return events;
}

/** "Voor jou" — gepersonaliseerde aanbevelingen op basis van eigen
    save-historie + gevolgde venues + vrienden-saves. Backend: GET
    /events/for-you. Rail-mode (default): score-desc gesorteerd, 21d
    horizon (of 7d met `weekOnly`), cap 30. Lege array voor uitgelogd
    of zonder profiel-input (geen saves én geen follows). */
export async function getForYouEvents(
  opts: { weekOnly?: boolean; tonight?: boolean } = {},
): Promise<ApiEvent[]> {
  const params = new URLSearchParams();
  if (opts.tonight) {
    params.set('window', 'tonight');
    params.set('limit', '6');
  } else if (opts.weekOnly) {
    params.set('week', '1');
  }
  addHomeCities(params);
  const qs = params.toString();
  const { events } = await authedRequest<{ events: ApiEvent[] }>(
    `/events/for-you${qs ? `?${qs}` : ''}`,
  );
  return events;
}

/** "Voor jou" feed-mode — chronologisch gesorteerd, cursor-pagination
    voor infinite scroll op `/voor-jou`. Backend: GET
    /events/for-you?mode=feed&cursor=...&limit=20&category=Film. */
export async function getForYouFeed(
  opts: {
    cursor?: string | null;
    limit?: number;
    /** Eén of meer categorieën — joined met komma's voor het endpoint
        (`?category=Muziek,Film`). Lege array = geen filter. */
    categories?: ApiEvent['category'][];
  } = {},
): Promise<{ events: ApiEvent[]; nextCursor: string | null }> {
  const params = new URLSearchParams({ mode: 'feed' });
  addHomeCities(params);
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.categories && opts.categories.length > 0) {
    params.set('category', opts.categories.join(','));
  }
  return authedRequest<{ events: ApiEvent[]; nextCursor: string | null }>(
    `/events/for-you?${params.toString()}`,
  );
}

/**
 * "Net binnen sinds X": events met createdAt > since. Gebruikt voor de
 * shortcut-badge + primaire lijst op /new.
 */
/**
 * De vier banen waarin je een avond kiest (plus een restbak voor kunst,
 * lezingen en literatuur). Server leidt 'm af per occurrence — zie
 * LANE_SQL in `routes/events.ts`.
 */
export const LANES = ['film', 'theater', 'live', 'club', 'kunst'] as const;
export type Lane = (typeof LANES)[number];

export type NewArrivals = {
  events: ApiEvent[];
  /** Aantal events dat aan het filter voldoet vóór de cap — voedt
      "15 van 47" en de meer-knop. */
  total: number;
  /** Per baan het aantal events, altijd ongefilterd geteld zodat de
      chips laten zien wat je wegklikt. */
  laneCounts: Record<Lane, number>;
};

export async function getNewEventsSince(
  since: Date,
  opts: { lanes?: Lane[]; limit?: number } = {},
): Promise<NewArrivals> {
  const params = new URLSearchParams({ since: since.toISOString() });
  if (opts.lanes && opts.lanes.length > 0)
    params.set('lane', opts.lanes.join(','));
  if (opts.limit) params.set('limit', String(opts.limit));
  addHomeCities(params);
  return authedRequest<NewArrivals>(`/events/new?${params.toString()}`);
}

/** Slanke venue-shape voor de search-resultaten lijst. */
export type ApiSearchVenue = {
  id: string;
  slug: string;
  name: string;
  address: string;
  type: VenueType | null;
  wijk: VenueWijk | null;
  city: VenueCity | null;
  imageUrl: string | null;
  lat: number;
  lng: number;
};

export type SearchResponse = {
  venues: ApiSearchVenue[];
  artists: ApiSearchArtist[];
  events: ApiEvent[];
  eventsHasMore: boolean;
};

/**
 * IMDB-stijl globale zoek. `q` is required; eventsOffset paginate't
 * alleen de events-sectie (venues komen op de eerste pagina mee).
 */
/**
 * @param fuzzy Ook trigram-matches meenemen. Alleen voor de import: die
 *   zoekt met wat de OCR van een poster las en "Pagadiso" levert met een
 *   gewone LIKE nul rijen op. In het zoekveld van de app laten we het uit
 *   — daar typt een mens, en losser matchen maakt de lijst onrustig.
 */
export async function search(
  q: string,
  eventsOffset = 0,
  fuzzy = false,
): Promise<SearchResponse> {
  const params = new URLSearchParams({ q });
  if (eventsOffset > 0) params.set('eventsOffset', String(eventsOffset));
  if (fuzzy) params.set('fuzzy', '1');
  return authedRequest<SearchResponse>(`/search?${params.toString()}`);
}

/**
 * Laatste N events sowieso — fallback-query voor /new wanneer er sinds
 * de vorige sessie 0 nieuwe items zijn. Default 10.
 */
export async function getRecentEvents(limit = 10): Promise<ApiEvent[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  addHomeCities(params);
  const { events } = await authedRequest<{ events: ApiEvent[] }>(
    `/events/new?${params.toString()}`,
  );
  return events;
}

export async function getEvent(id: string): Promise<ApiEventDetail> {
  const { event } = await authedRequest<{ event: ApiEventDetail }>(
    `/events/${id}`,
  );
  return event;
}

export async function getEventGenres(): Promise<ApiGenreBucket[]> {
  const { genres } = await authedRequest<{ genres: ApiGenreBucket[] }>(
    '/events/genres',
  );
  return genres;
}

// ─── Artists ───────────────────────────────────────────────────────────

export type ApiArtist = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  spotifyUrl: string | null;
  appleMusicUrl: string | null;
  bandcampUrl: string | null;
  youtubeUrl: string | null;
  officialUrl: string | null;
  genres: string[];
};

export type ApiArtistEvent = {
  id: string;
  title: string;
  imageUrl: string | null;
  posterUrl: string | null;
  stillUrl: string | null;
  category: ApiEvent['category'];
  nextOccurrence: {
    id: string;
    startsAt: string;
    endsAt: string | null;
  };
  venue: {
    id: string;
    slug: string;
    name: string;
    type: VenueType | null;
  };
};

export type ApiArtistDetail = {
  artist: ApiArtist;
  events: ApiArtistEvent[];
};

export async function getArtist(slug: string): Promise<ApiArtistDetail> {
  return await authedRequest<ApiArtistDetail>(
    `/artists/${encodeURIComponent(slug)}`,
  );
}

// ─── Agenda — lean lijst-endpoint ──────────────────────────────────────
// Dedicated endpoints voor de Agenda-tab. Splitsen van het zware /events
// in twee lichte requests: één voor de day-strip (alleen tellingen), en
// één per dag voor de rij-data. Bespaart 90%+ van het JSON-volume t.o.v.
// de oude "fetch alle toekomstige events".

export type AgendaFilters = {
  categories?: ApiEvent['category'][];
  venueTypes?: VenueType[];
  /** Stad en stadsdeel. Server-side gecombineerd met OR — zie de
      toelichting bij buildAgendaWhere in de API. */
  cities?: string[];
  wijken?: string[];
  /** Time-blocks: ochtend (6-12), middag (12-18), avond (18-23),
      nacht (23-06). Server-side gefilterd zodat de day-strip kloppende
      tellingen toont. */
  blocks?: string[];
  q?: string;
  onlyFollowed?: boolean;
  onlyFriends?: boolean;
};

export type AgendaDayCount = {
  /** YYYY-MM-DD in NL-local met 06:00-cutoff (een 02:00-club-show valt
      onder de avond ervoor). */
  date: string;
  count: number;
};

export type AgendaRow = {
  /** Identieke string als `occurrenceId` — handig voor key-extractor. */
  id: string;
  occurrenceId: string;
  eventId: string;
  startsAt: string;
  endsAt: string | null;
  title: string;
  category: ApiEvent['category'];
  kind: 'show' | 'exhibition';
  imageUrl: string | null;
  /** Verticale poster (TMDb of venue-poster), voor lijst-thumb.
      Fallback-chain: posterUrl → imageUrl → venueImageUrl. */
  posterUrl: string | null;
  /** Eerste genre als de event er een heeft (techno/jazz/drama/...). */
  genre: string | null;
  /** Eerste series-naam (bv. "ADE 2026") als het event in series zit. */
  seriesName: string | null;
  venueId: string;
  venueName: string;
  venueType: VenueType | null;
  /** Plaats van de venue die déze rij toont. */
  venueCity: VenueCity | null;
  venueWijk: VenueWijk | null;
  /** Venue-image als fallback voor de thumb wanneer event.imageUrl
      ontbreekt — voorkomt lege thumb in agenda-rijen. */
  venueImageUrl: string | null;
  friendsSaved: { name: string; avatarUrl: string | null }[];
  friendsSavedCount: number;
  venueFollowed: boolean;
};

function buildAgendaQuery(filters: AgendaFilters): URLSearchParams {
  const p = new URLSearchParams();
  for (const c of filters.categories ?? []) p.append('category', c);
  for (const vt of filters.venueTypes ?? []) p.append('venueType', vt);
  for (const c of filters.cities ?? []) p.append('city', c);
  for (const w of filters.wijken ?? []) p.append('wijk', w);
  for (const b of filters.blocks ?? []) p.append('block', b);
  if (filters.q && filters.q.trim().length > 0) p.set('q', filters.q.trim());
  if (filters.onlyFollowed) p.set('onlyFollowed', 'true');
  if (filters.onlyFriends) p.set('onlyFriends', 'true');
  return p;
}

export async function getAgendaDays(input: {
  from: string;
  to: string;
  filters?: AgendaFilters;
}): Promise<AgendaDayCount[]> {
  const params = buildAgendaQuery(input.filters ?? {});
  params.set('from', input.from);
  params.set('to', input.to);
  const { days } = await authedRequest<{ days: AgendaDayCount[] }>(
    `/events/agenda/days?${params.toString()}`,
  );
  return days;
}

export async function getAgendaDay(input: {
  date: string;
  /** Laatste dag van de reeks (YYYY-MM-DD). Weglaten = alleen `date`. */
  toDate?: string;
  /** Optionele cutoff: events met effectieve eindtijd vóór deze tijd
      worden weggefilterd. Bedoeld voor "vandaag" zodat een 14:00-show
      om 16:30 niet meer in de lijst staat. */
  from?: string;
  filters?: AgendaFilters;
}): Promise<AgendaRow[]> {
  const params = buildAgendaQuery(input.filters ?? {});
  params.set('date', input.date);
  if (input.toDate) params.set('to', input.toDate);
  if (input.from) params.set('from', input.from);
  const { rows } = await authedRequest<{ rows: AgendaRow[] }>(
    `/events/agenda?${params.toString()}`,
  );
  return rows;
}

export type VenueCategory =
  'Muziek' | 'Theater' | 'Literatuur' | 'Film' | 'Kunst' | 'Lezing' | 'Activiteit';

export type VenueType =
  | 'galerie'
  | 'museum'
  | 'podium'
  | 'club'
  | 'film'
  | 'ruimte'
  | 'boekhandel-cafe';

export type VenueDayNight = 'day' | 'night' | 'both';

/** Stadsdeel bínnen een stad. De buitengemeenten die hier vroeger in
    stonden (amstelveen, zaandam, haarlem, diemen) zijn sinds migratie
    0058 een `VenueCity` — een venue in Haarlem heeft een stad, geen
    stadsdeel. */
export type VenueWijk =
  | 'centrum'
  | 'noord'
  | 'oost'
  | 'west'
  | 'zuid'
  | 'zuidoost'
  | 'nieuw-west';

/** Stad waar de venue staat. Altijd gevuld; default amsterdam. */
export type VenueCity =
  | 'amsterdam'
  | 'amstelveen'
  | 'diemen'
  | 'zaandam'
  | 'haarlem'
  | 'utrecht'
  | 'rotterdam'
  | 'den-haag'
  | 'eindhoven'
  | 'tilburg'
  | 'nijmegen'
  | 'groningen'
  | 'antwerpen';

export type VenueScene =
  'mainstream' | 'alternatief' | 'underground' | 'fringe';

export type VenueCapacity = 'klein' | 'middel' | 'groot' | 'xl';

export type ApiVenue = {
  id: string;
  slug: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  imageUrl: string | null;
  description: string | null;
  categories: VenueCategory[];
  type: VenueType | null;
  dayNight: VenueDayNight | null;
  wijk: VenueWijk | null;
  city: VenueCity | null;
  scene: VenueScene | null;
  capacity: VenueCapacity | null;
  subtype: string[];
  website: string | null;
  instagram: string | null;
};

export type ApiVenueProgramItem = Omit<ApiEvent, 'venue'>;

export type VenueFollowState = 'volgen' | 'normaal' | 'blokken';

export type ApiVenueWithProgram = {
  venue: ApiVenue;
  events: ApiVenueProgramItem[];
  myFollowState: VenueFollowState;
  /** Series waarvan minstens één toekomstig event in deze venue speelt. */
  series: ApiSeriesBadge[];
};

export async function getVenue(slug: string): Promise<ApiVenueWithProgram> {
  return await authedRequest<ApiVenueWithProgram>(`/venues/${slug}`);
}

export type ApiVenueListItem = ApiVenue & {
  myFollowState: VenueFollowState;
};

export async function getVenues(
  input: {
    q?: string;
    category?: VenueCategory;
    type?: VenueType;
    dayNight?: VenueDayNight;
    wijk?: VenueWijk;
    city?: VenueCity;
    scene?: VenueScene;
  } = {},
): Promise<ApiVenueListItem[]> {
  const params = new URLSearchParams();
  if (input.q && input.q.trim().length > 0) params.set('q', input.q.trim());
  if (input.category) params.set('category', input.category);
  if (input.type) params.set('type', input.type);
  if (input.dayNight) params.set('dayNight', input.dayNight);
  if (input.wijk) params.set('wijk', input.wijk);
  if (input.scene) params.set('scene', input.scene);
  const qs = params.toString();
  const { venues } = await authedRequest<{ venues: ApiVenueListItem[] }>(
    `/venues${qs ? `?${qs}` : ''}`,
  );
  return venues;
}

export type ApiVenueSubtypeBucket = {
  subtype: string;
  type: VenueType | null;
  count: number;
};

export async function getVenueSubtypes(
  types?: VenueType[],
): Promise<ApiVenueSubtypeBucket[]> {
  const params = new URLSearchParams();
  if (types) for (const t of types) params.append('type', t);
  const qs = params.toString();
  const { subtypes } = await authedRequest<{
    subtypes: ApiVenueSubtypeBucket[];
  }>(`/venues/subtypes${qs ? `?${qs}` : ''}`);
  return subtypes;
}

// ─── Series ───────────────────────────────────────────────────────────

export type ApiSeries = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  categories: VenueCategory[];
};

export type ApiSeriesListItem = ApiSeries & {
  eventCount: number;
};

export type ApiSeriesWithEvents = {
  series: ApiSeries;
  events: ApiEvent[];
};

export async function getSeriesList(
  input: {
    q?: string;
    category?: VenueCategory;
  } = {},
): Promise<ApiSeriesListItem[]> {
  const params = new URLSearchParams();
  if (input.q && input.q.trim().length > 0) params.set('q', input.q.trim());
  if (input.category) params.set('category', input.category);
  const qs = params.toString();
  const { series } = await authedRequest<{ series: ApiSeriesListItem[] }>(
    `/series${qs ? `?${qs}` : ''}`,
  );
  return series;
}

export async function getSeries(slug: string): Promise<ApiSeriesWithEvents> {
  return await authedRequest<ApiSeriesWithEvents>(`/series/${slug}`);
}

export async function setVenueFollow(input: {
  venueId: string;
  state: VenueFollowState;
}): Promise<{ state: VenueFollowState }> {
  return await authedRequest<{ state: VenueFollowState }>('/venue-follows', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Aanbevolen-onboarding scene → server-mapping. */
export type AanbevolenScene =
  | 'dansen'
  | 'concerten'
  | 'klassiek_jazz'
  | 'theater'
  | 'film'
  | 'kunst'
  | 'lezingen';
export type AanbevolenFlavor = 'mainstream' | 'alternatief' | 'niche';

/** Minimale venue-shape voor de bootstrap-preview — alleen wat de
    picker-tiles nodig hebben. */
export type BootstrapVenue = {
  id: string;
  slug: string;
  name: string;
  type: VenueType | null;
  scene: 'mainstream' | 'alternatief' | 'underground' | 'fringe' | null;
  subtype: string[] | null;
  imageUrl: string | null;
  wijk: string | null;
  categories: VenueCategory[];
};

/** Preview voor de Aanbevolen-onboarding. Geen DB-writes; alleen
    suggesties op basis van scenes + flavor. Selected = perfecte match,
    maybe = naburige flavor of ongetagd. */
export async function getBootstrapSuggestions(input: {
  scenes: AanbevolenScene[];
  flavor: AanbevolenFlavor;
}): Promise<{ selected: BootstrapVenue[]; maybe: BootstrapVenue[] }> {
  const params = new URLSearchParams({
    scenes: input.scenes.join(','),
    flavor: input.flavor,
  });
  addHomeCities(params);
  return await authedRequest<{
    selected: BootstrapVenue[];
    maybe: BootstrapVenue[];
  }>(`/venue-follows/bootstrap-suggestions?${params.toString()}`);
}

/** Bulk follow — alle ids worden upserted naar state='volgen'. Niet-
    bestaande venues worden stilzwijgend overgeslagen. */
export async function bulkFollowVenues(
  venueIds: string[],
): Promise<{ followed: number }> {
  return await authedRequest<{ followed: number }>('/venue-follows/bulk', {
    method: 'POST',
    body: JSON.stringify({ venueIds }),
  });
}

export async function registerPushToken(input: {
  token: string;
  platform: 'ios' | 'android';
  deviceId?: string | null;
}): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>('/push/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function unregisterPushToken(
  token: string,
): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>('/push/unregister', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

export type ApiMe = {
  id: string;
  phoneNumber: string;
  phoneNumberVerified: boolean;
  handle: string | null;
  name: string;
  avatarUrl: string | null;
  modePreference: 'nacht' | 'dag';
  savesVisibility: 'favorites' | 'friends' | 'private';
  /** Wie ziet waar ik heen ga. Los van savesVisibility: een like is een
      voornemen, "ik ga" is een afspraak. */
  goingVisibility: 'favorites' | 'friends' | 'private';
  /** ONGEBRUIKT sinds het statistiekenblok van andermans profiel af is.
      De kolom blijft staan zodat oude clients niets kapot zien; nieuwe
      clients sturen 'm niet meer. Apart van savesVisibility — regelde
      of de smaak-spiegel (top
      venues/genres/wijken) zichtbaar is voor vrienden op u/[handle]. */
  mirrorVisibility: 'favorites' | 'friends' | 'private';
  discoverable: boolean;
  /** Toegang tot de conversationele zoek ("Andreas-gids"). Opt-in per
      gebruiker via admin; bepaalt of de "Vraag de gids"-banner verschijnt. */
  guideEnabled: boolean;
  /* ── Wat Andreas mag sturen. Per soort, niet één knop: de eerste
        melding die je te veel vindt zou anders het einde zijn van álle
        meldingen, want dan gaat de systeemschakelaar om. */
  /** De dagelijkse aanwinsten om 10:00. */
  pushDailyNew: boolean;
  /** "Morgen ga je naar ...", de avond ervoor om 18:00. */
  pushDayBefore: boolean;
  /** "Vanavond om 20:30", drie uur van tevoren. */
  pushTonight: boolean;
  /** Gelden die twee voor wat je hebt gered (het hartje)? */
  pushForSaves: boolean;
  /** En voor waar je "ik ga" op tikte? */
  pushForGoing: boolean;
  /** Bericht bij een nieuwe avond van een artiest die je volgt. */
  pushArtists: boolean;
  /** Wanneer je /new voor het laatst bekeek, serverkant. Alleen gevuld
      voor echte accounts; laat het inhaal-venster een nieuwe telefoon
      overleven. ISO-string of null. */
  lastSeenNewAt?: string | null;
  createdAt: string;
};

export type OnboardingArtist = {
  id: string;
  name: string;
  imageUrl: string | null;
  shows: number;
  nextAt: string;
  nextVenue: string;
  following: boolean;
};

/** Artiesten die binnenkort in je stad spelen en bij je stromingen en
    smaak passen. `offset` voor de volgende bladzijde. */
export async function getOnboardingArtists(
  genres: string[],
  flavors: AanbevolenFlavor[],
  offset = 0,
  limit = 24,
): Promise<OnboardingArtist[]> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (genres.length > 0) params.set('genres', genres.join(','));
  if (flavors.length > 0) params.set('flavors', flavors.join(','));
  addHomeCities(params);
  const { artists } = await authedRequest<{ artists: OnboardingArtist[] }>(
    `/onboarding/artists?${params.toString()}`,
  );
  return artists;
}

export type OnboardingVenue = {
  id: string;
  slug: string;
  name: string;
  city: string;
  imageUrl: string | null;
  following: boolean;
  blocked: boolean;
};

/** Zalen in je stad bij wat je trekt; bekende zalen eerst. */
export async function getOnboardingVenues(
  scenes: AanbevolenScene[],
  flavors: AanbevolenFlavor[],
  offset = 0,
  limit = 15,
): Promise<OnboardingVenue[]> {
  const params = new URLSearchParams({
    scenes: scenes.join(','),
    flavors: flavors.join(','),
    limit: String(limit),
    offset: String(offset),
  });
  addHomeCities(params);
  const { venues } = await authedRequest<{ venues: OnboardingVenue[] }>(
    `/onboarding/venues?${params.toString()}`,
  );
  return venues;
}

/** Muziekstromingen die je leuk vindt opslaan (vervangt je likes). */
export async function saveGenreLikes(likes: string[]): Promise<void> {
  await authedRequest('/onboarding/genres', { method: 'POST', body: JSON.stringify({ likes }) });
}

export type TrackEvent = {
  name: string;
  props?: Record<string, string | number | boolean>;
  at: string;
};

/** Gebundelde app-events naar `POST /track`. Gooit bij een fout, zodat
    lib/track.ts de wachtrij kan bewaren. */
export async function postTrack(events: TrackEvent[]): Promise<void> {
  await authedRequest('/track', { method: 'POST', body: JSON.stringify({ events }) });
}

/** Markeer /new als gezien op de server. Stil falen: dit is een
    comfort-feature, geen reden om de gebruiker iets te melden. */
export async function markNewSeenOnServer(): Promise<void> {
  try {
    await authedRequest('/me/seen-new', { method: 'POST' });
  } catch {
    // stil
  }
}

import * as SecureStore from 'expo-secure-store';
import { addHomeCities } from '@/store/homeCity';

/**
 * Haal het sessie-token uit de SecureStore die @better-auth/expo
 * vult. De plugin schrijft een JSON-object onder `<prefix>_cookie`
 * met per cookie een `{ value, expires }` paar. We pakken de
 * `better-auth.session_token` waarde en sturen die als Bearer mee
 * op onze eigen API-routes — better-auth's $fetch is voorbehouden
 * aan /api/auth/* paden.
 */
type CookieEntry = { value: string; expires?: string };

async function getSessionBearer(): Promise<string | null> {
  const raw = await SecureStore.getItemAsync('andreas_cookie');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, CookieEntry>;
    // Better-auth voegt automatisch een `__Secure-` prefix toe aan de
    // cookie-naam wanneer de baseURL HTTPS is (per browser-spec). In
    // dev (http://localhost) is het de plain naam. We proberen beide.
    const entry =
      parsed['__Secure-better-auth.session_token'] ??
      parsed['better-auth.session_token'];
    if (!entry?.value) return null;
    // Bewust GEEN client-side `expires`-check meer: de cookie-expires
    // wordt niet bijgewerkt door onze fetch-calls (die gaan langs
    // better-auth's $fetch heen), dus een verlopen-lijkend cookie kan
    // best nog een geldig server-side sessie-token zijn. Server is
    // de bron van waarheid; bij een echte 401 mogen we 'm pas weghalen.
    return entry.value;
  } catch {
    return null;
  }
}

async function authedRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const token = await getSessionBearer();
  const headers = new Headers(init.headers ?? {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  if (!res.ok) {
    let msg = `Server fout (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // body isn't JSON — keep default msg
    }
    throw new ApiError(msg, res.status);
  }
  return (await res.json()) as T;
}

export async function getMe(): Promise<ApiMe | null> {
  try {
    const { user } = await authedRequest<{ user: ApiMe }>('/me');
    return user;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

/**
 * Vraag de server om een nieuwe share-invite token voor de huidige
 * user. Body is leeg in v1 (pure friend-invite); toekomstige slice
 * koppelt eventId/venueId.
 */
export async function createShareInvite(): Promise<{
  token: string;
  url: string;
  expiresAt: string;
}> {
  return await authedRequest('/share-invites', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/**
 * Claim een share-invite token: maakt friendship met de inviter en
 * retourneert de inviter-profiel-info zodat de UI een toast kan tonen.
 * Idempotent — meerdere claims door dezelfde user zijn veilig.
 */
export async function claimShareInvite(token: string): Promise<{
  inviter: {
    id: string;
    name: string | null;
    handle: string | null;
    avatarUrl: string | null;
  };
  friendshipChange: 'created' | 'upgraded' | 'noop';
}> {
  return await authedRequest(
    `/share-invites/${encodeURIComponent(token)}/claim`,
    {
      method: 'POST',
    },
  );
}

export type Visibility = 'favorites' | 'friends' | 'private';

export async function updateMe(input: {
  name?: string;
  handle?: string;
  savesVisibility?: Visibility;
  goingVisibility?: Visibility;
  mirrorVisibility?: Visibility;
  discoverable?: boolean;
  pushDailyNew?: boolean;
  pushDayBefore?: boolean;
  pushTonight?: boolean;
  pushForSaves?: boolean;
  pushForGoing?: boolean;
  pushArtists?: boolean;
}): Promise<ApiMe> {
  const { user } = await authedRequest<{ user: ApiMe }>('/me', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
  return user;
}

/**
 * Een herinnering die jij zelf zette.
 *
 * De automatische (dag ervoor, vanavond) staan hier niet in: die zijn
 * geen ding dat je beheert maar een gevolg van je hartje, en ze gaan uit
 * met de schakelaar op je profiel.
 */
export type ApiReminder = {
  id: string;
  occurrenceId: string;
  eventId: string;
  title: string;
  venueName: string;
  /** Wanneer de melding vertrekt. ISO. */
  fireAt: string;
  /** Jouw eigen tekst, of null. */
  note: string | null;
  sentAt: string | null;
  startsAt: string;
};

/** Artiest-treffer uit onze eigen catalogus. */
export type ApiSearchArtist = {
  id: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
};

/** Artiest die wij niet kennen, gevonden in de Spotify-catalogus. */
export type ApiElsewhereArtist = {
  name: string;
  imageUrl: string | null;
  genres: string[];
  spotifyUrl: string;
};

export async function searchArtistsElsewhere(
  q: string,
): Promise<ApiElsewhereArtist[]> {
  const { artists } = await authedRequest<{ artists: ApiElsewhereArtist[] }>(
    `/search/elsewhere?q=${encodeURIComponent(q)}`,
  );
  return artists;
}

/** Volgen wie nog niet in onze catalogus staat; de rij wordt aangemaakt. */
export async function followArtistByName(input: {
  name: string;
  spotifyUrl?: string;
}): Promise<void> {
  await authedRequest('/artist-follows/by-name', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Een artiest die je volgt. */
export type ApiFollowedArtist = {
  id: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
  /** 'spotify' als hij via de Spotify-koppeling kwam; leeg = zelf gevolgd. */
  source?: string | null;
  followedAt: string;
};

/** Een komende avond van een artiest die je volgt. */
export type ApiFollowedShow = {
  id: string;
  title: string;
  imageUrl: string | null;
  category: ApiEvent['category'];
  /** Om wie je het te danken hebt dat deze avond hier staat. */
  artistName: string;
  /** Een tribute aan die artiest, niet de artiest zelf. Oudere API: afwezig. */
  tribute?: boolean;
  /** Hoe de artiest erbij hoort: zelf, als tribute, of als componist
      ("werk van"). Oudere API: afwezig. */
  role?: 'optreden' | 'tribute' | 'werk_van' | 'covers';
  occurrence: { id: string; startsAt: string; endsAt: string | null };
  venue: { slug: string; name: string; type: string | null };
};

export async function getArtistFollows(): Promise<string[]> {
  const { artistIds } = await authedRequest<{ artistIds: string[] }>(
    '/artist-follows',
  );
  return artistIds;
}

/** Begin een Spotify-import: de inlog-URL bij Spotify, en waar Spotify ons
    daarna naartoe terugstuurt. */
export async function startSpotifyImport(): Promise<{ url: string; returnUrl: string }> {
  return authedRequest<{ url: string; returnUrl: string }>('/spotify/start', { method: 'POST' });
}

export type SpotifyStatus =
  | { connected: false }
  | { connected: true; connectedAt: string; lastSyncAt: string | null; lastAdded: number; artists: number };

export async function getSpotifyStatus(): Promise<SpotifyStatus> {
  return authedRequest<SpotifyStatus>('/spotify/status');
}

export async function disconnectSpotify(): Promise<void> {
  await authedRequest('/spotify', { method: 'DELETE' });
}

export async function getFollowedArtists(): Promise<ApiFollowedArtist[]> {
  const { artists } = await authedRequest<{ artists: ApiFollowedArtist[] }>(
    '/artist-follows',
  );
  return artists;
}

export async function getFollowedShows(): Promise<ApiFollowedShow[]> {
  const { events } = await authedRequest<{ events: ApiFollowedShow[] }>(
    '/artist-follows/upcoming',
  );
  return events;
}

export async function setArtistFollow(
  artistId: string,
  following: boolean,
): Promise<void> {
  await authedRequest(`/artist-follows/${encodeURIComponent(artistId)}`, {
    method: following ? 'POST' : 'DELETE',
  });
}

/** Een recente treffer van een melding. */
export type ApiAlertHit = {
  eventId: string;
  title: string;
  venue: string;
  reason: string | null;
  /** Al als push verstuurd, of nog klaargezet voor 10:00. */
  sent: boolean;
};

/** Een meldingsregel, via je AI (MCP) of in de app aangemaakt. */
export type ApiAlert = {
  id: string;
  label: string;
  /** Oude smaakomschrijving (uit de tijd van de keurder). */
  taste: string | null;
  /** Oude smaakregel: doet niets tot hij opnieuw is ingesteld. */
  legacy?: boolean;
  /** Met zalen, via je AI gemaakt: in de app niet te bewerken. */
  viaAi?: boolean;
  /** De velden, voor het bewerk-formulier. Leeg = geen grens. */
  cities: string[];
  categories: string[];
  genres?: string[];
  artists?: string[];
  keywords?: string[];
  active: boolean;
  expired: boolean;
  createdAt: string;
  hits: ApiAlertHit[];
};

/** Een vast genre om uit te kiezen, met de soorten waar het bij hoort. */
export type ApiGenreOption = { key: string; label: string; categories: string[] };

/** Wat er nú al past bij een regel die je aan het bouwen bent. */
export type ApiRulePreview = {
  label: string;
  total: number;
  events: { id: string; title: string; venue: string; startsAt: string }[];
};

/** Een regel: een van de artiesten, óf genre en trefwoord samen, binnen de
    steden en soorten. */
export type RuleAlertInput = {
  cities: string[];
  categories: string[];
  genres: string[];
  artists: string[];
  keywords: string[];
};

/** Een treffer in "Gevonden voor jou": van een melding of gevolgde artiest. */
export type ApiFoundItem = {
  eventId: string;
  title: string;
  venue: string;
  city: string;
  startsAt: string;
  /** Waarom: "Je volgt …", of bij oude vondsten de reden van de keurder. */
  reason: string | null;
  /** Welke melding het vond (omschrijving of label); leeg bij een artiest. */
  via: string | null;
  alertId: string | null;
  /** Al als push verstuurd, of nog klaar voor 10:00. */
  sent: boolean;
};

export async function getFound(): Promise<ApiFoundItem[]> {
  const { found } = await authedRequest<{ found: ApiFoundItem[] }>('/alerts/found');
  return found;
}

export async function getAlerts(): Promise<ApiAlert[]> {
  const { alerts } = await authedRequest<{ alerts: ApiAlert[] }>('/alerts');
  return alerts;
}

export async function setAlertActive(id: string, active: boolean): Promise<void> {
  await authedRequest(`/alerts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ active }),
  });
}

export async function deleteAlert(id: string): Promise<void> {
  await authedRequest(`/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function getGenreOptions(): Promise<ApiGenreOption[]> {
  const { genres } = await authedRequest<{ genres: ApiGenreOption[] }>('/alerts/genres');
  return genres;
}

export async function previewRuleAlert(input: RuleAlertInput): Promise<ApiRulePreview> {
  return authedRequest<ApiRulePreview>('/alerts/preview', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateRuleAlert(id: string, input: RuleAlertInput): Promise<{ id: string; label: string }> {
  return authedRequest<{ id: string; label: string }>(`/alerts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function createRuleAlert(input: RuleAlertInput): Promise<{ id: string; label: string }> {
  return authedRequest<{ id: string; label: string }>('/alerts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getReminders(): Promise<ApiReminder[]> {
  const { reminders } = await authedRequest<{ reminders: ApiReminder[] }>(
    '/reminders',
  );
  return reminders;
}

export async function setReminder(input: {
  occurrenceId: string;
  fireAt: Date;
  note?: string;
}): Promise<void> {
  await authedRequest('/reminders', {
    method: 'POST',
    body: JSON.stringify({
      occurrenceId: input.occurrenceId,
      fireAt: input.fireAt.toISOString(),
      note: input.note,
    }),
  });
}

export async function deleteReminder(id: string): Promise<void> {
  await authedRequest(`/reminders/${id}`, { method: 'DELETE' });
}

/**
 * Saved-row van /saves. Server geeft één rij per gesaveterde occurrence;
 * een film waarvan ik 3 voorstellingen heb gesaved levert 3 entries.
 * `id` is de event-id, `occurrenceId` is de specifieke voorstelling.
 */
export type SavedApiEvent = ApiEvent & {
  occurrenceId: string;
  savedAt: string;
};

export async function getMySaves(): Promise<SavedApiEvent[]> {
  const { events } = await authedRequest<{ events: SavedApiEvent[] }>('/saves');
  return events;
}

/** Bron-attributie voor een save — welk scherm of route leverde 'm op.
    Backend heeft een matching enum (`save_source`); waarden moeten 1-op-1
    overeenkomen. Voedt de discovery-trail op de persoonlijke spiegel. */
/**
 * Waar een save/going vandaan kwam. Voedt de discovery-trail op de
 * persoonlijke spiegel ("via welke route vond je dit?").
 *
 * Eén lijst, want er stonden er twee: deze union én een `VALID_SAVE_SOURCES`
 * in het event-detail-scherm, waar `'new'` in ontbrak — een link met
 * `?source=new` verloor daardoor stil z'n attributie. `isSaveSource()`
 * hieronder is nu de enige runtime-check.
 *
 * `'share'` en `'scan'` horen bij de import-flow (share-sheet en straks de
 * poster-scanner). Let op: de server kent ze pas na de migratie in
 * `apps/api/src/db/migrations/0000_save_source_share_scan.sql` — tot die
 * tijd slaat hij een onbekende source op als `null`, dus meesturen is
 * veilig maar de attributie blijft leeg.
 */
export const SAVE_SOURCES = [
  'venue',
  'friend',
  'search',
  'op-gevoel',
  'avond',
  'agenda',
  'kaart',
  'series',
  'gered',
  'new',
  'share',
  'scan',
  // De plannen-lijst stuurde dit al mee terwijl de waarde nergens bestond.
  'going',
  'other',
] as const;

/**
 * Een event aanmelden dat Andreas nog niet kent (fase 6 van
 * docs/share-naar-andreas.md). Landt in `event_submissions` en wacht op
 * een mens in de admin — het wordt dus géén event tot iemand ernaar kijkt.
 *
 * Geef hier **altijd** de output van `toServerMetadata()` mee, nooit een
 * ruw OCR-object: dit is de tweede en laatste plek waar iets van een
 * import de deur uit gaat.
 */
export async function submitUnknownEvent(input: {
  title: string | null;
  artists: string[];
  venue: string | null;
  date: string | null;
  time: string | null;
  city: string | null;
  source: 'share' | 'scan';
}): Promise<{ id: string; going: boolean }> {
  return await authedRequest<{ id: string; going: boolean }>('/submissions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/**
 * De poster bij een aanmelding, als de aanmelder daarvoor koos.
 *
 * Aparte call, met opzet: `submitUnknownEvent` blijft tekst-alleen, want
 * daar komt de whitelist uit `importPayload.ts` op uit. Een bestand
 * versturen is een tweede, expliciete handeling — en gebeurt nooit bij
 * een ticket.
 */
export async function attachSubmissionImage(
  id: string,
  bytes: Uint8Array,
  mimeType: string,
): Promise<string | null> {
  const res = await authedRequest<{ imageUrl: string }>(
    `/submissions/${id}/image`,
    {
      method: 'POST',
      headers: { 'Content-Type': mimeType },
      body: bytes as unknown as BodyInit,
    },
  );
  return res.imageUrl ?? null;
}

/**
 * Een aangemeld event dat nog op een mens wacht.
 *
 * Staat nergens in de publieke app — niet in de agenda, niet in zoeken,
 * niet in de gids. Alleen wie het aanmeldde (of wie hetzelfde affiche
 * scande) ziet het, in z'n eigen plannen.
 */
export type PendingEvent = {
  id: string;
  title: string | null;
  artists: string[];
  venue: string | null;
  city: string | null;
  date: string | null;
  time: string | null;
  /** Waar geworden: er is een echt event van gemaakt. */
  published: boolean;
  eventId: string | null;
  /** De avond bij dat echte event — daar verhuist je ticket naartoe.
      Niet `occurrenceId`: dat veld onderscheidt elders een echt plan van
      een aanmelding. */
  linkedOccurrenceId: string | null;
  status: string;
  /** De poster die de aanmelder meegaf, of anders de foto van de zaal.
      Leeg? Dan tekent de app een lettertegel. */
  imageUrl: string | null;
};

/** Aanmeldingen waar ik heen ga. Leeg zonder account. */
export async function myPendingEvents(): Promise<PendingEvent[]> {
  const res = await authedRequest<{ submissions: PendingEvent[] }>(
    '/submissions/mine',
  );
  return res.submissions;
}

/**
 * Is dit al aangemeld door iemand anders? Dan hang je daaraan in plaats
 * van een tweede aanmelding te maken.
 */
export async function matchPendingEvents(input: {
  title: string | null;
  venue: string | null;
  date: string | null;
}): Promise<PendingEvent[]> {
  const q = new URLSearchParams();
  if (input.title) q.set('title', input.title);
  if (input.venue) q.set('venue', input.venue);
  if (input.date) q.set('date', input.date);
  if ([...q.keys()].length === 0) return [];
  const res = await authedRequest<{ submissions: PendingEvent[] }>(
    `/submissions/match?${q.toString()}`,
  );
  return res.submissions;
}

/** "Ik ga" op een aanmelding aan- of uitzetten. */
export async function setPendingGoing(
  id: string,
  going: boolean,
): Promise<{ going: boolean }> {
  return await authedRequest<{ going: boolean }>(
    `/submissions/${encodeURIComponent(id)}/going`,
    { method: going ? 'POST' : 'DELETE' },
  );
}

export type SaveSource = (typeof SAVE_SOURCES)[number];

export function isSaveSource(raw: unknown): raw is SaveSource {
  return (
    typeof raw === 'string' && (SAVE_SOURCES as readonly string[]).includes(raw)
  );
}

export async function toggleSave(
  occurrenceId: string,
  source?: SaveSource | null,
): Promise<{ saved: boolean }> {
  return await authedRequest<{ saved: boolean }>('/saves', {
    method: 'POST',
    body: JSON.stringify({ occurrenceId, source: source ?? undefined }),
  });
}

/**
 * Waar ik heen ga. Zelfde rij-vorm als /saves, dus `EventListRow` en de
 * rails kunnen 'm zonder vertaling renderen. Server mergt hier al mijn
 * eigen "ik ga"-markeringen met de uitnodigingen waar ik ja op zei.
 */
/**
 * Een museum of galerie met wat er nu te zien is. De eenheid is hier de
 * venue en niet het event — bij een tentoonstelling is het gebouw de
 * constante en wisselt de inhoud, andersom dan bij film.
 */
export type MuseumVenue = {
  id: string;
  slug: string;
  name: string;
  type: string | null;
  wijk: string | null;
  imageUrl: string | null;
  followed: boolean;
  exhibitions: {
    id: string;
    title: string;
    imageUrl: string | null;
    startsAt: string;
    endsAt: string | null;
  }[];
};

export async function getMusea(): Promise<MuseumVenue[]> {
  const { venues } = await authedRequest<{ venues: MuseumVenue[] }>(
    '/venues/musea',
  );
  return venues;
}

export async function getMyGoing(): Promise<SavedApiEvent[]> {
  const { events } = await authedRequest<{ events: SavedApiEvent[] }>('/going');
  return events;
}

export async function toggleGoing(
  occurrenceId: string,
  source?: SaveSource | null,
): Promise<{ going: boolean }> {
  return await authedRequest<{ going: boolean }>('/going', {
    method: 'POST',
    body: JSON.stringify({ occurrenceId, source: source ?? undefined }),
  });
}

export async function toggleDismiss(
  occurrenceId: string,
  source?: SaveSource | null,
): Promise<{ dismissed: boolean }> {
  return await authedRequest<{ dismissed: boolean }>('/dismisses', {
    method: 'POST',
    body: JSON.stringify({ occurrenceId, source: source ?? undefined }),
  });
}

export async function getMyDismisses(): Promise<string[]> {
  const { occurrenceIds } = await authedRequest<{ occurrenceIds: string[] }>(
    '/dismisses',
  );
  return occurrenceIds;
}

/** Persoonlijke smaak-spiegel — top venues/genres/wijken/timeline en
    discovery-mix. Geaggregeerd over de eigen saves van de ingelogde
    user. Backend: GET /mirror/me. */
export type MirrorVenue = {
  id: string;
  slug: string;
  name: string;
  type: string | null;
  wijk: string | null;
  count: number;
  isFollowed: boolean;
};

export type Mirror = {
  totals: { saves: number; venuesFollowed: number };
  topVenues: MirrorVenue[];
  topGenres: { genre: string; count: number }[];
  wijken: { wijk: string | null; count: number }[];
  venueTypes: { type: string | null; count: number }[];
  categories: { category: string | null; count: number }[];
  discovery: { source: string | null; count: number }[];
  monthlyTimeline: { ym: string; count: number }[];
  weekday: { weekday: number; count: number }[];
};

export async function getMyMirror(): Promise<Mirror> {
  return await authedRequest<Mirror>('/mirror/me');
}

// ─── Friends ──────────────────────────────────────────────────────────

export type ApiPublicUser = {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
};

export type ApiFriend = ApiPublicUser & {
  since: string;
  /** Heeft de huidige user deze vriend als favoriet gemarkeerd? */
  favorite?: boolean;
};
export type ApiFriendRequest = ApiPublicUser & { requestedAt: string };
export type ApiSearchUser = ApiPublicUser & {
  relation: 'accepted' | 'incoming' | 'outgoing' | null;
};

export async function getFriends(): Promise<ApiFriend[]> {
  const { friends } = await authedRequest<{ friends: ApiFriend[] }>('/friends');
  return friends;
}

export async function getFriendRequests(): Promise<ApiFriendRequest[]> {
  const { requests } = await authedRequest<{ requests: ApiFriendRequest[] }>(
    '/friends/requests',
  );
  return requests;
}

export async function getOutgoingFriendRequests(): Promise<ApiFriendRequest[]> {
  const { outgoing } = await authedRequest<{ outgoing: ApiFriendRequest[] }>(
    '/friends/outgoing',
  );
  return outgoing;
}

export async function sendFriendRequest(
  handle: string,
): Promise<{ status: 'pending' | 'accepted' }> {
  return await authedRequest<{ status: 'pending' | 'accepted' }>(
    '/friends/request',
    { method: 'POST', body: JSON.stringify({ handle }) },
  );
}

export async function acceptFriendRequest(
  fromUserId: string,
): Promise<{ status: 'accepted' }> {
  return await authedRequest<{ status: 'accepted' }>('/friends/accept', {
    method: 'POST',
    body: JSON.stringify({ fromUserId }),
  });
}

export async function declineFriendRequest(
  fromUserId: string,
): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>('/friends/decline', {
    method: 'POST',
    body: JSON.stringify({ fromUserId }),
  });
}

export async function removeFriend(userId: string): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(`/friends/${userId}`, {
    method: 'DELETE',
  });
}

export async function searchUsers(q: string): Promise<ApiSearchUser[]> {
  const { users } = await authedRequest<{ users: ApiSearchUser[] }>(
    `/users/search?q=${encodeURIComponent(q)}`,
  );
  return users;
}

export type ApiFriendDetail = {
  user: ApiPublicUser;
  events: ApiEvent[];
  savesPrivate?: boolean;
  /** Heeft de huidige user deze vriend als favoriet gemarkeerd? */
  favorite?: boolean;
};

export async function getFriendDetail(id: string): Promise<ApiFriendDetail> {
  return await authedRequest<ApiFriendDetail>(`/friends/${id}`);
}

export async function setFriendFavorite(
  id: string,
  favorite: boolean,
): Promise<{ favorite: boolean }> {
  return await authedRequest<{ favorite: boolean }>(`/friends/${id}/favorite`, {
    method: 'PUT',
    body: JSON.stringify({ favorite }),
  });
}

// ─── Invitations (3-status, groep-aware) ─────────────────────────────
//
// Vervangt het oude `invites`-pad (binair accepted/declined). Eén
// `ApiInvitation` representeert één verzending — 1-op-1 of groep.
// `responses` bevat de per-user-respons-rijen die de UI nodig heeft om
// "X gaat, Y misschien, Z pending" te tonen.

/** Per-user respons op een uitnodiging. */
export type ApiInvitationResponse = {
  user: ApiPublicUser;
  status: InvitationStatus;
  replyMessage: string | null;
  reminderSentAt: string | null;
  respondedAt: string | null;
};

export type ApiInvitation = {
  id: string;
  message: string | null;
  createdAt: string;
  /** Is dit een uitnodiging die ik zelf heb verstuurd? Andersom: ik
      ben de ontvanger. Gebruikt door social-tab om in/uit te splitsen. */
  isOutgoing: boolean;
  /** Niet-NULL = initiator heeft 'm ingetrokken; de UI verbergt 'm. */
  revokedAt: string | null;
  /** Initiator van de uitnodiging. */
  from: ApiPublicUser;
  /** Mijn eigen response-status — `null` als ik (somehow) geen response-
      rij heb (zou niet moeten). */
  myStatus: InvitationStatus | null;
  myReplyMessage: string | null;
  /** Groep waar deze invite voor naar gegaan is. `null` = 1-op-1. */
  group: { id: string; name: string } | null;
  /** Alle responses op deze invitation. Bij 1-op-1: initiator + recipient.
      Bij groep: alle leden + initiator. Volgorde niet gegarandeerd. */
  responses: ApiInvitationResponse[];
  /** De specifieke occurrence waar voor wordt uitgenodigd. */
  occurrence: {
    id: string;
    startsAt: string;
    endsAt: string | null;
    room: string | null;
  };
  /** Het master-event — voor titel + thumbnail in de invite-lijst. */
  event: {
    id: string;
    title: string;
    kind: EventKind;
    category: ApiEvent['category'];
    imageUrl: string | null;
    venueId: string;
    venueSlug: string;
    venueName: string;
  };
};

/** Backwards-compatible alias — hetzelfde object onder de oude naam,
 *  zodat call-sites die `ApiInvite` referenceren mee kunnen draaien tot
 *  ze in slice B-cleanup expliciet hernoemd worden. */
export type ApiInvite = ApiInvitation;

export async function getInvitations(
  opts: { past?: boolean } = {},
): Promise<ApiInvitation[]> {
  const qs = opts.past ? '?past=1' : '';
  const { invitations } = await authedRequest<{ invitations: ApiInvitation[] }>(
    `/invitations${qs}`,
  );
  return invitations;
}

export async function sendInvitations(input: {
  /** ID van de specifieke occurrence (= moment) waarvoor je vrienden +
      groepen uitnodigt. */
  occurrenceId: string;
  /** Groepen om in één keer uit te nodigen. Server snapshot't actieve
      leden bij verzending; later toegetreden leden krijgen niets. */
  groupIds?: string[];
  /** Individuele vrienden — moeten accepted-friends zijn, anders worden
      ze stil overgeslagen door de server. */
  userIds?: string[];
  message?: string;
}): Promise<{ created: number; ids: string[] }> {
  return await authedRequest<{ created: number; ids: string[] }>(
    '/invitations',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

/** Reageer op een uitnodiging. Mag tot het event voorbij is. Bij `going`
 *  maakt de server automatisch een save aan (idempotent). */
export async function respondInvitation(
  id: string,
  body: { status: 'going' | 'maybe' | 'not_going'; replyMessage?: string },
): Promise<{ ok: true; status: 'going' | 'maybe' | 'not_going' }> {
  return await authedRequest<{
    ok: true;
    status: 'going' | 'maybe' | 'not_going';
  }>(`/invitations/${id}/respond`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

/** Stuur eenmalige herinnering naar een specifiek pending response. Server
 *  weigert met 409 als al verzonden. */
export async function remindInvitation(
  invitationId: string,
  userId: string,
): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(
    `/invitations/${invitationId}/remind/${userId}`,
    { method: 'POST' },
  );
}

/** Initiator trekt een verstuurde uitnodiging in. Soft-delete server-side;
 *  uit alle inboxen weg bij volgende fetch. */
export async function revokeInvitation(id: string): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(`/invitations/${id}`, {
    method: 'DELETE',
  });
}

// ─── Groups ─────────────────────────────────────────────────────────────

export type ApiGroupMember = ApiPublicUser & {
  joinedAt: string;
  mutedAt: string | null;
};

/** Lichte vorm in lijst-respons — actieve leden zonder timestamps. */
export type ApiGroupMemberLite = ApiPublicUser;

export type ApiGroupSummary = {
  id: string;
  name: string;
  creatorId: string;
  isCreator: boolean;
  muted: boolean;
  createdAt: string;
  members: ApiGroupMemberLite[];
};

export type ApiGroupDetail = {
  id: string;
  name: string;
  creatorId: string;
  isCreator: boolean;
  muted: boolean;
  members: ApiGroupMember[];
};

export async function getGroups(): Promise<ApiGroupSummary[]> {
  const { groups } = await authedRequest<{ groups: ApiGroupSummary[] }>(
    '/groups',
  );
  return groups;
}

export async function getGroup(id: string): Promise<ApiGroupDetail> {
  return await authedRequest<ApiGroupDetail>(`/groups/${id}`);
}

export async function createGroup(input: {
  name: string;
  memberIds: string[];
}): Promise<{ id: string; name: string; memberCount: number }> {
  return await authedRequest<{ id: string; name: string; memberCount: number }>(
    '/groups',
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function renameGroup(
  id: string,
  name: string,
): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(`/groups/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
    headers: { 'content-type': 'application/json' },
  });
}

export async function deleteGroup(id: string): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(`/groups/${id}`, {
    method: 'DELETE',
  });
}

export async function addGroupMembers(
  id: string,
  userIds: string[],
): Promise<{ added: number }> {
  return await authedRequest<{ added: number }>(`/groups/${id}/members`, {
    method: 'POST',
    body: JSON.stringify({ userIds }),
    headers: { 'content-type': 'application/json' },
  });
}

export async function removeGroupMember(
  groupId: string,
  userId: string,
): Promise<{ ok: true }> {
  return await authedRequest<{ ok: true }>(
    `/groups/${groupId}/members/${userId}`,
    { method: 'DELETE' },
  );
}

export async function muteGroup(
  id: string,
): Promise<{ ok: true; muted: boolean }> {
  return await authedRequest<{ ok: true; muted: boolean }>(
    `/groups/${id}/mute`,
    { method: 'POST' },
  );
}

export async function unmuteGroup(
  id: string,
): Promise<{ ok: true; muted: boolean }> {
  return await authedRequest<{ ok: true; muted: boolean }>(
    `/groups/${id}/mute`,
    { method: 'DELETE' },
  );
}

export async function uploadAvatar(input: {
  uri: string;
  mimeType?: string;
}): Promise<ApiMe> {
  const token = await getSessionBearer();
  if (!token) throw new ApiError('Niet ingelogd.', 401);

  const form = new FormData();
  const ext = input.mimeType?.includes('png')
    ? 'png'
    : input.mimeType?.includes('webp')
      ? 'webp'
      : 'jpg';
  form.append('avatar', {
    uri: input.uri,
    name: `avatar.${ext}`,
    type: input.mimeType ?? 'image/jpeg',
  } as unknown as Blob);

  const res = await fetch(`${BASE_URL}/me/avatar`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      // Geen Content-Type expliciet — RN stelt automatisch
      // multipart/form-data + boundary in.
    },
    body: form,
  });
  if (!res.ok) {
    let msg = `Upload mislukt (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // niet-JSON antwoord
    }
    throw new ApiError(msg, res.status);
  }
  const { user } = (await res.json()) as { user: ApiMe };
  return user;
}

/**
 * Sociale activity-feed: events die ≥1 vriend(in) heeft gered. Eén
 * rij per event (gededupeerd), gesorteerd op meest-recente save-tijd.
 */
export type ApiFeedEvent = {
  eventId: string;
  title: string;
  description: string | null;
  kind: EventKind;
  imageUrl: string | null;
  category: 'Muziek' | 'Theater' | 'Literatuur' | 'Film' | 'Kunst' | 'Lezing' | 'Activiteit';
  featured: boolean;
  /** Alleen gevuld door `/events/new`: in welke baan dit event valt. */
  lane?: Lane;
  /** Alleen `/events/new`: hoeveel datums er sinds `since` bij kwamen. */
  newOccurrenceCount?: number;
  /** Alleen `/events/new`: bestond het event zelf nog niet (true), of
      kreeg een bestaand event er datums bij (false)? */
  isNewEvent?: boolean;
  genres: string[];
  venue: {
    id: string;
    slug: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    type?: VenueType | null;
    imageUrl?: string | null;
    priceNote?: string | null;
  };
  occurrence: {
    id: string;
    startsAt: string;
    endsAt: string | null;
    priceCents: number | null;
    priceNote: string | null;
    ticketUrl: string | null;
  };
  friendsSaved: ApiFriendBadge[];
  friendsSavedCount: number;
  /** Vrienden die hier heen gaan. Apart van friendsSaved: dat is "lijkt
      me leuk" en dit is "ik ben er". Een vriend staat in hoogstens één
      van de twee -- gaan wint. */
  friendsGoing: ApiFriendBadge[];
  friendsGoingCount: number;
  /** ISO-string — wanneer het meest recente vriendensignaal binnenkwam.
      Drijft de "X dagen geleden"-label op de feed-rij aan. */
  lastSavedAt: string;
};

export async function getSocialFeed(): Promise<ApiFeedEvent[]> {
  const { events } = await authedRequest<{ events: ApiFeedEvent[] }>(
    '/social/feed',
  );
  return events;
}

export { ApiError, BASE_URL };
