import React from 'react';
import { render } from '@testing-library/react-native';

// The dashboards:review_answer screenshot fixture: it must seed without throwing (the stream's actions are frozen)
// and route a review's answer to its stub instead of the daemon.
const ENV = ['EXPO_PUBLIC_SCREENSHOT_HARNESS', 'EXPO_PUBLIC_DASHBOARD_RENDER_FIXTURE'] as const;
const mockNativeWebView = jest.fn((_props: any) => null);
jest.mock('react-native-webview/src/WebView', () => ({ __esModule: true, default: mockNativeWebView }), { virtual: true });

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

// WebKit loads an address without a host (data:) as a file URL and throws (attempt 6, SIGABRT on opening Design),
// so the fixture keeps the real Design address and the WebView loads the stub page as HTML under it.
test('loads a stub Design page as HTML under the real set address, which the real guard admits', () => {
  const { seedDashboardRenderFixture } = require('../../../src/harness/dashboardRenderFixture');
  seedDashboardRenderFixture('review_answer');
  const embed = require('../../../src/features/dashboards/designEmbed');
  const policy = require('../../../src/services/pentacleStream').getHostedDashboardPolicy();
  const source = embed.createDesignEmbed(policy, { projectId: 'altum', designId: 'govcon', viewIds: 'leads,overview' });
  expect(new URL(source.uri).host).toBe('chat.example.ts.net');
  expect(embed.isDesignEmbedNavigationAllowed(source.origin, { url: source.uri })).toBe(true);
  expect(embed.isDesignEmbedNavigationAllowed(source.origin, { url: 'https://elsewhere.example/' })).toBe(false);

  const WebView = require('react-native-webview/src/WebView').default;
  render(React.createElement(WebView, { testID: 'design-webview', source: { uri: source.uri } }));
  const loaded = mockNativeWebView.mock.calls.at(-1)![0];
  expect(loaded.testID).toBe('design-webview');
  expect(loaded.source.baseUrl).toBe(source.uri);
  expect(loaded.source.html).toContain('altum/govcon · 2 screens');
  render(React.createElement(WebView, { source: { uri: 'https://chat.example.ts.net/other' } }));
  expect(mockNativeWebView.mock.calls.at(-1)![0].source).toEqual({ uri: 'https://chat.example.ts.net/other' });
});
