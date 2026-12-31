import { Router } from 'express';
import crypto from 'node:crypto';
import {
  createGroupSchema,
  updateGroupSchema,
  sendMessageSchema,
  ALLOWED_REACTION_EMOJIS,
} from '@bairiya/shared';
import { prisma } from '../../lib/prisma.js';
import { getCache } from '../../lib/cache.js';
import { requireAuth, messageLimiter } from '../../middleware/auth.js';
import { emitToConversation, emitToUser } from '../../realtime/socket.js';
import { sendPushNotification } from '../../lib/push.js';

export const conversationsRouter = Router();
conversationsRouter.use(requireAuth);

async function requireMember(conversationId: string, userId: string) {
  return prisma.conversationMember.findFirst({
    where: { conversationId, userId, leftAt: null },
  });
}

function makeDirectKey(a: string, b: string) {
  return [a, b].sort().join(':');
}

function formatMessage(
  m: {
    id: string;
    clientMessageId: string;
    conversationId: string;
    senderId: string;
    senderDeviceId: string | null;
    messageType: string;
    replyToId: string | null;
    forwardedFromId: string | null;
    isEdited: boolean;
    editedAt: Date | null;
    isDeletedForAll: boolean;
    serverSeq: number;
    createdAt: Date;
    expiresAt: Date | null;
    envelopes: {
      id: string;
      recipientUserId: string;
      recipientDeviceId: string | null;
      envelopeType: string;
      ciphertext: string;
      iv: string | null;
      headerJson: string | null;
    }[];
    reactions: { emoji: string; userId: string }[];
    receipts: { userId: string; status: string; updatedAt: Date }[];
    attachments: { id: string; sizeBytes: number; scanStatus: string; sha256Ciphertext: string }[];
  },
  viewerUserId: string,
  viewerDeviceId?: string
) {
  // Only return envelopes intended for the viewing user (and sender's own copy)
  const envelopes = m.envelopes.filter(
    (e) =>
      e.recipientUserId === viewerUserId &&
      (!e.recipientDeviceId || !viewerDeviceId || e.recipientDeviceId === viewerDeviceId)
  );
  return {
    id: m.id,
    clientMessageId: m.clientMessageId,
    conversationId: m.conversationId,
    senderId: m.senderId,
    senderDeviceId: m.senderDeviceId,
    messageType: m.messageType,
    replyToId: m.replyToId,
    forwardedFromId: m.forwardedFromId,
    isEdited: m.isEdited,
    editedAt: m.editedAt?.toISOString() ?? null,
    isDeletedForAll: m.isDeletedForAll,
    serverSeq: m.serverSeq,
    createdAt: m.createdAt.toISOString(),
    expiresAt: m.expiresAt?.toISOString() ?? null,
    envelopes: m.isDeletedForAll ? [] : envelopes,
    reactions: m.reactions,
    receipts: m.receipts.map((r) => ({
      userId: r.userId,
      status: r.status,
      updatedAt: r.updatedAt.toISOString(),
    })),
    attachments: m.isDeletedForAll ? [] : m.attachments,
  };
}

