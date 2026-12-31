import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  MessageSquare,
  Phone,
  Video,
  Users,
  Search,
  Bell,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Lock,
  Send,
  Paperclip,
  Mic,
  Square,
  Smile,
  MapPin,
  UserPlus,
  Plus,
  MoreVertical,
  Pin,
  Archive,
  VolumeX,
  Volume2,
  Ban,
  Flag,
  Check,
  CheckCheck,
  Clock,
  Reply,
  Forward,
  Edit3,
  Trash2,
  Copy,
  Info,
  X,
  QrCode,
  Sun,
  Moon,
  ArrowLeft,
  Download,
  FileText,
  Megaphone,
  Link2,
  UserCheck,
  Contact,
  RefreshCw,
} from 'lucide-react';
import {
  ALLOWED_REACTION_EMOJIS,
  type AttachmentMetaPayload,
  type DecryptedMessagePayload,
  type MessageDTO,
  type PublicUserDTO,
} from '@bairiya/shared';
import { Avatar, BairiyaLogo, formatRelativeTime } from '../components/Brand';
import { MadeWithLove } from '../components/MadeWithLove';
import { triggerManualAppLock, isAppLockEnabled } from '../components/AppLockGate';
import { CallOverlay, type ActiveCallSession } from '../components/CallOverlay';
import { QrModal } from '../components/QrModal';
import { apiDownloadWithProgress, apiFetch, apiUploadWithProgress } from '../lib/api';
import { playMessageSound } from '../lib/sounds';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  computeSafetyNumber,
  createSelfEnvelope,
  decryptDirectEnvelope,
  decryptDownloadedFile,
  encryptDirectMessage,
  encryptFileForUpload,
  encryptGroupMessage,
  getOrCreateMySenderKey,
  storePeerSenderKey,
  type PublicPreKeyBundle,
} from '../crypto/e2ee';
import type { ConversationItem, DecryptedMessageItem, IncomingCallEvent } from '../types';

type SidebarSection = 'chats' | 'calls' | 'contacts' | 'notifications' | 'search';
type ChatFilter = 'all' | 'unread' | 'groups' | 'archived';

const QUICK_EMOJIS = ['😀', '😂', '❤️', '🔥', '👍', '🙏', '🎉', '😮', '😢', '🚀', '✨', '🔒'];

function getPeerFromConv(conv: ConversationItem, myUserId: string) {
  return conv.members.find((m) => m.userId !== myUserId)?.user ?? null;
}

function getConvTitle(conv: ConversationItem, myUserId: string) {
  if (conv.type === 'GROUP') return conv.title || 'Unnamed Group';
  return getPeerFromConv(conv, myUserId)?.displayName || 'Direct Chat';
}

function getConvAvatar(conv: ConversationItem, myUserId: string) {
  if (conv.type === 'GROUP') return conv.avatarUrl;
  return getPeerFromConv(conv, myUserId)?.avatarUrl ?? null;
}

