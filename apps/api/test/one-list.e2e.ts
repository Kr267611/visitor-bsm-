import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { io, Socket } from 'socket.io-client';
import { PassService } from '../src/passes/pass.service';
import { VisitLifecycleService } from '../src/visits/visit-lifecycle.service';
import { seedSite, seedUser, seedVisit } from './factories';
import { createTestApp, inTenant, resetData, TestContext, tokenFor } from './setup';

/** Two gates of one company: whoever belongs to both works from one list. */
describe('one list for every gate of the company', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function company() {
    const head = await seedSite(ctx.prisma, 'Head Office');
    const second = await seedSite(ctx.prisma, 'BSM 2');
    const both = async (role: 'guard' | 'reception' | 'employee') => {
      const user = await seedUser(ctx.prisma, head.site.id, role);
      await ctx.prisma.userPremises.create({ data: { userId: user.id, premisesId: second.site.id, businessId: head.business.id } });
      return { user, auth: { Authorization: `Bearer ${await tokenFor(ctx, user.id)}` } };
    };
    const only = await seedUser(ctx.prisma, head.site.id, 'guard');
    return {
      head,
      second,
      guard: await both('guard'),
      desk: await both('reception'),
      employee: await both('employee'),
      headGuard: { user: only, auth: { Authorization: `Bearer ${await tokenFor(ctx, only.id)}` } },
    };
  }

  const names = (rows: { premisesName: string }[]) => rows.map((r) => r.premisesName).sort();

  it('Inside and Expected show both gates, each visitor with the gate they belong to', async () => {
    const c = await company();
    for (const site of [c.head.site, c.second.site]) {
      await seedVisit(ctx.prisma, { premisesId: site.id, status: 'CHECKED_IN' });
      await seedVisit(ctx.prisma, { premisesId: site.id, status: 'APPROVED' });
    }
    const all = await http().get('/dashboard/live').set(c.guard.auth).expect(200);
    expect(names(all.body.inside)).toEqual(['BSM 2', 'Head Office']);
    expect(names(all.body.expected)).toEqual(['BSM 2', 'Head Office']);

    // Someone may still look at one of them, and a guard of one gate never sees the other.
    const one = await http().get('/dashboard/live').set(c.guard.auth).set('X-Premises-Id', c.second.site.id).expect(200);
    expect(names(one.body.inside)).toEqual(['BSM 2']);
    const own = await http().get('/dashboard/live').set(c.headGuard.auth).expect(200);
    expect(names(own.body.inside)).toEqual(['Head Office']);
  });

  it('the register, the numbers and the site list cover both gates', async () => {
    const c = await company();
    for (const site of [c.head.site, c.second.site]) {
      const visit = await seedVisit(ctx.prisma, { premisesId: site.id, status: 'CHECKED_IN' });
      await ctx.prisma.visit.update({ where: { id: visit.id }, data: { checkedInAt: new Date() } });
    }
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const read = async (path: string, premisesId?: string) => {
      const call = http().get(path).set(c.desk.auth);
      return (await (premisesId ? call.set('X-Premises-Id', premisesId) : call).expect(200)).body;
    };
    const register = `/gate-passes?from=${today}&to=${today}`;
    expect(names(await read(register))).toEqual(['BSM 2', 'Head Office']);
    expect(names(await read(register, c.second.site.id))).toEqual(['BSM 2']);
    expect(names(await read('/visits?scope=site'))).toEqual(['BSM 2', 'Head Office']);
    expect(names(await read('/visits?scope=site', c.second.site.id))).toEqual(['BSM 2']);
    expect(await read('/dashboard/stats')).toMatchObject({ insideNow: 2, visits: { today: 2 } });
    expect(await read('/dashboard/stats', c.second.site.id)).toMatchObject({ insideNow: 1, visits: { today: 1 } });
  });

  it('the guard can pick any gate; the main premises comes first', async () => {
    const c = await company();
    const all = await http().get('/gates').set(c.guard.auth).expect(200);
    expect(all.body).toEqual([
      { id: c.head.gate.id, name: 'Main Gate 1', premisesId: c.head.site.id, premisesName: 'Head Office' },
      { id: c.second.gate.id, name: 'Main Gate 1', premisesId: c.second.site.id, premisesName: 'BSM 2' },
    ]);
    const one = await http().get('/gates').set(c.guard.auth).set('X-Premises-Id', c.second.site.id).expect(200);
    expect(one.body.map((g: { id: string }) => g.id)).toEqual([c.second.gate.id]);
  });

  it('a pass from one gate works at the other for a guard of both, and the slip says which gate', async () => {
    const c = await company();
    const visit = await seedVisit(ctx.prisma, { premisesId: c.second.site.id });
    const qr = ctx.app.get(PassService).sign({ visitId: visit.id, premisesId: c.second.site.id, validFrom: visit.validFrom, validTo: visit.validTo });
    const scan = (auth: Record<string, string>, gateId: string, mode: 'IN' | 'OUT') =>
      http().post('/gate/scan').set(auth).send({ qr, gateId, mode, clientEventId: randomUUID() });

    const refused = await scan(c.headGuard.auth, c.head.gate.id, 'IN').expect(422);
    expect(refused.body.error).toBe('WRONG_SITE');
    await scan(c.guard.auth, c.second.gate.id, 'IN').expect(200);
    await scan(c.guard.auth, c.head.gate.id, 'OUT').expect(200);

    const slip = await http().get(`/visits/${visit.id}/gate-pass`).set(c.guard.auth).expect(200);
    expect(slip.body).toMatchObject({ premisesName: 'BSM 2', inGate: 'Main Gate 1', outGate: 'Head Office – Main Gate 1' });
  });

  it('an invite can name the premises, only one of your own', async () => {
    const c = await company();
    const invite = (premisesId?: string) =>
      http()
        .post('/visits')
        .set(c.employee.auth)
        .send({
          visitorName: 'Rahul Verma',
          visitorPhone: '98765 43210',
          validFrom: new Date(Date.now() + 3_600_000).toISOString(),
          validTo: new Date(Date.now() + 7_200_000).toISOString(),
          purpose: 'Meeting',
          ...(premisesId && { premisesId }),
        });
    const premisesOf = async (id: string) => (await ctx.prisma.visit.findUniqueOrThrow({ where: { id } })).premisesId;

    expect(await premisesOf((await invite(c.second.site.id).expect(201)).body.id)).toBe(c.second.site.id);
    expect(await premisesOf((await invite().expect(201)).body.id)).toBe(c.head.site.id);
    const third = await seedSite(ctx.prisma, 'Plant 3');
    expect((await invite(third.site.id).expect(403)).body.error).toBe('PREMISES_FORBIDDEN');
  });

  it('the live connection hears both gates, or only the chosen one', async () => {
    const c = await company();
    const url = `http://localhost:${(ctx.app.getHttpServer().address() as AddressInfo).port}/live`;
    const token = await tokenFor(ctx, c.guard.user.id);
    const sockets: Socket[] = [];
    const listen = async (premisesId?: string) => {
      const socket = io(url, { auth: { token, ...(premisesId && { premisesId }) }, transports: ['websocket'], reconnection: false });
      sockets.push(socket);
      const seen: string[] = [];
      socket.on('visit.updated', (e: { visitId: string }) => seen.push(e.visitId));
      await new Promise((resolve) => socket.once('ready', () => resolve(null)));
      return { socket, seen };
    };
    try {
      const all = await listen();
      const one = await listen(c.second.site.id);
      const ids: string[] = [];
      for (const site of [c.head.site, c.second.site]) {
        const visit = await seedVisit(ctx.prisma, { premisesId: site.id });
        ids.push(visit.id);
        const heard = new Promise((resolve) => all.socket.once('visit.updated', resolve));
        await inTenant(ctx, ctx.app.get(VisitLifecycleService)).apply({ visitId: visit.id, action: 'CHECK_IN', actorId: null });
        await heard;
      }
      await new Promise((r) => setTimeout(r, 150));
      expect(all.seen).toEqual(ids);
      expect(one.seen).toEqual([ids[1]]);
    } finally {
      sockets.forEach((s) => s.disconnect());
    }
  });
});
