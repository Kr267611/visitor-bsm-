import type { LiveDashboard, VisitSummary } from '@visitor/shared';
import { useEffect, useRef, useState } from 'react';

const SOUND_KEY = 'visitor.alerts.sound';

type AudioCtor = typeof AudioContext;

let audio: AudioContext | null = null;

function audioContext(): AudioContext | null {
  const Ctor: AudioCtor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  audio ??= new Ctor();
  return audio;
}

/**
 * Browsers keep sound off until the person touches the page once.
 * Any click or key press on the desk unlocks it for the rest of the session.
 */
export function unlockSoundOnFirstTouch(): () => void {
  const unlock = () => void audioContext()?.resume().catch(() => undefined);
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}

/** A soft two-tone "ding-dong", made in the browser (no sound file to download). */
export function playChime(): void {
  const ctx = audioContext();
  if (!ctx) return;
  void ctx.resume().catch(() => undefined);
  const start = ctx.currentTime + 0.02;
  [
    { freq: 988, at: 0 },
    { freq: 784, at: 0.28 },
  ].forEach(({ freq, at }) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start + at);
    gain.gain.exponentialRampToValueAtTime(0.35, start + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.6);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start + at);
    osc.stop(start + at + 0.65);
  });
}

export function soundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Without storage the setting lasts until the page reloads.
  }
}

export type PopupState = 'unsupported' | 'default' | 'granted' | 'denied';

export function popupState(): PopupState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

function describe(visit: VisitSummary): string {
  const purpose = visit.purposeNote ? `${visit.purpose} — ${visit.purposeNote}` : visit.purpose;
  return [visit.company, purpose].filter(Boolean).join(' · ');
}

/** A pop-up when the desk is in another tab or window. Clicking it opens the list of visitors inside. */
function showPopup(arrived: VisitSummary[], open: () => void): void {
  if (popupState() !== 'granted' || document.visibilityState === 'visible') return;
  const first = arrived[0];
  const title = arrived.length === 1 ? `${first.visitorName} went inside` : `${arrived.length} visitors went inside`;
  try {
    const popup = new Notification(title, { body: describe(first), tag: 'visitor-arrival' });
    popup.onclick = () => {
      window.focus();
      open();
      popup.close();
    };
  } catch {
    // Some phones allow pop-ups only from an installed app; the sound still works.
  }
}

/**
 * Tells the gate when a visitor goes straight in, from the QR form or as a walk-in: a chime, and a pop-up when the desk
 * is in another tab. Visitors already inside when the page opens, and expected ones the guard checks in, do not ring.
 */
export function useArrivalAlerts(data: LiveDashboard | undefined, openInside: () => void) {
  // Every visit the desk has seen on any list.
  const known = useRef<Set<string> | null>(null);
  const [sound, setSound] = useState(soundOn);
  const open = useRef(openInside);
  open.current = openInside;

  useEffect(() => unlockSoundOnFirstTouch(), []);

  useEffect(() => {
    if (!data) return;
    const before = known.current;
    known.current = new Set([...(before ?? []), ...[...data.expected, ...data.inside].map((v) => v.id)]);
    if (!before) return;
    const arrived = data.inside.filter((v) => !before.has(v.id));
    if (!arrived.length) return;
    if (sound) playChime();
    showPopup(arrived, () => open.current());
  }, [data, sound]);

  return {
    sound,
    setSound(on: boolean) {
      setSoundOn(on);
      setSound(on);
      // Turning sound on is a click, so the browser allows a sample right away.
      if (on) playChime();
    },
  };
}