// GET /api/conversations — List user's conversations with unread counts, latest encrypted message & presence
conversationsRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.auth!.userId;
    const deviceId = req.auth!.deviceId;
    const cache = getCache();

    const memberships = await prisma.conversationMember.findMany({
      where: { userId, leftAt: null },
      include: {
        conversation: {
          include: {
            members: {
              where: { leftAt: null },
              include: {
                user: {
                  select: {
                    id: true,
                    uniqueCode: true,
                    username: true,
                    displayName: true,
                    bio: true,
                    avatarUrl: true,
                    role: true,
                    lastSeenAt: true,
                    showOnlineStatus: true,
                    showLastSeen: true,
                  },
                },
              },
            },
            messages: {
              orderBy: { serverSeq: 'desc' },
              take: 1,
              include: {
                envelopes: true,
                reactions: { select: { emoji: true, userId: true } },
                receipts: { select: { userId: true, status: true, updatedAt: true } },
                attachments: { select: { id: true, sizeBytes: true, scanStatus: true, sha256Ciphertext: true } },
              },
            },
          },
        },
      },
      orderBy: [{ isPinned: 'desc' }, { conversation: { lastMessageAt: 'desc' } }],
    });

    const conversations = await Promise.all(
      memberships.map(async (m) => {
        const conv = m.conversation;
        const unreadCount = await prisma.message.count({
          where: {
            conversationId: conv.id,
            senderId: { not: userId },
            serverSeq: { gt: m.lastReadSeq },
            isDeletedForAll: false,
          },
        });

        const members = await Promise.all(
          conv.members.map(async (cm) => ({
            userId: cm.userId,
            role: cm.role,
            joinedAt: cm.joinedAt.toISOString(),
            user: {
              id: cm.user.id,
              uniqueCode: cm.user.uniqueCode,
              username: cm.user.username,
              displayName: cm.user.displayName,
              bio: cm.user.bio,
              avatarUrl: cm.user.avatarUrl,
              role: cm.user.role,
              isOnline: cm.user.showOnlineStatus !== 'NOBODY' ? await cache.isOnline(cm.user.id) : false,
              lastSeenAt: cm.user.showLastSeen !== 'NOBODY' ? cm.user.lastSeenAt?.toISOString() ?? null : null,
            },
          }))
        );

        const lastMessage = conv.messages[0] ? formatMessage(conv.messages[0], userId, deviceId) : null;

        return {
          id: conv.id,
          type: conv.type,
          title: conv.title,
          description: conv.description,
          avatarUrl: conv.avatarUrl,
          announcement: conv.announcement,
          onlyAdminsCanPost: conv.onlyAdminsCanPost,
          inviteCode: m.role === 'OWNER' || m.role === 'ADMIN' ? (conv.inviteRevoked ? null : conv.inviteCode) : null,
          inviteRevoked: conv.inviteRevoked,
          lastMessageAt: conv.lastMessageAt.toISOString(),
          messageSeq: conv.messageSeq,
          unreadCount,
          myRole: m.role,
          isPinned: m.isPinned,
          isArchived: m.isArchived,
          isMuted: m.isMuted,
          mutedUntil: m.mutedUntil?.toISOString() ?? null,
          members,
          lastMessage,
        };
      })
    );

    res.json({ conversations });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/direct — Get or create a 1:1 conversation
conversationsRouter.post('/direct', async (req, res, next) => {
  try {
    const peerId = String(req.body?.peerId ?? '');
    if (!peerId || peerId === req.auth!.userId) {
      res.status(400).json({ error: 'Valid peer user ID required.' });
      return;
    }

    const peer = await prisma.user.findUnique({ where: { id: peerId } });
    if (!peer || peer.deletedAt || peer.isSuspended) {
      res.status(404).json({ error: 'User not available.' });
      return;
    }

    // Respect blocks
    const block = await prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: req.auth!.userId, blockedId: peerId },
          { blockerId: peerId, blockedId: req.auth!.userId },
        ],
      },
    });
    if (block) {
      res.status(403).json({ error: 'Cannot start conversation with a blocked user.' });
      return;
    }

    // Respect peer DM privacy
    if (peer.allowDirectMessagesFrom === 'CONTACTS') {
      const isContact = await prisma.contact.findUnique({
        where: { ownerId_contactUserId: { ownerId: peerId, contactUserId: req.auth!.userId } },
      });
      if (!isContact) {
        res.status(403).json({ error: 'This user only accepts direct messages from contacts.' });
        return;
      }
    }

    const directKey = makeDirectKey(req.auth!.userId, peerId);
    let conv = await prisma.conversation.findUnique({
      where: { directKey },
      include: { members: true },
    });

    if (!conv) {
      conv = await prisma.conversation.create({
        data: {
          type: 'DIRECT',
          directKey,
          createdById: req.auth!.userId,
          members: {
            create: [
              { userId: req.auth!.userId, role: 'MEMBER' },
              { userId: peerId, role: 'MEMBER' },
            ],
          },
        },
        include: { members: true },
      });
      emitToUser(peerId, 'conversation:created', { conversationId: conv.id });
    }

    res.status(201).json({ conversationId: conv.id });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/groups — Create a group conversation
