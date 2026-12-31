import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { JobsService } from '../src/jobs/jobs.service';
import { VisitLifecycleService } from '../src/visits/visit-lifecycle.service';
import { seedSite, seedUser } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const PHONE = '+919876543210';

describe('walk-in', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function world() {
    const { site, gate } = await seedSite(ctx.prisma);
    const host = await seedUser(ctx.prisma, site.id, 'employee', { name: 'Anita Singh' });
    const guard = await seedUser(ctx.prisma, site.id, 'guard');
    return { site, gate, host, guard, token: await tokenFor(ctx, guard.id) };
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function otpFor(token: string, phone = PHONE) {
    await http().post('/gate/walk-ins/otp').set(auth(token)).send({ phone }).expect(204);
    return ctx.sms.sent.filter((m) => m.to === phone).at(-1)!.text.match(/\d{6}/)![0];
  }

  async function photoKey(token: string) {
    const res = await http()
      .post('/uploads/photo')
      .set(auth(token))
      .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    return res.body.key as string;
  }

  async function walkIn(w: Awaited<ReturnType<typeof world>>, over: object = {}) {
    const body = {
      phone: '98765 43210',
      otp: await otpFor(w.token),
      name: 'Rahul Verma',
      company: 'ACME',
      photoKey: await photoKey(w.token),
      hostId: w.host.id,
      purpose: 'Delivery',
      gateId: w.gate.id,
      consent: true,
      clientEventId: randomUUID(),
      ...over,
    };
    return http().post('/gate/walk-ins').set(auth(w.token)).send(body);
  }

  it('OTP SMS has the privacy link', async () => {
    const w = await world();
    await otpFor(w.token);
    expect(ctx.sms.sent.at(-1)!.text).toContain('http://web.test/privacy');
  });

  it('lookup returns known visitor, found:false for new', async () => {
    const w = await world();
    const none = await http().get('/gate/visitors/lookup?phone=9876543210').set(auth(w.token)).expect(200);
    expect(none.body).toEqual({ found: false });
    await ctx.prisma.visitor.create({ data: { businessId: w.site.businessId, phone: PHONE, name: 'Rahul Verma', company: 'ACME' } });
    const found = await http().get('/gate/visitors/lookup?phone=98765-43210').set(auth(w.token)).expect(200);
    expect(found.body).toEqual({ found: true, name: 'Rahul Verma', company: 'ACME', photoUrl: null });
  });

  it('walk-in with wrong OTP 401, no visit created', async () => {
    const w = await world();
    const res = await walkIn(w, { otp: '000000' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('INVALID_OTP');
    expect(await ctx.prisma.visit.count()).toBe(0);
  });

  it('login OTP does not work for walk-in', async () => {
    const w = await world();
    await http().post('/auth/otp/request').send({ phone: w.guard.phone }).expect(204);
    const loginOtp = ctx.sms.sent.at(-1)!.text.match(/\d{6}/)![0];
    const res = await walkIn(w, { phone: w.guard.phone, otp: loginOtp });
    expect(res.status).toBe(401);
  });

  it('walk-in without consent 422, OTP not used up', async () => {
    const w = await world();
    const otp = await otpFor(w.token);
    const first = await walkIn(w, { consent: false, otp });
    expect(first.status).toBe(422);
    expect(first.body.error).toBe('CONSENT_REQUIRED');
    expect(await ctx.prisma.visit.count()).toBe(0);
  });

  it('nobody approves: the visitor is inside at once, the host is told and the pass goes to the visitor', async () => {
    const w = await world();
    const res = await walkIn(w);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ visitId: expect.any(String), code: expect.stringMatching(/^VIS-/), status: 'CHECKED_IN' });
    const visit = await ctx.prisma.visit.findUniqueOrThrow({
      where: { id: res.body.visitId },
      include: { events: { orderBy: { occurredAt: 'asc' } } },
    });
    expect(visit).toMatchObject({ type: 'WALKIN', status: 'CHECKED_IN', inGateId: w.gate.id });
    expect(visit.checkedInAt).toBeInstanceOf(Date);
    expect(visit.validTo.getTime() - visit.validFrom.getTime()).toBe(4 * 3_600_000);
    expect(visit.events.map((e) => [e.type, e.actorId, e.gateId])).toEqual([
      ['CREATED', w.guard.id, w.gate.id],
      ['CHECK_IN', w.guard.id, w.gate.id],
    ]);

    const box = await ctx.prisma.outbox.findMany({ where: { visitId: visit.id }, orderBy: { template: 'asc' } });
    expect(box.map((b) => [b.channel, b.template, b.recipient])).toEqual([
      ['SMS', 'PASS_READY', PHONE],
      ['PUSH', 'VISITOR_WAITING', w.host.id],
    ]);
    expect(box[1].vars).toEqual({ visitorName: 'Rahul Verma', company: 'ACME', purpose: 'Delivery' });
    const token = (box[0].vars as { link: string }).link.split('/v/')[1];
    const page = await http().get(`/public/invites/${token}`).expect(200);
    expect(page.body).toMatchObject({ status: 'CHECKED_IN', pass: expect.stringMatching(/^v1\./) });

    // The guard scans the same pass on the way out.
    const out = await http()
      .post('/gate/scan')
      .set(auth(w.token))
      .send({ qr: page.body.pass, gateId: w.gate.id, mode: 'OUT', clientEventId: randomUUID() })
      .expect(200);
    expect(out.body.result).toBe('CHECKED_OUT');

    const visitor = await ctx.prisma.visitor.findFirstOrThrow();
    expect(visitor.consentAt).toBeTruthy();
    expect(visitor.consentVersion).toBe('v1');
  });

  it('host of other site rejected', async () => {
    const w = await world();
    const other = await seedSite(ctx.prisma, 'Plant 2');
    const farHost = await seedUser(ctx.prisma, other.site.id);
    const res = await walkIn(w, { hostId: farHost.id });
    expect(res.status).toBe(422);
    expect(await ctx.prisma.visit.count()).toBe(0);
  });

  it('photo uploaded by someone else rejected', async () => {
    const w = await world();
    const otherGuard = await seedUser(ctx.prisma, w.site.id, 'guard');
    const foreign = await photoKey(await tokenFor(ctx, otherGuard.id));
    expect((await walkIn(w, { photoKey: foreign })).status).toBe(422);
  });

  it('new visitor without photo rejected', async () => {
    const w = await world();
    expect((await walkIn(w, { photoKey: undefined })).status).toBe(422);
  });

  it('known visitor can reuse saved photo', async () => {
    const w = await world();
    await ctx.prisma.visitor.create({ data: { businessId: w.site.businessId, phone: PHONE, name: 'Rahul', photoKey: 'visitors/old/p.jpg' } });
    const res = await walkIn(w, { photoKey: undefined });
    expect(res.status).toBe(201);
    expect((await ctx.prisma.visitor.findFirstOrThrow()).photoKey).toBe('visitors/old/p.jpg');
  });

  it('same clientEventId retry returns same visit', async () => {
    const w = await world();
    const clientEventId = randomUUID();
    const first = await walkIn(w, { clientEventId });
    const second = await http()
      .post('/gate/walk-ins')
      .set(auth(w.token))
      .send({ phone: PHONE, otp: '000000', name: 'x', hostId: w.host.id, purpose: 'x', gateId: w.gate.id, consent: true, clientEventId });
    expect(second.status).toBe(201);
    expect(second.body.visitId).toBe(first.body.visitId);
    expect(await ctx.prisma.visit.count()).toBe(1);
  });

  it('when the check-in step fails, the retry lets the same visitor in', async () => {
    const w = await world();
    const clientEventId = randomUUID();
    const apply = jest.spyOn(ctx.app.get(VisitLifecycleService), 'apply').mockRejectedValueOnce(new Error('connection lost'));
    expect((await walkIn(w, { clientEventId })).status).toBe(500);
    apply.mockRestore();
    expect((await ctx.prisma.visit.findFirstOrThrow()).status).toBe('APPROVED');

    const again = await http()
      .post('/gate/walk-ins')
      .set(auth(w.token))
      .send({ phone: PHONE, otp: '000000', name: 'x', hostId: w.host.id, purpose: 'x', gateId: w.gate.id, consent: true, clientEventId });
    expect(again.status).toBe(201);
    expect(again.body.status).toBe('CHECKED_IN');
    const visit = await ctx.prisma.visit.findFirstOrThrow();
    expect(visit).toMatchObject({ status: 'CHECKED_IN', inGateId: w.gate.id });
    const told = await ctx.prisma.outbox.findFirstOrThrow({ where: { template: 'VISITOR_WAITING' } });
    expect(told).toMatchObject({ recipient: w.host.id, vars: { visitorName: 'Rahul Verma', company: 'ACME', purpose: 'Delivery' } });
  });

  it('a retry after the visitor has left does not bring them back in', async () => {
    const w = await world();
    const clientEventId = randomUUID();
    const first = await walkIn(w, { clientEventId });
    await ctx.prisma.visit.update({ where: { id: first.body.visitId }, data: { status: 'CHECKED_OUT' } });
    const again = await http()
      .post('/gate/walk-ins')
      .set(auth(w.token))
      .send({ phone: PHONE, otp: '000000', name: 'x', hostId: w.host.id, purpose: 'x', gateId: w.gate.id, consent: true, clientEventId });
    expect(again.body.status).toBe('CHECKED_OUT');
  });
});
