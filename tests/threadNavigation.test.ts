import { openExistingThread, threadRoute } from '../src/services/threadNavigation';
import * as finishedThreads from '../src/services/finishedThreads';
test('navigation carries the selected opaque thread identity without substituting a stream', () => {
  jest.spyOn(finishedThreads, 'openUnlessFinished').mockImplementation((_id, open) => open());
  const navigate = jest.fn();
  openExistingThread('thread:example/one', navigate);
  expect(navigate).toHaveBeenCalledWith({ pathname: '/pentacle/thread/[threadId]', params: { threadId: 'thread:example/one' } });
  expect(() => threadRoute('   ')).toThrow();
});
