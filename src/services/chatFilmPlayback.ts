import { createContext } from 'react';
import { AppState } from 'react-native';

// A covered conversation stays mounted to retain its position and draft.
export const FilmVisibility = createContext(true);

// One film player in the whole app. A bubble takes it on a tap; taking it from
// another bubble turns that one back into its still. Only a fresh tap can start a new player.
type Player = { token: object; release: () => void };
let active: Player | null = null;
let recording = false;
let foreground = true;
let installed = false;
const recorder = () => (require('./voiceRecordingEngine') as typeof import('./voiceRecordingEngine')).voiceRecorder;

function install() {
  if (installed) return;
  installed = true;
  foreground = !AppState.currentState || AppState.currentState === 'active';
  AppState.addEventListener('change', next => {
    foreground = next === 'active';
    if (!foreground) releasePlayer();
  });
  // A paused recording still owns the audio session.
  recorder().subscribe((capture) => {
    recording = Boolean(capture);
    if (recording) releasePlayer();
  });
}

/** False while a recording runs; the tap then does nothing. */
export function takeFilmPlayer(token: object, release: () => void): boolean {
  install();
  if (!foreground || recording || recorder().isActive()) return false;
  if (active && active.token !== token) releasePlayer();
  active = { token, release };
  return true;
}
export function leaveFilmPlayer(token: object) {
  if (active?.token === token) active = null;
}
function releasePlayer() {
  const previous = active;
  active = null;
  previous?.release();
}
export function holdsFilmPlayer(token: object) {
  return active?.token === token;
}
export function resetFilmPlayerForTests() {
  active = null; recording = false; installed = false;
}
