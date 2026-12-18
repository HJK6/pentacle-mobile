import { body, read } from './fixtures/report_v2.json';
import { readCardReport, writeReview, submitReview, type ReviewWrite } from '../src/services/reportV2';
import { getReport } from '../src/services/pentacleAssets';

jest.mock('expo-constants', () => ({ nativeBuildVersion: '123' }));
jest.mock('expo-router', () => ({}));
jest.mock('../src/services/pentacleStream', () => ({
  sendPentacleAssetCommand: (msg: unknown) => mockCommand(msg),
}));
const mockCommand = jest.fn();
const row = { stream_id: 'host:seat', asset_id: 'plan' };
const report = { ...row, revision: 3, title: body.title, content_type: 'report' };
const reply = { ...read, asset: { ...report, body: JSON.stringify(body) } };

beforeEach(() => { mockCommand.mockReset(); });

it('opts in only on card reads and keeps the review beside the decoded body', async () => {
  mockCommand.mockResolvedValue(reply);
  expect(await readCardReport(report)).toMatchObject({ v2: { body, review: read.review } });
  expect(mockCommand).toHaveBeenCalledWith({ ...row, type: 'asset.get', report_schema: 2, client_name: 'phone', client_build: '123' });
  await getReport(row.stream_id, report);
  expect(mockCommand).toHaveBeenLastCalledWith({ ...row, type: 'asset.get' });
});

it.each([undefined, { ...read.review, revision: 2 }, { ...read.review, left: 0 },
  { ...read.review, comments: [{}] }, { ...read.review, unsent: {} },
])('rejects missing or malformed review %j', async review => {
  mockCommand.mockResolvedValue({ ...reply, review });
  await expect(readCardReport(report)).rejects.toThrow('review');
});

it.each([{ ...body, sections: [{}] }, { ...body, intro: [{ id: 'invalid', type: 'chart' }] },
  { ...body, intro: [{ id: 'bad', type: 'table', columns: ['A'], rows: [[42]] }] },
])('rejects an unreadable body %j', async invalid => {
  mockCommand.mockResolvedValue({ ...reply, asset: { ...report, body: JSON.stringify(invalid) } });
  await expect(readCardReport(report)).rejects.toThrow('report');
});

it('binds each operator verb to its publication and preserves the submit id', async () => {
  const changes: ReviewWrite[] = [
    { type: 'asset.section.accept', section_id: 'pool', accepted: true },
    { type: 'asset.comment.add', section_id: 'pool', block_id: 'rates', part: 0, body: 'Check the first row' },
    { type: 'asset.comment.add', parent_comment_id: 'c1', body: 'Agreed' },
    { type: 'asset.comment.edit', comment_id: 'c2', body: 'Check East' },
    { type: 'asset.comment.delete', comment_id: 'c2' },
    { type: 'asset.comment.resolve', comment_id: 'c1', resolved: true, note: 'Verified' },
  ];
  for (const change of changes) {
    mockCommand.mockResolvedValueOnce({ type: change.type + '.ok' });
    await writeReview(report, change);
    expect(mockCommand).toHaveBeenLastCalledWith({ ...row, expected_revision: 3, ...change });
  }
  const result = { type: 'asset.review.submit.ok', submit_id: 'unique-client-id', revision: 3,
    accepted: 1, comments: 1, left: 2, outcome: 'partial' };
  mockCommand.mockResolvedValue(result);
  expect(await submitReview(report, 'q1', result.submit_id)).toMatchObject(result);
  expect(mockCommand).toHaveBeenLastCalledWith({ ...row, expected_revision: 3, type: 'asset.review.submit',
    question_id: 'q1', submit_id: result.submit_id });
  await expect(submitReview(report, 'q1', 'different')).rejects.toThrow();
});
