import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import type { Profile } from '../../shared/types.js';
import type { Role } from '../../shared/types.js';
import {
  conversationTitle,
  messageNeedsAck,
  messagePreview,
  type ChatMessage,
  type ConversationDetail,
  type ConversationKind,
  type ConversationSummary,
  type MessageKind,
  type MessageParticipant,
} from '../../shared/messages.js';
import { createNotification } from './notifications.js';

interface ConversationRow {
  id: string;
  household_id: string;
  kind: ConversationKind;
  title: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  last_message_at: string | null;
  version: number;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  kind: MessageKind;
  needs_ack: number;
  created_at: string;
}

const adult = (role: Role): boolean => role === 'admin' || role === 'parent';

function participantsFor(conversationId: string): MessageParticipant[] {
  return all<{ id: string; display_name: string; avatar: string; color: string; role: Role }>(
    `SELECT p.id, p.display_name, p.avatar, p.color, p.role
       FROM conversation_members m
       JOIN profiles p ON p.id = m.profile_id
      WHERE m.conversation_id = ?
      ORDER BY p.sort_order, p.display_name`,
    conversationId,
  ).map((row) => ({
    id: row.id,
    displayName: row.display_name,
    avatar: row.avatar,
    color: row.color,
    role: row.role,
  }));
}

function unreadFor(conversationId: string, profileId: string): number {
  return get<{ c: number }>(
    `SELECT COUNT(*) AS c
       FROM messages msg
       JOIN conversation_members m
         ON m.conversation_id = msg.conversation_id AND m.profile_id = ?
      WHERE msg.conversation_id = ?
        AND msg.sender_id != ?
        AND (m.last_read_at IS NULL OR msg.created_at > m.last_read_at)`,
    profileId,
    conversationId,
    profileId,
  )?.c ?? 0;
}

function pendingAckFor(conversationId: string, profileId: string): number {
  return get<{ c: number }>(
    `SELECT COUNT(*) AS c
       FROM messages msg
      WHERE msg.conversation_id = ? AND msg.needs_ack = 1
        AND NOT EXISTS (SELECT 1 FROM message_acks a WHERE a.message_id = msg.id AND a.profile_id = ?)`,
    conversationId,
    profileId,
  )?.c ?? 0;
}

function lastMessageFor(conversationId: string): ConversationSummary['lastMessage'] {
  const row = get<{ body: string; created_at: string; display_name: string }>(
    `SELECT msg.body, msg.created_at, p.display_name
       FROM messages msg
       JOIN profiles p ON p.id = msg.sender_id
      WHERE msg.conversation_id = ?
      ORDER BY msg.created_at DESC, msg.rowid DESC
      LIMIT 1`,
    conversationId,
  );
  return row ? { body: row.body, senderName: row.display_name, createdAt: row.created_at } : null;
}

function summaryFor(row: ConversationRow, profileId: string): ConversationSummary {
  const participants = participantsFor(row.id);
  return {
    id: row.id,
    kind: row.kind,
    title: conversationTitle(row.kind, row.title, participants, profileId),
    participants,
    lastMessage: lastMessageFor(row.id),
    unread: unreadFor(row.id, profileId),
    needsAck: pendingAckFor(row.id, profileId),
    updatedAt: row.last_message_at ?? row.updated_at,
  };
}

export function listConversations(profile: Profile, householdId: string): ConversationSummary[] {
  const rows = all<ConversationRow>(
    `SELECT c.*
       FROM conversations c
       JOIN conversation_members m ON m.conversation_id = c.id
      WHERE c.household_id = ? AND m.profile_id = ?
      ORDER BY COALESCE(c.last_message_at, c.created_at) DESC`,
    householdId,
    profile.id,
  );
  return rows.map((row) => summaryFor(row, profile.id));
}

export function unreadTotal(profile: Profile, householdId: string): number {
  return listConversations(profile, householdId).reduce((sum, conversation) => sum + conversation.unread, 0);
}

function requireMembership(conversationId: string, profileId: string): ConversationRow {
  const row = get<ConversationRow>('SELECT * FROM conversations WHERE id = ?', conversationId);
  const member = row && get('SELECT 1 AS ok FROM conversation_members WHERE conversation_id = ? AND profile_id = ?', conversationId, profileId);
  if (!row || !member) throw ApiError.notFound('That conversation is not open to you');
  return row;
}

