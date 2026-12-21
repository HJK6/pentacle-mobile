import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { cosmic, themedFor, themedStyles } from '../../../../constants/themes';
import type { MobileQuestionItem } from '../../MobileQuestions';
import ReportViewerModal, { reportActionColor, reportAge } from '../../ReportViewerModal';
import { CardBlocks, CardIntro } from './TypedBlocks';
import { CheckIcon, KindIcon } from './TypedIcons';
import { introBody, typedCardOf } from './typedAnswer';
import type { ReportDecision, ReportReview } from './useReportReview';
import ReportOutline from './report/ReportOutline';
import ReportEntry from './ReportEntry';

export type ReviewControls = {
  review: ReportReview;
  disabled: boolean;
  answer: (decision: ReportDecision, note?: string) => Promise<void>;
};

export function ReportButtons({ review, disabled, answer, bar = false }: ReviewControls & { bar?: boolean }) {
  if (review.v2) {
    const { unsent, left } = review.v2.review;
    const { sent, stale } = review;
    const counts = (accepted: number, comments: number) => [
      accepted && accepted + ' accepted', comments && comments + (comments === 1 ? ' comment' : ' comments'),
    ].filter(Boolean).join(' · ');
    const staged = counts(unsent.accepts, unsent.entries);
    const done = !staged && !left;
    const pending = sent?.delivery_status === 'pending';
    const off = disabled || !review.ready || (!pending && !staged && !done);
    let receipt = '';
    if (pending) receipt = 'Delivery pending';
    else if (sent?.delivery_status === 'superseded') receipt = 'Submission superseded';
    else if (sent?.delivery_status === 'failed') receipt = 'Delivery failed';
    else if (sent) receipt = ['Sent to ' + review.authorName(review.ref.stream_id), counts(sent.accepted, sent.comments)].filter(Boolean).join(' · ');
    const prefix = bar ? 'report-bar' : 'report';
    const s = cardStyles;
    return <View style={s.stack}>
      {review.error ? <View style={s.row}>
        <Text style={[s.meta, { flex: 1 }]}>{review.error}</Text>
        <Pressable testID={prefix + '-retry'} onPress={review.refresh} hitSlop={8}><Text style={s.label}>Retry</Text></Pressable>
      </View> : null}
      {stale ? <Text style={s.meta}>New revision. Open its card to review it.</Text>
        : review.failure ? <Text accessibilityRole="alert" style={s.error}>{review.failure}</Text> : null}
      {receipt && !stale ? <Text style={s.meta}>{receipt}</Text> : null}
      <Pressable accessibilityRole="button" testID={prefix + '-submit'} disabled={off} onPress={review.submit}
        style={[s.submit, off && s.inactive]}>
        <Text style={[s.primaryLabel, off && s.meta]}>{done ? 'Done' : staged ? 'Submit · ' + staged : 'Submit'}</Text>
      </Pressable>
    </View>;
  }
  const prefix = bar ? 'report-bar' : 'report';
  const count = review.comments.length;
  const off = !review.ready || disabled;
  const s = bar ? viewerStyles : cardStyles;
  const palette = bar ? cosmic.palette : Tokens.palette;
  const color = bar ? reportActionColor : palette.green;
  return (
    <View style={s.stack}>
      {review.error ? <View style={s.row}>
        <Text style={[s.meta, { flex: 1 }]}>{review.error}</Text>
        <Pressable testID={prefix + '-retry'} onPress={review.refresh} hitSlop={8}><Text style={s.label}>Retry</Text></Pressable>
      </View> : null}
      {bar && review.rejecting ? (
        <ReportEntry reject disabled={off} onCancel={() => review.show()} onSend={text => answer('reject', text)} />
      ) : (
        <View style={[s.row, off && s.off]}>
          {review.legacy && count === 0 ? <Pressable testID={prefix + '-reject'} accessibilityRole="button" disabled={off}
            onPress={() => review.show(true)} style={s.secondary}><Text style={s.label}>Reject</Text></Pressable> : null}
          <Pressable testID={prefix + (count ? '-feedback' : '-accept')} accessibilityRole="button"
            disabled={off} style={[s.primary, { backgroundColor: color }]}
            onPress={() => count ? answer('feedback', count + (count === 1 ? ' comment' : ' comments')) : answer('accept')}>
            {count || !review.legacy ? null : <CheckIcon color={palette.onAccent} />}
            <Text style={s.primaryLabel}>{!review.legacy ? 'Submit' : count ? 'Submit feedback' : 'Accept'}</Text>
            {count ? <Text style={[s.primaryLabel, s.count]}>{count}</Text> : null}
          </Pressable>
        </View>
      )}
    </View>
  );
}

