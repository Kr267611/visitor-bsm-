import type { Module } from './modules';
import type { VisitStatus } from './status';
import type { DashboardStats, ErrorCode, GatePass, LiveDashboard, Role, StatsPeriod, VisitSummary } from './types';

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export interface SessionUser {
  id: string;
  name: string;
  role: Role;
  /** null for a super admin. */
  businessId: string | null;
}

/** When one phone/email exists in several businesses, this list arrives after the password/OTP is verified. */
export interface BusinessChoice {
  selectionToken: string;
  businesses: { id: string | null; name: string }[];
}

/** Business list when sign-in answered 409 CHOOSE_BUSINESS, otherwise null. */
export function businessChoice(error: unknown): BusinessChoice | null {
  if (!(error instanceof ApiError) || error.code !== 'CHOOSE_BUSINESS') return null;
  return { selectionToken: error.body.selectionToken, businesses: error.body.businesses ?? [] };
}

export interface Session extends Tokens {
  user: SessionUser;
  deviceId: string;
}

export interface VisitDetail extends VisitSummary {
  /** Null when a QR request went to the reception desk instead of a host. */
  hostId: string | null;
  type: 'PRE' | 'WALKIN';
  decisionNote: string | null;
  deliveryFailed: boolean;
  receptionCallRequestedAt: string | null;
}

export interface ScanRequest {
  qr: string;
  gateId: string;
  mode: 'IN' | 'OUT';
  clientEventId: string;
  /** OUT only: what the visitor carries out, for the gate pass. */
  itemsOut?: string;
}

export interface GateResult {
  result: 'CHECKED_IN' | 'CHECKED_OUT';
  visitId: string;
  visitor: { name: string; company: string | null; photoUrl: string | null };
  host: string;
  validTo: string;
  /** Set on check-out, e.g. GP-2026-00045. */
  gatePassNo?: string | null;
}

export interface WalkInRequest {
  phone: string;
  otp: string;
  name: string;
  company?: string;
  photoKey?: string;
  hostId: string;
  purpose: string;
  /** Optional: what the visit is about, in the visitor's own words. */
  purposeNote?: string;
  gateId: string;
  consent: boolean;
  clientEventId: string;
}

export interface PublicInvite {
  status: VisitStatus;
  visitorName: string;
  hostName: string;
  siteName: string;
  validFrom: string;
  validTo: string;
  pass: string | null;
}

export interface InviteRequest {
  visitorName: string;
  visitorPhone: string;
  validFrom: string;
  validTo: string;
  purpose: string;
}

export interface RegisterRequest {
  name: string;
  company?: string;
  photoKey: string;
  idType?: string;
  idLast4?: string;
  consent: boolean;
}

export interface Gate {
  id: string;
  name: string;
  premisesId: string;
  isActive?: boolean;
}

export type PremisesCategory = 'business' | 'events' | 'exhibition';

export interface Premises {
  id: string;
  name: string;
  address: string | null;
  mobile: string | null;
  email: string | null;
  lat: number | null;
  lng: number | null;
  geofenceM: number | null;
  category: PremisesCategory;
  /** 6-character code a kiosk uses to identify its premises. */
  code: string;
  webSlug: string;
  isDefault: boolean;
  purposes: string[];
}

export interface PremisesInput {
  name: string;
  address?: string;
  mobile?: string;
  email?: string;
  category?: PremisesCategory;
  purposes?: string[];
  isDefault?: boolean;
}

export interface PremisesSettings {
  premisesId: string;
  visitStart: string | null;
  visitEnd: string | null;
  checkinOnApproval: boolean;
  /** QR check-in asks for an SMS OTP first. */
  verifyPhone: boolean;
  onlyCheckin: boolean;
  autoCheckoutHrs: number | null;
  overstayMin: number | null;
  waitingMin: number | null;
  defaultVisitMin: number;
  slotMin: number;
  delayAlertMin: number | null;
  onlyMemberCheckin: boolean;
  reportEmails: string[];
  reportSchedule: 'daily' | 'weekly' | 'monthly' | null;
  googleReviewUrl: string | null;
}

/** A job title offered under one department. */
export interface Designation {
  id: string;
  name: string;
}

export interface Department {
  id: string;
  name: string;
  memberCount?: number;
  designations?: Designation[];
}

