import type { LiveDashboard } from '@visitor/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const visit = (id: string, over: object = {}) => ({
  id,
  code: `VIS-${id}`,
  status: 'PENDING_APPROVAL' as const,
  visitorName: `Visitor ${id}`,
  company: 'ABC Traders',
  photoUrl: null,
  hostName: 'Security gate',
  validFrom: '2026-11-28T04:30:00.000Z',
  validTo: '2026-11-28T08:30:00.000Z',
  checkedInAt: null,
  purpose: 'Raw material supply',
  purposeNote: 'Yarn lot 12',
  ...over,
});
const board = (pending: ReturnType<typeof visit>[]): LiveDashboard => ({ inside: [], expected: [], pending, needsCall: [] });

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
  return import('./requestAlerts');
}

describe('new request alerts', () => {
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

  it('rings for a new request only, not for those already waiting when the page opened', async () => {
    const { useRequestAlerts } = await load();
    const { rerender } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), { initialProps: { data: board([visit('a')]) } });
    expect(oscillators).toBe(0);
    rerender({ data: board([visit('a')]) });
    expect(oscillators).toBe(0);
    rerender({ data: board([visit('a'), visit('b')]) });
    expect(oscillators).toBe(2); // ding and dong
    rerender({ data: board([visit('b')]) });
    expect(oscillators).toBe(2);
  });

  it('shows the waiting count in the tab title', async () => {
    const { useRequestAlerts } = await load();
    const { rerender, unmount } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), { initialProps: { data: board([visit('a'), visit('b')]) } });
    expect(document.title).toBe('(2) Visitor BSM');
    rerender({ data: board([]) });
    expect(document.title).toBe('Visitor BSM');
    unmount();
  });

  it('sound can be turned off and stays off', async () => {
    const { useRequestAlerts } = await load();
    const { result, rerender } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), { initialProps: { data: board([]) } });
    act(() => result.current.setSound(false));
    expect(localStorage.getItem('visitor.alerts.sound')).toBe('off');
    rerender({ data: board([visit('a')]) });
    expect(oscillators).toBe(0);
    act(() => result.current.setSound(true));
    expect(oscillators).toBe(2); // a sample chime when turned back on
  });

  it('in another tab a pop-up names the visitor and opens the approvals list', async () => {
    const { useRequestAlerts } = await load();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const open = vi.fn();
    vi.spyOn(window, 'focus').mockImplementation(() => undefined);
    const { rerender } = renderHook(({ data }) => useRequestAlerts(data, open), { initialProps: { data: board([]) } });
    rerender({ data: board([visit('a')]) });
    expect(popups).toHaveLength(1);
    expect(popups[0].title).toBe('Visitor a is at the gate');
    expect(popups[0].body).toBe('ABC Traders · Raw material supply — Yarn lot 12');
    popups[0].onclick?.();
    expect(open).toHaveBeenCalled();
  });

  it('rings when a visitor walks straight in, but not for check-ins done at the desk', async () => {
    const { useRequestAlerts } = await load();
    const inside = (ids: string[]) => ({ inside: ids.map((id) => visit(id, { status: 'CHECKED_IN' })), expected: [], pending: [], needsCall: [] });
    const { rerender } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), {
      initialProps: { data: { ...inside([]), expected: [visit('e1', { status: 'APPROVED' })] } as LiveDashboard },
    });
    // The guard checks in someone who was expected: no chime.
    rerender({ data: inside(['e1']) as LiveDashboard });
    expect(oscillators).toBe(0);
    // Someone appears inside without ever waiting or being expected: chime.
    rerender({ data: inside(['e1', 'q1']) as LiveDashboard });
    expect(oscillators).toBe(2);
  });

  it('a pop-up names a visitor who walked straight in', async () => {
    const { useRequestAlerts } = await load();
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const { rerender } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), { initialProps: { data: board([]) } });
    rerender({ data: { ...board([]), inside: [visit('q1', { status: 'CHECKED_IN' })] } as LiveDashboard });
    expect(popups).toHaveLength(1);
    expect(popups[0].title).toBe('Visitor q1 went inside');
  });

  it('no pop-up while the desk tab is in front', async () => {
    const { useRequestAlerts } = await load();
    const { rerender } = renderHook(({ data }) => useRequestAlerts(data, () => undefined), { initialProps: { data: board([]) } });
    rerender({ data: board([visit('a')]) });
    expect(popups).toHaveLength(0);
    expect(oscillators).toBe(2);
  });
});
