import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login } from './helpers.js';
import type { ConversationDetail, ConversationSummary } from '../shared/messages.js';

async function makeProfile(admin: any, displayName: string, role: 'parent' | 'child' | 'guest') {
  const res = await admin.post('/api/profiles', { displayName, role, avatar: '🐢', color: '#22c55e', pin: '5678' });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json() as any).profile as { id: string; displayName: string };
}

test('family messaging: direct threads, unread counts, receipts and permission gates', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id as string;
  const parent = await makeProfile(admin, 'Sam', 'parent');
  const child = await makeProfile(admin, 'Emma', 'child');
  const guest = await makeProfile(admin, 'Neighbour', 'guest');
  const parentSession = await login(server, parent.id, '5678');
  const childSession = await login(server, child.id, '5678');

  // A direct conversation is reused rather than duplicated for the same pair.
  const first = await admin.post('/api/messages/threads', { kind: 'direct', memberIds: [parent.id] });
  assert.equal(first.status, 201, await first.clone().text());
  const direct = (await first.json() as any).conversation as ConversationSummary;
  assert.equal(direct.kind, 'direct');
  assert.equal(direct.title, 'Sam');
  const again = await admin.json<any>(await admin.post('/api/messages/threads', { kind: 'direct', memberIds: [parent.id] }));
  assert.equal(again.conversation.id, direct.id);
  assert.equal((await admin.get('/api/messages/' + direct.id)).status, 200);

  // A profile that is not a member cannot read the thread or post to it.
  assert.equal((await childSession.client.get('/api/messages/' + direct.id)).status, 404);
  assert.equal((await childSession.client.post('/api/messages', { conversationId: direct.id, body: 'hello?' })).status, 404);

  const sent = await admin.post('/api/messages', { conversationId: direct.id, body: 'Pick up milk on the way home' });
  assert.equal(sent.status, 201, await sent.clone().text());
  const message = (await sent.json() as any).message;

  // The other side sees an unread count, then clears it by opening the thread.
  const parentOverview = await parentSession.client.json<any>(await parentSession.client.get('/api/messages'));
  assert.equal(parentOverview.unread, 1);
  assert.equal(parentOverview.conversations.length, 1);
  assert.equal(parentOverview.conversations[0].title, 'Derrick');
  assert.equal(parentOverview.conversations[0].lastMessage.body, 'Pick up milk on the way home');
  const thread = await parentSession.client.json<ConversationDetail>(await parentSession.client.get('/api/messages/' + direct.id));
  assert.equal(thread.messages.length, 1);
  assert.equal(thread.messages[0].senderName, 'Derrick');
  assert.equal(thread.messages[0].needsAck, false);
  assert.equal((await parentSession.client.post('/api/messages/' + direct.id + '/read')).status, 200);
  assert.equal((await parentSession.client.json<any>(await parentSession.client.get('/api/messages/unread'))).unread, 0);

  // Validation and same-origin protection.
  assert.equal((await admin.post('/api/messages', { conversationId: direct.id, body: '   ' })).status, 400);
  assert.equal((await admin.post('/api/messages', { conversationId: direct.id, body: 'x'.repeat(4001) })).status, 400);
  assert.equal((await admin.post('/api/messages', { conversationId: direct.id, body: 'hi' }, { origin: 'https://foreign.example' })).status, 403);

  // Guests are not part of household messaging.
  assert.equal((await admin.post('/api/messages/threads', { kind: 'direct', memberIds: [guest.id] })).status, 400);
  assert.equal((await parentSession.client.post('/api/messages', { conversationId: direct.id, body: 'ok' })).status, 201);
  void message;
});

test('announcements and emergency broadcasts need adult permission and acknowledgements', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id as string;
  const parent = await makeProfile(admin, 'Sam', 'parent');
  const child = await makeProfile(admin, 'Emma', 'child');
  const parentSession = await login(server, parent.id, '5678');
  const childSession = await login(server, child.id, '5678');

  const created = await admin.post('/api/messages/threads', {
    kind: 'announcement',
    title: 'Snow day',
    memberIds: [parent.id, child.id],
  });
  assert.equal(created.status, 201, await created.clone().text());
  const announcement = (await created.json() as any).conversation as ConversationSummary;
  assert.equal(announcement.kind, 'announcement');

  // Only adults write announcements, and only adults send emergency broadcasts.
  assert.equal((await childSession.client.post('/api/messages', { conversationId: announcement.id, body: 'No school!' })).status, 403);
  assert.equal((await childSession.client.post('/api/messages/threads', { kind: 'announcement', memberIds: [adminId] })).status, 403);
  assert.equal((await childSession.client.post('/api/messages', { conversationId: announcement.id, body: 'help', kind: 'emergency' })).status, 403);

  const announced = await parentSession.client.post('/api/messages', { conversationId: announcement.id, body: 'No school tomorrow — stay home.' });
  assert.equal(announced.status, 201, await announced.clone().text());
  const message = (await announced.json() as any).message;
  assert.equal(message.needsAck, true);

  // Children can read the announcement and confirm it exactly once.
  const seen = await childSession.client.json<ConversationDetail>(await childSession.client.get('/api/messages/' + announcement.id));
  assert.equal(seen.messages.length, 1);
  assert.equal(seen.messages[0].needsAck, true);
  assert.equal(seen.messages[0].ackedByMe, false);
  const ack = await childSession.client.json<any>(await childSession.client.post('/api/messages/' + message.id + '/ack'));
  assert.equal(ack.ackCount, 1);
  assert.equal(ack.ackedByMe, true);
  const twice = await childSession.client.json<any>(await childSession.client.post('/api/messages/' + message.id + '/ack'));
  assert.equal(twice.ackCount, 1);
  const afterAck = await childSession.client.json<ConversationDetail>(await childSession.client.get('/api/messages/' + announcement.id));
  assert.equal(afterAck.messages[0].ackCount, 1);
  assert.deepEqual(afterAck.messages[0].ackedBy, ['Emma']);
  assert.equal(afterAck.conversation.needsAck, 0);

  // The sender sees who confirmed.
  const senderView = await parentSession.client.json<ConversationDetail>(await parentSession.client.get('/api/messages/' + announcement.id));
  assert.equal(senderView.messages[0].ackCount, 1);
  assert.equal(senderView.messages[0].ackedByMe, false);

  // A television may read but never write.
  const tv = await login(server, adminId, '1234', 'tv');
  assert.equal((await tv.client.get('/api/messages')).status, 200);
  assert.equal((await tv.client.post('/api/messages', { conversationId: announcement.id, body: 'from the tv' })).status, 403);
});
