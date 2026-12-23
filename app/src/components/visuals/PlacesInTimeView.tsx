// "Places in time" (issue #67): the Graphs button of a place. One place
// (the root) with the places it was inside above it and the places inside
// it below, joined by lines labeled with each link's dates, for any date or
// for the years chosen. What it shows and where is store/placeChart.ts; the
// names and links in effect come from store/placeAsOf.ts, the same rules as
// the Places hierarchy's Years control.
//
// Drawn as one SVG with zoom and pan (d3-zoom, as the Evidence Board).
// "+" and "−" on a card's top and bottom edges show and hide what's above
// and below it; a click opens the place's details card (the same card as
// the other charts, ChartChrome.tsx); a double-click makes it the root.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActionIcon, Badge, Box, Button, Group, RangeSlider, Stack, Switch, Text, Tooltip } from "@mantine/core";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import type { GrampsDate } from "@gramps-connect/gramps-date";
import { formatHash, type VisualSubject } from "../../hash";
import { usePlaceOverlays } from "../../hooks/usePlaceOverlays";
import { useViewStore } from "../../hooks/useViewStore";
import { t } from "../../i18n/i18n";
import { typeName } from "../../store/board/view";
import { useDisplaySettings } from "../../store/displaySettings";
import { datedYears, inEffect, prepareAsOf, yearsSpan } from "../../store/placeAsOf";
import {
  MAX_INSIDE, PICTURE_H, chartIndex, changeYears, layoutChart, routeEdges, type ChartCard, type ChartLayout,
} from "../../store/placeChart";
import type { PlaceRecord } from "../../store/placeDisplay";
import { completePlaceIndex, formatDisplayDate, useDisplayFormatVersion } from "../../store/placeIndex";
import { PLACE_NODE_COLUMNS, placeNodeFromRow } from "../../store/placeNodes";
import { placeZoom } from "../../store/placeZoom";
import { getViewStore } from "../../store/registry";
import { PLACE_VIEW } from "../../store/views";
import { MAP_PIN_COLOR, usePlaceMapPicture } from "../MapPicture";
import { ChartDetailsCard, ChartStatus } from "./ChartChrome";
import { DownloadImageButton } from "./DownloadImageButton";
import { VisualFrame } from "./VisualFrame";

/** Zoomed out further than this, cards turn compact (one line). */
const COMPACT_BELOW = 0.42;
/** How far out showing new places may zoom to fit them. */
const REVEAL_MIN_K = 0.45;
/** How many more places inside a "more" card shows at a time. */
const MORE_STEP = 100;

const dateText = (dates: GrampsDate[]) => dates.map((d) => formatDisplayDate(d)).filter(Boolean).join(", ");
const placeType = (type: number | null) => (type !== null && type > 0 ? typeName({ value: type }, "PlaceType") : "");

