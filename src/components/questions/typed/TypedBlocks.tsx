import React from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import type { PentacleQuestionBlob, PentacleQuestionCardBlock } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import { ChevronRightIcon, ClockIcon, ExternalIcon, WarnIcon } from './TypedIcons';
import QuestionPicture from './QuestionPicture';

type Block = PentacleQuestionCardBlock;

// "<label>" is not a block of its own: the labelled text, list and preview share this heading.
const Label = ({ children }: { children: string }) => <Text style={styles.label}>{children}</Text>;

function openLink(url: string) { void Linking.openURL(url).catch(() => undefined); }

// A labelled paragraph leads with its label in bold; a decision keeps it as a small heading above, as drawn.
const leadIn = (label: string) => (/[?!.:]$/.test(label) ? label : `${label}:`);

export function CardBlock({ block, pictures, accent, testPrefix, heading }: { block: Block; pictures: readonly PentacleQuestionBlob[]; accent: string; testPrefix: string; heading?: boolean }) {
  switch (block.type) {
    case 'amount': return <View testID={`${testPrefix}-amount`} style={styles.pay}><Hero block={block} /></View>;
    case 'facts': return <View testID={`${testPrefix}-facts`} style={styles.pay}><FactRows block={block} /></View>;
    case 'text': return (
      <View testID={`${testPrefix}-text`}>
        {block.label && heading ? <Label>{block.label}</Label> : null}
        <Text style={styles.ctx}>
          {block.label && !heading ? <Text style={styles.ctxLead}>{`${leadIn(block.label)} `}</Text> : null}
          {block.text}
        </Text>
      </View>
    );
    case 'flag': return (
      <View testID={`${testPrefix}-flag`} style={styles.flag}>
        <View style={styles.flagIcon}><WarnIcon color={Tokens.palette.amber} /></View>
        <Text style={styles.flagText}>{block.text}</Text>
      </View>
    );
    case 'meter': return <Meter block={block} testPrefix={testPrefix} />;
    case 'steps': return (
      <View testID={`${testPrefix}-steps`} style={styles.pay}>
        {block.items.map((item, index) => (
          <View key={`${item}-${index}`} style={[styles.step, index > 0 && styles.rowRule]}>
            <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{index + 1}</Text></View>
            <Text style={styles.stepText}>{item}</Text>
          </View>
        ))}
      </View>
    );
    case 'list': return (
      <View testID={`${testPrefix}-list`} style={styles.listBlock}>
        <Label>{block.label}</Label>
        {block.items.map((item, index) => (
          <View key={`${item}-${index}`} style={styles.listRow}>
            {block.style === 'check'
              ? <View style={styles.listBox} />
              : <View style={[styles.listDot, { backgroundColor: accent }]} />}
            <Text style={styles.listText}>{item}</Text>
          </View>
        ))}
      </View>
    );
    case 'link': return (
      <Pressable testID={`${testPrefix}-link`} accessibilityRole="link" accessibilityLabel={block.label}
        onPress={() => openLink(block.url)} style={styles.linkRow}>
        <Text style={styles.linkText}>{block.label}</Text>
        {block.label.toLowerCase().startsWith('preview') ? <ChevronRightIcon color={accent} /> : <ExternalIcon color={accent} />}
      </Pressable>
    );
    case 'image': return (
      <View testID={`${testPrefix}-image-block`} style={[styles.pay, styles.plate]}>
        <QuestionPicture blob={block.blob} alt={block.alt} title={block.title} aspect={1} style={styles.plateImage} testID={`${testPrefix}-picture`} opensAmong={pictures} />
        <View style={styles.plateCopy}>
          {block.title ? <Text style={styles.plateTitle}>{block.title}</Text> : null}
          {(block.lines ?? []).map((line, index) => <Text key={`${line}-${index}`} style={styles.plateLine}>{line}</Text>)}
        </View>
      </View>
    );
    case 'preview': return (
      <View testID={`${testPrefix}-preview`} style={styles.pay}>
        {block.label ? <Text style={styles.previewLabel}>{block.label}</Text> : null}
        <View style={styles.push}>
          <View style={styles.pushIcon}><Text style={[styles.pushStar, { color: accent }]}>✦</Text></View>
          <View style={styles.pushCopy}>
            <View style={styles.pushTop}>
              <Text style={styles.pushTitle} numberOfLines={1}>{block.title}</Text>
              {block.meta ? <Text style={styles.pushMeta}>{block.meta}</Text> : null}
            </View>
            <Text style={styles.pushBody}>{block.body}</Text>
          </View>
        </View>
      </View>
    );
    default: return null;
  }
}

