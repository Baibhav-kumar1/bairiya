import { z } from 'zod';

// ========================
// Enums & Constants
// ========================

export const UserRole = z.enum(['USER', 'MODERATOR', 'ADMIN']);
export type UserRole = z.infer<typeof UserRole>;

export const ConversationType = z.enum(['DIRECT', 'GROUP']);
export type ConversationType = z.infer<typeof ConversationType>;

export const MemberRole = z.enum(['OWNER', 'ADMIN', 'MODERATOR', 'MEMBER']);
export type MemberRole = z.infer<typeof MemberRole>;

export const MessageType = z.enum([
  'TEXT',
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'VOICE',
  'DOCUMENT',
  'LOCATION',
  'CONTACT',
  'SYSTEM',
  'CALL',
]);
export type MessageType = z.infer<typeof MessageType>;

export const EnvelopeType = z.enum([
  'PREKEY',      // Signal X3DH PreKeyWhisperMessage (type 3)
  'WHISPER',     // Signal Double Ratchet WhisperMessage (type 1)
  'SENDER_KEY',  // Group AES-256-GCM ratcheted chain message
  'SYSTEM',      // Non-sensitive system event metadata (e.g., member joined)
]);
export type EnvelopeType = z.infer<typeof EnvelopeType>;

export const ReceiptStatus = z.enum(['DELIVERED', 'READ']);
export type ReceiptStatus = z.infer<typeof ReceiptStatus>;

export const CallType = z.enum(['VOICE', 'VIDEO']);
export type CallType = z.infer<typeof CallType>;

export const CallStatus = z.enum([
  'RINGING',
  'ACTIVE',
  'ENDED',
  'MISSED',
  'REJECTED',
  'FAILED',
]);
export type CallStatus = z.infer<typeof CallStatus>;

export const ReportStatus = z.enum(['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED']);
export type ReportStatus = z.infer<typeof ReportStatus>;

export const OtpPurpose = z.enum(['VERIFY_EMAIL', 'VERIFY_PHONE', 'LOGIN', 'RESET_PASSWORD']);
export type OtpPurpose = z.infer<typeof OtpPurpose>;

export const OtpChannel = z.enum(['EMAIL', 'PHONE']);
export type OtpChannel = z.infer<typeof OtpChannel>;

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB default cap
export const ALLOWED_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉', '👀', '✅'];

export const USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;
export const PHONE_REGEX = /^\+?[1-9]\d{6,14}$/;

const WEAK_PASSWORDS = new Set([
  'password123',
  'password1234',
  'qwerty12345',
  'admin123456',
  'letmein1234',
  'welcome1234',
  '1234567890a',
  'bairiya1234',
]);

export function isStrongPassword(v: string): boolean {
  return (
    v.length >= 10 &&
    /[A-Z]/.test(v) &&
    /[a-z]/.test(v) &&
    /\d/.test(v) &&
    !WEAK_PASSWORDS.has(v.toLowerCase())
  );
}

// ========================
// Validation Schemas
// ========================

export const registerSchema = z.object({
  email: z.string().email().max(254).transform((v) => v.toLowerCase().trim()),
  phone: z.string().regex(PHONE_REGEX, 'Enter a valid phone number in international format (e.g. +14155551234)').optional().or(z.literal('')),
  username: z.string().min(3).max(24).transform((v) => v.toLowerCase().trim()).refine((v) => USERNAME_REGEX.test(v), {
    message: 'Username must be 3-24 characters (lowercase letters, numbers, underscores)',
  }),
  displayName: z.string().min(1).max(60).trim(),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128)
    .refine(isStrongPassword, {
      message: 'Choose a stronger password with uppercase, lowercase, and a number (no common passwords).',
    }),
  deviceName: z.string().min(1).max(80).optional(),
  platform: z.string().max(40).optional(),
});

