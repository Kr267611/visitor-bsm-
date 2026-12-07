import request from 'supertest';
import { hashPassword } from '../src/auth/password';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { seedSite, seedUser, seedVisit } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

describe('module access per member', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function setup() {
    const { site } = await seedSite(ctx.prisma);
    const admin = await seedUser(ctx.prisma, site.id, 'admin');
    return { site, admin, token: await tokenFor(ctx, admin.id) };
  }

  it('no ticks saved: everything the role allows, shown on /me', async () => {
    const { site, token } = await setup();
    const guard = await seedUser(ctx.prisma, site.id, 'guard');
    const me = await http().get('/me').set(auth(token)).expect(200);
    expect(me.body.modules).toEqual(['dashboard', 'approvals', 'desk', 'register', 'visitors', 'users', 'parties', 'premises', 'departments', 'devices']);
    const guardMe = await http().get('/me').set(auth(await tokenFor(ctx, guard.id))).expect(200);
    expect(guardMe.body.modules).toEqual(['approvals', 'desk', 'register']);
  });

  it('an admin with only Users ticked can manage users and nothing else', async () => {
    const { site, admin, token } = await setup();
    const hr = await seedUser(ctx.prisma, site.id, 'admin');
    await http().patch(`/admin/users/${hr.id}`).set(auth(token)).send({ modules: ['users'] }).expect(200);
    const hrToken = await tokenFor(ctx, hr.id);

    await http().get('/admin/users').set(auth(hrToken)).expect(200);
    const blocked = await http().get('/admin/departments').set(auth(hrToken)).expect(403);
    expect(blocked.body).toMatchObject({ error: 'MODULE_FORBIDDEN', module: 'departments' });
    await http().get('/admin/premises').set(auth(hrToken)).expect(403);
    await http().get('/admin/devices').set(auth(hrToken)).expect(403);
    await http().get('/dashboard/live').set(auth(hrToken)).expect(403);
    const me = await http().get('/me').set(auth(hrToken)).expect(200);
    expect(me.body.modules).toEqual(['users']);

    // The change shows in the list, and the first admin is untouched.
    const list = await http().get('/admin/users').set(auth(token)).expect(200);
    expect(list.body.find((u: { id: string }) => u.id === hr.id).modules).toEqual(['users']);
    expect(list.body.find((u: { id: string }) => u.id === admin.id).modules).toEqual([]);
  });

  it('any module can be given to any member', async () => {
    const { site, token } = await setup();
    const ceo = await seedUser(ctx.prisma, site.id, 'employee');
    await http().patch(`/admin/users/${ceo.id}`).set(auth(token)).send({ modules: ['dashboard'] }).expect(200);
    const ceoToken = await tokenFor(ctx, ceo.id);
    await http().get('/dashboard/stats').set(auth(ceoToken)).expect(200);
    await http().get('/dashboard/live').set(auth(ceoToken)).expect(200);
    const blocked = await http().get('/admin/users').set(auth(ceoToken)).expect(403);
    expect(blocked.body.error).toBe('MODULE_FORBIDDEN');
    const me = await http().get('/me').set(auth(ceoToken)).expect(200);
    expect(me.body.modules).toEqual(['dashboard']);
  });

  it('approvals and gate are separate', async () => {
    const { site, gate } = await seedSite(ctx.prisma);
    const admin = await seedUser(ctx.prisma, site.id, 'admin');
    const pending = await seedVisit(ctx.prisma, { premisesId: site.id, hostId: admin.id, status: 'PENDING_APPROVAL', type: 'WALKIN' });
    const approved = await seedVisit(ctx.prisma, { premisesId: site.id, hostId: admin.id, status: 'APPROVED' });

    const gateOnly = await seedUser(ctx.prisma, site.id, 'guard', { modules: ['desk'] });
    const gateToken = await tokenFor(ctx, gateOnly.id);
    await http().post(`/visits/${pending.id}/approve`).set(auth(gateToken)).send({}).expect(403);

    const approver = await seedUser(ctx.prisma, site.id, 'guard', { modules: ['approvals'] });
    const approverToken = await tokenFor(ctx, approver.id);
    await http().post(`/visits/${pending.id}/approve`).set(auth(approverToken)).send({}).expect(200);
    await http().post(`/visits/${approved.id}/check-in`).set(auth(approverToken)).send({ gateId: gate.id, clientEventId: randomUUID() }).expect(403);
    await http().post(`/visits/${approved.id}/check-in`).set(auth(gateToken)).send({ gateId: gate.id, clientEventId: randomUUID() }).expect(200);
  });

  it('gate register alone', async () => {
    const { site } = await seedSite(ctx.prisma);
    const admin = await seedUser(ctx.prisma, site.id, 'admin');
    const visit = await seedVisit(ctx.prisma, { premisesId: site.id, hostId: admin.id, status: 'CHECKED_OUT' });
    const clerk = await seedUser(ctx.prisma, site.id, 'reception', { modules: ['register'] });
    const t = await tokenFor(ctx, clerk.id);
    await http().get('/gate-passes?from=2026-11-01&to=2026-11-30').set(auth(t)).expect(200);
    await http().get(`/visits/${visit.id}/gate-pass`).set(auth(t)).expect(200);
    await http().get('/dashboard/stats').set(auth(t)).expect(403);
  });

  it('a non-admin with Users cannot make or touch admins', async () => {
    const { site, admin } = await setup();
    const hr = await seedUser(ctx.prisma, site.id, 'reception', { modules: ['users'] });
    const t = await tokenFor(ctx, hr.id);
    const member = await seedUser(ctx.prisma, site.id, 'employee');
    const base = { premisesIds: [site.id], password: 'secret1' };
    const made = await http().post('/admin/users').set(auth(t)).send({ ...base, name: 'Boss', phone: '9811100005', role: 'admin' }).expect(403);
    expect(made.body.message).toBe('Only an admin can do this.');
    await http().patch(`/admin/users/${member.id}`).set(auth(t)).send({ role: 'admin' }).expect(403);
    await http().patch(`/admin/users/${admin.id}`).set(auth(t)).send({ name: 'Changed' }).expect(403);
    const self = await http().patch(`/admin/users/${hr.id}`).set(auth(t)).send({ role: 'admin' }).expect(422);
    expect(self.body.message).toBe('You cannot change your own role.');
    await http().post('/admin/users').set(auth(t)).send({ ...base, name: 'Asha', phone: '9811100006', role: 'employee' }).expect(201);
  });

  it('a non-admin with Users stays inside their own premises', async () => {
    const { site, token } = await setup();
    const other = await seedSite(ctx.prisma, 'Branch Two');
    const hr = await seedUser(ctx.prisma, site.id, 'reception', { modules: ['users'] });
    const t = await tokenFor(ctx, hr.id);
    const there = await seedUser(ctx.prisma, other.site.id, 'employee', { name: 'Far Away' });
    const base = { password: 'secret1', role: 'employee' };

    // Cannot give themselves, or anyone, a premises they do not belong to.
    await http().patch(`/admin/users/${hr.id}`).set(auth(t)).send({ premisesIds: [site.id, other.site.id] }).expect(403);
    await http().post('/admin/users').set(auth(t)).send({ ...base, name: 'Puppet', phone: '9811100007', premisesIds: [other.site.id] }).expect(403);
    await http().post('/admin/users').set(auth(t)).send({ ...base, name: 'Asha', phone: '9811100008', premisesIds: [site.id] }).expect(201);
    // Members at other premises are not listed and cannot be changed.
    const list = await http().get('/admin/users').set(auth(t)).expect(200);
    expect(list.body.map((u: { name: string }) => u.name)).not.toContain('Far Away');
    await http().patch(`/admin/users/${there.id}`).set(auth(t)).send({ name: 'Changed' }).expect(404);
    await http().put(`/admin/users/${there.id}/password`).set(auth(t)).send({ password: 'secret2' }).expect(404);
    // An admin still sees everyone.
    const all = await http().get('/admin/users').set(auth(token)).expect(200);
    expect(all.body.map((u: { name: string }) => u.name)).toContain('Far Away');
  });

  it('the audit log stays admin-only', async () => {
    const { site, token } = await setup();
    const hr = await seedUser(ctx.prisma, site.id, 'reception', { modules: ['users'] });
    await http().get('/admin/audit').set(auth(await tokenFor(ctx, hr.id))).expect(403);
    await http().get('/admin/audit').set(auth(token)).expect(200);
  });

  it('members saved with desk keep dashboard, approvals and register', async () => {
    const { site } = await setup();
    const old = await seedUser(ctx.prisma, site.id, 'guard', { modules: ['desk'] });
    const untouched = await seedUser(ctx.prisma, site.id, 'employee');
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20261130090000_split_desk_modules/migration.sql'), 'utf8');
    await ctx.prisma.$executeRawUnsafe(sql);
    const after = await ctx.prisma.user.findUniqueOrThrow({ where: { id: old.id } });
    expect([...after.modules].sort()).toEqual(['approvals', 'dashboard', 'desk', 'register']);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: untouched.id } })).modules).toEqual([]);
  });

  it('an employee without My visitors cannot send invites', async () => {
    const { site, token } = await setup();
    const employee = await seedUser(ctx.prisma, site.id, 'employee');
    await http().patch(`/admin/users/${employee.id}`).set(auth(token)).send({ modules: ['dashboard'] }).expect(200);
    const res = await http()
      .post('/visits')
      .set(auth(await tokenFor(ctx, employee.id)))
      .send({ visitorName: 'Asha', visitorPhone: '9811100001', expectedAt: new Date(Date.now() + 3_600_000).toISOString() })
      .expect(403);
    expect(res.body.error).toBe('MODULE_FORBIDDEN');
  });

  it('unknown module names are rejected; new members can start with ticks', async () => {
    const { site, token } = await setup();
    const member = await seedUser(ctx.prisma, site.id, 'reception');
    await http().patch(`/admin/users/${member.id}`).set(auth(token)).send({ modules: ['reports'] }).expect(422);
    const created = await http()
      .post('/admin/users')
      .set(auth(token))
      .send({ name: 'Kiran', phone: '9811100002', role: 'reception', premisesIds: [site.id], password: 'kiran1', modules: ['desk'] })
      .expect(201);
    expect(created.body.modules).toEqual(['desk']);
  });

  describe('an admin cannot lock themselves out', () => {
    it('cannot deactivate self, change own role, or drop own Users access', async () => {
      const { admin, token } = await setup();
      const self = (body: object) => http().patch(`/admin/users/${admin.id}`).set(auth(token)).send(body);
      expect((await self({ isActive: false }).expect(422)).body.message).toBe('You cannot deactivate your own account.');
      expect((await self({ role: 'employee' }).expect(422)).body.message).toBe('You cannot change your own role.');
      expect((await self({ modules: ['desk', 'premises'] }).expect(422)).body.message).toBe(
        'You cannot remove your own access to Users.',
      );
      // Narrowing yourself while keeping Users is fine.
      await self({ modules: ['users', 'premises'] }).expect(200);
      await self({ name: 'Deepak' }).expect(200);
    });

    it('can still deactivate another admin', async () => {
      const { site, token } = await setup();
      const other = await seedUser(ctx.prisma, site.id, 'admin');
      await http().patch(`/admin/users/${other.id}`).set(auth(token)).send({ isActive: false }).expect(200);
    });
  });

  it('records the last sign-in time (sign-in only, not token refresh)', async () => {
    const { site, token } = await setup();
    const member = await seedUser(ctx.prisma, site.id, 'employee', { passwordHash: await hashPassword('secret1') });
    let list = await http().get('/admin/users').set(auth(token)).expect(200);
    const row = list.body.find((u: { id: string }) => u.id === member.id);
    expect(row.lastLoginAt).toBeNull();
    // The list also says when each person was added.
    expect(Number.isNaN(new Date(row.createdAt).getTime())).toBe(false);
    // And the names of their premises, for people who cannot open the Premises page.
    expect(row.premisesNames).toEqual([site.name]);

    const before = Date.now();
    const login = await http()
      .post('/auth/login')
      .send({ identifier: member.phone, password: 'secret1', deviceName: 'Phone' })
      .expect(200);
    list = await http().get('/admin/users').set(auth(token)).expect(200);
    const first = list.body.find((u: { id: string }) => u.id === member.id).lastLoginAt;
    expect(new Date(first).getTime()).toBeGreaterThanOrEqual(before - 1000);

    await http().post('/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(200);
    list = await http().get('/admin/users').set(auth(token)).expect(200);
    expect(list.body.find((u: { id: string }) => u.id === member.id).lastLoginAt).toBe(first);
  });
});
