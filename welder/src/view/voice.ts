import { settings } from '../settings';

/**
 * The father's voice off screen: the browser's own speech in the language picked (a man's voice where there
 * is one, low and unhurried). Where the browser has no voice for it, the caller mumbles instead; the words
 * are always on screen as subtitles.
 */
let voices: SpeechSynthesisVoice[] = [];
const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
const load = () => {
  try {
    voices = synth ? synth.getVoices() : [];
  } catch {
    voices = [];
  }
};
load();
try {
  synth?.addEventListener('voiceschanged', load);
} catch {
  /* old browsers */
}

const MALE = /pavel|dmitr|yuri|maxim|male|муж|david|mark|george|daniel|james|fred|guy|ryan|thomas|alex/i;

/** Say a line aloud; false when the browser can't (no speech, no voice for the language, voice off). */
export function speak(text: string, lang: string): boolean {
  if (!synth || !settings.voice || settings.volume <= 0) return false;
  if (!voices.length) load();
  const pre = lang === 'ru' ? 'ru' : 'en';
  const own = voices.filter((v) => v.lang.toLowerCase().startsWith(pre));
  if (!own.length) return false;
  const v = own.find((x) => MALE.test(x.name)) ?? own[0];
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = v;
    u.lang = v.lang;
    u.rate = 0.86;
    // A woman's voice is all there is: pitch it down to something like a man's.
    u.pitch = MALE.test(v.name) ? 0.8 : 0.45;
    u.volume = Math.min(1, settings.volume * 1.1);
    synth.cancel();
    synth.speak(u);
    return true;
  } catch {
    return false;
  }
}