export function getConversation(profile: Profile, conversationId: string, limit = 200): ConversationDetail {
  const row = requireMembership(conversationId, profile.id);
  const messages = all<MessageRow & { display_name: string }>(
    `SELECT msg.*, p.display_name
       FROM messages msg
       JOIN profiles p ON p.id = msg.sender_id
      WHERE msg.conversation_id = ?
      ORDER BY msg.created_at DESC, msg.rowid DESC
      LIMIT ?`,
    conversationId,
    limit,
  ).reverse();
  const acks = all<{ message_id: string; profile_id: string; display_name: string }>(
    `SELECT a.message_id, a.profile_id, p.display_name
       FROM message_acks a
       JOIN messages msg ON msg.id = a.message_id
       JOIN profiles p ON p.id = a.profile_id
      WHERE msg.conversation_id = ?`,
    conversationId,
  );
  const byMessage = new Map<string, { name: string; id: string }[]>();
  for (const ack of acks) {
    const list = byMessage.get(ack.message_id) ?? [];
    list.push({ id: ack.profile_id, name: ack.display_name });
    byMessage.set(ack.message_id, list);
  }
  return {
    conversation: summaryFor(row, profile.id),
    messages: messages.map((message): ChatMessage => {
      const acked = byMessage.get(message.id) ?? [];
      return {
        id: message.id,
        conversationId: message.conversation_id,
        senderId: message.sender_id,
        senderName: message.display_name,
        body: message.body,
        kind: message.kind,
        needsAck: message.needs_ack === 1,
        createdAt: message.created_at,
        ackCount: acked.length,
        ackedByMe: acked.some((entry) => entry.id === profile.id),
        ackedBy: acked.map((entry) => entry.name),
      };
    }),
  };
}

function existingDirect(profileId: string, otherId: string): ConversationRow | undefined {
  return get<ConversationRow>(
    `SELECT c.* FROM conversations c
      WHERE c.kind = 'direct'
        AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.profile_id = ?)
        AND EXISTS (SELECT 1 FROM conversation_members m WHERE m.conversation_id = c.id AND m.profile_id = ?)
        AND (SELECT COUNT(*) FROM conversation_members m WHERE m.conversation_id = c.id) = 2
      LIMIT 1`,
    profileId,
    otherId,
  );
}

export function createConversation(input: {
  profile: Profile;
  householdId: string;
  kind: ConversationKind;
  title?: string;
  memberIds: string[];
}): ConversationSummary {
  const householdId = input.householdId;
  const requested = [...new Set([input.profile.id, ...input.memberIds])];
  const members = requested
    .map((id) => get<{ id: string; role: Role; display_name: string }>(
      'SELECT id, role, display_name FROM profiles WHERE id = ? AND household_id = ? AND active = 1',
      id,
      householdId,
    ))
    .filter((row): row is { id: string; role: Role; display_name: string } => Boolean(row))
    .filter((row) => row.role !== 'guest');
  if (members.length !== requested.length) throw ApiError.badRequest('Choose active household members for this conversation.');
  if (members.length < 2) throw ApiError.badRequest('A conversation needs at least two household members.');

  if (input.kind === 'direct') {
    if (members.length !== 2) throw ApiError.badRequest('A direct message has exactly one other person.');
    const other = members.find((member) => member.id !== input.profile.id)!;
    const existing = existingDirect(input.profile.id, other.id);
    if (existing) return summaryFor(existing, input.profile.id);
  }
  if (input.kind === 'announcement' && !adult(input.profile.role)) {
    throw ApiError.forbidden('Only a parent or administrator can start a household announcement.');
  }

  const id = newId('cnv');
  const now = nowIso();
  const fallbackTitle = input.kind === 'announcement'
    ? 'Household announcement'
    : input.kind === 'group'
      ? 'Family group'
      : '';
  const title = (input.title ?? '').trim().slice(0, 120) || fallbackTitle;
  tx(() => {
    run(
      `INSERT INTO conversations (id, household_id, kind, title, created_by, created_at, updated_at, last_message_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1)`,
      id,
      householdId,
      input.kind,
      title,
      input.profile.id,
      now,
      now,
    );
    for (const member of members) {
      run(
        'INSERT INTO conversation_members (conversation_id, profile_id, joined_at, last_read_at) VALUES (?, ?, ?, ?)',
        id,
        member.id,
        now,
        now,
      );
    }
  });
  return summaryFor(get<ConversationRow>('SELECT * FROM conversations WHERE id = ?', id)!, input.profile.id);
}

