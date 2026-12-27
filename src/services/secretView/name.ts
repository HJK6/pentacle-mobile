// Match the service grammar exactly. Never normalize the signed identity.
export function isSecretViewName(name: unknown): name is string {
  if (typeof name !== 'string' || name.length > 1290 || !name.startsWith('/')) return false;
  const parts = name.slice(1).split('/');
  return parts.length >= 2 && parts.length <= 10 && parts[0].toLowerCase() !== 'aws' &&
    parts.every((part) => part !== '.' && part !== '..' && /^[A-Za-z0-9_.-]{1,128}$/.test(part));
}
