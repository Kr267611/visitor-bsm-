import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { seedBusiness, seedSite, seedUser } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)]);
const PHONE = '9876543210';

describe('QR self check-in', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());
  const otpFrom = () => ctx.sms.sent.at(-1)!.text.match(/\d{6}/)![0];

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function setup() {
    const { site, gate, business } = await seedSite(ctx.prisma, 'Head Office');
    const host = await seedUser(ctx.prisma, site.id, 'employee', { name: 'Anita Singh' });
    const guard = await seedUser(ctx.prisma, site.id, 'guard');
    const base = `/public/premises/${business.slug}/${site.webSlug}`;
    return { site, gate, business, host, guard, base };
  }

  async function verify(base: string, body: object = {}) {
    await http().post(`${base}/otp`).send({ phone: PHONE }).expect(204);
    const res = await http()
      .post(`${base}/verify`)
      .send({ phone: PHONE, otp: otpFrom(), ...body })
      .expect(200);
    return res.body as { sessionToken: string; visitor: unknown; activeVisit: { status: string; token: string } | null };
  }

  async function checkIn(base: string, session: string, hostId: string | undefined, over: object = {}) {
    const photo = await http()
      .post(`${base}/photo`)
      .set('x-checkin-session', session)
      .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
      .expect(201);
    return http()
      .post(`${base}/check-in`)
      .set('x-checkin-session', session)
      .send({ name: 'Rahul Verma', company: 'ACME', purpose: 'Meeting', purposeNote: 'Yarn delivery for order 452', hostId, photoKey: photo.body.key, consent: true, ...over });
  }

  it('landing shows business, premises and that it is open', async () => {
    const { base } = await setup();
    const res = await http().get(base).expect(200);
    expect(res.body).toMatchObject({ premisesName: 'Head Office', status: 'open', needsLocation: false });
    expect(res.body.businessName).toEqual(expect.any(String));
    await http().get('/public/premises/nope/nope').expect(404);
  });

  it('full journey: OTP, host, photo, waiting, approval, gate, self check-out', async () => {
    const { base, host, guard, gate } = await setup();
    const { sessionToken, visitor, activeVisit } = await verify(base);
    expect(visitor).toBeNull();
    expect(activeVisit).toBeNull();

    const hosts = await http().get(`${base}/hosts?q=ani`).set('x-checkin-session', sessionToken).expect(200);
    expect(hosts.body).toEqual([{ id: host.id, name: 'Anita Singh', department: null, designation: null }]);

    const res = await checkIn(base, sessionToken, host.id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'PENDING_APPROVAL', existing: false });
    const token = res.body.token as string;

    const visit = await ctx.prisma.visit.findFirstOrThrow({ where: { type: 'SELF' } });
    const box = await ctx.prisma.outbox.findMany({ where: { visitId: visit.id }, orderBy: { template: 'asc' } });
    expect(box.map((b) => [b.channel, b.template])).toEqual([
      ['PUSH', 'APPROVAL_REQUEST'],
      ['SMS', 'SELF_CHECKIN_LINK'],
    ]);
    expect((box[1].vars as { link: string }).link).toContain(token);

    // Waiting screen = the status link.
    const waiting = await http().get(`/public/invites/${token}`).expect(200);
    expect(waiting.body).toMatchObject({ status: 'PENDING_APPROVAL', pass: null });

    // Host approves: the same link now shows the pass.
    await http()
      .post(`/visits/${visit.id}/approve`)
      .set('Authorization', `Bearer ${await tokenFor(ctx, host.id)}`)
      .send({})
      .expect(200);
    const approved = await http().get(`/public/invites/${token}`).expect(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.pass).toMatch(/^v1\./);

    await http()
      .post('/gate/scan')
      .set('Authorization', `Bearer ${await tokenFor(ctx, guard.id)}`)
      .send({ qr: approved.body.pass, gateId: gate.id, mode: 'IN', clientEventId: randomUUID() })
      .expect(200);

    // On the way out the visitor cannot check themselves out: the guard scans their pass.
    const again = await verify(base);
    expect(again.activeVisit?.status).toBe('CHECKED_IN');
    const self = await http().post(`${base}/check-out`).set('x-checkin-session', again.sessionToken).expect(403);
    expect(self.body.message).toBe('Please show your pass to the guard at the gate to check out.');
    const out = await http()
      .post('/gate/scan')
      .set('Authorization', `Bearer ${await tokenFor(ctx, guard.id)}`)
      .send({ qr: approved.body.pass, gateId: gate.id, mode: 'OUT', clientEventId: randomUUID() })
      .expect(200);
    expect(out.body.result).toBe('CHECKED_OUT');
    expect(out.body.gatePassNo).toMatch(/^GP-\d{4}-\d{5}$/);
    const events = await ctx.prisma.visitEvent.findMany({ where: { visitId: visit.id }, orderBy: { occurredAt: 'asc' } });
    expect(events.map((e) => e.type)).toEqual(['CREATED', 'APPROVE', 'CHECK_IN', 'CHECK_OUT']);
    expect(events.every((e) => e.businessId === visit.businessId)).toBe(true);
  });

  it('premises without approval lets the visitor straight in and tells the person they came to meet', async () => {
    const { base, site, host } = await setup();
    await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { checkinOnApproval: false } });
    const { sessionToken } = await verify(base);
    const res = await checkIn(base, sessionToken, host.id);
    expect(res.body.status).toBe('CHECKED_IN');
    const page = await http().get(`/public/invites/${res.body.token}`).expect(200);
    expect(page.body.status).toBe('CHECKED_IN');
    expect(page.body.pass).toMatch(/^v1\./);

    const visit = await ctx.prisma.visit.findFirstOrThrow({
      where: { premisesId: site.id },
      include: { events: { orderBy: { occurredAt: 'asc' } } },
    });
    expect(visit.checkedInAt).toBeInstanceOf(Date);
    expect(visit.events.map((e) => e.type)).toEqual(['CREATED', 'CHECK_IN']);
    const told = await ctx.prisma.outbox.findFirstOrThrow({ where: { template: 'VISITOR_WAITING' } });
    expect(told).toMatchObject({ channel: 'PUSH', recipient: host.id });
    expect(told.vars).toEqual({ visitorName: 'Rahul Verma', company: 'ACME', purpose: 'Meeting' });
  });

  it('scanning again never creates a second visit; the new link replaces the old one', async () => {
    const { base, host } = await setup();
    const first = await checkIn(base, (await verify(base)).sessionToken, host.id);
    const second = await verify(base);
    expect(second.activeVisit?.status).toBe('PENDING_APPROVAL');
    const again = await checkIn(base, second.sessionToken, host.id);
    expect(again.body.existing).toBe(true);
    expect(await ctx.prisma.visit.count()).toBe(1);
    await http().get(`/public/invites/${first.body.token}`).expect(404);
    await http().get(`/public/invites/${again.body.token}`).expect(200);
  });

  it('returning visitor is prefilled and may skip the photo', async () => {
    const { base, site, host } = await setup();
    await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { checkinOnApproval: false } });
    const first = await checkIn(base, (await verify(base)).sessionToken, host.id);
    await ctx.prisma.visit.updateMany({ data: { status: 'CHECKED_OUT' } });
    const back = await verify(base);
    expect(back.visitor).toEqual({ name: 'Rahul Verma', company: 'ACME', hasPhoto: true });
    const res = await http()
      .post(`${base}/check-in`)
      .set('x-checkin-session', back.sessionToken)
      .send({ name: 'Rahul Verma', purpose: 'Meeting', purposeNote: 'Yarn delivery', hostId: host.id, consent: true })
      .expect(201);
    expect(res.body.existing).toBe(false);
    expect(first.body.token).not.toBe(res.body.token);
  });

  it('new visitor needs a photo and consent; photo must come from this session', async () => {
    const { base, host } = await setup();
    const { sessionToken } = await verify(base);
    const send = (body: object) => http().post(`${base}/check-in`).set('x-checkin-session', sessionToken).send({ name: 'R', purpose: 'Meeting', purposeNote: 'Yarn delivery', hostId: host.id, consent: true, ...body });
    expect((await send({})).body.message).toMatch(/Please take your photo/);
    expect((await send({ photoKey: 'self/other/session/x.jpg' })).status).toBe(422);
    const res = await checkIn(base, sessionToken, host.id, { consent: false });
    expect(res.body.error).toBe('CONSENT_REQUIRED');
    expect(await ctx.prisma.visit.count()).toBe(0);
  });

  it('host must be an active host at this premises', async () => {
    const { base, business } = await setup();
    const other = await seedSite(ctx.prisma, 'Plant 2', business.id);
    const elsewhere = await seedUser(ctx.prisma, other.site.id, 'employee', { name: 'Anita Elsewhere' });
    const { sessionToken } = await verify(base);
    const hosts = await http().get(`${base}/hosts?q=anita`).set('x-checkin-session', sessionToken).expect(200);
    expect(hosts.body.map((h: { name: string }) => h.name)).toEqual(['Anita Singh']);
    const res = await checkIn(base, sessionToken, elsewhere.id);
    expect(res.status).toBe(422);
  });

  it('lists everyone a visitor can meet, with department and designation, never a phone', async () => {
    const { site, base, host } = await setup();
    const dept = await ctx.prisma.department.create({ data: { businessId: site.businessId, name: 'Weaving' } });
    const master = await seedUser(ctx.prisma, site.id, 'employee', { name: 'Rakesh Patel' });
    await ctx.prisma.user.update({ where: { id: master.id }, data: { departmentId: dept.id, designation: 'Master' } });
    await seedUser(ctx.prisma, site.id, 'employee', { name: 'Not A Host', isHost: false });
    const { sessionToken } = await verify(base);
    const all = await http().get(`${base}/hosts`).set('x-checkin-session', sessionToken).expect(200);
    expect(all.body).toEqual([
      { id: host.id, name: 'Anita Singh', department: null, designation: null },
      { id: master.id, name: 'Rakesh Patel', department: 'Weaving', designation: 'Master' },
    ]);
    expect(JSON.stringify(all.body)).not.toMatch(/\+91|phone/);
    // Without a session there is no list.
    await http().get(`${base}/hosts`).expect(401);
  });

  it('the visitor picks a category from the list and writes about the visit', async () => {
    const { base } = await setup();
    const { sessionToken } = await verify(base);
    // No category, or one that is not on the premises list.
    expect((await checkIn(base, sessionToken, undefined, { purpose: '' })).status).toBe(422);
    const odd = await checkIn(base, sessionToken, undefined, { purpose: 'Party' });
    expect(odd.status).toBe(422);
    expect(odd.body.message).toBe('Please choose the purpose of your visit from the list.');
    // The visitor's own words are required too.
    expect((await checkIn(base, sessionToken, undefined, { purposeNote: undefined })).status).toBe(422);
    expect((await checkIn(base, sessionToken, undefined, { purposeNote: 'ab' })).status).toBe(422);
  });

  it('without a host the request goes to the reception desk, which approves it', async () => {
    const { site, base } = await setup();
    const reception = await seedUser(ctx.prisma, site.id, 'reception');
    const { sessionToken } = await verify(base);
    const res = await checkIn(base, sessionToken, undefined, { purpose: 'Delivery / Dispatch', purposeNote: 'Yarn delivery for order 452, to meet the weaving master' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING_APPROVAL');

    const visit = await ctx.prisma.visit.findFirstOrThrow({ where: { premisesId: site.id } });
    expect(visit).toMatchObject({ hostId: null, purpose: 'Delivery / Dispatch', purposeNote: 'Yarn delivery for order 452, to meet the weaving master' });
    const outbox = await ctx.prisma.outbox.findMany({ where: { visitId: visit.id } });
    expect(outbox.map((o) => o.template)).toEqual(['SELF_CHECKIN_LINK']);
    expect(outbox[0].vars).toMatchObject({ hostName: 'the security gate' });

    const deskToken = await tokenFor(ctx, reception.id);
    const desk = { Authorization: `Bearer ${deskToken}` };
    const live = await http().get('/dashboard/live').set(desk).expect(200);
    expect(live.body.pending).toEqual([
      expect.objectContaining({
        id: visit.id,
        hostName: 'Security gate',
        purpose: 'Delivery / Dispatch',
        purposeNote: 'Yarn delivery for order 452, to meet the weaving master',
      }),
    ]);
    const waiting = await http().get(`/public/invites/${res.body.token}`).expect(200);
    expect(waiting.body.hostName).toBe('Security gate');

    await http().post(`/visits/${visit.id}/approve`).set(desk).send({}).expect(200);
    expect((await ctx.prisma.visit.findUniqueOrThrow({ where: { id: visit.id } })).status).toBe('APPROVED');
  });

  describe('regular parties', () => {
    const start = (base: string) => http().post(`${base}/start`).send({ phone: PHONE });
    const party = (businessId: string, name: string, marka: string | null = null) =>
      ctx.prisma.party.create({ data: { businessId, name, nameKey: name.toLowerCase(), marka } });

    it('the form finds a party by name or marka after 3 letters, showing only name and marka', async () => {
      const { base, business } = await setup();
      await party(business.id, 'RAM TEXTILES', 'RAM TEX');
      await party(business.id, 'Shree Fabrics');
      for (let i = 1; i <= 10; i++) await party(business.id, `Tex Party ${String(i).padStart(2, '0')}`);
      const other = await seedBusiness(ctx.prisma);
      await party(other.id, 'RAM TEXTILES OTHER');

      expect((await http().get(`${base}/parties?q=ra`).expect(200)).body).toEqual([]);
      const byMarka = await http().get(`${base}/parties?q=ram%20tex`).expect(200);
      expect(byMarka.body).toEqual([{ id: expect.any(String), name: 'RAM TEXTILES', marka: 'RAM TEX' }]);
      const many = await http().get(`${base}/parties?q=tex`).expect(200);
      expect(many.body).toHaveLength(8);
      expect(Object.keys(many.body[0]).sort()).toEqual(['id', 'marka', 'name']);
    });

    it('a request with a party saves it on the visit and shows it as the company', async () => {
      const { base, business, site } = await setup();
      const ram = await party(business.id, 'RAM TEXTILES', 'RAM TEX');
      const res = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined, { partyId: ram.id, company: 'Ignored' });
      expect(res.status).toBe(201);
      const visit = await ctx.prisma.visit.findFirstOrThrow({ where: { premisesId: site.id }, include: { visitor: true } });
      expect(visit.partyId).toBe(ram.id);
      expect(visit.visitor.company).toBe('RAM TEXTILES (RAM TEX)');
    });

    it('when the marka is the party name, the company is just the name', async () => {
      const { base, business, site } = await setup();
      const p = await party(business.id, 'Shree Fabrics', 'SHREE FABRICS');
      expect((await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined, { partyId: p.id })).status).toBe(201);
      const visit = await ctx.prisma.visit.findFirstOrThrow({ where: { premisesId: site.id }, include: { visitor: true } });
      expect(visit.visitor.company).toBe('Shree Fabrics');
    });

    it('an unknown party, or one from another business, is refused and nothing is saved', async () => {
      const { base, site } = await setup();
      const other = await seedBusiness(ctx.prisma);
      const theirs = await party(other.id, 'RAM TEXTILES');
      for (const partyId of [theirs.id, randomUUID()]) {
        const res = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined, { partyId });
        expect(res.status).toBe(422);
        expect(res.body.message).toBe('Please choose your party from the list again.');
      }
      expect(await ctx.prisma.visit.count({ where: { premisesId: site.id } })).toBe(0);
    });
  });

  describe('without OTP (the default)', () => {
    const start = (base: string, body: object = {}) => http().post(`${base}/start`).send({ phone: PHONE, ...body });

    it('the visitor sends the request straight away; no SMS goes to the typed number; the gate approves', async () => {
      const { base, guard, site } = await setup();
      expect((await http().get(base).expect(200)).body.verifyPhone).toBe(false);
      const { sessionToken } = (await start(base).expect(200)).body;
      const res = await checkIn(base, sessionToken, undefined, { purpose: 'Delivery / Dispatch' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'PENDING_APPROVAL', existing: false });
      expect(ctx.sms.sent).toHaveLength(0);

      const visit = await ctx.prisma.visit.findFirstOrThrow({ where: { premisesId: site.id } });
      expect(await ctx.prisma.outbox.count({ where: { visitId: visit.id, channel: 'SMS' } })).toBe(0);
      await http().post(`/visits/${visit.id}/approve`).set('Authorization', `Bearer ${await tokenFor(ctx, guard.id)}`).send({}).expect(200);
      const page = await http().get(`/public/invites/${res.body.token}`).expect(200);
      expect(page.body.status).toBe('APPROVED');
      expect(page.body.pass).toEqual(expect.any(String));
    });

    it('without approval the visitor must say who they came to meet', async () => {
      const { base, site, host } = await setup();
      await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { checkinOnApproval: false } });
      expect((await http().get(base).expect(200)).body.needsApproval).toBe(false);
      const noHost = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined);
      expect(noHost.status).toBe(422);
      expect(noHost.body.message).toBe('Please choose who you came to meet.');
      expect(await ctx.prisma.visit.count({ where: { premisesId: site.id } })).toBe(0);

      const res = await checkIn(base, (await start(base).expect(200)).body.sessionToken, host.id);
      expect(res.body.status).toBe('CHECKED_IN');
      // Scanning again while inside is refused: the guard checks them out.
      const again = await checkIn(base, (await start(base).expect(200)).body.sessionToken, host.id);
      expect(again.body.error).toBe('REQUEST_OPEN');
    });

    it('with approval (the default) choosing a host stays optional', async () => {
      const { base } = await setup();
      expect((await http().get(base).expect(200)).body.needsApproval).toBe(true);
      const res = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined);
      expect(res.body.status).toBe('PENDING_APPROVAL');
    });

    it('a number with an open request is refused, and the open visit and its link stay as they were', async () => {
      const { base, site } = await setup();
      const first = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined);
      const before = await ctx.prisma.visit.findFirstOrThrow({ where: { premisesId: site.id } });

      const again = await checkIn(base, (await start(base).expect(200)).body.sessionToken, undefined, { name: 'Someone Else' });
      expect(again.status).toBe(409);
      expect(again.body.error).toBe('REQUEST_OPEN');
      expect(again.body.token).toBeUndefined();
      const after = await ctx.prisma.visit.findUniqueOrThrow({ where: { id: before.id } });
      expect(after.inviteTokenHash).toBe(before.inviteTokenHash);
      expect(await ctx.prisma.visit.count({ where: { premisesId: site.id } })).toBe(1);
      await http().get(`/public/invites/${first.body.token}`).expect(200);
      // The start response never reveals anything saved for the number.
      expect(Object.keys((await start(base).expect(200)).body)).toEqual(['sessionToken']);
    });

    it('a photo is always needed, even when the number has one on file', async () => {
      const { base, business } = await setup();
      await ctx.prisma.visitor.create({ data: { businessId: business.id, phone: '+91' + PHONE, name: 'Old Name', photoKey: 'visitors/old.jpg' } });
      const { sessionToken } = (await start(base).expect(200)).body;
      const res = await http()
        .post(`${base}/check-in`)
        .set('x-checkin-session', sessionToken)
        .send({ name: 'Rahul Verma', purpose: 'Meeting', purposeNote: 'Yarn delivery', consent: true });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe('Please take your photo.');
    });

    it('self check-out needs OTP; the guard checks the visitor out instead', async () => {
      const { base } = await setup();
      const { sessionToken } = (await start(base).expect(200)).body;
      await http().post(`${base}/check-out`).set('x-checkin-session', sessionToken).expect(403);
    });

    it('a premises that turns OTP on refuses the shortcut', async () => {
      const { base, site } = await setup();
      await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { verifyPhone: true } });
      expect((await http().get(base).expect(200)).body.verifyPhone).toBe(true);
      await start(base).expect(403);
    });

    it('visiting hours still apply', async () => {
      const { base, site } = await setup();
      await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { visitStart: '00:00', visitEnd: '00:01' } });
      const res = await start(base);
      expect([403]).toContain(res.status);
    });
  });

  it('new premises start with the textile purpose list', async () => {
    const { base } = await setup();
    const info = await http().get(base).expect(200);
    expect(info.body.purposes).toEqual([
      'Meeting', 'Delivery / Dispatch', 'Raw material supply', 'Job work', 'Machine service / repair',
      'Sample / Order', 'Payment / Accounts', 'Interview', 'Other',
    ]);
  });

  describe('location', () => {
    async function geofenced() {
      const s = await setup();
      await ctx.prisma.premises.update({ where: { id: s.site.id }, data: { lat: 21.17, lng: 72.83, geofenceM: 150 } });
      return s;
    }

    it('landing says location is needed; verify without it is refused', async () => {
      const { base } = await geofenced();
      expect((await http().get(base)).body.needsLocation).toBe(true);
      await http().post(`${base}/otp`).send({ phone: PHONE }).expect(204);
      const res = await http().post(`${base}/verify`).send({ phone: PHONE, otp: otpFrom() });
      expect(res.status).toBe(422);
      expect(res.body.error).toBe('LOCATION_REQUIRED');
    });

    it('far away is refused even with a vague fix; nearby with a vague fix is allowed', async () => {
      const { base } = await geofenced();
      await http().post(`${base}/otp`).send({ phone: PHONE }).expect(204);
      const otp = otpFrom();
      const far = await http()
        .post(`${base}/verify`)
        .send({ phone: PHONE, otp, location: { lat: 21.2, lng: 72.83, accuracy: 5000 } });
      expect(far.status).toBe(403);
      expect(far.body.error).toBe('OUTSIDE_PREMISES');
      // ~200 m away, accuracy 80 m: inside 150 m + 80 m credit.
      const near = await http()
        .post(`${base}/verify`)
        .send({ phone: PHONE, otp, location: { lat: 21.1718, lng: 72.83, accuracy: 80 } });
      expect(near.status).toBe(200);
    });
  });

  describe('availability', () => {
    it('outside visiting hours is closed', async () => {
      const { base, site } = await setup();
      await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { visitStart: '23:59', visitEnd: '23:59' } });
      expect((await http().get(base)).body.status).toBe('closed');
      const res = await http().post(`${base}/otp`).send({ phone: PHONE });
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('PREMISES_CLOSED');
      expect(ctx.sms.sent).toHaveLength(0);
    });

    it('module not in plan or inactive business is unavailable', async () => {
      const { base, business } = await setup();
      const plan = await ctx.prisma.plan.create({ data: { code: `p-${randomUUID().slice(0, 8)}`, name: 'No desk', features: ['dashboard'] } });
      await ctx.prisma.business.update({ where: { id: business.id }, data: { planId: plan.id } });
      expect((await http().get(base)).body.status).toBe('unavailable');
      expect((await http().post(`${base}/otp`).send({ phone: PHONE })).body.error).toBe('PREMISES_UNAVAILABLE');
      await ctx.prisma.business.update({ where: { id: business.id }, data: { isActive: false } });
      expect((await http().get(base)).body.status).toBe('unavailable');
    });
  });

  describe('security', () => {
    it('wrong OTP reveals nothing', async () => {
      const { base } = await setup();
      await http().post(`${base}/otp`).send({ phone: PHONE }).expect(204);
      const res = await http().post(`${base}/verify`).send({ phone: PHONE, otp: '000000' });
      expect(res.status).toBe(401);
      expect(res.body.sessionToken).toBeUndefined();
    });

    it('a session works only at its own premises', async () => {
      const { base, business } = await setup();
      const other = await seedSite(ctx.prisma, 'Plant 2', business.id);
      const otherBase = `/public/premises/${business.slug}/${other.site.webSlug}`;
      const { sessionToken } = await verify(base);
      await http().get(`${otherBase}/hosts`).set('x-checkin-session', sessionToken).expect(401);
      await http().get(`${base}/hosts`).expect(401);
    });

    it('a session is not a sign-in token, and a sign-in token is not a session', async () => {
      const { base, guard } = await setup();
      const { sessionToken } = await verify(base);
      await http().get('/me').set('Authorization', `Bearer ${sessionToken}`).expect(401);
      const signIn = await tokenFor(ctx, guard.id);
      await http().get(`${base}/hosts`).set('x-checkin-session', signIn).expect(401);
    });

    it('same premises slug in another business is a different premises', async () => {
      const { base, site } = await setup();
      const other = await seedBusiness(ctx.prisma);
      const theirs = await seedSite(ctx.prisma, 'Head Office', other.id);
      await ctx.prisma.premises.update({ where: { id: theirs.site.id }, data: { webSlug: site.webSlug } });
      const { sessionToken } = await verify(base);
      const otherBase = `/public/premises/${other.slug}/${site.webSlug}`;
      await http().get(`${otherBase}/hosts`).set('x-checkin-session', sessionToken).expect(401);
    });

    it('self check-out is refused even after OTP: only the guard checks visitors out', async () => {
      const { base } = await setup();
      const { sessionToken } = await verify(base);
      const res = await http().post(`${base}/check-out`).set('x-checkin-session', sessionToken);
      expect(res.status).toBe(403);
    });
  });
});
