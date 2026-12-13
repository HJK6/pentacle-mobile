import { useEffect, useState } from 'react';
import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import { fetchBlobBase64 } from '../../../services/pentacleStream';

// Pictures of a card load through the existing blob read and stay cached for the life of the
// app session, so stepping through a review does not read a screen twice. A failure is not cached.
const cache = new Map<string, Promise<string>>();
const CACHE_LIMIT = 48;

export function loadQuestionPicture(blob: PentacleQuestionBlob): Promise<string> {
  const known = cache.get(blob.sha);
  if (known) return known;
  const pending = fetchBlobBase64(blob.sha).then((fetched) => {
    if (!fetched?.content_b64) throw new Error('empty picture');
    return `data:${blob.mime};base64,${fetched.content_b64}`;
  });
  cache.set(blob.sha, pending);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  pending.catch(() => { if (cache.get(blob.sha) === pending) cache.delete(blob.sha); });
  return pending;
}

export function clearQuestionPictures() { cache.clear(); }
export function forgetQuestionPicture(sha: string) { cache.delete(sha); }

// Screenshot fixtures carry no blob store: they hand a card its pictures directly.
export function seedQuestionPicture(sha: string, uri: string) { cache.set(sha, Promise.resolve(uri)); }

// The picture's data URI, or null while it loads and after it failed; the caller draws a placeholder.
export function useQuestionPicture(blob: PentacleQuestionBlob | null | undefined) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setUri(null);
    setFailed(false);
    if (!blob) return undefined;
    let live = true;
    loadQuestionPicture(blob).then((next) => { if (live) setUri(next); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [blob?.sha, blob?.mime]); // eslint-disable-line react-hooks/exhaustive-deps
  return { uri, failed };
}
