import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FLAVORS, SCENES, SceneTile } from '@/components/AanbevolenPicker';
import {
  bulkFollowVenues,
  getOnboardingArtists,
  getOnboardingVenues,
  saveGenreLikes,
  setArtistFollow,
  type AanbevolenFlavor,
  type AanbevolenScene,
  type OnboardingArtist,
  type OnboardingVenue,
} from '@/lib/api';
import { useLocale, useT } from '@/lib/i18n';
import { registerForPushNotificationsAsync } from '@/lib/push';
import { useArtistFollows, useGenreOptions, useVenues } from '@/lib/queries';
import { queryClient } from '@/lib/queryClient';
import { track } from '@/lib/track';
import {
  HOME_CITY_OPTIONS,
  citiesForOptions,
  optionsForCities,
  useHomeCityStore,
} from '@/store/homeCity';
import { useRoles } from '@/store/mode';
import { fontFamily } from '@/theme/tokens';

type Step = 'city' | 'scenes' | 'music' | 'venues' | 'artists' | 'push' | 'done';

/** Scenes waarbij de muziekstap en de artiesten zin hebben. */
const MUSIC_SCENES: AanbevolenScene[] = ['dansen', 'concerten', 'klassiek_jazz'];
/** Genres die geen smaak zijn maar een soort aanbod. */
const NOT_A_TASTE = ['familie', 'workshop', 'tribute', 'activiteit'];
/** Zoveel zalen staan voorgevinkt: de bekendste bovenaan de lijst. Meer
    is geen keuze meer maar een lijst die je moet afstrepen. */
const PRECHECKED = 6;

