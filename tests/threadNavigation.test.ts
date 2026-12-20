import { openExistingThread, threadRoute } from '../src/services/threadNavigation';
test('navigation carries the selected opaque thread identity without substituting a stream', () => {
  const navigate = jest.fn();
  openExistingThread('thread:example/one', navigate);
  expect(navigate).toHaveBeenCalledWith({ pathname: '/pentacle/thread/[threadId]', params: { threadId: 'thread:example/one' } });
  expect(() => threadRoute('   ')).toThrow();
});
