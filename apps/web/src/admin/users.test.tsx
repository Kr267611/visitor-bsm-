import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeServer, Handlers, json, renderApp, signIn, unlabelledCells, USERS } from '../test/harness';

const premisesList = [{ id: 'p1', name: 'Head Office', code: 'ABC234', webSlug: 'head-office', isDefault: true, address: null }];
const departments = [
  { id: 'd-mis', name: 'MIS', memberCount: 2, designations: [{ id: 'des-exe', name: 'Executive' }, { id: 'des-mgr', name: 'Manager' }] },
  { id: 'd-qc', name: 'QC', memberCount: 0, designations: [] },
];
const person = (over: object = {}) => ({
  id: 'u1',
  name: 'Abhishek Sah',
  phone: '+916352872742',
  email: null,
  role: 'employee',
  departmentId: 'd-mis',
  designation: 'Executive',
  joiningDate: null,
  isHost: true,
  isActive: true,
  premisesIds: ['p1'],
  premisesNames: ['Head Office'],
  modules: [],
  lastLoginAt: null,
  createdAt: '2026-10-08T07:46:00.000Z',
  ...over,
});
const people = [
  person(),
  person({ id: 'u2', name: 'Alka Mishra', phone: '+919198164246', role: 'guard', departmentId: 'd-qc', designation: null, isHost: true, lastLoginAt: new Date().toISOString(), createdAt: '2026-09-15T12:31:00.000Z' }),
  person({ id: 'u3', name: 'Zubin Old', phone: '+919811100003', departmentId: null, designation: null, isActive: false }),
  person({ id: USERS.admin.id, name: 'Deepak Mishra', phone: '+919753389708', role: 'admin', departmentId: null, designation: null }),
];
const ALL = ['desk', 'visitors', 'users', 'premises', 'departments', 'devices'];

function server(over: Handlers = {}) {
  return fakeServer({
    'GET /admin/users': () => json(200, people),
    'GET /admin/premises': () => json(200, premisesList),
    'GET /admin/departments': () => json(200, departments),
    'GET /me': () => json(200, { delegateId: null, modules: ALL, features: ['dashboard', 'invites', 'bulk_import'] }),
    'GET /dashboard/live': () => json(200, { pending: [], needsCall: [], expected: [], inside: [] }),
    ...over,
  });
}

const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr') as HTMLElement;
const names = () =>
  within(screen.getByRole('region', { name: 'Users list' }))
    .getAllByRole('row')
    .slice(1)
    .map((r) => within(r).getAllByRole('cell')[0].querySelector('strong')?.textContent);

