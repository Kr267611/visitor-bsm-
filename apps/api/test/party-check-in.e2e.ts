import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { seedBusiness, seedSite, seedUser } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

const PHONE = '+919876543210';

describe('short check-in for regular parties', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  const party = (businessId: string, name: string, marka: string | null = null) =>
    ctx.prisma.party.create({ data: { businessId, name, nameKey: name.toLowerCase(), marka } });

  /** Head Office lets visitors straight in; one party is on the list. */
  async function setup(checkinOnApproval = false) {
    const { site, gate, business } = await seedSite(ctx.prisma, 'Head Office');
    await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { checkinOnApproval } });
    const guard = await seedUser(ctx.prisma, site.id, 'guard');
    const ram = await party(business.id, 'RAM TEXTILES', 'RAM TEX');
    return {
      site,
      gate,
      business,
      ram,
      base: `/public/premises/${business.slug}/${site.webSlug}`,
      guard: { Authorization: `Bearer ${await tokenFor(ctx, guard.id)}` },
    };
  }

  async function goIn(base: string, body: object, phone = PHONE) {
    const { sessionToken } = (await http().post(`${base}/start`).send({ phone }).expect(200)).body;
    return http().post(`${base}/party-check-in`).set('x-checkin-session', sessionToken).send({ consent: true, ...body });
  }

  it('the page offers the short form only when there are parties and no OTP', async () => {
    const { base, site } = await setup();
    expect((await http().get(base).expect(200)).body.partyForm).toBe(true);
    await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { verifyPhone: true } });
    expect((await http().get(base).expect(200)).body.partyForm).toBe(false);
    await ctx.prisma.premisesSetting.update({ where: { premisesId: site.id }, data: { verifyPhone: false } });
    await ctx.prisma.party.deleteMany();
    expect((await http().get(base).expect(200)).body.partyForm).toBe(false);
  });

  it('party and mobile are enough: the visitor is Inside as the party, and the guard scans them out', async () => {
    const { base, ram, gate, guard } = await setup();
    const res = await goIn(base, { partyId: ram.id });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'CHECKED_IN', existing: false });

    const live = await http().get('/dashboard/live').set(guard).expect(200);
    expect(live.body.inside).toEqual([
      expect.objectContaining({ visitorName: 'RAM TEXTILES (RAM TEX)', company: null, photoUrl: null, purpose: 'Party visit', hostName: 'Security gate' }),
    ]);
    const page = await http().get(`/public/invites/${res.body.token}`).expect(200);
    expect(page.body).toMatchObject({ status: 'CHECKED_IN', visitorName: 'RAM TEXTILES (RAM TEX)' });

    const out = await http().post('/gate/scan').set(guard).send({ qr: page.body.pass, gateId: gate.id, mode: 'OUT', clientEventId: randomUUID() }).expect(200);
    expect(out.body).toMatchObject({ result: 'CHECKED_OUT', visitor: { name: 'RAM TEXTILES (RAM TEX)' } });

    const visit = await ctx.prisma.visit.findFirstOrThrow({ include: { events: { orderBy: { occurredAt: 'asc' } } } });
    expect(visit).toMatchObject({ type: 'SELF', partyId: ram.id, hostId: null, status: 'CHECKED_OUT' });
    expect(visit.checkedInAt).toBeInstanceOf(Date);
    expect(visit.events.map((e) => e.type)).toEqual(['CREATED', 'CHECK_IN', 'CHECK_OUT']);
    // Nobody proved the number, so nothing is sent to it.
    expect(await ctx.prisma.outbox.count({ where: { channel: 'SMS' } })).toBe(0);
  });

  it('with approval on, the request waits for the guard', async () => {
    const { base, ram, guard } = await setup(true);
    const res = await goIn(base, { partyId: ram.id });
    expect(res.body.status).toBe('PENDING_APPROVAL');
    const live = await http().get('/dashboard/live').set(guard).expect(200);
    expect(live.body.pending).toEqual([expect.objectContaining({ visitorName: 'RAM TEXTILES (RAM TEX)' })]);
    await http().post(`/visits/${live.body.pending[0].id}/approve`).set(guard).send({}).expect(200);
    expect((await http().get(`/public/invites/${res.body.token}`).expect(200)).body.status).toBe('APPROVED');
  });

  it('a name and photo saved for the number are neither shown nor changed', async () => {
    const { base, ram, business, guard } = await setup();
    await ctx.prisma.visitor.create({
      data: { businessId: business.id, phone: PHONE, name: 'Rahul Verma', company: 'ACME', photoKey: 'visitors/old.jpg', deleteAfter: new Date('2020-01-01') },
    });
    const res = await goIn(base, { partyId: ram.id });
    expect(res.body.status).toBe('CHECKED_IN');

    const page = await http().get(`/public/invites/${res.body.token}`).expect(200);
    const live = await http().get('/dashboard/live').set(guard).expect(200);
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const slip = await http().get(`/visits/${live.body.inside[0].id}/gate-pass`).set(guard).expect(200);
    for (const body of [page.body, live.body, slip.body]) expect(JSON.stringify(body)).not.toMatch(/Rahul|ACME|old\.jpg/);
    expect(slip.body).toMatchObject({ visitorName: 'RAM TEXTILES (RAM TEX)', phone: PHONE, photoUrl: null });

    const saved = await ctx.prisma.visitor.findFirstOrThrow({ where: { phone: PHONE } });
    expect(saved).toMatchObject({ name: 'Rahul Verma', company: 'ACME', photoKey: 'visitors/old.jpg' });
    expect(saved.deleteAfter!.getTime()).toBeGreaterThan(Date.now());

    // The register finds the visit by its party.
    const guardUser = await http().get(`/gate-passes?from=${today}&to=${today}&q=ram%20tex`).set(guard).expect(200);
    expect(guardUser.body.map((p: { visitorName: string }) => p.visitorName)).toEqual(['RAM TEXTILES (RAM TEX)']);
  });

  it('the same number can come from another party later: each visit keeps its own party', async () => {
    const { base, ram, business, guard } = await setup();
    const shree = await party(business.id, 'Shree Fabrics');
    await goIn(base, { partyId: ram.id });
    await ctx.prisma.visit.updateMany({ data: { status: 'CHECKED_OUT' } });
    expect((await goIn(base, { partyId: shree.id })).body.status).toBe('CHECKED_IN');
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const rows = await http().get(`/gate-passes?from=${today}&to=${today}`).set(guard).expect(200);
    expect(rows.body.map((p: { visitorName: string }) => p.visitorName)).toEqual(['Shree Fabrics', 'RAM TEXTILES (RAM TEX)']);
  });

  it('refuses an unknown party, another business’s party, no consent, and a number already inside', async () => {
    const { base, ram } = await setup();
    const theirs = await party((await seedBusiness(ctx.prisma)).id, 'RAM TEXTILES');
    for (const partyId of [theirs.id, randomUUID()]) {
      const res = await goIn(base, { partyId });
      expect(res.status).toBe(422);
      expect(res.body.message).toBe('Please choose your party from the list again.');
    }
    expect((await goIn(base, {})).status).toBe(422);
    expect((await goIn(base, { partyId: ram.id, consent: false })).body.error).toBe('CONSENT_REQUIRED');
    expect(await ctx.prisma.visit.count()).toBe(0);
    expect(await ctx.prisma.visitor.count()).toBe(0);

    await goIn(base, { partyId: ram.id });
    const again = await goIn(base, { partyId: ram.id });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('REQUEST_OPEN');
    expect(await ctx.prisma.visit.count()).toBe(1);
  });

  it('search shows the exact marka first, then names that start with the text', async () => {
    const { base, business } = await setup();
    for (let i = 1; i <= 9; i++) await party(business.id, `A${i} Omega Silk`, null);
    await party(business.id, 'Zed Traders', 'OME');
    await party(business.id, 'Omega House', null);
    const found = await http().get(`${base}/parties?q=ome`).expect(200);
    expect(found.body).toHaveLength(8);
    expect(found.body.slice(0, 3).map((p: { name: string }) => p.name)).toEqual(['Zed Traders', 'Omega House', 'A1 Omega Silk']);
    // Signs that mean "anything" in a database search are plain text here.
    expect((await http().get(`${base}/parties?q=${encodeURIComponent('%%%')}`).expect(200)).body).toEqual([]);
  });

  it('a marka that many parties share shows them all when typed in full, up to twenty', async () => {
    const { base, business } = await setup();
    for (let i = 10; i < 25; i++) await party(business.id, `Shared ${i}`, 'SNF');
    for (let i = 10; i < 35; i++) await party(business.id, `Crowd ${i}`, 'CROWD');
    const count = async (q: string) => (await http().get(`${base}/parties?q=${q}`).expect(200)).body.length;
    expect(await count('snf')).toBe(15);
    expect(await count('crowd')).toBe(20);
    expect(await count('shared')).toBe(8);
  });

  it('a one or two letter marka is found only when typed in full, so short text never lists parties', async () => {
    const { base, business } = await setup();
    await party(business.id, 'Gita Textiles', 'GT');
    await party(business.id, 'GTX Fabrics', null);
    await party(business.id, 'PK', null);
    const names = async (q: string) => (await http().get(`${base}/parties?q=${encodeURIComponent(q)}`).expect(200)).body.map((p: { name: string }) => p.name);
    expect(await names('gt')).toEqual(['Gita Textiles']);
    expect(await names(' PK ')).toEqual(['PK']);
    expect(await names('g')).toEqual([]);
    expect(await names('')).toEqual([]);
  });
});
