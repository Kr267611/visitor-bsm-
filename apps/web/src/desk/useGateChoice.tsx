import { gateLabel, type Gate } from '@visitor/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useApi } from '../api';

const GATE_KEY = 'visitor.gate';

function storedGate(): string {
  try {
    return localStorage.getItem(GATE_KEY) ?? '';
  } catch {
    return '';
  }
}

function rememberGate(id: string): void {
  try {
    localStorage.setItem(GATE_KEY, id);
  } catch {
    // Without storage the guard simply picks the gate each time.
  }
}

/** The gate this guard works at. Remembered per browser; falls back to the first gate. */
export function useGateChoice() {
  const api = useApi();
  const gates = useQuery({ queryKey: ['gates'], queryFn: () => api.gates.list() });
  const [gateId, setGate] = useState(storedGate);

  useEffect(() => {
    const list = gates.data;
    if (list?.length && !list.some((g) => g.id === gateId)) setGate(list[0].id);
  }, [gates.data, gateId]);

  const setGateId = (id: string) => {
    setGate(id);
    rememberGate(id);
  };
  return { gates: gates.data, gateId, setGateId };
}

/** Only shown when there is more than one gate. Gates of several premises carry the premises name. */
export function GateSelect({ gates, gateId, onChange }: { gates?: Gate[]; gateId: string; onChange(id: string): void }) {
  if (!gates || gates.length < 2) return null;
  return (
    <div className="row">
      <label htmlFor="desk-gate">Your gate</label>
      <select id="desk-gate" style={{ width: 'auto' }} value={gateId} onChange={(e) => onChange(e.target.value)}>
        {gates.map((gate) => (
          <option key={gate.id} value={gate.id}>
            {gateLabel(gate, gates)}
          </option>
        ))}
      </select>
    </div>
  );
}
