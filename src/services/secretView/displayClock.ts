// Elapsed time for the 60 second display only. A wall clock step cannot move it.
// Card, challenge and RPC expiration stay on the epoch clock.
export function displayNow(): number {
  const now = globalThis.performance?.now?.();
  return typeof now === 'number' ? now : NaN;
}