export interface AdminUser {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  role: Role;
  departmentId: string | null;
  designation: string | null;
  joiningDate: string | null;
  isHost: boolean;
  isActive: boolean;
  premisesIds: string[];
  /** Names of those premises, in the same order. */
  premisesNames: string[];
  /** Ticked modules (empty = everything the role allows). On a Profile: what this person may open. */
  modules: Module[];
  /** Last sign-in with password or OTP; null if never. */
  lastLoginAt: string | null;
  /** When the member was added. */
  createdAt: string;
}

export interface MemberInput {
  name: string;
  phone: string;
  role: Role;
  premisesIds: string[];
  email?: string | null;
  departmentId?: string | null;
  designation?: string | null;
  isHost?: boolean;
  isActive?: boolean;
  modules?: Module[];
  password: string;
}

/** One spreadsheet row for the users bulk upload. Every cell is text. */
export interface UserImportRow {
  name?: string;
  mobile?: string;
  email?: string;
  role?: string;
  department?: string;
  designation?: string;
  password?: string;
  premises?: string;
  host?: string;
}

export interface UserImportResult {
  created: number;
  departmentsCreated: number;
  designationsCreated: number;
}

/** A row the server refused; line 1 is the header row. */
export interface UserImportProblem {
  line: number;
  errors: string[];
}

export interface AuditEntry {
  id: string;
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  at: string;
}

export interface Profile extends AdminUser {
  delegateId: string | null;
  delegateName: string | null;
  business: { id: string; name: string; slug: string } | null;
  premises: { id: string; name: string; isDefault: boolean }[];
  activePremisesId: string | null;
  /** Modules in the business plan; the menu is built from these. */
  features: string[];
}

export interface AdminDevice {
  id: string;
  name: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  user: { id: string; name: string; role: Role };
}

/** What the premises QR page shows before anything else. */
export interface SelfCheckInInfo {
  businessName: string;
  premisesName: string;
  purposes: string[];
  needsLocation: boolean;
  /** True: the visitor proves the phone with an SMS OTP first. False: the request goes straight to the gate. */
  verifyPhone: boolean;
  /** False: visitors go straight in after the form, so they must choose who they came to meet. */
  needsApproval: boolean;
  /** True: regular parties get a short form (party and mobile). Missing on an older server. */
  partyForm?: boolean;
  status: 'open' | 'closed' | 'unavailable';
  visitStart: string | null;
  visitEnd: string | null;
}

