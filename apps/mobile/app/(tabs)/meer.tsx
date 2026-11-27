/**
 * "Meer" — alles wat eerder als knoppenrij op de homepage stond.
 *
 * De homepage was een stapel ingangen bovenop de rails: vier grote
 * banners plus zeven kleine icoonknopjes, allemaal boven de eigenlijke
 * programmering. Die ingangen zijn hier naartoe verhuisd zodat Vandaag
 * weer over vanavond gaat en niet over navigatie.
 *
 * Drie groepen, in volgorde van hoe vaak je ze nodig hebt:
 *   1. Doen — Vraag Andreas, wat is er nieuw, wat raden we aan.
 *   2. Vrienden.
 *   3. Bladeren per soort — live, theater, clubs, film, kaart, venues.
 */
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppHeader, HEADER_HEIGHT } from '@/components/AppHeader';
import { useSession } from '@/lib/authClient';
import { softTap } from '@/lib/haptics';
import { useT } from '@/lib/i18n';
import {
  useFriendRequestCount,
  useInviteActionCount,
  useNewArrivalsSince,
} from '@/lib/queries';
import { HOME_CITY_OPTIONS, optionsForCities, useHomeCities } from '@/store/homeCity';
import { useNewFilters } from '@/store/newFilters';
import { useMode, useRoles } from '@/store/mode';
import { useNewBadgeSince } from '@/store/sessionTimestamps';
import { fontFamily } from '@/theme/tokens';

type Entry = {
  key: string;
  icon: ReactNode;
  label: string;
  badge?: number;
  onPress: () => void;
};

