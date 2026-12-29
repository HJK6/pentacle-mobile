import { createContext } from 'react';

/** False while a chat thread is shown from an earlier answer: nothing may be answered or stopped from it, and what is sent waits on its row. */
export const ChatConfirmed = createContext(true);