export function ReportCard({ question, controls, result, error, sending }: {
  question: MobileQuestionItem; controls: ReviewControls; result?: string; error?: string; sending: boolean;
}) {
  const s = cardStyles;
  const { review, disabled } = controls;
  const { ref, report } = review;
  const card = typedCardOf(question)!;
  const title = question.header || question.prompt;
  const accent = Tokens.palette.green;
  const age = report ? reportAge(report.updated_at || report.created_at) : '';
  return (
    <View style={s.stack}>
      <Text style={s.title}>{title}</Text>
      <CardIntro deadline={card.deadline} body={introBody(card, question, title)} testPrefix="questions" />
      <CardBlocks blocks={card.blocks} accent={accent} testPrefix="questions" />
      <CardBlocks blocks={card.blocks_after} accent={accent} testPrefix="questions-after" />
      <Pressable testID="report-open" accessibilityRole="button" style={s.tile} disabled={!report || disabled}
        onPress={() => review.show()}>
        <View style={s.icon}><KindIcon kind="review" subkind="report" color={accent} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>{review.v2?.body.title ?? ref.title}</Text>
          <Text style={s.meta}>{age ? 'Report · ' + age : 'Report'}</Text>
        </View>
        <Text style={s.open}>↗ OPEN</Text>
      </Pressable>
      {result ? <Text testID="report-receipt" style={s.label}>{result}</Text> : null}
      {review.open && review.v2 ? <ReportOutline key={review.v2.review.revision} publication={review.v2}
        controls={controls} bar={editing => <ReportButtons {...controls} disabled={disabled || editing} bar />} /> :
        review.open && (!result || sending) ? <ReportViewerModal visible streamId={ref.stream_id} onClose={review.close}
        review={review} reviewBar={<View style={viewerStyles.bar}>
          <ReportButtons {...controls} bar />
          {error ? <Text style={viewerStyles.error}>{error}</Text> : null}
        </View>} /> : null}
    </View>
  );
}

const cardStyles = themedStyles(({ palette }) => ({
  stack: { gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bar: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderColor: palette.line },
  tile: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderWidth: 1, borderRadius: 5,
    borderColor: palette.line, backgroundColor: palette.green + '08' },
  icon: { padding: 7, borderRadius: 4, borderWidth: 1, borderColor: palette.line },
  title: { color: palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 20 },
  label: { color: palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  meta: { color: palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  error: { color: palette.red, fontSize: 14 },
  open: { fontFamily: Fonts.jetBrainsMono.bold, color: palette.green, fontSize: 11,
    borderWidth: 1, borderRadius: 4, borderColor: palette.lineStrong, paddingHorizontal: 9, paddingVertical: 6 },
  secondary: { borderWidth: 1, borderColor: palette.lineStrong, paddingHorizontal: 18, borderRadius: 4,
    minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  primary: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, borderRadius: 4 },
  submit: { minHeight: 48, borderRadius: 14, justifyContent: 'center', alignItems: 'center', backgroundColor: palette.green },
  inactive: { backgroundColor: palette.panelAlt },
  primaryLabel: { fontFamily: Fonts.rajdhani.bold, color: palette.onAccent, fontSize: 16 },
  count: { minWidth: 21, borderRadius: 11, textAlign: 'center', backgroundColor: palette.shadow + '26', overflow: 'hidden' },
  off: { opacity: 0.4 },
}));
const viewerStyles = themedFor(cardStyles, cosmic);