export default function MeerScreen() {
  const roles = useRoles();
  const insets = useSafeAreaInsets();
  const t = useT();

  // Dezelfde teller als op Vandaag: hoeveel staat er klaar om te
  // beoordelen, ná jouw baan-voorkeur.
  const { data: session } = useSession();
  const since = useNewBadgeSince();
  const activeLanes = useNewFilters((s) => s.activeLanes);
  const { data: arrivals } = useNewArrivalsSince(since, {
    enabled: Boolean(session?.user?.id),
    lanes: activeLanes,
  });
  const newCount = arrivals?.total ?? 0;

  const friendRequestCount = useFriendRequestCount(Boolean(session?.user?.id));
  const inviteCount = useInviteActionCount(Boolean(session?.user?.id));

  const go = (path: string) => () => {
    softTap();
    router.push(path as never);
  };

  const doen: Entry[] = [
    {
      // Sinds /going over jouw eigen "ik ga" gaat en niet meer over
      // vrienden, hoort 'ie hier en niet in de vrienden-groep.
      key: 'going',
      icon: <Ionicons name="checkmark-circle-outline" size={22} color={roles.accent} />,
      label: t('Waar je heen gaat', "Where you're going"),
      onPress: go('/going'),
    },
    {
      key: 'new',
      icon: <Ionicons name="flash-outline" size={22} color={roles.accent} />,
      label: t('Nieuw binnengekomen', 'New in Andreas'),
      badge: newCount,
      onPress: go('/new'),
    },
    {
      // Een poster in de stad kan je niet delen — je staat ervoor. Hier,
      // en niet op de hero: dit doe je een paar keer per maand.
      key: 'scan',
      icon: <Ionicons name="scan-outline" size={22} color={roles.accent} />,
      label: t('Scan een poster', 'Scan a poster'),
      onPress: go('/scan'),
    },
    {
      // Na de avond verdwijnt het event uit je plannen en was je kaartje
      // onbereikbaar — tonen kon niet meer, weggooien ook niet.
      key: 'tickets',
      icon: <Ionicons name="ticket-outline" size={22} color={roles.accent} />,
      label: t('Je kaartjes', 'Your tickets'),
      onPress: go('/tickets'),
    },
    {
      // Volgen is een abonnement op nieuws, dus het hoort bij je eigen
      // spullen en niet bij je vrienden.
      key: 'artiesten',
      icon: (
        <Ionicons name="musical-notes-outline" size={22} color={roles.accent} />
      ),
      label: t('Artiesten die je volgt', 'Artists you follow'),
      onPress: go('/artiesten'),
    },
    {
      // Hun komende avonden, als eigen ingang (ook de rail op Vandaag).
      key: 'komt-eraan',
      icon: <Ionicons name="calendar-outline" size={22} color={roles.accent} />,
      label: t('Komt eraan van je artiesten', 'Coming up from your artists'),
      onPress: go('/komt-eraan'),
    },
    {
      // Naast de artiesten: allebei een abonnement op nieuws. De regels
      // die je via Claude zet staan hier ook, om te pauzeren of weg te doen.
      key: 'meldingen',
      icon: <Ionicons name="notifications-outline" size={22} color={roles.accent} />,
      label: t('Meldingen', 'Alerts'),
      onPress: go('/meldingen'),
    },
  ];

  // Volgorde: eerst de mensen, dan wat ze je vragen, dan wat jullie leuk
  // vinden. Uitnodigingen stonden als derde kopje op /social — één scherm
  // met vier soorten rijen terwijl je er maar één ding komt doen.
  // Het bovenste blok werd te lang: splitsen in je eigen agenda (waar je
  // heen gaat, je kaartjes, iets toevoegen) en wat er voor jou binnenkomt
  // (nieuw, artiesten, meldingen).
  const AGENDA_KEYS = ['going', 'tickets', 'scan'];
  const agenda = doen.filter((e) => AGENDA_KEYS.includes(e.key));
  const voorJou = doen.filter((e) => !AGENDA_KEYS.includes(e.key));

  const vrienden: Entry[] = [
    {
      key: 'social',
      icon: <Ionicons name="people-outline" size={22} color={roles.accent} />,
      label: t('Vrienden', 'Friends'),
      badge: friendRequestCount,
      onPress: go('/social'),
    },
    {
      key: 'uitnodigingen',
      icon: <Ionicons name="mail-outline" size={22} color={roles.accent} />,
      label: t('Uitnodigingen', 'Invitations'),
      badge: inviteCount,
      onPress: go('/uitnodigingen'),
    },
    {
      // Was "Voor jou" (aanbevelingen), daarna "Jij & vrienden". Het is
      // wat jullie hebben gered, dus: favorieten.
      key: 'samen',
      icon: <Ionicons name="heart-outline" size={22} color={roles.accent} />,
      label: t('Favorieten', 'Favourites'),
      onPress: go('/samen'),
    },
  ];

  // Volgorde is Diederiks prioriteit, niet alfabetisch of per
  // datavolume: live en theater eerst, film verderop. Films zijn de
  // grootste categorie in aantal, maar dat is precies waarom ze niet
  // bovenaan hoeven.
  const bladeren: Entry[] = [
    {
      key: 'live',
      icon: (
        <Ionicons name="musical-notes-outline" size={22} color={roles.accent} />
      ),
      label: t('Live muziek', 'Live music'),
      onPress: go('/live'),
    },
    {
      key: 'theater',
      icon: (
        <MaterialCommunityIcons name="drama-masks" size={22} color={roles.accent} />
      ),
      label: t('Theater', 'Theatre'),
      onPress: go('/theater'),
    },
    {
      key: 'clubs',
      icon: <Ionicons name="disc-outline" size={22} color={roles.accent} />,
      label: t('Clubs', 'Clubs'),
      onPress: go('/clubs'),
    },
    {
      key: 'films',
      icon: <Ionicons name="film-outline" size={22} color={roles.accent} />,
      label: t('Films', 'Films'),
      onPress: go('/films'),
    },
    {
      key: 'musea',
      icon: <Ionicons name="image-outline" size={22} color={roles.accent} />,
      label: t('Musea', 'Museums'),
      onPress: go('/musea'),
    },
    {
      key: 'kaart',
      icon: <Ionicons name="map-outline" size={22} color={roles.accent} />,
      label: t('Kaart', 'Map'),
      onPress: go('/kaart'),
    },
    {
      key: 'venues',
      icon: <Ionicons name="business-outline" size={22} color={roles.accent} />,
      label: t('Venues', 'Venues'),
      onPress: go('/venues'),
    },
  ];

  const cityKeys = optionsForCities(useHomeCities());
  const cityLabel = cityKeys.length
    ? HOME_CITY_OPTIONS.filter((o) => cityKeys.includes(o.key)).map((o) => o.label).join(', ')
    : t('alle steden', 'all cities');
  const instellingen: Entry[] = [
    {
      key: 'stad',
      icon: <Ionicons name="location-outline" size={22} color={roles.accent} />,
      label: t(`Jouw stad · ${cityLabel}`, `Your city · ${cityLabel}`),
      onPress: go('/stad'),
    },
    {
      key: 'onboarding',
      icon: <Ionicons name="sparkles-outline" size={22} color={roles.accent} />,
      label: t('Onboarding opnieuw doorlopen', 'Redo onboarding'),
      onPress: go('/onboarding'),
    },
  ];

  return (
    <View style={[styles.root, { backgroundColor: roles.bg }]}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + HEADER_HEIGHT,
          paddingBottom: insets.bottom + 96,
        }}
        showsVerticalScrollIndicator={false}
      >
        <Group entries={agenda} />
        <Group entries={voorJou} label={t('Voor jou', 'For you')} />
        <Group entries={vrienden} label={t('Vrienden', 'Friends')} />
        <Group entries={bladeren} label={t('Bladeren', 'Browse')} />
        <Group entries={instellingen} label={t('Instellingen', 'Settings')} />
      </ScrollView>
      <AppHeader title={t('Meer', 'More')} />
    </View>
  );
}

