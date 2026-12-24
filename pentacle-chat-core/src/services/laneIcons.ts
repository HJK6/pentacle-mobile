import table from "../../lane_icons.json";

/** A key of lane_icons.json. */
export type LaneIconKey = string;
type LaneGlyphAttributes = {
  x?: number; y?: number; width?: number; height?: number; rx?: number;
  cx?: number; cy?: number; r?: number;
};
/** One shape of a symbol on the 24-unit grid: a path's `d`, or a rect's or circle's attributes. */
export type LaneGlyphShape = readonly [kind: string, shape: string | LaneGlyphAttributes];

/** Every key of the table, in its order. */
export const LANE_ICON_KEYS: readonly LaneIconKey[] = table.icons.map(
  (row) => row.key,
);
/** Drawn for a missing or unknown key; no lane can choose it. */
export const LANE_ICON_FALLBACK: LaneIconKey = table.fallback.key;

const GLYPHS = new Map<LaneIconKey, readonly LaneGlyphShape[]>();
for (const { key, glyph } of [table.fallback, ...table.icons]) {
  GLYPHS.set(key, glyph as unknown as readonly LaneGlyphShape[]);
}

/** A symbol's drawing, or the fallback's for a key the table does not have. */
export function laneGlyph(key: LaneIconKey): readonly LaneGlyphShape[] {
  return GLYPHS.get(key) ?? GLYPHS.get(LANE_ICON_FALLBACK)!;
}
