import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Avatar, EmptyState, Field, Modal, Page } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { useApp, useResource } from '../lib/store.js';
import { timeLabel } from '../lib/format.js';
import {
  CONVERSATION_LABELS,
  type ChatMessage,
  type ConversationDetail,
  type ConversationKind,
  type ConversationSummary,
} from '../../../shared/messages.js';
import '../styles/community.css';

const adultRoles = new Set(['admin', 'parent']);

export function MessagesPage() {
  const { me, profiles, can, readOnly, mutate, timezone, settings } = useApp();
  const [params, setParams] = useSearchParams();
  const selected = params.get('c');
  const overview = useResource<{ conversations: ConversationSummary[]; unread: number }>(
    '/api/messages',
    [],
    { scopes: ['messages'] },
  );
  const detail = useResource<ConversationDetail>(
    selected ? `/api/messages/${encodeURIComponent(selected)}` : null,
    [selected],
    { scopes: ['messages'] },
  );
  const [body, setBody] = useState('');
  const [emergency, setEmergency] = useState(false);
  const [busy, setBusy] = useState(false);
  const [compose, setCompose] = useState(false);
  const [ackBusy, setAckBusy] = useState<string | null>(null);

  const isAdult = Boolean(me && adultRoles.has(me.role));
  const isAdmin = me?.role === 'admin';
  const conversations = overview.data?.conversations ?? [];
  const conversation = detail.data?.conversation ?? null;

  // Open the newest conversation when the address names none, or names one that
  // no longer exists (deleted here or from another device).
  useEffect(() => {
    if (conversations.length === 0) return;
    if (selected && conversations.some((item) => item.id === selected)) return;
    setParams({ c: conversations[0].id }, { replace: true });
  }, [selected, conversations, setParams]);

  // Opening a thread, or new messages arriving in it, clears its unread mark.
  useEffect(() => {
    if (!selected || readOnly) return;
    if (!detail.data || detail.data.conversation.unread === 0) return;
    void mutate('POST', `/api/messages/${encodeURIComponent(selected)}/read`)
      .then(() => overview.refresh())
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, detail.data?.conversation.unread, readOnly]);

  const canWrite = can('send_messages') && !readOnly;
  const lockedChannel = conversation?.kind === 'announcement' && !isAdult;
  // A just-deleted thread can sit in the address for a moment; that is not an error.
  const selectionMissing =
    Boolean(selected) && conversations.length > 0 && !conversations.some((item) => item.id === selected);

  async function send(): Promise<void> {
    const text = body.trim();
    if (!selected || !text || busy) return;
    setBusy(true);
    try {
      await mutate('POST', '/api/messages', {
        conversationId: selected,
        body: text,
        kind: emergency ? 'emergency' : 'text',
      });
      setBody('');
      setEmergency(false);
      await Promise.all([overview.refresh(), detail.refresh()]);
    } catch {
      /* the toast already explains it */
    } finally {
      setBusy(false);
    }
  }

  /** The sender deletes their own message; an administrator can delete any. */
  async function removeMessage(message: ChatMessage): Promise<void> {
    if (readOnly) return;
    const who = message.senderId === me?.id ? 'your message' : `${message.senderName}’s message`;
    if (!window.confirm(`Delete ${who} for everyone? It disappears from every phone and screen.`)) return;
    try {
      await mutate('DELETE', `/api/messages/message/${encodeURIComponent(message.id)}`);
      await Promise.all([detail.refresh(), overview.refresh()]);
    } catch {
      /* the toast already explains it */
    }
  }

  async function removeConversation(): Promise<void> {
    if (!conversation || readOnly) return;
    if (!window.confirm(`Delete “${conversation.title}” for everyone? Every message in it goes too.`)) return;
    try {
      await mutate('DELETE', `/api/messages/${encodeURIComponent(conversation.id)}`);
      // Drop the thread from the list first, then clear the address, so the
      // "open the newest conversation" rule cannot re-select the deleted one.
      await overview.refresh();
      setParams({}, { replace: true });
    } catch {
      /* the toast already explains it */
    }
  }

  async function acknowledge(message: ChatMessage): Promise<void> {
    if (ackBusy) return;
    setAckBusy(message.id);
    try {
      await mutate('POST', `/api/messages/${encodeURIComponent(message.id)}/ack`);
      await Promise.all([detail.refresh(), overview.refresh()]);
    } catch {
      /* the toast already explains it */
    } finally {
      setAckBusy(null);
    }
  }

  return (
    <Page
      title="Messages"
      subtitle="Household conversations, announcements and emergency check-ins"
      icon="message"
      help="messages"
      actions={canWrite ? (
        <button className="btn btn--sm btn--primary" onClick={() => setCompose(true)} data-focusable>
          <Icon name="plus" size={14} /> New conversation
        </button>
      ) : null}
    >
      {overview.error ? <div className="banner banner--warn" role="alert">{overview.error.message}</div> : null}
      {readOnly ? (
        <p className="alerts__notice">
          <Icon name="lock" size={14} /> TV mode is read-only. Read along here; send from a phone or computer.
        </p>
      ) : null}
      <div className="messages">
        <div className="messages__list" aria-label="Conversations">
          {conversations.length === 0 && !overview.loading ? (
            <p className="messages__empty">No conversations yet. Start one with a family member.</p>
          ) : null}
          {conversations.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`messages__conversation ${item.id === selected ? 'messages__conversation--active' : ''}`}
              onClick={() => setParams({ c: item.id })}
              data-focusable
              aria-current={item.id === selected ? 'true' : undefined}
            >
              <span className="messages__conversation-head">
                <span>{item.title}</span>
                {item.unread > 0 ? <span className="messages__badge" aria-label={`${item.unread} unread`}>{item.unread}</span> : null}
                {item.needsAck > 0 ? <span className="messages__badge messages__badge--ack" aria-label={`${item.needsAck} to confirm`}>{item.needsAck}</span> : null}
              </span>
              <span className="messages__preview">
                {item.lastMessage
                  ? `${item.lastMessage.senderName}: ${item.lastMessage.body}`
                  : `${CONVERSATION_LABELS[item.kind]} · ${item.participants.map((person) => person.displayName).join(', ')}`}
              </span>
            </button>
          ))}
        </div>

        <div className="messages__thread">
          {!selected || selectionMissing ? (
            <EmptyState icon="message" title="Choose a conversation" hint="Your family's messages stay on the household server." />
          ) : detail.error ? (
            <div className="banner banner--warn" role="alert">{detail.error.message}</div>
          ) : !conversation ? (
            <p role="status">Opening the conversation…</p>
          ) : (
            <>
              <div className="messages__thread-head">
                <h2>{conversation.title}</h2>
                <span className="messages__kind">{CONVERSATION_LABELS[conversation.kind]}</span>
                <span className="spacer" />
                <span className="muted">{conversation.participants.map((person) => person.displayName).join(' · ')}</span>
                {isAdmin && !readOnly ? (
                  <button className="btn btn--sm btn--ghost" type="button" onClick={() => void removeConversation()} data-focusable>
                    <Icon name="trash" size={14} /> Delete conversation
                  </button>
                ) : null}
              </div>
              <div className="messages__feed" role="log" aria-live="polite">
                {(detail.data?.messages ?? []).length === 0 ? (
                  <p className="messages__empty">No messages yet. Say hello.</p>
                ) : null}
                {detail.data?.messages.map((message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    mine={message.senderId === me?.id}
                    announcement={conversation.kind === 'announcement'}
                    needsAck={message.needsAck}
                    readOnly={readOnly}
                    canDelete={message.senderId === me?.id || isAdmin}
                    onDelete={() => void removeMessage(message)}
                    ackBusy={ackBusy === message.id}
                    onAck={() => void acknowledge(message)}
                    timezone={timezone}
                    use24Hour={settings?.use24Hour ?? false}
                    participantCount={conversation.participants.length}
                  />
                ))}
              </div>
              {canWrite && !lockedChannel ? (
                <form
                  className="messages__composer"
                  onSubmit={(event) => { event.preventDefault(); void send(); }}
                >
                  <Field label="Message" hint="Kept on this household server. Long-press nothing — everything here is family-only.">
                    <textarea
                      className="input"
                      value={body}
                      maxLength={4000}
                      placeholder={`Message ${conversation.title}`}
                      onChange={(event) => setBody(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                          event.preventDefault();
                          void send();
                        }
                      }}
                    />
                  </Field>
                  <div className="messages__composer-actions">
                    <button className="btn btn--primary" type="submit" disabled={busy || !body.trim()} data-focusable>
                      <Icon name="arrowRight" size={15} /> Send
                    </button>
                    {isAdult ? (
                      <label className="row gap-8">
                        <input
                          type="checkbox"
                          checked={emergency}
                          onChange={(event) => setEmergency(event.target.checked)}
                        />
                        Emergency: ask everyone to confirm
                      </label>
                    ) : null}
                    <span className="muted">Ctrl/⌘ + Enter sends</span>
                  </div>
                </form>
              ) : lockedChannel ? (
                <p className="alerts__notice">Announcements are written by parents and administrators. You can read them here.</p>
              ) : null}
            </>
          )}
        </div>
      </div>

      {compose ? (
        <ComposeConversation
          me={me}
          profiles={profiles}
          isAdult={isAdult}
          onClose={() => setCompose(false)}
          onCreated={(conversationId) => {
            setCompose(false);
            setParams({ c: conversationId });
            void overview.refresh();
          }}
        />
      ) : null}
    </Page>
  );
}