function Group({ entries, label }: { entries: Entry[]; label?: string }) {
  const roles = useRoles();
  const isNacht = useMode() === 'nacht';
  return (
    <View style={styles.groupWrap}>
      {label && (
        <Text style={[styles.groupLabel, { color: roles.fgMuted }]}>
          {label}
        </Text>
      )}
      {/* Op de donkere canvas is een lichter vlak de enige manier om een
          kaart te laten zien; op wit werkt dat averechts — dan wordt de
          hele pagina grijs. Daar volstaat een rand. */}
      <View
        style={[
          styles.group,
          isNacht
            ? { backgroundColor: roles.bgLift }
            : { borderWidth: StyleSheet.hairlineWidth, borderColor: roles.bgChip },
        ]}
      >
        {entries.map((e, i) => (
          <Row key={e.key} entry={e} last={i === entries.length - 1} />
        ))}
      </View>
    </View>
  );
}

function Row({ entry, last }: { entry: Entry; last: boolean }) {
  const roles = useRoles();
  return (
    <Pressable
      onPress={entry.onPress}
      style={[
        styles.row,
        !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: roles.bgChip },
      ]}
    >
      <View style={styles.rowIcon}>{entry.icon}</View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowLabel, { color: roles.fg }]}>{entry.label}</Text>
      </View>
      {entry.badge ? (
        <View style={[styles.badge, { backgroundColor: roles.accent }]}>
          <Text style={[styles.badgeText, { color: roles.onAccent }]}>
            {entry.badge > 99 ? '99+' : entry.badge}
          </Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={roles.fgPlaceholder} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  groupWrap: { paddingHorizontal: 22, paddingTop: 14 },
  groupLabel: {
    fontFamily: fontFamily.mono,
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    paddingBottom: 8,
    paddingLeft: 2,
  },
  group: { borderRadius: 18, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowIcon: { width: 24, alignItems: 'center' },
  rowBody: { flex: 1, gap: 2 },
  rowLabel: {
    fontFamily: fontFamily.displayBold,
    fontSize: 16,
    letterSpacing: -0.3,
  },
  rowHint: { fontFamily: fontFamily.body, fontSize: 13 },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 999,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fontFamily.medium, fontSize: 12 },
});