conversationsRouter.post('/groups', async (req, res, next) => {
  try {
    const parsed = createGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid group data' });
      return;
    }

    const uniqueMembers = Array.from(new Set(parsed.data.memberIds)).filter((id) => id !== req.auth!.userId);
    const inviteCode = `grp-${crypto.randomBytes(6).toString('hex')}`;

    const group = await prisma.conversation.create({
      data: {
        type: 'GROUP',
        title: parsed.data.title,
        description: parsed.data.description ?? '',
        onlyAdminsCanPost: Boolean(parsed.data.onlyAdminsCanPost),
        inviteCode,
        createdById: req.auth!.userId,
        members: {
          create: [
            { userId: req.auth!.userId, role: 'OWNER' },
            ...uniqueMembers.map((userId) => ({ userId, role: 'MEMBER' as const })),
          ],
        },
      },
      include: { members: true },
    });

    for (const member of group.members) {
      emitToUser(member.userId, 'conversation:created', { conversationId: group.id });
      if (member.userId !== req.auth!.userId) {
        await prisma.notification.create({
          data: {
            userId: member.userId,
            type: 'GROUP_ADDED',
            title: 'Added to a group',
            bodyPreview: `You were added to ${group.title}`,
            referenceId: group.id,
          },
        });
      }
    }

    res.status(201).json({ conversation: group });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/conversations/:id — Update group metadata / announcement / permissions
conversationsRouter.patch('/:id', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership || !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role)) {
      res.status(403).json({ error: 'Only group admins or moderators can update group settings.' });
      return;
    }

    const parsed = updateGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid update payload' });
      return;
    }

    const updated = await prisma.conversation.update({
      where: { id: req.params.id },
      data: parsed.data,
    });
    emitToConversation(req.params.id, 'group:updated', { conversationId: updated.id, patch: parsed.data });
    res.json({ conversation: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/conversations/:id/preferences — Pin / archive / mute
conversationsRouter.patch('/:id/preferences', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }

    const updated = await prisma.conversationMember.update({
      where: { id: membership.id },
      data: {
        isPinned: typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : membership.isPinned,
        isArchived: typeof req.body?.isArchived === 'boolean' ? req.body.isArchived : membership.isArchived,
        isMuted: typeof req.body?.isMuted === 'boolean' ? req.body.isMuted : membership.isMuted,
        mutedUntil: req.body?.mutedUntil ? new Date(req.body.mutedUntil) : req.body?.isMuted === false ? null : membership.mutedUntil,
      },
    });
    res.json({ preferences: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/:id/members — Add group members
conversationsRouter.post('/:id/members', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership || !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role)) {
      res.status(403).json({ error: 'Only admins/moderators can add members.' });
      return;
    }
    const userIds: string[] = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
    for (const userId of userIds) {
      await prisma.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: req.params.id, userId } },
        update: { leftAt: null, role: 'MEMBER' },
        create: { conversationId: req.params.id, userId, role: 'MEMBER' },
      });
      emitToUser(userId, 'conversation:created', { conversationId: req.params.id });
    }
    emitToConversation(req.params.id, 'group:updated', { conversationId: req.params.id, membersChanged: true });
    res.json({ added: userIds.length });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/conversations/:id/members/:userId/role — Promote/demote member
conversationsRouter.patch('/:id/members/:userId/role', async (req, res, next) => {
  try {
    const actor = await requireMember(req.params.id, req.auth!.userId);
    if (!actor || !['OWNER', 'ADMIN'].includes(actor.role)) {
      res.status(403).json({ error: 'Only owners or admins can change roles.' });
      return;
    }
    const role = String(req.body?.role ?? '');
    if (!['ADMIN', 'MODERATOR', 'MEMBER'].includes(role)) {
      res.status(400).json({ error: 'Invalid role' });
      return;
    }
    const updated = await prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: req.params.id, userId: req.params.userId } },
      data: { role: role as 'ADMIN' | 'MODERATOR' | 'MEMBER' },
    });
    emitToConversation(req.params.id, 'group:updated', { conversationId: req.params.id, membersChanged: true });
    res.json({ member: updated });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/conversations/:id/members/:userId — Remove member or leave group
