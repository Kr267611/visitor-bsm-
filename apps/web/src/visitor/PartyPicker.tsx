import type { Party } from '@visitor/shared';
import { useEffect, useRef, useState } from 'react';

/** With fewer letters the server finds only a name or marka typed in full, so finding nothing is not a problem yet. */
const PARTY_MIN_LETTERS = 3;

/** Search once the typing pauses: the server allows only so many requests a minute from one internet connection. */
const SEARCH_PAUSE_MS = 300;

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
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(pause.current), []);

  function type(q: string) {
    setQuery(q);
    const text = q.trim();
    if (text === latest.current) return;
    latest.current = text;
    clearTimeout(pause.current);
    if (text) {
      pause.current = setTimeout(() => void find(text), SEARCH_PAUSE_MS);
    } else {
      setResults([]);
      setProblem(null);
    }
  }

  async function find(text: string) {
    let found: Party[] = [];
    let message: string | null = null;
    try {
      found = await search(text);
      if (!found.length && text.length >= PARTY_MIN_LETTERS) message = 'No party found. Check the spelling, or use Other visitor.';
    } catch {
      message = 'The search did not work. Check your internet connection and type again.';
    }
    // A slow answer to an earlier text must not replace the latest one.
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
              type('');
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
        onChange={(e) => type(e.target.value)}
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
