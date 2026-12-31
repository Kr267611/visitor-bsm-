import { randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { VisitStatus } from '@prisma/client';
import { HOST_ROLES } from '@visitor/shared';
import { ApprovalTimerProcessor } from '../approvals/approval-timer.processor';
import { OtpService } from '../auth/otp.service';
import { ApiException } from '../common/api-exception';
import { distanceMetres, istClock } from '../common/time';
import { OutboxDraft } from '../notifications/templates';
import { PlanLimits } from '../plans/plan-limits.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { runInTenant } from '../tenancy/request-context';
import { inviteLink, newInviteToken } from '../visits/invite-tokens';
import { VisitLifecycleService } from '../visits/visit-lifecycle.service';

const AUDIENCE = 'self-checkin';
const SESSION_TTL = '20m';
const RETENTION_DAYS = 180;
/** At most this much GPS inaccuracy is credited when checking the geofence. */
const MAX_ACCURACY_CREDIT_M = 100;
/** Visits that count as "already here": scanning again shows these instead of creating a new one. */
const ACTIVE: VisitStatus[] = ['INVITED', 'PENDING_APPROVAL', 'APPROVED', 'CHECKED_IN'];

export interface Location {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface Session {
  phone: string;
  premisesId: string;
  businessId: string;
  sid: string;
  /** True when an OTP proved the phone. Without it the number is only what the visitor typed. */
  verified: boolean;
}

/** How a party shows as the visitor's company: the name, and the marka when it says something more. */
export function partyCompany(party: { name: string; marka: string | null }): string {
  const marka = party.marka?.trim();
  const text = marka && marka.toLowerCase() !== party.name.trim().toLowerCase() ? `${party.name} (${marka})` : party.name;
  return text.slice(0, 100);
}

export interface CheckInInput {
  name: string;
  company?: string;
  purpose: string;
  purposeNote: string;
  /** Optional: without a host the request goes to the reception desk, which approves it. */
  hostId?: string;
  partyId?: string;
  photoKey?: string;
  consent: boolean;
  location?: Location;
}

/** A regular party's short check-in: the party and the phone (from the session) are all there is. */
export interface PartyCheckInInput {
  partyId: string;
  consent: boolean;
  location?: Location;
}

const PARTY_PURPOSE = 'Party visit';

type LoadedPremises = NonNullable<Awaited<ReturnType<SelfCheckInService['find']>>>;

const unavailable = () =>
  new ApiException(503, 'PREMISES_UNAVAILABLE', 'Visitor check-in is currently unavailable here. Please contact reception.');

/**
 * Visitor self check-in from the QR poster at a premises. The poster only starts the flow:
 * entry still needs OTP on the visitor's phone, host approval (when required) and a signed pass at the gate.
 * Lookups by slug use the raw client; every write runs inside the premises' business.
 */
@Injectable()
export class SelfCheckInService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly otp: OtpService,
    private readonly storage: StorageService,
    private readonly lifecycle: VisitLifecycleService,
    private readonly timers: ApprovalTimerProcessor,
    private readonly limits: PlanLimits,
  ) {}

  find(businessSlug: string, premisesSlug: string) {
    return this.prisma.premises.findFirst({
      where: { webSlug: premisesSlug, business: { slug: businessSlug } },
      include: { business: { include: { plan: true } }, setting: true },
    });
  }

  private async load(businessSlug: string, premisesSlug: string): Promise<LoadedPremises> {
    const premises = await this.find(businessSlug, premisesSlug);
    if (!premises) throw new ApiException(404, 'NOT_FOUND', 'This check-in link is not valid.');
    return premises;
  }

  /** open | closed (outside visiting hours) | unavailable (business off, module not in plan, visit limit reached). */
  private async availability(p: LoadedPremises): Promise<'open' | 'closed' | 'unavailable'> {
    if (!p.business.isActive || !p.business.plan.features.includes('visitor_desk')) return 'unavailable';
    try {
      await this.limits.assert(p.businessId, 'visits');
    } catch {
      return 'unavailable';
    }
    const start = p.setting?.visitStart;
    const end = p.setting?.visitEnd;
    const now = istClock();
    if ((start && now < start) || (end && now >= end)) return 'closed';
    return 'open';
  }

  private async assertOpen(p: LoadedPremises) {
    const state = await this.availability(p);
    if (state === 'unavailable') throw unavailable();
    if (state === 'closed') {
      const hours = `${p.setting?.visitStart ?? '00:00'}–${p.setting?.visitEnd ?? '24:00'}`;
      throw new ApiException(403, 'PREMISES_CLOSED', `Check-in is open only during visiting hours (${hours}).`);
    }
  }

  /** With a geofence, the position (minus a capped accuracy credit) must fall inside the radius. */
  private assertLocation(p: LoadedPremises, location?: Location) {
    if (p.lat == null || p.lng == null || !p.geofenceM) return;
    if (!location) {
      throw new ApiException(422, 'LOCATION_REQUIRED', 'Please allow location access to check in at this premises.');
    }
    const credit = Math.min(Math.max(location.accuracy ?? 0, 0), MAX_ACCURACY_CREDIT_M);
    if (distanceMetres(location, { lat: p.lat, lng: p.lng }) - credit > p.geofenceM) {
      throw new ApiException(403, 'OUTSIDE_PREMISES', 'You need to be at the premises to check in.');
    }
  }

  async info(businessSlug: string, premisesSlug: string) {
    const p = await this.load(businessSlug, premisesSlug);
    return {
      businessName: p.business.name,
      premisesName: p.name,
      purposes: p.purposes,
      needsLocation: p.lat != null && p.lng != null && !!p.geofenceM,
      status: await this.availability(p),
      verifyPhone: p.setting?.verifyPhone ?? false,
      needsApproval: p.setting?.checkinOnApproval ?? true,
      partyForm: await this.offersPartyForm(p),
      visitStart: p.setting?.visitStart ?? null,
      visitEnd: p.setting?.visitEnd ?? null,
    };
  }

  /** Regular parties get a short form (party and mobile), unless the phone has to be proved here. */
  private async offersPartyForm(p: LoadedPremises): Promise<boolean> {
    if (p.setting?.verifyPhone) return false;
    return !!(await this.prisma.party.findFirst({ where: { businessId: p.businessId }, select: { id: true } }));
  }

  async sendOtp(businessSlug: string, premisesSlug: string, phone: string) {
    await this.assertOpen(await this.load(businessSlug, premisesSlug));
    await this.otp.request(phone, 'SELF_CHECKIN_OTP');
  }

  async verify(businessSlug: string, premisesSlug: string, phone: string, otp: string, location?: Location) {
    const p = await this.load(businessSlug, premisesSlug);
    await this.assertOpen(p);
    this.assertLocation(p, location);
    if (!(await this.otp.verify(phone, otp, 'SELF_CHECKIN_OTP'))) {
      throw new ApiException(401, 'INVALID_OTP', 'Incorrect OTP.');
    }
    const session: Session = { phone, premisesId: p.id, businessId: p.businessId, sid: randomBytes(12).toString('base64url'), verified: true };
    const sessionToken = await this.sign(session);
    const visitor = await this.prisma.visitor.findUnique({
      where: { businessId_phone: { businessId: p.businessId, phone } },
    });
    return {
      sessionToken,
      visitor: visitor ? { name: visitor.name, company: visitor.company, hasPhoto: !!visitor.photoKey } : null,
      activeVisit: await this.activeVisitLink(session),
    };
  }

  private sign(s: Session) {
    return this.jwt.signAsync(
      { sub: s.phone, p: s.premisesId, b: s.businessId, sid: s.sid, ...(!s.verified && { u: 1 }) },
      { audience: AUDIENCE, expiresIn: SESSION_TTL },
    );
  }

  /**
   * Without OTP: the visitor sends the request straight away and the gate approves it.
   * The number is unproven, so this session never reveals or reopens anything saved for that number.
   */
  async start(businessSlug: string, premisesSlug: string, phone: string, location?: Location) {
    const p = await this.load(businessSlug, premisesSlug);
    await this.assertOpen(p);
    if (p.setting?.verifyPhone) {
      throw new ApiException(403, 'FORBIDDEN', 'Please verify your mobile number with an OTP.');
    }
    this.assertLocation(p, location);
    const session: Session = { phone, premisesId: p.id, businessId: p.businessId, sid: randomBytes(12).toString('base64url'), verified: false };
    return { sessionToken: await this.sign(session) };
  }

  /** Reads and checks a session token; it must belong to this premises. */
  async session(businessSlug: string, premisesSlug: string, token: string | undefined): Promise<{ p: LoadedPremises; s: Session }> {
    const p = await this.load(businessSlug, premisesSlug);
    let payload: { sub: string; p: string; b: string; sid: string; u?: number };
    try {
      payload = await this.jwt.verifyAsync(token ?? '', { audience: AUDIENCE });
    } catch {
      throw new ApiException(401, 'UNAUTHORIZED', 'Your check-in session has expired. Please verify your number again.');
    }
    if (payload.p !== p.id || payload.b !== p.businessId) {
      throw new ApiException(401, 'UNAUTHORIZED', 'Your check-in session has expired. Please verify your number again.');
    }
    return { p, s: { phone: payload.sub, premisesId: payload.p, businessId: payload.b, sid: payload.sid, verified: payload.u !== 1 } };
  }

  private activeVisit(s: Session) {
    return this.prisma.visit.findFirst({
      where: {
        businessId: s.businessId,
        premisesId: s.premisesId,
        visitor: { phone: s.phone },
        status: { in: ACTIVE },
        OR: [{ status: 'CHECKED_IN' }, { validTo: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * The visitor proved the phone with OTP, so they may get a fresh link to their own active visit.
   * The old link stops working; the new one shows the pass, the form or the status.
   */
  private async activeVisitLink(s: Session) {
    const visit = await this.activeVisit(s);
    if (!visit) return null;
    const { token, hash } = newInviteToken();
    await this.prisma.visit.update({ where: { id: visit.id }, data: { inviteTokenHash: hash } });
    return { status: visit.status, token };
  }

  /**
   * People a visitor can ask to meet at this premises: name, department and designation only (never a phone).
   * The visitor picks a department, then a person; an empty search lists everyone.
   */
  hosts(p: LoadedPremises, q: string) {
    return this.prisma.user
      .findMany({
        where: {
          businessId: p.businessId,
          isActive: true,
          isHost: true,
          role: { in: [...HOST_ROLES] },
          ...(q && { name: { contains: q, mode: 'insensitive' } }),
          premises: { some: { premisesId: p.id } },
        },
        select: { id: true, name: true, designation: true, department: { select: { name: true } } },
        orderBy: { name: 'asc' },
        take: q ? 20 : 500,
      })
      .then((rows) =>
        rows.map((r) => ({ id: r.id, name: r.name, department: r.department?.name ?? null, designation: r.designation })),
      );
  }

  /**
   * Shorter text finds only a name or marka typed in full (some markas have one or two letters). A search returns at
   * most PARTY_RESULTS, or PARTY_EXACT_RESULTS when parties share the marka typed in full: the public form never hands
   * out the whole list.
   */
  static readonly PARTY_MIN_LETTERS = 3;
  static readonly PARTY_RESULTS = 8;
  static readonly PARTY_EXACT_RESULTS = 20;

  /** Exact matches first, then names or markas starting with the text: a short marka must not drown in longer names. */
  async parties(businessSlug: string, premisesSlug: string, q: string) {
    if (!q) return [];
    const p = await this.load(businessSlug, premisesSlug);
    const text = q.toLowerCase();
    const partly = q.length >= SelfCheckInService.PARTY_MIN_LETTERS;
    return this.prisma.$queryRaw<{ id: string; name: string; marka: string | null }[]>`
      WITH party AS (
        SELECT id, name, marka, name_key, lower(trim(name)) AS n, lower(trim(coalesce(marka, ''))) AS m
        FROM parties
        WHERE business_id = ${p.businessId}::uuid
      ), found AS (
        SELECT id, name, marka, name_key,
          CASE
            WHEN n = ${text} OR m = ${text} THEN 0
            WHEN starts_with(n, ${text}) OR starts_with(m, ${text}) THEN 1
            ELSE 2
          END AS rank
        FROM party
        WHERE n = ${text} OR m = ${text}
          OR (${partly}::boolean AND (position(${text} IN n) > 0 OR position(${text} IN m) > 0))
      ), placed AS (
        SELECT id, name, marka, rank, row_number() OVER (ORDER BY rank, name_key) AS place
        FROM found
      )
      SELECT id, name, marka
      FROM placed
      WHERE place <= ${SelfCheckInService.PARTY_RESULTS}
        OR (rank = 0 AND place <= ${SelfCheckInService.PARTY_EXACT_RESULTS})
      ORDER BY place`;
  }

  photoPrefix(s: Session) {
    return `self/${s.premisesId}/${s.sid}/`;
  }

  async savePhoto(s: Session, body: Buffer) {
    const key = `${this.photoPrefix(s)}${randomUUID()}.jpg`;
    await this.storage.put(key, body, 'image/jpeg');
    return { key };
  }

  /** Checks every check-in shares. Returns the visit this verified number already has here, if any. */
  private async beforeCheckIn(p: LoadedPremises, s: Session, input: { consent: boolean; location?: Location }) {
    await this.assertOpen(p);
    this.assertLocation(p, input.location);
    if (s.verified) {
      // Scanning again never creates a second visit: hand back the one that already exists.
      const existing = await this.activeVisitLink(s);
      if (existing) return { ...existing, existing: true };
    } else if (await this.activeVisit(s)) {
      // Without OTP anyone could type this number: never hand out or replace its open visit.
      throw new ApiException(
        409,
        'REQUEST_OPEN',
        'A request from this mobile number is already open here. Please speak to the security guard at the gate.',
      );
    }

    if (!input.consent) {
      throw new ApiException(422, 'CONSENT_REQUIRED', 'Please give consent to continue.');
    }
    return null;
  }

  private async findParty(p: LoadedPremises, id: string) {
    const party = await this.prisma.party.findFirst({ where: { id, businessId: p.businessId } });
    if (!party) throw new ApiException(422, 'VALIDATION_FAILED', 'Please choose your party from the list again.');
    return party;
  }

  /** When the consent was given, and until when the details may be kept. */
  private consent(now: Date) {
    return {
      consentAt: now,
      consentVersion: process.env.CONSENT_VERSION,
      deleteAfter: new Date(now.getTime() + RETENTION_DAYS * 24 * 60 * 60 * 1000),
    };
  }

  private validity(p: LoadedPremises, now: Date) {
    return { validFrom: now, validTo: new Date(now.getTime() + (p.setting?.defaultVisitMin ?? 240) * 60_000) };
  }

  /** A regular party: no name, photo, purpose or host is asked. The visit shows the party's name. */
  async partyCheckIn(p: LoadedPremises, s: Session, input: PartyCheckInInput) {
    const existing = await this.beforeCheckIn(p, s, input);
    if (existing) return existing;
    const party = await this.findParty(p, input.partyId);
    const name = partyCompany(party);
    const needsApproval = p.setting?.checkinOnApproval ?? true;

    const now = new Date();
    const { token, hash } = newInviteToken();
    const visit = await runInTenant(p.businessId, async () => {
      const visitor = await this.prisma.visitor.upsert({
        where: { businessId_phone: { businessId: p.businessId, phone: s.phone } },
        // A name and photo saved earlier for this number stay: only the full form replaces them.
        update: this.consent(now),
        create: { businessId: p.businessId, phone: s.phone, name, company: name, ...this.consent(now) },
      });
      const created = await this.lifecycle.create({
        data: {
          visitorId: visitor.id,
          hostId: null,
          businessId: p.businessId,
          premisesId: p.id,
          type: 'SELF',
          purpose: PARTY_PURPOSE,
          invitedName: name,
          partyId: party.id,
          status: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
          ...this.validity(p, now),
          inviteTokenHash: hash,
        },
        actorId: null,
        notify: [],
      });
      return needsApproval ? created : this.walkIn(created.id, now, []);
    });
    return { status: visit.status, token, existing: false };
  }

  /** No approval here: the visitor goes straight in. */
  private walkIn(visitId: string, now: Date, notify: OutboxDraft[]) {
    return this.lifecycle.apply({
      visitId,
      action: 'CHECK_IN',
      actorId: null,
      meta: { method: 'self' },
      patch: { checkedInAt: now },
      notify,
    });
  }

  async checkIn(p: LoadedPremises, s: Session, input: CheckInInput) {
    const existing = await this.beforeCheckIn(p, s, input);
    if (existing) return existing;
    const host = input.hostId
      ? await this.prisma.user.findFirst({
          where: {
            id: input.hostId,
            businessId: p.businessId,
            isActive: true,
            isHost: true,
            premises: { some: { premisesId: p.id } },
          },
        })
      : null;
    if (input.hostId && !host) throw new ApiException(422, 'VALIDATION_FAILED', 'Please choose a host from this premises.');
    const needsApproval = p.setting?.checkinOnApproval ?? true;
    // Without approval the visitor walks in, so someone must know they are coming.
    if (!needsApproval && !host) throw new ApiException(422, 'VALIDATION_FAILED', 'Please choose who you came to meet.');

    const party = input.partyId ? await this.findParty(p, input.partyId) : null;

    const known = await this.prisma.visitor.findUnique({
      where: { businessId_phone: { businessId: p.businessId, phone: s.phone } },
    });
    // A saved photo is reused only when OTP proved the number belongs to this visitor.
    let photoKey = s.verified ? (known?.photoKey ?? null) : null;
    if (input.photoKey) {
      if (!input.photoKey.startsWith(this.photoPrefix(s)) || !(await this.storage.exists(input.photoKey))) {
        throw new ApiException(422, 'VALIDATION_FAILED', 'Please upload the photo again.');
      }
      photoKey = input.photoKey;
    }
    if (!photoKey) throw new ApiException(422, 'VALIDATION_FAILED', 'Please take your photo.');
    if (!p.purposes.includes(input.purpose)) {
      throw new ApiException(422, 'VALIDATION_FAILED', 'Please choose the purpose of your visit from the list.');
    }

    const now = new Date();
    const { token, hash } = newInviteToken();
    const link = inviteLink(token);
    const details = {
      name: input.name,
      company: party ? partyCompany(party) : input.company,
      photoKey,
      ...this.consent(now),
    };

    const visit = await runInTenant(p.businessId, async () => {
      const visitor = await this.prisma.visitor.upsert({
        where: { businessId_phone: { businessId: p.businessId, phone: s.phone } },
        update: details,
        create: { businessId: p.businessId, phone: s.phone, ...details },
      });
      // With a host, the host decides; otherwise the request waits on the reception desk (live list).
      const sms: OutboxDraft[] = needsApproval
        ? [
            {
              channel: 'SMS',
              template: 'SELF_CHECKIN_LINK',
              recipient: s.phone,
              vars: { siteName: p.name, hostName: host?.name ?? 'the security gate', link },
            },
          ]
        : [{ channel: 'SMS', template: 'PASS_READY', recipient: s.phone, vars: { link } }];
      const notify: OutboxDraft[] = needsApproval
        ? [
            ...(host
              ? [
                  {
                    channel: 'PUSH' as const,
                    template: 'APPROVAL_REQUEST' as const,
                    recipient: host.id,
                    vars: { visitorName: visitor.name, company: visitor.company ?? '-', purpose: input.purpose },
                  },
                ]
              : []),
            // No SMS to a number nobody proved: the visitor keeps the page open instead.
            ...(s.verified ? sms : []),
          ]
        : s.verified
          ? sms
          : [];
      const created = await this.lifecycle.create({
        data: {
          visitorId: visitor.id,
          hostId: host?.id ?? null,
          businessId: p.businessId,
          premisesId: p.id,
          type: 'SELF',
          purpose: input.purpose,
          purposeNote: input.purposeNote,
          partyId: party?.id ?? null,
          status: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
          ...this.validity(p, now),
          inviteTokenHash: hash,
        },
        actorId: null,
        notify,
      });
      if (needsApproval) return created;
      // The visitor waits inside; the person they came to meet is told.
      return this.walkIn(
        created.id,
        now,
        host
          ? [
              {
                channel: 'PUSH',
                template: 'VISITOR_WAITING',
                recipient: host.id,
                vars: { visitorName: visitor.name, company: visitor.company ?? '-', purpose: input.purpose },
              },
            ]
          : [],
      );
    });
    // Reminder and backup-person timers only make sense when a host must answer.
    if (needsApproval && host) await this.timers.schedule(visit.id);
    return { status: visit.status, token, existing: false };
  }
}