describe('users panel', () => {
  beforeEach(() => signIn(USERS.admin));

  it('shows active of total, hides inactive by default, and filters', async () => {
    renderApp('/admin/users', server());
    expect(await screen.findByText('3 active of 4')).toBeInTheDocument();
    await screen.findByText('Abhishek Sah');
    expect(names()).toEqual(['Abhishek Sah', 'Alka Mishra', 'Deepak Mishra']);
    const user = userEvent.setup();

    await user.selectOptions(screen.getByLabelText('Department filter'), 'd-mis');
    expect(names()).toEqual(['Abhishek Sah']);
    await user.selectOptions(screen.getByLabelText('Department filter'), '');
    await user.selectOptions(screen.getByLabelText('Role filter'), 'guard');
    expect(names()).toEqual(['Alka Mishra']);
    await user.selectOptions(screen.getByLabelText('Role filter'), '');
    await user.selectOptions(screen.getByLabelText('Last login filter'), 'never');
    expect(names()).toEqual(['Abhishek Sah', 'Deepak Mishra']);
    await user.selectOptions(screen.getByLabelText('Last login filter'), '');
    await user.selectOptions(screen.getByLabelText('Status filter'), 'inactive');
    expect(names()).toEqual(['Zubin Old']);
    await user.selectOptions(screen.getByLabelText('Status filter'), '');
    await user.type(screen.getByLabelText('Search users'), 'exec');
    expect(names()).toEqual(['Abhishek Sah']);
  });

  it('shows host, premises and the date each person was added', async () => {
    renderApp('/admin/users', server());
    const abhishek = await rowOf('Abhishek Sah');
    expect(within(abhishek).getByText('Yes')).toBeInTheDocument();
    expect(within(abhishek).getByText('Head Office')).toBeInTheDocument();
    expect(within(abhishek).getByText('08/10/2026')).toBeInTheDocument();
    // A guard marked as a host still cannot be chosen by visitors.
    const alka = await rowOf('Alka Mishra');
    expect(within(alka).getByText('No')).toBeInTheDocument();
    expect(within(alka).getByText('15/09/2026')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Reg\. date/ }));
    expect(names()[0]).toBe('Alka Mishra');
    await user.click(screen.getByRole('button', { name: /Host/ }));
    expect(names().at(-1)).toBe('Alka Mishra');
  });

  it('every cell is labelled for the phone card view', async () => {
    renderApp('/admin/users', server());
    await screen.findByText('Abhishek Sah');
    expect(unlabelledCells(screen.getByRole('table'))).toEqual([]);
  });

  it('brings the edit form into view when Edit is pressed far down the list, every time', async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      renderApp('/admin/users', server());
      const user = userEvent.setup();
      await user.click(await screen.findByRole('button', { name: 'Edit Alka Mishra' }));
      const form = await screen.findByRole('form', { name: 'Edit Alka Mishra' });
      expect(scrolled).toContain(form);
      expect(form).toHaveFocus();

      // Pressing Edit again for the same person scrolls back to the form.
      scrolled.length = 0;
      await user.click(screen.getByRole('button', { name: 'Edit Alka Mishra' }));
      expect(scrolled).toContain(await screen.findByRole('form', { name: 'Edit Alka Mishra' }));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('shows premises names to someone who cannot open the Premises page', async () => {
    renderApp('/admin/users', server({ 'GET /admin/premises': () => json(403, { code: 'MODULE_FORBIDDEN' }) }));
    const abhishek = await rowOf('Abhishek Sah');
    expect(within(abhishek).getByText('Head Office')).toBeInTheDocument();
  });

  it('shows the date added in India time, whatever the browser clock', async () => {
    // 20:00 UTC on 7 Oct is 01:30 on 8 Oct in India.
    renderApp('/admin/users', server({ 'GET /admin/users': () => json(200, [person({ createdAt: '2026-10-07T20:00:00.000Z' })]) }));
    const abhishek = await rowOf('Abhishek Sah');
    expect(within(abhishek).getByText('08/10/2026')).toBeInTheDocument();
  });

  it('sorts by a column, and again in reverse', async () => {
    renderApp('/admin/users', server());
    await screen.findByText('Abhishek Sah');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Name/ }));
    expect(names()).toEqual(['Deepak Mishra', 'Alka Mishra', 'Abhishek Sah']);
    await user.click(screen.getByRole('button', { name: /Last login/ }));
    expect(names()[0]).not.toBe('Alka Mishra');
    await user.click(screen.getByRole('button', { name: /Last login/ }));
    expect(names()[0]).toBe('Alka Mishra');
    expect(screen.getByRole('columnheader', { name: /Last login/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('creates a user with department, designation and narrowed module access', async () => {
    const s = server({ 'POST /admin/users': () => json(201, person({ id: 'u9' })) });
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: '+ New user' }));
    const form = screen.getByRole('form', { name: 'New user' });
    await user.type(within(form).getByLabelText('Name'), 'Ravi Kumar');
    await user.type(within(form).getByLabelText('Mobile'), '9876543210');
    await user.selectOptions(within(form).getByLabelText('Role'), 'reception');
    await user.selectOptions(within(form).getByLabelText('Department'), 'd-mis');
    await user.selectOptions(within(form).getByLabelText('Designation'), 'Manager');
    await user.type(within(form).getByLabelText('Password (at least 6 characters)'), '482915');
    const access = within(form).getByRole('group', { name: 'Module access' });
    // Every module can be ticked; reception starts with the gate screens, My visitors and Parties.
    expect(within(access).getAllByRole('checkbox').map((c) => (c as HTMLInputElement).checked)).toEqual([
      true, true, true, true, false, true, false, false, false,
    ]);
    await user.click(within(access).getByLabelText('My visitors'));
    await user.click(within(form).getByRole('button', { name: 'Create user' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'POST /admin/users')).toBe(true));
    expect(s.calls.find((c) => c.key === 'POST /admin/users')!.body).toEqual({
      name: 'Ravi Kumar',
      phone: '9876543210',
      role: 'reception',
      premisesIds: ['p1'],
      isHost: true,
      departmentId: 'd-mis',
      designation: 'Manager',
      modules: ['dashboard', 'desk', 'register', 'parties'],
      password: '482915',
    });
    expect(await screen.findByText('Ravi Kumar added.')).toBeInTheDocument();
  });

  it('a new user starts at every premises; an existing user keeps their own', async () => {
    const two = [...premisesList, { id: 'p2', name: 'BSM 2', code: 'XYZ987', webSlug: 'bsm-2', isDefault: false, address: null }];
    renderApp('/admin/users', server({ 'GET /admin/premises': () => json(200, two) }));
    const user = userEvent.setup();
    await user.click(within(await rowOf('Alka Mishra')).getByRole('button', { name: 'Edit Alka Mishra' }));
    const edit = within(screen.getByRole('form', { name: 'Edit Alka Mishra' }));
    expect(edit.getByLabelText('Head Office')).toBeChecked();
    expect(edit.getByLabelText('BSM 2')).not.toBeChecked();
    await user.click(edit.getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: '+ New user' }));
    const form = within(screen.getByRole('form', { name: 'New user' }));
    expect(form.getByLabelText('Head Office')).toBeChecked();
    expect(form.getByLabelText('BSM 2')).toBeChecked();
    // Unticking is still possible, and stays.
    await user.click(form.getByLabelText('BSM 2'));
    await user.click(form.getByLabelText('Head Office'));
    expect(form.getByLabelText('BSM 2')).not.toBeChecked();
    expect(form.getByLabelText('Head Office')).not.toBeChecked();
  });

  it('everything ticked is saved as "no narrowing"; unticking all is refused', async () => {
    const s = server({ 'PATCH /admin/users/u2': () => json(200, person()) });
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    await user.click(within(await rowOf('Alka Mishra')).getByRole('button', { name: 'Edit Alka Mishra' }));
    const form = screen.getByRole('form', { name: 'Edit Alka Mishra' });
    const access = within(form).getByRole('group', { name: 'Module access' });
    const gateTicks = ['Gate: check-in/out', 'Gate register'];
    for (const label of gateTicks) await user.click(within(access).getByLabelText(label));
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Tick at least one module');
    for (const label of gateTicks) await user.click(within(access).getByLabelText(label));
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(s.calls.some((c) => c.key === 'PATCH /admin/users/u2')).toBe(true));
    expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u2')!.body).toMatchObject({ role: 'guard', modules: [] });
  });

  it('editing yourself: no role change, no deactivate, Users access locked', async () => {
    renderApp('/admin/users', server());
    const user = userEvent.setup();
    const row = await rowOf('Deepak Mishra');
    expect(within(row).queryByRole('button', { name: /Deactivate/ })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Edit Deepak Mishra' }));
    const form = screen.getByRole('form', { name: 'Edit Deepak Mishra' });
    expect(within(form).getByLabelText('Role')).toBeDisabled();
    expect(within(form).getByLabelText(/^Users/)).toBeDisabled();
    expect(within(form).getByLabelText('Mobile')).toHaveAttribute('readonly');
  });

  it('admin sets a new password from the edit form', async () => {
    const s = server({ 'PUT /admin/users/u1/password': () => json(204) });
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    await user.click(within(await rowOf('Abhishek Sah')).getByRole('button', { name: 'Edit Abhishek Sah' }));
    const box = screen.getByLabelText('Set a new password');
    // Too short: an error. Typing more clears it, so an old error never sits under a good password.
    await user.type(box, 'fresh');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText('Password must be at least 6 characters.')).toBeInTheDocument();
    await user.type(box, '1');
    expect(screen.queryByText('Password must be at least 6 characters.')).not.toBeInTheDocument();
    // The eye shows what was typed.
    const form = screen.getByRole('form', { name: 'Edit Abhishek Sah' });
    await user.click(within(form).getAllByRole('button', { name: 'Show password' }).at(-1)!);
    expect(box).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByText(/signed out of other devices/)).toBeInTheDocument();
    expect(s.calls.find((c) => c.key === 'PUT /admin/users/u1/password')!.body).toEqual({ password: 'fresh1' });
  });

  it('deactivate asks first', async () => {
    const s = server({ 'PATCH /admin/users/u1': () => json(200, person({ isActive: false })) });
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    const row = await rowOf('Abhishek Sah');
    await user.click(within(row).getByRole('button', { name: 'Deactivate Abhishek Sah' }));
    expect(s.calls.some((c) => c.key === 'PATCH /admin/users/u1')).toBe(false);
    await user.click(within(row).getByRole('button', { name: 'Yes, deactivate' }));
    await waitFor(() => expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u1')?.body).toEqual({ isActive: false }));
  });

  it('old /admin/members link opens Users', async () => {
    renderApp('/admin/members', server());
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
  });
});

