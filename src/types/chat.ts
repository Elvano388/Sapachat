export const LIMITS = {
  DISPLAY_NAME_MAX: 60,
  HANDLE_MIN: 3,
  HANDLE_MAX: 32,
  ABOUT_MAX: 140,
  CHAT_NAME_MAX: 80,
  CHAT_DESC_MAX: 200,
  MESSAGE_TEXT_MAX: 2000,
  MESSAGE_PREVIEW_MAX: 200,
  STATUS_TEXT_MAX: 300,
  LOCATION_LABEL_MAX: 140,
  MAX_PARTICIPANTS: 20,
  MAX_REACTIONS: 20,
  MAX_STARRED: 20,
  PHOTO_URL_MAX: 500,
  PHONE_MAX: 24,
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 128,
} as const;

export const HANDLE_REGEX = /^[a-z0-9_]+$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

export type TimestampValue = number | Date | { toDate?: () => Date; toMillis?: () => number } | null;

export type ChatType = 'direct' | 'group' | 'self';
export type MessageType = 'text' | 'voice' | 'location' | 'call' | 'system';
export type CallMode = 'video' | 'audio';
export type CallLogStatus = 'ringing' | 'answered' | 'missed' | 'rejected' | 'ended';
export type SidebarTab = 'chats' | 'status' | 'calls' | 'contacts' | 'profile';
export type ChatFilter = 'all' | 'unread' | 'groups' | 'archived';

export interface PublicUser {
  uid: string;
  displayName: string;
  handle: string;
  phone?: string;
  photoURL: string;
  about: string;
  isDiscoverable: boolean;
  profileLocked?: boolean;
  isVip?: boolean;
  updatedAt: number | null;
}

export interface AdminUserRow {
  uid: string;
  displayName: string;
  handle: string;
  phone: string;
  photoURL: string;
  about: string;
  profileLocked: boolean;
  isVip: boolean;
  isBlocked: boolean;
  isDiscoverable: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface AdminStorageStatus {
  mode: 'postgres' | 'file';
  persistent: boolean;
  databaseConfigured: boolean;
  lastError: string | null;
}

export interface AdminOverviewResponse {
  stats: {
    totalUsers: number;
    vipUsers: number;
    regularUsers: number;
    blockedUsers: number;
    totalChats: number;
    totalStatuses: number;
    pendingPayments?: number;
  };
  storage?: AdminStorageStatus;
  users: AdminUserRow[];
}

export interface AdminStatusResponse {
  configured: boolean;
  source: 'env' | 'claimed' | 'none';
  authenticated: boolean;
}

export interface TopUpSettings {
  qrImageURL: string;
  qrisPayload?: string;
  title: string;
  priceText: string;
  instructions: string;
  updatedAt: number | null;
}

export type PaymentRequestStatus = 'pending' | 'approved' | 'rejected';

export interface PaymentRequestDoc {
  id: string;
  uid: string;
  displayName: string;
  handle: string;
  phone: string;
  photoURL: string;
  amountText: string;
  note: string;
  proofImageURL: string;
  status: PaymentRequestStatus;
  adminNote: string;
  createdAt: number;
  updatedAt: number;
  reviewedAt: number | null;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  theme: 'light' | 'dark';
  readReceipts: boolean;
  createdAt: number | null;
  updatedAt: number | null;
}

export interface ChatDoc {
  id: string;
  type: ChatType;
  name: string;
  description: string;
  avatarURL: string;
  createdBy: string;
  participantIds: string[];
  lastMessageText: string;
  lastMessageSenderId: string;
  lastMessageType: MessageType;
  lastMessageId: string;
  createdAt: number | null;
  updatedAt: number | null;
}

export interface MemberPrefDoc {
  uid: string;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  lastReadAt: number | null;
  updatedAt: number | null;
}

export interface MessageDoc {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  type: MessageType;
  text: string;
  replyToId: string;
  replyToText: string;
  replyToSender: string;
  durationSec: number;
  audioURL?: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  edited: boolean;
  deleted: boolean;
  reactions: string[];
  starredBy: string[];
  createdAt: number | null;
  updatedAt: number | null;
}

export interface CallLogDoc {
  id: string;
  chatId: string;
  callerId: string;
  callerName: string;
  calleeId: string;
  calleeName: string;
  participantIds: string[];
  mode: CallMode;
  status: CallLogStatus;
  durationSec: number;
  createdAt: number | null;
  updatedAt: number | null;
}

export type StatusMediaType = 'text' | 'image' | 'video';

export interface StatusDoc {
  id: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string;
  text: string;
  bgColor: string;
  mediaType?: StatusMediaType;
  mediaURL?: string;
  mediaMime?: string;
  isPublic: boolean;
  createdAt: number | null;
  expiresAt: number | null;
}

export interface SavedContactDoc {
  id: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  matchedUser: PublicUser | null;
  createdAt: number;
  updatedAt: number;
}

export interface TypingState {
  uid: string;
  name: string;
  expiresAt: number;
}

export interface IncomingCallPayload {
  callId: string;
  chatId: string;
  mode: CallMode;
  fromUid: string;
  fromName: string;
  fromPhotoURL: string;
}

export type ActiveCallPhase =
  | 'idle'
  | 'calling'
  | 'ringing'
  | 'incoming'
  | 'connecting'
  | 'connected'
  | 'ended';

export interface ActiveCallState {
  phase: ActiveCallPhase;
  callId: string;
  chatId: string;
  mode: CallMode;
  direction: 'outgoing' | 'incoming';
  peerUid: string;
  peerName: string;
  peerPhotoURL: string;
  startedAt: number | null;
  durationSec: number;
  endReason?: string;
}

export interface PeerMediaState {
  audioMuted: boolean;
  videoOff: boolean;
  screenSharing: boolean;
}
