import { ApiError, apiRequest, setSessionToken } from './api';
import { clampString } from './format';
import {
  LIMITS,
  type CallLogDoc,
  type CallLogStatus,
  type CallMode,
  type ChatDoc,
  type MemberPrefDoc,
  type MessageDoc,
  type MessageType,
  type PublicUser,
  type SavedContactDoc,
  type StatusDoc,
} from '../types/chat';

export interface AuthResponse {
  user: PublicUser;
  theme: 'light' | 'dark';
  token: string;
}

export async function fetchSession(): Promise<AuthResponse | null> {
  try {
    const res = await apiRequest<AuthResponse>('/api/auth/me');
    setSessionToken(res.token);
    return res;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      setSessionToken(null);
      return null;
    }
    throw err;
  }
}

export async function createGuestSession(theme: 'light' | 'dark'): Promise<AuthResponse> {
  const res = await apiRequest<AuthResponse>('/api/auth/guest', {
    method: 'POST',
    body: JSON.stringify({ theme }),
  });
  setSessionToken(res.token);
  return res;
}

export async function registerAccount(params: {
  username: string;
  displayName: string;
  password: string;
  theme: 'light' | 'dark';
}): Promise<AuthResponse> {
  const res = await apiRequest<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  setSessionToken(res.token);
  return res;
}

export async function loginAccount(params: {
  username: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await apiRequest<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  setSessionToken(res.token);
  return res;
}

export async function logoutAccount(): Promise<void> {
  try {
    await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  } finally {
    setSessionToken(null);
  }
}

export async function fetchDirectory(): Promise<PublicUser[]> {
  const res = await apiRequest<{ users: PublicUser[] }>('/api/users');
  return res.users;
}

export async function updatePublicProfile(
  _uid: string,
  updates: {
    displayName: string;
    handle: string;
    phone?: string;
    about: string;
    isDiscoverable: boolean;
  }
): Promise<PublicUser> {
  const res = await apiRequest<{ user: PublicUser }>('/api/users/me', {
    method: 'PATCH',
    body: JSON.stringify({
      displayName: clampString(updates.displayName, LIMITS.DISPLAY_NAME_MAX) || 'Pengguna',
      handle: updates.handle,
      phone:
        typeof updates.phone === 'string'
          ? updates.phone.replace(/[^\d+\s-]/g, '').trim().slice(0, LIMITS.PHONE_MAX)
          : undefined,
      about: clampString(updates.about, LIMITS.ABOUT_MAX),
      isDiscoverable: updates.isDiscoverable,
    }),
  });
  return res.user;
}

export async function updateUserThemePref(_uid: string, theme: 'light' | 'dark'): Promise<void> {
  await apiRequest<{ theme: string }>('/api/users/me/theme', {
    method: 'PATCH',
    body: JSON.stringify({ theme }),
  });
}

export async function uploadAvatar(imageBase64: string): Promise<PublicUser> {
  const res = await apiRequest<{ user: PublicUser }>('/api/users/me/avatar', {
    method: 'POST',
    body: JSON.stringify({ imageBase64 }),
  });
  return res.user;
}

export async function removeAvatar(): Promise<PublicUser> {
  const res = await apiRequest<{ user: PublicUser }>('/api/users/me/avatar', {
    method: 'DELETE',
  });
  return res.user;
}

export async function fetchChats(): Promise<{
  chats: ChatDoc[];
  memberPrefs: Record<string, MemberPrefDoc>;
  peerLastReadAt?: Record<string, number>;
}> {
  return apiRequest<{
    chats: ChatDoc[];
    memberPrefs: Record<string, MemberPrefDoc>;
    peerLastReadAt?: Record<string, number>;
  }>('/api/chats');
}

export async function ensureSelfChat(_me: PublicUser): Promise<string> {
  const res = await apiRequest<{ chatId: string }>('/api/chats/self', { method: 'POST' });
  return res.chatId;
}

export async function ensureDirectChat(me: PublicUser, other: PublicUser): Promise<string> {
  if (me.uid === other.uid) {
    return ensureSelfChat(me);
  }
  const res = await apiRequest<{ chatId: string }>('/api/chats/direct', {
    method: 'POST',
    body: JSON.stringify({ targetUid: other.uid }),
  });
  return res.chatId;
}

export async function createGroupChat(
  _me: PublicUser,
  name: string,
  description: string,
  memberUids: string[]
): Promise<string> {
  const res = await apiRequest<{ chatId: string }>('/api/chats/group', {
    method: 'POST',
    body: JSON.stringify({
      name: clampString(name, LIMITS.CHAT_NAME_MAX) || 'Grup Baru',
      description: clampString(description, LIMITS.CHAT_DESC_MAX),
      memberUids: memberUids.slice(0, LIMITS.MAX_PARTICIPANTS),
    }),
  });
  return res.chatId;
}

export async function fetchMessages(chatId: string): Promise<MessageDoc[]> {
  const res = await apiRequest<{ messages: MessageDoc[] }>(
    `/api/chats/${encodeURIComponent(chatId)}/messages`
  );
  return res.messages;
}

export interface SendMessagePayload {
  type: MessageType;
  text: string;
  replyTo?: { id: string; text: string; sender: string } | null;
  durationSec?: number;
  locationLabel?: string;
  latitude?: number;
  longitude?: number;
}

export async function sendMessage(
  chatId: string,
  _me: PublicUser,
  payload: SendMessagePayload
): Promise<string> {
  const res = await apiRequest<{ messageId: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({
        type: payload.type,
        text: payload.text.trim().slice(0, LIMITS.MESSAGE_TEXT_MAX),
        replyTo: payload.replyTo || null,
        durationSec: payload.durationSec || 0,
        locationLabel: (payload.locationLabel || '').slice(0, LIMITS.LOCATION_LABEL_MAX),
        latitude: Number.isFinite(payload.latitude) ? Number(payload.latitude) : 0,
        longitude: Number.isFinite(payload.longitude) ? Number(payload.longitude) : 0,
      }),
    }
  );
  return res.messageId;
}