export const loginSchema = z.object({
  identifier: z.string().min(3).max(254).transform((v) => v.trim()),
  password: z.string().min(1).max(128),
  totpCode: z.string().length(6).regex(/^\d+$/).optional().or(z.literal('')),
  recoveryCode: z.string().min(6).max(32).optional().or(z.literal('')),
  deviceName: z.string().min(1).max(80).optional(),
  platform: z.string().max(40).optional(),
});

export const otpRequestSchema = z.object({
  target: z.string().min(3).max(254).transform((v) => v.trim()),
  channel: OtpChannel,
  purpose: OtpPurpose,
});

export const otpVerifySchema = z.object({
  target: z.string().min(3).max(254).transform((v) => v.trim()),
  channel: OtpChannel,
  purpose: OtpPurpose,
  code: z.string().length(6).regex(/^\d+$/),
});

export const passwordResetConfirmSchema = z.object({
  target: z.string().min(3).max(254).transform((v) => v.trim()),
  channel: OtpChannel,
  code: z.string().length(6).regex(/^\d+$/),
  newPassword: z
    .string()
    .min(10)
    .max(128)
    .refine(isStrongPassword, {
      message: 'Choose a stronger password with uppercase, lowercase, and a number (no common passwords).',
    }),
});

export const profileUpdateSchema = z.object({
  displayName: z.string().min(1).max(60).trim().optional(),
  bio: z.string().max(240).trim().optional(),
  username: z.string().min(3).max(24).transform((v) => v.toLowerCase().trim()).refine((v) => USERNAME_REGEX.test(v)).optional(),
  avatarUrl: z.string().max(500).optional().nullable(),
});

export const privacySettingsSchema = z.object({
  showLastSeen: z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']).optional(),
  showOnlineStatus: z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']).optional(),
  showProfilePhoto: z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']).optional(),
  readReceiptsEnabled: z.boolean().optional(),
  typingIndicatorsEnabled: z.boolean().optional(),
  allowDirectMessagesFrom: z.enum(['EVERYONE', 'CONTACTS']).optional(),
  allowGroupInvitesFrom: z.enum(['EVERYONE', 'CONTACTS']).optional(),
});

export const notificationSettingsSchema = z.object({
  pushEnabled: z.boolean().optional(),
  soundEnabled: z.boolean().optional(),
  showMessagePreview: z.boolean().optional(), // false by default for privacy
  callNotifications: z.boolean().optional(),
  groupMentionsOnly: z.boolean().optional(),
  desktopNotifications: z.boolean().optional(),
});

export const uploadPreKeyBundleSchema = z.object({
  deviceId: z.string().uuid(),
  registrationId: z.number().int().positive(),
  identityKeyPub: z.string().min(20).max(256), // Base64 public key only
  signedPreKey: z.object({
    keyId: z.number().int().positive(),
    publicKey: z.string().min(20).max(256),
    signature: z.string().min(20).max(512),
  }),
  oneTimePreKeys: z.array(
    z.object({
      keyId: z.number().int().positive(),
      publicKey: z.string().min(20).max(256),
    })
  ).min(1).max(200),
});

export const keyBackupSchema = z.object({
  ciphertext: z.string().min(16).max(500_000),
  salt: z.string().min(16).max(128),
  iv: z.string().min(12).max(64),
  version: z.number().int().min(1).default(1),
  kdfParams: z.object({
    algorithm: z.literal('PBKDF2-SHA256'),
    iterations: z.number().int().min(100_000).max(1_000_000),
  }),
});

export const envelopeInputSchema = z.object({
  recipientUserId: z.string().uuid(),
  recipientDeviceId: z.string().uuid().optional().nullable(),
  envelopeType: EnvelopeType,
  ciphertext: z.string().min(1).max(1_000_000),
  iv: z.string().max(128).optional().nullable(),
  headerJson: z.string().max(4096).optional().nullable(),
});

