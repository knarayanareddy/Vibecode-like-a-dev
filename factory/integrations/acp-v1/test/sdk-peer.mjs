/** Minimal stable ACP v1 peer built with the real SDK agent API. */

import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';

const stream = ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin));
const app = agent({ name: 'vld-sdk-fixture-agent' })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: 1,
    agentCapabilities: { sessionCapabilities: { close: {} } },
    agentInfo: { name: 'vld-sdk-fixture-agent', version: '1.0.0' }
  }))
  .onRequest(methods.agent.session.new, () => ({ sessionId: 'sdk-fixture-session' }))
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    await client.notify(methods.client.session.update, {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'sdk-peer-ok' } }
    });
    return { stopReason: 'end_turn' };
  })
  .onRequest(methods.agent.session.close, () => ({}));

const connection = app.connect(stream);
await connection.closed;
