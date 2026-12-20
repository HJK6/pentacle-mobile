import type { MdInline } from 'pentacle-chat-core';

/** Preserve every displayed character while marking explicit web URLs as links. */
export function threadLiteralLinkNodes(text: string): MdInline[] {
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
