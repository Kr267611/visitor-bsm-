import type { Party } from '@visitor/shared';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PartyPicker } from './PartyPicker';

interface PartyFormProps {
  party: Party | null;
  onParty(party: Party | null): void;
  search(q: string): Promise<Party[]>;
  phone: string;
  onPhone(phone: string): void;
  needsApproval: boolean;
  busy: boolean;
  alert: ReactNode;
  onSubmit(event: FormEvent): void;
}

/** The short form for regular parties: the party and a mobile number, nothing else. */
export function PartyForm({ party, onParty, search, phone, onPhone, needsApproval, busy, alert, onSubmit }: PartyFormProps) {
  const action = needsApproval ? 'Send request' : 'Go in';
  return (
    <form className="stack" onSubmit={onSubmit}>
      <PartyPicker
        id="pf-party"
        label="Party name or marka"
        hint="Type 3 letters, then pick your party from the list."
        party={party}
        onChange={onParty}
        search={search}
        required
      />

      <label htmlFor="pf-phone">Mobile number</label>
      <input id="pf-phone" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => onPhone(e.target.value)} required />

      <p className="muted small">
        By tapping {action} you agree that your party name and mobile number are stored for the visitor record.{' '}
        <Link to="/privacy">Privacy notice</Link>
      </p>
      {alert}
      <button type="submit" className="primary" disabled={!party || !phone.trim() || busy}>
        {busy ? 'Please wait…' : action}
      </button>
    </form>
  );
}
