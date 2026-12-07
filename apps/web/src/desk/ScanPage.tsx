import { GateResult, NetworkError } from '@visitor/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { errorMessage, useApi } from '../api';
import { PageHeader } from '../ui/Page';
import { CameraError, CameraErrorReason, startQrCamera } from './qrCamera';
import { GateSelect, useGateChoice } from './useGateChoice';
import { DASHBOARD_KEY } from './useLiveSite';

type Mode = 'OUT' | 'IN';

/** The camera sees the same QR many times a second. A pass is sent again only after being out of view this long. */
const COOLDOWN_MS = 3000;

const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

const CAMERA_HELP: Record<CameraErrorReason, string> = {
  denied: 'Camera permission is blocked. Allow the camera for this site in your browser settings, then reload this page.',
  missing: 'No camera was found on this device.',
  unsupported: 'This browser cannot open the camera. Use Chrome or Safari.',
};

type Outcome = { ok: true; result: GateResult; at: Date } | { ok: false; message: string };

function OutcomeCard({ outcome }: { outcome: Outcome }) {
  if (!outcome.ok) {
    return (
      <div role="alert" className="scan-outcome scan-outcome-bad">
        <strong>Not done</strong>
        <span>{outcome.message}</span>
      </div>
    );
  }
  const { result, at } = outcome;
  const out = result.result === 'CHECKED_OUT';
  return (
    <div role="status" className="scan-outcome scan-outcome-good">
      <strong className="scan-outcome-title">{out ? 'Checked out' : 'Checked in'}</strong>
      <span className="scan-outcome-name">{result.visitor.name}</span>
      {result.visitor.company && <span className="muted">{result.visitor.company}</span>}
      <span>
        {out ? 'Left at' : 'Came in at'} {TIME.format(at)}
        {!out && result.host ? ` · Host: ${result.host}` : ''}
      </span>
      {out && result.gatePassNo && (
        <span>
          Gate pass <span className="mono">{result.gatePassNo}</span>
        </span>
      )}
      {out && <Link to={`/desk/gate-pass/${result.visitId}`}>Print gate pass</Link>}
    </div>
  );
}

export function ScanPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const { gates, gateId, setGateId } = useGateChoice();
  const [mode, setMode] = useState<Mode>('OUT');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [cameraError, setCameraError] = useState<CameraErrorReason | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const last = useRef<{ code: string; at: number } | null>(null);
  // After a network failure we cannot tell whether the scan went through: a rescan reuses the same id.
  const eventIds = useRef(new Map<string, string>());
  // The camera callback is set up once; it reads the current mode and gate from here.
  const current = useRef({ mode, gateId });
  current.current = { mode, gateId };

  const onCode = useCallback(
    async (code: string) => {
      const { mode, gateId } = current.current;
      const now = Date.now();
      // `at` is when this code was last seen. While it stays in view it is never sent again;
      // once it has been out of view for the cooldown, showing it again counts as a new scan.
      const seenRecently = last.current?.code === code && now - last.current.at < COOLDOWN_MS;
      last.current = { code, at: now };
      if (seenRecently || busy.current || !gateId) return;
      busy.current = true;
      const key = `${code}|${mode}`;
      const clientEventId = eventIds.current.get(key) ?? crypto.randomUUID();
      eventIds.current.set(key, clientEventId);
      try {
        const result = await api.gate.scan({ qr: code, gateId, mode, clientEventId });
        eventIds.current.delete(key);
        setOutcome({ ok: true, result, at: new Date() });
        navigator.vibrate?.(120);
        void queryClient.invalidateQueries({ queryKey: DASHBOARD_KEY });
      } catch (error) {
        if (!(error instanceof NetworkError)) eventIds.current.delete(key);
        setOutcome({ ok: false, message: errorMessage(error) });
        navigator.vibrate?.([60, 60, 60]);
      } finally {
        busy.current = false;
      }
    },
    [api, queryClient],
  );

  // The camera starts once we know the gate, so no scan is dropped while the gate list loads.
  const ready = !!gateId;
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    startQrCamera(video.current as HTMLVideoElement, (code) => void onCode(code)).then(
      (stopCamera) => {
        if (cancelled) stopCamera();
        else stop = stopCamera;
      },
      (error) => {
        if (!cancelled) setCameraError(error instanceof CameraError ? error.reason : 'unsupported');
      },
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [onCode, ready]);

  return (
    <>
      <PageHeader
        title="Scan pass"
        subtitle="Point the camera at the visitor's QR pass. Exit checks them out and records the time."
        actions={<GateSelect gates={gates} gateId={gateId} onChange={setGateId} />}
      />
      <div className="scan-modes" role="group" aria-label="Scan for">
        <button type="button" aria-pressed={mode === 'OUT'} className={mode === 'OUT' ? 'primary' : ''} onClick={() => setMode('OUT')}>
          Exit
        </button>
        <button type="button" aria-pressed={mode === 'IN'} className={mode === 'IN' ? 'primary' : ''} onClick={() => setMode('IN')}>
          Entry
        </button>
      </div>
      {gates && gates.length === 0 ? (
        <section className="panel scan-help">
          <p role="alert">This premises has no gate yet. An admin can add one under Premises &amp; gates.</p>
        </section>
      ) : cameraError ? (
        <section className="panel scan-help">
          <p role="alert">{CAMERA_HELP[cameraError]}</p>
          <p>
            Meanwhile, check visitors out by hand from the <Link to="/desk/inside">Inside list</Link>.
          </p>
        </section>
      ) : (
        <div className="scan-camera">
          <video ref={video} muted playsInline aria-label="Camera" />
          <span className="scan-frame" aria-hidden="true" />
        </div>
      )}
      {outcome && <OutcomeCard outcome={outcome} />}
    </>
  );
}