export interface GeoPosition {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface SelfCheckInSession {
  sessionToken: string;
  /** Returning visitor: prefill the form; their photo is already on file. */
  visitor: { name: string; company: string | null; hasPhoto: boolean } | null;
  /** A visit already open at this premises; `token` opens its status page. */
  activeVisit: { status: VisitStatus; token: string } | null;
}

export interface SelfCheckInRequest {
  name: string;
  company?: string;
  /** Category picked from the premises list. */
  purpose: string;
  /** Optional: without a host the request goes to the reception desk. */
  hostId?: string;
  /** Optional: a regular party picked from the list. Its name is saved as the company. */
  partyId?: string;
  photoKey?: string;
  consent: boolean;
  location?: GeoPosition;
  /** What the visit is about, in the visitor's own words. */
  purposeNote: string;
}

/** A regular party (customer or supplier): the name and the marka (ERP "Group"). */
export interface Party {
  id: string;
  name: string;
  marka: string | null;
  /** +91XXXXXXXXXX. Staff pages only: the public check-in form never gets it. */
  mobile?: string | null;
}

export interface PartyImportRow {
  name: string;
  marka?: string;
  mobile?: string;
}

/** What staff type in to add or edit a party. An empty mobile clears it. */
export interface PartyInput {
  name: string;
  marka?: string | null;
  mobile?: string | null;
}

/** Someone a visitor can ask to meet: never a phone number. */
export interface SelfCheckInHost {
  id: string;
  name: string;
  department: string | null;
  designation: string | null;
}

/** A Blob in the browser, `{ uri, name, type }` in React Native. */
export type PhotoFile = Blob | { uri: string; name: string; type: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly body: Record<string, any>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The server could not be reached. Whether the entry was recorded is unknown. */
export class NetworkError extends Error {
  constructor(message = 'Could not reach the server. Check your internet connection.') {
    super(message);
    this.name = 'NetworkError';
  }
}

export interface ApiClientOptions {
  baseUrl: string;
  tokens: { get(): Promise<Tokens | null>; set(tokens: Tokens | null): Promise<void> };
  onSessionExpired(): void;
  /** Selected premises: sent as the `X-Premises-Id` header on signed-in requests. Without it the server uses the default. */
  getPremisesId?: () => string | null | Promise<string | null>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

interface RequestOptions {
  body?: unknown;
  form?: FormData;
  /** Routes that work without sign-in. */
  anonymous?: boolean;
  headers?: Record<string, string>;
}

function queryString(params: Record<string, string | undefined>): string {
  const pairs = Object.entries(params).filter((e): e is [string, string] => !!e[1]);
  return pairs.length ? `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
}

function photoForm(file: PhotoFile): FormData {
  const form = new FormData();
  form.append('photo', file as Blob, 'photo.jpg');
  return form;
}

export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let refreshing: Promise<void> | null = null;

  async function send(method: string, path: string, opts: RequestOptions, accessToken?: string): Promise<Response> {
    const headers: Record<string, string> = { ...opts.headers };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
      const premisesId = await options.getPremisesId?.();
      if (premisesId) headers['X-Premises-Id'] = premisesId;
    }
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${options.baseUrl}${path}`, {
        method,
        headers,
        body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
        signal: controller.signal,
      });
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
  }

  async function parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let body: any;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = {};
    }
    if (!res.ok) {
      throw new ApiError(
        res.status,
        body.error ?? 'INTERNAL',
        body.message ?? 'Something went wrong. Please try again.',
        body,
      );
    }
    return body as T;
  }

  /** However many requests get a 401 at once, the refresh happens only once. */
  function refresh(): Promise<void> {
    refreshing ??= (async () => {
      try {
        const current = await options.tokens.get();
        if (!current) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in again.', {});
        const res = await send('POST', '/auth/refresh', { body: { refreshToken: current.refreshToken } });
        await options.tokens.set(await parse<Tokens>(res));
      } catch (error) {
        // Clear the session only when the server clearly rejects it, never on network or server trouble.
        if (error instanceof ApiError && error.status === 401) {
          await options.tokens.set(null);
          options.onSessionExpired();
        }
        throw error;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    if (opts.anonymous) return parse<T>(await send(method, path, opts));

    const tokens = await options.tokens.get();
    const res = await send(method, path, opts, tokens?.accessToken);
    if (res.status !== 401) return parse<T>(res);

    // Refresh only when the session expired. A visitor's wrong OTP is also a 401 and must not sign the guard out.
    const code = await res
      .clone()
      .json()
      .then((body) => (body as { error?: string }).error)
      .catch(() => undefined);
    if (code && code !== 'UNAUTHORIZED') return parse<T>(res);

    await refresh();
    const next = await options.tokens.get();
    return parse<T>(await send(method, path, opts, next?.accessToken));
  }

  const crud = <Row, Input extends object = object>(path: string) => ({
    list: () => request<Row[]>('GET', path),
    create: (body: Input) => request<Row>('POST', path, { body }),
    update: (id: string, body: Partial<Input>) => request<Row>('PATCH', `${path}/${id}`, { body }),
  });

  /** Saves tokens when a session arrives. CHOOSE_BUSINESS throws an ApiError (see `businessChoice`). */
  async function startSession(path: string, body: object): Promise<Session> {
    const session = await request<Session>('POST', path, { body, anonymous: true });
    await options.tokens.set({ accessToken: session.accessToken, refreshToken: session.refreshToken });
    return session;
  }

  return {
    /** Is the server up? Also wakes it when it sleeps. */
    health: () => request<{ status: string }>('GET', '/health', { anonymous: true }),
    auth: {
      requestOtp: (phone: string) =>
        request<void>('POST', '/auth/otp/request', { body: { phone }, anonymous: true }),
      verifyOtp: (body: { phone: string; otp: string; deviceName: string }) => startSession('/auth/otp/verify', body),
      /** Phone ya email + password. */
      login: (body: { identifier: string; password: string; deviceName: string }) => startSession('/auth/login', body),
      selectBusiness: (body: { selectionToken: string; businessId: string | null; deviceName: string }) =>
        startSession('/auth/select-business', body),
      logout: async () => {
        const tokens = await options.tokens.get();
        await options.tokens.set(null);
        if (tokens) {
          await request<void>('POST', '/auth/logout', {
            body: { refreshToken: tokens.refreshToken },
            anonymous: true,
          });
        }
      },
    },
    me: {
      get: () => request<Profile>('GET', '/me'),
      update: (body: { delegateId: string | null }) => request<Profile>('PATCH', '/me', { body }),
      changePassword: (body: { currentPassword?: string; newPassword: string }) =>
        request<void>('PUT', '/me/password', { body }),
    },
    devices: {
      savePushToken: (pushToken: string) => request<void>('POST', '/devices/push-token', { body: { pushToken } }),
    },
    gates: { list: () => request<Gate[]>('GET', '/gates') },
    users: {
      searchHosts: (q: string) =>
        request<{ id: string; name: string; department: string | null }[]>(
          'GET',
          `/users/hosts${queryString({ q })}`,
        ),
    },
    visits: {
      create: (body: InviteRequest) =>
        request<{ id: string; code: string; status: VisitStatus }>('POST', '/visits', { body }),
      list: (q: { scope?: 'mine' | 'site'; date?: string; status?: VisitStatus } = {}) =>
        request<VisitSummary[]>('GET', `/visits${queryString(q)}`),
      get: (id: string) => request<VisitDetail>('GET', `/visits/${id}`),
      cancel: (id: string) => request<{ id: string; status: VisitStatus }>('POST', `/visits/${id}/cancel`),
      resendInvite: (id: string) => request<void>('POST', `/visits/${id}/resend-invite`),
      approve: (id: string, note?: string) =>
        request<{ id: string; status: VisitStatus }>('POST', `/visits/${id}/approve`, { body: { note } }),
      reject: (id: string, reason?: string) =>
        request<{ id: string; status: VisitStatus }>('POST', `/visits/${id}/reject`, { body: { reason } }),
      checkIn: (id: string, body: { gateId: string; clientEventId: string }) =>
        request<GateResult>('POST', `/visits/${id}/check-in`, { body }),
      checkOut: (id: string, body: { gateId: string; clientEventId: string; itemsOut?: string }) =>
        request<GateResult>('POST', `/visits/${id}/check-out`, { body }),
    },
    gate: {
      scan: (body: ScanRequest) => request<GateResult>('POST', '/gate/scan', { body }),
      visitorLookup: (phone: string) =>
        request<{ found: boolean; name?: string; company?: string | null; photoUrl?: string | null }>(
          'GET',
          `/gate/visitors/lookup${queryString({ phone })}`,
        ),
      walkInOtp: (phone: string) => request<void>('POST', '/gate/walk-ins/otp', { body: { phone } }),
      walkIn: (body: WalkInRequest) =>
        request<{ visitId: string; code: string; status: VisitStatus }>('POST', '/gate/walk-ins', { body }),
    },
    uploads: {
      uploadPhoto: (file: PhotoFile) =>
        request<{ key: string }>('POST', '/uploads/photo', { form: photoForm(file) }),
    },
    /** Visitor self check-in from the premises QR poster. No sign-in; a short session after OTP. */
    selfCheckIn: (businessSlug: string, premisesSlug: string) => {
      const base = `/public/premises/${encodeURIComponent(businessSlug)}/${encodeURIComponent(premisesSlug)}`;
      const withSession = (session: string) => ({ anonymous: true, headers: { 'x-checkin-session': session } });
      return {
        info: () => request<SelfCheckInInfo>('GET', base, { anonymous: true }),
        requestOtp: (phone: string) => request<void>('POST', `${base}/otp`, { body: { phone }, anonymous: true }),
        verify: (body: { phone: string; otp: string; location?: GeoPosition }) =>
          request<SelfCheckInSession>('POST', `${base}/verify`, { body, anonymous: true }),
        /** Without OTP: a session for the typed number. It reveals nothing saved for that number. */
        start: (body: { phone: string; location?: GeoPosition }) =>
          request<{ sessionToken: string }>('POST', `${base}/start`, { body, anonymous: true }),
        hosts: (session: string, q: string) =>
          request<SelfCheckInHost[]>(
            'GET',
            `${base}/hosts${queryString({ q })}`,
            withSession(session),
          ),
        /** Regular parties by name or marka; empty under 3 letters. */
        parties: (q: string) => request<Party[]>('GET', `${base}/parties${queryString({ q })}`, { anonymous: true }),
        uploadPhoto: (session: string, file: PhotoFile) =>
          request<{ key: string }>('POST', `${base}/photo`, { ...withSession(session), form: photoForm(file) }),
        checkIn: (session: string, body: SelfCheckInRequest) =>
          request<{ status: VisitStatus; token: string; existing: boolean }>('POST', `${base}/check-in`, {
            ...withSession(session),
            body,
          }),
        /** A regular party's short check-in: no name, photo, purpose or host. */
        partyCheckIn: (session: string, body: { partyId: string; consent: boolean; location?: GeoPosition }) =>
          request<{ status: VisitStatus; token: string; existing: boolean }>('POST', `${base}/party-check-in`, {
            ...withSession(session),
            body,
          }),
      };
    },
    publicInvites: {
      get: (token: string) => request<PublicInvite>('GET', `/public/invites/${token}`, { anonymous: true }),
      uploadPhoto: (token: string, file: PhotoFile) =>
        request<{ key: string }>('POST', `/public/invites/${token}/photo`, { form: photoForm(file), anonymous: true }),
      register: (token: string, body: RegisterRequest) =>
        request<PublicInvite>('POST', `/public/invites/${token}/register`, { body, anonymous: true }),
    },
    dashboard: {
      live: () => request<LiveDashboard>('GET', '/dashboard/live'),
      stats: (period: StatsPeriod = 'month') => request<DashboardStats>('GET', `/dashboard/stats?period=${period}`),
    },
    gatePasses: {
      /** Visits that came in between two India dates (YYYY-MM-DD), newest first. */
      list: (from: string, to: string, q = '') =>
        request<GatePass[]>('GET', `/gate-passes?${new URLSearchParams({ from, to, ...(q && { q }) })}`),
      get: (visitId: string) => request<GatePass>('GET', `/visits/${visitId}/gate-pass`),
    },
    admin: {
      users: {
        ...crud<AdminUser, MemberInput>('/admin/users'),
        search: (q: string) => request<AdminUser[]>('GET', `/admin/users${queryString({ q })}`),
        resetPassword: (id: string, password: string) =>
          request<void>('PUT', `/admin/users/${id}/password`, { body: { password } }),
        /** All or nothing; on 422 the ApiError body has `rows`: UserImportProblem[]. */
        importRows: (rows: UserImportRow[]) => request<UserImportResult>('POST', '/admin/users/import', { body: { rows } }),
      },
      premises: {
        ...crud<Premises, PremisesInput>('/admin/premises'),
        settings: (id: string) => request<PremisesSettings>('GET', `/admin/premises/${id}/settings`),
        updateSettings: (id: string, body: Partial<Omit<PremisesSettings, 'premisesId'>>) =>
          request<PremisesSettings>('PUT', `/admin/premises/${id}/settings`, { body }),
      },
      gates: crud<Gate, { premisesId: string; name: string; isActive?: boolean }>('/admin/gates'),
      departments: {
        ...crud<Department, { name: string }>('/admin/departments'),
        remove: (id: string) => request<void>('DELETE', `/admin/departments/${id}`),
        addDesignation: (departmentId: string, name: string) =>
          request<Designation>('POST', `/admin/departments/${departmentId}/designations`, { body: { name } }),
      },
      parties: {
        list: (q = '') => request<Party[]>('GET', `/admin/parties${queryString({ q: q.trim() || undefined })}`),
        create: (body: PartyInput) => request<Party>('POST', '/admin/parties', { body }),
        update: (id: string, body: PartyInput) => request<Party>('PATCH', `/admin/parties/${id}`, { body }),
        remove: (id: string) => request<void>('DELETE', `/admin/parties/${id}`),
        import: (rows: PartyImportRow[]) => request<{ added: number; updated: number }>('POST', '/admin/parties/import', { body: { rows } }),
      },
      designations: {
        rename: (id: string, name: string) => request<Designation>('PATCH', `/admin/designations/${id}`, { body: { name } }),
        remove: (id: string) => request<void>('DELETE', `/admin/designations/${id}`),
      },
      audit: (q: { entity?: string; entityId?: string } = {}) =>
        request<AuditEntry[]>('GET', `/admin/audit${queryString(q)}`),
      devices: {
        list: () => request<AdminDevice[]>('GET', '/admin/devices'),
        revoke: (id: string) => request<void>('POST', `/admin/devices/${id}/revoke`),
      },
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
