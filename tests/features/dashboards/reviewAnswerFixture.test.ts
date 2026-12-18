// The dashboards:review_answer screenshot fixture: it must seed without throwing (the stream's actions are frozen)
// and route a review's answer to its stub instead of the daemon.
const ENV = ['EXPO_PUBLIC_SCREENSHOT_HARNESS', 'EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE'] as const;

beforeEach(() => { jest.resetModules(); ENV.forEach((key) => { process.env[key] = '1'; }); });
afterEach(() => { ENV.forEach((key) => { delete process.env[key]; }); });

test('seeds without throwing and answers through the stub, keeping the real optimistic path', async () => {
  const submit = require('../../../src/services/questionSubmit');
  const real = jest.fn(async (actions: any) => actions.answerPrompt({ questionId: 'q-review', selections: ['approve'] }));
  submit.submitQuestionSubmission = real;
  const { seedDashboardRenderFixture } = require('../../../src/harness/dashboardRenderFixture');
  expect(() => seedDashboardRenderFixture('review_answer')).not.toThrow();
  const daemon = jest.fn();
  const frozen = Object.freeze({ answerPrompt: daemon, beginOptimisticQuestionAnswer: jest.fn() });
  await expect(submit.submitQuestionSubmission(frozen, 'stream', { answers: [] })).resolves.toBe(true);
  expect(daemon).not.toHaveBeenCalled();
  expect(real.mock.calls[0][0].beginOptimisticQuestionAnswer).toBe(frozen.beginOptimisticQuestionAnswer);
  expect(real.mock.calls[0].slice(1)).toEqual(['stream', { answers: [] }]);
});

test('loads a stub Design page for the set address and admits only that page besides the real guard', () => {
  const { seedDashboardRenderFixture } = require('../../../src/harness/dashboardRenderFixture');
  seedDashboardRenderFixture('review_answer');
  const embed = require('../../../src/features/dashboards/designEmbed');
  const policy = require('../../../src/services/pentacleStream').getHostedDashboardPolicy();
  const source = embed.createDesignEmbed(policy, { projectId: 'altum', designId: 'govcon', viewIds: 'leads,overview' });
  expect(source.uri.startsWith('data:text/html')).toBe(true);
  expect(decodeURIComponent(source.uri)).toContain('altum/govcon · 2 screens');
  expect(embed.isDesignEmbedNavigationAllowed(source.origin, { url: source.uri })).toBe(true);
  expect(embed.isDesignEmbedNavigationAllowed(source.origin, { url: 'https://elsewhere.example/' })).toBe(false);
});
