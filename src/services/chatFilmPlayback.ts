import { AppState } from 'react-native';

// One film player in the whole app. A bubble takes it on a tap; taking it from
// another bubble turns that one back into its still. Pausing never starts anything.
type Player = { token: object; pause: () => void; release: () => void };
let active: Player | null = null;
let recording = false;
let installed = false;
const recorder = () => (require('./voiceRecordingEngine') as typeof import('./voiceRecordingEngine')).voiceRecorder;

function install() {
  if (installed) return;
  installed = true;
  AppState.addEventListener('change', (next) => { if (next !== 'active') pauseFilms(); });
  // A recording always wins, paused or not: it pauses the film, and no film starts while it is open.
  recorder().subscribe((capture) => {
    recording = Boolean(capture);
    if (recording) pauseFilms();
  });
}

/** False while a recording runs; the tap then does nothing. */
export function takeFilmPlayer(token: object, pause: () => void, release: () => void): boolean {
  install();
  if (recording || recorder().isActive()) return false;
  if (active && active.token !== token) {
    const previous = active;
    active = null;
    previous.release();
  }
  active = { token, pause, release };
  return true;
}
export function leaveFilmPlayer(token: object) {
  if (active?.token === token) active = null;
}
export function pauseFilms() {
  active?.pause();
}
export function holdsFilmPlayer(token: object) {
  return active?.token === token;
}
export function resetFilmPlayerForTests() {
  active = null; recording = false; installed = false;
}
