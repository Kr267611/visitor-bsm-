import type { AdminDevice } from '@visitor/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage, useApi } from '../api';
import { PageHeader } from '../ui/Page';

function RevokeAction({ device }: { device: AdminDevice }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revoke() {
    setError(null);
    try {
      await api.admin.devices.revoke(device.id);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'devices'] });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (device.revokedAt) return <span className="badge badge-neutral">Blocked</span>;
  return (
    <div className="row">
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)}>
          Block
        </button>
      ) : (
        <>
          <button type="button" className="danger" onClick={() => void revoke()}>
            Yes, block
          </button>
          <button type="button" onClick={() => setConfirming(false)}>
            No
          </button>
        </>
      )}
      {error && (
        <span role="alert" className="error">
          {error}
        </span>
      )}
    </div>
  );
}

export function DevicesPanel() {
  const api = useApi();
  const devices = useQuery({ queryKey: ['admin', 'devices'], queryFn: () => api.admin.devices.list() });
  return (
    <>
      <PageHeader title="Devices" subtitle="Phones and browsers where your people are signed in. If a phone is lost, block it here; access stops immediately." />
      {devices.isError && (
        <p role="alert" className="error">
          {errorMessage(devices.error)}
        </p>
      )}
      <section className="panel table-scroll">
        <table className="stack">
          <thead>
            <tr>
              <th>Device</th>
              <th>User</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {devices.data?.map((device) => (
              <tr key={device.id}>
                <td className="stack-title">{device.name}</td>
                <td data-label="User">
                  {device.user.name} ({device.user.role})
                </td>
                <td data-label="Status">
                  <RevokeAction device={device} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
