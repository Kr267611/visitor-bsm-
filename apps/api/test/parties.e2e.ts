import request from 'supertest';
import { seedBusiness, seedSite, seedUser } from './factories';
import { createTestApp, resetData, TestContext, tokenFor } from './setup';

describe('parties', () => {
  let ctx: TestContext;
  const http = () => request(ctx.app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(() => resetData(ctx));
  afterAll(() => ctx.app.close());

  async function setup(businessId?: string) {
    const { site, business } = await seedSite(ctx.prisma, 'Head Office', businessId ?? (await seedBusiness(ctx.prisma)).id);
    const admin = await seedUser(ctx.prisma, site.id, 'admin');
    return { site, business, admin, token: await tokenFor(ctx, admin.id) };
  }

  it('admin adds parties, lists them and searches by name or marka in any capitals; a guard cannot', async () => {
    const { site, token } = await setup();
    const ram = await http().post('/admin/parties').set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RAM TEX' }).expect(201);
    expect(ram.body).toMatchObject({ id: expect.any(String), name: 'RAM TEXTILES', marka: 'RAM TEX' });
    await http().post('/admin/parties').set(auth(token)).send({ name: 'Shree Fabrics' }).expect(201);
    await http().post('/admin/parties').set(auth(token)).send({ name: 'Ganesh Silk', marka: 'GANESH' }).expect(201);

    const all = await http().get('/admin/parties').set(auth(token)).expect(200);
    expect(all.body.map((p: { name: string }) => p.name)).toEqual(['Ganesh Silk', 'RAM TEXTILES', 'Shree Fabrics']);
    expect(all.body[2]).toEqual({ id: expect.any(String), name: 'Shree Fabrics', marka: null, mobile: null });

    const byName = await http().get('/admin/parties?q=fab').set(auth(token)).expect(200);
    expect(byName.body.map((p: { name: string }) => p.name)).toEqual(['Shree Fabrics']);
    const byMarka = await http().get('/admin/parties?q=ganesh').set(auth(token)).expect(200);
    expect(byMarka.body.map((p: { name: string }) => p.name)).toEqual(['Ganesh Silk']);

    // The same name again, in other capitals, is refused.
    await http().post('/admin/parties').set(auth(token)).send({ name: 'ram textiles' }).expect(422);

    const edited = await http().patch(`/admin/parties/${ram.body.id}`).set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RT' }).expect(200);
    expect(edited.body.marka).toBe('RT');
    await http().delete(`/admin/parties/${ram.body.id}`).set(auth(token)).expect(204);

    const guard = await seedUser(ctx.prisma, site.id, 'guard');
    await http().get('/admin/parties').set(auth(await tokenFor(ctx, guard.id))).expect(403);
  });

  it('a party can have a mobile number: saved as +91, searchable by staff, never shown on the public form', async () => {
    const { token, business, site } = await setup();
    const ram = await http().post('/admin/parties').set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '98765 43210' }).expect(201);
    expect(ram.body.mobile).toBe('+919876543210');
    const bad = await http().post('/admin/parties').set(auth(token)).send({ name: 'Bad Number', mobile: '12345' }).expect(422);
    expect(bad.body.message).toBe('Enter a valid 10-digit mobile number.');

    const byNumber = await http().get('/admin/parties?q=43210').set(auth(token)).expect(200);
    expect(byNumber.body.map((p: { name: string }) => p.name)).toEqual(['RAM TEXTILES']);
    // An edit that leaves the mobile out (an older page) keeps the saved number.
    const kept = await http().patch(`/admin/parties/${ram.body.id}`).set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RAM TEX' }).expect(200);
    expect(kept.body.mobile).toBe('+919876543210');
    const cleared = await http().patch(`/admin/parties/${ram.body.id}`).set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '' }).expect(200);
    expect(cleared.body.mobile).toBeNull();

    // Import: the number is saved; a row without a number keeps the one already saved.
    await http().patch(`/admin/parties/${ram.body.id}`).set(auth(token)).send({ name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '9876543210' }).expect(200);
    const imported = await http()
      .post('/admin/parties/import')
      .set(auth(token))
      .send({ rows: [{ name: 'RAM TEXTILES', marka: 'RAM TEX' }, { name: 'Shree Fabrics', mobile: '9811100001' }, { name: 'Odd Number', mobile: '0' }] })
      .expect(200);
    expect(imported.body).toEqual({ added: 2, updated: 0 });
    const list = await http().get('/admin/parties').set(auth(token)).expect(200);
    expect(list.body.map((p: { name: string; mobile: string | null }) => [p.name, p.mobile])).toEqual([
      ['Odd Number', null],
      ['RAM TEXTILES', '+919876543210'],
      ['Shree Fabrics', '+919811100001'],
    ]);

    const base = `/public/premises/${business.slug}/${site.webSlug}`;
    const pub = await http().get(`${base}/parties?q=ram`).expect(200);
    expect(pub.body).toEqual([{ id: ram.body.id, name: 'RAM TEXTILES', marka: 'RAM TEX' }]);
  });

  it('import adds new names and updates the marka of names already there; nothing is deleted', async () => {
    const { token } = await setup();
    await http().post('/admin/parties').set(auth(token)).send({ name: 'Kept Party' }).expect(201);
    const first = await http()
      .post('/admin/parties/import')
      .set(auth(token))
      .send({
        rows: [
          { name: 'RAM TEXTILES', marka: 'RAM TEX' },
          { name: 'Shree Fabrics' },
          { name: 'ram textiles', marka: 'RAM T' },
        ],
      })
      .expect(200);
    expect(first.body).toEqual({ added: 2, updated: 0 });

    const second = await http()
      .post('/admin/parties/import')
      .set(auth(token))
      .send({ rows: [{ name: 'Ram Textiles', marka: 'NEW MARKA' }, { name: 'Shree Fabrics' }] })
      .expect(200);
    expect(second.body).toEqual({ added: 0, updated: 1 });

    const all = await http().get('/admin/parties').set(auth(token)).expect(200);
    expect(all.body.map((p: { name: string; marka: string | null }) => [p.name, p.marka])).toEqual([
      ['Kept Party', null],
      ['RAM TEXTILES', 'NEW MARKA'],
      ['Shree Fabrics', null],
    ]);
  });

  it('one upload part of about 80 KB (what the web page sends) is accepted', async () => {
    const { token } = await setup();
    const rows = Array.from({ length: 1400 }, (_, i) => ({ name: `PARTY NAME NUMBER ${i} TEXTILES PVT LTD`, marka: `MARKA ${i}` }));
    expect(JSON.stringify({ rows }).length).toBeGreaterThan(75_000);
    const res = await http().post('/admin/parties/import').set(auth(token)).send({ rows }).expect(200);
    expect(res.body).toEqual({ added: 1400, updated: 0 });
  });

  it('another business never sees these parties', async () => {
    const a = await setup();
    await http().post('/admin/parties').set(auth(a.token)).send({ name: 'RAM TEXTILES' }).expect(201);
    const b = await setup();
    const list = await http().get('/admin/parties').set(auth(b.token)).expect(200);
    expect(list.body).toEqual([]);
    // The same name is fine in another business.
    await http().post('/admin/parties').set(auth(b.token)).send({ name: 'RAM TEXTILES' }).expect(201);
  });
});
