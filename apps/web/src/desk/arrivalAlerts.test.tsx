import type { LiveDashboard } from '@visitor/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visit = (id: string, over: object = {}) => ({
  id,
  code: `VIS-${id}`,
  status: 'CHECKED_IN' as const,
  visitorName: `Visitor ${id}`,
  company: 'ABC Traders',
  photoUrl: null,
  hostName: 'Anita Singh',
  premisesName: 'Head Office',
  validFrom: '2026-11-28T04:30:00.000Z',
  validTo: '2026-11-28T08:30:00.000Z',
  checkedInAt: '2026-11-28T04:30:00.000Z',
  purpose: 'Raw material supply',
  purposeNote: 'Yarn lot 12',
  ...over,
});
const board = (inside: string[], expected: string[] = []): LiveDashboard => ({
  inside: inside.map((id) => visit(id)),
  expected: expected.map((id) => visit(id, { status: 'APPROVED', checkedInAt: null })),
  pending: [],
  needsCall: [],
});

let oscillators = 0;
class FakeAudio {
  currentTime = 0;
  destination = {};
  resume = vi.fn(async () => undefined);
  createOscillator() {
    oscillators += 1;
    return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n, start: vi.fn(), stop: vi.fn() };
  }
  createGain() {
    const node = { gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (n: unknown) => n };
    return node;
  }
}

const popups: { title: string; body?: string; onclick?: () => void }[] = [];
class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = vi.fn(async () => 'granted');
  onclick?: () => void;
  constructor(
    public title: string,
    opts: { body?: string },
  ) {
    popups.push(Object.assign(this, { body: opts.body }));
  }
  close() {}
}

async function load() {
  vi.resetModules();
  return import('./arrivalAlerts');
}

describe('arrival alerts', () => {
  beforeEach(() => {
    oscillators = 0;
    popups.length = 0;
    localStorage.clear();
    vi.stubGlobal('AudioContext', FakeAudio);
    vi.stubGlobal('Notification', FakeNotification);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('rings when a visitor goes in, but not for those already inside when the page opened', async () => {
    const { useArrivalAlerts } = await load();
    const { rerender } = renderHook(({ data }) => useArrivalAlerts(data, () => undefined), { initialProps: { data: board(['a']) } });
    expect(oscillators).toBe(0);
    rerender({ data: board(['a']) });
    expect(oscillators).toBe(0);
    rerender({ data: board(['a', 'b']) });
    expect(oscillators).toBe(2); // ding and dong
    rerender({ data: board(['b']) });
    expect(oscillators).toBe(2);
  });

  it('does not ring for an expected visitor the guard checks in', async () => {
    const { useArrivalAlerts } = await load();
    const { rerender } = renderHook(({ data }) => useArrivalAlerts(data, () => undefined), { initialProps: { data: board([], ['e1']) } });
    rerender({ data: board(['e1']) });
    expect(oscillators).toBe(0);
    rerender({ data: board(['e1', 'q1']) });
    expect(oscillators).toBe(2);
  });

  it('sound can be turned off and stays off', async () => {
    const { useArrivalAlerts } = await load();
    const { result, rerender } = renderHook(({ data }) => useArrivalAlerts(data, () => undefined), { initialProps: { data: board([]) } });
    act(() => result.current.setSound(false));
    expect(localStorage.getItem('visitor.alerts.sound')).toBe('off');
    rerender({ data: board(['a']) });
    expect(oscillators).toBe(0);
    act(() => result.current.setSound(true));
    expect(oscillators).toBe(2); // a sample chime when turned back on
  });

  it('in another tab a pop-up names the visitor and opens the list', async () => {
    const { useArrivalAlerts } = await load();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const open = vi.fn();
    vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    const { rerender } = renderHook(({ data }) => useArrivalAlerts(data, open), { initialProps: { data: board([]) } });
    rerender({ data: board(['a']) });
    expect(popups).toHaveLength(1);
    expect(popups[0].title).toBe('Visitor a went inside');
    expect(popups[0].body).toBe('ABC Traders · Raw material supply — Yarn lot 12');
    popups[0].onclick?.();
    expect(open).toHaveBeenCalled();
    rerender({ data: board(['a', 'b', 'c']) });
    expect(popups[1].title).toBe('2 visitors went inside');
  });

  it('no pop-up while the desk tab is in front', async () => {
    const { useArrivalAlerts } = await load();
    const { rerender } = renderHook(({ data }) => useArrivalAlerts(data, () => undefined), { initialProps: { data: board([]) } });
    rerender({ data: board(['a']) });
    expect(popups).toHaveLength(0);
    expect(oscillators).toBe(2);
  });
});
