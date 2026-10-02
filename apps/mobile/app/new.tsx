/**
 * "Andreas ✕ Nieuw" — events die sinds de vorige app-sessie nieuw
 * gescraped zijn. Toegankelijk via 'n shortcut-kaartje op /avond. Het
 * "since"-tijdvenster komt uit `useSessionTimestamps.previous`:
 * zodra je 'n nieuwe sessie start (>30min weg geweest) schuift
 * previous naar de timestamp van je vórige open en zie je alles dat
 * de scrapers in die tussentijd hebben binnen gehaald.
 */
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';

import { AppHeader, HEADER_HEIGHT } from '@/components/AppHeader';
import { FILTER_ROW_HEIGHT, FilterChip } from '@/components/FilterChip';
import { EventListRow } from '@/components/EventListRow';
import { RefreshBanner } from '@/components/RefreshBanner';
import { SpinningCross } from '@/components/SpinningCross';
import { useIsRegistered, useSession } from '@/lib/authClient';
import {
  LANES,
  markNewSeenOnServer,
  type ApiEvent,
  type Lane,
} from '@/lib/api';
import {
  CATEGORY_TICK,
  VENUE_TYPE_TICK,
  dowMixed,
  eventImageUrl,
  monthShort,
  rowTimeLabel,
  translateCategory,
} from '@/lib/eventDisplay';
import { softTap } from '@/lib/haptics';
import { useLocale, useT } from '@/lib/i18n';
import {
  useNewArrivals,
  useNewArrivalsSince,
} from '@/lib/queries';
import type { BadgeTone } from '@/lib/types';
import {
  TASTE_NUDGE_THRESHOLD,
  useNewFilters,
} from '@/store/newFilters';
import { Notifications } from '@/lib/push';
import { useSessionTimestamps } from '@/store/sessionTimestamps';
import { useMode, useRoles } from '@/store/mode';
import { fontFamily, palette } from '@/theme/tokens';

/** Eén baan-sectie in de lijst; `onbekend` is de restbak. */
type LaneSection = {
  lane: Lane | 'onbekend';
  data: ApiEvent[];
  /** De hoeveelste dag-groep dit is. 0 is de nieuwste. */
  day: number;
  /** Eerste sectie van een nieuwe dag: die krijgt de datumstreep. */
  dayStart: boolean;
  /** Wanneer deze rijen binnenkwamen. Staat in de streep erboven, zodat
      je bij het doorscrollen ziet hoe ver terug je zit. */
  addedAt?: string;
};

/**
 * Hoeveel er per lading binnenkomt.
 *
 * Was 15, met een knop die de rest ophaalde. Dat cijfer kwam uit "de
 * dagpagina moet áf kunnen", en dat blijft waar -- maar 15 is te weinig
 * om een zaterdag mee door te komen en de knop maakte het erger dan de
 * cap zelf.
 */
const PAGE = 40;

/** Waar de server ophoudt (`/events/new`). Daarboven blijven vragen geeft
    elke keer dezelfde lijst terug, en dan blijft de scroll-trigger vuren. */
const SERVER_MAX = 600;

