import { WebSocketGateway } from '@nestjs/websockets';
import { COLLAB_WS_PATH } from '../../constants/index.js';

/**
 * Yjs sync + awareness (y-protocols) over a raw WebSocket.
 * Runs in its own process (collab.main.ts), separate from the REST API.
 */
@WebSocketGateway({ path: COLLAB_WS_PATH })
export class CollabGateway {}
