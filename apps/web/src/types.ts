import type {
  ConversationType,
  DecryptedMessagePayload,
  MemberRole,
  MessageDTO,
  PublicUserDTO,
  UserRole,
} from '@bairiya/shared';

export interface AuthUser {
  id: string;
  uniqueCode: string;
  email: string;
  phone: string | null;
  username: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  role: UserRole;
  emailVerified: boolean;
  phoneVerified: boolean;
  onboardingComplete: boolean;
  twoFactorEnabled: boolean;
  privacy: {
    showLastSeen: 'EVERYONE' | 'CONTACTS' | 'NOBODY';
    showOnlineStatus: 'EVERYONE' | 'CONTACTS' | 'NOBODY';
    showProfilePhoto: 'EVERYONE' | 'CONTACTS' | 'NOBODY';
    readReceiptsEnabled: boolean;
    typingIndicatorsEnabled: boolean;
    allowDirectMessagesFrom: 'EVERYONE' | 'CONTACTS';
    allowGroupInvitesFrom: 'EVERYONE' | 'CONTACTS';
  };
  notifications: {
    pushEnabled: boolean;
    soundEnabled: boolean;
    showMessagePreview: boolean;
    callNotifications: boolean;
    groupMentionsOnly: boolean;
    desktopNotifications: boolean;
  };
  createdAt: string;
}

export interface ConversationMemberItem {
  userId: string;
  role: MemberRole;
  joinedAt: string;
  user: PublicUserDTO;
}

export interface ConversationItem {
  id: string;
  type: ConversationType;
  title: string | null;
  description: string | null;
  avatarUrl: string | null;
  announcement: string | null;
  onlyAdminsCanPost: boolean;
  inviteCode: string | null;
  inviteRevoked: boolean;
  lastMessageAt: string;
  messageSeq: number;
  unreadCount: number;
  myRole: MemberRole;
  isPinned: boolean;
  isArchived: boolean;
  isMuted: boolean;
  mutedUntil: string | null;
  members: ConversationMemberItem[];
  lastMessage: MessageDTO | null;
  lastDecryptedPreview?: string;
}

export interface DecryptedMessageItem extends MessageDTO {
  decrypted?: DecryptedMessagePayload | null;
  decryptError?: string;
}

export interface IncomingCallEvent {
  callId: string;
  conversationId: string;
  conversationTitle?: string | null;
  callType: 'VOICE' | 'VIDEO';
  isGroup: boolean;
  caller: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
  };
}