export default function NewScreen() {
  const roles = useRoles();
  const mode = useMode();
  const isNacht = mode === 'nacht';
  const insets = useSafeAreaInsets();
  const t = useT();
  const qc = useQueryClient();

  const { data: session } = useSession();
  const authed = Boolean(session?.user?.id);
  const registered = useIsRegistered();
  // Markeer de pagina als gezien, zodat de teller op het app-icoon en de
  // stip in het Meer-menu naar nul zakken. Raakt de lijst hierboven niet
  // — die hangt aan `previous`, niet aan dit bezoek-moment.
  //
  // Bij focus én bij blur. Focus omdat kíjken genoeg is: het icoon hoort
  // niet nog een getal te tonen terwijl je de pagina open hebt. Blur
  // omdat de grens daarmee opschuift naar het moment dat je wegging, en
  // niet naar dat je binnenkwam.
  useFocusEffect(
    useCallback(() => {
      useSessionTimestamps.getState().markNewSeen();
      // Meteen op nul, niet via de omweg. De teller op het icoon hing
      // aan een query die eerst aan de server moet vragen hoeveel er
      // nieuw is sinds dit bezoek; ben je weg voor dat antwoord terug
      // is, dan bleef het getal staan. Je bent hier, dus het is nul.
      void Notifications.setBadgeCountAsync(0).catch(() => {
        // Niet elke launcher kent een badge. Geen ramp, geen log.
      });
      if (registered) void markNewSeenOnServer();
      return () => {
        useSessionTimestamps.getState().markNewSeen();
        // Ook serverkant, zodat het venster een nieuwe telefoon
        // overleeft. Alleen zinvol met een echt account — anoniem leeft
        // je identiteit toch op dit toestel.
        if (registered) void markNewSeenOnServer();
      };
    }, [registered])
  );

  // Baan-voorkeur (film/theater/live/club/kunst). Leeg = alles. Staat in
  // een persisted store, want dit is een voorkeur en geen sessie-filter.
  const activeLanes = useNewFilters((s) => s.activeLanes);
  const toggleLane = useNewFilters((s) => s.toggleLane);
  const resetLanes = useNewFilters((s) => s.reset);

  // Na een chip-tik terug naar boven, net als op /theater. Anders kijk je
  // na het filteren nog halverwege de vorige lijst — een andere baan met
  // dezelfde scrollpositie leest als "er is niks veranderd".
  // Via de scroll-responder en niet scrollToLocation: die laatste gooit
  // als de nieuwe selectie nul secties oplevert.
  const listRef = useRef<SectionList<ApiEvent, LaneSection>>(null);
  const pickLane = useCallback((apply: () => void) => {
    apply();
    listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: true });
  }, []);

  // Eén keer, nadat je genoeg hebt beoordeeld om iets te verliezen te
  // hebben: melden dat je smaak lokaal staat. Niet omdat we een account
  // willen verkopen — omdat 't waar is, en dit het moment is waarop 't
  // gaat knellen. Verdwijnt zodra je 'm wegtikt of een account maakt.
  const ratedCount = useNewFilters((s) => s.ratedCount);
  const nudgeDismissed = useNewFilters((s) => s.nudgeDismissed);
  const showNudge =
    !registered && !nudgeDismissed && ratedCount >= TASTE_NUDGE_THRESHOLD;

  // Hoeveel ladingen we hebben opgevraagd. Elke volgende vraagt een
  // hogere `limit` op bij dezelfde `since`, en omdat de server binnen dat
  // venster een stabiele volgorde teruggeeft (createdAt aflopend) zijn de
  // eerste PAGE items van lading twee exact die van lading één. Daar hangt
  // alles onder aan: zonder die stabiliteit kan je niet chunken.
  const [pages, setPages] = useState(1);

  // Wat er nu te vinden is, uit één gedeelde hook — dezelfde die de
  // aanwinsten-strook op Vandaag voedt. Die twee mogen niet uit elkaar
  // lopen: als de strook iets belooft moet deze pagina 't ook tonen.
  const {
    data: active,
    since,
    isLoading,
    error,
  } = useNewArrivals({
    enabled: authed,
    lanes: activeLanes,
    limit: Math.min(pages * PAGE, SERVER_MAX),
  });
  /**
   * Verder terug dan je venster.
   *
   * Onderaan houdt de lijst niet meer op: wie doorscrollt gaat de
   * geschiedenis in, op volgorde van binnenkomst. Dat is dezelfde query
   * met een eerdere grens; de server gaat maximaal dertig dagen terug.
   * We knippen er alles af wat al in het venster zat, zodat er niets
   * dubbel staat, en plakken de rest er achteraan. Alles daaronder --
   * het indelen in ladingen, de streep met de datum -- werkt dan vanzelf
   * door.
   */
  const [historyPages, setHistoryPages] = useState(0);
  const historySince = useMemo(() => {
    const d = since ? new Date(since) : new Date();
    d.setDate(d.getDate() - 30);
    return d;
  }, [since]);
  const { data: history } = useNewArrivalsSince(historySince, {
    enabled: authed && historyPages > 0,
    lanes: activeLanes,
    limit: Math.min((pages + historyPages) * PAGE, SERVER_MAX),
  });
  // Niets nieuws sinds je vorige bezoek (en vandaag nog niets): meteen de
  // geschiedenis in. Anders stond er een leeg scherm, en omdat de
  // geschiedenis pas laadt als je onderaan doorscrolt kwam je er nooit.
  const windowEmpty = !isLoading && !error && active !== undefined && active.events.length === 0;
  useEffect(() => {
    if (windowEmpty && historyPages === 0) setHistoryPages(1);
  }, [windowEmpty, historyPages]);
  const rawEvents = useMemo(() => {
    const head = active?.events;
    if (!head) return undefined;
    if (!history) return head;
    // Knippen op id, niet op een datum. De geschiedenis-query is een
    // superset van het venster, en de server filtert op het moment dat
    // een vóórstelling binnenkwam -- niet op de datum die per event
    // meekomt. Op id vergelijken is exact, wat de server ook hanteert.
    const seen = new Set(head.map((e) => e.id));
    const tail = history.events.filter((e: ApiEvent) => !seen.has(e.id));
    return tail.length > 0 ? [...head, ...tail] : head;
  }, [active?.events, history]);
  const laneCounts = active?.laneCounts;
  const shown = active?.events.length ?? 0;
  /**
   * Hetzelfde venster, maar dan wél met je baan-keuze erin. `total`
   * hierboven telt alle banen omdat de kop en de badge hetzelfde getal
   * moeten noemen; de meer-knop moet juist tegen de rijen rekenen die je
   * echt krijgt. Die twee door elkaar halen laat de knop staan met een
   * verschil dat nooit dichtloopt -- en dan lijkt-ie stuk.
   */
  const windowTotal = active?.total ?? 0;
  /** Zitten we voorbij het venster, in de geschiedenis? */
  const inHistory = historyPages > 0;
  /**
   * De lijst, gegroepeerd op de dag dat de rijen binnenkwamen.
   *
   * De server geeft ze aflopend op dat moment, dus de dagen rollen er
   * vanzelf in de goede volgorde uit. Elke wissel krijgt een streep met
   * de datum erin: scroll je door, dan zie je waar "nieuw voor jou"
   * ophoudt en waar je in je eigen geschiedenis komt.
   *
   * Binnen een dag sorteren we alsnog op de *event*-datum. Anders staat
   * naast elke kaart een datum die willekeurig rondspringt, en dat was
   * precies de klacht waar dit sorteren ooit voor is gebouwd. Per dag
   * sorteren houdt dat leesbaar zonder dat een volgende lading tussen
   * rijen komt die je al gezien had -- die hoort bij een eerdere dag en
   * komt er dus altijd onder.
   */
  const grouped = useMemo(() => {
    if (!rawEvents) return undefined;
    const byStart = (a: ApiEvent, b: ApiEvent) => {
      const aT = a.startsAt ? new Date(a.startsAt).getTime() : Infinity;
      const bT = b.startsAt ? new Date(b.startsAt).getTime() : Infinity;
      return aT - bT;
    };
    // Eerst op binnenkomst zetten. De server sorteert binnen een baan op
    // een smaakscore -- een gevolgde venue telt daar vijf punten -- en
    // dan lopen de dagen door elkaar: "16 sep" kwam boven "19 sep" te
    // staan. Die voorrang wilden we hier toch al niet.
    const ordered = [...rawEvents].sort((a, b) => {
      const at = a.addedAt ?? a.createdAt ?? '';
      const bt = b.addedAt ?? b.createdAt ?? '';
      return bt.localeCompare(at);
    });
    const out: { key: string; addedAt?: string; events: ApiEvent[] }[] = [];
    const seen = new Map<string, number>();
    for (const e of ordered) {
      const iso = e.addedAt ?? e.createdAt;
      const key = iso ? iso.slice(0, 10) : 'onbekend';
      let at = seen.get(key);
      if (at === undefined) {
        at = out.length;
        seen.set(key, at);
        out.push({ key, addedAt: iso, events: [] });
      }
      out[at].events.push(e);
    }
    for (const g of out) g.events.sort(byStart);
    return out;
  }, [rawEvents]);

  const events = useMemo(
    () => (grouped ? grouped.flatMap((g) => g.events) : undefined),
    [grouped]
  );

  // Binnen een dag één sectie per baan, in vaste volgorde zodat de lijst
  // er elke dag hetzelfde uitziet ongeacht welke scraper toevallig als
  // laatste liep. De baan-kopjes komen bij elke dag opnieuw voorbij, en
  // dat is precies goed: het zegt "hier begint een andere dag" in plaats
  // van je terug te sturen naar boven.
  const sections = useMemo(() => {
    if (!grouped) return [];
    const out: LaneSection[] = [];
    grouped.forEach(({ addedAt, events: chunk }, day) => {
      let first = true;
      for (const lane of LANES) {
        const data = chunk.filter((e) => e.lane === lane);
        if (data.length === 0) continue;
        out.push({
          lane,
          day,
          addedAt,
          dayStart: first,
          // Geen voorrang meer voor gevolgde venues: de volgorde is puur
          // die van binnenkomst. Dat je een venue volgt zie je aan het
          // vlaggetje in de rij zelf.
          data,
        });
        first = false;
      }
      // De fallback-query (`/events/new` zonder since) levert geen lane —
      // die rijen vallen hier in één naamloze sectie.
      const rest = chunk.filter((e) => !e.lane);
      if (rest.length > 0) {
        out.push({
          lane: 'onbekend',
          day,
          addedAt,
          dayStart: first,
          data: rest,
        });
      }
    });
    return out;
  }, [grouped]);
  const showSectionHeaders = sections.some((s) => s.lane !== 'onbekend');

  // "24 mei" / "May 24" (+ jaartal bij andere jaren). Gebruikt in de
  // streep bij elke datumwissel: dát is nu de plek waar staat vanaf
  // wanneer iets nieuw voor je is. De zin bovenaan die dat ook zei is
  // eruit -- twee keer hetzelfde vertellen.
  const locale = useLocale();

  // Nog een lading. `loadingMore` is puur voor de voetregel: de query
  // houdt met keepPreviousData de vorige lijst staan, dus `isLoading` slaat
  // hier niet aan en zonder eigen vlag gebeurt er zichtbaar niets.
  const windowHasMore =
    shown < windowTotal && (rawEvents?.length ?? 0) < SERVER_MAX;
  // Is het venster op, dan gaat dezelfde knop de geschiedenis in. Stopt
  // pas als de server niets ouders meer heeft, of bij z'n plafond.
  const historyExhausted =
    inHistory &&
    history !== undefined &&
    history.events.length < (pages + historyPages) * PAGE;
  const hasMore =
    (windowHasMore || !historyExhausted) &&
    (rawEvents?.length ?? 0) < SERVER_MAX;
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = useCallback(() => {
    if (!hasMore || loadingMore) return;
    setLoadingMore(true);
    if (windowHasMore) setPages((p) => p + 1);
    else setHistoryPages((h) => h + 1);
  }, [hasMore, loadingMore, windowHasMore]);
  // De nieuwe lading is binnen zodra er meer rijen staan dan we vroegen.
  useEffect(() => {
    setLoadingMore(false);
  }, [rawEvents]);

  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    const start = Date.now();
    try {
      await qc.invalidateQueries({ queryKey: ['events', 'new'] });
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 700) await new Promise((r) => setTimeout(r, 700 - elapsed));
      setRefreshing(false);
    }
  }, [qc]);

  // De chip-rij zit vást in de header, dus de content moet er ook
  // onder beginnen — zelfde rekensom als op /theater en /clubs.
  const topInset = insets.top + HEADER_HEIGHT + FILTER_ROW_HEIGHT;
  const bottomInset = insets.bottom + 96;

  const closeBtn = (
    <Pressable
      onPress={() => router.back()}
      hitSlop={8}
      style={[
        styles.closeBtn,
        { backgroundColor: isNacht ? palette.noir2 : palette.paper2 },
      ]}
    >
      <Ionicons name="close" size={20} color={roles.fg} />
    </Pressable>
  );

  /** De geschiedenis is gevraagd maar nog niet binnen, en er staat nog
      niets om naar te kijken. Staat het venster er wél, dan laadt de
      geschiedenis onder in de voetregel: de lijst vervangen door een
      spinner gooide je scrollstand weg en zette je soms weer bovenaan. */
  const historyLoading =
    inHistory && history === undefined && (active?.events.length ?? 0) === 0;
  const isEmpty =
    !isLoading && !historyLoading && !error && (events?.length ?? 0) === 0;

  // Leeg door jouw filter, of leeg omdat er niets is? Dat verschil moet
  // de tekst maken. "Je bent bij" terwijl er 23 films klaarstaan die je
  // wegfiltert is onwaar, en laat je bovendien zoeken naar iets wat één
  // tik verderop staat. Banen met inhoud die jij niet hebt aanstaan,
  // grootste eerst.
  const elsewhere = laneCounts
    ? LANES.filter(
        (l) => !activeLanes.includes(l) && (laneCounts[l] ?? 0) > 0
      ).sort((a, b) => (laneCounts[b] ?? 0) - (laneCounts[a] ?? 0))
    : [];
  const elsewhereLane = elsewhere[0];
  const elsewhereCount = elsewhereLane ? (laneCounts?.[elsewhereLane] ?? 0) : 0;
  const activeNames = activeLanes.map((l) => laneLabel(l, t));

  // Alle vijf banen, ook die op nul staan. Eerder verborgen we lege
  // banen om de rij kort te houden, maar dan verdwijnt de uitweg
  // precies wanneer je 'm zoekt: filter op theater, niks nieuws, en de
  // andere labels zijn weg. Een nul is trouwens ook antwoord.
  const chips = laneCounts ? (
    <View style={{ height: FILTER_ROW_HEIGHT }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {/* "Alle" eerst, net als op /theater. Geen baan aangeklikt is
            hier al alles, dus deze chip doet niets nieuws — hij maakt
            zichtbaar dat je in de complete lijst kijkt, en geeft één tik
            om uit een filter te stappen in plaats van elke aangezette
            baan los uit te moeten tikken. */}
        <FilterChip
          label={t('Alle', 'All')}
          count={LANES.reduce((n, l) => n + (laneCounts[l] ?? 0), 0)}
          active={activeLanes.length === 0}
          onPress={() => pickLane(resetLanes)}
        />
        {LANES.map((lane) => (
          <FilterChip
            key={lane}
            label={laneLabel(lane, t)}
            count={laneCounts[lane] ?? 0}
            active={activeLanes.includes(lane)}
            onPress={() => pickLane(() => toggleLane(lane))}
          />
        ))}
      </ScrollView>
    </View>
  ) : null;

  return (
    <View style={[styles.root, { backgroundColor: roles.bg }]}>
      <RefreshBanner visible={refreshing} topOffset={topInset + 8} />

      {isEmpty ? (
        <View style={{ flex: 1, paddingTop: topInset }}>
          <View style={[styles.emptyCenter, { paddingBottom: bottomInset }]}>
            <Ionicons name="flash-outline" size={48} color={roles.fgMuted} />
            <Text style={[styles.emptyTitle, { color: roles.fg }]}>
              {elsewhereLane
                ? t('Niks in deze baan', 'Nothing in this lane')
                : t('Je bent bij', 'You’re up to date')}
            </Text>
            <Text style={[styles.emptySub, { color: roles.fgMuted }]}>
              {elsewhereLane
                ? t(
                    `Niks nieuws in ${activeNames.join(' en ')}. Wel ${elsewhereCount} in ${laneLabel(elsewhereLane, t)} — tik die baan hierboven aan.`,
                    `Nothing new in ${activeNames.join(' and ')}. But ${elsewhereCount} in ${laneLabel(elsewhereLane, t)} — tap that lane above.`
                  )
                : t(
                    'Vandaag is er nog niks bijgekomen. Zodra de venues hun programma bijwerken staat het hier.',
                    'Nothing added today yet. As soon as venues update their programme it shows up here.'
                  )}
            </Text>
          </View>
        </View>
      ) : isLoading || historyLoading ? (
        <View style={[styles.loadingWrap, { paddingTop: topInset }]}>
          <SpinningCross size={28} color={roles.fgPlaceholder} />
        </View>
      ) : error ? (
        <View style={[styles.listState, { paddingTop: topInset }]}>
          <Text style={[styles.listStateText, { color: '#c9453a' }]}>
            {t('Kon de lijst niet laden.', 'Couldn’t load the list.')}
          </Text>
        </View>
      ) : (
        <SectionList
          ref={listRef}
          sections={sections}
          keyExtractor={(e) => e.id}
          renderItem={({ item }) => (
            <NewArrivalRow event={item} />
          )}
          renderSectionHeader={({ section }) => {
            const lane =
              showSectionHeaders && section.lane !== 'onbekend' ? (
                <View style={[styles.sectionHead, { backgroundColor: roles.bg }]}>
                  <Text style={[styles.sectionHeadText, { color: roles.fg }]}>
                    {laneLabel(section.lane, t)}
                  </Text>
                </View>
              ) : null;
            // Boven de eerste sectie van een volgende lading: een streep
            // met de datum waarop die rijen binnenkwamen. Er stond
            // "vanaf hier nieuw" en dat is precies omgekeerd -- hieronder
            // begint juist het oudere deel, en verder scrollend ga je de
            // geschiedenis in. Een datum zegt waar je bent.
            // Ook boven de eerste dag: sinds de zin bovenaan eruit is, is
            // dit het enige dat zegt wat je hier ziet.
            if (!section.dayStart) return lane;
            return (
              <View>
                <View style={styles.batchBreak}>
                  <View
                    style={[
                      styles.batchLine,
                      { backgroundColor: roles.bgChip },
                    ]}
                  />
                  <Text
                    style={[styles.batchText, { color: roles.fgPlaceholder }]}
                  >
                    {section.addedAt
                      ? formatAddedLabel(new Date(section.addedAt), locale, t)
                      : t('eerder toegevoegd', 'added earlier')}
                  </Text>
                  <View
                    style={[
                      styles.batchLine,
                      { backgroundColor: roles.bgChip },
                    ]}
                  />
                </View>
                {lane}
              </View>
            );
          }}
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={
            <View>
              {showNudge && (
                <View
                  style={[
                    styles.nudge,
                    { borderColor: roles.fgPlaceholder },
                  ]}
                >
                  <View style={styles.nudgeBody}>
                    <Text style={[styles.nudgeText, { color: roles.fg }]}>
                      {t(
                        `Je hebt ${ratedCount} dingen geliked. Dat profiel staat alleen op deze telefoon.`,
                        `You’ve liked ${ratedCount} things. That profile lives only on this phone.`
                      )}
                    </Text>
                    <Pressable
                      onPress={() => {
                        softTap();
                        router.push('/jij' as never);
                      }}
                    >
                      <Text
                        style={[styles.nudgeLink, { color: roles.accent }]}
                      >
                        {t('Bewaar het →', 'Keep it safe →')}
                      </Text>
                    </Pressable>
                  </View>
                  <Pressable
                    onPress={() => useNewFilters.getState().dismissNudge()}
                    hitSlop={10}
                    accessibilityLabel={t('Verberg', 'Dismiss')}
                  >
                    <Ionicons
                      name="close"
                      size={16}
                      color={roles.fgPlaceholder}
                    />
                  </Pressable>
                </View>
              )}
            </View>
          }
          // Scroll je naar de onderkant, dan komt de volgende lading er
          // onder. De knop blijft staan als vangnet: `onEndReached` mist
          // wel eens een keer, en dan is een lijst die stil blijft liggen
          // erger dan een knop die je niet nodig had.
          onEndReached={loadMore}
          onEndReachedThreshold={0.6}
          // Een lading kan rijen ín een dag zetten die je al voorbij was
          // (binnen een dag sorteren we op event-datum). Zonder dit
          // schuift alles onder je vinger weg; zo blijft wat je ziet staan.
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          ListFooterComponent={
            // Op het plafond van de server. Niet zwijgend stoppen: de
            // teller bovenaan noemt duizenden events en dan lijkt een
            // lijst die ophoudt stuk. Dit zegt waar de grens zit en wat
            // je eraan kan doen.
            !hasMore && (rawEvents?.length ?? 0) >= SERVER_MAX ? (
              <Text style={[styles.capNote, { color: roles.fgPlaceholder }]}>
                {t(
                  `Dit zijn de eerste ${SERVER_MAX}. Zet een baan of twee uit om de rest scherper te krijgen.`,
                  `These are the first ${SERVER_MAX}. Turn off a lane or two to narrow the rest down.`
                )}
              </Text>
            ) : hasMore ? (
              <Pressable
                onPress={loadMore}
                disabled={loadingMore}
                style={[styles.moreBtn, { borderColor: roles.fgPlaceholder }]}
              >
                {loadingMore ? (
                  <SpinningCross size={18} color={roles.fgMuted} />
                ) : (
                  <Text style={[styles.moreBtnText, { color: roles.fg }]}>
                    {windowHasMore
                      ? t(
                          `Nog ${windowTotal - shown} — tik of scroll verder`,
                          `${windowTotal - shown} more — tap or keep scrolling`
                        )
                      : t(
                          'Verder terug in de tijd',
                          'Further back in time'
                        )}
                  </Text>
                )}
              </Pressable>
            ) : null
          }
          contentContainerStyle={{
            paddingTop: topInset,
            paddingBottom: bottomInset,
          }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={roles.accent}
              colors={[roles.accent]}
              progressViewOffset={topInset}
            />
          }
          windowSize={7}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          // `removeClippedSubviews` stond hier voor de performance, maar
          // op iOS krijgen geclipte rijen geen touches meer — dus alles
          // ná de eerste batch was niet meer te vegen. De lijst is
          // gecapt op 15, dus die optimalisatie levert hier toch niks op.
        />
      )}

      <AppHeader
        title={t('Nieuw', 'New')}
        hideAvatar
        rightSlot={closeBtn}
      >
        {chips}
      </AppHeader>

    </View>
  );
}