conversationsRouter.delete('/:id/members/:userId', async (req, res, next) => {
  try {
    const actor = await requireMember(req.params.id, req.auth!.userId);
    if (!actor) {
      res.status(404).json({ error: 'Not a member of this group.' });
      return;
    }
    const isSelf = req.params.userId === req.auth!.userId;
    if (!isSelf && !['OWNER', 'ADMIN', 'MODERATOR'].includes(actor.role)) {
      res.status(403).json({ error: 'Insufficient permissions to remove members.' });
      return;
    }

    await prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: req.params.id, userId: req.params.userId } },
      data: { leftAt: new Date() },
    });

    // Notify remaining clients to rotate group Sender Keys for forward secrecy!
    emitToConversation(req.params.id, 'group:updated', {
      conversationId: req.params.id,
      membersChanged: true,
      rotateSenderKey: true,
      removedUserId: req.params.userId,
    });
    res.json({ removed: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/:id/invite/rotate — Rotate or revoke invite link
conversationsRouter.post('/:id/invite/rotate', async (req, res, next) => {
  try {
    const actor = await requireMember(req.params.id, req.auth!.userId);
    if (!actor || !['OWNER', 'ADMIN'].includes(actor.role)) {
      res.status(403).json({ error: 'Only admins can manage invite links.' });
      return;
    }
    const revoke = Boolean(req.body?.revoke);
    const updated = await prisma.conversation.update({
      where: { id: req.params.id },
      data: revoke
        ? { inviteRevoked: true }
        : { inviteCode: `grp-${crypto.randomBytes(6).toString('hex')}`, inviteRevoked: false },
    });
    res.json({ inviteCode: updated.inviteRevoked ? null : updated.inviteCode, inviteRevoked: updated.inviteRevoked });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/join/:inviteCode — Join group via invite link
conversationsRouter.post('/join/:inviteCode', async (req, res, next) => {
  try {
    const conv = await prisma.conversation.findUnique({ where: { inviteCode: req.params.inviteCode } });
    if (!conv || conv.type !== 'GROUP' || conv.inviteRevoked) {
      res.status(404).json({ error: 'Invite link is invalid or has been revoked.' });
      return;
    }
    await prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId: conv.id, userId: req.auth!.userId } },
      update: { leftAt: null },
      create: { conversationId: conv.id, userId: req.auth!.userId, role: 'MEMBER' },
    });
    emitToConversation(conv.id, 'group:updated', { conversationId: conv.id, membersChanged: true });
    res.json({ conversationId: conv.id, title: conv.title });
  } catch (err) {
    next(err);
  }
});

// GET /api/conversations/:id/messages?beforeSeq=&limit=
conversationsRouter.get('/:id/messages', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
    const beforeSeq = req.query.beforeSeq ? Number(req.query.beforeSeq) : undefined;

    const deletedRows = await prisma.deletedMessageForUser.findMany({
      where: { userId: req.auth!.userId },
      select: { messageId: true },
    });
    const deletedIds = deletedRows.map((d) => d.messageId);

    const messages = await prisma.message.findMany({
      where: {
        conversationId: req.params.id,
        ...(beforeSeq ? { serverSeq: { lt: beforeSeq } } : {}),
        ...(deletedIds.length > 0 ? { id: { notIn: deletedIds } } : {}),
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { serverSeq: 'desc' },
      take: limit,
      include: {
        envelopes: {
          where: { recipientUserId: req.auth!.userId },
        },
        reactions: { select: { emoji: true, userId: true } },
        receipts: { select: { userId: true, status: true, updatedAt: true } },
        attachments: { select: { id: true, sizeBytes: true, scanStatus: true, sha256Ciphertext: true } },
      },
    });

    const formatted = messages.reverse().map((m) => formatMessage(m, req.auth!.userId, req.auth!.deviceId));
    res.json({
      messages: formatted,
      hasMore: messages.length === limit,
      nextBeforeSeq: formatted[0]?.serverSeq ?? null,
    });
  } catch (err) {
    next(err);
  }
});

