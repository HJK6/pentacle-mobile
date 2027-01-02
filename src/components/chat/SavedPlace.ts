import { createContext } from 'react';
import type { SavedChat } from '../../services/savedThreads';
import type { ThreadLead } from '../../services/threadLedger';

/**
 * Which saved copy belongs to the chat on the screen: the thread, or 'home', and the agent whose chat it is.
 * `shown` is what the picture of the chat held when it opened. The chat keeps a part of it in its place, as a
 * picture, for as long as the service has not said what that part is now.
 */
export type SavedPlace = { readonly thread: string; readonly chat?: ThreadLead | null; readonly shown?: SavedChat;
  /** The parts the service has answered about since the chat opened. Their pictures are spent and do not come back, whatever the connection does. */
  readonly spent: Set<'lines' | 'notes' | 'labels' | 'questions' | 'recap' | 'answers'>;
  /** A thread has read its open questions, and knows whether this opening has a recap. The front desk reads both from its connection. */
  readonly questionsRead?: boolean; readonly recapRead?: boolean };
export const SavedPlace = createContext<SavedPlace | null>(null);
