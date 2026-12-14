import { localizeUtcInText, type MdInline } from 'pentacle-chat-core';

// Message prose shows UTC times in the device zone. Only text converts, including text
// inside strong and em; code, links and breaks keep what was written. Without a valid
// message timestamp the nodes are returned as they are. timeZone is for tests only.
export function localizeInlineNodes(nodes: MdInline[], contextTimestamp?: string, timeZone?: string): MdInline[] {
  if (!contextTimestamp || !Number.isFinite(Date.parse(contextTimestamp))) return nodes;
  const localize = (items: MdInline[]): MdInline[] => items.map((node) => {
    if (node.type === 'text') return { ...node, value: localizeUtcInText(node.value, contextTimestamp, timeZone) };
    if (node.type === 'strong' || node.type === 'em') return { ...node, children: localize(node.children) };
    return node;
  });
  return localize(nodes);
}
