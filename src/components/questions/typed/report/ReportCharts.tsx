import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Svg, { Circle, Line, Polygon, Polyline, Text as Label } from 'react-native-svg';
import { livePalette as p, themedStyles } from '../../../../../constants/themes';
import type { Chart } from '../../../../services/reportV2';

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export const numberText = (n: number, unit = '') => decimal.format(Math.abs(n) < 0.005 ? 0 : n) + unit;
const colors = () => [p.green, p.partner, p.amber, p.red, p.dim, p.yellow];

export function Bar({ value, max }: { value: number; max: number }) {
  return <View style={s.track}><View style={[s.fill, { width: max ? `${value / max * 100}%` : 0 }]} /></View>;
}

function LineChart({ chart }: { chart: Extract<Chart, { kind: 'line' }> }) {
  const { labels, series, marks = [], unit } = chart;
  const [available, setAvailable] = useState(280);
  const palette = colors();
  const values = series.flatMap(row => row.values);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const textWidth = (s: string) => Array.from(s).reduce((w, c) => w + (/[0-9., ]/.test(c) ? 7 : 11), 0);
  const slot = Math.max(48, 10 + Math.max(...labels.map(textWidth), ...values.map(v => textWidth(numberText(v, unit)))));
  const width = Math.max(available, slot * labels.length, ...marks.map(m => textWidth(m.text) + 16));
  const top = 20 + marks.length * 16 + (series.length - 1) * 14;
  const bottom = top + 140;
  const x = (i: number) => slot / 2 + i * (width - slot) / (labels.length - 1);
  const y = (v: number) => top + (max - v) / (max - min || 1) * (bottom - top);
  // Reserve a separate label line for points close to one another in the same column.
  const positions = labels.map((_, i) => {
    const result: number[] = [];
    let ceiling = bottom;
    series.map((row, j) => ({ j, at: y(row.values[i]) })).sort((a, b) => b.at - a.at).forEach(({ j, at }) => {
      ceiling = result[j] = Math.min(at - 9, ceiling - 14);
    });
    return result;
  });
  return <>
    <View style={s.legend}>{series.map((row, j) =>
      <Text key={j} style={[s.label, { color: palette[j] }]}>● {row.name}</Text>)}</View>
    <ScrollView horizontal onLayout={e => setAvailable(e.nativeEvent.layout.width)}>
      <Svg width={width} height={bottom + 28} accessible accessibilityLabel={series.map(row =>
        row.name + ' ' + labels.map((l, i) => l + ' ' + numberText(row.values[i], unit)).join(', ')).join('. ')}>
        {[0, 1, 2, 3].map(i => <Line key={i} x1={x(0)} x2={x(labels.length - 1)}
          y1={top + i * 140 / 3} y2={top + i * 140 / 3} stroke={p.line} />)}
        {marks.map((m, i) => <React.Fragment key={i}>
          <Line x1={x(m.at)} x2={x(m.at)} y1={top - 5} y2={bottom} strokeDasharray="3 4" stroke={p.amber} />
          <Label x={Math.max(3, Math.min(x(m.at), width - textWidth(m.text) - 3))} y={12 + i * 16}
            fill={p.amber} fontSize={11}>{m.text}</Label>
        </React.Fragment>)}
        {series.map((row, j) => {
          const points = row.values.map((v, i) => x(i) + ',' + y(v)).join(' ');
          return <React.Fragment key={j}>
            {series.length === 1 ? <Polygon points={x(0) + ',' + y(0) + ' ' + points + ' ' + x(labels.length - 1) + ',' + y(0)}
              fill={palette[j]} opacity={0.1} /> : null}
            <Polyline points={points} stroke={palette[j]} strokeWidth={2} fill="none" />
            {row.values.map((v, i) => <React.Fragment key={i}>
              <Circle cx={x(i)} cy={y(v)} r={3} stroke={palette[j]} strokeWidth={2} fill={p.ink} />
              <Label x={x(i)} y={positions[i][j]} textAnchor="middle" fill={series.length > 1 ? palette[j] : p.text}
                fontSize={11}>{numberText(v, unit)}</Label>
            </React.Fragment>)}
          </React.Fragment>;
        })}
        {labels.map((label, i) => <Label key={i} x={x(i)} y={bottom + 19} textAnchor="middle"
          fill={p.muted} fontSize={11}>{label}</Label>)}
      </Svg>
    </ScrollView>
  </>;
}

export default function ReportChart({ chart }: { chart: Chart }) {
  const palette = colors();
  const bars = chart.kind === 'bar' ? chart.rows : [];
  const max = Math.max(0, ...bars.map(r => r.value));
  const sum = (chart.kind === 'split' ? chart.parts : bars).reduce((total, r) => total + r.value, 0);
  return <View testID={'chart-' + chart.kind} style={s.figure}>
    <Text style={s.title}>{chart.title}</Text>
    {chart.kind === 'line' ? <LineChart chart={chart} /> : chart.kind === 'bar' ?
      bars.map((row, i) => <View key={i} style={s.row}>
        <Text style={[s.label, { width: '28%' }]}>{row.label}</Text>
        <Bar value={row.value} max={max} />
        <Text style={s.value}>{numberText(row.value, chart.unit)}</Text>
        {chart.show_percent && sum > 0 ? <Text style={s.label}>{Math.round(100 * row.value / sum)}%</Text> : null}
      </View>) : <>
        <View style={s.split}>
          {chart.parts.map((part, i) => <View key={i} style={{ width: `${part.value / sum * 100}%`, backgroundColor: palette[i] }} />)}
        </View>
        <View style={s.legend}>
          {chart.parts.map((part, i) => <Text key={i} style={s.label}>
            <Text style={{ color: palette[i] }}>● </Text>{part.label}  <Text style={s.value}>{numberText(part.value, chart.unit)}</Text>
          </Text>)}
        </View>
      </>}
  </View>;
}

const s = themedStyles(({ palette }) => ({
  figure: { gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: palette.line },
  title: { fontWeight: '600', fontSize: 14, color: palette.dim },
  label: { fontSize: 13, color: palette.dim },
  value: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'], color: palette.text, flexShrink: 1 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  track: { flex: 1, minWidth: 22, height: 7, borderRadius: 4, backgroundColor: palette.line, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4, backgroundColor: palette.green },
  split: { flexDirection: 'row', height: 16, borderRadius: 5, overflow: 'hidden' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
}));