export function PlacesInTimeView({ subject }: { subject: VisualSubject }) {
  const root = subject.handle;
  const formatVersion = useDisplayFormatVersion();
  const settings = useDisplaySettings();
  const snapshot = useViewStore(PLACE_VIEW.key);
  const store = getViewStore(PLACE_VIEW.key);

  // ---- the places, from the complete Places index (as the hierarchy)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const complete = useMemo(() => completePlaceIndex(), [formatVersion, snapshot.revision, snapshot.loadedCount]);
  const index = useMemo(() => {
    if (!complete) return null;
    const nodes = store.readColumns(PLACE_NODE_COLUMNS, { unfiltered: true }).map((r) => placeNodeFromRow(r, -1));
    return chartIndex(prepareAsOf(nodes, complete.places, settings.date.aboutRange));
  }, [complete, store, settings.date.aboutRange]);

  // ---- the time span: always on screen; off shows every link, with its
  // dates. Moving the slider (or ◀ ▶) turns it on.
  const thisYear = new Date().getFullYear();
  const yearBounds = useMemo((): [number, number] => {
    const dated = complete ? datedYears(complete.places.values()) : null;
    return dated ? [Math.min(dated[0], thisYear), Math.max(dated[1], thisYear)] : [thisYear - 200, thisYear];
  }, [complete, thisYear]);
  const [spanOn, setSpanOn] = useState(false);
  const [chosenSpan, setChosenSpan] = useState<[number, number] | null>(null);
  const [dragSpan, setDragSpan] = useState<[number, number] | null>(null);
  const defaultYear = Math.max(yearBounds[0], Math.min(1900, yearBounds[1]));
  const span: [number, number] = chosenSpan ?? [defaultYear, defaultYear];
  const years = spanOn ? span : null;
  const pickSpan = (v: [number, number]) => {
    setChosenSpan(v);
    setSpanOn(true);
  };
  const window = useMemo(() => (years ? yearsSpan(years[0], years[1]) : null), [years?.[0], years?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  const placeFormat = settings.place.formats[settings.place.active] ?? settings.place.formats[0];

  // ---- what's open, reset for each root
  const [hideUp, setHideUp] = useState<Set<string>>(new Set());
  const [showUp, setShowUp] = useState<Set<string>>(new Set());
  const [showDown, setShowDown] = useState<Set<string>>(() => new Set([root]));
  const [insideLimit, setInsideLimit] = useState<Map<string, number>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    setHideUp(new Set());
    setShowUp(new Set());
    setShowDown(new Set([root]));
    setInsideLimit(new Map());
    setSelected(null);
  }, [root]);

  const layout = useMemo<ChartLayout | null>(
    () =>
      index
        ? layoutChart(index, { root, window, lang: placeFormat.language, hideUp, showUp, showDown, insideLimit, compact })
        : null,
    [index, root, window, placeFormat.language, hideUp, showUp, showDown, insideLimit, compact],
  );
  const edges = useMemo(() => (layout ? routeEdges(layout, dateText) : []), [layout]);
  const ticks = useMemo(() => (index && layout ? changeYears(index, layout) : []), [index, layout]);

  // ---- zoom and pan
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const [view, setView] = useState<ZoomTransform>(zoomIdentity);
  const viewRef = useRef(view);
  viewRef.current = view;
  const hasSvg = !!layout?.cards.length;
  // A layout effect, so it's attached before the one below centres the root.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const z = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.15, 2.5])
      .filter((e: Event) => e.type === "wheel" || (!(e.target as Element).closest("[data-nozoom]") && !(e as MouseEvent).button))
      .on("zoom", (e: { transform: ZoomTransform }) => setView(e.transform))
      .on("end", (e: { transform: ZoomTransform }) => setCompact(e.transform.k < COMPACT_BELOW));
    select(svg).call(z).on("dblclick.zoom", null);
    zoomRef.current = z;
    return () => {
      select(svg).on(".zoom", null);
    };
  }, [hasSvg]);
  const setTransform = useCallback((t: ZoomTransform, duration = 0) => {
    const svg = svgRef.current;
    const z = zoomRef.current;
    if (!svg || !z) return;
    if (duration) select(svg).transition().duration(duration).call(z.transform, t);
    else select(svg).call(z.transform, t);
  }, []);
  const centerOn = useCallback((cx: number, cy: number, k: number, duration = 0) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    setTransform(zoomIdentity.translate(r.width / 2 - cx * k, r.height * 0.55 - cy * k).scale(k), duration);
  }, [setTransform]);

  // Keep the root where it was on screen when the layout changes (a card
  // shown or hidden, other years, compact cards); a new root is centred.
  // After a + or a "more" card, then move (zooming out a little if need be)
  // so the places it brought in are on screen.
  const anchor = useRef<{ root: string; x: number; y: number } | null>(null);
  const shownBefore = useRef<Set<string>>(new Set());
  const reveal = useRef<{ key: string; dir: "up" | "down" } | null>(null);
  useLayoutEffect(() => {
    const card = layout?.byKey.get(root);
    if (!layout || !card) return;
    const cx = card.x + card.w / 2;
    const cy = card.y + card.h / 2;
    const before = anchor.current;
    anchor.current = { root, x: cx, y: cy };
    const was = shownBefore.current;
    shownBefore.current = new Set(layout.cards.map((c) => c.key));
    const asked = reveal.current;
    reveal.current = null;
    let v = viewRef.current;
    const k = v.k;
    if (!before || before.root !== root) {
      centerOn(cx, cy, before ? Math.max(k, 0.8) : 0.9, before ? 350 : 0);
      return;
    }
    if (before.x !== cx || before.y !== cy) {
      v = zoomIdentity.translate(v.x - (cx - before.x) * k, v.y - (cy - before.y) * k).scale(k);
      setTransform(v);
    }
    const added = layout.cards.filter((c) => !was.has(c.key));
    // The card clicked (a "more" card that's gone: the first new place).
    const from = asked && (layout.byKey.get(asked.key) ?? added[0]);
    const r = svgRef.current?.getBoundingClientRect();
    if (!asked || !from || !added.length || !r) return;
    const box = [from, ...added].reduce(
      (b, c) => ({ x0: Math.min(b.x0, c.x), y0: Math.min(b.y0, c.y), x1: Math.max(b.x1, c.x + c.w), y1: Math.max(b.y1, c.y + c.h) }),
      { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
    );
    const m = 40;
    const fit = Math.min((r.width - 2 * m) / (box.x1 - box.x0), (r.height - 2 * m) / (box.y1 - box.y0));
    const k2 = Math.max(Math.min(k, fit), Math.min(k, REVEAL_MIN_K));
    // Each way: if it fits, move it just enough to be inside; if not, keep
    // the card that was clicked on screen and show as much as fits.
    const place = (lo: number, hi: number, size: number, at: number, keepLo: boolean) => {
      const a = lo * k2 + at;
      const b = hi * k2 + at;
      if (b - a <= size - 2 * m) return a < m ? at + m - a : b > size - m ? at - (b - (size - m)) : at;
      return keepLo ? at + m - a : at - (b - (size - m));
    };
    // Keep the zoom point steady: the view's middle stays put as k changes.
    const tx = r.width / 2 - ((r.width / 2 - v.x) / k) * k2;
    const ty = r.height / 2 - ((r.height / 2 - v.y) / k) * k2;
    const fx = (from.x + from.w / 2) * k2;
    const nx = box.x1 - box.x0 > (r.width - 2 * m) / k2 ? r.width / 2 - fx : place(box.x0, box.x1, r.width, tx, true);
    const ny = place(box.y0, box.y1, r.height, ty, asked.dir === "down");
    if (nx !== v.x || ny !== v.y || k2 !== k) setTransform(zoomIdentity.translate(nx, ny).scale(k2), 400);
  }, [layout, root, centerOn, setTransform]);

  // ---- actions
  const makeRoot = (handle: string) => {
    window_location(formatHash({ viewKey: "tree", subject: { type: "place", handle } }));
  };
  const toggle = (card: ChartCard, dir: "up" | "down") => {
    const h = card.handle;
    const flip = (set: Set<string>, on: boolean) => {
      const next = new Set(set);
      if (on) next.add(h);
      else next.delete(h);
      return next;
    };
    reveal.current = { key: card.key, dir };
    if (dir === "down") setShowDown((s) => flip(s, card.down === "+"));
    else if (card.kind === "down") setShowUp((s) => flip(s, card.up === "+"));
    else setHideUp((s) => flip(s, card.up === "−"));
  };
  const showMore = (card: ChartCard) => {
    reveal.current = { key: card.key, dir: "down" };
    setInsideLimit((m) => new Map(m).set(card.handle, (m.get(card.handle) ?? MAX_INSIDE) + MORE_STEP));
  };

  // ◀ ▶: the previous or next year something shown here changes.
  const step = (dir: -1 | 1) => {
    const at = dir < 0 ? span[0] : span[1];
    const y = dir < 0 ? [...ticks].reverse().find((v) => v < at) : ticks.find((v) => v > at);
    if (y !== undefined) pickSpan([y, y]);
  };
  const shownSpan = dragSpan ?? span;
  const spanText = shownSpan[0] === shownSpan[1] ? String(shownSpan[0]) : `${shownSpan[0]}–${shownSpan[1]}`;
  const yearsText = spanOn ? spanText : "";

  const rootCard = layout?.byKey.get(root);
  const notFound = !!index && !rootCard;
  const shownCount = layout ? layout.cards.filter((c) => c.kind !== "more").length : 0;

  return (
    <VisualFrame
      title={t("Graphs")}
      scope={rootCard ? <Text size="xs" c="dimmed">{t("Places in time")}: {rootCard.name}</Text> : undefined}
      loading={!index}
      loadingText={t("Loading places…")}
      error={null}
      empty={notFound ? <Text size="sm" c="dimmed" ta="center">{t("This place isn't in the tree.")}</Text> : undefined}
      toolbar={
        <Group gap="md" wrap="nowrap" style={{ flex: 1 }}>
          <Switch size="xs" label={t("Select time span")} checked={spanOn} onChange={(e) => setSpanOn(e.currentTarget.checked)} />
          <Tooltip label={t("Previous change")} withArrow>
            <ActionIcon variant="default" size="sm" onClick={() => step(-1)} aria-label={t("Previous change")}>◀</ActionIcon>
          </Tooltip>
          <Box style={{ flex: 1, minWidth: 160, opacity: spanOn ? 1 : 0.5 }}>
            <RangeSlider
              size="xs"
              min={yearBounds[0]}
              max={yearBounds[1]}
              minRange={0}
              value={shownSpan}
              onChange={setDragSpan}
              onChangeEnd={(v) => {
                setDragSpan(null);
                pickSpan(v);
              }}
              label={null}
              marks={ticks.filter((y) => y >= yearBounds[0] && y <= yearBounds[1]).map((value) => ({ value }))}
              aria-label={t("Time span")}
            />
          </Box>
          <Tooltip label={t("Next change")} withArrow>
            <ActionIcon variant="default" size="sm" onClick={() => step(1)} aria-label={t("Next change")}>▶</ActionIcon>
          </Tooltip>
          <Text size="xs" fw={600} c={spanOn ? undefined : "dimmed"} style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", minWidth: "6.5em" }}>
            {spanOn ? spanText : t("Any date")}
          </Text>
        </Group>
      }
      status={
        <ChartStatus
          hint={t("{count} places · drag to pan · scroll to zoom · click a place for details · double-click to make it the root · + shows more, − hides").replace("{count}", String(shownCount))}
        >
          <DownloadImageButton
            getSvg={() => svgRef.current}
            filename={`places-in-time-${(rootCard?.name ?? "chart").replace(/[^\p{L}\p{N}]+/gu, "-")}`}
          />
        </ChartStatus>
      }
    >
      {layout && (
        <Box style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <Box style={{ position: "relative", flex: 1, minWidth: 0, background: "var(--gc-surface-alt)" }}>
            <svg
              ref={svgRef}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block", userSelect: "none", touchAction: "none", cursor: "grab" }}
              role="group"
              aria-label={t("Places in time")}
            >
              <g data-export-content transform={view.toString()}>
                {edges.map((e) => (
                  <g key={e.key}>
                    <path d={e.d} fill="none" stroke="var(--gc-text-muted)" strokeWidth={1.4} strokeDasharray={e.more ? "4 4" : undefined} />
                    <path d={`M${e.x2 - 4} ${e.y2 + 7} L${e.x2} ${e.y2} L${e.x2 + 4} ${e.y2 + 7}`} fill="none" stroke="var(--gc-text-muted)" strokeWidth={1.4} />
                  </g>
                ))}
                {edges.map((e) =>
                  e.label ? (
                    <g key={`l-${e.key}`}>
                      <rect x={e.label.x} y={e.label.y} width={e.label.w} height={e.label.h} rx={9} fill="var(--gc-surface-alt)" stroke="var(--gc-border)" />
                      <text x={e.label.x + e.label.w / 2} y={e.label.y + 13} textAnchor="middle" fontSize={12} fill="var(--gc-text-muted)">{e.label.text}</text>
                    </g>
                  ) : null,
                )}
                {layout.cards.map((c) => (
                  <PlaceCard
                    key={c.key}
                    card={c}
                    root={c.handle === root && c.kind !== "more"}
                    selected={c.handle === selected && c.kind !== "more"}
                    compact={compact}
                    typeLabel={placeType(c.type)}
                    grampsId={complete?.grampsIds.get(c.handle) ?? ""}
                    onSelect={() => setSelected(c.handle)}
                    onMakeRoot={() => makeRoot(c.handle)}
                    onToggle={(dir) => toggle(c, dir)}
                    onMore={() => showMore(c)}
                  />
                ))}
              </g>
            </svg>
          {index && complete && selected && (
            <PlaceDetails
              handle={selected}
              root={root}
              index={index}
              records={complete.places}
              labelOf={(h) => layout.byKey.get(h)?.name ?? index.byHandle.get(h)?.node.label ?? h}
              typeLabel={placeType(index.byHandle.get(selected)?.node.type ?? null)}
              grampsId={complete.grampsIds.get(selected) ?? ""}
              window={window}
              years={yearsText}
              aboutRange={settings.date.aboutRange}
              onGo={(h) => {
                const c = layout.byKey.get(h);
                if (!c) return makeRoot(h);
                setSelected(h);
                centerOn(c.x + c.w / 2, c.y + c.h / 2, viewRef.current.k, 350);
              }}
              onMakeRoot={() => makeRoot(selected)}
              onClose={() => setSelected(null)}
            />
          )}
          </Box>
        </Box>
      )}
    </VisualFrame>
  );
}

