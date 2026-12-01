import type { PublicInvite } from '@visitor/shared';
import { QRCodeSVG } from 'qrcode.react';

const DATE = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const TIME = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

/** Host name shown when the visitor did not pick anyone (see RECEPTION_DESK on the server). */
const NO_HOST = 'Security gate';

export function PassView({ invite }: { invite: PublicInvite }) {
  const from = new Date(invite.validFrom);
  const to = new Date(invite.validTo);
  return (
    <div className="pass-card">
      <div className="eyebrow">Visitor pass</div>
      <div className="pass-name">{invite.visitorName}</div>
      <div className="pass-qr" role="img" aria-label="Visitor pass QR code">
        <QRCodeSVG value={invite.pass ?? ''} size={224} level="M" />
      </div>
      {invite.status === 'CHECKED_IN' ? (
        <>
          <p className="pass-welcome">
            {invite.hostName && invite.hostName !== NO_HOST
              ? `You are in. Please wait inside; ${invite.hostName} has been told.`
              : 'You are in. Please wait inside.'}
          </p>
          <p>Show this QR at the gate when you leave.</p>
        </>
      ) : (
        <p>Show this QR to the guard at the gate.</p>
      )}
      <dl className="pass-meta">
        <dt>Host</dt>
        <dd>{invite.hostName}</dd>
        <dt>Premises</dt>
        <dd>{invite.siteName}</dd>
        <dt>Time</dt>
        <dd>
          {DATE.format(from)}, {TIME.format(from)} – {TIME.format(to)}
        </dd>
      </dl>
    </div>
  );
}
