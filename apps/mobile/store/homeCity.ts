import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { queryClient } from '@/lib/queryClient';

/**
 * Je eigen stad of steden: wat Avond, Nieuw, Voor jou en de suggesties
 * laten zien. Leeg = alle steden, zoals vóór de onboarding met stadkeuze
 * (bestaande gebruikers merken dus niets tot ze zelf kiezen).
 *
 * De keuze gaat als `?cities=` mee in lib/api.ts. Wisselen gooit de
 * query-cache weg, anders zie je tot de volgende refetch de oude stad.
 */
type HomeCityState = {
  cities: string[];
  setCities: (cities: string[]) => void;
  /** Het "Personaliseer je Andreas"-sheet is getoond, of niet meer
      nodig (onboarding gedaan, of je had al iets ingesteld). */
  personalizeOffered: boolean;
  markPersonalizeOffered: () => void;
};

export const useHomeCityStore = create<HomeCityState>()(
  persist(
    (set) => ({
      cities: [],
      personalizeOffered: false,
      markPersonalizeOffered: () => set({ personalizeOffered: true }),
      setCities: (cities) => {
        set({ cities });
        void queryClient.invalidateQueries();
      },
    }),
    { name: 'andreas:home-city.v1', storage: createJSONStorage(() => AsyncStorage) }
  )
);

export const useHomeCities = () => useHomeCityStore((s) => s.cities);

/** De steden die je in de onboarding en in Meer kiest. Amsterdam neemt
    de randgemeenten mee: een zaal in Amstelveen of Zaandam hoort voor
    iemand uit Amsterdam gewoon bij de stad. */
export const HOME_CITY_OPTIONS: { key: string; label: string; cities: string[] }[] = [
  { key: 'amsterdam', label: 'Amsterdam', cities: ['amsterdam', 'amstelveen', 'diemen', 'zaandam'] },
  { key: 'haarlem', label: 'Haarlem', cities: ['haarlem'] },
  { key: 'utrecht', label: 'Utrecht', cities: ['utrecht'] },
  { key: 'rotterdam', label: 'Rotterdam', cities: ['rotterdam'] },
  { key: 'den-haag', label: 'Den Haag', cities: ['den-haag'] },
  { key: 'eindhoven', label: 'Eindhoven', cities: ['eindhoven'] },
  { key: 'tilburg', label: 'Tilburg', cities: ['tilburg'] },
  { key: 'nijmegen', label: 'Nijmegen', cities: ['nijmegen'] },
  { key: 'groningen', label: 'Groningen', cities: ['groningen'] },
  { key: 'antwerpen', label: 'Antwerpen', cities: ['antwerpen'] },
];

/** Gekozen opties (keys) → de stadwaarden voor de API. */
export const citiesForOptions = (keys: string[]) =>
  HOME_CITY_OPTIONS.filter((o) => keys.includes(o.key)).flatMap((o) => o.cities);

/** Stadwaarden → welke opties aan staan (voor de chips). */
export const optionsForCities = (cities: string[]) =>
  HOME_CITY_OPTIONS.filter((o) => o.cities.some((c) => cities.includes(c))).map((o) => o.key);

/** Voor lib/api.ts: zet `cities` op de query als er een keuze is. */
export function addHomeCities(params: URLSearchParams) {
  const { cities } = useHomeCityStore.getState();
  if (cities.length > 0) params.set('cities', cities.join(','));
}
