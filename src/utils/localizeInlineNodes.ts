import { localizeUtcInText, type MdInline } from 'pentacle-chat-core';

// Message prose shows UTC times in the device zone. Only text converts, including text
// inside strong and em; code, links and breaks keep what was written. Without a valid
// message timestamp the nodes are returned as they are. timeZone is for tests only.
//
// Markup splits a line into nodes ("Dec 15 at **02:00 UTC**"), so each text node is
// converted with the line's earlier text as context: a time reads the same as it would
// in the plain text.
export function localizeInlineNodes(nodes: MdInline[], contextTimestamp?: string, timeZone?: string): MdInline[] {
  if (!contextTimestamp || !Number.isFinite(Date.parse(contextTimestamp))) return nodes;
  let before = '';
  const localize = (items: MdInline[]): MdInline[] => items.map((node) => {
    if (node.type === 'text') {
      const value = localizeUtcInText(node.value, contextTimestamp, timeZone, before);
      before += node.value;
      return { ...node, value };
    }
    if (node.type === 'strong' || node.type === 'em') return { ...node, children: localize(node.children) };
    before += plainText([node]);
    return node;
  });
  return localize(nodes);
}

function plainText(nodes: MdInline[]): string {
  return nodes.map((node) => {
    if (node.type === 'text' || node.type === 'code') return node.value;
    if (node.type === 'break') return '\n';
    return 'children' in node ? plainText(node.children) : '';
  }).join('');
}
