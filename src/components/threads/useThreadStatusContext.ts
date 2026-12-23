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
  const id = show?.thread_id;
  const version = useRef(0);
  const [questionState, setQuestionState] = useState<{scope: object; questions: OpenThreadQuestion[]}>();
  const [catalogState, setCatalogState] = useState<{ scope: object; catalog: CatalogRevision[] }>();
  const [refused, setRefused] = useState<{ scope: object; questions: string[] }>();
  const questions = questionState?.scope === scope ? questionState.questions : [];
  const catalog = catalogState?.scope === scope ? catalogState.catalog : [];
  const reviews = useMemo(() => approvedReviews(milestones, catalog).filter(link => refused?.scope !== scope || !refused.questions.includes(link.questionId)),
    [milestones, catalog, refused, scope]);
  async function readQuestions() {
    if (!id || !reader.questions) return [];
    const token = ++version.current;
    const questions = await reader.questions(id).catch(() => []);
    if (active.current !== scope || token !== version.current) return [];
    setQuestionState({scope, questions});
    return questions;
  }
  useLayoutEffect(() => subscribeThreadReviewInvalidation((link, denied) => {
    if (active.current !== scope || id !== link.threadId) return;
    version.current++;
    if (denied) rejectRead(id, true);
    else setQuestionState(old => old?.scope === scope
      ? {scope, questions: old.questions.filter(q => !sameThreadQuestion(q, link))} : old);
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
      if (current && active.current === scope) setCatalogState({ scope, catalog });
    }).catch(() => {
      if (current && active.current === scope) setCatalogState({ scope, catalog: [] });
    });
    return () => { current = false; };
  }, [reader, id, scope]);

  async function openQuestion(link: OpenThreadQuestion) {
    if (!id || !(await recheckAccess(id)) || active.current !== scope) return null;
    return (await readQuestions()).find(q => sameThreadQuestion(q, link)) ?? null;
  }

  async function refuseReview(link: ReviewLink) {
    if (active.current !== scope) return;
    setRefused(old => ({ scope, questions: [...(old?.scope === scope ? old.questions : []), link.questionId] }));
    if (id) await recheckAccess(id);
  }

  async function openReview(link: ReviewLink) {
    const stillSelected = () => active.current === scope && liveReviews.current.some(review => review.questionId === link.questionId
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

  return { questions, questionsReady: questionState?.scope === scope, reviews, openQuestion, openReview, refuseReview };
}
export type ThreadStatusContext = ReturnType<typeof useThreadStatusContext>;
