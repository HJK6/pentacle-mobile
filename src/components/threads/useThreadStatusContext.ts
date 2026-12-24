import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FixtureThreadReader } from './ThreadFixtureBrowser';
import type { ThreadShow, ThreadTimelineEntry } from '../../services/threadLedger';
import { approvedReviews, sameThreadQuestion, subscribeThreadReviewInvalidation, type CatalogRevision, type OpenThreadQuestion, type ReviewLink } from '../../services/threadStatusContext';

export function useThreadStatusContext(reader: FixtureThreadReader, show: ThreadShow | null, scope: object, milestones: readonly ThreadTimelineEntry[], refresh: number, recheckAccess: (id: string) => Promise<ThreadShow | null>, rejectRead: (id: string, denied: boolean) => void) {
  const active = useRef<object | null>(scope);
  active.current = scope;
  useLayoutEffect(() => {
    active.current = scope;
    return () => { if (active.current === scope) active.current = null; };
  }, [scope]);
  const activeRefresh = useRef(refresh);
  activeRefresh.current = refresh;
  const id = show?.thread_id;
  const version = useRef(0);
  const [questionState, setQuestionState] = useState<{scope: object; refresh: number; questions: OpenThreadQuestion[]}>();
  const [catalogState, setCatalogState] = useState<{ scope: object; refresh: number; catalog: CatalogRevision[] }>();
  const [refused, setRefused] = useState<{ scope: object; reviews: string[] }>();
  // A background refresh must not unmount a feedback draft or an in-flight answer.
  // Status links require a fresh result. Actual answers always recheck the binding.
  const chatQuestions = questionState?.scope === scope ? questionState.questions : [];
  const questions = questionState?.refresh === refresh ? chatQuestions : [];
  const catalog = catalogState?.scope === scope && catalogState.refresh === refresh ? catalogState.catalog : [];
  // Whether each read has answered for this scope and refresh.
  const questionsReady = !reader.questions || questionState?.scope === scope && questionState.refresh === refresh;
  const catalogReady = !reader.catalog || catalogState?.scope === scope && catalogState.refresh === refresh;
  const reviews = useMemo(() => approvedReviews(milestones, catalog).filter(link => refused?.scope !== scope || !refused.reviews.includes(reviewKey(link))),
    [milestones, catalog, refused, scope]);
  async function readQuestions() {
    if (!id || !reader.questions) return [];
    const token = ++version.current;
    const questions = await reader.questions(id).catch(() => []);
    if (active.current !== scope || activeRefresh.current !== refresh || token !== version.current) return [];
    setQuestionState({scope, refresh, questions});
    return questions;
  }
  useLayoutEffect(() => subscribeThreadReviewInvalidation((link, denied) => {
    if (active.current !== scope || id !== link.threadId) return;
    version.current++;
    if (denied) rejectRead(id, true);
    else setQuestionState(old => old?.scope === scope
      ? {...old, questions: old.questions.filter(q => !sameThreadQuestion(q, link))} : old);
  }), [scope, id, rejectRead]);
  const liveReviews = useRef(reviews);
  liveReviews.current = reviews;

  useEffect(() => {
    void readQuestions();
    return () => { version.current++; };
  }, [reader, id, scope, refresh]);

  useEffect(() => {
    if (!id || !reader.catalog) return;
    let current = true;
    void reader.catalog().then(catalog => {
      if (current && active.current === scope) setCatalogState({ scope, refresh, catalog });
    }).catch(() => {
      if (current && active.current === scope) setCatalogState({ scope, refresh, catalog: [] });
    });
    return () => { current = false; };
  }, [reader, id, scope, refresh]);

  async function openQuestion(link: OpenThreadQuestion) {
    if (!id || !(await recheckAccess(id)) || active.current !== scope || activeRefresh.current !== refresh) return null;
    return (await readQuestions()).find(q => sameThreadQuestion(q, link)) ?? null;
  }

  async function refuseReview(link: ReviewLink) {
    if (active.current !== scope || activeRefresh.current !== refresh) return;
    setRefused(old => ({ scope, reviews: [...(old?.scope === scope ? old.reviews : []), reviewKey(link)] }));
    if (id) await recheckAccess(id);
  }

  async function openReview(link: ReviewLink) {
    const stillSelected = () => active.current === scope && activeRefresh.current === refresh && liveReviews.current.some(review => review.questionId === link.questionId
      && review.revisionId === link.revisionId && review.projectId === link.projectId);
    if (!id || !reader.review || !stillSelected()) return null;
    try {
      const result = await reader.review(id, link, stillSelected);
      if (!stillSelected()) return null;
      if (result) return result;
    } catch { /* A retired or unavailable revision loses its link. */ }
    await refuseReview(link);
    return null;
  }

  return { questionsReady, catalogReady, chatQuestions, questions, reviews, openQuestion, openReview, refuseReview };
}
export type ThreadStatusContext = ReturnType<typeof useThreadStatusContext>;

function reviewKey(link: ReviewLink) {
  return JSON.stringify([link.questionId, link.revisionId, link.projectId]);
}