function Hero({ block }: { block: Extract<Block, { type: 'amount' }> }) {
  return (
    <View style={styles.hero}>
      <Text style={styles.heroValue}>{block.value}</Text>
      <Text style={styles.heroCaption}>{block.caption}</Text>
    </View>
  );
}

function FactRows({ block, ruled = false }: { block: Extract<Block, { type: 'facts' }>; ruled?: boolean }) {
  return <>{block.rows.map((row, index) => (
    <View key={`${row.label}-${index}`} style={[styles.row, (ruled || index > 0) && styles.rowRule]}>
      <Text style={styles.rowLabel}>{row.label}</Text>
      <Text style={styles.rowValue}>{row.value}</Text>
    </View>
  ))}</>;
}

function Meter({ block, testPrefix }: { block: Extract<Block, { type: 'meter' }>; testPrefix: string }) {
  const percent = (n: number) => `${Math.min(100, Math.max(0, n))}%` as const;
  const proposed = block.proposed;
  return (
    <View testID={`${testPrefix}-meter`} style={[styles.pay, styles.meter]}>
      <View style={styles.meterTop}>
        <Text style={styles.meterValue}>{`${block.value}%`}</Text>
        <Text style={styles.meterCaption}>{block.caption}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.trackFill, { width: percent(block.value) }]} />
        <View testID={`${testPrefix}-meter-cap`} style={[styles.mark, { left: percent(block.cap) }]} />
        <Text style={[styles.markLabel, { left: percent(block.cap) }]}>{`Cap ${block.cap}%`}</Text>
        {proposed !== undefined ? <>
          <View testID={`${testPrefix}-meter-proposed`} style={[styles.mark, styles.markNew, { left: percent(proposed) }]} />
          <Text style={[styles.markLabel, styles.markLabelNew, { left: percent(proposed) }]}>{`${proposed}%`}</Text>
        </> : null}
      </View>
    </View>
  );
}

// The deadline chip, and the question's text when no block carries it; shared by every card kind.
export function CardIntro({ deadline, body, testPrefix }: { deadline?: string; body?: string; testPrefix: string }) {
  return (
    <>
      {deadline ? (
        <View testID={`${testPrefix}-deadline`} style={[styles.due, { borderColor: `${Tokens.palette.amber}73` }]}>
          <ClockIcon color={Tokens.palette.amber} />
          <Text style={styles.dueText}>{deadline}</Text>
        </View>
      ) : null}
      {body ? <Text testID={`${testPrefix}-body`} style={styles.body}>{body}</Text> : null}
    </>
  );
}

export function CardBlocks({ blocks, accent, testPrefix, heading }: { blocks: readonly Block[] | undefined; accent: string; testPrefix: string; heading?: boolean }) {
  if (!blocks?.length) return null;
  const pictures = blocks.flatMap((block) => (block.type === 'image' ? [block.blob] : []));
  return <>{blocks.map((block, index) => {
    const previous = blocks[index - 1];
    // The amount and the facts after it are one box, as drawn.
    if (block.type === 'facts' && previous?.type === 'amount') return null;
    const next = blocks[index + 1];
    if (block.type === 'amount' && next?.type === 'facts') return (
      <View key={`${block.type}-${index}`} testID={`${testPrefix}-block-${index}-amount`} style={styles.pay}>
        <Hero block={block} />
        <View testID={`${testPrefix}-block-${index + 1}-facts`}><FactRows block={next} ruled /></View>
      </View>
    );
    return <CardBlock key={`${block.type}-${index}`} block={block} pictures={pictures} accent={accent} heading={heading} testPrefix={`${testPrefix}-block-${index}`} />;
  })}</>;
}

