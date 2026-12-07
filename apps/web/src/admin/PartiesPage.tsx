import type { Party, PartyImportRow } from '@visitor/shared';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, FormEvent, useState } from 'react';
import { errorMessage, useApi } from '../api';
import { EmptyState, PageHeader } from '../ui/Page';
import { readPartyFile } from './partyFile';

const KEY = ['admin', 'parties'];
const COUNT = new Intl.NumberFormat('en-IN');

/** The server takes requests up to 100 KB, so a big list goes in parts well under that. */
const PART_CHARS = 80_000;

export function inParts(rows: PartyImportRow[]): PartyImportRow[][] {
  const parts: PartyImportRow[][] = [];
  let part: PartyImportRow[] = [];
  let size = 0;
  for (const row of rows) {
    const rowSize = JSON.stringify(row).length + 1;
    if (part.length && size + rowSize > PART_CHARS) {
      parts.push(part);
      part = [];
      size = 0;
    }
    part.push(row);
    size += rowSize;
  }
  if (part.length) parts.push(part);
  return parts;
}

function PartyRow({ party, number, onError }: { party: Party; number: number; onError(message: string | null): void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(party.name);
  const [marka, setMarka] = useState(party.marka ?? '');
  const [mobile, setMobile] = useState(party.mobile ?? '');
  const [confirming, setConfirming] = useState(false);

  async function run(work: () => Promise<unknown>) {
    onError(null);
    try {
      await work();
      setEditing(false);
      setConfirming(false);
      await queryClient.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      onError(errorMessage(e));
    }
  }

  if (editing) {
    return (
      <tr>
        <td className="col-num" data-label="No.">
          {number}
        </td>
        <td className="stack-title" colSpan={4}>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => api.admin.parties.update(party.id, { name: name.trim(), marka: marka.trim() || null, mobile: mobile.trim() || null }));
            }}
          >
            <input aria-label={`New name for ${party.name}`} value={name} onChange={(e) => setName(e.target.value)} required />
            <input aria-label={`New marka for ${party.name}`} value={marka} onChange={(e) => setMarka(e.target.value)} placeholder="Marka" />
            <input
              aria-label={`New mobile for ${party.name}`}
              type="tel"
              inputMode="tel"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="Mobile"
            />
            <button type="submit">Save</button>
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </form>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td className="col-num" data-label="No.">
        {number}
      </td>
      <td className="stack-title col-fit">{party.name}</td>
      <td data-label="Marka">{party.marka ?? <span className="muted">—</span>}</td>
      <td className="mono" data-label="Mobile">
        {party.mobile ?? <span className="muted">—</span>}
      </td>
      <td className="stack-actions col-actions">
        <div className="row">
          <button type="button" onClick={() => setEditing(true)}>
            Edit
          </button>
          {!confirming ? (
            <button type="button" onClick={() => setConfirming(true)}>
              Delete
            </button>
          ) : (
            <>
              <button type="button" className="danger" onClick={() => void run(() => api.admin.parties.remove(party.id))}>
                Yes, delete
              </button>
              <button type="button" onClick={() => setConfirming(false)}>
                No
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

/** Upload the ERP party list: read in the browser, shown first, saved on confirm. */
function UploadParties({ onError }: { onError(message: string | null): void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState<{ rows: PartyImportRow[]; skipped: number } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inputKey, setInputKey] = useState(0);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    onError(null);
    setSaved(null);
    setReady(null);
    if (!file) return;
    setBusy(true);
    try {
      const result = await readPartyFile(file);
      if (result.error) onError(result.error);
      else if (!result.rows.length) onError('No parties found in this file.');
      else setReady({ rows: result.rows, skipped: result.skipped });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!ready) return;
    onError(null);
    setBusy(true);
    try {
      let added = 0;
      let updated = 0;
      for (const part of inParts(ready.rows)) {
        const result = await api.admin.parties.import(part);
        added += result.added;
        updated += result.updated;
      }
      setSaved(`Saved: ${COUNT.format(added)} new, ${COUNT.format(updated)} updated.`);
      setReady(null);
      setInputKey((k) => k + 1);
      await queryClient.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="form-card">
      <div className="stack">
        <label htmlFor="party-file">Upload party list</label>
        <input key={inputKey} id="party-file" type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void choose(e)} disabled={busy} />
        <p className="muted small">
          The ERP ledger list (Excel or CSV). Only the Name, Group (marka) and Mobile columns are used. Staff, salary and bank accounts are
          left out. New names are added and existing ones get the new marka and mobile; nothing is deleted.
        </p>
      </div>
      {ready && (
        <div className="stack">
          <p>
            Ready: {COUNT.format(ready.rows.length)} parties.
            {ready.skipped > 0 && ` ${COUNT.format(ready.skipped)} rows skipped (staff, salary, bank and other non-party accounts).`}
          </p>
          <div className="row">
            <button type="button" className="primary" onClick={() => void save()} disabled={busy}>
              {busy ? 'Saving…' : 'Save parties'}
            </button>
            <button
              type="button"
              onClick={() => {
                setReady(null);
                setInputKey((k) => k + 1);
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {saved && <p role="status">{saved}</p>}
    </section>
  );
}

export function PartiesPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const q = search.trim();
  const parties = useQuery({
    queryKey: [...KEY, q],
    queryFn: () => api.admin.parties.list(q),
    placeholderData: keepPreviousData,
  });
  const [name, setName] = useState('');
  const [marka, setMarka] = useState('');
  const [mobile, setMobile] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function add(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await api.admin.parties.create({ name: name.trim(), marka: marka.trim() || null, mobile: mobile.trim() || null });
      setName('');
      setMarka('');
      setMobile('');
      await queryClient.invalidateQueries({ queryKey: KEY });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader
        title="Parties"
        subtitle="Regular parties (customers and suppliers). On the QR form a visitor types the party name or marka and picks it from this list."
      />
      <UploadParties onError={setError} />
      <form className="form-card" onSubmit={add}>
        <div className="stack">
          <label htmlFor="party-name">Party name</label>
          <input id="party-name" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="stack">
          <label htmlFor="party-marka">Marka (optional)</label>
          <input id="party-marka" value={marka} onChange={(e) => setMarka(e.target.value)} />
        </div>
        <div className="stack">
          <label htmlFor="party-mobile">Mobile (optional)</label>
          <input id="party-mobile" type="tel" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} />
        </div>
        <button type="submit" className="primary">
          Add party
        </button>
      </form>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <section className="form-card">
        <div className="stack">
          <label htmlFor="party-search">Search parties</label>
          <input
            id="party-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, marka or mobile"
            autoComplete="off"
          />
          <p className="muted small">Shows up to 200 parties; search to find the rest.</p>
        </div>
      </section>
      <section className="panel table-scroll">
        <table className="stack">
          <thead>
            <tr>
              <th className="col-num">No.</th>
              <th className="col-fit">Party</th>
              <th>Marka</th>
              <th>Mobile</th>
              <th className="col-actions" />
            </tr>
          </thead>
          <tbody>
            {parties.data?.map((p, i) => <PartyRow key={p.id} party={p} number={i + 1} onError={setError} />)}
          </tbody>
        </table>
        {parties.data?.length === 0 &&
          (q ? (
            <EmptyState title="No party matches this search." hint="Try part of the name or the marka." />
          ) : (
            <EmptyState title="No parties yet." hint="Upload the party list from the ERP, or add a party above." />
          ))}
      </section>
    </>
  );
}
