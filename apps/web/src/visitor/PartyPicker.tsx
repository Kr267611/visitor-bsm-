import type { Party } from '@visitor/shared';
import { useRef, useState } from 'react';

/** The party search needs this many letters (the server says the same). */
const PARTY_MIN_LETTERS = 3;

/** "RAM TEXTILES (RAM TEX)", or just the name when the marka adds nothing. */
function partyLabel(p: Party): string {
  return p.marka && p.marka.toLowerCase() !== p.name.toLowerCase() ? `${p.name} (${p.marka})` : p.name;
}

interface PartyPickerProps {
  id: string;
  label: string;
  hint: string;
  party: Party | null;
  onChange(party: Party | null): void;
  search(q: string): Promise<Party[]>;
  /** Where a party must be picked: say so when the search finds nothing or fails. */
  required?: boolean;
}

/** Regular parties by name or marka: type a few letters, then pick from the list. */
export function PartyPicker({ id, label, hint, party, onChange, search, required }: PartyPickerProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Party[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef('');

  async function type(q: string) {
    setQuery(q);
    const text = q.trim();
    latest.current = text;
    let found: Party[] = [];
    let message: string | null = null;
    if (text.length >= PARTY_MIN_LETTERS) {
      try {
        found = await search(text);
        if (!found.length) message = 'No party found. Check the spelling, or use Other visitor.';
      } catch {
        message = 'The search did not work. Check your internet connection and type again.';
      }
    }
    // Typing fast sends several searches: only the latest one counts.
    if (latest.current !== text) return;
    setResults(found);
    setProblem(message);
  }

  if (party) {
    return (
      <>
        <label htmlFor={id}>{label}</label>
        <p className="row">
          <strong>Party: {partyLabel(party)}</strong>{' '}
          <button
            type="button"
            className="link"
            aria-label="Change party"
            onClick={() => {
              onChange(null);
              void type('');
            }}
          >
            Change
          </button>
        </p>
      </>
    );
  }

  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        value={query}
        onChange={(e) => void type(e.target.value)}
        placeholder="Type party name or marka"
        autoComplete="off"
      />
      {results.length > 0 && (
        <ul className="host-results">
          {results.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onChange(p)}>
                {p.marka ? `${p.name} · ${p.marka}` : p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small" aria-live="polite">
        {(required && problem) || hint}
      </p>
    </>
  );
}