const styles = themedStyles(() => ({
  body: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 19 },
  due: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 4, borderWidth: 1, borderRadius: 4 },
  dueText: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10.5, lineHeight: 14, letterSpacing: 0.5 },
  pay: { borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, backgroundColor: Tokens.palette.panel },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 14, paddingHorizontal: 12, paddingVertical: 8 },
  rowRule: { borderTopWidth: 1, borderTopColor: Tokens.palette.rowLine },
  rowLabel: { flexShrink: 0, color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 18 },
  rowValue: { flex: 1, textAlign: 'right', color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13.5, lineHeight: 18 },
  hero: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10 },
  heroValue: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 34, lineHeight: 36 },
  heroCaption: { flexShrink: 1, color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 18 },
  label: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, lineHeight: 12, letterSpacing: 1.3, textTransform: 'uppercase', marginBottom: 4 },
  ctx: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13.5, lineHeight: 19 },
  ctxLead: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold },
  flag: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  flagIcon: { marginTop: 2 },
  flagText: { flex: 1, color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 18 },
  meter: { padding: 12 },
  meterTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  meterValue: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 30, lineHeight: 32 },
  meterCaption: { flexShrink: 1, textAlign: 'right', color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 16 },
  track: { height: 10, marginTop: 12, marginBottom: 24, borderRadius: 5, backgroundColor: Tokens.palette.divider },
  trackFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 5, backgroundColor: Tokens.palette.amber },
  mark: { position: 'absolute', top: -5, bottom: -5, width: 2, marginLeft: -1, backgroundColor: Tokens.palette.text },
  markNew: { backgroundColor: Tokens.palette.green },
  markLabel: { position: 'absolute', top: 17, width: 60, marginLeft: -30, textAlign: 'center', color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5, lineHeight: 12 },
  markLabelNew: { color: Tokens.palette.green },
  step: { flexDirection: 'row', gap: 11, paddingHorizontal: 12, paddingVertical: 10 },
  stepNumber: { width: 19, height: 19, borderRadius: 10, borderWidth: 1, borderColor: Tokens.palette.lineStrong, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { color: Tokens.palette.dim, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10 },
  stepText: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 14.5, lineHeight: 19 },
  listBlock: { gap: 7 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  listBox: { width: 15, height: 15, borderRadius: 3, borderWidth: 1.5, borderColor: Tokens.palette.muted },
  listDot: { width: 6, height: 6, borderRadius: 3, marginHorizontal: 4 },
  listText: { flex: 1, color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 18 },
  linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4, paddingHorizontal: 14, paddingVertical: 11 },
  linkText: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14.5, lineHeight: 18 },
  plate: { flexDirection: 'row', gap: 12, padding: 12 },
  plateImage: { width: 112, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  plateCopy: { flex: 1, minWidth: 0, gap: 5 },
  plateTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14, lineHeight: 18 },
  plateLine: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 17 },
  previewLabel: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 12.5, lineHeight: 16, paddingHorizontal: 12, paddingTop: 10 },
  push: { flexDirection: 'row', gap: 10, margin: 12, padding: 10, borderRadius: 14, backgroundColor: Tokens.palette.divider },
  pushIcon: { width: 36, height: 36, borderRadius: 9, borderWidth: 1, borderColor: Tokens.palette.line, backgroundColor: Tokens.palette.ink, alignItems: 'center', justifyContent: 'center' },
  pushStar: { fontSize: 16 },
  pushCopy: { flex: 1, minWidth: 0 },
  pushTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  pushTitle: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 14, lineHeight: 18 },
  pushMeta: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 12, lineHeight: 18 },
  pushBody: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 17 },
}));
