import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FixtureThreadReader } from './ThreadFixtureBrowser';
import type { ThreadShow, ThreadTimelineEntry } from '../../services/threadLedger';
import { approvedReviews, waitingQuestionIds, type CatalogRevision, type OpenThreadQuestion, type ReviewLink } from '../../services/threadStatusContext';

export function useThreadStatusContext(reader: FixtureThreadReader, show: ThreadShow | null, scope: object, milestones: readonly ThreadTimelineEntry[], refresh: number, recheckAccess: (id: string) => Promise<ThreadShow | null>) {
  const active = useRef<object | null>(scope);
  active.current = scope;
  useLayoutEffect(() => {
    active.current = scope;
    return () => { if (active.current === scope) active.current = null; };
  }, [scope]);
  const id = show?.thread_id;
  const waitingKey = JSON.stringify(waitingQuestionIds(show?.waiting_for_operator));
  const waiting = useMemo(() => JSON.parse(waitingKey) as string[], [waitingKey]);
  const [questionState, setQuestionState] = useState<{ scope: object; waitingKey: string; questions: OpenThreadQuestion[] }>();
  const [catalogState, setCatalogState] = useState<{ scope: object; catalog: CatalogRevision[] }>();
  const [refused, setRefused] = useState<{ scope: object; questions: string[] }>();
  const questions = questionState?.scope === scope && questionState.waitingKey === waitingKey ? questionState.questions : [];
  const catalog = catalogState?.scope === scope ? catalogState.catalog : [];
  const reviews = useMemo(() => approvedReviews(milestones, catalog).filter(link => refused?.scope !== scope || !refused.questions.includes(link.questionId)),
    [milestones, catalog, refused, scope]);
  const pendingQuestions = useMemo(() => new Map<string, Promise<OpenThreadQuestion[]>>(), [scope, reader]);
  const readQuestions = useMemo(() => (ids: readonly string[]) => {
    if (!reader.questions) return Promise.resolve([]);
    const key = JSON.stringify(ids);
    const pending = pendingQuestions.get(key);
    if (pending) return pending;
    const request = Promise.resolve().then(() => reader.questions!(ids)).finally(() => pendingQuestions.delete(key));
    pendingQuestions.set(key, request);
    return request;
  }, [reader, pendingQuestions]);
  const liveReviews = useRef(reviews);
  liveReviews.current = reviews;

  useEffect(() => {
    if (!id || !waiting.length || !reader.questions) return;
    let current = true;
    void readQuestions(waiting).then(questions => {
      if (current && active.current === scope) setQuestionState({ scope, waitingKey, questions });
    }).catch(() => {
      if (current && active.current === scope) setQuestionState({ scope, waitingKey, questions: [] });
    });
    return () => { current = false; };
  }, [reader, id, waiting, waitingKey, scope, refresh, readQuestions]);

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
    if (!id || !reader.questions || !questions.some(question => question.questionId === link.questionId && question.notificationId === link.notificationId)) return null;
    try {
      const fresh = await recheckAccess(id);
      if (active.current !== scope || !fresh || fresh.canonical_thread_id !== id || fresh.merged_into !== null
        || fresh.state === 'unregistered') {
        if (active.current === scope) setQuestionState({ scope, waitingKey, questions: [] });
        return null;
      }
      const ids = waitingQuestionIds(fresh.waiting_for_operator);
      const next = await readQuestions(ids);
      if (active.current !== scope) return null;
      setQuestionState({ scope, waitingKey, questions: next });
      return next.find(question => question.questionId === link.questionId && question.notificationId === link.notificationId) ?? null;
    } catch {
      if (active.current === scope) {
        setQuestionState({ scope, waitingKey, questions: [] });
        await recheckAccess(id);
      }
      return null;
    }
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

  return { questions, reviews, openQuestion, openReview, refuseReview };
}
export type ThreadStatusContext = ReturnType<typeof useThreadStatusContext>;
