import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SpinningCross } from '@/components/SpinningCross';
import { fontFamily, palette } from '@/theme/tokens';

export type ViewerPage = {
  uri: string;
  width: number | null;
  height: number | null;
};

/** Waar iemand op inzoomde, en op wat voor pagina. */
type PageFocus = { x: number; y: number; aspect: number } | null;

/** Lijkt deze pagina genoeg op die waar de zoom vandaan komt? We kunnen
    niet zien wat er staat, dus we vergelijken de vorm. Twee procent speling
    voor een render die net iets anders uitpakt. */
function sameShape(page: ViewerPage, focus: PageFocus): boolean {
  if (!focus || !page.width || !page.height) return false;
  const aspect = page.width / page.height;
  return Math.abs(aspect - focus.aspect) / focus.aspect < 0.02;
}

const MAX_ZOOM = 5;

/** Hoe ver één tik inzoomt. Drie is genoeg om een QR van een A4 het halve
    scherm te laten vullen, en weinig genoeg om te zien wat eromheen zit. */
const TAP_ZOOM = 3;

/**
 * Volledig-scherm beeldweergave voor de gedeelde afbeelding/PDF op
 * `/import` en voor je bewaarde ticket.
 *
 * **Eén pagina per scherm, naast elkaar.** Ze stonden eerst onder elkaar
 * in één lange scroll, en dat vocht met alles: verticaal slepen was zowel
 * "volgende pagina" als "verschuif het beeld", en na inzoomen wist niemand
 * meer waar hij was. Nu veeg je opzij voor de volgende pagina en is
 * verticaal vrij voor de pagina zelf. Bij meer dan één pagina staan de
 * nummers onderaan; daarmee spring je direct naar het tweede kaartje.
 *
 * **De zoom reist mee naar een kaartje dat er hetzelfde uitziet.** Twee
 * tickets uit dezelfde bestelling hebben hun code op dezelfde plek: zoom
 * je in op de code van het eerste, dan staat die van het tweede na een
 * veeg meteen goed — scannen, vegen, scannen. Bij een pagina van een
 * ander formaat (de voorwaarden achterop, een lidmaatschapsvel) klopt die
 * aanname niet en begint hij weer bij het hele vel. Zelfde verhouding is
 * onze maat voor "hetzelfde kaartje"; wat er stáát kunnen we niet
 * vergelijken zonder de pixels te lezen.
 *
 * **Tikken zoomt in op wat je aanwijst.** Op een kaartje staat de echte
 * informatie in één hoek — de code die de scanner moet lezen — en die
 * zoek je niet met twee vingers terwijl er een rij achter je staat. Eén
 * tik erop en hij vult het scherm, nog een tik en je ziet het hele
 * kaartje weer.
 *
 * **Knijpen: één implementatie, op beide platforms.** Eerst zoomde iOS
 * met de native ScrollView (`maximumZoomScale`). Die zoom zat in de
 * native view en niet in onze state, en views komen uit een pool: een
 * vorig kaartje bracht z'n zoom mee, en na vier pogingen tot resetten
 * bleef dat gebeuren. Nu is het pinch + pan + tik op gesture-handler, met
 * de stand in shared values die bij elke mount op 1 beginnen, en nooit
 * voorbij de rand van het vel.
 *
 * Sluiten gaat via de kruisknop en niet via een tik op de achtergrond: bij
 * ingezoomd beeld is elke tik ook het begin van een sleep.
 *
 * `background` bepaalt het vlak achter de pagina's. Zwart is de default en
 * blijft dat voor je bewaarde ticket — een gescande code leest beter op een
 * donkere ondergrond. Kijk je alleen naar wat je deelde, dan is er niets te
 * scannen en geef je 'm de kleur van de modus waar je in zit.
 */
