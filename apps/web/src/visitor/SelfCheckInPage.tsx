import { ApiError, GeoPosition, NetworkError, normalizeIndianPhone, Party, SelfCheckInHost, SelfCheckInSession } from '@visitor/shared';
import { useQuery } from '@tanstack/react-query';
import { ChangeEvent, FormEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorMessage, useApi } from '../api';
import { SERVER_STARTING, STARTING_NOTICE_MS, waitForServer } from '../auth/waitForServer';
import { compressPhoto, PhotoError } from './compressPhoto';
import { PartyForm } from './PartyForm';
import { PartyPicker } from './PartyPicker';

type Step = 'form' | 'otp' | 'checked-in';

/** Browser location for premises with a geofence. Rejects with a visitor-friendly message. */
function currentPosition(): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This browser cannot share your location. Please ask reception for help.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      () => reject(new Error('Please allow location access so we can confirm you are at the premises.')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  });
}

const requestKey = (business: string, premises: string) => `visitor.request.${business}/${premises}`;

/** The last request sent from this phone, so a visitor who closed the page can open it again. */
function rememberRequest(business: string, premises: string, token: string) {
  try {
    localStorage.setItem(requestKey(business, premises), token);
  } catch {
    // Private mode: the visitor keeps the page open instead.
  }
}

function earlierRequest(business: string, premises: string): string | null {
  try {
    return localStorage.getItem(requestKey(business, premises));
  } catch {
    return null;
  }
}

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <main className="visitor-page">
      <div className="visitor-card">
        <div className="form-card">
          <div className="stack" style={{ gap: 4 }}>
            {subtitle && <div className="eyebrow">{subtitle}</div>}
            <h1>{title}</h1>
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}

/**
 * Visitor self check-in from the premises QR poster. The visitor fills the whole form first,
 * then an OTP proves the phone and the request goes to the reception desk. Once approved,
 * the visitor's status page becomes the gate pass.
 */
