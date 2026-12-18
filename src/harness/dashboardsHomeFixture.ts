import type { HarnessFixture } from './screenshotFixtures';
import { typedQuestionsFixture } from './typedQuestionsFixture';

// Three open design reviews for the iPhone Dashboards home, made from the typed review card with its
// synthetic pictures: two of web screens and one of phone screens, at different ages.
export function dashboardsHomeFixture(): HarnessFixture {
  const { review } = reviewMaker();
  const typed = typedQuestionsFixture();
  return {
    snapshot: {
      ...typed.snapshot,
      notifications: [
        review('review-delivery', 'Delivery states and Retry', 'web', 20, false, 5),
        review('review-baseline', 'South Park baseline', 'govcon', 120),
        review('review-voice', 'Voice send', 'mobile', 300, true, 6),
      ] as any,
    },
    opts: typed.opts,
    questionPictures: typed.questionPictures,
    dashboard: 'home',
  };
}

function reviewMaker() {
  const typed = typedQuestionsFixture();
  const source = (typed.snapshot.notifications ?? []).find((item: any) => item.notification_id === 'typed-review') as any;
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const review = (id: string, title: string, board: string, minutes: number, phone = false, count = 8) => {
    const notification = JSON.parse(JSON.stringify(source));
    const design = notification.question.card.design;
    design.design_id = board;
    design.screens = design.screens.slice(0, count).map((screen: any) => phone ? { ...screen, w: 390, h: 844 } : screen);
    return { ...notification, notification_id: id, dedup_key: id, title, created_at: ago(minutes), updated_at: ago(minutes),
      question: { ...notification.question, question_id: `q-${id}` } };
  };
  return { typed, review };
}

// Two open design reviews answered from Design's bar: the review tile opens a stub Design page, and the
// daemon's answer is stubbed to trace what it stored (dashboardRenderFixture 'review_answer').
export function dashboardsReviewAnswerFixture(): HarnessFixture {
  const { typed, review } = reviewMaker();
  return {
    snapshot: {
      ...typed.snapshot,
      notifications: [
        review('review-delivery', 'Delivery states and Retry', 'web', 20, false, 3),
        review('review-baseline', 'South Park baseline', 'govcon', 120),
      ] as any,
    },
    opts: typed.opts,
    questionPictures: typed.questionPictures,
    dashboard: 'review_answer',
  };
}