export function ZoomableImages({
  pages,
  onClose,
  background = '#000000',
}: {
  pages: ViewerPage[];
  onClose?: () => void;
  background?: string;
}) {
  // Het vlak dat we echt krijgen, niet het hele scherm. Op schermhoogte
  // gemaakte pagina's steken onder de viewer uit: je ticket plakt dan aan
  // de onderkant en de bovenkant valt weg.
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { width, height } = box;
  const insets = useSafeAreaInsets();
  const pager = useRef<ScrollView>(null);
  const [current, setCurrent] = useState(0);
  // Waar je op inzoomde, in de coördinaten van een pagina, plus de
  // verhouding van de pagina waar het op sloeg.
  const [focus, setFocus] = useState<PageFocus>(null);
  // Het bladeren staat uit zodra je inzoomt: anders betekent dezelfde
  // veeg twee dingen, en schoof een beetje verschuiven je half naar het
  // volgende kaartje. Ingezoomd wissel je met de nummers onderaan.
  const [zoomed, setZoomed] = useState(false);

  // Ander document, andere uitsnede. Zonder dit houdt een viewer die
  // opnieuw opengaat de zoom van de vorige keer vast en land je op een
  // stukje papier zonder te weten waar je bent.
  const document = pages.map((p) => p.uri).join('|');
  useEffect(() => {
    setFocus(null);
    setReady(0);
  }, [document]);

  // Hoeveel pagina's hebben zichzelf goed gezet. Pas als ze er allemaal
  // zijn, laten we het zien. Anders zie je een halve tel een kaartje dat
  // nog moet inschuiven — of, erger, eentje die scheef blijft staan.
  const [ready, setReady] = useState(0);
  const onPageReady = useCallback(() => setReady((n) => n + 1), []);
  const settled = width > 0 && ready >= pages.length;

  return (
    <View
      style={[styles.root, { backgroundColor: background }]}
      onLayout={(e) => setBox(e.nativeEvent.layout)}
    >
      {/* Niet unmounten maar onzichtbaar: de pagina's moeten juist
          renderen en zichzelf zetten terwijl jij naar de spinner kijkt. */}
      <View style={[StyleSheet.absoluteFill, settled ? null : styles.hidden]}>
      {width > 0 ? (
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        scrollEnabled={pages.length > 1 && !zoomed}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(e) =>
          setCurrent(Math.round(e.nativeEvent.contentOffset.x / width))
        }
      >
        {pages.map((page, index) => (
          <ZoomablePage
            key={page.uri}
            page={page}
            width={width}
            height={height}
            active={index === current}
            focus={sameShape(page, focus) ? focus : null}
            onFocus={setFocus}
            onZoom={setZoomed}
            onReady={onPageReady}
          />
        ))}
      </ScrollView>
      ) : null}
      </View>

      {settled ? null : (
        <View style={styles.waiting} pointerEvents="none">
          <SpinningCross size={24} color={palette.paper3} />
        </View>
      )}

      {settled && pages.length > 1 ? (
        <View style={[styles.pages, { bottom: insets.bottom + 16 }]}>
          {pages.map((page, index) => (
            <Pressable
              key={page.uri}
              onPress={() => {
                pager.current?.scrollTo({ x: index * width, animated: true });
                setCurrent(index);
              }}
              style={[styles.page, index === current ? styles.pageOn : null]}
            >
              <Text
                style={[
                  styles.pageNum,
                  index === current ? styles.pageNumOn : null,
                ]}
              >
                {index + 1}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {onClose ? (
        <Pressable
          onPress={onClose}
          hitSlop={10}
          style={[styles.close, { top: insets.top + 8 }]}
        >
          <Ionicons name="close" size={22} color={palette.paper3} />
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * Eén pagina, met z'n eigen zoom.
 *
 * Dat "eigen" doet het werk: de inhoud is precies één scherm groot, dus
 * het punt waar je tikt en het vlak waarin je zoomt zijn hetzelfde
 * coördinatenstelsel. In de vorige opzet — alle pagina's in één lange
 * scroll — moest de scrollstand erbij en sprong je ticket het beeld uit.
 */
function ZoomablePage({
  page,
  width,
  height,
  focus,
  active,
  onFocus,
  onZoom,
  onReady,
}: {
  page: ViewerPage;
  width: number;
  height: number;
  /** De zoom van een pagina die er hetzelfde uitziet, of niets. */
  focus: PageFocus;
  /** De pagina die nu in beeld is. Alleen die bepaalt of de pager op slot
      zit; een ingezoomd kaartje ernaast mag je niet vastzetten. */
  active: boolean;
  onFocus: (focus: PageFocus) => void;
  onZoom: (zoomed: boolean) => void;
  /** Deze pagina staat goed. Tot dat van álle pagina's binnen is toont de
      viewer een spinner: liever een tel wachten dan een kaartje dat
      scheef staat op het moment dat je 'm nodig hebt. */
  onReady: () => void;
}) {
  const applied = useRef<PageFocus>(focus);

  // Alle zoom zit hier, in shared values die bij elke mount op 1 beginnen.
  // Niet meer in de native scrollview: die kwam uit de hergebruik-pool met
  // de zoom van een vorig kaartje, en geen reset kreeg dat betrouwbaar weg.
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const start = useSharedValue({ s: 1, x: 0, y: 0, fx: 0, fy: 0 });
  const panStart = useSharedValue({ x: 0, y: 0 });

  const activeRef = useRef(active);
  activeRef.current = active;
  const report = (zoomed: boolean) => {
    if (activeRef.current) onZoom(zoomed);
  };
  // Kom je op deze pagina, dan zegt hij zelf hoe hij erbij staat.
  useEffect(() => {
    if (active) onZoom(scale.value > 1.02);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const set = (s: number, x: number, y: number, animated: boolean) => {
    const to = (v: number) => (animated ? withTiming(v) : v);
    scale.value = to(s);
    tx.value = to(clamp(x, s, width));
    ty.value = to(clamp(y, s, height));
    report(s > 1.02);
  };

  const showWhole = (animated = true) => set(1, 0, 0, animated);

  // De verschuiving die het punt onder je vinger naar het midden brengt:
  // de afstand tot het midden, maal de schaal, de andere kant op.
  const showPoint = (x: number, y: number, animated = true) =>
    set(TAP_ZOOM, -(x - width / 2) * TAP_ZOOM, -(y - height / 2) * TAP_ZOOM, animated);

  /**
   * Eén tik: inzoomen op het punt waar je tikte, of terug naar de hele
   * pagina als je al ingezoomd zat. Wat je koos gaat naar boven, zodat een
   * kaartje dat er hetzelfde uitziet dezelfde uitsnede krijgt.
   *
   * Bewust een gewone `Pressable` en geen tik-gebaar van gesture-handler:
   * die vuurde binnen een ScrollView op iOS niet. `locationX/Y` komen
   * binnen in de coördinaten van de pagina zelf.
   */
  const tapAt = (x: number, y: number) => {
    if (scale.value > 1.02) {
      showWhole();
      applied.current = null;
      onFocus(null);
      return;
    }
    showPoint(x, y);
    const next = {
      x,
      y,
      aspect: page.width && page.height ? page.width / page.height : 1,
    };
    applied.current = next;
    onFocus(next);
  };

  // De uitsnede van een pagina die er hetzelfde uitziet overnemen — of
  // terug naar het hele vel als er niets (meer) gekozen is. `applied`
  // houdt bij wat deze pagina al toont, zodat de pagina waar de tik
  // vandaan kwam niet nog een keer animeert.
  useEffect(() => {
    if (focus === applied.current) return;
    applied.current = focus;
    if (focus) showPoint(focus.x, focus.y);
    else showWhole();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Een zoom hoort bij de maat waarin hij gezet is. Verandert het vlak
  // (sheet-inset, paginabalk), dan opnieuw zetten.
  const laidOut = useRef('');
  const onPageLayout = () => {
    const size = width + 'x' + height;
    if (laidOut.current === size) return;
    const first = laidOut.current === '';
    laidOut.current = size;
    if (focus) showPoint(focus.x, focus.y, false);
    else showWhole(false);
    if (first) onReady();
  };

  // Knijpen rond je vingers, niet rond het midden: het punt tussen je
  // vingers blijft liggen waar het lag, en schuiven met twee vingers
  // schuift mee. Nooit verder dan de rand van het vel.
  const pinch = Gesture.Pinch()
    .onStart((e) => {
      start.value = {
        s: scale.value,
        x: tx.value,
        y: ty.value,
        fx: e.focalX,
        fy: e.focalY,
      };
    })
    .onUpdate((e) => {
      const b = start.value;
      const s = Math.min(MAX_ZOOM, Math.max(1, b.s * e.scale));
      const k = s / b.s;
      scale.value = s;
      tx.value = clamp(e.focalX - width / 2 - k * (b.fx - width / 2 - b.x), s, width);
      ty.value = clamp(e.focalY - height / 2 - k * (b.fy - height / 2 - b.y), s, height);
    })
    .onEnd(() => {
      if (scale.value <= 1.02) {
        scale.value = withTiming(1);
        tx.value = withTiming(0);
        ty.value = withTiming(0);
      }
      runOnJS(report)(scale.value > 1.02);
    });

  // Schuiven met één vinger, alleen als je ingezoomd bent. Uitgezoomd
  // laat hij los voordat hij begint, zodat de pager je veeg krijgt.
  const pan = Gesture.Pan()
    .maxPointers(1)
    .manualActivation(true)
    .onTouchesMove((_e, state) => {
      if (scale.value > 1.02) state.activate();
      else state.fail();
    })
    .onStart(() => {
      panStart.value = { x: tx.value, y: ty.value };
    })
    .onUpdate((e) => {
      tx.value = clamp(panStart.value.x + e.translationX, scale.value, width);
      ty.value = clamp(panStart.value.y + e.translationY, scale.value, height);
    });

  const zoomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    // Knippen op de pagina zelf: een ingezoomd vel is groter dan z'n
    // plek in de pager en lag anders over het volgende kaartje heen.
    // De gebaren op dit vaste vlak, niet op het geschaalde vel: dan
    // komen de vingerposities binnen in schermcoördinaten.
    <GestureDetector gesture={Gesture.Simultaneous(pinch, pan)}>
      <View style={{ width, height, overflow: 'hidden' }}>
        <Animated.View style={[{ width, height }, zoomStyle]}>
          <Pressable
            onPress={(e) =>
              tapAt(e.nativeEvent.locationX, e.nativeEvent.locationY)
            }
            onLayout={onPageLayout}
            style={{ width, height }}
          >
            <Image
              source={{ uri: page.uri }}
              style={{ width, height }}
              contentFit="contain"
            />
          </Pressable>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Hoe ver een vel op schaal `s` mag schuiven voordat er naast het papier
    niets meer te zien is. */
function clamp(v: number, s: number, size: number) {
  'worklet';
  const max = ((s - 1) * size) / 2;
  return Math.min(max, Math.max(-max, v));
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Opacity, geen display: de pagina's moeten hun layout krijgen — daar
  // hangt de hele zet-jezelf-goed-stap aan.
  hidden: { opacity: 0 },
  waiting: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  close: {
    position: 'absolute',
    right: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    // Donker en dekkend: een ticket of poster is meestal wit, en een
    // lichte knop met lichte rand verdween daar volledig in.
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  // De nummers van je kaartjes, in één donkere balk. Die balk is geen
  // versiering: hieronder ligt wit papier, en een lichte knop op wit is
  // geen knop. Ingezoomd ligt hij over je ticket heen, dus hij moet ook
  // dán leesbaar zijn.
  pages: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 2,
    padding: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.82)',
  },
  page: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageOn: { backgroundColor: palette.paper3 },
  pageNum: {
    fontFamily: fontFamily.bold,
    fontSize: 16,
    color: 'rgba(242,242,239,0.9)',
  },
  pageNumOn: { color: palette.noir },
});