export async function sendVoiceMessage(
  chatId: string,
  audioBase64: string,
  durationSec: number
): Promise<string> {
  const res = await apiRequest<{ messageId: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/voice`,
    {
      method: 'POST',
      body: JSON.stringify({
        audioBase64,
        durationSec,
      }),
    }
  );
  return res.messageId;
}

export async function editMessage(chatId: string, messageId: string, newText: string): Promise<void> {
  const cleanText = newText.trim().slice(0, LIMITS.MESSAGE_TEXT_MAX);
  if (!cleanText) return;
  await apiRequest(
    `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'edit', text: cleanText }),
    }
  );
}

export async function deleteMessage(chatId: string, messageId: string): Promise<void> {
  await apiRequest(
    `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'delete' }),
    }
  );
}

export async function toggleReaction(
  chatId: string,
  message: MessageDoc,
  emoji: string,
  _uid: string
): Promise<void> {
  await apiRequest(
    `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(message.id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'react', emoji }),
    }
  );
}

export async function toggleStarMessage(
  chatId: string,
  message: MessageDoc,
  _uid: string
): Promise<void> {
  await apiRequest(
    `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(message.id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'star' }),
    }
  );
}

export async function upsertMemberPref(
  chatId: string,
  _uid: string,
  _current: MemberPrefDoc | undefined,
  updates: Partial<Pick<MemberPrefDoc, 'pinned' | 'archived' | 'muted'>> & { markRead?: boolean }
): Promise<MemberPrefDoc> {
  const res = await apiRequest<{ pref: MemberPrefDoc }>(
    `/api/chats/${encodeURIComponent(chatId)}/prefs`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
  return res.pref;
}

export async function fetchCallLogs(): Promise<CallLogDoc[]> {
  const res = await apiRequest<{ calls: CallLogDoc[] }>('/api/calls');
  return res.calls;
}

export async function createCallLog(params: {
  callId: string;
  chatId: string;
  caller: PublicUser;
  calleeId: string;
  calleeName: string;
  mode: CallMode;
}): Promise<void> {
  await apiRequest('/api/calls', {
    method: 'POST',
    body: JSON.stringify({
      callId: params.callId,
      chatId: params.chatId,
      calleeId: params.calleeId,
      calleeName: params.calleeName,
      mode: params.mode,
    }),
  });
}

export async function updateCallLog(
  callId: string,
  status: CallLogStatus,
  durationSec = 0
): Promise<void> {
  try {
    await apiRequest(`/api/calls/${encodeURIComponent(callId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, durationSec }),
    });
  } catch {
    // Ignore if already finalized by peer
  }
}

export async function fetchStatuses(): Promise<StatusDoc[]> {
  const res = await apiRequest<{ statuses: StatusDoc[] }>('/api/statuses');
  return res.statuses;
}

export async function createStatusUpdate(
  _me: PublicUser,
  text: string,
  bgColor: string
): Promise<string> {
  const res = await apiRequest<{ statusId: string }>('/api/statuses', {
    method: 'POST',
    body: JSON.stringify({
      text: clampString(text, LIMITS.STATUS_TEXT_MAX),
      bgColor,
    }),
  });
  return res.statusId;
}

export async function createMediaStatusUpdate(
  blob: Blob,
  mimeType: string,
  caption: string,
  bgColor: string
): Promise<string> {
  const params = new URLSearchParams();
  if (caption.trim()) {
    params.set('caption', clampString(caption, LIMITS.STATUS_TEXT_MAX));
  }
  if (bgColor) {
    params.set('bgColor', bgColor);
  }
  const cleanMime = mimeType.split(';')[0].trim().toLowerCase() || blob.type || 'application/octet-stream';
  const res = await apiRequest<{ statusId: string }>(
    `/api/statuses/media?${params.toString()}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': cleanMime,
      },
      body: blob,
    }
  );
  return res.statusId;
}

export async function deleteStatusUpdate(statusId: string): Promise<void> {
  await apiRequest(`/api/statuses/${encodeURIComponent(statusId)}`, {
    method: 'DELETE',
  });
}

export async function fetchSavedContacts(): Promise<SavedContactDoc[]> {
  const res = await apiRequest<{ contacts: SavedContactDoc[] }>('/api/contacts');
  return res.contacts;
}

export async function saveContact(name: string, phone: string): Promise<SavedContactDoc> {
  const res = await apiRequest<{ contact: SavedContactDoc }>('/api/contacts', {
    method: 'POST',
    body: JSON.stringify({
      name: clampString(name, LIMITS.DISPLAY_NAME_MAX),
      phone: phone.replace(/[^\d+\s-]/g, '').trim().slice(0, LIMITS.PHONE_MAX),
    }),
  });
  return res.contact;
}

export async function deleteSavedContact(contactId: string): Promise<void> {
  await apiRequest(`/api/contacts/${encodeURIComponent(contactId)}`, {
    method: 'DELETE',
  });
}
