const MODEL_ID_PATTERN = /^(?:claude|gpt)-([a-z0-9]+(?:[.-][a-z0-9]+)*)$/;

function titleCaseSegment(segment: string) {
  return segment.charAt(0).toUpperCase() + segment.slice(1);
}

export function modelDisplayName(modelId: string) {
  const match = MODEL_ID_PATTERN.exec(modelId);
  if (!match) return modelId.trim() || 'Unknown model';

  return match[1].split('-').reduce<string[]>((segments, segment) => {
    if (/^\d+$/.test(segment) && /^\d+(?:\.\d+)*$/.test(segments.at(-1) || '')) {
      segments[segments.length - 1] = `${segments.at(-1)}.${segment}`;
    } else {
      segments.push(titleCaseSegment(segment));
    }
    return segments;
  }, []).join(' ');
}

// Cursor's ids are its own: `auto` reads "Cursor Auto", any other id shows as sent.
export function providerModelDisplayName(provider: string | undefined, modelId: string) {
  if (String(provider || '').toLowerCase() !== 'cursor') return modelDisplayName(modelId);
  return modelId.trim() === 'auto' ? 'Cursor Auto' : modelId.trim() || 'Unknown model';
}

const PROVIDER_NAMES: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  composite: 'Assistant',
};

// The name a provider label shows; `fallback` is the surface's existing name for anything else.
export function providerDisplayName(provider: string, fallback: string) {
  return PROVIDER_NAMES[String(provider).toLowerCase()] ?? fallback;
}