export function ChatWorkspace({ initialSection = 'chats' }: { initialSection?: SidebarSection }) {
  const { conversationId: routeConvId } = useParams();
  const navigate = useNavigate();
  const { user, deviceId, identityKeyPub, socket, signalStore, isConnected } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [section, setSection] = useState<SidebarSection>(initialSection);
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const conversationsRef = useRef<ConversationItem[]>([]);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);
  const [activeConvId, setActiveConvId] = useState<string | null>(routeConvId || null);
  const [messages, setMessages] = useState<DecryptedMessageItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [typingMap, setTypingMap] = useState<Record<string, string[]>>({});
  const [showInfoPanel, setShowInfoPanel] = useState(false);

  // Composer state
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<DecryptedMessageItem | null>(null);
  const [editingMsg, setEditingMsg] = useState<DecryptedMessageItem | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<DecryptedMessageItem | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<Record<string, number>>({});
  const [recording, setRecording] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const typingTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  // In-memory cache of peer public pre-key bundles so subsequent 1:1 messages skip extra HTTP round-trips!
  const peerBundlesCacheRef = useRef<Map<string, { bundles: PublicPreKeyBundle[]; fetchedAt: number }>>(new Map());

  // Search / Contacts / Calls / Notifications
  const [searchQuery, setSearchQuery] = useState('');
  const [foundUsers, setFoundUsers] = useState<PublicUserDTO[]>([]);
  const [contacts, setContacts] = useState<{ id: string; user: PublicUserDTO }[]>([]);
  const [calls, setCalls] = useState<
    {
      id: string;
      callType: 'VOICE' | 'VIDEO';
      status: string;
      durationSec: number;
      startedAt: string;
      initiator: { id: string; displayName: string; avatarUrl: string | null };
      conversation: { id: string; type: string; title: string | null };
    }[]
  >([]);
  const [notifications, setNotifications] = useState<
    { id: string; type: string; title: string; bodyPreview: string; referenceId: string | null; isRead: boolean; createdAt: string }[]
  >([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [decryptedIndex, setDecryptedIndex] = useState<{ convId: string; convTitle: string; text: string; createdAt: string }[]>([]);

  // Modals & Calling
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupForm, setNewGroupForm] = useState({ title: '', description: '', memberIds: [] as string[], onlyAdminsCanPost: false });
  const [qrModal, setQrModal] = useState<{ open: boolean; title: string; subtitle?: string; value: string }>({ open: false, title: '', value: '' });
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallEvent | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [newMemberQuery, setNewMemberQuery] = useState('');
  const [newMemberResults, setNewMemberResults] = useState<PublicUserDTO[]>([]);

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (routeConvId) setActiveConvId(routeConvId);
  }, [routeConvId]);

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === activeConvId) || null,
    [conversations, activeConvId]
  );

  // Helper: decrypt a single MessageDTO using Signal Protocol / Sender Key
  const decryptMessageDTO = useCallback(
    async (m: MessageDTO): Promise<DecryptedMessageItem> => {
      if (m.isDeletedForAll) {
        return { ...m, decrypted: { version: 1, type: m.messageType, text: 'This message was deleted.' } };
      }
      if (!signalStore || !user) return { ...m, decryptError: 'Initializing keys...' };
      const env = m.envelopes[0];
      if (!env) {
        return { ...m, decryptError: 'Encrypted on another device or key pending' };
      }
      if (env.envelopeType === 'SYSTEM') {
        try {
          return { ...m, decrypted: JSON.parse(env.ciphertext) as DecryptedMessagePayload };
        } catch {
          return { ...m, decrypted: { version: 1, type: 'SYSTEM', text: env.ciphertext } };
        }
      }
      try {
        const decrypted = await decryptDirectEnvelope({
          store: signalStore,
          senderUserId: m.senderId,
          senderDeviceId: m.senderDeviceId,
          envelope: env,
          myUserId: user.id,
        });

        // If this message carries a Group Sender Key distribution, store it!
        if (decrypted.senderKeyDist) {
          await storePeerSenderKey(signalStore, decrypted.senderKeyDist.groupId, m.senderId, {
            keyId: decrypted.senderKeyDist.keyId,
            chainKeyBase64: decrypted.senderKeyDist.chainKeyBase64,
            iteration: decrypted.senderKeyDist.iteration,
          });
        }

        // Cache plaintext locally in IndexedDB for instant offline/local search
        if (decrypted.text) {
          const idx = signalStore.getRaw<{ convId: string; msgId: string; text: string; createdAt: string }[]>('searchIndex') || [];
          if (!idx.some((i) => i.msgId === m.id)) {
            await signalStore.setRaw('searchIndex', [
              { convId: m.conversationId, msgId: m.id, text: decrypted.text, createdAt: m.createdAt },
              ...idx.slice(0, 499),
            ]);
          }
        }

        return { ...m, decrypted };
      } catch (err) {
        return { ...m, decryptError: err instanceof Error ? err.message : 'Unable to decrypt' };
      }
    },
    [signalStore, user]
  );

  // Load conversations list
  const fetchConversations = useCallback(async () => {
    const res = await apiFetch<{ conversations: ConversationItem[] }>('/api/conversations');
    setConversations(res.conversations);
  }, []);

  useEffect(() => {
    fetchConversations().catch(() => {});
  }, [fetchConversations]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    let mounted = true;
    setLoadingMessages(true);
    setSafetyNumber(null);

    socket?.emit('conversation:join', { conversationId: activeConvId });

    apiFetch<{ messages: MessageDTO[] }>(`/api/conversations/${activeConvId}/messages?limit=60`)
      .then(async (res) => {
        if (!mounted) return;
        const decryptedList: DecryptedMessageItem[] = [];
        for (const m of res.messages) {
          decryptedList.push(await decryptMessageDTO(m));
        }
        if (!mounted) return;
        setMessages(decryptedList);
        setLoadingMessages(false);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'auto' }), 60);

        const maxSeq = res.messages[res.messages.length - 1]?.serverSeq ?? 0;
        if (maxSeq > 0) {
          apiFetch(`/api/conversations/${activeConvId}/read`, {
            method: 'POST',
            body: JSON.stringify({ seq: maxSeq }),
          }).catch(() => {});
          setConversations((prev) =>
            prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c))
          );
        }
      })
      .catch(() => setLoadingMessages(false));

    return () => {
      mounted = false;
    };
  }, [activeConvId, decryptMessageDTO, socket]);

  // Compute Signal 60-digit Safety Number for 1:1 info panel
  useEffect(() => {
    if (!showInfoPanel || !activeConv || activeConv.type !== 'DIRECT' || !user || !identityKeyPub) return;
    const peer = getPeerFromConv(activeConv, user.id);
    if (!peer) return;
    apiFetch<{ bundles: PublicPreKeyBundle[] }>(`/api/keys/user/${peer.id}/bundles?consume=false`)
      .then(async (res) => {
        const peerPub = res.bundles[0]?.identityKeyPub;
        if (peerPub) {
          setSafetyNumber(await computeSafetyNumber(identityKeyPub, peerPub));
        } else {
          setSafetyNumber(null);
        }
      })
      .catch(() => {});
  }, [showInfoPanel, activeConv, user, identityKeyPub]);

  // Secondary tab data loaders
  useEffect(() => {
    if (section === 'contacts') {
      apiFetch<{ contacts: typeof contacts }>('/api/users/contacts').then((r) => setContacts(r.contacts)).catch(() => {});
    } else if (section === 'calls') {
      apiFetch<{ calls: typeof calls }>('/api/calls/history').then((r) => setCalls(r.calls)).catch(() => {});
    } else if (section === 'notifications') {
      apiFetch<{ notifications: typeof notifications; unreadCount: number }>('/api/notifications')
        .then((r) => {
          setNotifications(r.notifications);
          setUnreadNotifCount(r.unreadCount);
        })
        .catch(() => {});
    } else if (section === 'search' && signalStore) {
      const idx = signalStore.getRaw<{ convId: string; msgId: string; text: string; createdAt: string }[]>('searchIndex') || [];
      setDecryptedIndex(
        idx.map((item) => {
          const conv = conversations.find((c) => c.id === item.convId);
          return {
            convId: item.convId,
            convTitle: conv && user ? getConvTitle(conv, user.id) : 'Encrypted Chat',
            text: item.text,
            createdAt: item.createdAt,
          };
        })
      );
    }
  }, [section, signalStore, conversations, user]);

  // Update browser tab title with unread count like WhatsApp Web
  useEffect(() => {
    const totalUnread = conversations.reduce((sum, c) => sum + (c.isMuted ? 0 : c.unreadCount), 0);
    document.title = totalUnread > 0 ? `(${totalUnread}) Bairiya` : 'Bairiya — End-to-End Encrypted Messaging';
  }, [conversations]);

  // Live user search
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setFoundUsers([]);
      return;
    }
    const t = setTimeout(() => {
      apiFetch<{ users: PublicUserDTO[] }>(`/api/users/search?q=${encodeURIComponent(q)}`)
        .then((r) => setFoundUsers(r.users))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Real-time Socket.IO event wiring
  useEffect(() => {
    if (!socket || !user) return;

    const onMessageNew = async (msg: MessageDTO) => {
      const dec = await decryptMessageDTO(msg);
      if (msg.conversationId === activeConvId) {
        setMessages((prev) => {
          const existingIdx = prev.findIndex((p) => p.id === dec.id || p.clientMessageId === dec.clientMessageId);
          if (existingIdx >= 0) {
            const next = [...prev];
            next[existingIdx] = dec;
            return next;
          }
          return [...prev, dec];
        });
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
        if (msg.senderId !== user.id) {
          socket.emit('message:delivered', { conversationId: msg.conversationId, messageId: msg.id });
          apiFetch(`/api/conversations/${msg.conversationId}/read`, {
            method: 'POST',
            body: JSON.stringify({ seq: msg.serverSeq }),
          }).catch(() => {});
          const targetConv = conversationsRef.current.find((c) => c.id === msg.conversationId);
          if (user.notifications.soundEnabled && !targetConv?.isMuted) {
            // Subtle pop when actively viewing the chat; full alert if tab is hidden/unfocused (like WhatsApp)
            void playMessageSound(undefined, !document.hidden && document.hasFocus());
          }
          if (document.hidden && user.notifications.desktopNotifications && 'Notification' in window && Notification.permission === 'granted') {
            new Notification('Bairiya', { body: 'New encrypted message', icon: '/bairiya-icon.svg' });
          }
        }
      } else if (msg.senderId !== user.id) {
        socket.emit('message:delivered', { conversationId: msg.conversationId, messageId: msg.id });
        const targetConv = conversationsRef.current.find((c) => c.id === msg.conversationId);
        if (user.notifications.soundEnabled && !targetConv?.isMuted) {
          void playMessageSound();
        }
        // Show non-sensitive notification
        if (user.notifications.desktopNotifications && 'Notification' in window && Notification.permission === 'granted') {
          new Notification('Bairiya', { body: 'New encrypted message', icon: '/bairiya-icon.svg' });
        }
      }

      setConversations((prev) =>
        prev
          .map((c) =>
            c.id === msg.conversationId
              ? {
                  ...c,
                  lastMessage: msg,
                  lastMessageAt: msg.createdAt,
                  lastDecryptedPreview: dec.decrypted?.text || (msg.messageType !== 'TEXT' ? `[${msg.messageType}]` : 'Encrypted message'),
                  unreadCount: msg.conversationId === activeConvId || msg.senderId === user.id ? c.unreadCount : c.unreadCount + 1,
                }
              : c
          )
          .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())
      );
    };

    const onTyping = (data: { conversationId: string; userId: string; username: string; isTyping: boolean }) => {
      if (data.userId === user.id) return;
      setTypingMap((prev) => {
        const list = new Set(prev[data.conversationId] || []);
        if (data.isTyping) list.add(data.username);
        else list.delete(data.username);
        return { ...prev, [data.conversationId]: Array.from(list) };
      });
    };

    const onPresence = (data: { userId: string; isOnline: boolean; lastSeenAt: string }) => {
      setConversations((prev) =>
        prev.map((c) => ({
          ...c,
          members: c.members.map((m) =>
            m.userId === data.userId
              ? { ...m, user: { ...m.user, isOnline: data.isOnline, lastSeenAt: data.lastSeenAt } }
              : m
          ),
        }))
      );
    };

    const onReaction = (data: { conversationId: string; messageId: string; reactions: { emoji: string; userId: string }[] }) => {
      if (data.conversationId !== activeConvId) return;
      setMessages((prev) => prev.map((m) => (m.id === data.messageId ? { ...m, reactions: data.reactions } : m)));
    };

    const onDeleted = (data: { conversationId: string; messageId: string; scope: string }) => {
      if (data.conversationId !== activeConvId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === data.messageId
            ? { ...m, isDeletedForAll: true, decrypted: { version: 1, type: m.messageType, text: 'This message was deleted.' } }
            : m
        )
      );
    };

    const onReceipt = (data: { conversationId: string; userId: string; status: 'DELIVERED' | 'READ'; upToSeq?: number; messageId?: string }) => {
      if (data.conversationId !== activeConvId) return;
      setMessages((prev) =>
        prev.map((m) => {
          const matches = data.messageId ? m.id === data.messageId : data.upToSeq ? m.serverSeq <= data.upToSeq : false;
          if (!matches) return m;
          const rest = m.receipts.filter((r) => r.userId !== data.userId);
          return { ...m, receipts: [...rest, { userId: data.userId, status: data.status, updatedAt: new Date().toISOString() }] };
        })
      );
    };

    const onConvCreated = () => {
      fetchConversations().catch(() => {});
    };

    const onGroupUpdated = () => {
      fetchConversations().catch(() => {});
    };

    const onIncomingCall = (call: IncomingCallEvent) => {
      setIncomingCall(call);
    };

    socket.on('message:new', onMessageNew);
    socket.on('typing:update', onTyping);
    socket.on('presence:update', onPresence);
    socket.on('message:reaction', onReaction);
    socket.on('message:deleted', onDeleted);
    socket.on('message:receipt', onReceipt);
    socket.on('conversation:created', onConvCreated);
    socket.on('group:updated', onGroupUpdated);
    socket.on('call:incoming', onIncomingCall);

    return () => {
      socket.off('message:new', onMessageNew);
      socket.off('typing:update', onTyping);
      socket.off('presence:update', onPresence);
      socket.off('message:reaction', onReaction);
      socket.off('message:deleted', onDeleted);
      socket.off('message:receipt', onReceipt);
      socket.off('conversation:created', onConvCreated);
      socket.off('group:updated', onGroupUpdated);
      socket.off('call:incoming', onIncomingCall);
    };
  }, [socket, user, activeConvId, decryptMessageDTO, fetchConversations]);

  // Helper: fetch peer bundles with 5-min in-memory cache so 1:1 messages encrypt in <2ms locally!
  const getPeerBundlesFast = useCallback(async (peerUserId: string, forceFresh = false): Promise<PublicPreKeyBundle[]> => {
    const cached = peerBundlesCacheRef.current.get(peerUserId);
    if (!forceFresh && cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000 && cached.bundles.length > 0) {
      return cached.bundles;
    }
    const { bundles } = await apiFetch<{ bundles: PublicPreKeyBundle[] }>(`/api/keys/user/${peerUserId}/bundles`);
    if (bundles.length > 0) {
      peerBundlesCacheRef.current.set(peerUserId, { bundles, fetchedAt: Date.now() });
    }
    return bundles;
  }, []);

  // Core E2EE Send Function (supports 1:1 Signal Protocol & Group Ratcheted Sender Keys + Optimistic UI!)
  const sendEncryptedPayload = useCallback(
    async (conv: ConversationItem, payload: DecryptedMessagePayload, attachmentIds?: string[], overrideReplyId?: string | null) => {
      if (!user || !deviceId || !signalStore) throw new Error('E2EE store not ready');

      const clientMessageId = crypto.randomUUID();

      // Optimistic bubble: appears on screen in <5ms (WhatsApp feel!)
      if (payload.type === 'TEXT' && conv.id === activeConvId) {
        const optimistic: DecryptedMessageItem = {
          id: `temp-${clientMessageId}`,
          clientMessageId,
          conversationId: conv.id,
          senderId: user.id,
          senderDeviceId: deviceId,
          messageType: 'TEXT',
          replyToId: overrideReplyId ?? replyTo?.id ?? null,
          forwardedFromId: null,
          isEdited: false,
          editedAt: null,
          isDeletedForAll: false,
          serverSeq: Number.MAX_SAFE_INTEGER,
          createdAt: new Date().toISOString(),
          expiresAt: null,
          envelopes: [],
          reactions: [],
          receipts: [],
          attachments: [],
          decrypted: payload,
        };
        setMessages((prev) => [...prev, optimistic]);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);
        setConversations((prev) =>
          prev
            .map((c) =>
              c.id === conv.id
                ? { ...c, lastMessageAt: optimistic.createdAt, lastDecryptedPreview: payload.text || '' }
                : c
            )
            .sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime())
        );
      }

      try {
        let envelopes;
        if (conv.type === 'DIRECT') {
          const peer = getPeerFromConv(conv, user.id);
          if (!peer) throw new Error('Recipient not found');
          const bundles = await getPeerBundlesFast(peer.id);
          if (bundles.length === 0) {
            throw new Error('Recipient has not registered E2EE device keys yet. Ask them to sign in once.');
          }
          envelopes = await encryptDirectMessage({
            store: signalStore,
            myUserId: user.id,
            myDeviceId: deviceId,
            peerBundles: bundles,
            payload,
          });
        } else {
          const memberIds = conv.members.map((m) => m.userId);
          const senderKey = await getOrCreateMySenderKey(signalStore, conv.id);
          const distributedFlag = `senderKeySent:${conv.id}:${senderKey.keyId}`;
          if (!signalStore.getRaw<boolean>(distributedFlag)) {
            // Distribute Sender Key to all members in parallel instead of slow serial loop!
            await Promise.all(
              memberIds
                .filter((memberId) => memberId !== user.id)
                .map(async (memberId) => {
                  try {
                    const bundles = await getPeerBundlesFast(memberId, true);
                    if (bundles.length > 0) {
                      const distPayload: DecryptedMessagePayload = {
                        version: 1,
                        type: 'SYSTEM',
                        senderKeyDist: {
                          groupId: conv.id,
                          keyId: senderKey.keyId,
                          chainKeyBase64: senderKey.chainKeyBase64,
                          iteration: senderKey.iteration,
                        },
                      };
                      const distEnvelopes = await encryptDirectMessage({
                        store: signalStore,
                        myUserId: user.id,
                        myDeviceId: deviceId,
                        peerBundles: bundles,
                        payload: distPayload,
                      });
                      await apiFetch(`/api/conversations/${conv.id}/messages`, {
                        method: 'POST',
                        body: JSON.stringify({
                          clientMessageId: crypto.randomUUID(),
                          conversationId: conv.id,
                          messageType: 'SYSTEM',
                          envelopes: distEnvelopes,
                        }),
                      });
                    }
                  } catch {
                    // continue sending to active peers
                  }
                })
            );
            await signalStore.setRaw(distributedFlag, true);
          }

          const result = await encryptGroupMessage({
            store: signalStore,
            groupId: conv.id,
            myUserId: user.id,
            myDeviceId: deviceId,
            memberIds,
            payload,
          });
          envelopes = result.envelopes;
        }

        const body = {
          clientMessageId,
          conversationId: conv.id,
          messageType: payload.type,
          replyToId: overrideReplyId ?? replyTo?.id ?? null,
          envelopes,
          attachmentIds,
          mentionedUserIds: payload.mentions,
        };

        if (socket?.connected) {
          await new Promise<void>((resolve, reject) => {
            socket.emit('message:send', body, (ack: { ok: boolean; message?: MessageDTO; error?: string }) => {
              if (ack?.ok) {
                if (ack.message) {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.clientMessageId === clientMessageId
                        ? { ...m, id: ack.message!.id, serverSeq: ack.message!.serverSeq, createdAt: ack.message!.createdAt }
                        : m
                    )
                  );
                }
                resolve();
              } else reject(new Error(ack?.error || 'Failed to send'));
            });
          });
        } else {
          await apiFetch(`/api/conversations/${conv.id}/messages`, {
            method: 'POST',
            body: JSON.stringify(body),
          });
        }
      } catch (err) {
        // Roll back optimistic bubble on failure so UI stays accurate
        setMessages((prev) => prev.filter((m) => m.id !== `temp-${clientMessageId}`));
        throw err;
      }
    },
    [user, deviceId, signalStore, socket, replyTo, activeConvId, getPeerBundlesFast]
  );

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeConv || !draft.trim() || !user || !deviceId || !signalStore) return;
    const text = draft.trim();
    setDraft('');

    try {
      if (editingMsg) {
        const updatedPayload: DecryptedMessagePayload = { version: 1, type: 'TEXT', text };
        const envelopes =
          activeConv.type === 'DIRECT'
            ? await (async () => {
                const peer = getPeerFromConv(activeConv, user.id);
                const { bundles } = await apiFetch<{ bundles: PublicPreKeyBundle[] }>(`/api/keys/user/${peer!.id}/bundles`);
                return encryptDirectMessage({ store: signalStore, myUserId: user.id, myDeviceId: deviceId, peerBundles: bundles, payload: updatedPayload });
              })()
            : [await createSelfEnvelope(signalStore, user.id, deviceId, updatedPayload)];
        await apiFetch(`/api/conversations/${activeConv.id}/messages/${editingMsg.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ envelopes }),
        });
        setMessages((prev) => prev.map((m) => (m.id === editingMsg.id ? { ...m, isEdited: true, decrypted: updatedPayload } : m)));
        setEditingMsg(null);
        return;
      }

      // Extract @mentions in groups
      const mentionedUserIds: string[] = [];
      if (activeConv.type === 'GROUP') {
        for (const mem of activeConv.members) {
          if (text.includes(`@${mem.user.username}`)) mentionedUserIds.push(mem.userId);
        }
      }

      await sendEncryptedPayload(activeConv, {
        version: 1,
        type: 'TEXT',
        text,
        ...(mentionedUserIds.length ? { mentions: mentionedUserIds } : {}),
      });
      setReplyTo(null);
      socket?.emit('typing:stop', { conversationId: activeConv.id });
    } catch (err) {
      setDraft(text);
      flash(err instanceof Error ? err.message : 'Message failed to send.');
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeConv || !socket) return;
    if (activeConv.type === 'GROUP') {
      const m = val.match(/@([a-z0-9_]*)$/i);
      setMentionQuery(m ? m[1].toLowerCase() : null);
    } else {
      setMentionQuery(null);
    }

    socket.emit('typing:start', { conversationId: activeConv.id });
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      socket.emit('typing:stop', { conversationId: activeConv.id });
    }, 1800);
  };

  // Encrypt file client-side with AES-256-GCM before uploading!
  const handleFileUpload = async (file: File, messageTypeOverride?: 'VOICE' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT') => {
    if (!activeConv) return;
    setShowAttachMenu(false);
    try {
      setUploadProgress(5);
      const rawBytes = await file.arrayBuffer();
      const { encryptedBytes, fileKeyBase64, ivBase64, ciphertextSha256Hex } = await encryptFileForUpload(rawBytes);

      const blob = new Blob([encryptedBytes.slice().buffer], { type: 'application/octet-stream' });
      const fd = new FormData();
      fd.append('conversationId', activeConv.id);
      fd.append('file', blob, `${crypto.randomUUID()}.enc`);

      const uploaded = await apiUploadWithProgress<{ attachment: { id: string; sizeBytes: number } }>(
        '/api/media/upload',
        fd,
        (pct) => setUploadProgress(Math.max(10, pct))
      );

      const type =
        messageTypeOverride ||
        (file.type.startsWith('image/')
          ? 'IMAGE'
          : file.type.startsWith('video/')
            ? 'VIDEO'
            : file.type.startsWith('audio/')
              ? 'AUDIO'
              : 'DOCUMENT');

      const attMeta: AttachmentMetaPayload = {
        id: uploaded.attachment.id,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        fileKey: fileKeyBase64,
        fileIv: ivBase64,
        ciphertextSha256: ciphertextSha256Hex,
      };

      await sendEncryptedPayload(
        activeConv,
        { version: 1, type, text: type === 'VOICE' ? 'Voice message' : file.name, attachments: [attMeta] },
        [uploaded.attachment.id]
      );
      flash('Encrypted attachment sent!');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadProgress(null);
    }
  };

  const downloadAndDecryptAttachment = async (att: AttachmentMetaPayload, previewInline = false) => {
    try {
      setDownloadProgress((p) => ({ ...p, [att.id]: 1 }));
      const encBuf = await apiDownloadWithProgress(`/api/media/${att.id}`, (pct) =>
        setDownloadProgress((p) => ({ ...p, [att.id]: pct }))
      );
      const plainBytes = await decryptDownloadedFile(encBuf, att.fileKey, att.fileIv, att.ciphertextSha256);
      const blob = new Blob([plainBytes.slice().buffer], { type: att.mimeType });
      const url = URL.createObjectURL(blob);
      if (previewInline) {
        setMediaUrls((prev) => ({ ...prev, [att.id]: url }));
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = att.fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      }
      flash('Verified SHA-256 & decrypted locally!');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Decryption failed.');
    } finally {
      setDownloadProgress((p) => {
        const next = { ...p };
        delete next[att.id];
        return next;
      });
    }
  };

  const toggleVoiceRecording = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const file = new File([blob], `voice-${Date.now()}.webm`, { type: 'audio/webm' });
        await handleFileUpload(file, 'VOICE');
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecording(true);
    } catch {
      flash('Microphone permission required to record voice notes.');
    }
  };

  const shareLocation = () => {
    setShowAttachMenu(false);
    if (!activeConv || !navigator.geolocation) {
      flash('Geolocation unavailable in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await sendEncryptedPayload(activeConv, {
          version: 1,
          type: 'LOCATION',
          text: 'Shared location',
          location: {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
          },
        });
      },
      () => flash('Location access denied.')
    );
  };

  const shareOwnContactCard = async () => {
    setShowAttachMenu(false);
    if (!activeConv || !user) return;
    await sendEncryptedPayload(activeConv, {
      version: 1,
      type: 'CONTACT',
      text: user.displayName,
      contact: {
        userId: user.id,
        uniqueCode: user.uniqueCode,
        displayName: user.displayName,
        username: user.username,
      },
    });
  };

  const startDirectChat = async (peerId: string) => {
    try {
      const res = await apiFetch<{ conversationId: string }>('/api/conversations/direct', {
        method: 'POST',
        body: JSON.stringify({ peerId }),
      });
      await fetchConversations();
      setActiveConvId(res.conversationId);
      setSection('chats');
      navigate(`/app/c/${res.conversationId}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Cannot start chat.');
    }
  };

  const createGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ conversation: { id: string } }>('/api/conversations/groups', {
        method: 'POST',
        body: JSON.stringify(newGroupForm),
      });
      setShowNewGroup(false);
      setNewGroupForm({ title: '', description: '', memberIds: [], onlyAdminsCanPost: false });
      await fetchConversations();
      setActiveConvId(res.conversation.id);
      navigate(`/app/c/${res.conversation.id}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Group creation failed.');
    }
  };

  const startCall = (callType: 'VOICE' | 'VIDEO') => {
    if (!activeConv || !socket || !user) return;
    const peer = getPeerFromConv(activeConv, user.id);
    socket.emit(
      'call:invite',
      {
        conversationId: activeConv.id,
        callType,
        targetUserId: peer?.id,
        isGroup: activeConv.type === 'GROUP',
      },
      (ack: { ok: boolean; callId?: string; error?: string }) => {
        if (!ack?.ok || !ack.callId) {
          flash(ack?.error || 'Could not start call.');
          return;
        }
        setActiveCall({
          callId: ack.callId,
          conversationId: activeConv.id,
          callType,
          isGroup: activeConv.type === 'GROUP',
          direction: 'outgoing',
          peerName: getConvTitle(activeConv, user.id),
          peerAvatar: getConvAvatar(activeConv, user.id),
          peerUserId: peer?.id,
        });
      }
    );
  };

  const toggleReaction = async (messageId: string, emoji: string) => {
    if (!activeConv) return;
    const res = await apiFetch<{ reactions: { emoji: string; userId: string }[] }>(
      `/api/conversations/${activeConv.id}/messages/${messageId}/reactions`,
      { method: 'POST', body: JSON.stringify({ emoji }) }
    );
    setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: res.reactions } : m)));
  };

  const deleteMessage = async (messageId: string, scope: 'me' | 'all') => {
    if (!activeConv) return;
    await apiFetch(`/api/conversations/${activeConv.id}/messages/${messageId}?scope=${scope}`, { method: 'DELETE' });
    if (scope === 'me') {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    }
  };

  const updatePref = async (patch: { isPinned?: boolean; isArchived?: boolean; isMuted?: boolean }) => {
    if (!activeConv) return;
    await apiFetch(`/api/conversations/${activeConv.id}/preferences`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    fetchConversations();
  };

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (filter === 'archived') return c.isArchived;
      if (c.isArchived) return false;
      if (filter === 'unread') return c.unreadCount > 0;
      if (filter === 'groups') return c.type === 'GROUP';
      return true;
    });
  }, [conversations, filter]);

  const mentionCandidates = useMemo(() => {
    if (!activeConv || activeConv.type !== 'GROUP' || mentionQuery === null) return [];
    return activeConv.members.filter((m) =>
      m.user.username.toLowerCase().includes(mentionQuery)
    );
  }, [activeConv, mentionQuery]);

  const sharedAttachments = useMemo(() => {
    const out: AttachmentMetaPayload[] = [];
    messages.forEach((m) => {
      m.decrypted?.attachments?.forEach((a) => out.push(a));
    });
    return out;
  }, [messages]);

  if (!user) return null;

  const peerInActive = activeConv && activeConv.type === 'DIRECT' ? getPeerFromConv(activeConv, user.id) : null;
  const activeTypers = activeConv ? typingMap[activeConv.id] || [] : [];

  return (
    <div className="h-[100dvh] flex overflow-hidden bg-[#f4f8f6] dark:bg-[#091014] text-slate-900 dark:text-slate-100">
      {/* Live Calling Overlay */}
      <CallOverlay
        socket={socket}
        myUserId={user.id}
        incomingCall={incomingCall}
        activeCall={activeCall}
        onAcceptIncoming={() => {
          if (!incomingCall) return;
          setActiveCall({
            callId: incomingCall.callId,
            conversationId: incomingCall.conversationId,
            callType: incomingCall.callType,
            isGroup: incomingCall.isGroup,
            direction: 'incoming',
            peerName: incomingCall.caller.displayName,
            peerAvatar: incomingCall.caller.avatarUrl,
            peerUserId: incomingCall.caller.id,
          });
          setIncomingCall(null);
        }}
        onRejectIncoming={() => {
          if (incomingCall && socket) {
            socket.emit('call:reject', { callId: incomingCall.callId, conversationId: incomingCall.conversationId });
          }
          setIncomingCall(null);
        }}
        onEndCall={() => setActiveCall(null)}
      />

      <QrModal
        open={qrModal.open}
        title={qrModal.title}
        subtitle={qrModal.subtitle}
        value={qrModal.value}
        onClose={() => setQrModal((q) => ({ ...q, open: false }))}
      />

      {toast && (
        <div className="fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-brand-600 text-white text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      {/* Desktop Left Icon Rail */}
      <aside className="hidden md:flex w-16 shrink-0 flex-col items-center justify-between py-4 bg-white dark:bg-[#0b1318] border-r border-slate-200/80 dark:border-white/5">
        <div className="flex flex-col items-center gap-4">
          <Link to="/app" title="Bairiya">
            <BairiyaLogo size={36} showText={false} />
          </Link>
          <div className="flex flex-col gap-1.5 pt-2">
            {(
              [
                ['chats', MessageSquare, 'Chats'],
                ['calls', Phone, 'Calls'],
                ['contacts', Users, 'Contacts'],
                ['search', Search, 'Search'],
                ['notifications', Bell, 'Alerts'],
              ] as const
            ).map(([id, Icon, label]) => (
              <button
                key={id}
                onClick={() => setSection(id)}
                title={label}
                className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition ${
                  section === id
                    ? 'bg-brand-600 text-white shadow-sm'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="w-5 h-5" />
                {id === 'notifications' && unreadNotifCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-rose-500" />
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col items-center gap-2">
          {isAppLockEnabled() && (
            <button
              onClick={triggerManualAppLock}
              className="w-10 h-10 rounded-xl text-brand-500 hover:bg-brand-500/10 flex items-center justify-center"
              title="Lock screen now"
            >
              <Lock className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={toggleTheme}
            className="w-10 h-10 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center"
            title="Toggle theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {(user.role === 'ADMIN' || user.role === 'MODERATOR') && (
            <Link
              to="/admin"
              className="w-10 h-10 rounded-xl text-amber-500 hover:bg-amber-500/10 flex items-center justify-center"
              title="Admin Panel"
            >
              <ShieldAlert className="w-5 h-5" />
            </Link>
          )}
          <Link
            to="/app/settings/profile"
            className="w-10 h-10 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5 flex items-center justify-center"
            title="Settings"
          >
            <Settings className="w-5 h-5" />
          </Link>
          <button
            onClick={() =>
              setQrModal({
                open: true,
                title: user.displayName,
                subtitle: `Share your Bairiya ID (@${user.username})`,
                value: `${user.uniqueCode}`,
              })
            }
            className="mt-1"
            title="Share QR Profile"
          >
            <Avatar name={user.displayName} src={user.avatarUrl} size="sm" online={isConnected} />
          </button>
        </div>
      </aside>

      {/* Sidebar Column (Chats / Calls / Contacts / Notifications / Search) */}
      <section
        className={`${
          activeConvId ? 'hidden md:flex' : 'flex'
        } w-full md:w-[320px] lg:w-[350px] shrink-0 flex-col bg-white dark:bg-[#0f181d] border-r border-slate-200/80 dark:border-white/5 pb-16 md:pb-0`}
      >
        <div className="px-4 py-3.5 border-b border-slate-200/80 dark:border-white/5 flex items-center justify-between">
          <div>
            <h2 className="font-bold text-lg capitalize">{section}</h2>
            <div className="text-[11px] flex items-center gap-1.5 text-slate-500">
              <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {isConnected ? 'E2EE Connected' : 'Reconnecting...'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowNewGroup(true)}
              className="p-2 rounded-xl bg-brand-600/10 text-brand-600 dark:text-brand-400 hover:bg-brand-600/20 transition"
              title="New Group"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              onClick={() =>
                setQrModal({
                  open: true,
                  title: user.displayName,
                  subtitle: `ID: ${user.uniqueCode}`,
                  value: user.uniqueCode,
                })
              }
              className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 text-slate-500"
              title="My QR Code"
            >
              <QrCode className="w-4 h-4" />
            </button>
          </div>
        </div>

        {section === 'chats' && (
          <>
            <div className="px-3 pt-2.5 pb-1 flex gap-1.5 overflow-x-auto">
              {(['all', 'unread', 'groups', 'archived'] as ChatFilter[]).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-3 py-1 rounded-full text-xs font-medium capitalize shrink-0 transition ${
                    filter === f
                      ? 'bg-brand-600 text-white'
                      : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
              {filteredConversations.length === 0 ? (
                <div className="text-center py-12 px-6 text-xs text-slate-500 space-y-3">
                  <Lock className="w-8 h-8 mx-auto text-brand-500/60" />
                  <p>No conversations here yet. Search a username or create a group to start chatting securely.</p>
                  <button
                    onClick={() => setSection('search')}
                    className="px-4 py-2 rounded-xl bg-brand-600 text-white font-semibold"
                  >
                    Find People
                  </button>
                </div>
              ) : (
                filteredConversations.map((c) => {
                  const title = getConvTitle(c, user.id);
                  const peer = c.type === 'DIRECT' ? getPeerFromConv(c, user.id) : null;
                  const typers = typingMap[c.id] || [];
                  const selected = c.id === activeConvId;
                  return (
                    <button
                      key={c.id}
                      onClick={() => {
                        setActiveConvId(c.id);
                        navigate(`/app/c/${c.id}`);
                      }}
                      className={`w-full flex items-center gap-3 p-2.5 rounded-2xl text-left transition ${
                        selected
                          ? 'bg-brand-500/12 dark:bg-brand-500/15 ring-1 ring-brand-500/30'
                          : 'hover:bg-slate-100 dark:hover:bg-white/5'
                      }`}
                    >
                      <Avatar name={title} src={getConvAvatar(c, user.id)} online={c.type === 'DIRECT' ? peer?.isOnline : undefined} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold truncate flex items-center gap-1">
                            {title}
                            {c.isPinned && <Pin className="w-3 h-3 text-brand-500 shrink-0" />}
                            {c.isMuted && <VolumeX className="w-3 h-3 text-slate-400 shrink-0" />}
                          </span>
                          <span className="text-[11px] text-slate-400 shrink-0">{formatRelativeTime(c.lastMessageAt)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {typers.length > 0
                              ? `${typers.join(', ')} typing...`
                              : c.lastDecryptedPreview || (c.lastMessage ? '🔒 Encrypted message' : c.type === 'GROUP' ? `${c.members.length} members` : 'Start encrypted chat')}
                          </span>
                          {c.unreadCount > 0 && (
                            <span className="px-1.5 min-w-[20px] h-5 rounded-full bg-brand-600 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                              {c.unreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {section === 'search' && (
          <div className="flex-1 flex flex-col overflow-hidden p-3 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                autoFocus
                placeholder="Search @username, BRY-ID, or messages..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 dark:bg-black/30 text-sm outline-none focus:ring-2 focus:ring-brand-500/40"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="flex-1 overflow-y-auto space-y-4">
              {foundUsers.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1.5">People</div>
                  <div className="space-y-1">
                    {foundUsers.map((u) => (
                      <div key={u.id} className="flex items-center justify-between gap-2 p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar name={u.displayName} src={u.avatarUrl} size="sm" online={u.isOnline} />
                          <div className="min-w-0">
                            <div className="text-sm font-medium truncate">{u.displayName}</div>
                            <div className="text-[11px] text-slate-500 font-mono truncate">@{u.username} · {u.uniqueCode}</div>
                          </div>
                        </div>
                        <button
                          onClick={() => startDirectChat(u.id)}
                          className="px-3 py-1.5 rounded-lg bg-brand-600 text-white text-xs font-medium shrink-0"
                        >
                          Chat
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {searchQuery.trim().length >= 2 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1 mb-1.5">
                    Local Decrypted Messages
                  </div>
                  <div className="space-y-1">
                    {decryptedIndex
                      .filter((i) => i.text.toLowerCase().includes(searchQuery.toLowerCase()))
                      .map((i, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            setActiveConvId(i.convId);
                            setSection('chats');
                            navigate(`/app/c/${i.convId}`);
                          }}
                          className="w-full text-left p-2.5 rounded-xl bg-slate-50 dark:bg-black/25 hover:bg-brand-500/10"
                        >
                          <div className="text-xs font-semibold">{i.convTitle}</div>
                          <div className="text-xs text-slate-500 truncate mt-0.5">{i.text}</div>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'contacts' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            <div className="flex gap-2 mb-2">
              <button
                onClick={async () => {
                  const id = prompt('Enter username or BRY-ID to add contact:');
                  if (!id) return;
                  try {
                    await apiFetch('/api/users/contacts', {
                      method: 'POST',
                      body: JSON.stringify(id.startsWith('BRY-') ? { uniqueCode: id } : { username: id }),
                    });
                    const r = await apiFetch<{ contacts: typeof contacts }>('/api/users/contacts');
                    setContacts(r.contacts);
                    flash('Contact added!');
                  } catch {
                    flash('User not found.');
                  }
                }}
                className="flex-1 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Contact
              </button>
              <button
                onClick={async () => {
                  const raw = prompt('With your permission, enter emails/phones separated by commas to find friends on Bairiya:');
                  if (!raw) return;
                  const res = await apiFetch<{ matched: PublicUserDTO[] }>('/api/users/contacts/sync', {
                    method: 'POST',
                    body: JSON.stringify({ identifiers: raw.split(',') }),
                  });
                  flash(`Matched ${res.matched.length} contact(s).`);
                  const r = await apiFetch<{ contacts: typeof contacts }>('/api/users/contacts');
                  setContacts(r.contacts);
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-white/15 text-xs font-medium"
              >
                Sync
              </button>
            </div>
            {contacts.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-2 p-2.5 rounded-2xl hover:bg-slate-100 dark:hover:bg-white/5">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar name={c.user.displayName} src={c.user.avatarUrl} size="sm" online={c.user.isOnline} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{c.user.displayName}</div>
                    <div className="text-xs text-slate-500 font-mono truncate">@{c.user.username}</div>
                  </div>
                </div>
                <button
                  onClick={() => startDirectChat(c.user.id)}
                  className="p-2 rounded-xl bg-brand-500/10 text-brand-500 hover:bg-brand-500/20"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}

        {section === 'calls' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {calls.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-10">No call history yet.</p>
            ) : (
              calls.map((cl) => (
                <div key={cl.id} className="flex items-center justify-between p-2.5 rounded-2xl hover:bg-slate-100 dark:hover:bg-white/5">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center ${cl.status === 'MISSED' ? 'bg-rose-500/10 text-rose-500' : 'bg-brand-500/10 text-brand-500'}`}>
                      {cl.callType === 'VIDEO' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                    </div>
                    <div>
                      <div className="text-sm font-medium">{cl.conversation.title || cl.initiator.displayName}</div>
                      <div className="text-[11px] text-slate-500">
                        {cl.status} {cl.durationSec > 0 ? `· ${cl.durationSec}s` : ''} · {formatRelativeTime(cl.startedAt)}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'notifications' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            <div className="flex justify-end">
              <button
                onClick={async () => {
                  await apiFetch('/api/notifications/read-all', { method: 'POST' });
                  setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                  setUnreadNotifCount(0);
                }}
                className="text-xs text-brand-500 hover:underline"
              >
                Mark all read
              </button>
            </div>
            {notifications.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-10">You are all caught up.</p>
            ) : (
              notifications.map((n) => (
                <button
                  key={n.id}
                  onClick={() => {
                    if (n.referenceId) {
                      setActiveConvId(n.referenceId);
                      setSection('chats');
                      navigate(`/app/c/${n.referenceId}`);
                    }
                  }}
                  className={`w-full text-left p-3 rounded-2xl border transition ${
                    n.isRead
                      ? 'border-transparent bg-slate-50 dark:bg-black/20'
                      : 'border-brand-500/30 bg-brand-500/10'
                  }`}
                >
                  <div className="text-xs font-semibold">{n.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{n.bodyPreview}</div>
                  <div className="text-[10px] text-slate-400 mt-1">{formatRelativeTime(n.createdAt)}</div>
                </button>
              ))
            )}
          </div>
        )}
      </section>

      {/* Center Active Conversation Stage */}
      <main className={`${activeConvId ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 relative`}>
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center chat-canvas-light dark:chat-canvas-dark">
            <BairiyaLogo size={56} showText={false} />
            <h2 className="text-2xl font-bold mt-5">Bairiya Encrypted Messenger</h2>
            <p className="text-sm text-slate-500 max-w-sm mt-2">
              Select a conversation or start a new chat. Every message is protected by end-to-end encryption using the Signal Protocol.
            </p>
            <div className="inline-flex items-center gap-2 mt-6 px-4 py-2 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-300 text-xs font-medium">
              <ShieldCheck className="w-4 h-4" /> Zero plaintext leaves your device
            </div>
            <MadeWithLove className="mt-8" />
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className="h-16 px-4 flex items-center justify-between bg-white dark:bg-[#0f181d] border-b border-slate-200/80 dark:border-white/5 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => {
                    setActiveConvId(null);
                    navigate('/app');
                  }}
                  className="md:hidden p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar
                  name={getConvTitle(activeConv, user.id)}
                  src={getConvAvatar(activeConv, user.id)}
                  online={activeConv.type === 'DIRECT' ? peerInActive?.isOnline : undefined}
                />
                <div className="min-w-0">
                  <h3 className="font-semibold text-sm truncate">{getConvTitle(activeConv, user.id)}</h3>
                  <div className="text-[11px] flex items-center gap-1.5 text-slate-500 dark:text-slate-400 truncate">
                    {activeTypers.length > 0 ? (
                      <span className="text-brand-500 font-medium">{activeTypers.join(', ')} typing...</span>
                    ) : activeConv.type === 'GROUP' ? (
                      <span>{activeConv.members.length} members · E2EE Sender Keys</span>
                    ) : peerInActive?.isOnline ? (
                      <span className="text-emerald-500">Online · E2EE</span>
                    ) : (
                      <span>
                        {peerInActive?.lastSeenAt ? `Last seen ${formatRelativeTime(peerInActive.lastSeenAt)}` : 'End-to-end encrypted'}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button onClick={() => startCall('VOICE')} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 text-slate-600 dark:text-slate-300" title="Voice call">
                  <Phone className="w-4 h-4" />
                </button>
                <button onClick={() => startCall('VIDEO')} className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5 text-slate-600 dark:text-slate-300" title="Video call">
                  <Video className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setShowInfoPanel((s) => !s)}
                  className={`p-2 rounded-xl transition ${showInfoPanel ? 'bg-brand-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-white/5 text-slate-600 dark:text-slate-300'}`}
                  title="Info & Security"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* Group Announcement Banner */}
            {activeConv.type === 'GROUP' && activeConv.announcement && (
              <div className="px-4 py-2 bg-brand-500/10 border-b border-brand-500/20 text-xs text-brand-700 dark:text-brand-300 flex items-center gap-2">
                <Megaphone className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{activeConv.announcement}</span>
              </div>
            )}

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 chat-canvas-light dark:chat-canvas-dark">
              <div className="flex justify-center mb-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] px-3 py-1 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                  <Lock className="w-3 h-3" /> Messages and files are end-to-end encrypted. No one outside this chat can read them.
                </span>
              </div>

              {loadingMessages ? (
                <div className="text-center text-xs text-slate-500 py-8">Decrypting conversation...</div>
              ) : (
                messages
                  .filter((m) => m.messageType !== 'SYSTEM')
                  .map((m) => {
                    const isMine = m.senderId === user.id;
                    const sender = activeConv.members.find((cm) => cm.userId === m.senderId)?.user;
                    const replyTarget = m.replyToId ? messages.find((x) => x.id === m.replyToId) : null;
                    const isRead = m.receipts.some((r) => r.userId !== user.id && r.status === 'READ');
                    const isDelivered = m.receipts.some((r) => r.userId !== user.id && r.status === 'DELIVERED');
                    const groupedReactions = m.reactions.reduce<Record<string, number>>((acc, r) => {
                      acc[r.emoji] = (acc[r.emoji] || 0) + 1;
                      return acc;
                    }, {});

                    return (
                      <div key={m.id} className={`group flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[82%] sm:max-w-[68%] flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`relative rounded-2xl px-3.5 py-2.5 shadow-sm text-sm ${
                              m.isDeletedForAll
                                ? 'italic bg-slate-200/70 dark:bg-white/5 text-slate-500'
                                : isMine
                                  ? 'bg-brand-600 text-white rounded-tr-sm'
                                  : 'bg-white dark:bg-[#17242b] text-slate-900 dark:text-slate-100 rounded-tl-sm'
                            }`}
                          >
                            {!isMine && activeConv.type === 'GROUP' && sender && (
                              <div className="text-[11px] font-semibold text-brand-500 mb-0.5">{sender.displayName}</div>
                            )}

                            {replyTarget && (
                              <div className={`mb-1.5 px-2.5 py-1 rounded-lg border-l-2 text-xs truncate ${isMine ? 'bg-black/15 border-white/60 text-brand-50' : 'bg-slate-100 dark:bg-black/25 border-brand-500 text-slate-500'}`}>
                                {replyTarget.decrypted?.text || '[Attachment]'}
                              </div>
                            )}

                            {/* Decrypted Content */}
                            {m.decrypted?.attachments && m.decrypted.attachments.length > 0 && (
                              <div className="space-y-2 mb-1.5">
                                {m.decrypted.attachments.map((att) => {
                                  const previewUrl = mediaUrls[att.id];
                                  const prog = downloadProgress[att.id];
                                  const isImage = att.mimeType.startsWith('image/');
                                  const isAudio = att.mimeType.startsWith('audio/');
                                  return (
                                    <div key={att.id} className={`rounded-xl p-2 ${isMine ? 'bg-black/15' : 'bg-slate-100 dark:bg-black/30'}`}>
                                      {previewUrl && isImage ? (
                                        <img src={previewUrl} alt={att.fileName} className="max-h-60 rounded-lg object-cover" />
                                      ) : previewUrl && isAudio ? (
                                        <audio src={previewUrl} controls className="w-56 h-8" />
                                      ) : (
                                        <div className="flex items-center gap-2.5 text-xs">
                                          <FileText className="w-5 h-5 shrink-0 opacity-80" />
                                          <div className="min-w-0 flex-1">
                                            <div className="font-medium truncate">{att.fileName}</div>
                                            <div className="opacity-70">{(att.sizeBytes / 1024).toFixed(1)} KB · Encrypted</div>
                                          </div>
                                          <button
                                            onClick={() => downloadAndDecryptAttachment(att, isImage || isAudio)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 ${isMine ? 'bg-white/20 hover:bg-white/30' : 'bg-brand-600 text-white'}`}
                                          >
                                            <Download className="w-3 h-3" /> {prog ? `${prog}%` : isImage || isAudio ? 'Decrypt' : 'Save'}
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {m.decrypted?.location && (
                              <a
                                href={`https://www.openstreetmap.org/?mlat=${m.decrypted.location.latitude}&mlon=${m.decrypted.location.longitude}#map=15/${m.decrypted.location.latitude}/${m.decrypted.location.longitude}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs underline mb-1"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                                {m.decrypted.location.latitude.toFixed(4)}, {m.decrypted.location.longitude.toFixed(4)}
                              </a>
                            )}

                            {m.decrypted?.contact && (
                              <div className={`p-2.5 rounded-xl flex items-center gap-2 text-xs ${isMine ? 'bg-black/15' : 'bg-slate-100 dark:bg-black/30'}`}>
                                <Contact className="w-5 h-5" />
                                <div>
                                  <div className="font-semibold">{m.decrypted.contact.displayName}</div>
                                  <div className="font-mono opacity-80">@{m.decrypted.contact.username} · {m.decrypted.contact.uniqueCode}</div>
                                </div>
                              </div>
                            )}

                            {m.decrypted?.text ? (
                              <p className="whitespace-pre-wrap break-words leading-relaxed">{m.decrypted.text}</p>
                            ) : m.decryptError ? (
                              <p className="text-xs italic opacity-75">🔒 {m.decryptError}</p>
                            ) : null}

                            <div className={`flex items-center justify-end gap-1 mt-1 text-[10px] ${isMine ? 'text-brand-100' : 'text-slate-400'}`}>
                              {m.isEdited && <span>edited</span>}
                              <span>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                              {isMine && !m.isDeletedForAll && (
                                m.id.startsWith('temp-') ? (
                                  <Clock className="w-3 h-3 opacity-80" />
                                ) : isRead ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-cyan-200" />
                                ) : isDelivered ? (
                                  <CheckCheck className="w-3.5 h-3.5" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )
                              )}
                            </div>

                            {/* Hover Actions */}
                            {!m.isDeletedForAll && (
                              <div
                                className={`hidden group-hover:flex items-center gap-0.5 absolute -top-7 ${
                                  isMine ? 'right-0' : 'left-0'
                                } bg-white dark:bg-[#1a2830] border border-slate-200 dark:border-white/10 rounded-full px-1.5 py-0.5 shadow-lg text-slate-600 dark:text-slate-300 z-10`}
                              >
                                {ALLOWED_REACTION_EMOJIS.slice(0, 4).map((em) => (
                                  <button key={em} onClick={() => toggleReaction(m.id, em)} className="p-1 text-xs hover:scale-125 transition">
                                    {em}
                                  </button>
                                ))}
                                <button onClick={() => setReplyTo(m)} className="p-1 hover:text-brand-500" title="Reply"><Reply className="w-3.5 h-3.5" /></button>
                                <button onClick={() => setForwardingMsg(m)} className="p-1 hover:text-brand-500" title="Forward"><Forward className="w-3.5 h-3.5" /></button>
                                {m.decrypted?.text && (
                                  <button onClick={() => { navigator.clipboard.writeText(m.decrypted!.text!); flash('Copied'); }} className="p-1 hover:text-brand-500" title="Copy">
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {isMine && m.decrypted?.text && (
                                  <button onClick={() => { setEditingMsg(m); setDraft(m.decrypted!.text!); }} className="p-1 hover:text-brand-500" title="Edit">
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button onClick={() => deleteMessage(m.id, isMine ? 'all' : 'me')} className="p-1 hover:text-rose-500" title="Delete">
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Reactions */}
                          {Object.keys(groupedReactions).length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1 px-1">
                              {Object.entries(groupedReactions).map(([emoji, count]) => (
                                <button
                                  key={emoji}
                                  onClick={() => toggleReaction(m.id, emoji)}
                                  className="px-2 py-0.5 rounded-full text-[11px] bg-white dark:bg-[#19262e] border border-slate-200 dark:border-white/10 shadow-sm"
                                >
                                  {emoji} {count}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer Area */}
            <div className="bg-white dark:bg-[#0f181d] border-t border-slate-200/80 dark:border-white/5 p-3 relative pb-20 md:pb-3">
              {uploadProgress !== null && (
                <div className="mb-2 h-1.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                  <div className="h-full bg-brand-500 transition-all" style={{ width: `${uploadProgress}%` }} />
                </div>
              )}

              {(replyTo || editingMsg) && (
                <div className="mb-2 px-3 py-1.5 rounded-xl bg-brand-500/10 text-xs flex items-center justify-between">
                  <span className="truncate">
                    {editingMsg ? 'Editing message: ' : 'Replying to: '}
                    <strong>{(editingMsg || replyTo)?.decrypted?.text || '[Attachment]'}</strong>
                  </span>
                  <button onClick={() => { setReplyTo(null); setEditingMsg(null); setDraft(''); }}>
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {mentionCandidates.length > 0 && (
                <div className="absolute bottom-full left-3 mb-2 w-60 rounded-2xl bg-white dark:bg-[#16222a] border border-slate-200 dark:border-white/10 shadow-xl p-1.5 z-20">
                  {mentionCandidates.map((mc) => (
                    <button
                      key={mc.userId}
                      onClick={() => {
                        setDraft((d) => d.replace(/@[a-z0-9_]*$/i, `@${mc.user.username} `));
                        setMentionQuery(null);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl hover:bg-brand-500/10 text-xs text-left"
                    >
                      <Avatar name={mc.user.displayName} size="xs" />
                      <span className="font-semibold">@{mc.user.username}</span>
                    </button>
                  ))}
                </div>
              )}

              {showEmojiPicker && (
                <div className="absolute bottom-full left-3 mb-2 rounded-2xl bg-white dark:bg-[#16222a] border border-slate-200 dark:border-white/10 shadow-xl p-2 grid grid-cols-6 gap-1 z-20">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      onClick={() => {
                        setDraft((d) => d + em);
                        setShowEmojiPicker(false);
                      }}
                      className="p-1.5 text-lg hover:bg-slate-100 dark:hover:bg-white/10 rounded-lg"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {showAttachMenu && (
                <div className="absolute bottom-full left-12 mb-2 w-52 rounded-2xl bg-white dark:bg-[#16222a] border border-slate-200 dark:border-white/10 shadow-xl p-1.5 space-y-1 z-20 text-xs">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    <Paperclip className="w-4 h-4 text-brand-500" /> Encrypted File / Media
                  </button>
                  <button
                    onClick={shareLocation}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    <MapPin className="w-4 h-4 text-emerald-500" /> Share Location
                  </button>
                  <button
                    onClick={shareOwnContactCard}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5"
                  >
                    <Contact className="w-4 h-4 text-cyan-500" /> Share My Contact Card
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                  e.target.value = '';
                }}
              />

              <form onSubmit={handleSendText} className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setShowEmojiPicker((s) => !s); setShowAttachMenu(false); }}
                  className="p-2.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5"
                >
                  <Smile className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAttachMenu((s) => !s); setShowEmojiPicker(false); }}
                  className="p-2.5 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5"
                >
                  <Paperclip className="w-5 h-5" />
                </button>
                <input
                  placeholder={activeConv.type === 'GROUP' && activeConv.onlyAdminsCanPost && activeConv.myRole === 'MEMBER' ? 'Only admins can message here' : 'Write an encrypted message...'}
                  disabled={activeConv.type === 'GROUP' && activeConv.onlyAdminsCanPost && activeConv.myRole === 'MEMBER'}
                  className="flex-1 px-4 py-2.5 rounded-2xl bg-slate-100 dark:bg-black/30 text-sm outline-none focus:ring-2 focus:ring-brand-500/40"
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                />
                {draft.trim() ? (
                  <button
                    type="submit"
                    className="p-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white shadow-sm transition"
                  >
                    <Send className="w-5 h-5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={toggleVoiceRecording}
                    className={`p-2.5 rounded-xl transition ${recording ? 'bg-rose-600 text-white animate-pulse' : 'bg-brand-600/10 text-brand-500 hover:bg-brand-600/20'}`}
                    title={recording ? 'Stop & send voice note' : 'Record voice note'}
                  >
                    {recording ? <Square className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </button>
                )}
              </form>
            </div>
          </>
        )}
      </main>

      {/* Right Info & Security Panel */}
      {showInfoPanel && activeConv && (
        <aside className="hidden lg:flex w-80 shrink-0 flex-col bg-white dark:bg-[#0f181d] border-l border-slate-200/80 dark:border-white/5 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-sm">{activeConv.type === 'GROUP' ? 'Group Info' : 'Contact & Security'}</h3>
            <button onClick={() => setShowInfoPanel(false)}><X className="w-4 h-4" /></button>
          </div>
          <div className="flex flex-col items-center text-center gap-2">
            <Avatar name={getConvTitle(activeConv, user.id)} src={getConvAvatar(activeConv, user.id)} size="xl" />
            <div className="font-bold">{getConvTitle(activeConv, user.id)}</div>
            {peerInActive && <div className="text-xs font-mono text-slate-500">@{peerInActive.username} · {peerInActive.uniqueCode}</div>}
            {activeConv.type === 'GROUP' && activeConv.description && (
              <p className="text-xs text-slate-500">{activeConv.description}</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <button onClick={() => updatePref({ isPinned: !activeConv.isPinned })} className="p-2 rounded-xl bg-slate-100 dark:bg-white/5 flex flex-col items-center gap-1">
              <Pin className="w-4 h-4 text-brand-500" /> {activeConv.isPinned ? 'Unpin' : 'Pin'}
            </button>
            <button onClick={() => updatePref({ isMuted: !activeConv.isMuted })} className="p-2 rounded-xl bg-slate-100 dark:bg-white/5 flex flex-col items-center gap-1">
              {activeConv.isMuted ? <Volume2 className="w-4 h-4 text-brand-500" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
              {activeConv.isMuted ? 'Unmute' : 'Mute'}
            </button>
            <button onClick={() => updatePref({ isArchived: !activeConv.isArchived })} className="p-2 rounded-xl bg-slate-100 dark:bg-white/5 flex flex-col items-center gap-1">
              <Archive className="w-4 h-4 text-slate-400" /> {activeConv.isArchived ? 'Restore' : 'Archive'}
            </button>
          </div>

          {activeConv.type === 'DIRECT' && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-2">
              <div className="text-xs font-semibold text-emerald-500 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" /> Safety Number
              </div>
              <p className="text-[11px] font-mono leading-relaxed text-slate-600 dark:text-slate-300">
                {safetyNumber || 'Peer has not uploaded a public Signal identity key yet.'}
              </p>
            </div>
          )}

          {activeConv.type === 'GROUP' && (
            <div className="space-y-3">
              {(activeConv.myRole === 'OWNER' || activeConv.myRole === 'ADMIN') && (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-black/25 space-y-2 text-xs">
                  <div className="font-semibold flex items-center gap-1.5"><Link2 className="w-3.5 h-3.5 text-brand-500" /> Invite Link</div>
                  {activeConv.inviteCode ? (
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 truncate font-mono text-[10px]">/join/{activeConv.inviteCode}</code>
                      <button
                        onClick={() =>
                          setQrModal({
                            open: true,
                            title: activeConv.title || 'Group Invite',
                            value: `${window.location.origin}/join/${activeConv.inviteCode}`,
                          })
                        }
                        className="p-1 text-brand-500"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="text-rose-400 text-[11px]">Link revoked</div>
                  )}
                  <div className="flex gap-1.5">
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/conversations/${activeConv.id}/invite/rotate`, { method: 'POST', body: JSON.stringify({ revoke: false }) });
                        fetchConversations();
                      }}
                      className="flex-1 py-1 rounded-lg bg-brand-600 text-white text-[11px] inline-flex items-center justify-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" /> Rotate
                    </button>
                    <button
                      onClick={async () => {
                        await apiFetch(`/api/conversations/${activeConv.id}/invite/rotate`, { method: 'POST', body: JSON.stringify({ revoke: true }) });
                        fetchConversations();
                      }}
                      className="flex-1 py-1 rounded-lg bg-rose-500/15 text-rose-500 text-[11px]"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              )}

              <div>
                <div className="text-xs font-semibold mb-2">Members ({activeConv.members.length})</div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {activeConv.members.map((m) => (
                    <div key={m.userId} className="flex items-center justify-between text-xs p-1.5 rounded-xl">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar name={m.user.displayName} size="xs" online={m.user.isOnline} />
                        <span className="truncate">{m.user.displayName}</span>
                      </div>
                      <span className="text-[10px] font-mono text-brand-500">{m.role}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Shared Encrypted Media Gallery */}
          <div>
            <div className="text-xs font-semibold mb-2">Shared Encrypted Media ({sharedAttachments.length})</div>
            {sharedAttachments.length === 0 ? (
              <p className="text-[11px] text-slate-400">No encrypted files shared yet.</p>
            ) : (
              <div className="space-y-1.5">
                {sharedAttachments.slice(0, 8).map((a) => (
                  <button
                    key={a.id}
                    onClick={() => downloadAndDecryptAttachment(a, false)}
                    className="w-full flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-black/25 text-xs hover:bg-brand-500/10"
                  >
                    <span className="truncate">{a.fileName}</span>
                    <Download className="w-3.5 h-3.5 text-brand-500 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-white/10 space-y-2 text-xs">
            {peerInActive && (
              <button
                onClick={async () => {
                  await apiFetch('/api/users/blocks', { method: 'POST', body: JSON.stringify({ userId: peerInActive.id }) });
                  flash('User blocked.');
                }}
                className="w-full py-2 rounded-xl text-rose-500 bg-rose-500/10 font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Ban className="w-3.5 h-3.5" /> Block User
              </button>
            )}
            <button
              onClick={async () => {
                const details = prompt('Report reason / metadata note (never sends plaintext messages):') || '';
                await apiFetch('/api/users/reports', {
                  method: 'POST',
                  body: JSON.stringify({
                    reportedUserId: peerInActive?.id,
                    reportedConversationId: activeConv.type === 'GROUP' ? activeConv.id : undefined,
                    reason: 'SPAM',
                    details,
                  }),
                });
                flash('Metadata report submitted to Trust & Safety.');
              }}
              className="w-full py-2 rounded-xl border border-slate-200 dark:border-white/10 text-slate-500 font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Flag className="w-3.5 h-3.5" /> Report Abuse
            </button>
          </div>
        </aside>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 h-16 bg-white/95 dark:bg-[#0b1318]/95 glass-panel border-t border-slate-200 dark:border-white/10 flex items-center justify-around z-30">
        {(
          [
            ['chats', MessageSquare, 'Chats'],
            ['calls', Phone, 'Calls'],
            ['contacts', Users, 'Contacts'],
            ['search', Search, 'Search'],
          ] as const
        ).map(([id, Icon, label]) => (
          <button
            key={id}
            onClick={() => {
              setActiveConvId(null);
              setSection(id);
            }}
            className={`flex flex-col items-center gap-0.5 text-[10px] font-medium ${
              section === id ? 'text-brand-500' : 'text-slate-400'
            }`}
          >
            <Icon className="w-5 h-5" />
            {label}
          </button>
        ))}
        <Link to="/app/settings/profile" className="flex flex-col items-center gap-0.5 text-[10px] font-medium text-slate-400">
          <Settings className="w-5 h-5" />
          Settings
        </Link>
      </nav>

      {/* New Group Modal */}
      {showNewGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={() => setShowNewGroup(false)}>
          <form
            onSubmit={createGroup}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111c22] border border-slate-200 dark:border-white/10 p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-lg font-bold">Create Encrypted Group</h3>
            <input
              required
              placeholder="Group name"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-sm outline-none"
              value={newGroupForm.title}
              onChange={(e) => setNewGroupForm({ ...newGroupForm, title: e.target.value })}
            />
            <textarea
              rows={2}
              placeholder="Group description (optional)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-sm outline-none resize-none"
              value={newGroupForm.description}
              onChange={(e) => setNewGroupForm({ ...newGroupForm, description: e.target.value })}
            />
            <div>
              <input
                placeholder="Search users to add..."
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-xs outline-none"
                value={newMemberQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setNewMemberQuery(val);
                  if (val.length >= 2) {
                    apiFetch<{ users: PublicUserDTO[] }>(`/api/users/search?q=${encodeURIComponent(val)}`).then((r) => setNewMemberResults(r.users));
                  }
                }}
              />
              {newMemberResults.length > 0 && (
                <div className="mt-2 max-h-32 overflow-y-auto space-y-1">
                  {newMemberResults.map((u) => {
                    const added = newGroupForm.memberIds.includes(u.id);
                    return (
                      <button
                        type="button"
                        key={u.id}
                        onClick={() =>
                          setNewGroupForm((f) => ({
                            ...f,
                            memberIds: added ? f.memberIds.filter((id) => id !== u.id) : [...f.memberIds, u.id],
                          }))
                        }
                        className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-xs ${added ? 'bg-brand-500/15 text-brand-500' : 'hover:bg-slate-100 dark:hover:bg-white/5'}`}
                      >
                        <span>{u.displayName} (@{u.username})</span>
                        {added && <UserCheck className="w-3.5 h-3.5" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-500 cursor-pointer">
              <input
                type="checkbox"
                checked={newGroupForm.onlyAdminsCanPost}
                onChange={(e) => setNewGroupForm({ ...newGroupForm, onlyAdminsCanPost: e.target.checked })}
                className="accent-brand-600"
              />
              Announcement mode (only admins/moderators can send)
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewGroup(false)} className="px-4 py-2 rounded-xl text-xs font-medium">Cancel</button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold">Create Group</button>
            </div>
          </form>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardingMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setForwardingMsg(null)}>
          <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#111c22] border border-slate-200 dark:border-white/10 p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold text-sm">Forward encrypted message to...</h3>
            <div className="max-h-64 overflow-y-auto space-y-1">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  onClick={async () => {
                    if (forwardingMsg.decrypted) {
                      await sendEncryptedPayload(c, { ...forwardingMsg.decrypted, forwardedLabel: 'Forwarded' });
                      flash('Forwarded securely!');
                    }
                    setForwardingMsg(null);
                  }}
                  className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-brand-500/10 text-sm text-left"
                >
                  <Avatar name={getConvTitle(c, user.id)} size="sm" />
                  <span className="truncate">{getConvTitle(c, user.id)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