/** Baan-labels. "live" en "club" zijn de scheiding waar het om draait:
    een concert om 20:30 en een feest om 01:00 zijn niet dezelfde vraag. */
function laneLabel(lane: Lane, t: ReturnType<typeof useT>): string {
  switch (lane) {
    case 'film':
      return t('Film', 'Film');
    case 'theater':
      return t('Theater', 'Theatre');
    case 'live':
      return t('Live muziek', 'Live music');
    case 'club':
      return t('Clubs & dj’s', 'Clubs & DJs');
    case 'kunst':
      return t('Kunst & meer', 'Art & more');
  }
}

function formatSinceLabel(date: Date, locale: ReturnType<typeof useLocale>): string {
  const day = date.getDate();
  const month = monthShort(date.getMonth(), locale).toLowerCase();
  const year = date.getFullYear();
  const nowYear = new Date().getFullYear();
  return year === nowYear ? `${day} ${month}` : `${day} ${month} ${year}`;
}

/**
 * Het label in de streep tussen twee dagen.
 *
 * Een kale datum zegt niet wát er die dag gebeurde -- en de datum naast
 * elke kaart is de datum van het event zelf, dus die twee gaan door
 * elkaar lopen. Vandaar het werkwoord erbij: dit is wanneer het bij ons
 * binnenkwam. "Vandaag" en "gisteren" voor de bovenste twee, want die
 * hoef je niet om te rekenen.
 */