export function sendMessage(input: {
  profile: Profile;
  conversationId: string;
  body: string;
  kind?: MessageKind;
}): ChatMessage {
  const conversation = requireMembership(input.conversationId, input.profile.id);
  const kind: MessageKind = input.kind ?? 'text';
  const body = input.body.trim();
  if (!body) throw ApiError.badRequest('Write a message before sending.');
  if (body.length > 4000) throw ApiError.badRequest('Messages are limited to 4000 characters.');
  if (kind === 'emergency' && !adult(input.profile.role)) {
    throw ApiError.forbidden('Only a parent or administrator can send a household emergency message.');
  }
  if (conversation.kind === 'announcement' && !adult(input.profile.role)) {
    throw ApiError.forbidden('Announcements are written by parents and administrators.');
  }
  const needsAck = messageNeedsAck(kind, conversation.kind);
  const id = newId('msg');
  const now = nowIso();
  const recipients = all<{ profile_id: string }>(
    'SELECT profile_id FROM conversation_members WHERE conversation_id = ? AND profile_id != ?',
    conversation.id,
    input.profile.id,
  );
  tx(() => {
    run(
      `INSERT INTO messages (id, conversation_id, sender_id, body, kind, needs_ack, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      conversation.id,
      input.profile.id,
      body,
      kind,
      needsAck ? 1 : 0,
      now,
    );
    run(
      'UPDATE conversations SET last_message_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      now,
      now,
      conversation.id,
    );
    run(
      'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND profile_id = ?',
      now,
      conversation.id,
      input.profile.id,
    );
    const label = kind === 'emergency'
      ? `Emergency message from ${input.profile.displayName}`
      : conversation.kind === 'announcement'
        ? `Announcement from ${input.profile.displayName}`
        : `New message from ${input.profile.displayName}`;
    for (const recipient of recipients) {
      createNotification({
        householdId: conversation.household_id,
        profileId: recipient.profile_id,
        kind: kind === 'emergency' ? 'emergency_message' : 'message',
        title: label,
        body: messagePreview(body),
        link: `/messages?c=${conversation.id}`,
        dedupeKey: `message:${id}:${recipient.profile_id}`,
      });
    }
  });
  const row = get<MessageRow & { display_name: string }>(
    `SELECT msg.*, p.display_name FROM messages msg JOIN profiles p ON p.id = msg.sender_id WHERE msg.id = ?`,
    id,
  )!;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    senderName: row.display_name,
    body: row.body,
    kind: row.kind,
    needsAck: row.needs_ack === 1,
    createdAt: row.created_at,
    ackCount: 0,
    ackedByMe: false,
    ackedBy: [],
  };
}

export function markConversationRead(profile: Profile, conversationId: string): void {
  requireMembership(conversationId, profile.id);
  run(
    'UPDATE conversation_members SET last_read_at = ? WHERE conversation_id = ? AND profile_id = ?',
    nowIso(),
    conversationId,
    profile.id,
  );
}

export function acknowledgeMessage(profile: Profile, messageId: string): { ackCount: number; ackedByMe: boolean } {
  const message = get<MessageRow>('SELECT * FROM messages WHERE id = ?', messageId);
  if (!message) throw ApiError.notFound('That message no longer exists');
  requireMembership(message.conversation_id, profile.id);
  run(
    'INSERT OR IGNORE INTO message_acks (message_id, profile_id, acked_at) VALUES (?, ?, ?)',
    messageId,
    profile.id,
    nowIso(),
  );
  const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM message_acks WHERE message_id = ?', messageId)?.c ?? 0;
  return { ackCount: count, ackedByMe: true };
}

/** A thread's newest remaining message decides its preview and its place in the list. */
function refreshConversationStamp(conversationId: string): void {
  const latest = get<{ created_at: string }>(
    'SELECT created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    conversationId,
  );
  run(
    'UPDATE conversations SET last_message_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
    latest?.created_at ?? null,
    nowIso(),
    conversationId,
  );
}

/**
 * Delete one message for everyone. The sender may remove their own; an
 * administrator may remove anyone's. Receipts go with it, and the thread's
 * preview falls back to the newest message that is left.
 */
export function deleteMessage(profile: Profile, messageId: string): { conversationId: string } {
  const message = get<MessageRow>('SELECT * FROM messages WHERE id = ?', messageId);
  if (!message) throw ApiError.notFound('That message no longer exists');
  const conversation = requireMembership(message.conversation_id, profile.id);
  if (message.sender_id !== profile.id && profile.role !== 'admin') {
    throw ApiError.forbidden('Only the sender or an administrator can delete a message.');
  }
  tx(() => {
    run('DELETE FROM message_acks WHERE message_id = ?', messageId);
    run('DELETE FROM messages WHERE id = ?', messageId);
    refreshConversationStamp(conversation.id);
  });
  return { conversationId: conversation.id };
}

/** Remove a whole conversation, with its messages and receipts, for the household. */
export function deleteConversation(profile: Profile, householdId: string, conversationId: string): { id: string } {
  if (profile.role !== 'admin') {
    throw ApiError.forbidden('Only an administrator can delete a conversation.');
  }
  const conversation = get<ConversationRow>('SELECT * FROM conversations WHERE id = ?', conversationId);
  if (!conversation || conversation.household_id !== householdId) {
    throw ApiError.notFound('That conversation no longer exists');
  }
  tx(() => {
    run(
      'DELETE FROM message_acks WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)',
      conversationId,
    );
    run('DELETE FROM messages WHERE conversation_id = ?', conversationId);
    run('DELETE FROM conversation_members WHERE conversation_id = ?', conversationId);
    run('DELETE FROM conversations WHERE id = ?', conversationId);
  });
  return { id: conversationId };
}
