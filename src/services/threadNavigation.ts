/** A thread is addressed by its original ID, never by a lead stream or merge target. */
export type ThreadRoute = { pathname: '/pentacle/thread/[threadId]'; params: { threadId: string } };
export function threadRoute(threadId: string): ThreadRoute {
  if (typeof threadId !== 'string' || !threadId.trim()) throw new Error('Thread ID required');
  return { pathname: '/pentacle/thread/[threadId]', params: { threadId } };
}
export function openExistingThread(threadId: string, navigate: (route: ThreadRoute) => void): void {
  const route = threadRoute(threadId);
  const { openUnlessFinished } = require('./finishedThreads') as typeof import('./finishedThreads');
  openUnlessFinished(threadId, () => navigate(route));
}
