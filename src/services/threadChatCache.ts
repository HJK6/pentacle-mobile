import type { ThreadPromiseReceipt } from '../hooks/usePromiseCheckins';
import type { ThreadLead, ThreadShow } from './threadLedger';
import { subscribeChatDenial, subscribeVoiceTransport, voiceTransportSnapshot } from './pentacleStream';
import { threadListCache } from './threadListCache';

// The last confirmed answer of each chat thread, in memory for as long as the app runs, so another visit
// shows the messages the app still holds at once. Nothing may be sent from it: only a live answer allows that.
// One account on one server, under one protection mode. Nothing is written to disk.

export type ChatShow = ThreadShow & { chat?: ThreadLead; promise_receipts?: ThreadPromiseReceipt[] };

export function createThreadChatCache(transport = { subscribe: subscribeVoiceTransport, snapshot: voiceTransportSnapshot, denied: subscribeChatDenial,
  listRefused: threadListCache.subscribeRefusal }) {
  let scope: string | undefined;
  // Moves with every ask and every removal. An answer asked for before the last removal, or before the answer
  // already kept, is not kept. A removed thread leaves its ticket behind.
  let counter = 0, cleared = 0;
  const chats = new Map<string, { ticket: number; show?: ChatShow }>();
  const account = () => { const now = transport.snapshot(); return `${now.serverIdentity}|${now.credentialId}|${now.scopeGeneration}${now.hold === 'refused' ? '|refused' : ''}`; };
  let seen: string | undefined;
  const observers = new Set<(threadId: string, chat?: ThreadLead) => void>();
  function clear() { cleared = counter += 1; chats.clear(); }
  function drop(threadId: string) { chats.set(threadId, { ticket: counter += 1 }); }
  return {
    /** The account and protection mode on screen. Another one clears everything kept before it. */
    enter(next: string | undefined) {
      if (next === undefined || next === scope) return;
      scope = next;
      clear();
      if (seen !== undefined) return;
      // A sign-out, an account change or a refusal removes the copy in the step that makes it. The end of refused access removes nothing more.
      seen = account();
      transport.subscribe(() => { const now = account(); if (now !== seen) { const ended = seen === `${now}|refused`; seen = now; if (!ended) clear(); } });
      transport.denied?.(drop);
      transport.listRefused?.(clear);
    },
    peek: (from: string | undefined, threadId: string) => (from !== undefined && from === scope ? chats.get(threadId)?.show : undefined),
    /** Taken when a thread is asked for; every ask gets its own. */
    ticket: () => counter += 1,
    /** An accepted answer replaces the kept one. An answer without a chat only removes it. */
    keep(ticket: number, from: string | undefined, threadId: string, show?: ChatShow) {
      if (from === undefined || from !== scope || ticket < cleared || ticket < (chats.get(threadId)?.ticket ?? 0)) return;
      chats.set(threadId, { ticket, show: show?.chat && show });
      for (const observer of observers) observer(threadId, show?.chat);
    },
    /** For what is kept beside this: each accepted answer, with the agent it names or none. */
    observe(observer: (threadId: string, chat?: ThreadLead) => void) { observers.add(observer); },
    drop,
    clear,
  };
}

export const threadChatCache = createThreadChatCache();
