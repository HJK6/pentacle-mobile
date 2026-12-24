import React from 'react';
import { threadMarks } from '../../services/threadViewModels';
import { withTabScreen } from '../TabScreen';
import { ThreadBrowser } from './ThreadBrowser';

/** The thread's own page before the service has said where its link belongs. Nothing is read or shown of the thread. */
export const ThreadOpening = withTabScreen(function ThreadOpening({ id, title = 'Thread', onBack }: { id: string; title?: string; onBack: () => void }) {
  return <ThreadBrowser selectedThreadId={id} onBack={onBack} threads={[{ id, title, lane: '', mark: threadMarks([id]).get(id)!,
    color: 'transparent', lightColor: 'transparent', activity: '', activityOrder: 0, preview: '', messages: [], loading: true }]} />;
});