// Shared idempotent message creation function (optimized for minimal DB round-trips)
export async function persistAndDispatchMessage(params: {
  senderId: string;
  senderDeviceId: string;
  input: ReturnType<typeof sendMessageSchema.parse>;
}) {
  const { senderId, senderDeviceId, input } = params;

  // Single query for conversation + active members (eliminates redundant membership query)
  const conversation = await prisma.conversation.findUnique({
    where: { id: input.conversationId },
    include: { members: { where: { leftAt: null } } },
  });
  if (!conversation) {
    throw Object.assign(new Error('Conversation not found'), { status: 404 });
  }
  const membership = conversation.members.find((m) => m.userId === senderId);
  if (!membership) {
    throw Object.assign(new Error('Not a member of this conversation'), { status: 403 });
  }

  if (
    conversation.type === 'GROUP' &&
    conversation.onlyAdminsCanPost &&
    !['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role)
  ) {
    throw Object.assign(new Error('Only admins can send messages in this group'), { status: 403 });
  }

  if (conversation.type === 'DIRECT') {
    const other = conversation.members.find((m) => m.userId !== senderId);
    if (other) {
      const blocked = await prisma.userBlock.findFirst({
        where: {
          OR: [
            { blockerId: senderId, blockedId: other.userId },
            { blockerId: other.userId, blockedId: senderId },
          ],
        },
      });
      if (blocked) {
        throw Object.assign(new Error('Message blocked'), { status: 403 });
      }
    }
  }

  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      const updatedConv = await tx.conversation.update({
        where: { id: input.conversationId },
        data: { messageSeq: { increment: 1 }, lastMessageAt: new Date() },
        select: { messageSeq: true },
      });

      const msg = await tx.message.create({
        data: {
          clientMessageId: input.clientMessageId,
          conversationId: input.conversationId,
          senderId,
          senderDeviceId,
          messageType: input.messageType,
          replyToId: input.replyToId ?? null,
          forwardedFromId: input.forwardedFromId ?? null,
          expiresAt: input.expiresInSeconds ? new Date(Date.now() + input.expiresInSeconds * 1000) : null,
          serverSeq: updatedConv.messageSeq,
          envelopes: {
            create: input.envelopes.map((e) => ({
              recipientUserId: e.recipientUserId,
              recipientDeviceId: e.recipientDeviceId ?? null,
              envelopeType: e.envelopeType,
              ciphertext: e.ciphertext,
              iv: e.iv ?? null,
              headerJson: e.headerJson ?? null,
            })),
          },
        },
        include: {
          envelopes: true,
          reactions: { select: { emoji: true, userId: true } },
          receipts: { select: { userId: true, status: true, updatedAt: true } },
          attachments: { select: { id: true, sizeBytes: true, scanStatus: true, sha256Ciphertext: true } },
        },
      });

      if (input.attachmentIds?.length) {
        await tx.encryptedAttachment.updateMany({
          where: { id: { in: input.attachmentIds }, uploaderId: senderId, conversationId: input.conversationId },
          data: { messageId: msg.id },
        });
      }

      return msg;
    });
  } catch (err: unknown) {
    // Idempotent handling: if clientMessageId already exists, return the existing message cleanly
    const code = (err as { code?: string })?.code;
    if (code === 'P2002') {
      const existing = await prisma.message.findUnique({
        where: { clientMessageId: input.clientMessageId },
        include: {
          envelopes: true,
          reactions: { select: { emoji: true, userId: true } },
          receipts: { select: { userId: true, status: true, updatedAt: true } },
          attachments: { select: { id: true, sizeBytes: true, scanStatus: true, sha256Ciphertext: true } },
        },
      });
      if (existing) {
        return { message: formatMessage(existing, senderId, senderDeviceId), duplicate: true };
      }
    }
    throw err;
  }

  // 1. Emit immediately to ALL members synchronously (zero blocking DB/push awaits before delivery!)
  for (const member of conversation.members) {
    const memberMsg = formatMessage(created, member.userId);
    emitToUser(member.userId, 'message:new', memberMsg);
  }

  // 2. Update sender read pointer, mentions, & offline push notifications in the background
  void (async () => {
    try {
      await prisma.conversationMember.update({
        where: { id: membership.id },
        data: { lastReadSeq: created.serverSeq, lastReadMessageId: created.id, lastReadAt: new Date() },
      });
      const cache = getCache();
      await Promise.all(
        conversation.members
          .filter((member) => member.userId !== senderId && !member.isMuted)
          .map(async (member) => {
            const isOnline = await cache.isOnline(member.userId);
            const isMentioned = input.mentionedUserIds?.includes(member.userId);
            if (isMentioned) {
              await prisma.notification.create({
                data: {
                  userId: member.userId,
                  type: 'MENTION',
                  title: 'You were mentioned',
                  bodyPreview: 'Open Bairiya to view this encrypted mention.',
                  referenceId: conversation.id,
                },
              });
            }
            if (!isOnline) {
              await sendPushNotification(member.userId, {
                title: conversation.type === 'GROUP' ? conversation.title || 'New group message' : 'Bairiya',
                body: isMentioned ? 'You were mentioned in an encrypted message' : 'New encrypted message',
                tag: `conv-${conversation.id}`,
                url: `/app/c/${conversation.id}`,
              });
            }
          })
      );
    } catch {
      // background side effects must never break delivery
    }
  })();

  return { message: formatMessage(created, senderId, senderDeviceId), duplicate: false };
}

