/** Family messaging: household conversations, messages and acknowledgements. */

export type ConversationKind = 'direct' | 'group' | 'announcement';
export type MessageKind = 'text' | 'emergency';

export interface MessageParticipant {
  id: string;
  displayName: string;
  avatar: string;
  color: string;
  role: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  body: string;
  kind: MessageKind;
  /** Announcements and emergency broadcasts ask each member to confirm they saw it. */
  needsAck: boolean;
  createdAt: string;
  ackCount: number;
  ackedByMe: boolean;
  ackedBy: string[];
}

export interface ConversationSummary {
  id: string;
  kind: ConversationKind;
  title: string;
  participants: MessageParticipant[];
  lastMessage: { body: string; senderName: string; createdAt: string } | null;
  unread: number;
  needsAck: number;
  updatedAt: string;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: ChatMessage[];
}

export const CONVERSATION_LABELS: Record<ConversationKind, string> = {
  direct: 'Direct message',
  group: 'Group',
  announcement: 'Announcement',
};

/**
 * A direct thread has no stored title: it is named after the other person, so
 * the same row reads correctly for both sides.
 */
export function conversationTitle(
  kind: ConversationKind,
  title: string,
  participants: MessageParticipant[],
  meId: string | null,
): string {
  if (kind !== 'direct') return title || (kind === 'announcement' ? 'Household announcement' : 'Group conversation');
  const others = participants.filter((person) => person.id !== meId);
  return others.map((person) => person.displayName).join(', ') || title || 'Direct message';
}

/** Only announcements and emergency broadcasts ask for a confirmation. */
export function messageNeedsAck(kind: MessageKind, conversationKind: ConversationKind): boolean {
  return kind === 'emergency' || conversationKind === 'announcement';
}

export function messagePreview(body: string, max = 120): string {
  const text = body.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