/**
 * Eerste start: in een paar stappen een eigen homepage. Stad, wat je
 * trekt, muziekstromingen, zalen, artiesten, meldingen. Elke stap kan je
 * overslaan; wat je kiest wordt meteen opgeslagen zodra je verder gaat,
 * zodat afhaken halverwege niets weggooit.
 *
 * Ook te openen vanuit Meer ("Onboarding opnieuw doorlopen"): zalen die
 * je al volgt staan erbij met "volg je al", artiesten die je al volgt
 * filtert de server weg.
 */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const roles = useRoles();
  const insets = useSafeAreaInsets();
  const t = useT();
  const locale = useLocale();

  const [step, setStep] = useState<Step>('city');
  const [cityKeys, setCityKeys] = useState<string[]>(() =>
    optionsForCities(useHomeCityStore.getState().cities)
  );
  const [scenes, setScenes] = useState<Set<AanbevolenScene>>(new Set());
  // Meerkeuze. Mainstream = de arena's; wie dat niet aanklikt ziet ze niet.
  const [flavors, setFlavors] = useState<Set<AanbevolenFlavor>>(new Set(['alternatief']));
  const [genres, setGenres] = useState<Set<string>>(new Set());
  const [venues, setVenues] = useState<Set<string>>(new Set());
  const [artists, setArtists] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Voor het klaar-scherm: wat er écht is opgeslagen.
  const [done, setDone] = useState<{
    venues: OnboardingVenue[];
    artists: OnboardingArtist[];
    genres: string[];
    push: boolean;
  }>({ venues: [], artists: [], genres: [], push: false });

  // Staan meldingen al aan, dan geen vraag meer: een knop "zet aan" bij
  // iets wat al aan staat doet denken dat je 'm uit moet zetten.
  const [pushGranted, setPushGranted] = useState(false);
  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then(({ status }) => {
        if (status !== 'granted') return;
        setPushGranted(true);
        setDone((d) => ({ ...d, push: true }));
      })
      .catch(() => {});
  }, []);

  const wantsMusic = [...scenes].some((s) => MUSIC_SCENES.includes(s));
  const steps: Step[] = useMemo(
    () =>
      ['city', 'scenes', ...(wantsMusic ? (['music'] as Step[]) : []), 'venues',
        ...(wantsMusic ? (['artists'] as Step[]) : []), ...(pushGranted ? [] : (['push'] as Step[])), 'done'] as Step[],
    [wantsMusic, pushGranted]
  );
  const index = steps.indexOf(step);
  const progress = (index + 1) / steps.length;

  useEffect(() => {
    track('onboarding', { step, action: 'view' });
  }, [step]);

  const genreOptions = useGenreOptions();
  const musicGenres = (genreOptions.data ?? []).filter(
    (g) => g.categories.includes('Muziek') && !NOT_A_TASTE.includes(g.key)
  );

  // Ook doorscrollen: na de bekende zalen komen de kleinere van hetzelfde
  // slag. Alleen de eerste bladzijde zet vinkjes voor je neer.
  const venueQuery = useInfiniteQuery({
    queryKey: ['onboarding-venues-v2', [...scenes].sort().join(','), [...flavors].sort().join(','), cityKeys.join(',')],
    queryFn: ({ pageParam }) => getOnboardingVenues([...scenes], [...flavors], pageParam, 15),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length < 15 ? undefined : all.length * 15),
    enabled: step === 'venues' && scenes.size > 0,
  });
  const venueList = useMemo(() => venueQuery.data?.pages.flat() ?? [], [venueQuery.data]);
  const firstVenuePage = venueQuery.data?.pages[0];
  useEffect(() => {
    if (!firstVenuePage) return;
    setVenues(new Set(firstVenuePage.filter((v) => !v.following && !v.blocked).slice(0, PRECHECKED).map((v) => v.id)));
  }, [firstVenuePage]);

  // Eindeloos doorscrollen: telkens 24 meer in dezelfde smaak. 24 en niet
  // 12: de lijst moet onder de knop doorlopen, anders lijkt hij af. Hoe
  // langer je "die, en die, en die" tikt, hoe beter Andreas je kent.
  const artistQuery = useInfiniteQuery({
    queryKey: ['onboarding-artists-v2', [...genres].sort().join(','), [...flavors].sort().join(','), cityKeys.join(',')],
    queryFn: ({ pageParam }) => getOnboardingArtists([...genres], [...flavors], pageParam, 24),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length < 24 ? undefined : all.length * 24),
    enabled: step === 'artists',
  });
  const artistList = useMemo(() => artistQuery.data?.pages.flat() ?? [], [artistQuery.data]);

  // Voor het klaar-scherm: totalen, niet alleen wat er nu bij kwam. Anders
  // lijkt het alsof de zalen en artiesten van vóór deze ronde weg zijn.
  const allVenues = useVenues();
  const artistFollows = useArtistFollows({ enabled: step === 'done' });
  const totalVenues = allVenues.data?.filter((v) => v.myFollowState === 'volgen').length;
  const totalArtists = artistFollows.data?.length;

  const next = () => {
    Haptics.selectionAsync();
    setStep(steps[Math.min(index + 1, steps.length - 1)]);
  };
  const back = () => setStep(steps[Math.max(index - 1, 0)]);
  const skip = () => {
    track('onboarding', { step, action: 'skip' });
    next();
  };

  /** Opslaan wat deze stap opleverde, dan door. Mislukt het opslaan, dan
      toch door: een onboarding die vastloopt op een netwerkfout is erger
      dan een zaal die je later zelf volgt. */
  const commit = async () => {
    track('onboarding', { step, action: 'next' });
    setBusy(true);
    try {
      if (step === 'city') useHomeCityStore.getState().setCities(citiesForOptions(cityKeys));
      if (step === 'music' && genres.size > 0) {
        await saveGenreLikes([...genres]);
        const labels = musicGenres.filter((g) => genres.has(g.key)).map((g) => g.label);
        setDone((d) => ({ ...d, genres: labels }));
      }
      if (step === 'venues' && venues.size > 0) {
        await bulkFollowVenues([...venues]);
        // Avond en het klaar-scherm moeten de nieuwe zalen meteen kennen.
        void queryClient.invalidateQueries({ queryKey: ['venues'] });
        const picked = venueList.filter((v) => venues.has(v.id));
        setDone((d) => ({ ...d, venues: picked }));
      }
      if (step === 'artists' && artists.size > 0) {
        await Promise.all([...artists].map((id) => setArtistFollow(id, true)));
        for (const key of ['artist-follows', 'followed-artists', 'followed-shows']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
        const picked = artistList.filter((a) => artists.has(a.id));
        setDone((d) => ({ ...d, artists: picked }));
      }
      if (step === 'push') {
        const token = await registerForPushNotificationsAsync();
        setDone((d) => ({ ...d, push: Boolean(token) }));
      }
    } catch (err) {
      console.warn('[onboarding] opslaan mislukt', step, err);
    } finally {
      setBusy(false);
    }
    next();
  };

  const finish = () => {
    track('onboarding', { step: 'done', action: 'finish' });
    useHomeCityStore.getState().markPersonalizeOffered();
    onDone();
  };

  const toggle = <T,>(set: React.Dispatch<React.SetStateAction<Set<T>>>, v: T) =>
    set((prev) => {
      const n = new Set(prev);
      if (n.has(v)) n.delete(v);
      else n.add(v);
      return n;
    });

  const cityLabel = HOME_CITY_OPTIONS.filter((o) => cityKeys.includes(o.key))
    .map((o) => o.label)
    .join(' en ');

  // ── Per stap: één vraag, de keuzes en de hoofdknop. Geen uitleg: de
  // vraag en de knoppen zeggen genoeg (Diederik, 27 nov 2026). ──
  let title = '';
  let body: React.ReactNode = null;
  let cta = t('Volgende', 'Next');
  let ctaEnabled = true;
  let canSkip = true;

  switch (step) {
    case 'city':
      title = t('Waar ga je uit?', 'Where do you go out?');
      body = (
        <View style={styles.chips}>
          {HOME_CITY_OPTIONS.map((o) => {
            const on = cityKeys.includes(o.key);
            return (
              <Pressable
                key={o.key}
                onPress={() => setCityKeys((k) => (on ? k.filter((x) => x !== o.key) : [...k, o.key]))}
                style={[
                  styles.chip,
                  { backgroundColor: on ? `${roles.accent}26` : roles.bgLift, borderColor: on ? roles.accent : 'transparent' },
                ]}
              >
                <Text style={[styles.chipLabel, { color: roles.fg }]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      );
      ctaEnabled = cityKeys.length > 0;
      break;

    case 'scenes':
      title = t('Wat trekt je?', 'What draws you?');
      body = (
        <>
          <View style={styles.grid}>
            {SCENES.map((s) => (
              <SceneTile
                key={s.id}
                icon={s.icon}
                label={locale === 'en' ? s.en : s.nl}
                active={scenes.has(s.id)}
                onPress={() => toggle(setScenes, s.id)}
              />
            ))}
          </View>
          <Text style={[styles.sectionLabel, { color: roles.fgMuted }]}>{t('Je smaak', 'Your taste')}</Text>
          <View style={styles.chips}>
            {FLAVORS.map((f) => {
              const on = flavors.has(f.id);
              const txt = locale === 'en' ? f.en : f.nl;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => toggle(setFlavors, f.id)}
                  style={[
                    styles.chip,
                    { backgroundColor: on ? `${roles.accent}26` : roles.bgLift, borderColor: on ? roles.accent : 'transparent' },
                  ]}
                >
                  <Text style={[styles.chipLabel, { color: roles.fg }]}>{txt.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </>
      );
      ctaEnabled = scenes.size > 0 && flavors.size > 0;
      break;

    case 'music':
      title = t('Welke muziek?', 'What music?');
      body = genreOptions.isLoading ? (
        <ActivityIndicator color={roles.fgMuted} style={{ marginTop: 40 }} />
      ) : (
        <View style={styles.chips}>
          {musicGenres.map((g) => {
            const on = genres.has(g.key);
            return (
              <Pressable
                key={g.key}
                onPress={() => toggle(setGenres, g.key)}
                style={[
                  styles.chip,
                  { backgroundColor: on ? `${roles.accent}26` : roles.bgLift, borderColor: on ? roles.accent : 'transparent' },
                ]}
              >
                <Text style={[styles.chipLabel, { color: roles.fg }]}>{g.label}</Text>
              </Pressable>
            );
          })}
        </View>
      );
      ctaEnabled = genres.size > 0;
      break;

    case 'venues': {
      const all = venueList;
      title = t('Welke zalen volg je?', 'Which venues do you follow?');
      body = venueQuery.isLoading ? (
        <ActivityIndicator color={roles.fgMuted} style={{ marginTop: 40 }} />
      ) : all.length === 0 ? (
        <Text style={[styles.lead, { color: roles.fgMuted }]}>
          {t('Geen zalen gevonden voor deze keuze. Sla over en kies later bij Venues.', 'No venues found. Skip and pick later in Venues.')}
        </Text>
      ) : (
        <View style={styles.list}>
          {all.map((v) => {
            const on = v.following || venues.has(v.id);
            return (
              <Pressable
                key={v.id}
                disabled={v.following}
                onPress={() => toggle(setVenues, v.id)}
                style={[
                  styles.venueRow,
                  {
                    // Al gevolgd = goed nieuws, niet "nog doen": zelfde
                    // zachte tint als aangevinkt, zonder rand, met een vinkje.
                    backgroundColor: on ? `${roles.accent}26` : roles.bgLift,
                    borderColor: on && !v.following ? roles.accent : 'transparent',
                  },
                ]}
              >
                <Text numberOfLines={1} style={[styles.venueName, { color: roles.fg }]}>{v.name}</Text>
                {v.following ? (
                  <View style={styles.followingTag}>
                    <Text style={[styles.venueMeta, { color: roles.fg }]}>{t('volg je al', 'following')}</Text>
                    <Ionicons name="checkmark-circle" size={20} color={roles.accent} />
                  </View>
                ) : v.blocked && !on ? (
                  <Text style={[styles.venueMeta, { color: roles.fgMuted }]}>{t('geblokkeerd', 'blocked')}</Text>
                ) : (
                  <Ionicons
                    name={on ? 'checkmark-circle' : 'ellipse-outline'}
                    size={20}
                    color={on ? roles.accent : roles.fgMuted}
                  />
                )}
              </Pressable>
            );
          })}
        </View>
      );
      // "Er bij": wat je al volgt staat ook groen in beeld, dus het getal
      // gaat over wat er nieuw bij komt.
      cta = venues.size > 0 ? t(`Volg er ${venues.size} bij`, `Follow ${venues.size} more`) : t('Volgende', 'Next');
      ctaEnabled = venues.size > 0;
      break;
    }

    case 'artists': {
      const list = artistList;
      title = t('Welke artiesten volg je?', 'Which artists do you follow?');
      body = artistQuery.isLoading ? (
        <ActivityIndicator color={roles.fgMuted} style={{ marginTop: 40 }} />
      ) : list.length === 0 ? (
        <Text style={[styles.lead, { color: roles.fgMuted }]}>
          {t('Nu even niemand gevonden. Artiesten volgen kan later ook.', 'Nobody found right now. You can follow artists later.')}
        </Text>
      ) : (
        <View style={styles.artistGrid}>
          {list.map((a) => {
            const on = a.following || artists.has(a.id);
            return (
              <Pressable
                key={a.id}
                disabled={a.following}
                onPress={() => toggle(setArtists, a.id)}
                style={styles.artist}
              >
                <View style={[styles.avatarRing, { borderColor: on ? roles.accent : 'transparent' }]}>
                  {a.imageUrl ? (
                    <Image source={{ uri: a.imageUrl }} style={styles.avatar} contentFit="cover" />
                  ) : (
                    <View style={[styles.avatar, { backgroundColor: roles.bgLift, alignItems: 'center', justifyContent: 'center' }]}>
                      <Ionicons name="person" size={28} color={roles.fgMuted} />
                    </View>
                  )}
                  {on && (
                    <View style={[styles.check, { backgroundColor: roles.accent }]}>
                      <Ionicons name="checkmark" size={14} color={roles.onAccent} />
                    </View>
                  )}
                </View>
                <Text numberOfLines={1} style={[styles.artistName, { color: roles.fg }]}>{a.name}</Text>
                <Text numberOfLines={1} style={[styles.artistMeta, { color: a.following ? roles.fg : roles.fgMuted }]}>
                  {a.following ? t('volg je al', 'following') : a.nextVenue}
                </Text>
              </Pressable>
            );
          })}
        </View>
      );
      cta = artists.size > 0 ? t(`Volg er ${artists.size} bij`, `Follow ${artists.size} more`) : t('Volgende', 'Next');
      ctaEnabled = artists.size > 0;
      break;
    }

    case 'push':
      title = t('Een seintje als er iets nieuws is?', 'A nudge when there’s something new?');
      body = (
        <View style={[styles.pushCard, { backgroundColor: roles.bgLift }]}>
          <Ionicons name="notifications-outline" size={28} color={roles.accent} />
          <Text style={[styles.pushText, { color: roles.fgRead }]}>
            {t('Bijvoorbeeld: “3 nieuwe avonden bij Paradiso en Melkweg”', 'For example: “3 new nights at Paradiso and Melkweg”')}
          </Text>
        </View>
      );
      cta = t('Zet meldingen aan', 'Turn on notifications');
      break;

    case 'done': {
      title = t('Jouw Andreas staat klaar.', 'Your Andreas is ready.');
      body = (
        <View style={{ gap: 10 }}>
          <SummaryCard icon="location-outline" label={t('Stad', 'City')}>
            <Text style={[styles.summaryValue, { color: roles.fg }]}>{cityLabel || t('Alle steden', 'All cities')}</Text>
          </SummaryCard>
          {(totalVenues ?? 0) > 0 && (
            <SummaryCard
              icon="business-outline"
              label={
                done.venues.length > 0
                  ? t(`${totalVenues} ${totalVenues === 1 ? 'zaal' : 'zalen'} · ${done.venues.length} nieuw`, `${totalVenues} venue${totalVenues === 1 ? '' : 's'} · ${done.venues.length} new`)
                  : t(`${totalVenues} ${totalVenues === 1 ? 'zaal' : 'zalen'}`, `${totalVenues} venue${totalVenues === 1 ? '' : 's'}`)
              }
            >
              {done.venues.length > 0 ? (
                <View style={styles.summaryChips}>
                  {done.venues.map((v) => (
                    <View key={v.id} style={[styles.summaryChip, { backgroundColor: roles.bgChip }]}>
                      <Text style={[styles.summaryChipLabel, { color: roles.fg }]}>+ {v.name}</Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={[styles.summaryMeta, { color: roles.fgRead }]}>
                  {t('Niets bij. Wat je volgde blijft staan.', 'Nothing added. What you followed stays.')}
                </Text>
              )}
            </SummaryCard>
          )}
          {(totalArtists ?? 0) > 0 && (
            <SummaryCard
              icon="musical-notes-outline"
              label={
                done.artists.length > 0
                  ? t(`${totalArtists} ${totalArtists === 1 ? 'artiest' : 'artiesten'} · ${done.artists.length} nieuw`, `${totalArtists} artist${totalArtists === 1 ? '' : 's'} · ${done.artists.length} new`)
                  : t(`${totalArtists} ${totalArtists === 1 ? 'artiest' : 'artiesten'}`, `${totalArtists} artist${totalArtists === 1 ? '' : 's'}`)
              }
            >
              {done.artists.length === 0 ? (
                <Text style={[styles.summaryMeta, { color: roles.fgRead }]}>
                  {t('Niets bij. Wat je volgde blijft staan.', 'Nothing added. What you followed stays.')}
                </Text>
              ) : (
              <>
              <View style={styles.faces}>
                {done.artists.slice(0, 8).map((a, i) =>
                  a.imageUrl ? (
                    <Image
                      key={a.id}
                      source={{ uri: a.imageUrl }}
                      style={[styles.face, { marginLeft: i === 0 ? 0 : -10, borderColor: roles.bgLift }]}
                    />
                  ) : (
                    <View
                      key={a.id}
                      style={[styles.face, { marginLeft: i === 0 ? 0 : -10, borderColor: roles.bgLift, backgroundColor: roles.bgChip }]}
                    />
                  )
                )}
              </View>
              <Text style={[styles.summaryMeta, { color: roles.fgRead }]} numberOfLines={2}>
                + {done.artists.map((a) => a.name).join(', ')}
              </Text>
              </>
              )}
            </SummaryCard>
          )}
          {done.genres.length > 0 && (
            <SummaryCard icon="radio-outline" label={t('Je stromingen', 'Your genres')}>
              <View style={styles.summaryChips}>
                {done.genres.map((g) => (
                  <View key={g} style={[styles.summaryChip, { backgroundColor: roles.bgChip }]}>
                    <Text style={[styles.summaryChipLabel, { color: roles.fg }]}>{g}</Text>
                  </View>
                ))}
              </View>
            </SummaryCard>
          )}
          <SummaryCard icon="notifications-outline" label={t('Meldingen', 'Notifications')}>
            <Text style={[styles.summaryValue, { color: roles.fg }]}>
              {done.push
                ? t('Aan, om 10 uur als er iets nieuws is', 'On, at 10 when there’s something new')
                : t('Uit. Aanzetten kan later op je profiel.', 'Off. You can turn them on later on your profile.')}
            </Text>
          </SummaryCard>
        </View>
      );
      cta = t('Naar mijn Andreas', 'Take me to Andreas');
      canSkip = false;
      break;
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: roles.bg, paddingTop: Math.max(insets.top + 8, 32) }]}>
      <View style={styles.top}>
        {index > 0 && step !== 'done' ? (
          <Pressable onPress={back} hitSlop={12} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={22} color={roles.fg} />
          </Pressable>
        ) : (
          <View style={styles.backBtn} />
        )}
        <View style={[styles.track, { backgroundColor: roles.bgChip }]}>
          <View style={[styles.fill, { width: `${progress * 100}%`, backgroundColor: roles.accent }]} />
        </View>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        // Elke stap begint bovenaan, niet waar je in de vorige was.
        key={step}
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={200}
        onScroll={({ nativeEvent: n }) => {
          const nearEnd = n.layoutMeasurement.height + n.contentOffset.y > n.contentSize.height - 400;
          if (!nearEnd) return;
          const q = step === 'artists' ? artistQuery : step === 'venues' ? venueQuery : null;
          if (q?.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
        }}
      >
        <Text style={[styles.title, { color: roles.fg }]}>{title}</Text>
        <View style={{ height: 14 }} />
        {body}
        {((step === 'artists' && artistQuery.isFetchingNextPage) || (step === 'venues' && venueQuery.isFetchingNextPage)) && (
          <ActivityIndicator color={roles.fgMuted} style={{ marginTop: 24 }} />
        )}
      </ScrollView>

      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom + 8, 24) }]}>
        <Pressable
          disabled={!ctaEnabled || busy}
          onPress={step === 'done' ? finish : commit}
          style={[
            styles.primary,
            { backgroundColor: ctaEnabled ? roles.accent : roles.bgChip, opacity: ctaEnabled && !busy ? 1 : 0.6 },
          ]}
        >
          {busy ? (
            <ActivityIndicator color={roles.onAccent} />
          ) : (
            <Text style={[styles.primaryLabel, { color: roles.onAccent }]}>{cta}</Text>
          )}
        </Pressable>
        {canSkip && (
          <Pressable onPress={skip} hitSlop={8} style={styles.skip}>
            <Text style={[styles.skipLabel, { color: roles.fgMuted }]}>
              {step === 'push' ? t('Niet nu', 'Not now') : t('Overslaan', 'Skip')}
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function SummaryCard({
  icon,
  label,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  children: React.ReactNode;
}) {
  const roles = useRoles();
  return (
    <View style={[styles.summaryCard, { backgroundColor: roles.bgLift }]}>
      <View style={styles.summaryHead}>
        <Ionicons name={icon} size={18} color={roles.accent} />
        <Text style={[styles.summaryLabel, { color: roles.fgMuted }]}>{label}</Text>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 10, height: 40 },
  backBtn: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  scroll: { paddingHorizontal: 22, paddingTop: 20, paddingBottom: 40 },
  title: { fontFamily: fontFamily.displayBold, fontSize: 30, letterSpacing: -0.6, lineHeight: 34, marginBottom: 10, textAlign: 'center' },
  lead: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 23, marginBottom: 22, textAlign: 'center' },
  sectionLabel: {
    fontFamily: fontFamily.medium,
    fontSize: 11,
    letterSpacing: 0.55,
    textTransform: 'uppercase',
    marginTop: 26,
    marginBottom: 10,
    textAlign: 'center',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
  chip: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1 },
  chipLabel: { fontFamily: fontFamily.bold, fontSize: 15, letterSpacing: -0.2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' },
  list: { gap: 8 },
  artistGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 18, justifyContent: 'center' },
  artist: { width: '33.33%', alignItems: 'center', paddingHorizontal: 4 },
  avatarRing: { borderWidth: 2, borderRadius: 44, padding: 2 },
  avatar: { width: 76, height: 76, borderRadius: 38 },
  check: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistName: { fontFamily: fontFamily.bold, fontSize: 13, marginTop: 8, textAlign: 'center' },
  artistMeta: { fontFamily: fontFamily.body, fontSize: 12, marginTop: 2, textAlign: 'center' },
  pushCard: { borderRadius: 14, padding: 18, gap: 12, alignItems: 'center' },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  venueName: { fontFamily: fontFamily.bold, fontSize: 15, letterSpacing: -0.3, flex: 1, marginRight: 10 },
  venueMeta: { fontFamily: fontFamily.medium, fontSize: 13 },
  followingTag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  summaryCard: { borderRadius: 14, padding: 16, gap: 10, alignItems: 'center' },
  summaryHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  summaryLabel: { fontFamily: fontFamily.medium, fontSize: 11, letterSpacing: 0.55, textTransform: 'uppercase' },
  summaryValue: { fontFamily: fontFamily.bold, fontSize: 16, letterSpacing: -0.3, textAlign: 'center' },
  summaryMeta: { fontFamily: fontFamily.body, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  summaryChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' },
  summaryChip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999 },
  summaryChipLabel: { fontFamily: fontFamily.bold, fontSize: 14, letterSpacing: -0.2 },
  faces: { flexDirection: 'row' },
  face: { width: 40, height: 40, borderRadius: 20, borderWidth: 2 },
  pushText: { fontFamily: fontFamily.body, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  bottom: { paddingHorizontal: 22, paddingTop: 10, gap: 6 },
  primary: { paddingVertical: 15, borderRadius: 12, alignItems: 'center', justifyContent: 'center', minHeight: 50 },
  primaryLabel: { fontFamily: fontFamily.bold, fontSize: 16, letterSpacing: -0.3 },
  skip: { alignItems: 'center', paddingVertical: 10 },
  skipLabel: { fontFamily: fontFamily.medium, fontSize: 15 },
});
