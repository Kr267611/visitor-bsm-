import { MODULE_LABEL, MODULES, type AdminUser, type Module } from '@visitor/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { errorMessage, useApi } from '../api';
import { useAuth } from '../auth/AuthProvider';
import { EmptyState, PageHeader, ROLE_LABEL } from '../ui/Page';
import { modulesToSave, ticksFor } from './moduleTicks';

const KEY = ['admin', 'users'];

const sameTicks = (a: readonly Module[], b: readonly Module[]) => a.length === b.length && a.every((m) => b.includes(m));

/** One member's ticks. Changes stay on this row until Save or Undo. */
function AccessRow({ person, isSelf, readOnly }: { person: AdminUser; isSelf: boolean; readOnly: boolean }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const saved = ticksFor(person.role, person.modules ?? []);
  const [ticks, setTicks] = useState<Module[]>(saved);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState<string | null>(null);
  const changed = !sameTicks(ticks, saved);
  const empty = ticks.length === 0;

  const toggle = (m: Module) => {
    setStatus('idle');
    setError(null);
    setTicks(ticks.includes(m) ? ticks.filter((x) => x !== m) : MODULES.filter((x) => x === m || ticks.includes(x)));
  };

  async function save() {
    setStatus('saving');
    setError(null);
    try {
      await api.admin.users.update(person.id, { modules: modulesToSave(person.role, ticks) });
      await queryClient.invalidateQueries({ queryKey: KEY });
      setStatus('saved');
    } catch (e) {
      setStatus('idle');
      setError(errorMessage(e));
    }
  }

  return (
    <tr>
      <td className="stack-title">
        <strong>{person.name}</strong>
        <span className="cell-sub">{ROLE_LABEL[person.role] ?? person.role}</span>
      </td>
      {MODULES.map((m) => {
        const locked = readOnly || (isSelf && m === 'users');
        return (
          <td key={m} className="access-cell" data-label={MODULE_LABEL[m]}>
            <input
              type="checkbox"
              aria-label={`${MODULE_LABEL[m]} for ${person.name}`}
              checked={ticks.includes(m)}
              disabled={locked || status === 'saving'}
              title={isSelf && m === 'users' ? 'You cannot remove your own access to Users.' : undefined}
              onChange={() => toggle(m)}
            />
          </td>
        );
      })}
      <td className="access-actions stack-actions">
        {readOnly && <span className="muted small">Only an admin can change an admin.</span>}
        {changed && (
          <>
            <button type="button" className="primary" disabled={empty || status === 'saving'} onClick={() => void save()}>
              {status === 'saving' ? 'Saving…' : 'Save'}
            </button>{' '}
            <button
              type="button"
              className="link"
              disabled={status === 'saving'}
              onClick={() => {
                setTicks(saved);
                setError(null);
              }}
            >
              Undo
            </button>
          </>
        )}
        {!changed && status === 'saved' && <span className="muted small">Saved</span>}
        {changed && empty && <span className="error small">Tick at least one, or deactivate the user.</span>}
        {error && (
          <span role="alert" className="error small">
            {error}
          </span>
        )}
      </td>
    </tr>
  );
}

/** Admin → Access: every active member against every module, one row saved at a time. */
export function AccessPage() {
  const api = useApi();
  const { user } = useAuth();
  const users = useQuery({ queryKey: KEY, queryFn: () => api.admin.users.list() });
  const [q, setQ] = useState('');

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (users.data ?? []).filter((u) => u.isActive && (!needle || u.name.toLowerCase().includes(needle)));
  }, [users.data, q]);

  return (
    <>
      <PageHeader title="Access" subtitle="Tick the screens each person can open. The role only sets the starting ticks." />
      <section className="panel filter-panel" aria-label="Find people">
        <div className="filters">
          <input type="search" aria-label="Search people" placeholder="Search name…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </section>
      {users.isError && (
        <p role="alert" className="error">
          {errorMessage(users.error)}
        </p>
      )}
      <section className="panel table-scroll" aria-label="Access list">
        {users.data && !shown.length ? (
          <EmptyState title="No one found" hint="Try another name." />
        ) : (
          <table className="access-table stack">
            <thead>
              <tr>
                <th scope="col">Person</th>
                {MODULES.map((m) => (
                  <th key={m} scope="col">
                    {MODULE_LABEL[m]}
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">Save</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <AccessRow key={p.id} person={p} isSelf={p.id === user?.id} readOnly={user?.role !== 'admin' && p.role === 'admin'} />
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