function MessageBubble({
  message, mine, announcement, needsAck, readOnly, canDelete, onDelete, ackBusy, onAck, timezone, use24Hour, participantCount,
}: {
  message: ChatMessage;
  mine: boolean;
  announcement: boolean;
  needsAck: boolean;
  readOnly: boolean;
  canDelete: boolean;
  onDelete: () => void;
  ackBusy: boolean;
  onAck: () => void;
  timezone: string;
  use24Hour: boolean;
  participantCount: number;
}) {
  return (
    <article
      className={`messages__message ${mine ? 'messages__message--mine' : ''} ${
        message.kind === 'emergency' ? 'messages__message--emergency' : announcement ? 'messages__message--announcement' : ''
      }`}
    >
      <div className="messages__author">
        <strong>{mine ? 'You' : message.senderName}</strong>
        <span>{timeLabel(message.createdAt, timezone, use24Hour)}</span>
        {message.kind === 'emergency' ? <span className="severity-chip severity-chip--severe">Emergency</span> : null}
        {canDelete && !readOnly ? (
          <button className="btn btn--sm btn--ghost messages__delete" type="button" onClick={onDelete}
            aria-label={`Delete this message from ${mine ? 'you' : message.senderName}`} data-focusable>
            <Icon name="trash" size={13} /> Delete
          </button>
        ) : null}
      </div>
      <div className="messages__body">{message.body}</div>
      {needsAck ? (
        <div className="messages__receipts">
          <Icon name="check" size={14} />
          <span>
            {message.ackCount} of {Math.max(1, participantCount - 1)} confirmed
            {message.ackedBy.length ? ` · ${message.ackedBy.join(', ')}` : ''}
          </span>
          {!message.ackedByMe && !readOnly ? (
            <button className="btn btn--sm" type="button" disabled={ackBusy} onClick={onAck} data-focusable>
              {ackBusy ? 'Confirming…' : 'I’ve seen this'}
            </button>
          ) : message.ackedByMe ? <span className="muted">You confirmed</span> : null}
        </div>
      ) : null}
    </article>
  );
}