function window_location(hash: string) {
  globalThis.location.hash = hash;
}

// ---- one card -----------------------------------------------------------------

const PlaceCard = memo(function PlaceCard({ card, root, selected, compact, typeLabel, grampsId, onSelect, onMakeRoot, onToggle, onMore }: {
  card: ChartCard;
  root: boolean;
  selected: boolean;
  compact: boolean;
  typeLabel: string;
  grampsId: string;
  onSelect: () => void;
  onMakeRoot: () => void;
  onToggle: (dir: "up" | "down") => void;
  onMore: () => void;
}) {
  const overlays = usePlaceOverlays(card.handle);
  // The card has room for a picture only when the place has coordinates.
  const pictured = !compact && !!card.coords;
  const picture = usePlaceMapPicture(pictured ? card.coords : null, placeZoom(card.type), "low", pictured ? overlays : []);
  const { x, y, w, h } = card;
  const stroke = selected ? "var(--gc-selection)" : root ? "var(--gc-text)" : "var(--gc-border)";
  if (card.kind === "more") {
    const text = t("{count} more places…").replace(/\{count\}/g, card.name);
    return (
      <g transform={`translate(${x},${y})`} data-nozoom data-export-exclude style={{ cursor: "pointer" }} onClick={onMore} role="button" tabIndex={0} aria-label={text}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onMore())}>
        <rect width={w} height={h} rx={4} fill="var(--gc-surface)" stroke="var(--gc-border)" strokeDasharray="4 3" />
        <text x={w / 2} y={h / 2 + 4} textAnchor="middle" fontSize={13} fill="var(--gc-link)">{text}</text>
      </g>
    );
  }
  const marker = (dir: "up" | "down", sign: "+" | "−", my: number) => {
    const label = sign === "+"
      ? dir === "up" ? t("Show enclosing places") : t("Show places inside")
      : dir === "up" ? t("Hide enclosing places") : t("Hide places inside");
    return (
      <g transform={`translate(${w / 2},${my})`} data-export-exclude role="button" tabIndex={0} aria-label={label} style={{ cursor: "pointer" }}
        onClick={(e) => {
          e.stopPropagation();
          onToggle(dir);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            onToggle(dir);
          }
        }}>
        <title>{label}</title>
        <circle r={11} fill="var(--gc-accent)" />
        <text y={5} textAnchor="middle" fontSize={15} fontWeight={600} fill="var(--gc-on-accent)" pointerEvents="none">{sign}</text>
      </g>
    );
  };
  const nameY = compact ? 22 : 6 + (picture || card.coords ? PICTURE_H + 8 : 4) + 13;
  const otherY = nameY + card.lines.length * 16;
  return (
    <g
      transform={`translate(${x},${y})`}
      data-nozoom
      role="button"
      tabIndex={0}
      aria-label={card.name}
      aria-pressed={selected}
      style={{ cursor: "pointer", outline: "none" }}
      onClick={(e) => (e.detail >= 2 ? onMakeRoot() : onSelect())}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <title>{card.name}</title>
      <rect width={w} height={h} rx={4} fill="var(--gc-surface)" stroke={stroke} strokeWidth={selected || root ? 2 : 1} />
      {!compact && card.coords && (
        <>
          <rect x={6} y={6} width={w - 12} height={PICTURE_H} fill="var(--gc-surface-alt)" />
          {picture && <image href={picture} x={6} y={6} width={w - 12} height={PICTURE_H} preserveAspectRatio="xMidYMid slice" />}
          <circle cx={w / 2} cy={6 + PICTURE_H / 2} r={4} fill={MAP_PIN_COLOR} stroke="#fff" strokeWidth={1.5} />
          <rect x={6} y={6} width={w - 12} height={PICTURE_H} fill="none" stroke="var(--gc-border)" />
        </>
      )}
      {card.lines.map((line, j) => (
        <text key={j} x={compact ? 10 : w / 2} y={nameY + j * 16} textAnchor={compact ? "start" : "middle"} fontSize={13} fontWeight={600}
          fill={card.noName ? "var(--gc-text-muted)" : "var(--gc-text)"} fontStyle={card.noName ? "italic" : undefined}>
          {line}
        </text>
      ))}
      {!compact && card.others.length > 0 && (
        <text x={w / 2} y={otherY} textAnchor="middle" fontSize={12} fill="var(--gc-text-muted)">
          {clip(`(${card.others.join(", ")})`, 28)}
        </text>
      )}
      {!compact && (
        <text x={w / 2} y={h - 12} textAnchor="middle" fontSize={12} fill="var(--gc-text-muted)">
          {[typeLabel, grampsId].filter(Boolean).join(" · ")}
        </text>
      )}
      {card.up && marker("up", card.up, 0)}
      {card.down && marker("down", card.down, h)}
    </g>
  );
});

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