describe('bulk upload', () => {
  beforeEach(() => signIn(USERS.admin));

  const csv = (text: string) => new File([text], 'users.csv', { type: 'text/csv' });

  it('reads the CSV, uploads, and reports what was created', async () => {
    const s = server({
      'POST /admin/users/import': () => json(200, { created: 2, departmentsCreated: 1, designationsCreated: 0 }),
    });
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Bulk upload' }));
    await user.upload(
      screen.getByLabelText('CSV file'),
      csv('Name,Mobile,Department,Password,Notes\nAmit,9811100001,Stores,amit26,x\nRita,9811100002,,rita26,\n'),
    );
    expect(await screen.findByText(/2 user\(s\) ready to upload/)).toBeInTheDocument();
    expect(screen.getByText('These columns are ignored: Notes.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Upload 2 user(s)' }));
    expect(await screen.findByText('2 user(s) added, with 1 new department(s).')).toBeInTheDocument();
    expect(s.calls.find((c) => c.key === 'POST /admin/users/import')!.body).toEqual({
      rows: [
        { name: 'Amit', mobile: '9811100001', department: 'Stores', password: 'amit26' },
        { name: 'Rita', mobile: '9811100002', password: 'rita26' },
      ],
    });
  });

  it('lists every line the server refused', async () => {
    renderApp(
      '/admin/users',
      server({
        'POST /admin/users/import': () =>
          json(422, {
            error: 'VALIDATION_FAILED',
            message: '2 row(s) need fixing. Nothing was saved.',
            rows: [
              { line: 2, errors: ['A user with this mobile already exists.'] },
              { line: 3, errors: ['Password must be at least 6 characters.'] },
            ],
          }),
      }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Bulk upload' }));
    await user.upload(screen.getByLabelText('CSV file'), csv('Name,Mobile,Password\nA,9811100001,aaaaaa\nB,9811100002,b\n'));
    await user.click(await screen.findByRole('button', { name: 'Upload 2 user(s)' }));
    expect(await screen.findByText('2 row(s) need fixing. Nothing was saved.')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Lines to fix' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Line 2: A user with this mobile already exists.',
      'Line 3: Password must be at least 6 characters.',
    ]);
  });

  it('refuses a file without the required columns', async () => {
    const s = server();
    renderApp('/admin/users', s);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Bulk upload' }));
    await user.upload(screen.getByLabelText('CSV file'), csv('Name,Email\nA,a@b.in\n'));
    expect(await screen.findByText('The file has no Mobile, Password column.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });
});

describe('designations panel', () => {
  beforeEach(() => signIn(USERS.admin));

  it('sets a person designation straight from the list', async () => {
    const s = server({ 'PATCH /admin/users/u1': () => json(200, person({ designation: 'Manager' })) });
    renderApp('/admin/designations', s);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Designation of Abhishek Sah'), 'Manager');
    await waitFor(() => expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u1')?.body).toEqual({ designation: 'Manager' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('moving someone to another department clears the designation', async () => {
    const s = server({ 'PATCH /admin/users/u1': () => json(200, person({ departmentId: 'd-qc', designation: null })) });
    renderApp('/admin/designations', s);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Department of Abhishek Sah'), 'd-qc');
    await waitFor(() =>
      expect(s.calls.find((c) => c.key === 'PATCH /admin/users/u1')?.body).toEqual({ departmentId: 'd-qc', designation: null }),
    );
  });

  it('adds a designation to a department from the top of the page', async () => {
    const s = server({ 'POST /admin/departments/d-qc/designations': () => json(201, { id: 'des-ins', name: 'Inspector' }) });
    renderApp('/admin/designations', s);
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: 'New designation' });
    const add = await within(form).findByRole('button', { name: 'Add designation' });
    expect(add).toBeDisabled();
    await user.selectOptions(within(form).getByLabelText('Add to department'), 'd-qc');
    expect(within(form).getByText('QC has no designations yet.')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Designation name'), ' Inspector ');
    await user.click(add);
    expect(await within(form).findByRole('status')).toHaveTextContent('Added Inspector to QC.');
    expect(s.calls.find((c) => c.key === 'POST /admin/departments/d-qc/designations')?.body).toEqual({ name: 'Inspector' });
    expect(within(form).getByLabelText('Designation name')).toHaveValue('');
  });

  it('the add form follows the department filter and lists what is already there', async () => {
    renderApp('/admin/designations', server());
    const user = userEvent.setup();
    await screen.findByLabelText('Designation of Abhishek Sah');
    await user.selectOptions(screen.getByLabelText('Department'), 'd-mis');
    const form = screen.getByRole('form', { name: 'New designation' });
    expect(within(form).getByLabelText('Add to department')).toHaveValue('d-mis');
    expect(within(form).getByText('Already in MIS: Executive, Manager')).toBeInTheDocument();
  });

  it('choosing a department shows only its people and lets you manage its designations', async () => {
    renderApp('/admin/designations', server());
    const user = userEvent.setup();
    await screen.findByLabelText('Designation of Abhishek Sah');
    await user.selectOptions(screen.getByLabelText('Department'), 'd-mis');
    expect(screen.getByRole('region', { name: 'Designations in MIS' })).toBeInTheDocument();
    expect(screen.getByLabelText('New designation in MIS')).toBeInTheDocument();
    expect(screen.queryByLabelText('Designation of Alka Mishra')).toBeNull();
    expect(screen.getByText('1 people, 0 without a designation')).toBeInTheDocument();
  });
});

describe('module access in the menu and pages', () => {
  it('an admin with only Users sees only Users, and other pages are refused', async () => {
    signIn(USERS.admin);
    const s = server({ 'GET /me': () => json(200, { delegateId: null, modules: ['users'], features: ['dashboard'] }) });
    renderApp('/admin/users', s);
    await screen.findByRole('heading', { level: 1, name: 'Users' });
    const menu = screen.getByRole('navigation', { name: 'Main' });
    await waitFor(() => expect(within(menu).getAllByRole('link').map((l) => l.textContent?.trim())).toEqual(['Users', 'Access']));
  });

  it('any module for anyone: an employee with Dashboard and Gate register', async () => {
    signIn(USERS.employee);
    const s = server({
      'GET /me': () => json(200, { delegateId: null, modules: ['dashboard', 'register', 'visitors'], features: ['dashboard', 'invites'] }),
      'GET /dashboard/live': () => json(200, { inside: [], expected: [], pending: [], needsCall: [] }),
      'GET /visits': () => json(200, []),
    });
    renderApp('/my', s);
    const menu = screen.getByRole('navigation', { name: 'Main' });
    expect(await within(menu).findByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(within(menu).getByRole('link', { name: 'Gate register' })).toBeInTheDocument();
    expect(within(menu).queryByRole('link', { name: /Inside/ })).toBeNull();
  });

  it('someone who is not an admin cannot pick the Admin role', async () => {
    signIn(USERS.reception);
    renderApp('/admin/users', server({ 'GET /me': () => json(200, { delegateId: null, modules: ['users'], features: [] }) }));
    await userEvent.setup().click(await screen.findByRole('button', { name: '+ New user' }));
    const form = screen.getByRole('form', { name: 'New user' });
    const roles = within(within(form).getByLabelText('Role')).getAllByRole('option').map((o) => o.textContent);
    expect(roles).not.toContain('Admin');
    expect(roles).toContain('Employee');
  });

  it('a page outside your modules says so', async () => {
    signIn(USERS.admin);
    renderApp('/admin/departments', server({ 'GET /me': () => json(200, { delegateId: null, modules: ['users'], features: [] }) }));
    expect(await screen.findByText(/You do not have access to this page/)).toBeInTheDocument();
  });

  it('home sends you to the first page you can open', async () => {
    signIn(USERS.admin);
    renderApp('/', server({ 'GET /me': () => json(200, { delegateId: null, modules: ['departments'], features: [] }) }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Departments' })).toBeInTheDocument();
  });
});