// POST /api/conversations/:id/messages — REST fallback for sending encrypted messages
conversationsRouter.post('/:id/messages', messageLimiter, async (req, res, next) => {
  try {
    const parsed = sendMessageSchema.safeParse({ ...req.body, conversationId: req.params.id });
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message payload' });
      return;
    }
    const result = await persistAndDispatchMessage({
      senderId: req.auth!.userId,
      senderDeviceId: req.auth!.deviceId,
      input: parsed.data,
    });
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status) {
      res.status(status).json({ error: (err as Error).message });
      return;
    }
    next(err);
  }
});

// PATCH /api/conversations/:id/messages/:messageId — Edit encrypted message (sender only)
conversationsRouter.patch('/:id/messages/:messageId', async (req, res, next) => {
  try {
    const msg = await prisma.message.findFirst({
      where: { id: req.params.messageId, conversationId: req.params.id },
    });
    if (!msg || msg.senderId !== req.auth!.userId) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    const envelopes = Array.isArray(req.body?.envelopes) ? req.body.envelopes : [];
    if (envelopes.length === 0) {
      res.status(400).json({ error: 'Updated encrypted envelopes required.' });
      return;
    }

    await prisma.$transaction([
      prisma.messageEnvelope.deleteMany({ where: { messageId: msg.id } }),
      prisma.messageEnvelope.createMany({
        data: envelopes.map((e: { recipientUserId: string; recipientDeviceId?: string; envelopeType: string; ciphertext: string; iv?: string; headerJson?: string }) => ({
          messageId: msg.id,
          recipientUserId: e.recipientUserId,
          recipientDeviceId: e.recipientDeviceId ?? null,
          envelopeType: e.envelopeType as 'PREKEY' | 'WHISPER' | 'SENDER_KEY' | 'SYSTEM',
          ciphertext: e.ciphertext,
          iv: e.iv ?? null,
          headerJson: e.headerJson ?? null,
        })),
      }),
      prisma.message.update({
        where: { id: msg.id },
        data: { isEdited: true, editedAt: new Date() },
      }),
    ]);

    emitToConversation(req.params.id, 'message:edited', {
      conversationId: req.params.id,
      messageId: msg.id,
      envelopes,
      editedAt: new Date().toISOString(),
    });
    res.json({ edited: true });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/conversations/:id/messages/:messageId?scope=me|all
conversationsRouter.delete('/:id/messages/:messageId', async (req, res, next) => {
  try {
    const scope = req.query.scope === 'all' ? 'all' : 'me';
    const msg = await prisma.message.findFirst({
      where: { id: req.params.messageId, conversationId: req.params.id },
    });
    if (!msg) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    if (scope === 'all') {
      const membership = await requireMember(req.params.id, req.auth!.userId);
      const canModerate = membership && ['OWNER', 'ADMIN', 'MODERATOR'].includes(membership.role);
      if (msg.senderId !== req.auth!.userId && !canModerate) {
        res.status(403).json({ error: 'Not authorized to delete this message for everyone.' });
        return;
      }
      await prisma.$transaction([
        prisma.messageEnvelope.deleteMany({ where: { messageId: msg.id } }),
        prisma.message.update({
          where: { id: msg.id },
          data: { isDeletedForAll: true, deletedAt: new Date() },
        }),
      ]);
      emitToConversation(req.params.id, 'message:deleted', {
        conversationId: req.params.id,
        messageId: msg.id,
        scope: 'all',
      });
    } else {
      await prisma.deletedMessageForUser.upsert({
        where: { messageId_userId: { messageId: msg.id, userId: req.auth!.userId } },
        update: {},
        create: { messageId: msg.id, userId: req.auth!.userId },
      });
    }
    res.json({ deleted: true, scope });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/:id/messages/:messageId/reactions
conversationsRouter.post('/:id/messages/:messageId/reactions', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const emoji = String(req.body?.emoji ?? '');
    if (!ALLOWED_REACTION_EMOJIS.includes(emoji)) {
      res.status(400).json({ error: 'Unsupported emoji reaction.' });
      return;
    }

    const existing = await prisma.messageReaction.findUnique({
      where: {
        messageId_userId_emoji: {
          messageId: req.params.messageId,
          userId: req.auth!.userId,
          emoji,
        },
      },
    });

    if (existing) {
      await prisma.messageReaction.delete({ where: { id: existing.id } });
    } else {
      await prisma.messageReaction.create({
        data: { messageId: req.params.messageId, userId: req.auth!.userId, emoji },
      });
    }

    const reactions = await prisma.messageReaction.findMany({
      where: { messageId: req.params.messageId },
      select: { emoji: true, userId: true },
    });

    emitToConversation(req.params.id, 'message:reaction', {
      conversationId: req.params.id,
      messageId: req.params.messageId,
      reactions,
    });
    res.json({ reactions });
  } catch (err) {
    next(err);
  }
});

// POST /api/conversations/:id/read — Mark conversation messages as read
conversationsRouter.post('/:id/read', async (req, res, next) => {
  try {
    const membership = await requireMember(req.params.id, req.auth!.userId);
    if (!membership) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      select: { readReceiptsEnabled: true },
    });

    const conv = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { messageSeq: true },
    });
    const seq = Math.min(Number(req.body?.seq) || conv?.messageSeq || 0, conv?.messageSeq || 0);

    await prisma.conversationMember.update({
      where: { id: membership.id },
      data: { lastReadSeq: Math.max(membership.lastReadSeq, seq), lastReadAt: new Date() },
    });

    if (user?.readReceiptsEnabled) {
      const unreadMsgs = await prisma.message.findMany({
        where: {
          conversationId: req.params.id,
          senderId: { not: req.auth!.userId },
          serverSeq: { lte: seq },
        },
        select: { id: true },
        orderBy: { serverSeq: 'desc' },
        take: 100,
      });

      for (const msg of unreadMsgs) {
        await prisma.messageReceipt.upsert({
          where: { messageId_userId: { messageId: msg.id, userId: req.auth!.userId } },
          update: { status: 'READ' },
          create: { messageId: msg.id, userId: req.auth!.userId, status: 'READ' },
        });
      }

      emitToConversation(req.params.id, 'message:receipt', {
        conversationId: req.params.id,
        userId: req.auth!.userId,
        status: 'READ',
        upToSeq: seq,
      });
    }

    res.json({ readUpToSeq: seq });
  } catch (err) {
    next(err);
  }
});
