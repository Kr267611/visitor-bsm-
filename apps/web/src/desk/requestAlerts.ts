import type { LiveDashboard, VisitSummary } from '@visitor/shared';
import { useEffect, useRef, useState } from 'react';

const SOUND_KEY = 'visitor.alerts.sound';
const APP_TITLE = 'Visitor BSM';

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

/** A pop-up when the desk is in another tab or window. Clicking it opens the approvals list. */
function showPopup(fresh: VisitSummary[], open: () => void, walkedIn = false): void {
  if (popupState() !== 'granted' || document.visibilityState === 'visible') return;
  const first = fresh[0];
  const title = walkedIn
    ? fresh.length === 1
      ? `${first.visitorName} went inside`
      : `${fresh.length} visitors went inside`
    : fresh.length === 1
      ? `${first.visitorName} is at the gate`
      : `${fresh.length} visitors are at the gate`;
  try {
    const popup = new Notification(title, { body: describe(first), tag: 'visitor-request' });
    popup.onclick = () => {
      window.focus();
      open();
      popup.close();
    };
  } catch {
    // Some phones allow pop-ups only from an installed app; the sound and the tab title still work.
  }
}

/**
 * Tells the desk when a new request arrives: a chime, a pop-up when the desk is in another tab,
 * and the waiting count in the browser tab title. Requests already waiting when the page opens do not ring.
 */
export function useRequestAlerts(data: LiveDashboard | undefined, openApprovals: () => void) {
  const seen = useRef<Set<string> | null>(null);
  // Every visit the desk has seen on any list, to spot visitors who went straight in from the QR form.
  const known = useRef<Set<string> | null>(null);
  const [sound, setSound] = useState(soundOn);
  const open = useRef(openApprovals);
  open.current = openApprovals;

  useEffect(() => unlockSoundOnFirstTouch(), []);

  useEffect(() => {
    if (!data) return;
    const waiting = [...data.needsCall, ...data.pending];
    const before = seen.current;
    const knownBefore = known.current;
    seen.current = new Set(waiting.map((v) => v.id));
    known.current = new Set([...(knownBefore ?? []), ...[...waiting, ...data.expected, ...data.inside].map((v) => v.id)]);
    if (!before || !knownBefore) return;
    const fresh = waiting.filter((v) => !before.has(v.id));
    // Inside without ever waiting or being expected: let in by the QR form without approval.
    const walkedIn = data.inside.filter((v) => !knownBefore.has(v.id));
    if (!fresh.length && !walkedIn.length) return;
    if (sound) playChime();
    if (fresh.length) showPopup(fresh, () => open.current());
    else showPopup(walkedIn, () => open.current(), true);
  }, [data, sound]);

  const count = data ? data.pending.length + data.needsCall.length : 0;
  useEffect(() => {
    document.title = count ? `(${count}) ${APP_TITLE}` : APP_TITLE;
  }, [count]);
  useEffect(
    () => () => {
      document.title = APP_TITLE;
    },
    [],
  );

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