export const sendMessageSchema = z.object({
  clientMessageId: z.string().min(8).max(128),
  conversationId: z.string().uuid(),
  messageType: MessageType.default('TEXT'),
  replyToId: z.string().uuid().optional().nullable(),
  forwardedFromId: z.string().uuid().optional().nullable(),
  expiresInSeconds: z.number().int().min(0).max(60 * 60 * 24 * 30).optional().nullable(),
  envelopes: z.array(envelopeInputSchema).min(1).max(500),
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
  mentionedUserIds: z.array(z.string().uuid()).max(50).optional(),
});

export const createGroupSchema = z.object({
  title: z.string().min(1).max(80).trim(),
  description: z.string().max(400).trim().optional(),
  memberIds: z.array(z.string().uuid()).min(0).max(250),
  onlyAdminsCanPost: z.boolean().optional(),
});

export const updateGroupSchema = z.object({
  title: z.string().min(1).max(80).trim().optional(),
  description: z.string().max(400).trim().optional(),
  announcement: z.string().max(500).trim().optional().nullable(),
  avatarUrl: z.string().max(500).optional().nullable(),
  onlyAdminsCanPost: z.boolean().optional(),
});

export const reportSchema = z.object({
  reportedUserId: z.string().uuid().optional(),
  reportedConversationId: z.string().uuid().optional(),
  reason: z.enum(['SPAM', 'HARASSMENT', 'IMPERSONATION', 'SCAM', 'ILLEGAL_CONTENT', 'OTHER']),
  details: z.string().max(1000).trim().optional(),
});

// ========================
// Decrypted Payload Format
// ========================

export interface AttachmentMetaPayload {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  /** Base64 AES-256-GCM symmetric key used to encrypt the file BEFORE uploading */
  fileKey: string;
  /** Base64 12-byte GCM IV */
  fileIv: string;
  /** Base64 SHA-256 of ciphertext for integrity check */
  ciphertextSha256: string;
  thumbnailBase64?: string;
}

export interface LocationPayload {
  latitude: number;
  longitude: number;
  label?: string;
  accuracy?: number;
}

export interface ContactCardPayload {
  userId?: string;
  uniqueCode?: string;
  displayName: string;
  username?: string;
  phone?: string;
  email?: string;
}

export interface DecryptedMessagePayload {
  version: 1;
  type: MessageType;
  text?: string;
  attachments?: AttachmentMetaPayload[];
  location?: LocationPayload;
  contact?: ContactCardPayload;
  mentions?: string[];
  senderKeyDist?: {
    groupId: string;
    keyId: string;
    chainKeyBase64: string;
    iteration: number;
  };
  callEvent?: {
    callId: string;
    callType: CallType;
    status: CallStatus;
    durationSec?: number;
  };
  forwardedLabel?: string;
}

// ========================
// Socket.IO Event Payloads
// ========================

export interface PublicUserDTO {
  id: string;
  uniqueCode: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  role: UserRole;
  isOnline?: boolean;
  lastSeenAt?: string | null;
  isSuspended?: boolean;
}

export interface MessageEnvelopeDTO {
  id: string;
  recipientUserId: string;
  recipientDeviceId: string | null;
  envelopeType: EnvelopeType;
  ciphertext: string;
  iv: string | null;
  headerJson: string | null;
}

export interface MessageDTO {
  id: string;
  clientMessageId: string;
  conversationId: string;
  senderId: string;
  senderDeviceId: string | null;
  messageType: MessageType;
  replyToId: string | null;
  forwardedFromId: string | null;
  isEdited: boolean;
  editedAt: string | null;
  isDeletedForAll: boolean;
  serverSeq: number;
  createdAt: string;
  expiresAt: string | null;
  envelopes: MessageEnvelopeDTO[];
  reactions: { emoji: string; userId: string }[];
  receipts: { userId: string; status: ReceiptStatus; updatedAt: string }[];
  attachments: {
    id: string;
    sizeBytes: number;
    scanStatus: string;
    sha256Ciphertext: string;
  }[];
}
