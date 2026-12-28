// True when text appears anywhere inside value. Follows arrays, objects, Maps, Sets and errors, and survives cycles.
export function carriesText(value: unknown, text: string, seen = new WeakSet<object>()): boolean {
  if (typeof value === 'string') return value.includes(text);
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (value instanceof Error) return carriesText([value.message, value.stack], text, seen);
  if (value instanceof Map) return carriesText([...value.keys(), ...value.values()], text, seen);
  if (value instanceof Set) return carriesText([...value], text, seen);
  return Object.entries(value).some(([key, item]) => key.includes(text) || carriesText(item, text, seen));
}
