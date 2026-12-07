import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, unlabelledCells, USERS } from '../test/harness';

const reader = vi.hoisted(() => ({ result: { rows: [] as { name: string; marka?: string }[], skipped: 0 } as { rows: { name: string; marka?: string }[]; skipped: number; error?: string } }));
vi.mock('./partyFile', () => ({ readPartyFile: async () => reader.result }));
vi.mock('socket.io-client', () => ({ io: () => ({ on: () => undefined, disconnect: () => undefined, connect: () => undefined }) }));

const parties = [
  { id: 'p1', name: 'RAM TEXTILES', marka: 'RAM TEX', mobile: '+919876543210' },
  { id: 'p2', name: 'Shree Fabrics', marka: null, mobile: null },
];

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /admin/parties': () => json(200, parties),
    'POST /admin/parties': () => json(201, { id: 'p3', name: 'Ganesh Silk', marka: 'GANESH' }),
    'POST /admin/parties/import': () => json(200, { added: 2, updated: 1 }),
    'DELETE /admin/parties/p2': () => json(204),
    'GET /me': () => json(200, { delegateId: null }),
    'GET /dashboard/live': () => json(200, { inside: [], expected: [], pending: [], needsCall: [] }),
    ...over,
  });
}

describe('parties page', () => {
  beforeEach(() => {
    signIn(USERS.admin);
    reader.result = { rows: [], skipped: 0 };
  });

  it('lists parties with their marka, every cell labelled for phones; the menu links here', async () => {
    renderApp('/admin/parties', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Parties' })).toBeInTheDocument();
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('RAM TEXTILES')).toBeInTheDocument();
    expect(within(table).getByText('RAM TEX')).toBeInTheDocument();
    // A serial number in front of each party.
    expect(within(table).getByRole('columnheader', { name: 'No.' })).toBeInTheDocument();
    expect(within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('td')?.textContent)).toEqual(['1', '2']);
    // Columns in order: No., Party, Marka, Mobile.
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['No.', 'Party', 'Marka', 'Mobile', '']);
    expect(within(table).getByText('+919876543210')).toBeInTheDocument();
    expect(unlabelledCells(table as HTMLTableElement)).toEqual([]);
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(within(menu).getByRole('link', { name: 'Parties' })).toHaveAttribute('href', '/admin/parties');
    // In the menu, Parties sits right under Users and Access.
    const admin = within(menu).getAllByRole('link').map((l) => l.textContent?.trim());
    expect(admin.slice(admin.indexOf('Users'), admin.indexOf('Users') + 3)).toEqual(['Users', 'Access', 'Parties']);
  });

  it('searching asks the server for matching names or markas', async () => {
    const s = server();
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Search parties'), 'ram');
    await waitFor(() =>
      expect(s.calls.some((c) => c.key === 'GET /admin/parties' && c.url.searchParams.get('q') === 'ram')).toBe(true),
    );
  });

  it('adds a party by hand', async () => {
    const s = server();
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Party name'), 'Ganesh Silk');
    await user.type(screen.getByLabelText('Marka (optional)'), 'GANESH');
    await user.type(screen.getByLabelText('Mobile (optional)'), '98111 00003');
    await user.click(screen.getByRole('button', { name: 'Add party' }));
    await waitFor(() =>
      expect(s.calls.find((c) => c.key === 'POST /admin/parties')?.body).toEqual({ name: 'Ganesh Silk', marka: 'GANESH', mobile: '98111 00003' }),
    );
  });

  it('edits the mobile number of a party', async () => {
    const s = server({ 'PATCH /admin/parties/p2': () => json(200, { ...parties[1], mobile: '+919811100001' }) });
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    const row = (await screen.findByText('Shree Fabrics')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    await user.type(screen.getByLabelText('New mobile for Shree Fabrics'), '9811100001');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(s.calls.find((c) => c.key === 'PATCH /admin/parties/p2')?.body).toEqual({ name: 'Shree Fabrics', marka: null, mobile: '9811100001' }),
    );
  });

  it('deletes a party after a confirm', async () => {
    const s = server();
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    const row = (await screen.findByText('Shree Fabrics')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    await user.click(within(row).getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'DELETE /admin/parties/p2')).toBe(true));
  });

  it('uploads the ERP file: shows what was read, saves on confirm, then says what changed', async () => {
    reader.result = { rows: [{ name: 'RAM TEXTILES', marka: 'RT' }, { name: 'Kumar Traders' }, { name: 'Ganesh Silk' }], skipped: 2204 };
    const s = server();
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Upload party list'), new File(['x'], 'LedgerList.xls'));
    expect(await screen.findByText('Ready: 3 parties. 2,204 rows skipped (staff, salary, bank and other non-party accounts).')).toBeInTheDocument();
    expect(s.calls.some((c) => c.key === 'POST /admin/parties/import')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Save parties' }));
    expect(await screen.findByText('Saved: 2 new, 1 updated.')).toBeInTheDocument();
    expect(s.calls.find((c) => c.key === 'POST /admin/parties/import')!.body).toEqual({ rows: reader.result.rows });
  });

  it('a big list is saved in parts that each fit the server limit, and the counts are added up', async () => {
    reader.result = {
      rows: Array.from({ length: 4900 }, (_, i) => ({ name: `PARTY NAME NUMBER ${i} TEXTILES PVT LTD`, marka: `MARKA ${i}` })),
      skipped: 0,
    };
    const s = server({ 'POST /admin/parties/import': ({ body }) => json(200, { added: body.rows.length, updated: 0 }) });
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Upload party list'), new File(['x'], 'LedgerList.xls'));
    await user.click(await screen.findByRole('button', { name: 'Save parties' }));
    expect(await screen.findByText('Saved: 4,900 new, 0 updated.')).toBeInTheDocument();
    const parts = s.calls.filter((c) => c.key === 'POST /admin/parties/import');
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(JSON.stringify(part.body).length).toBeLessThan(90_000);
    expect(parts.flatMap((p) => p.body.rows)).toEqual(reader.result.rows);
  });

  it('an unreadable file is explained and nothing is sent', async () => {
    reader.result = { rows: [], skipped: 0, error: 'This file could not be read. Upload the Excel (.xlsx) or CSV file from the ERP.' };
    const s = server();
    renderApp('/admin/parties', s);
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Upload party list'), new File(['x'], 'photo.xlsx'));
    expect(await screen.findByRole('alert')).toHaveTextContent('This file could not be read.');
    expect(screen.queryByRole('button', { name: 'Save parties' })).not.toBeInTheDocument();
  });

  it('reception can open Parties from the menu, to add a new party at the gate', async () => {
    signIn(USERS.reception);
    renderApp('/admin/parties', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Parties' })).toBeInTheDocument();
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(within(menu).getByRole('link', { name: 'Parties' })).toHaveAttribute('href', '/admin/parties');
  });

  it('a guard has no Parties page in the menu', async () => {
    signIn(USERS.guard);
    renderApp('/desk/inside', server());
    const menu = screen.getByRole('navigation', { name: 'Main' });
    await screen.findAllByRole('link');
    expect(within(menu).queryByRole('link', { name: 'Parties' })).not.toBeInTheDocument();
  });
});