function ComposeConversation({
  me, profiles, isAdult, onClose, onCreated,
}: {
  me: { id: string; role: string } | null;
  profiles: { id: string; displayName: string; avatar: string; color: string; active: boolean; role: string }[];
  isAdult: boolean;
  onClose: () => void;
  onCreated: (conversationId: string) => void;
}) {
  const { mutate } = useApp();
  const members = useMemo(
    () => profiles.filter((person) => person.active && person.id !== me?.id && person.role !== 'guest'),
    [profiles, me?.id],
  );
  const [chosen, setChosen] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [announcement, setAnnouncement] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const kind: ConversationKind = announcement ? 'announcement' : chosen.length > 1 ? 'group' : 'direct';

  async function create(): Promise<void> {
    if (busy || chosen.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const result = await mutate<{ conversation: ConversationSummary }>('POST', '/api/messages/threads', {
        kind,
        title: kind === 'direct' ? '' : title,
        memberIds: chosen,
      });
      onCreated(result.conversation.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title="New conversation" icon="message" onClose={busy ? () => undefined : onClose}
      footer={<>
        <button className="btn" type="button" onClick={onClose} disabled={busy} data-focusable>Cancel</button>
        <button className="btn btn--primary" type="button" onClick={() => void create()} disabled={busy || chosen.length === 0} data-focusable>
          {busy ? 'Starting…' : 'Start conversation'}
        </button>
      </>}>
      <div className="stack gap-12">
        <div className="messages__members">
          {members.map((person) => (
            <label className="messages__member" key={person.id}>
              <input
                type="checkbox"
                checked={chosen.includes(person.id)}
                onChange={(event) => setChosen((current) =>
                  event.target.checked ? [...current, person.id] : current.filter((id) => id !== person.id))}
              />
              <Avatar name={person.displayName} avatar={person.avatar} color={person.color} />
              <span>{person.displayName}</span>
            </label>
          ))}
        </div>
        {isAdult ? (
          <label className="row gap-8">
            <input type="checkbox" checked={announcement} onChange={(event) => setAnnouncement(event.target.checked)} />
            Household announcement — everyone must confirm they saw it
          </label>
        ) : null}
        {kind !== 'direct' ? (
          <Field label="Name (optional)">
            <input className="input" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)}
              placeholder={kind === 'announcement' ? 'Household announcement' : 'Family group'} />
          </Field>
        ) : null}
        {error ? <p className="auth-error" role="alert">{error}</p> : null}
      </div>
    </Modal>
  );
}


