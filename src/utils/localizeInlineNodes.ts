import { localizeUtcInText, type MdInline } from 'pentacle-chat-core';

// Message prose shows UTC times in the device zone. Only text converts, including text
// inside strong and em; code, links and breaks keep what was written. Without a valid
// message timestamp the nodes are returned as they are. timeZone is for tests only.
//
// Markup splits a line into nodes ("Dec 15 at **02:00 UTC**"), so each text node is
// converted with the line's earlier text in front of it and only its own part is kept:
// a time reads the same as it would in the plain text. When the earlier text converts
// differently with the node behind it, the node keeps what was written.
export function localizeInlineNodes(nodes: MdInline[], contextTimestamp?: string, timeZone?: string): MdInline[] {
  if (!contextTimestamp || !Number.isFinite(Date.parse(contextTimestamp))) return nodes;
  let before = '';
  const localize = (items: MdInline[]): MdInline[] => items.map((node) => {
    if (node.type === 'text') {
      const prefix = localizeUtcInText(before, contextTimestamp, timeZone);
      const joined = localizeUtcInText(before + node.value, contextTimestamp, timeZone);
      before += node.value;
      return { ...node, value: joined.startsWith(prefix) ? joined.slice(prefix.length) : node.value };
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
