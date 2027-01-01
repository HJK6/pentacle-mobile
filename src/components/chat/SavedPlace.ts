import { createContext } from 'react';
import type { SavedChat } from '../../services/savedThreads';
import type { ThreadLead } from '../../services/threadLedger';

/**
 * Which saved copy belongs to the chat on the screen: the thread, or 'home', and the agent whose chat it is.
 * `shown` is what the picture of the chat held when it opened. The chat keeps a part of it in its place, as a
 * picture, for as long as the service has not said what that part is now.
 */
export type SavedPlace = { readonly thread: string; readonly chat?: ThreadLead | null; readonly shown?: SavedChat };
export const SavedPlace = createContext<SavedPlace | null>(null);
