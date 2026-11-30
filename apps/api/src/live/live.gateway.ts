import { OnEvent } from '@nestjs/event-emitter';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { DESK_FEED_MODULES, hasAny } from '@visitor/shared';
import type { Namespace, Socket } from 'socket.io';
import { SessionResolver } from '../auth/jwt.guard';
import { VISIT_UPDATED, VisitUpdatedEvent } from '../visits/visit-lifecycle.service';

const allowedOrigin = (origin: string | undefined, callback: (err: Error | null, ok?: boolean) => void) => {
  const allowed = (process.env.CORS_ORIGINS ?? '').split(',').map((o) => o.trim());
  // The mobile app sends no origin; browsers must be on the allow-list.
  callback(null, !origin || allowed.includes(origin));
};

/** Tells live screens only that a visit changed. Clients reload the data from the API. */
@WebSocketGateway({ namespace: '/live', cors: { origin: allowedOrigin } })
export class LiveGateway implements OnGatewayConnection {
  @WebSocketServer() private readonly server!: Namespace;

  constructor(private readonly sessions: SessionResolver) {}

  async handleConnection(client: Socket): Promise<void> {
    const token: unknown = client.handshake.auth?.token;
    const user = typeof token === 'string' ? await this.sessions.resolve(token) : null;
    // If the app picks another premises it must be one of the user's own (like X-Premises-Id over HTTP).
    const wanted: unknown = client.handshake.auth?.premisesId;
    const premisesId = typeof wanted === 'string' && wanted ? wanted : user?.premisesId;
    // Only people with a gate screen hear about visits at the premises.
    if (!user || !premisesId || !user.premisesIds.includes(premisesId) || !hasAny(user.modules, DESK_FEED_MODULES)) {
      client.disconnect(true);
      return;
    }
    await client.join(`premises:${premisesId}`);
    client.emit('ready');
  }

  @OnEvent(VISIT_UPDATED)
  onVisitUpdated(event: VisitUpdatedEvent): void {
    this.server.to(`premises:${event.premisesId}`).emit('visit.updated', {
      visitId: event.visitId,
      status: event.status,
    });
  }
}
