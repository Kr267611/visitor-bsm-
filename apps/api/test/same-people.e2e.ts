import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { seedBusiness, seedSite, seedUser, seedVisit } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

const SQL = readFileSync(join(__dirname, '../prisma/migrations/20261231090000_same_people_both_premises/migration.sql'), 'utf8');

/** Head Office and BSM 2 are gates of one company: the same people work at both. */
describe('Head Office and BSM 2 have the same people', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function company(slug: string) {
    const business = await seedBusiness(ctx.prisma, slug);
    const premises = async (name: string, webSlug: string) => {
      const { site, gate } = await seedSite(ctx.prisma, name, business.id);
      await ctx.prisma.premises.update({ where: { id: site.id }, data: { webSlug } });
      return { id: site.id, gate };
    };
    const head = await premises('Head Office', 'head-office');
    const second = await premises('BSM 2', 'bsm-2');
    await ctx.prisma.gate.delete({ where: { id: second.gate.id } });
    return { business, head, second };
  }
  const at = async (id: string) =>
    (await ctx.prisma.userPremises.findMany({ where: { userId: id } })).map((p) => p.premisesId).sort();

  it('links everyone to both, gives BSM 2 a gate, and changes nothing the second time or for another business', async () => {
    const { business, head, second } = await company('bsm');
    const host = await seedUser(ctx.prisma, head.id, 'employee', { name: 'Anita Singh' });
    const guard = await seedUser(ctx.prisma, head.id, 'guard');
    const other = await company('other');
    const stranger = await seedUser(ctx.prisma, other.head.id, 'employee');

    await ctx.prisma.$executeRawUnsafe(SQL);
    expect(await at(host.id)).toEqual([head.id, second.id].sort());
    expect(await at(guard.id)).toEqual([head.id, second.id].sort());
    expect(await at(stranger.id)).toEqual([other.head.id]);
    expect(await ctx.prisma.gate.findMany({ where: { premisesId: second.id }, select: { name: true, isActive: true, businessId: true } })).toEqual([
      { name: 'Main Gate', isActive: true, businessId: business.id },
    ]);
    expect(await ctx.prisma.gate.count({ where: { premisesId: other.second.id } })).toBe(0);
    const log = await ctx.prisma.auditLog.findMany({ where: { businessId: business.id }, orderBy: { entity: 'asc' } });
    expect(log.map((l) => [l.entity, l.action])).toEqual([
      ['gate', 'create'],
      ['user', 'update'],
      ['user', 'update'],
    ]);
    expect(log.find((l) => l.entityId === host.id)).toMatchObject({ before: { premisesIds: [head.id] } });

    await ctx.prisma.$executeRawUnsafe(SQL);
    expect(await ctx.prisma.auditLog.count({ where: { businessId: business.id } })).toBe(3);
    expect(await ctx.prisma.gate.count({ where: { premisesId: second.id } })).toBe(1);
  });

  it('then a visitor at BSM 2 finds the same people, and the guard can check them out there', async () => {
    const { head, second } = await company('bsm');
    const host = await seedUser(ctx.prisma, head.id, 'employee', { name: 'Anita Singh' });
    const guard = await seedUser(ctx.prisma, head.id, 'guard');
    await ctx.prisma.$executeRawUnsafe(SQL);

    const base = '/public/premises/bsm/bsm-2';
    const started = await http().post(`${base}/start`).send({ phone: '9876543210' }).expect(200);
    const session = { 'x-checkin-session': started.body.sessionToken };
    const names = await http().get(`${base}/hosts`).query({ q: 'ani' }).set(session).expect(200);
    expect(names.body.map((h: { id: string }) => h.id)).toEqual([host.id]);

    const auth = { Authorization: `Bearer ${await tokenFor(ctx, guard.id)}`, 'x-premises-id': second.id };
    const gates = await http().get('/gates').set(auth).expect(200);
    expect(gates.body).toHaveLength(1);
    const visit = await seedVisit(ctx.prisma, { premisesId: second.id, hostId: host.id, status: 'CHECKED_IN' });
    const live = await http().get('/dashboard/live').set(auth).expect(200);
    expect(live.body.inside.map((v: { id: string }) => v.id)).toEqual([visit.id]);
    await http()
      .post(`/visits/${visit.id}/check-out`)
      .set(auth)
      .send({ gateId: gates.body[0].id, clientEventId: randomUUID() })
      .expect(200);
    expect((await ctx.prisma.visit.findUniqueOrThrow({ where: { id: visit.id } })).status).toBe('CHECKED_OUT');
  });
});
