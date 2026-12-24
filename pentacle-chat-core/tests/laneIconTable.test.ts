import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LANE_ICON_FALLBACK, LANE_ICON_KEYS, laneGlyph } from '../src/services/laneIcons';

type Shape = [string, string | Record<string, number>];
type Row = { key: string; label: string; group: string; keywords: string[]; glyph: Shape[] };
const table = JSON.parse(readFileSync(new URL('../lane_icons.json', import.meta.url), 'utf8')) as {
  version: number; groups: string[]; fallback: { key: string; glyph: Shape[] }; icons: Row[];
};
const FIRST_KEYS = ['phone', 'flask', 'bug', 'cube', 'bot', 'truck', 'columns', 'rocket', 'hammer', 'eye', 'camera', 'cursor',
  'home', 'book', 'chart', 'shield', 'key', 'leaf', 'wrench', 'pentacle', 'briefcase', 'headset', 'film', 'server'];
const ARGUMENTS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, a: 7, z: 0 };

/** Absolute end point of every command. Any character outside the grammar fails; none is skipped. */
function pathPoints(d: string): [number, number][] {
  const tokens: string[] = [];
  let at = 0;
  for (const found of d.matchAll(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|[\s,]+/g)) {
    assert.equal(found.index, at, `unreadable path at ${at}: ${d}`);
    at += found[0].length;
    if (!/^[\s,]+$/.test(found[0])) tokens.push(found[0]);
  }
  assert.equal(at, d.length, `unreadable path at ${at}: ${d}`);
  assert.match(tokens[0] ?? '', /^[Mm]$/, d);
  const points: [number, number][] = [];
  let x = 0, y = 0, start: [number, number] = [0, 0], command = '', i = 0;
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) {
      command = tokens[i++];
      assert.ok(command.toLowerCase() in ARGUMENTS, `path command ${command}: ${d}`);
      if (command.toLowerCase() === 'z') {
        [x, y] = start;
        continue;
      }
    }
    const kind = command.toLowerCase(), relative = command === kind, count = ARGUMENTS[kind];
    assert.ok(count > 0, `number after a closed path: ${d}`);
    const numbers = tokens.slice(i, i + count).map(Number);
    assert.ok(numbers.length === count && numbers.every(Number.isFinite), `${command}: ${d}`);
    i += count;
    if (kind === 'h') x = relative ? x + numbers[0] : numbers[0];
    else if (kind === 'v') y = relative ? y + numbers[0] : numbers[0];
    else {
      const [endX, endY] = numbers.slice(-2);
      x = relative ? x + endX : endX;
      y = relative ? y + endY : endY;
    }
    if (kind === 'm') {
      start = [x, y];
      command = relative ? 'l' : 'L'; // further pairs after a move are lines
    }
    points.push([x, y]);
  }
  return points;
}

function shapePoints(kind: string, shape: Shape[1]): [number, number][] {
  if (typeof shape === 'string') {
    assert.equal(kind, 'path');
    return pathPoints(shape);
  }
  const names = Object.keys(shape).sort().join(' ');
  if (kind === 'circle') {
    assert.equal(names, 'cx cy r');
    assert.ok(shape.r > 0);
    return [[shape.cx - shape.r, shape.cy - shape.r], [shape.cx + shape.r, shape.cy + shape.r]];
  }
  assert.equal(kind, 'rect');
  assert.ok(names === 'height rx width x y' || names === 'height width x y', names);
  assert.ok(shape.width > 0 && shape.height > 0);
  return [[shape.x, shape.y], [shape.x + shape.width, shape.y + shape.height]];
}

function checkGlyph(name: string, glyph: Shape[]) {
  assert.ok(glyph.length > 0, name);
  for (const [kind, shape] of glyph) {
    for (const point of shapePoints(kind, shape)) {
      assert.ok(point.every((value) => value >= -1e-9 && value <= 24 + 1e-9), `${name} ${kind} ${point}`);
    }
  }
}

test('lane icon table: 104 complete rows, today\'s 24 first, every drawing inside the grid', () => {
  const keys = table.icons.map((row) => row.key);
  assert.equal(table.version, 2);
  assert.equal(keys.length, 104);
  assert.equal(new Set(keys).size, 104);
  // The wire frame budgets are measured with nine-letter keys.
  assert.ok(keys.every((key) => /^[a-z]{1,9}$/.test(key)));
  assert.deepEqual(keys.slice(0, 24), FIRST_KEYS);
  assert.equal(new Set(table.groups).size, table.groups.length);
  for (const row of table.icons) {
    assert.ok(row.label.trim(), row.key);
    assert.ok(table.groups.includes(row.group), row.key);
    assert.ok(row.keywords.length > 0 && row.keywords.every((word) => /^[a-z0-9]+$/.test(word)), row.key);
    checkGlyph(row.key, row.glyph);
  }
  assert.equal(table.fallback.key, 'unknown');
  assert.ok(!keys.includes(table.fallback.key));
  checkGlyph('fallback', table.fallback.glyph);
});

test('lane icon table: the check fails on a path it cannot read and on a drawing outside the grid', () => {
  for (const d of ['M2 2q4 4 8 8', 'M2 2T8 8', 'M2 2l4', 'M2 2 L 4 4 #', 'L4 4', 'M2 2z4 4']) {
    assert.throws(() => pathPoints(d), assert.AssertionError, d);
  }
  assert.deepEqual(pathPoints('M2 2h4v3l-1-1a2 2 0 0 1 3 3zm1 1 2 2'), [[2, 2], [6, 2], [6, 5], [5, 4], [8, 7], [3, 3], [5, 5]]);
  assert.throws(() => checkGlyph('over', [['path', 'M20 20h5']]), assert.AssertionError);
  assert.throws(() => checkGlyph('over', [['circle', { cx: 23, cy: 12, r: 2 }]]), assert.AssertionError);
  assert.throws(() => checkGlyph('over', [['rect', { x: 4, y: 4, width: 21, height: 4 }]]), assert.AssertionError);
});

test('lane icons: the keys and drawings are the table\'s, and an unknown key draws the fallback', () => {
  assert.deepEqual(LANE_ICON_KEYS, table.icons.map((row) => row.key));
  for (const row of table.icons) assert.deepEqual(laneGlyph(row.key), row.glyph);
  assert.equal(LANE_ICON_FALLBACK, 'unknown');
  for (const key of ['unknown', '', 'newer-than-this-build', 'constructor']) assert.deepEqual(laneGlyph(key), table.fallback.glyph);
});
