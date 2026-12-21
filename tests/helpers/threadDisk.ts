import { OUTBOX_MAX_BYTES } from '../../src/services/outboxStore';
import type { VoiceTakeIO } from '../../src/services/voiceTakeStore';

export function disk() {
  let n = 0;
  const files = new Map<string, string>(),
    dirs = new Set<string>();
  const io: VoiceTakeIO = {
    root: 'file:///documents/outbox-v1/',
    cacheRoot: 'file:///cache/',
    now: () => 1000,
    uuid: () => `123e4567-e89b-42d3-a456-${String(++n).padStart(12, '0')}`,
    stat: async (p) => ({
      exists: files.has(p) || dirs.has(p) || dirs.has(p + '/'),
      size: files.get(p)?.length ?? 0,
      directory: dirs.has(p) || dirs.has(p + '/'),
    }),
    list: async (p) => [
      ...new Set(
        [...files.keys(), ...dirs]
          .filter((k) => k.startsWith(p) && k !== p)
          .map((k) => k.slice(p.length).split('/')[0]),
      ),
    ],
    mkdir: async (p) => {
      for (let i = 8; i < p.length; i++) if (p[i] === '/') dirs.add(p.slice(0, i + 1));
      dirs.add(p);
    },
    read: async (p) => {
      if (!files.has(p)) throw Error('ENOENT');
      return files.get(p)!;
    },
    write: async (p, s) => {
      files.set(p, s);
    },
    move: async (a, b) => {
      if (!files.has(a)) throw Error('ENOENT');
      files.set(b, files.get(a)!);
      files.delete(a);
    },
    copy: async (a, b) => {
      if (!files.has(a)) throw Error('ENOENT');
      files.set(b, files.get(a)!);
    },
    remove: async (p) => {
      for (const k of [...files.keys()])
        if (k === p || k.startsWith(p.endsWith('/') ? p : p + '/')) files.delete(k);
      dirs.delete(p);
    },
    free: async () => OUTBOX_MAX_BYTES * 2,
    inspect: async (p) => ({
      bytes: files.get(p)!.length,
      sha256: 'a'.repeat(64),
    }),
  };
  return { io, files, dirs };
}