export function SelfCheckInPage() {
  const { business = '', premises = '' } = useParams();
  const api = useApi();
  const navigate = useNavigate();
  const desk = useMemo(() => api.selfCheckIn(business, premises), [api, business, premises]);
  const info = useQuery({
    queryKey: ['self-checkin', business, premises],
    queryFn: async () => {
      try {
        return await desk.info();
      } catch (e) {
        if (!(e instanceof NetworkError)) throw e;
        // The server may be asleep: the first visitor after a quiet spell wakes it.
        await waitForServer(api.health);
        return desk.info();
      }
    },
    retry: false,
  });
  const [starting, setStarting] = useState(false);

  const [step, setStep] = useState<Step>('form');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [purpose, setPurpose] = useState('');
  const [about, setAbout] = useState('');
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [otp, setOtp] = useState('');
  const [session, setSession] = useState<SelfCheckInSession | null>(null);
  const [host, setHost] = useState<SelfCheckInHost | null>(null);
  const [hostQuery, setHostQuery] = useState('');
  const [hostResults, setHostResults] = useState<SelfCheckInHost[]>([]);
  const [party, setParty] = useState<Party | null>(null);
  const [fullForm, setFullForm] = useState(false);
  const [location, setLocation] = useState<GeoPosition | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uploadedKey = useRef<string | null>(null);
  const [earlier] = useState(() => earlierRequest(business, premises));

  useEffect(() => {
    if (!info.isPending) return;
    const notice = setTimeout(() => setStarting(true), STARTING_NOTICE_MS);
    return () => clearTimeout(notice);
  }, [info.isPending]);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(e instanceof ApiError || !(e instanceof Error) ? errorMessage(e) : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhoto(null);
    setPreview(null);
    uploadedKey.current = null;
    try {
      const compressed = await compressPhoto(file);
      setPhoto(compressed);
      setPreview(URL.createObjectURL(compressed));
    } catch (e) {
      setError(e instanceof PhotoError ? e.message : 'This photo cannot be used. Please take a new one with the camera.');
    }
  }

  // Choosing whom to meet: on the no-OTP form. Required when visitors go straight in without approval.
  const canPickHost = info.data?.verifyPhone === false;
  const hostRequired = canPickHost && info.data?.needsApproval === false;
  const formReady =
    !!name.trim() && !!phone.trim() && !!purpose && about.trim().length >= 3 && !!photo && consent && (!hostRequired || !!host);

  /** A session for this number, and where it started. Started once, for the host search or the request, then reused. */
  async function ensureSession(): Promise<{ current: SelfCheckInSession; where: GeoPosition | undefined }> {
    if (session) return { current: session, where: location };
    const normalized = normalizeIndianPhone(phone);
    if (!normalized) throw new Error('Enter your mobile number first, then search for the person.');
    const where = info.data?.needsLocation ? await currentPosition() : undefined;
    setLocation(where);
    const started: SelfCheckInSession = { ...(await desk.start({ phone: normalized, location: where })), visitor: null, activeVisit: null };
    setSession(started);
    return { current: started, where };
  }

  async function searchHosts(q: string) {
    setHostQuery(q);
    if (q.trim().length < 2) {
      setHostResults([]);
      return;
    }
    try {
      setError(null);
      const { current } = await ensureSession();
      setHostResults(await desk.hosts(current.sessionToken, q.trim()));
    } catch (e) {
      setHostResults([]);
      setError(e instanceof ApiError || !(e instanceof Error) ? errorMessage(e) : e.message);
    }
  }

  /** Sends a check-in and opens its page, which shows the pass or the status. */
  async function openVisit(checkIn: () => Promise<{ token: string }>) {
    try {
      const { token } = await checkIn();
      rememberRequest(business, premises, token);
      navigate(`/v/${token}`, { replace: true });
    } catch (e) {
      // An expired session needs a new OTP; anything else can be retried as is.
      if (e instanceof ApiError && e.status === 401) {
        setSession(null);
        setOtp('');
      }
      throw e;
    }
  }

  /** Sends the full form to the desk with a verified session. */
  function sendRequest(current: SelfCheckInSession, where: GeoPosition | undefined) {
    return openVisit(async () => {
      // On retry, do not upload the photo again.
      if (photo) uploadedKey.current ??= (await desk.uploadPhoto(current.sessionToken, photo)).key;
      return desk.checkIn(current.sessionToken, {
        name: name.trim(),
        // A picked party is saved as the company by the server.
        company: party ? undefined : company.trim() || undefined,
        partyId: party?.id,
        purpose,
        purposeNote: about.trim(),
        hostId: host?.id,
        photoKey: uploadedKey.current ?? undefined,
        consent,
        location: where,
      });
    });
  }

  /** The short form for regular parties. Tapping its button is the consent. */
  function submitParty(event: FormEvent) {
    event.preventDefault();
    if (!party || busy) return;
    if (!normalizeIndianPhone(phone)) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    void run(async () => {
      const { current, where } = await ensureSession();
      await openVisit(() => desk.partyCheckIn(current.sessionToken, { partyId: party.id, consent: true, location: where }));
    });
  }

  function changePhone(value: string) {
    setPhone(value);
    // A new number has to be verified again.
    if (session) setSession(null);
    setHost(null);
    setHostResults([]);
  }

  function submitForm(event: FormEvent) {
    event.preventDefault();
    if (!formReady || busy) return;
    const normalized = normalizeIndianPhone(phone);
    if (!normalized) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    void run(async () => {
      if (session) {
        // Session already there (the visitor went back to fix a detail).
        await sendRequest(session, location);
        return;
      }
      if (!info.data?.verifyPhone) {
        // No OTP here: the request goes straight to the gate, which approves it.
        const { current, where } = await ensureSession();
        await sendRequest(current, where);
        return;
      }
      await desk.requestOtp(normalized);
      setOtp('');
      setStep('otp');
    });
  }

  function verify(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      if (session) {
        await sendRequest(session, location);
        return;
      }
      const where = info.data?.needsLocation ? await currentPosition() : undefined;
      setLocation(where);
      let result: SelfCheckInSession;
      try {
        result = await desk.verify({ phone, otp, location: where });
      } catch (e) {
        setOtp('');
        throw e;
      }
      setSession(result);
      const active = result.activeVisit;
      if (active?.status === 'CHECKED_IN') {
        setStep('checked-in');
      } else if (active) {
        // An open visit already exists here: its page shows the pass or the status.
        navigate(`/v/${active.token}`, { replace: true });
      } else {
        await sendRequest(result, where);
      }
    });
  }

  const alert = error && (
    <p role="alert" className="error">
      {error}
    </p>
  );

  if (info.isPending) {
    return (
      <Shell title="Loading…">
        {starting && (
          <p role="status" className="muted">
            {SERVER_STARTING}
          </p>
        )}
      </Shell>
    );
  }
  if (info.isError) {
    const missing = info.error instanceof ApiError && info.error.status === 404;
    return (
      <Shell title={missing ? 'This check-in link is not valid' : 'Something went wrong'}>
        {!missing && <p className="muted">{errorMessage(info.error)}</p>}
      </Shell>
    );
  }
  const place = info.data;
  const subtitle = `${place.businessName} · ${place.premisesName}`;

  if (place.status === 'unavailable') {
    return (
      <Shell title="Currently unavailable" subtitle={subtitle}>
        <p className="muted">Self check-in is not available right now. Please contact reception.</p>
      </Shell>
    );
  }
  if (place.status === 'closed') {
    return (
      <Shell title="Closed for visitors" subtitle={subtitle}>
        <p className="muted">
          Check-in is open from {place.visitStart ?? '00:00'} to {place.visitEnd ?? '24:00'}. Please contact reception.
        </p>
      </Shell>
    );
  }

  // Only the guard checks visitors out, by scanning their pass at the gate.
  if (step === 'checked-in' && session?.activeVisit) {
    return (
      <Shell title="You are checked in" subtitle={subtitle}>
        <p className="muted">Leaving? Show your pass to the guard at the gate.</p>
        <Link to={`/v/${session.activeVisit.token}`} className="button-link">
          Show my pass
        </Link>
        {alert}
      </Shell>
    );
  }

  if (step === 'otp') {
    return (
      <Shell title="Enter the OTP" subtitle={subtitle}>
        <p className="muted">
          {session
            ? 'Your number is verified. Send your request again.'
            : `We sent a 6-digit code to ${phone}. Your request goes to the reception desk once you verify.`}
          {!session && place.needsLocation && ' We will also check that you are at the premises.'}
        </p>
        <form className="stack" onSubmit={verify}>
          {!session && (
            <>
              <label htmlFor="sc-otp">OTP</label>
              <input
                id="sc-otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                required
              />
            </>
          )}
          {alert}
          <button type="submit" className="primary" disabled={busy || (!session && otp.length !== 6)}>
            {busy ? 'Please wait…' : session ? 'Send request' : 'Verify and send request'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              setError(null);
              setStep('form');
            }}
          >
            {session ? 'Edit my details' : 'Edit details or change number'}
          </button>
        </form>
      </Shell>
    );
  }

  const partyTab = !!place.partyForm && !fullForm;
  function switchForm(full: boolean) {
    setFullForm(full);
    setError(null);
  }

  return (
    <Shell title="Visitor check-in" subtitle={subtitle}>
      {place.partyForm && (
        <div className="tabs" role="tablist" aria-label="Who is visiting">
          <button type="button" role="tab" aria-selected={partyTab} onClick={() => switchForm(false)}>
            Party / Marka
          </button>
          <button type="button" role="tab" aria-selected={!partyTab} onClick={() => switchForm(true)}>
            Other visitor
          </button>
        </div>
      )}
      <p className="muted">
        {partyTab
          ? place.needsApproval
            ? 'Regular party? Pick your party and send. The security guard at the gate will let you in. No app needed.'
            : 'Regular party? Pick your party and go in. No app needed.'
          : place.verifyPhone
          ? 'Fill in your details. We will then send an OTP to your mobile. No app needed.'
          : place.needsApproval === false
            ? 'Fill in your details and send. Then you can go in and wait; the person you came to meet is told. No app needed.'
            : 'Fill in your details and send. The security guard at the gate will approve your request. No app needed.'}
      </p>
      {earlier && (
        <Link to={`/v/${earlier}`} className="notice notice-link">
          You already sent a request from this phone. Open it
        </Link>
      )}
      {partyTab ? (
        <PartyForm
          party={party}
          onParty={setParty}
          search={desk.parties}
          phone={phone}
          onPhone={changePhone}
          needsApproval={place.needsApproval}
          busy={busy}
          alert={alert}
          onSubmit={submitParty}
        />
      ) : (
        <form className="stack" onSubmit={submitForm}>
          <label htmlFor="sc-name">Your name</label>
          <input id="sc-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />

          <label htmlFor="sc-phone">Mobile number</label>
          <input
            id="sc-phone"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => changePhone(e.target.value)}
            required
          />

          <PartyPicker
            id="sc-party"
            label="Party or marka"
            hint="Regular party? Type your party name or marka and pick it from the list. Others leave this blank."
            party={party}
            onChange={setParty}
            search={desk.parties}
          />

          {!party && (
            <>
              <label htmlFor="sc-company">Company or firm</label>
              <input
                id="sc-company"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                autoComplete="organization"
                placeholder="e.g. ABC Traders (leave blank if personal)"
              />
            </>
          )}

          <label htmlFor="sc-purpose">Purpose of visit</label>
          <select id="sc-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} required>
            <option value="">Choose the purpose</option>
            {place.purposes.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <label htmlFor="sc-about">About your visit</label>
          <textarea
            id="sc-about"
            rows={3}
            maxLength={300}
            value={about}
            onChange={(e) => setAbout(e.target.value)}
            placeholder={
              canPickHost ? 'e.g. Yarn delivery for order 452' : 'Write the details and who you want to meet, e.g. Yarn delivery for order 452, to meet the weaving master'
            }
            required
          />
          {place.needsApproval !== false && (
            <p className="muted small">Your request goes to the security guard at the gate, who will let you in.</p>
          )}

          {canPickHost && (
            <>
              <label htmlFor="sc-host">Who are you here to meet?</label>
              {host ? (
                <p className="row">
                  <strong>Meeting: {host.name}</strong>{' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setHost(null);
                      setHostQuery('');
                      setHostResults([]);
                    }}
                  >
                    Change
                  </button>
                </p>
              ) : (
                <>
                  <input
                    id="sc-host"
                    type="search"
                    value={hostQuery}
                    onChange={(e) => void searchHosts(e.target.value)}
                    placeholder="Type a name, e.g. Anita"
                    autoComplete="off"
                  />
                  {hostResults.length > 0 && (
                    <ul className="host-results">
                      {hostResults.map((h) => (
                        <li key={h.id}>
                          <button type="button" onClick={() => setHost(h)}>
                            {h.name}
                            {(h.designation || h.department) && (
                              <span className="muted small"> · {[h.designation, h.department].filter(Boolean).join(', ')}</span>
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="muted small">{hostRequired ? 'Choose who you came to meet.' : 'Optional: they will be told you are here.'}</p>
                </>
              )}
            </>
          )}

          <label htmlFor="sc-photo">Your photo</label>
          <input id="sc-photo" type="file" accept="image/*" capture="user" onChange={choosePhoto} />
          {preview && <img src={preview} alt="Selected photo" className="photo-preview" />}
          <p className="muted small">The guard uses this to recognise you at the gate.</p>

          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>
              I agree that my details and photo will be stored for the visitor record.{' '}
              <Link to="/privacy">Privacy notice</Link>
            </span>
          </label>

          {alert}
          <button type="submit" className="primary" disabled={!formReady || busy}>
            {busy ? 'Please wait…' : session || !place.verifyPhone ? 'Send request' : 'Send OTP'}
          </button>
        </form>
      )}
    </Shell>
  );
}