// ---- the details card -----------------------------------------------------------

/** The clicked place's details, in the same card as the other charts'
 * (ChartChrome.tsx): every name, the places it was inside and the places it
 * contained, each with its dates. */
function PlaceDetails({ handle, root, index, records, labelOf, typeLabel, grampsId, window, years, aboutRange, onGo, onMakeRoot, onClose }: {
  handle: string;
  root: string;
  index: NonNullable<ReturnType<typeof chartIndex>>;
  records: Map<string, PlaceRecord>;
  labelOf: (handle: string) => string;
  typeLabel: string;
  grampsId: string;
  window: [number, number] | null;
  years: string;
  aboutRange: number;
  onGo: (handle: string) => void;
  onMakeRoot: () => void;
  onClose: () => void;
}) {
  const record = records.get(handle);
  if (!record) return null;
  const off = (date: GrampsDate | null | undefined) => !!window && !inEffect(date, window, aboutRange);
  const when = (date: GrampsDate | null | undefined) => formatDisplayDate(date) || t("any date");
  const names = [record.name, ...record.altNames].filter((n): n is NonNullable<typeof n> => !!n && !!n.value);
  const inside = record.parents.filter((p) => p.ref !== handle && records.has(p.ref));
  const contains = (index.inside.get(handle) ?? [])
    .flatMap(({ child }) => (records.get(child)?.parents ?? []).filter((p) => p.ref === handle).map((p) => ({ child, date: p.date })))
    .filter((v, i, all) => all.findIndex((o) => o.child === v.child && o.date === v.date) === i);
  const row = (key: string, text: ReactNode, date: GrampsDate | null | undefined) => (
    <Group key={key} justify="space-between" wrap="nowrap" gap="sm" py={4} style={{ borderTop: "1px solid var(--gc-border)" }}>
      <Text size="sm" c={off(date) ? "dimmed" : undefined} style={{ minWidth: 0 }}>{text}</Text>
      <Text size="xs" c="dimmed" ta="right" style={{ flexShrink: 0, maxWidth: "55%" }}>{when(date)}</Text>
    </Group>
  );
  const link = (h: string) => (
    <Text component="a" size="sm" c={undefined} style={{ color: "var(--gc-link)", cursor: "pointer" }} onClick={() => onGo(h)}>{labelOf(h)}</Text>
  );
  const heading = (text: string) => <Text size="xs" fw={600} c="dimmed" mt="sm" mb={2}>{text}</Text>;
  return (
    <ChartDetailsCard title={labelOf(handle)} closeLabel={t("Close place details")} onClose={onClose}>
      <Stack gap={0} aria-live="polite">
        <Group gap="xs">
          {typeLabel && <Badge size="xs" variant="light">{typeLabel}</Badge>}
          {grampsId && <Badge size="xs" variant="light" color="gray">{grampsId}</Badge>}
        </Group>
        {heading(t("Names"))}
        {names.map((n, j) => row(`n${j}`, n.lang ? `${n.value} (${n.lang})` : n.value, n.date))}
        {inside.length > 0 && heading(t("Inside"))}
        {inside.map((p, j) => row(`i${j}`, link(p.ref), p.date))}
        {contains.length > 0 && heading(t("Contains"))}
        {contains.slice(0, 200).map((c, j) => row(`c${j}`, link(c.child), c.date))}
        {contains.length > 200 && <Text size="xs" c="dimmed" mt={4}>{t("{count} more").replace(/\{count\}/g, String(contains.length - 200))}</Text>}
        {years && <Text size="xs" c="dimmed" mt="xs">{t("Greyed rows aren't in effect in {years}.").replace(/\{years\}/g, years)}</Text>}
        <Stack gap={4} mt="sm">
          <Button size="xs" fullWidth variant="default" onClick={onMakeRoot} disabled={handle === root}>{t("Make this place the root")}</Button>
          <Button size="xs" fullWidth component="a" href={formatHash({ viewKey: PLACE_VIEW.key, handle })}>{t("Open in Places")}</Button>
        </Stack>
      </Stack>
    </ChartDetailsCard>
  );
}