function formatAddedLabel(
  date: Date,
  locale: ReturnType<typeof useLocale>,
  t: ReturnType<typeof useT>
): string {
  const midnight = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round(
    (midnight(new Date()) - midnight(date)) / 86_400_000
  );
  if (days <= 0) return t('Toegevoegd vandaag', 'Added today');
  if (days === 1) return t('Toegevoegd gisteren', 'Added yesterday');
  const when = formatSinceLabel(date, locale);
  return t(`Toegevoegd ${when}`, `Added ${when}`);
}

function NewArrivalRow({ event }: { event: ApiEvent }) {
  const locale = useLocale();
  const t = useT();
  const venueTone =
    event.venue.type &&
    (VENUE_TYPE_TICK as Record<string, BadgeTone>)[event.venue.type]
      ? (VENUE_TYPE_TICK as Record<string, BadgeTone>)[event.venue.type]
      : undefined;
  const tone = CATEGORY_TICK[event.category];
  const start = event.startsAt;
  if (!start) return null;
  const d = new Date(start);
  const dow = dowMixed(d.getDay(), locale);
  const month = monthShort(d.getMonth(), locale).toLowerCase();
  const time = rowTimeLabel(start, event.endsAt ?? null, locale);
  const dateLabel = `${dow} ${d.getDate()} ${month}`;
  // Onder een baan-kop is de categorie-tag ruis. Wat je daar wél wil
  // weten: is dit nieuw, of kreeg iets bestaands er datums bij? Dat
  // laatste zag je hiervoor helemaal niet.
  const extraDates = (event.newOccurrenceCount ?? 0) > 1;
  const tags =
    event.lane && event.isNewEvent === false && extraDates
      ? [
          {
            label: t(
              `+${event.newOccurrenceCount} datums`,
              `+${event.newOccurrenceCount} dates`
            ),
            tone,
          },
        ]
      : [{ label: translateCategory(event.category, locale), tone }];
  return (
    <EventListRow
      thumb={eventImageUrl(event) ?? ''}
      thumbSize={96}
      title={event.title}
      venue={event.venue.name}
      venueTone={venueTone}
      venueFollowed={event.venueFollowed}
      time={time}
      dateLabel={dateLabel}
      dateAbove
      tags={tags}
      genreLabel={(event.genres ?? [])[0]}
      tick={tone}
      onPress={() => router.push(`/event/${event.id}?source=new` as never)}
    />
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCenter: {
    flex: 1,
    paddingHorizontal: 32,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  emptyTitle: {
    fontFamily: fontFamily.displayBold,
    fontSize: 22,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  emptySub: {
    fontFamily: fontFamily.body,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listState: { paddingHorizontal: 22, paddingVertical: 14 },
  listStateText: {
    fontFamily: fontFamily.body,
    fontSize: 13,
  },
  // Regels boven en onder maken hier een eigen bandje van, in plaats van
  // een losse regel die tussen de chips en de eerste sectiekop hangt.
  // Randen tot de schermrand (geen inset) zodat 'ie leest als een
  // scheiding en niet als een omlijnd blok.
  // Zweeft boven de lijst, net boven de home-indicator. Zes seconden
  // zichtbaar — lang genoeg om 'm te zien na een misveeg, kort genoeg
  // dat 'ie niet in de weg blijft hangen.
  nudge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 22,
    marginTop: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  nudgeBody: { flex: 1, gap: 4 },
  nudgeText: { fontFamily: fontFamily.body, fontSize: 13, lineHeight: 18 },
  nudgeLink: { fontFamily: fontFamily.medium, fontSize: 13 },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 22,
    // Vult de vaste rijhoogte in de header, net als op /theater — zo
    // staan de chips verticaal gecentreerd zonder losse paddings.
    height: '100%',
  },
  capNote: {
    fontFamily: fontFamily.body,
    fontSize: 12.5,
    lineHeight: 18,
    paddingHorizontal: 32,
    paddingTop: 22,
    textAlign: 'center',
  },
  batchBreak: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 22,
    paddingTop: 26,
    paddingBottom: 6,
  },
  batchLine: { flex: 1, height: 1 },
  batchText: {
    fontFamily: fontFamily.display,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  moreBtn: {
    marginHorizontal: 22,
    marginTop: 14,
    height: 46,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBtnText: {
    fontFamily: fontFamily.medium,
    fontSize: 14,
    letterSpacing: -0.06,
  },
  // Section-headers — zelfde display-stijl als de category-headers
  // op Agenda: dikke font-titel, geen mono-kicker.
  sectionHead: {
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 6,
  },
  sectionHeadText: {
    fontFamily: fontFamily.displayBold,
    fontSize: 18,
    letterSpacing: -0.36,
  },
});
