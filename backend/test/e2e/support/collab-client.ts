import { JwtService } from '@nestjs/jwt';
import { WebsocketProvider } from 'y-websocket';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { AccessTokenService } from '../../../src/modules/auth/tokens/access-token.service.js';
import { waitFor } from './wait-for.js';

export interface CollabClient {
  doc: Y.Doc;
  provider: WebsocketProvider;
  closeCodes: number[];
  synced(): Promise<void>;
  destroy(): void;
}

export async function collabTicket(accessToken: string, documentId: string): Promise<string> {
  const tokens = new AccessTokenService(new JwtService(), { accessSecret: process.env.JWT_ACCESS_SECRET, accessTtlSeconds: 0 } as never);
  const verified = await tokens.verifyWithExpiry(accessToken);
  if (!verified?.expiresAt) throw new Error('A valid access token is required to issue a collab ticket');
  return (await tokens.signCollabTicket(verified.user, documentId, verified.expiresAt)).ticket;
}

export function connectCollab(collabUrl: string, documentId: string, token: string, shareToken?: string): CollabClient {
  const doc = new Y.Doc();
  const closeCodes: number[] = [];
  const provider = new WebsocketProvider(collabUrl, documentId, doc, {
    params: shareToken ? { share: shareToken } : {},
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
    maxBackoffTime: 200,
    connect: false,
  });
  void collabTicket(token, documentId).then((ticket) => {
    provider.params = { ...provider.params, ticket };
    provider.connect();
  });
  provider.on('connection-close', (event: CloseEvent | null) => {
    if (event) closeCodes.push(event.code);
  });
  return {
    doc,
    provider,
    closeCodes,
    async synced() {
      await waitFor(() => provider.synced, { message: `sync of ${documentId}` });
    },
    destroy() {
      provider.destroy();
      doc.destroy();
    },
  };
}

export function appendParagraph(doc: Y.Doc, blockId: string, text: string): Y.XmlText {
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.setAttribute('blockId', blockId);
  const content = new Y.XmlText();
  content.insert(0, text);
  paragraph.insert(0, [content]);
  const fragment = doc.getXmlFragment('content');
  fragment.insert(fragment.length, [paragraph]);
  return content;
}

export function paragraphText(doc: Y.Doc, index: number): string {
  const node = doc.getXmlFragment('content').get(index);
  if (!(node instanceof Y.XmlElement)) return '';
  const text = node.get(0);
  return text instanceof Y.XmlText ? text.toJSON() : '';
}

export function documentText(doc: Y.Doc): string {
  return doc
    .getXmlFragment('content')
    .toArray()
    .map((_, index) => paragraphText(doc, index))
    .join('\n');
}
