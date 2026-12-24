import { createContext } from 'react';

/** False while a chat thread is shown from an earlier answer: nothing new may be sent, answered or stopped from it. */
export const ChatConfirmed = createContext(true);
