jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
import React from 'react';
import { Text } from 'react-native';
import { Circle, Path, Rect } from 'react-native-svg';
import { render } from '@testing-library/react-native';
import LaneIcon from '../../../src/components/lanes/LaneIcon';

const table = require('../../../pentacle-chat-core/lane_icons.json') as {
  icons: { key: string; glyph: [string, string | { x?: number; cx?: number }][] }[];
  fallback: { glyph: [string, string][] };
};

test('a lane without a symbol this build knows draws the fallback and no letter', () => {
  for (const icon of [undefined, null, '', 'newer-than-this-build']) {
    const lane = { title: 'Silver orchard', icon };
    const view = render(<LaneIcon lane={lane} />);
    expect(view.UNSAFE_queryAllByType(Text)).toHaveLength(0);
    expect(view.getByTestId('lane-icon-unknown')).toBeTruthy();
    expect(view.UNSAFE_getAllByType(Path).map((node) => node.props.d)).toEqual(table.fallback.glyph.map(([, d]) => d));
    view.unmount();
  }
});

test('every key of the table draws its own row', () => {
  expect(table.icons).toHaveLength(104);
  for (const { key, glyph } of table.icons) {
    const view = render(<LaneIcon lane={{ icon: key }} size={12} />);
    expect(view.getByTestId(`lane-icon-${key}`)).toBeTruthy();
    expect(view.UNSAFE_queryAllByType(Text)).toHaveLength(0);
    const shapes = (kind: string) => glyph.filter(([name]) => name === kind).map(([, shape]) => shape);
    expect(view.UNSAFE_queryAllByType(Path).map((node) => node.props.d)).toEqual(shapes('path'));
    for (const [kind, type] of [['rect', Rect], ['circle', Circle]] as const) {
      const drawn = view.UNSAFE_queryAllByType(type as unknown as React.ComponentType);
      expect(drawn.map((node) => node.props)).toEqual(shapes(kind).map((shape) => expect.objectContaining(shape as object)));
    }
    view.unmount();
  }
});
