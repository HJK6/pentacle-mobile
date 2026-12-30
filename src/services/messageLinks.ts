import { router } from 'expo-router';
import { Linking } from 'react-native';
import type { MdInline } from 'pentacle-chat-core';
import { openExistingThread } from './threadNavigation';

export function openMessageLink(href: string): void {
  const thread = /^\/next\/\?thread=(thr-[a-f0-9]{32})$/.exec(href);
  if (thread) openExistingThread(thread[1], router.push);
  else void Linking.openURL(href).catch(() => undefined);
}

/** Preserve every displayed character while marking explicit web URLs as links. */
export function messageLinkNodes(text: string): MdInline[] {
  const nodes: MdInline[] = [];
  const pattern = /https?:\/\/[^\s<>"']+/gi;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    let href = match[0];
    while (/[.,!?;:]$/.test(href)) href = href.slice(0, -1);
    while (href.endsWith(')') && (href.match(/\)/g)?.length ?? 0) > (href.match(/\(/g)?.length ?? 0)) href = href.slice(0, -1);
    try {
      const parsed = new URL(href);
      if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) continue;
    } catch { continue; }
    if (start > offset) nodes.push({ type: 'text', value: text.slice(offset, start) });
    nodes.push({ type: 'link', href, children: [{ type: 'text', value: href }] });
    offset = start + href.length;
  }
  if (offset < text.length || !nodes.length) nodes.push({ type: 'text', value: text.slice(offset) });
  return nodes;
}
