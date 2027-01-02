import express, { type Request, type Response, type NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { pgStorage } from './dbStorage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(
  process.env.DATA_DIR ||
    process.env.RAILWAY_VOLUME_MOUNT_PATH ||
    path.join(__dirname, 'data')
);
const DATA_FILE = path.resolve(DATA_DIR, 'sapachat.json');
if (!DATA_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid DATA_DIR path');
}

const SESSION_COOKIE_NAME = 'sapachat_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_PAYLOAD_BYTES = 64 * 1024;
const HEARTBEAT_INTERVAL_MS = 25000;

const LIMITS = {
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
  PASSWORD_MIN: 6,
  PASSWORD_MAX: 128,
} as const;

const HANDLE_REGEX = /^[a-z0-9_]+$/;
const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

type ChatType = 'direct' | 'group' | 'self';
type MessageType = 'text' | 'voice' | 'location' | 'call' | 'system';
type CallMode = 'video' | 'audio';
type CallLogStatus = 'ringing' | 'answered' | 'missed' | 'rejected' | 'ended';

interface StoredUser {
  uid: string;
  username: string;
  passwordSalt: string;
  passwordHash: string;
  displayName: string;
  phone?: string;
  photoURL: string;
  about: string;
  isDiscoverable: boolean;
  profileLocked?: boolean;
  isVip?: boolean;
  isBlocked?: boolean;
  theme: 'light' | 'dark';
  createdAt: number;
  updatedAt: number;
}

interface StoredSession {
  tokenHash: string;
  uid: string;
  createdAt: number;
  expiresAt: number;
}

interface StoredChat {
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
  createdAt: number;
  updatedAt: number;
}

interface StoredMemberPref {
  chatId: string;
  uid: string;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  lastReadAt: number;
  updatedAt: number;
}

interface StoredMessage {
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
  createdAt: number;
  updatedAt: number;
}

interface StoredCallLog {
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
  createdAt: number;
  updatedAt: number;
}

interface StoredStatus {
  id: string;
  authorId: string;
  authorName: string;
  authorPhotoURL: string;
  text: string;
  bgColor: string;
  mediaType?: 'text' | 'image' | 'video';
  mediaURL?: string;
  mediaMime?: string;
  isPublic: boolean;
  createdAt: number;
  expiresAt: number;
}

interface StoredSavedContact {
  id: string;
  ownerUid: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  createdAt: number;
  updatedAt: number;
}

interface StoredAdminCredential {
  salt: string;
  hash: string;
  updatedAt: number;
}

interface StoredAdminSession {
  tokenHash: string;
  createdAt: number;
  expiresAt: number;
}

interface StoredTopUpSettings {
  qrFilename: string;
  qrisPayload?: string;
  title: string;
  priceText: string;
  instructions: string;
  updatedAt: number | null;
}

type StoredPaymentStatus = 'pending' | 'approved' | 'rejected';

interface StoredPaymentRequest {
  id: string;
  uid: string;
  amountText: string;
  note: string;
  proofFilename: string;
  status: StoredPaymentStatus;
  adminNote: string;
  createdAt: number;
  updatedAt: number;
  reviewedAt: number | null;
}

interface DataStore {
  users: StoredUser[];
  sessions: StoredSession[];
  chats: StoredChat[];
  memberPrefs: StoredMemberPref[];
  messages: StoredMessage[];
  calls: StoredCallLog[];
  statuses: StoredStatus[];
  savedContacts: StoredSavedContact[];
  adminCredential?: StoredAdminCredential | null;
  adminSessions?: StoredAdminSession[];
  topUpSettings?: StoredTopUpSettings;
  paymentRequests?: StoredPaymentRequest[];
}

const DEFAULT_TOPUP_SETTINGS: StoredTopUpSettings = {
  qrFilename: '',
  qrisPayload: '',
  title: 'Top Up Langganan VIP',
  priceText: '',
  instructions: 'Scan kode QR di atas untuk melakukan pembayaran, lalu konfirmasi kepada admin untuk mengaktifkan status VIP.',
  updatedAt: null,
};

function createEmptyStore(): DataStore {
  return {
    users: [],
    sessions: [],
    chats: [],
    memberPrefs: [],
    messages: [],
    calls: [],
    statuses: [],
    savedContacts: [],
    adminCredential: null,
    adminSessions: [],
    topUpSettings: { ...DEFAULT_TOPUP_SETTINGS },
    paymentRequests: [],
  };
}

function normalizeStore(parsed: Partial<DataStore>): DataStore {
  const now = Date.now();
  return {
    users: Array.isArray(parsed.users) ? parsed.users : [],
    sessions: Array.isArray(parsed.sessions)
      ? parsed.sessions.filter((s) => s && typeof s.expiresAt === 'number' && s.expiresAt > now)
      : [],
    chats: Array.isArray(parsed.chats) ? parsed.chats : [],
    memberPrefs: Array.isArray(parsed.memberPrefs) ? parsed.memberPrefs : [],
    messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    calls: Array.isArray(parsed.calls) ? parsed.calls : [],
    statuses: Array.isArray(parsed.statuses)
      ? parsed.statuses.filter((st) => st && typeof st.expiresAt === 'number' && st.expiresAt > now)
      : [],
    savedContacts: Array.isArray(parsed.savedContacts) ? parsed.savedContacts : [],
    adminCredential:
      parsed.adminCredential &&
      typeof parsed.adminCredential.salt === 'string' &&
      typeof parsed.adminCredential.hash === 'string'
        ? parsed.adminCredential
        : null,
    adminSessions: Array.isArray(parsed.adminSessions)
      ? parsed.adminSessions.filter(
          (s) => s && typeof s.tokenHash === 'string' && typeof s.expiresAt === 'number' && s.expiresAt > now
        )
      : [],
    topUpSettings: parsed.topUpSettings
      ? {
          qrFilename: typeof parsed.topUpSettings.qrFilename === 'string' ? parsed.topUpSettings.qrFilename : '',
          qrisPayload: typeof parsed.topUpSettings.qrisPayload === 'string' ? parsed.topUpSettings.qrisPayload.slice(0, 1000) : '',
          title:
            typeof parsed.topUpSettings.title === 'string' && parsed.topUpSettings.title.trim()
              ? parsed.topUpSettings.title
              : DEFAULT_TOPUP_SETTINGS.title,
          priceText: typeof parsed.topUpSettings.priceText === 'string' ? parsed.topUpSettings.priceText : '',
          instructions:
            typeof parsed.topUpSettings.instructions === 'string'
              ? parsed.topUpSettings.instructions
              : DEFAULT_TOPUP_SETTINGS.instructions,
          updatedAt: typeof parsed.topUpSettings.updatedAt === 'number' ? parsed.topUpSettings.updatedAt : null,
        }
      : { ...DEFAULT_TOPUP_SETTINGS },
    paymentRequests: Array.isArray(parsed.paymentRequests)
      ? parsed.paymentRequests.filter(
          (p): p is StoredPaymentRequest =>
            Boolean(p) &&
            typeof p.id === 'string' &&
            typeof p.uid === 'string' &&
            (p.status === 'pending' || p.status === 'approved' || p.status === 'rejected')
        )
      : [],
  };
}

function loadStore(): DataStore {
  if (pgStorage.isEnabled()) {
    return createEmptyStore();
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      return createEmptyStore();
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DataStore>;
    return normalizeStore(parsed);
  } catch (err) {
    console.error('Failed to load store, starting fresh:', err);
    return createEmptyStore();
  }
}

const store: DataStore = loadStore();

let saveTimer: NodeJS.Timeout | null = null;
function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (pgStorage.isReady()) {
    try {
      void pgStorage.queueStoreSave(JSON.stringify(store));
    } catch (err) {
      console.error('Failed to serialize store for PostgreSQL:', err);
    }
    return;
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpFile = path.resolve(DATA_DIR, `.sapachat.${process.pid}.tmp`);
    if (!tmpFile.startsWith(DATA_DIR + path.sep)) return;
    fs.writeFileSync(tmpFile, JSON.stringify(store), 'utf8');
    fs.renameSync(tmpFile, DATA_FILE);
  } catch (err) {
    console.error('Failed to persist store:', err);
  }
}

async function flushSaveAsync(): Promise<void> {
  flushSave();
  if (pgStorage.isReady()) {
    await pgStorage.flushPendingSaves();
  }
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSave();
  }, 150);
}

// Status media storage helpers (strictly confined inside data/statuses/)
const STATUS_MEDIA_DIR = path.resolve(DATA_DIR, 'statuses');
if (!STATUS_MEDIA_DIR.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid STATUS_MEDIA_DIR path');
}
const STATUS_MEDIA_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|png|webp|mp4|webm|mov)$/;
const MAX_STATUS_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_STATUS_VIDEO_BYTES = 15 * 1024 * 1024;
const STATUS_MEDIA_EXT_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function detectStatusMedia(
  buf: Buffer
): { mediaType: 'image' | 'video'; ext: 'jpg' | 'png' | 'webp' | 'mp4' | 'webm' | 'mov'; mime: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mediaType: 'image', ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mediaType: 'image', ext: 'png', mime: 'image/png' };
  }
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mediaType: 'image', ext: 'webp', mime: 'image/webp' };
  }
  // WebM / Matroska EBML header
  if (
    buf.length >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) {
    return { mediaType: 'video', ext: 'webm', mime: 'video/webm' };
  }
  // ISO BMFF (MP4 / QuickTime MOV): 'ftyp' box at offset 4
  if (buf.length >= 12 && buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12);
    if (brand === 'qt  ') {
      return { mediaType: 'video', ext: 'mov', mime: 'video/quicktime' };
    }
    return { mediaType: 'video', ext: 'mp4', mime: 'video/mp4' };
  }
  return null;
}

function removeStatusMediaFile(mediaURL?: string) {
  if (!mediaURL || !mediaURL.startsWith('/api/statuses/media/')) return;
  const filename = path.basename(mediaURL);
  if (!STATUS_MEDIA_FILE_REGEX.test(filename)) return;
  if (pgStorage.isReady()) {
    void pgStorage.deleteMedia('statuses', filename);
    return;
  }
  const targetPath = path.resolve(STATUS_MEDIA_DIR, filename);
  if (!targetPath.startsWith(STATUS_MEDIA_DIR + path.sep)) return;
  try {
    if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
  } catch {
    // ignore cleanup error
  }
}

// Clean up expired sessions/statuses periodically
setInterval(() => {
  const now = Date.now();
  const prevSessions = store.sessions.length;
  const prevStatuses = store.statuses.length;
  store.sessions = store.sessions.filter((s) => s.expiresAt > now);
  const keptStatuses: StoredStatus[] = [];
  for (const s of store.statuses) {
    if (s.expiresAt > now) {
      keptStatuses.push(s);
    } else {
      removeStatusMediaFile(s.mediaURL);
    }
  }
  store.statuses = keptStatuses;
  if (store.sessions.length !== prevSessions || store.statuses.length !== prevStatuses) {
    scheduleSave();
  }
}, 10 * 60 * 1000).unref();

// ------------------------------------------------------------------
// Security & Validation Helpers
// ------------------------------------------------------------------
function isValidId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value);
}

function isSafeString(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.length <= maxLen;
}

function clampString(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function makeSafeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase().replace(/^@+/, '');
}

function hashPassword(password: string, saltHex: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, saltHex, 64, (err, derived) => {
      if (err) reject(err);
      else resolve(derived.toString('hex'));
    });
  });
}

async function verifyPassword(password: string, saltHex: string, storedHashHex: string): Promise<boolean> {
  const derivedHex = await hashPassword(password, saltHex);
  const a = Buffer.from(derivedHex, 'hex');
  const b = Buffer.from(storedHashHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function normalizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0') && digits.length >= 9) {
    return `62${digits.slice(1)}`;
  }
  return digits;
}

function serializeSavedContact(c: StoredSavedContact) {
  const matched =
    store.users.find(
      (u) =>
        u.uid !== c.ownerUid &&
        !u.isBlocked &&
        u.isDiscoverable &&
        u.phone &&
        normalizePhone(u.phone) === c.normalizedPhone
    ) || null;
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    normalizedPhone: c.normalizedPhone,
    matchedUser: matched ? toPublicUser(matched) : null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function isUserProfileComplete(u: { displayName?: string; phone?: string }): boolean {
  const nameOk = (u.displayName || '').trim().length >= 2;
  const phoneDigits = (u.phone || '').replace(/\D/g, '');
  return nameOk && phoneDigits.length >= 8;
}

function toPublicUser(u: StoredUser) {
  return {
    uid: u.uid,
    displayName: u.displayName,
    handle: u.username,
    phone: u.phone || '',
    photoURL: u.photoURL,
    about: u.about,
    isDiscoverable: u.isDiscoverable,
    profileLocked: Boolean(u.profileLocked || isUserProfileComplete(u)),
    isVip: Boolean(u.isVip),
    updatedAt: u.updatedAt,
  };
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractRawTokenFromHeaders(headers: http.IncomingHttpHeaders): string | null {
  const authHeader = headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 20 && token.length <= 200) return token;
  }
  const cookies = parseCookies(headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.length >= 20 && cookieToken.length <= 200) {
    return cookieToken;
  }
  return null;
}

function getUserByToken(rawToken: string | null): StoredUser | null {
  if (!rawToken) return null;
  const hash = hashToken(rawToken);
  const now = Date.now();
  const session = store.sessions.find((s) => s.tokenHash === hash && s.expiresAt > now);
  if (!session) return null;
  return store.users.find((u) => u.uid === session.uid) || null;
}

function createSession(uid: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  store.sessions.push({
    tokenHash: hashToken(rawToken),
    uid,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  scheduleSave();
  return rawToken;
}

function revokeSession(rawToken: string | null) {
  if (!rawToken) return;
  const hash = hashToken(rawToken);
  store.sessions = store.sessions.filter((s) => s.tokenHash !== hash);
  scheduleSave();
}

function setSessionCookie(res: Response, rawToken: string) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`
  );
}

function clearSessionCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
  );
}

function isAllowedOriginOrHeader(req: Request): boolean {
  // Custom header blocks cross-site HTML form submissions
  if (req.headers['x-requested-with'] === 'sapachat') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
    const expectedHost = forwardedHost || req.headers.host || '';
    return expectedHost !== '' && parsed.host === expectedHost;
  } catch {
    return false;
  }
}

// Simple per-IP rate limiter for auth endpoints
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(req: Request, res: Response, next: NextFunction) {
  const ip =
    ((req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim()) ||
    req.socket.remoteAddress ||
    'unknown';
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (entry.count >= 25) {
    res.status(429).json({ error: 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.' });
    return;
  }
  entry.count += 1;
  next();
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  rawToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractRawTokenFromHeaders(req.headers);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
    return;
  }
  if (user.isBlocked) {
    res.status(403).json({ error: 'Akun Anda sedang diblokir oleh admin.' });
    return;
  }
  const method = req.method.toUpperCase();
  const usedBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (
    !usedBearer &&
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    !isAllowedOriginOrHeader(req)
  ) {
    res.status(403).json({ error: 'Permintaan lintas situs ditolak.' });
    return;
  }
  req.user = user;
  req.rawToken = token;
  next();
}

// ------------------------------------------------------------------
// WebSocket Server (Presence, Typing, WebRTC Signaling, Live Sync)
// ------------------------------------------------------------------
interface RegisteredClient {
  ws: WebSocket;
  uid: string;
  displayName: string;
  isAlive: boolean;
}

const clientsByUid = new Map<string, Set<RegisteredClient>>();
const clientMeta = new WeakMap<WebSocket, RegisteredClient>();

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sendToUid(uid: string, payload: Record<string, unknown>, exclude?: WebSocket): number {
  const set = clientsByUid.get(uid);
  if (!set || set.size === 0) return 0;
  let delivered = 0;
  for (const client of set) {
    if (exclude && client.ws === exclude) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      sendJson(client.ws, payload);
      delivered += 1;
    }
  }
  return delivered;
}

function broadcastAll(payload: Record<string, unknown>) {
  const message = JSON.stringify(payload);
  for (const set of clientsByUid.values()) {
    for (const client of set) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(message);
      }
    }
  }
}

function broadcastToUids(uids: string[], payload: Record<string, unknown>) {
  const unique = new Set(uids);
  for (const uid of unique) {
    sendToUid(uid, payload);
  }
}

function broadcastPresence() {
  broadcastAll({
    type: 'presence:snapshot',
    onlineUids: Array.from(clientsByUid.keys()),
  });
}

function registerSocketUser(ws: WebSocket, user: StoredUser) {
  const existing = clientMeta.get(ws);
  if (existing) {
    const oldSet = clientsByUid.get(existing.uid);
    if (oldSet) {
      oldSet.delete(existing);
      if (oldSet.size === 0) clientsByUid.delete(existing.uid);
    }
  }
  const record: RegisteredClient = {
    ws,
    uid: user.uid,
    displayName: user.displayName || user.username,
    isAlive: true,
  };
  clientMeta.set(ws, record);
  if (!clientsByUid.has(user.uid)) {
    clientsByUid.set(user.uid, new Set());
  }
  clientsByUid.get(user.uid)!.add(record);
  sendJson(ws, { type: 'registered', uid: user.uid });
  broadcastPresence();
}

function unregisterClient(ws: WebSocket) {
  const meta = clientMeta.get(ws);
  if (!meta) return;
  const set = clientsByUid.get(meta.uid);
  if (set) {
    set.delete(meta);
    if (set.size === 0) {
      clientsByUid.delete(meta.uid);
    }
  }
  clientMeta.delete(ws);
  broadcastPresence();
}

function setupWebSocketServer(server: http.Server) {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  wss.on('connection', (ws, req) => {
    // Auto-authenticate if session cookie is present on upgrade
    const cookieUser = getUserByToken(extractRawTokenFromHeaders(req.headers));
    if (cookieUser) {
      registerSocketUser(ws, cookieUser);
    }

    ws.on('pong', () => {
      const meta = clientMeta.get(ws);
      if (meta) meta.isAlive = true;
    });

    ws.on('message', (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (!data || typeof data.type !== 'string') return;

      if (data.type === 'register') {
        const token = typeof data.token === 'string' ? data.token : null;
        const authedUser =
          getUserByToken(token) ||
          getUserByToken(extractRawTokenFromHeaders(req.headers));
        if (!authedUser) {
          sendJson(ws, { type: 'error', message: 'Unauthorized' });
          return;
        }
        registerSocketUser(ws, authedUser);
        return;
      }

      const sender = clientMeta.get(ws);
      if (!sender) {
        sendJson(ws, { type: 'error', message: 'Not authenticated' });
        return;
      }

      // Refresh sender display name in case profile changed
      const latestUser = store.users.find((u) => u.uid === sender.uid);
      if (latestUser) {
        sender.displayName = latestUser.displayName;
      }

      switch (data.type) {
        case 'ping': {
          sendJson(ws, { type: 'pong', ts: Date.now() });
          break;
        }

        case 'typing': {
          const chatId = data.chatId;
          const targetUids = data.targetUids;
          const isTyping = Boolean(data.isTyping);
          if (!isValidId(chatId) || !Array.isArray(targetUids)) return;
          const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(sender.uid));
          if (!chat) return;
          const limited = targetUids
            .slice(0, LIMITS.MAX_PARTICIPANTS)
            .filter((t): t is string => isValidId(t) && chat.participantIds.includes(t));
          for (const targetUid of limited) {
            if (targetUid === sender.uid) continue;
            sendToUid(targetUid, {
              type: 'typing',
              chatId,
              fromUid: sender.uid,
              fromName: sender.displayName,
              isTyping,
            });
          }
          break;
        }

        case 'call:invite': {
          const { callId, chatId, mode, targetUid, fromPhotoURL } = data;
          if (
            !isValidId(callId) ||
            !isValidId(chatId) ||
            !isValidId(targetUid) ||
            (mode !== 'video' && mode !== 'audio')
          ) {
            return;
          }
          if (targetUid === sender.uid) return;
          const latestCaller = store.users.find((u) => u.uid === sender.uid);
          if (!latestCaller?.isVip) {
            sendJson(ws, {
              type: 'call:vip-required',
              callId,
              error: 'Fitur panggilan suara dan video khusus pengguna VIP.',
            });
            return;
          }
          const latestTarget = store.users.find((u) => u.uid === targetUid);
          if (!latestTarget?.isVip) {
            sendJson(ws, {
              type: 'call:vip-required',
              callId,
              error: 'Panggilan hanya bisa dilakukan sesama pengguna VIP.',
            });
            return;
          }
          const chat = store.chats.find(
            (c) => c.id === chatId && c.participantIds.includes(sender.uid) && c.participantIds.includes(targetUid)
          );
          if (!chat) return;
          const delivered = sendToUid(targetUid, {
            type: 'call:invite',
            callId,
            chatId,
            mode,
            fromUid: sender.uid,
            fromName: sender.displayName,
            fromPhotoURL: isSafeString(fromPhotoURL, LIMITS.PHOTO_URL_MAX) ? fromPhotoURL : '',
          });
          if (delivered === 0) {
            sendJson(ws, { type: 'call:offline', callId, targetUid });
          }
          break;
        }

        case 'call:ringing': {
          const { callId, targetUid } = data;
          if (!isValidId(callId) || !isValidId(targetUid)) return;
          sendToUid(targetUid, {
            type: 'call:ringing',
            callId,
            fromUid: sender.uid,
          });
          break;
        }

        case 'call:accept': {
          const { callId, targetUid } = data;
          if (!isValidId(callId) || !isValidId(targetUid)) return;
          const latestAcceptor = store.users.find((u) => u.uid === sender.uid);
          const latestCaller = store.users.find((u) => u.uid === targetUid);
          if (!latestAcceptor?.isVip || !latestCaller?.isVip) {
            const errMsg = 'Panggilan hanya bisa dilakukan sesama pengguna VIP.';
            sendJson(ws, { type: 'call:vip-required', callId, error: errMsg });
            sendToUid(targetUid, { type: 'call:vip-required', callId, error: errMsg });
            return;
          }
          sendToUid(targetUid, {
            type: 'call:accept',
            callId,
            fromUid: sender.uid,
            fromName: sender.displayName,
          });
          break;
        }

        case 'call:reject': {
          const { callId, targetUid, reason } = data;
          if (!isValidId(callId) || !isValidId(targetUid)) return;
          sendToUid(targetUid, {
            type: 'call:reject',
            callId,
            fromUid: sender.uid,
            reason: isSafeString(reason, 40) ? reason : 'declined',
          });
          break;
        }

        case 'call:hangup': {
          const { callId, targetUid } = data;
          if (!isValidId(callId) || !isValidId(targetUid)) return;
          sendToUid(targetUid, {
            type: 'call:hangup',
            callId,
            fromUid: sender.uid,
          });
          break;
        }

        case 'call:signal': {
          const { callId, targetUid, signal } = data;
          if (!isValidId(callId) || !isValidId(targetUid) || !signal || typeof signal !== 'object') {
            return;
          }
          const latestSender = store.users.find((u) => u.uid === sender.uid);
          const latestTarget = store.users.find((u) => u.uid === targetUid);
          if (!latestSender?.isVip || !latestTarget?.isVip) {
            const errMsg = 'Panggilan hanya bisa dilakukan sesama pengguna VIP.';
            sendJson(ws, { type: 'call:vip-required', callId, error: errMsg });
            sendToUid(targetUid, { type: 'call:vip-required', callId, error: errMsg });
            return;
          }
          sendToUid(targetUid, {
            type: 'call:signal',
            callId,
            fromUid: sender.uid,
            signal,
          });
          break;
        }

        case 'call:media-state': {
          const { callId, targetUid, audioMuted, videoOff, screenSharing } = data;
          if (!isValidId(callId) || !isValidId(targetUid)) return;
          sendToUid(targetUid, {
            type: 'call:media-state',
            callId,
            fromUid: sender.uid,
            audioMuted: Boolean(audioMuted),
            videoOff: Boolean(videoOff),
            screenSharing: Boolean(screenSharing),
          });
          break;
        }

        default:
          break;
      }
    });

    ws.on('close', () => unregisterClient(ws));
    ws.on('error', () => unregisterClient(ws));
  });

  const interval = setInterval(() => {
    for (const set of clientsByUid.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          client.ws.terminate();
          unregisterClient(client.ws);
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => clearInterval(interval));
}

// ------------------------------------------------------------------
// Express API Routes
// ------------------------------------------------------------------
async function startServer() {
  if (pgStorage.isEnabled()) {
    const remotePayload = await pgStorage.init();
    if (remotePayload && typeof remotePayload === 'object') {
      Object.assign(store, normalizeStore(remotePayload as Partial<DataStore>));
    }
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  app.get('/api/health', (_req, res) => {
    const persistent = pgStorage.isReady();
    res.json({
      ok: true,
      onlineUsers: clientsByUid.size,
      storage: persistent ? 'postgres' : 'file',
      persistent,
    });
  });

  app.get('/api/ice-servers', (_req, res) => {
    res.json({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
      ],
    });
  });

  // --- Auth ---
  app.get('/api/auth/me', (req, res) => {
    const token = extractRawTokenFromHeaders(req.headers);
    const user = getUserByToken(token);
    if (!user) {
      res.status(401).json({ error: 'Belum masuk.' });
      return;
    }
    res.json({
      user: toPublicUser(user),
      theme: user.theme,
      token,
    });
  });

  app.post('/api/auth/guest', checkAuthRateLimit, async (req, res) => {
    try {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      // If caller already has a valid session, reuse it
      const existingToken = extractRawTokenFromHeaders(req.headers);
      const existingUser = getUserByToken(existingToken);
      if (existingUser && existingToken) {
        res.json({
          user: toPublicUser(existingUser),
          theme: existingUser.theme,
          token: existingToken,
        });
        return;
      }

      let suffix = crypto.randomBytes(3).toString('hex');
      let username = `user_${suffix}`;
      while (store.users.some((u) => u.username === username)) {
        suffix = crypto.randomBytes(4).toString('hex');
        username = `user_${suffix}`;
      }
      const numTag = (parseInt(suffix.slice(0, 4), 16) % 9000) + 1000;
      const now = Date.now();
      const user: StoredUser = {
        uid: makeSafeId('usr'),
        username,
        passwordSalt: '',
        passwordHash: '',
        displayName: `Pengguna ${numTag}`,
        photoURL: '',
        about: 'Hai, saya menggunakan SapaChat!',
        isDiscoverable: true,
        theme: req.body?.theme === 'dark' ? 'dark' : 'light',
        createdAt: now,
        updatedAt: now,
      };
      store.users.push(user);
      const rawToken = createSession(user.uid);
      await flushSaveAsync();

      setSessionCookie(res, rawToken);
      broadcastAll({ type: 'sync:directory' });
      res.status(201).json({
        user: toPublicUser(user),
        theme: user.theme,
        token: rawToken,
      });
    } catch (err) {
      console.error('Guest session error:', err);
      res.status(500).json({ error: 'Gagal menyiapkan sesi. Silakan muat ulang halaman.' });
    }
  });

  app.post('/api/auth/register', checkAuthRateLimit, async (req, res) => {
    try {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      const username = normalizeUsername(req.body?.username);
      const displayName = clampString(req.body?.displayName, LIMITS.DISPLAY_NAME_MAX);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (
        username.length < LIMITS.HANDLE_MIN ||
        username.length > LIMITS.HANDLE_MAX ||
        !HANDLE_REGEX.test(username)
      ) {
        res.status(400).json({
          error: 'Username harus 3–32 karakter (huruf kecil, angka, atau garis bawah).',
        });
        return;
      }
      if (!displayName) {
        res.status(400).json({ error: 'Nama tampilan wajib diisi.' });
        return;
      }
      if (password.length < LIMITS.PASSWORD_MIN || password.length > LIMITS.PASSWORD_MAX) {
        res.status(400).json({
          error: `Password minimal ${LIMITS.PASSWORD_MIN} karakter.`,
        });
        return;
      }
      if (store.users.some((u) => u.username === username)) {
        res.status(409).json({ error: 'Username sudah dipakai. Silakan pilih username lain.' });
        return;
      }

      const salt = crypto.randomBytes(16).toString('hex');
      const passwordHash = await hashPassword(password, salt);
      const now = Date.now();
      const user: StoredUser = {
        uid: makeSafeId('usr'),
        username,
        passwordSalt: salt,
        passwordHash,
        displayName,
        photoURL: '',
        about: 'Hai, saya menggunakan SapaChat!',
        isDiscoverable: true,
        theme: req.body?.theme === 'dark' ? 'dark' : 'light',
        createdAt: now,
        updatedAt: now,
      };
      store.users.push(user);
      const rawToken = createSession(user.uid);
      await flushSaveAsync();

      setSessionCookie(res, rawToken);
      broadcastAll({ type: 'sync:directory' });
      res.status(201).json({
        user: toPublicUser(user),
        theme: user.theme,
        token: rawToken,
      });
    } catch (err) {
      console.error('Register error:', err);
      res.status(500).json({ error: 'Gagal membuat akun. Silakan coba lagi.' });
    }
  });

  app.post('/api/auth/login', checkAuthRateLimit, async (req, res) => {
    try {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      const username = normalizeUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!username || !password) {
        res.status(400).json({ error: 'Masukkan username dan password.' });
        return;
      }
      const user = store.users.find((u) => u.username === username);
      if (!user || !user.passwordSalt || !user.passwordHash) {
        res.status(401).json({ error: 'Username atau password salah.' });
        return;
      }
      const ok = await verifyPassword(password, user.passwordSalt, user.passwordHash);
      if (!ok) {
        res.status(401).json({ error: 'Username atau password salah.' });
        return;
      }
      if (user.isBlocked) {
        res.status(403).json({ error: 'Akun Anda sedang diblokir oleh admin.' });
        return;
      }
      const rawToken = createSession(user.uid);
      await flushSaveAsync();
      setSessionCookie(res, rawToken);
      res.json({
        user: toPublicUser(user),
        theme: user.theme,
        token: rawToken,
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ error: 'Gagal masuk. Silakan coba lagi.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!isAllowedOriginOrHeader(req) && !req.headers.authorization?.startsWith('Bearer ')) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const token = extractRawTokenFromHeaders(req.headers);
    revokeSession(token);
    await flushSaveAsync();
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // --- Profile & Directory ---
  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const list = store.users
      .filter((u) => (!u.isBlocked && u.isDiscoverable) || u.uid === me.uid)
      .slice(0, 100)
      .map(toPublicUser);
    res.json({ users: list });
  });

  app.patch('/api/users/me', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const isDiscoverable = req.body?.isDiscoverable !== false;
    const alreadyLocked = Boolean(me.profileLocked || isUserProfileComplete(me));

    if (alreadyLocked) {
      // Once saved, Nama Pengguna, No HP, and Info are permanently locked on the server
      me.profileLocked = true;
      me.isDiscoverable = isDiscoverable;
      me.updatedAt = Date.now();
      scheduleSave();
      broadcastAll({ type: 'sync:directory' });
      res.json({ user: toPublicUser(me) });
      return;
    }

    const displayName = clampString(req.body?.displayName, LIMITS.DISPLAY_NAME_MAX);
    const rawHandle = normalizeUsername(req.body?.handle);
    const phone =
      typeof req.body?.phone === 'string'
        ? req.body.phone.replace(/[^\d+\s-]/g, '').trim().slice(0, 24)
        : '';
    const phoneDigits = phone.replace(/\D/g, '');
    const about = clampString(req.body?.about, LIMITS.ABOUT_MAX);

    if (displayName.length < 2) {
      res.status(400).json({ error: 'Nama pengguna minimal 2 karakter.' });
      return;
    }
    if (phoneDigits.length < 8) {
      res.status(400).json({ error: 'Masukkan No HP yang valid (minimal 8 angka).' });
      return;
    }

    me.displayName = displayName;
    me.phone = phone;
    if (
      rawHandle &&
      rawHandle.length >= LIMITS.HANDLE_MIN &&
      rawHandle.length <= LIMITS.HANDLE_MAX &&
      HANDLE_REGEX.test(rawHandle)
    ) {
      const taken = store.users.some((u) => u.uid !== me.uid && u.username === rawHandle);
      if (taken) {
        res.status(409).json({ error: 'Username sudah dipakai pengguna lain.' });
        return;
      }
      me.username = rawHandle;
    }
    me.about = about;
    me.isDiscoverable = isDiscoverable;
    me.profileLocked = true;
    me.updatedAt = Date.now();
    scheduleSave();

    broadcastAll({ type: 'sync:directory' });
    res.json({ user: toPublicUser(me) });
  });

  // --- Saved Contacts (per-user phonebook like WhatsApp) ---
  const MAX_SAVED_CONTACTS_PER_USER = 200;

  app.get('/api/contacts', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const list = store.savedContacts
      .filter((c) => c.ownerUid === me.uid)
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .map(serializeSavedContact);
    res.json({ contacts: list });
  });

  app.post('/api/contacts', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const name = clampString(req.body?.name, LIMITS.DISPLAY_NAME_MAX);
    const phone =
      typeof req.body?.phone === 'string'
        ? req.body.phone.replace(/[^\d+\s-]/g, '').trim().slice(0, 24)
        : '';
    const normalizedPhone = normalizePhone(phone);

    if (name.length < 1) {
      res.status(400).json({ error: 'Nama kontak tidak boleh kosong.' });
      return;
    }
    if (normalizedPhone.length < 8) {
      res.status(400).json({ error: 'Masukkan No HP yang valid (minimal 8 angka).' });
      return;
    }

    const now = Date.now();
    const existing = store.savedContacts.find(
      (c) => c.ownerUid === me.uid && c.normalizedPhone === normalizedPhone
    );
    if (existing) {
      existing.name = name;
      existing.phone = phone;
      existing.updatedAt = now;
      scheduleSave();
      res.json({ contact: serializeSavedContact(existing) });
      return;
    }

    const ownedCount = store.savedContacts.filter((c) => c.ownerUid === me.uid).length;
    if (ownedCount >= MAX_SAVED_CONTACTS_PER_USER) {
      res.status(400).json({ error: 'Batas kontak tersimpan tercapai (maksimal 200 kontak).' });
      return;
    }

    const entry: StoredSavedContact = {
      id: makeSafeId('cnt'),
      ownerUid: me.uid,
      name,
      phone,
      normalizedPhone,
      createdAt: now,
      updatedAt: now,
    };
    store.savedContacts.push(entry);
    scheduleSave();
    res.status(201).json({ contact: serializeSavedContact(entry) });
  });

  app.delete('/api/contacts/:contactId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { contactId } = req.params;
    if (!isValidId(contactId)) {
      res.status(400).json({ error: 'ID kontak tidak valid.' });
      return;
    }
    const idx = store.savedContacts.findIndex((c) => c.id === contactId);
    if (idx === -1) {
      res.status(404).json({ error: 'Kontak tidak ditemukan.' });
      return;
    }
    if (store.savedContacts[idx].ownerUid !== me.uid) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk menghapus kontak ini.' });
      return;
    }
    store.savedContacts.splice(idx, 1);
    scheduleSave();
    res.json({ ok: true });
  });

  app.patch('/api/users/me/theme', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const theme = req.body?.theme === 'dark' ? 'dark' : 'light';
    me.theme = theme;
    me.updatedAt = Date.now();
    scheduleSave();
    res.json({ theme });
  });

  // --- Avatars (strictly validated raster images inside data/avatars/) ---
  const AVATARS_DIR = path.resolve(DATA_DIR, 'avatars');
  if (!AVATARS_DIR.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid AVATARS_DIR path');
  }
  const AVATAR_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
  const MAX_AVATAR_BYTES = 250 * 1024;

  function detectAvatarExtension(buf: Buffer): { ext: 'jpg' | 'png' | 'webp'; mime: string } | null {
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: 'jpg', mime: 'image/jpeg' };
    }
    if (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return { ext: 'png', mime: 'image/png' };
    }
    if (
      buf.length >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return { ext: 'webp', mime: 'image/webp' };
    }
    return null;
  }

  function removeOldAvatarFile(photoURL: string) {
    if (!photoURL || !photoURL.startsWith('/api/avatars/')) return;
    const oldName = path.basename(photoURL);
    if (!AVATAR_FILE_REGEX.test(oldName)) return;
    if (pgStorage.isReady()) {
      void pgStorage.deleteMedia('avatars', oldName);
      return;
    }
    const oldPath = path.resolve(AVATARS_DIR, oldName);
    if (!oldPath.startsWith(AVATARS_DIR + path.sep)) return;
    try {
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // ignore cleanup error
    }
  }

  app.get('/api/avatars/:filename', async (req, res) => {
    const filename = req.params.filename;
    if (!filename || !AVATAR_FILE_REGEX.test(filename)) {
      res.status(400).end();
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    if (pgStorage.isReady()) {
      try {
        const media = await pgStorage.getMedia('avatars', filename);
        if (!media) {
          res.status(404).end();
          return;
        }
        res.setHeader('Content-Type', media.mime || mime);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(media.data);
      } catch (err) {
        console.error('Avatar read error:', err);
        res.status(500).end();
      }
      return;
    }
    const filePath = path.resolve(AVATARS_DIR, filename);
    if (!filePath.startsWith(AVATARS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(filePath);
  });

  app.post('/api/users/me/avatar', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.user!;
    const dataUrl = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
    const match = dataUrl.match(/^data:image\/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Format gambar harus JPG, PNG, atau WebP.' });
      return;
    }
    const buffer = Buffer.from(match[1], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_AVATAR_BYTES) {
      res.status(400).json({ error: 'Ukuran foto terlalu besar. Gunakan foto lain.' });
      return;
    }
    const detected = detectAvatarExtension(buffer);
    if (!detected) {
      res.status(400).json({ error: 'File gambar tidak valid.' });
      return;
    }
    try {
      const filename = `av_${me.uid}_${Date.now().toString(36)}.${detected.ext}`;
      if (pgStorage.isReady()) {
        await pgStorage.putMedia('avatars', filename, detected.mime, buffer);
      } else {
        if (!fs.existsSync(AVATARS_DIR)) {
          fs.mkdirSync(AVATARS_DIR, { recursive: true });
        }
        const filePath = path.resolve(AVATARS_DIR, filename);
        if (!filePath.startsWith(AVATARS_DIR + path.sep)) {
          res.status(400).json({ error: 'Lokasi file tidak valid.' });
          return;
        }
        fs.writeFileSync(filePath, buffer);
      }
      removeOldAvatarFile(me.photoURL);

      me.photoURL = `/api/avatars/${filename}`;
      me.updatedAt = Date.now();
      for (const st of store.statuses) {
        if (st.authorId === me.uid) {
          st.authorPhotoURL = me.photoURL;
        }
      }
      scheduleSave();
      broadcastAll({ type: 'sync:directory' });
      broadcastAll({ type: 'sync:statuses' });
      res.json({ user: toPublicUser(me) });
    } catch (err) {
      console.error('Avatar upload error:', err);
      res.status(500).json({ error: 'Gagal menyimpan foto profil.' });
    }
  });

  app.delete('/api/users/me/avatar', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    removeOldAvatarFile(me.photoURL);
    me.photoURL = '';
    me.updatedAt = Date.now();
    for (const st of store.statuses) {
      if (st.authorId === me.uid) {
        st.authorPhotoURL = '';
      }
    }
    scheduleSave();
    broadcastAll({ type: 'sync:directory' });
    broadcastAll({ type: 'sync:statuses' });
    res.json({ user: toPublicUser(me) });
  });

  // --- Chats ---
  app.get('/api/chats', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chats = store.chats
      .filter((c) => c.participantIds.includes(me.uid))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 100);
    const prefs: Record<string, StoredMemberPref> = {};
    const peerLastReadAt: Record<string, number> = {};
    for (const c of chats) {
      const pref = store.memberPrefs.find((p) => p.chatId === c.id && p.uid === me.uid);
      if (pref) prefs[c.id] = pref;
      if (c.type === 'self') {
        peerLastReadAt[c.id] = Date.now();
      } else {
        const others = c.participantIds.filter((uid) => uid !== me.uid);
        if (others.length === 0) {
          peerLastReadAt[c.id] = 0;
        } else {
          peerLastReadAt[c.id] = Math.min(
            ...others.map((uid) => {
              const otherPref = store.memberPrefs.find((p) => p.chatId === c.id && p.uid === uid);
              return otherPref?.lastReadAt || 0;
            })
          );
        }
      }
    }
    res.json({ chats, memberPrefs: prefs, peerLastReadAt });
  });

  app.post('/api/chats/self', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const chatId = `self_${me.uid}`.slice(0, 128);
    let chat = store.chats.find((c) => c.id === chatId);
    if (!chat) {
      const now = Date.now();
      const msgId = makeSafeId('msg');
      chat = {
        id: chatId,
        type: 'self',
        name: 'Pesan Tersimpan',
        description: 'Catat ide, tautan penting, atau pengingat pribadi Anda.',
        avatarURL: '',
        createdBy: me.uid,
        participantIds: [me.uid],
        lastMessageText: 'Ruang catatan pribadi siap digunakan.',
        lastMessageSenderId: me.uid,
        lastMessageType: 'system',
        lastMessageId: msgId,
        createdAt: now,
        updatedAt: now,
      };
      store.chats.push(chat);
      store.messages.push({
        id: msgId,
        chatId,
        senderId: me.uid,
        senderName: me.displayName,
        type: 'system',
        text: 'Selamat datang di Pesan Tersimpan. Gunakan ruang ini untuk mencatat pesan, tautan, atau mencoba fitur obrolan.',
        replyToId: '',
        replyToText: '',
        replyToSender: '',
        durationSec: 0,
        locationLabel: '',
        latitude: 0,
        longitude: 0,
        edited: false,
        deleted: false,
        reactions: [],
        starredBy: [],
        createdAt: now,
        updatedAt: now,
      });
      store.memberPrefs.push({
        chatId,
        uid: me.uid,
        pinned: true,
        archived: false,
        muted: false,
        lastReadAt: now,
        updatedAt: now,
      });
      scheduleSave();
      sendToUid(me.uid, { type: 'sync:chats' });
    }
    res.json({ chatId, chat });
  });

  app.post('/api/chats/direct', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const targetUid = req.body?.targetUid;
    if (!isValidId(targetUid)) {
      res.status(400).json({ error: 'Pengguna tujuan tidak valid.' });
      return;
    }
    if (targetUid === me.uid) {
      res.status(400).json({ error: 'Gunakan Pesan Tersimpan untuk chat dengan diri sendiri.' });
      return;
    }
    const other = store.users.find((u) => u.uid === targetUid);
    if (!other) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    const participants = [me.uid, other.uid].sort();
    const chatId = `dm_${participants[0]}_${participants[1]}`.slice(0, 128);
    let chat = store.chats.find((c) => c.id === chatId);
    if (!chat) {
      const now = Date.now();
      chat = {
        id: chatId,
        type: 'direct',
        name: '',
        description: '',
        avatarURL: '',
        createdBy: me.uid,
        participantIds: participants,
        lastMessageText: `Mulai obrolan dengan ${other.displayName}`.slice(0, LIMITS.MESSAGE_PREVIEW_MAX),
        lastMessageSenderId: me.uid,
        lastMessageType: 'system',
        lastMessageId: '',
        createdAt: now,
        updatedAt: now,
      };
      store.chats.push(chat);
      store.memberPrefs.push({
        chatId,
        uid: me.uid,
        pinned: false,
        archived: false,
        muted: false,
        lastReadAt: now,
        updatedAt: now,
      });
      scheduleSave();
      broadcastToUids(participants, { type: 'sync:chats' });
    }
    res.json({ chatId, chat });
  });

  app.post('/api/chats/group', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const name = clampString(req.body?.name, LIMITS.CHAT_NAME_MAX) || 'Grup Baru';
    const description = clampString(req.body?.description, LIMITS.CHAT_DESC_MAX);
    const rawMembers = Array.isArray(req.body?.memberUids) ? req.body.memberUids : [];
    const validMembers = rawMembers
      .filter((id: unknown): id is string => isValidId(id) && store.users.some((u) => u.uid === id));
    const uniqueMembers = Array.from(new Set([me.uid, ...validMembers])).slice(0, LIMITS.MAX_PARTICIPANTS);
    const now = Date.now();
    const chatId = makeSafeId('grp');
    const msgId = makeSafeId('msg');

    const chat: StoredChat = {
      id: chatId,
      type: 'group',
      name,
      description,
      avatarURL: '',
      createdBy: me.uid,
      participantIds: uniqueMembers,
      lastMessageText: `${me.displayName} membuat grup "${name}"`.slice(0, LIMITS.MESSAGE_PREVIEW_MAX),
      lastMessageSenderId: me.uid,
      lastMessageType: 'system',
      lastMessageId: msgId,
      createdAt: now,
      updatedAt: now,
    };
    store.chats.push(chat);
    store.messages.push({
      id: msgId,
      chatId,
      senderId: me.uid,
      senderName: me.displayName,
      type: 'system',
      text: `${me.displayName} membuat grup "${name}"`,
      replyToId: '',
      replyToText: '',
      replyToSender: '',
      durationSec: 0,
      locationLabel: '',
      latitude: 0,
      longitude: 0,
      edited: false,
      deleted: false,
      reactions: [],
      starredBy: [],
      createdAt: now,
      updatedAt: now,
    });
    store.memberPrefs.push({
      chatId,
      uid: me.uid,
      pinned: false,
      archived: false,
      muted: false,
      lastReadAt: now,
      updatedAt: now,
    });
    scheduleSave();
    broadcastToUids(uniqueMembers, { type: 'sync:chats' });
    res.status(201).json({ chatId, chat });
  });

  app.patch('/api/chats/:chatId/prefs', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { chatId } = req.params;
    if (!isValidId(chatId)) {
      res.status(400).json({ error: 'ID obrolan tidak valid.' });
      return;
    }
    const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(404).json({ error: 'Obrolan tidak ditemukan.' });
      return;
    }
    const now = Date.now();
    let pref = store.memberPrefs.find((p) => p.chatId === chatId && p.uid === me.uid);
    if (!pref) {
      pref = {
        chatId,
        uid: me.uid,
        pinned: Boolean(req.body?.pinned),
        archived: Boolean(req.body?.archived),
        muted: Boolean(req.body?.muted),
        lastReadAt: now,
        updatedAt: now,
      };
      store.memberPrefs.push(pref);
    } else {
      if (typeof req.body?.pinned === 'boolean') pref.pinned = req.body.pinned;
      if (typeof req.body?.archived === 'boolean') pref.archived = req.body.archived;
      if (typeof req.body?.muted === 'boolean') pref.muted = req.body.muted;
      if (req.body?.markRead) pref.lastReadAt = now;
      pref.updatedAt = now;
    }
    const shouldBroadcastRead = Boolean(req.body?.markRead);
    scheduleSave();
    if (shouldBroadcastRead) {
      const others = chat.participantIds.filter((uid) => uid !== me.uid);
      if (others.length > 0) {
        broadcastToUids(others, { type: 'sync:chats' });
      }
    }
    res.json({ pref });
  });

  // --- Messages ---
  app.get('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { chatId } = req.params;
    if (!isValidId(chatId)) {
      res.status(400).json({ error: 'ID obrolan tidak valid.' });
      return;
    }
    const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(404).json({ error: 'Obrolan tidak ditemukan.' });
      return;
    }
    const messages = store.messages
      .filter((m) => m.chatId === chatId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-200);
    res.json({ messages });
  });

  app.post('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { chatId } = req.params;
    if (!isValidId(chatId)) {
      res.status(400).json({ error: 'ID obrolan tidak valid.' });
      return;
    }
    const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(404).json({ error: 'Obrolan tidak ditemukan.' });
      return;
    }
    const allowedTypes: MessageType[] = ['text', 'voice', 'location', 'call', 'system'];
    const msgType: MessageType = allowedTypes.includes(req.body?.type) ? req.body.type : 'text';
    const cleanText = clampString(req.body?.text, LIMITS.MESSAGE_TEXT_MAX);
    const durationSec = Math.min(36000, Math.max(0, Math.round(Number(req.body?.durationSec) || 0)));
    const locationLabel = clampString(req.body?.locationLabel, LIMITS.LOCATION_LABEL_MAX);
    const latitude = Number.isFinite(Number(req.body?.latitude)) ? Number(req.body.latitude) : 0;
    const longitude = Number.isFinite(Number(req.body?.longitude)) ? Number(req.body.longitude) : 0;
    const replyTo = req.body?.replyTo;

    if (!cleanText && msgType === 'text') {
      res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
      return;
    }

    const now = Date.now();
    const msgId = makeSafeId('msg');
    const message: StoredMessage = {
      id: msgId,
      chatId,
      senderId: me.uid,
      senderName: me.displayName,
      type: msgType,
      text: cleanText,
      replyToId: typeof replyTo?.id === 'string' ? replyTo.id.slice(0, 128) : '',
      replyToText: typeof replyTo?.text === 'string' ? replyTo.text.slice(0, LIMITS.MESSAGE_PREVIEW_MAX) : '',
      replyToSender: typeof replyTo?.sender === 'string' ? replyTo.sender.slice(0, LIMITS.DISPLAY_NAME_MAX) : '',
      durationSec,
      locationLabel,
      latitude,
      longitude,
      edited: false,
      deleted: false,
      reactions: [],
      starredBy: [],
      createdAt: now,
      updatedAt: now,
    };
    store.messages.push(message);

    const preview =
      msgType === 'voice'
        ? `Pesan suara (${Math.max(1, durationSec)} dtk)`
        : msgType === 'location'
        ? `Lokasi: ${(locationLabel || 'Titik peta').slice(0, 120)}`
        : cleanText.slice(0, LIMITS.MESSAGE_PREVIEW_MAX);

    chat.lastMessageText = preview;
    chat.lastMessageSenderId = me.uid;
    chat.lastMessageType = msgType;
    chat.lastMessageId = msgId;
    chat.updatedAt = now;
    scheduleSave();

    broadcastToUids(chat.participantIds, { type: 'sync:messages', chatId });
    broadcastToUids(chat.participantIds, { type: 'sync:chats' });
    res.status(201).json({ messageId: msgId, message });
  });

  // --- Voice Notes (authenticated upload & membership-gated streaming) ---
  const VOICE_DIR = path.resolve(DATA_DIR, 'voices');
  if (!VOICE_DIR.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid VOICE_DIR path');
  }
  const VOICE_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(webm|ogg|mp4|m4a|aac|wav|mp3)$/;
  const MAX_VOICE_BYTES = 2 * 1024 * 1024;
  const ALLOWED_VOICE_MIME: Record<string, { ext: string; mime: string }> = {
    'audio/webm': { ext: 'webm', mime: 'audio/webm' },
    'audio/ogg': { ext: 'ogg', mime: 'audio/ogg' },
    'audio/mp4': { ext: 'mp4', mime: 'audio/mp4' },
    'audio/x-m4a': { ext: 'm4a', mime: 'audio/mp4' },
    'audio/m4a': { ext: 'm4a', mime: 'audio/mp4' },
    'audio/aac': { ext: 'aac', mime: 'audio/aac' },
    'audio/wav': { ext: 'wav', mime: 'audio/wav' },
    'audio/mpeg': { ext: 'mp3', mime: 'audio/mpeg' },
  };
  const VOICE_EXT_MIME: Record<string, string> = {
    '.webm': 'audio/webm',
    '.ogg': 'audio/ogg',
    '.mp4': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
  };

  app.post('/api/chats/:chatId/voice', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.user!;
    const { chatId } = req.params;
    if (!isValidId(chatId)) {
      res.status(400).json({ error: 'ID obrolan tidak valid.' });
      return;
    }
    const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(404).json({ error: 'Obrolan tidak ditemukan.' });
      return;
    }

    const dataUrl = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const match = dataUrl.match(/^data:([a-zA-Z0-9/+.-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Format pesan suara tidak valid.' });
      return;
    }
    const baseMime = match[1].toLowerCase();
    const spec = ALLOWED_VOICE_MIME[baseMime];
    if (!spec) {
      res.status(400).json({ error: 'Tipe file audio tidak didukung.' });
      return;
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > MAX_VOICE_BYTES) {
      res.status(400).json({ error: 'Pesan suara terlalu panjang (maksimal 2 MB).' });
      return;
    }

    const durationSec = Math.min(3600, Math.max(1, Math.round(Number(req.body?.durationSec) || 1)));
    const now = Date.now();
    const msgId = makeSafeId('msg');
    const filename = `vc_${msgId}.${spec.ext}`;

    try {
      if (pgStorage.isReady()) {
        await pgStorage.putMedia('voices', filename, spec.mime, buffer);
      } else {
        const filePath = path.resolve(VOICE_DIR, filename);
        if (!filePath.startsWith(VOICE_DIR + path.sep)) {
          res.status(400).json({ error: 'Lokasi file tidak valid.' });
          return;
        }
        if (!fs.existsSync(VOICE_DIR)) {
          fs.mkdirSync(VOICE_DIR, { recursive: true });
        }
        fs.writeFileSync(filePath, buffer);
      }

      const replyTo = req.body?.replyTo;
      const message: StoredMessage = {
        id: msgId,
        chatId,
        senderId: me.uid,
        senderName: me.displayName,
        type: 'voice',
        text: 'Pesan suara',
        replyToId: typeof replyTo?.id === 'string' ? replyTo.id.slice(0, 128) : '',
        replyToText: typeof replyTo?.text === 'string' ? replyTo.text.slice(0, LIMITS.MESSAGE_PREVIEW_MAX) : '',
        replyToSender: typeof replyTo?.sender === 'string' ? replyTo.sender.slice(0, LIMITS.DISPLAY_NAME_MAX) : '',
        durationSec,
        audioURL: `/api/voices/${filename}`,
        locationLabel: '',
        latitude: 0,
        longitude: 0,
        edited: false,
        deleted: false,
        reactions: [],
        starredBy: [],
        createdAt: now,
        updatedAt: now,
      };
      store.messages.push(message);

      chat.lastMessageText = `Pesan suara (${durationSec} dtk)`;
      chat.lastMessageSenderId = me.uid;
      chat.lastMessageType = 'voice';
      chat.lastMessageId = msgId;
      chat.updatedAt = now;
      scheduleSave();

      broadcastToUids(chat.participantIds, { type: 'sync:messages', chatId });
      broadcastToUids(chat.participantIds, { type: 'sync:chats' });
      res.status(201).json({ messageId: msgId, message });
    } catch (err) {
      console.error('Voice upload error:', err);
      res.status(500).json({ error: 'Gagal menyimpan pesan suara.' });
    }
  });

  app.get('/api/voices/:filename', requireAuth, async (req: AuthedRequest, res) => {
    const me = req.user!;
    const filename = req.params.filename;
    if (!filename || !VOICE_FILE_REGEX.test(filename)) {
      res.status(400).end();
      return;
    }
    const targetUrl = `/api/voices/${filename}`;
    const msg = store.messages.find((m) => m.audioURL === targetUrl);
    if (!msg) {
      res.status(404).end();
      return;
    }
    const chat = store.chats.find((c) => c.id === msg.chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(403).end();
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    if (pgStorage.isReady()) {
      try {
        const media = await pgStorage.getMedia('voices', filename);
        if (!media) {
          res.status(404).end();
          return;
        }
        res.setHeader('Content-Type', media.mime || VOICE_EXT_MIME[ext] || 'audio/webm');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.send(media.data);
      } catch (err) {
        console.error('Voice read error:', err);
        res.status(500).end();
      }
      return;
    }
    const filePath = path.resolve(VOICE_DIR, filename);
    if (!filePath.startsWith(VOICE_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', VOICE_EXT_MIME[ext] || 'audio/webm');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(filePath);
  });

  app.patch('/api/chats/:chatId/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { chatId, messageId } = req.params;
    if (!isValidId(chatId) || !isValidId(messageId)) {
      res.status(400).json({ error: 'ID tidak valid.' });
      return;
    }
    const chat = store.chats.find((c) => c.id === chatId && c.participantIds.includes(me.uid));
    if (!chat) {
      res.status(404).json({ error: 'Obrolan tidak ditemukan.' });
      return;
    }
    const msg = store.messages.find((m) => m.id === messageId && m.chatId === chatId);
    if (!msg) {
      res.status(404).json({ error: 'Pesan tidak ditemukan.' });
      return;
    }

    const action = req.body?.action;
    if (action === 'edit') {
      if (msg.senderId !== me.uid) {
        res.status(403).json({ error: 'Hanya pengirim yang dapat mengedit pesan.' });
        return;
      }
      const newText = clampString(req.body?.text, LIMITS.MESSAGE_TEXT_MAX);
      if (!newText) {
        res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
        return;
      }
      msg.text = newText;
      msg.edited = true;
      msg.updatedAt = Date.now();
    } else if (action === 'delete') {
      if (msg.senderId !== me.uid) {
        res.status(403).json({ error: 'Hanya pengirim yang dapat menghapus pesan.' });
        return;
      }
      msg.text = 'Pesan ini telah dihapus';
      msg.deleted = true;
      msg.updatedAt = Date.now();
    } else if (action === 'react') {
      const emoji = clampString(req.body?.emoji, 16);
      if (!emoji) {
        res.status(400).json({ error: 'Emoji tidak valid.' });
        return;
      }
      const token = `${emoji}:${me.uid}`;
      const hasSame = msg.reactions.includes(token);
      const withoutUser = msg.reactions.filter((r) => !r.endsWith(`:${me.uid}`));
      msg.reactions = hasSame ? withoutUser : [...withoutUser, token].slice(0, LIMITS.MAX_REACTIONS);
      msg.updatedAt = Date.now();
    } else if (action === 'star') {
      const exists = msg.starredBy.includes(me.uid);
      msg.starredBy = exists
        ? msg.starredBy.filter((id) => id !== me.uid)
        : [...msg.starredBy, me.uid].slice(0, LIMITS.MAX_STARRED);
      msg.updatedAt = Date.now();
    } else {
      res.status(400).json({ error: 'Aksi tidak dikenal.' });
      return;
    }

    scheduleSave();
    broadcastToUids(chat.participantIds, { type: 'sync:messages', chatId });
    res.json({ message: msg });
  });

  // --- Calls ---
  app.get('/api/calls', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const calls = store.calls
      .filter((c) => c.participantIds.includes(me.uid))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
    res.json({ calls });
  });

  app.post('/api/calls', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    if (!me.isVip) {
      res.status(403).json({ error: 'Fitur panggilan suara dan video khusus pengguna VIP.' });
      return;
    }
    const { callId, chatId, calleeId, calleeName, mode } = req.body || {};
    if (!isValidId(callId) || !isValidId(chatId) || !isValidId(calleeId)) {
      res.status(400).json({ error: 'Data panggilan tidak valid.' });
      return;
    }
    const callee = store.users.find((u) => u.uid === calleeId);
    if (!callee?.isVip) {
      res.status(403).json({ error: 'Panggilan hanya bisa dilakukan sesama pengguna VIP.' });
      return;
    }
    const chat = store.chats.find(
      (c) => c.id === chatId && c.participantIds.includes(me.uid) && c.participantIds.includes(calleeId)
    );
    if (!chat) {
      res.status(403).json({ error: 'Anda tidak memiliki akses ke obrolan ini.' });
      return;
    }
    const callMode: CallMode = mode === 'audio' ? 'audio' : 'video';
    const now = Date.now();
    const log: StoredCallLog = {
      id: callId,
      chatId,
      callerId: me.uid,
      callerName: me.displayName,
      calleeId,
      calleeName: clampString(calleeName, LIMITS.DISPLAY_NAME_MAX) || 'Pengguna',
      participantIds: [me.uid, calleeId],
      mode: callMode,
      status: 'ringing',
      durationSec: 0,
      createdAt: now,
      updatedAt: now,
    };
    store.calls.push(log);
    scheduleSave();
    broadcastToUids(log.participantIds, { type: 'sync:calls' });
    res.status(201).json({ call: log });
  });

  app.patch('/api/calls/:callId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { callId } = req.params;
    if (!isValidId(callId)) {
      res.status(400).json({ error: 'ID panggilan tidak valid.' });
      return;
    }
    const log = store.calls.find((c) => c.id === callId && c.participantIds.includes(me.uid));
    if (!log) {
      res.status(404).json({ error: 'Riwayat panggilan tidak ditemukan.' });
      return;
    }
    const allowed: CallLogStatus[] = ['ringing', 'answered', 'missed', 'rejected', 'ended'];
    if (allowed.includes(req.body?.status)) {
      if (log.status !== 'ended' && log.status !== 'missed' && log.status !== 'rejected') {
        log.status = req.body.status;
      }
    }
    if (req.body?.durationSec !== undefined) {
      log.durationSec = Math.min(36000, Math.max(0, Math.round(Number(req.body.durationSec) || 0)));
    }
    log.updatedAt = Date.now();
    scheduleSave();
    broadcastToUids(log.participantIds, { type: 'sync:calls' });
    res.json({ call: log });
  });

  // --- Statuses ---
  app.get('/api/statuses', requireAuth, (_req: AuthedRequest, res) => {
    const now = Date.now();
    const list = store.statuses
      .filter((s) => s.isPublic && s.expiresAt > now)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 60);
    res.json({ statuses: list });
  });

  app.post('/api/statuses', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const text = clampString(req.body?.text, LIMITS.STATUS_TEXT_MAX);
    if (!text) {
      res.status(400).json({ error: 'Teks status tidak boleh kosong.' });
      return;
    }
    const bgColor =
      typeof req.body?.bgColor === 'string' && HEX_COLOR_REGEX.test(req.body.bgColor)
        ? req.body.bgColor
        : '#008069';
    const now = Date.now();
    const status: StoredStatus = {
      id: makeSafeId('sts'),
      authorId: me.uid,
      authorName: me.displayName,
      authorPhotoURL: me.photoURL,
      text,
      bgColor,
      mediaType: 'text',
      isPublic: true,
      createdAt: now,
      expiresAt: now + 24 * 60 * 60 * 1000,
    };
    store.statuses.push(status);
    scheduleSave();
    broadcastAll({ type: 'sync:statuses' });
    res.status(201).json({ statusId: status.id, status });
  });

  app.post(
    '/api/statuses/media',
    requireAuth,
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      const contentLen = Number(req.headers['content-length'] || 0);
      if (contentLen > MAX_STATUS_VIDEO_BYTES) {
        res.status(413).json({ error: 'Ukuran file status terlalu besar (maksimal 15 MB untuk video, 5 MB untuk foto).' });
        return;
      }
      next();
    },
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'],
      limit: MAX_STATUS_VIDEO_BYTES,
    }),
    (err: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
        res.status(413).json({ error: 'Ukuran file status terlalu besar (maksimal 15 MB untuk video, 5 MB untuk foto).' });
        return;
      }
      next(err);
    },
    async (req: AuthedRequest, res: Response) => {
      const me = req.user!;
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ error: 'File media status tidak valid atau kosong.' });
        return;
      }
      const detected = detectStatusMedia(body);
      if (!detected) {
        res.status(400).json({ error: 'Format file tidak didukung. Gunakan foto JPG/PNG/WebP atau video MP4/WebM/MOV.' });
        return;
      }
      if (detected.mediaType === 'image' && body.length > MAX_STATUS_IMAGE_BYTES) {
        res.status(413).json({ error: 'Ukuran foto status maksimal 5 MB.' });
        return;
      }
      if (detected.mediaType === 'video' && body.length > MAX_STATUS_VIDEO_BYTES) {
        res.status(413).json({ error: 'Ukuran video status maksimal 15 MB.' });
        return;
      }

      const rawCaption = typeof req.query.caption === 'string' ? req.query.caption : '';
      const text = clampString(rawCaption, LIMITS.STATUS_TEXT_MAX);
      const rawBg = typeof req.query.bgColor === 'string' ? req.query.bgColor : '';
      const bgColor = HEX_COLOR_REGEX.test(rawBg) ? rawBg : '#111B21';

      const statusId = makeSafeId('sts');
      const filename = `st_${statusId}.${detected.ext}`;

      try {
        if (pgStorage.isReady()) {
          await pgStorage.putMedia('statuses', filename, detected.mime, body);
        } else {
          const filePath = path.resolve(STATUS_MEDIA_DIR, filename);
          if (!filePath.startsWith(STATUS_MEDIA_DIR + path.sep)) {
            res.status(400).json({ error: 'Lokasi file tidak valid.' });
            return;
          }
          if (!fs.existsSync(STATUS_MEDIA_DIR)) {
            fs.mkdirSync(STATUS_MEDIA_DIR, { recursive: true });
          }
          fs.writeFileSync(filePath, body);
        }

        const now = Date.now();
        const status: StoredStatus = {
          id: statusId,
          authorId: me.uid,
          authorName: me.displayName,
          authorPhotoURL: me.photoURL,
          text,
          bgColor,
          mediaType: detected.mediaType,
          mediaURL: `/api/statuses/media/${filename}`,
          mediaMime: detected.mime,
          isPublic: true,
          createdAt: now,
          expiresAt: now + 24 * 60 * 60 * 1000,
        };
        store.statuses.push(status);
        scheduleSave();
        broadcastAll({ type: 'sync:statuses' });
        res.status(201).json({ statusId: status.id, status });
      } catch (err) {
        console.error('Status media upload error:', err);
        res.status(500).json({ error: 'Gagal menyimpan media status.' });
      }
    }
  );

  app.get('/api/statuses/media/:filename', requireAuth, async (req: AuthedRequest, res) => {
    const filename = req.params.filename;
    if (!filename || !STATUS_MEDIA_FILE_REGEX.test(filename)) {
      res.status(400).end();
      return;
    }
    const targetUrl = `/api/statuses/media/${filename}`;
    const now = Date.now();
    const status = store.statuses.find((s) => s.mediaURL === targetUrl && s.expiresAt > now);
    if (!status) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    if (pgStorage.isReady()) {
      try {
        const media = await pgStorage.getMedia('statuses', filename);
        if (!media) {
          res.status(404).end();
          return;
        }
        res.setHeader('Content-Type', media.mime || STATUS_MEDIA_EXT_MIME[ext] || 'application/octet-stream');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.send(media.data);
      } catch (err) {
        console.error('Status media read error:', err);
        res.status(500).end();
      }
      return;
    }
    const filePath = path.resolve(STATUS_MEDIA_DIR, filename);
    if (!filePath.startsWith(STATUS_MEDIA_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', STATUS_MEDIA_EXT_MIME[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(filePath);
  });

  app.delete('/api/statuses/:statusId', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const { statusId } = req.params;
    if (!isValidId(statusId)) {
      res.status(400).json({ error: 'ID status tidak valid.' });
      return;
    }
    const idx = store.statuses.findIndex((s) => s.id === statusId);
    if (idx === -1) {
      res.status(404).json({ error: 'Status tidak ditemukan.' });
      return;
    }
    if (store.statuses[idx].authorId !== me.uid) {
      res.status(403).json({ error: 'Hanya pembuat status yang dapat menghapusnya.' });
      return;
    }
    const [removed] = store.statuses.splice(idx, 1);
    removeStatusMediaFile(removed?.mediaURL);
    scheduleSave();
    broadcastAll({ type: 'sync:statuses' });
    res.json({ ok: true });
  });

  // --- Admin Panel Auth & VIP Management (separate from regular user sessions) ---
  const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

  function getAdminPasscodeSource(): 'env' | 'claimed' | 'none' {
    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    if (envPasscode.length > 0) return 'env';
    if (store.adminCredential?.salt && store.adminCredential?.hash) return 'claimed';
    return 'none';
  }

  function extractAdminBearerToken(req: Request): string | null {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return null;
    const raw = auth.slice(7).trim();
    return raw.length > 0 ? raw : null;
  }

  function isValidAdminToken(rawToken: string | null): boolean {
    if (!rawToken) return false;
    const list = store.adminSessions || [];
    const now = Date.now();
    const tokenHash = hashToken(rawToken);
    return list.some((s) => s.tokenHash === tokenHash && s.expiresAt > now);
  }

  function createAdminSession(): string {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const existing = (store.adminSessions || []).filter((s) => s.expiresAt > now);
    existing.push({
      tokenHash: hashToken(rawToken),
      createdAt: now,
      expiresAt: now + ADMIN_SESSION_TTL_MS,
    });
    store.adminSessions = existing.slice(-20);
    scheduleSave();
    return rawToken;
  }

  async function verifyAdminPassword(password: string): Promise<boolean> {
    const source = getAdminPasscodeSource();
    if (source === 'env') {
      const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
      const a = crypto.createHash('sha256').update(password).digest();
      const b = crypto.createHash('sha256').update(envPasscode).digest();
      return crypto.timingSafeEqual(a, b);
    }
    if (source === 'claimed' && store.adminCredential) {
      return verifyPassword(password, store.adminCredential.salt, store.adminCredential.hash);
    }
    return false;
  }

  function requireAdmin(req: Request, res: Response, next: NextFunction) {
    const token = extractAdminBearerToken(req);
    if (!isValidAdminToken(token)) {
      res.status(401).json({ error: 'Sesi admin tidak valid atau sudah berakhir.' });
      return;
    }
    next();
  }

  app.get('/api/admin/status', (req, res) => {
    const source = getAdminPasscodeSource();
    const authenticated = isValidAdminToken(extractAdminBearerToken(req));
    res.json({
      configured: source !== 'none',
      source,
      authenticated,
    });
  });

  app.post('/api/admin/setup', checkAuthRateLimit, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    if (getAdminPasscodeSource() !== 'none') {
      res.status(403).json({ error: 'Password admin sudah dikonfigurasi.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < LIMITS.PASSWORD_MIN || password.length > LIMITS.PASSWORD_MAX) {
      res.status(400).json({
        error: `Password admin harus antara ${LIMITS.PASSWORD_MIN}-${LIMITS.PASSWORD_MAX} karakter.`,
      });
      return;
    }
    try {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = await hashPassword(password, salt);
      // Re-check right before atomic assignment
      if (getAdminPasscodeSource() !== 'none') {
        res.status(403).json({ error: 'Password admin sudah dikonfigurasi.' });
        return;
      }
      store.adminCredential = { salt, hash, updatedAt: Date.now() };
      const token = createAdminSession();
      await flushSaveAsync();
      res.status(201).json({ token, source: 'claimed' });
    } catch (err) {
      console.error('Admin setup error:', err);
      res.status(500).json({ error: 'Gagal mengatur password admin.' });
    }
  });

  app.post('/api/admin/login', checkAuthRateLimit, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    if (getAdminPasscodeSource() === 'none') {
      res.status(400).json({ error: 'Password admin belum diatur.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Masukkan password admin.' });
      return;
    }
    try {
      const ok = await verifyAdminPassword(password);
      if (!ok) {
        res.status(401).json({ error: 'Password admin salah.' });
        return;
      }
      const token = createAdminSession();
      await flushSaveAsync();
      res.json({ token, source: getAdminPasscodeSource() });
    } catch (err) {
      console.error('Admin login error:', err);
      res.status(500).json({ error: 'Gagal masuk sebagai admin.' });
    }
  });

  app.post('/api/admin/logout', async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const rawToken = extractAdminBearerToken(req);
    if (rawToken && Array.isArray(store.adminSessions)) {
      const tokenHash = hashToken(rawToken);
      store.adminSessions = store.adminSessions.filter((s) => s.tokenHash !== tokenHash);
      await flushSaveAsync();
    }
    res.json({ ok: true });
  });

  function toAdminUserRow(u: StoredUser) {
    return {
      uid: u.uid,
      displayName: u.displayName,
      handle: u.username,
      phone: u.phone || '',
      photoURL: u.photoURL,
      about: u.about,
      profileLocked: Boolean(u.profileLocked || isUserProfileComplete(u)),
      isVip: Boolean(u.isVip),
      isBlocked: Boolean(u.isBlocked),
      isDiscoverable: u.isDiscoverable,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const users = store.users
      .map(toAdminUserRow)
      .sort((a, b) => {
        if (a.isVip !== b.isVip) return a.isVip ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
    const vipUsers = users.filter((u) => u.isVip).length;
    const blockedUsers = users.filter((u) => u.isBlocked).length;
    const pendingPayments = (store.paymentRequests || []).filter((p) => p.status === 'pending').length;
    const persistent = pgStorage.isReady();
    res.json({
      stats: {
        totalUsers: users.length,
        vipUsers,
        regularUsers: users.length - vipUsers,
        blockedUsers,
        totalChats: store.chats.length,
        totalStatuses: store.statuses.filter((s) => s.expiresAt > Date.now()).length,
        pendingPayments,
      },
      storage: {
        mode: persistent ? 'postgres' : 'file',
        persistent,
        databaseConfigured: pgStorage.isEnabled(),
        lastError: pgStorage.getLastError(),
      },
      users,
    });
  });

  app.get('/api/admin/backup', requireAdmin, (_req, res) => {
    const exportedAt = new Date().toISOString();
    const safeName = `sapachat-backup-${exportedAt.slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(
      JSON.stringify(
        {
          version: 1,
          exportedAt,
          data: store,
        },
        null,
        2
      )
    );
  });

  app.post(
    '/api/admin/restore',
    requireAdmin,
    express.json({ limit: '25mb' }),
    async (req, res) => {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      const rawBody = req.body as { data?: Partial<DataStore> } | Partial<DataStore> | null;
      const candidate =
        rawBody && typeof rawBody === 'object' && 'data' in rawBody && rawBody.data && typeof rawBody.data === 'object'
          ? rawBody.data
          : rawBody;
      if (!candidate || typeof candidate !== 'object' || !Array.isArray((candidate as Partial<DataStore>).users)) {
        res.status(400).json({ error: 'Format file backup tidak valid.' });
        return;
      }
      const normalized = normalizeStore(candidate as Partial<DataStore>);
      // Preserve current admin credentials & active admin sessions if missing in backup
      if (!normalized.adminCredential && store.adminCredential) {
        normalized.adminCredential = store.adminCredential;
      }
      const activeAdminHashes = new Set((normalized.adminSessions || []).map((s) => s.tokenHash));
      const mergedAdminSessions = [...(normalized.adminSessions || [])];
      for (const s of store.adminSessions || []) {
        if (!activeAdminHashes.has(s.tokenHash) && s.expiresAt > Date.now()) {
          mergedAdminSessions.push(s);
        }
      }
      normalized.adminSessions = mergedAdminSessions;

      Object.assign(store, normalized);
      await flushSaveAsync();
      broadcastAll({ type: 'sync:directory' });
      broadcastAll({ type: 'sync:chats' });
      broadcastAll({ type: 'sync:statuses' });
      res.json({
        ok: true,
        users: store.users.length,
        chats: store.chats.length,
        messages: store.messages.length,
      });
    }
  );

  app.patch('/api/admin/users/:uid/vip', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const targetUid = req.params.uid;
    if (!isValidId(targetUid)) {
      res.status(400).json({ error: 'ID pengguna tidak valid.' });
      return;
    }
    if (typeof req.body?.isVip !== 'boolean') {
      res.status(400).json({ error: 'Nilai status VIP harus berupa boolean.' });
      return;
    }
    const target = store.users.find((u) => u.uid === targetUid);
    if (!target) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    target.isVip = req.body.isVip;
    target.updatedAt = Date.now();
    await flushSaveAsync();
    broadcastAll({ type: 'sync:directory' });
    res.json({ user: toAdminUserRow(target) });
  });

  app.patch('/api/admin/users/:uid/block', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const targetUid = req.params.uid;
    if (!isValidId(targetUid)) {
      res.status(400).json({ error: 'ID pengguna tidak valid.' });
      return;
    }
    if (typeof req.body?.isBlocked !== 'boolean') {
      res.status(400).json({ error: 'Nilai status blokir harus berupa boolean.' });
      return;
    }
    const target = store.users.find((u) => u.uid === targetUid);
    if (!target) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }
    target.isBlocked = req.body.isBlocked;
    target.updatedAt = Date.now();

    if (req.body.isBlocked) {
      // Immediately revoke active sessions and close active WebSocket connections
      store.sessions = store.sessions.filter((s) => s.uid !== target.uid);
      const activeSockets = clientsByUid.get(target.uid);
      if (activeSockets) {
        for (const rec of activeSockets) {
          try {
            rec.ws.close(4003, 'Akun diblokir oleh admin');
          } catch {
            // ignore socket close errors
          }
        }
        clientsByUid.delete(target.uid);
      }
    }

    await flushSaveAsync();
    broadcastAll({ type: 'sync:directory' });
    res.json({ user: toAdminUserRow(target) });
  });

  // --- Top Up QR Settings & Image Storage (strictly confined inside data/topup/) ---
  const TOPUP_DIR = path.resolve(DATA_DIR, 'topup');
  if (!TOPUP_DIR.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid TOPUP_DIR path');
  }
  const TOPUP_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
  const MAX_TOPUP_QR_BYTES = 5 * 1024 * 1024;
  const TOPUP_EXT_MIME: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
  };

  function getTopUpSettings(): StoredTopUpSettings {
    if (!store.topUpSettings) {
      store.topUpSettings = { ...DEFAULT_TOPUP_SETTINGS };
    }
    return store.topUpSettings;
  }

  function removeTopUpQrFile(filename: string | undefined) {
    if (!filename || !TOPUP_FILE_REGEX.test(filename)) return;
    if (pgStorage.isReady()) {
      void pgStorage.deleteMedia('topup', filename);
      return;
    }
    const oldPath = path.resolve(TOPUP_DIR, filename);
    if (!oldPath.startsWith(TOPUP_DIR + path.sep)) return;
    try {
      if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
    } catch {
      // ignore cleanup errors
    }
  }

  function serializeTopUpSettings() {
    const s = getTopUpSettings();
    const hasValidFile =
      Boolean(s.qrFilename) &&
      TOPUP_FILE_REGEX.test(s.qrFilename) &&
      (pgStorage.isReady()
        ? pgStorage.hasMedia('topup', s.qrFilename)
        : fs.existsSync(path.resolve(TOPUP_DIR, s.qrFilename)));
    return {
      qrImageURL: hasValidFile ? `/api/topup/qr/${s.qrFilename}` : '',
      qrisPayload: s.qrisPayload || '',
      title: s.title || DEFAULT_TOPUP_SETTINGS.title,
      priceText: s.priceText || '',
      instructions: s.instructions || '',
      updatedAt: s.updatedAt,
    };
  }

  app.get('/api/topup/info', requireAuth, (_req, res) => {
    res.json({ topUp: serializeTopUpSettings() });
  });

  app.get('/api/topup/qr/:filename', async (req, res) => {
    const userToken = extractRawTokenFromHeaders(req.headers);
    const adminToken = extractAdminBearerToken(req);
    const userSession = userToken ? getUserByToken(userToken) : null;
    if (!userSession && !isValidAdminToken(adminToken)) {
      res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
      return;
    }
    const { filename } = req.params;
    if (!TOPUP_FILE_REGEX.test(filename)) {
      res.status(400).json({ error: 'Nama file tidak valid.' });
      return;
    }
    const ext = path.extname(filename).toLowerCase();
    if (pgStorage.isReady()) {
      try {
        const media = await pgStorage.getMedia('topup', filename);
        if (!media) {
          res.status(404).json({ error: 'Foto QR tidak ditemukan.' });
          return;
        }
        res.setHeader('Content-Type', media.mime || TOPUP_EXT_MIME[ext] || 'application/octet-stream');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(media.data);
      } catch (err) {
        console.error('TopUp QR read error:', err);
        res.status(500).json({ error: 'Gagal memuat foto QR.' });
      }
      return;
    }
    const filePath = path.resolve(TOPUP_DIR, filename);
    if (!filePath.startsWith(TOPUP_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Foto QR tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', TOPUP_EXT_MIME[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(filePath);
  });

  app.get('/api/admin/topup', requireAdmin, (_req, res) => {
    res.json({ topUp: serializeTopUpSettings() });
  });

  app.patch('/api/admin/topup', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const s = getTopUpSettings();
    const title = clampString(req.body?.title, 80);
    const priceText = clampString(req.body?.priceText, 60);
    const instructions = clampString(req.body?.instructions, 500);

    if (typeof req.body?.qrisPayload === 'string') {
      const candidate = req.body.qrisPayload.trim();
      if (candidate === '') {
        s.qrisPayload = '';
      } else if (
        candidate.length >= 24 &&
        candidate.length <= 1000 &&
        candidate.startsWith('000201') &&
        /^[\x20-\x7E]+$/.test(candidate) &&
        /6304[0-9A-Fa-f]{4}$/.test(candidate)
      ) {
        s.qrisPayload = candidate;
      } else {
        res.status(400).json({
          error: 'String QRIS tidak valid. Pastikan diawali 000201 dan diakhiri checksum CRC.',
        });
        return;
      }
    }

    s.title = title || DEFAULT_TOPUP_SETTINGS.title;
    s.priceText = priceText;
    s.instructions = instructions;
    s.updatedAt = Date.now();
    await flushSaveAsync();
    res.json({ topUp: serializeTopUpSettings() });
  });

  app.post(
    '/api/admin/topup/qr',
    requireAdmin,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
      limit: MAX_TOPUP_QR_BYTES,
    }),
    async (req, res) => {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length < 16) {
        res.status(400).json({ error: 'File gambar QR tidak valid atau kosong.' });
        return;
      }
      if (body.length > MAX_TOPUP_QR_BYTES) {
        res.status(413).json({ error: 'Ukuran foto QR maksimal 5 MB.' });
        return;
      }
      const detected = detectStatusMedia(body);
      if (!detected || detected.mediaType !== 'image') {
        res.status(400).json({ error: 'Format foto QR harus JPG, PNG, atau WebP.' });
        return;
      }
      try {
        const filename = `${makeSafeId('qr')}.${detected.ext}`;
        if (pgStorage.isReady()) {
          await pgStorage.putMedia('topup', filename, detected.mime, body);
        } else {
          if (!fs.existsSync(TOPUP_DIR)) {
            fs.mkdirSync(TOPUP_DIR, { recursive: true });
          }
          const filePath = path.resolve(TOPUP_DIR, filename);
          if (!filePath.startsWith(TOPUP_DIR + path.sep)) {
            res.status(400).json({ error: 'Jalur file tidak valid.' });
            return;
          }
          fs.writeFileSync(filePath, body);
        }
        const s = getTopUpSettings();
        const previous = s.qrFilename;
        s.qrFilename = filename;
        s.updatedAt = Date.now();
        await flushSaveAsync();
        if (previous && previous !== filename) {
          removeTopUpQrFile(previous);
        }
        res.status(201).json({ topUp: serializeTopUpSettings() });
      } catch (err) {
        console.error('TopUp QR upload error:', err);
        res.status(500).json({ error: 'Gagal menyimpan foto QR.' });
      }
    }
  );

  app.delete('/api/admin/topup/qr', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const s = getTopUpSettings();
    const previous = s.qrFilename;
    s.qrFilename = '';
    s.updatedAt = Date.now();
    await flushSaveAsync();
    removeTopUpQrFile(previous);
    res.json({ topUp: serializeTopUpSettings() });
  });

  // --- Subscription Payment Confirmations (User submit -> Admin approve/reject) ---
  const PAYMENTS_DIR = path.resolve(DATA_DIR, 'payments');
  if (!PAYMENTS_DIR.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid PAYMENTS_DIR path');
  }
  const MAX_PAYMENT_PROOF_BYTES = 5 * 1024 * 1024;

  function getPaymentRequestsList(): StoredPaymentRequest[] {
    if (!Array.isArray(store.paymentRequests)) {
      store.paymentRequests = [];
    }
    return store.paymentRequests;
  }

  function serializePaymentRequest(p: StoredPaymentRequest) {
    const user = store.users.find((u) => u.uid === p.uid);
    const hasProof =
      Boolean(p.proofFilename) &&
      TOPUP_FILE_REGEX.test(p.proofFilename) &&
      (pgStorage.isReady()
        ? pgStorage.hasMedia('payments', p.proofFilename)
        : fs.existsSync(path.resolve(PAYMENTS_DIR, p.proofFilename)));
    return {
      id: p.id,
      uid: p.uid,
      displayName: user?.displayName || 'Pengguna',
      handle: user?.username || '',
      phone: user?.phone || '',
      photoURL: user?.photoURL || '',
      amountText: p.amountText || '',
      note: p.note || '',
      proofImageURL: hasProof ? `/api/topup/proof/${p.proofFilename}` : '',
      status: p.status,
      adminNote: p.adminNote || '',
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      reviewedAt: p.reviewedAt ?? null,
    };
  }

  app.get('/api/topup/my-requests', requireAuth, (req: AuthedRequest, res) => {
    const me = req.user!;
    const list = getPaymentRequestsList()
      .filter((p) => p.uid === me.uid)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20)
      .map(serializePaymentRequest);
    res.json({ requests: list });
  });

  app.post('/api/topup/requests', requireAuth, async (req: AuthedRequest, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const me = req.user!;
    const list = getPaymentRequestsList();
    if (list.some((p) => p.uid === me.uid && p.status === 'pending')) {
      res.status(409).json({
        error: 'Anda sudah mengirim konfirmasi pembayaran yang sedang menunggu persetujuan admin.',
      });
      return;
    }
    const note = clampString(req.body?.note, 240);
    const s = getTopUpSettings();
    const now = Date.now();
    const entry: StoredPaymentRequest = {
      id: makeSafeId('pay'),
      uid: me.uid,
      amountText: s.priceText || '',
      note,
      proofFilename: '',
      status: 'pending',
      adminNote: '',
      createdAt: now,
      updatedAt: now,
      reviewedAt: null,
    };
    list.push(entry);
    await flushSaveAsync();
    res.status(201).json({ request: serializePaymentRequest(entry) });
  });

  app.post(
    '/api/topup/requests/:id/proof',
    requireAuth,
    express.raw({
      type: ['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'],
      limit: MAX_PAYMENT_PROOF_BYTES,
    }),
    async (req: AuthedRequest, res) => {
      if (!isAllowedOriginOrHeader(req)) {
        res.status(403).json({ error: 'Permintaan tidak valid.' });
        return;
      }
      const me = req.user!;
      const reqId = req.params.id;
      if (!isValidId(reqId)) {
        res.status(400).json({ error: 'ID pembayaran tidak valid.' });
        return;
      }
      const entry = getPaymentRequestsList().find((p) => p.id === reqId && p.uid === me.uid);
      if (!entry) {
        res.status(404).json({ error: 'Data pembayaran tidak ditemukan.' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length < 16) {
        res.status(400).json({ error: 'File bukti pembayaran tidak valid atau kosong.' });
        return;
      }
      if (body.length > MAX_PAYMENT_PROOF_BYTES) {
        res.status(413).json({ error: 'Ukuran bukti pembayaran maksimal 5 MB.' });
        return;
      }
      const detected = detectStatusMedia(body);
      if (!detected || detected.mediaType !== 'image') {
        res.status(400).json({ error: 'Format bukti pembayaran harus JPG, PNG, atau WebP.' });
        return;
      }
      try {
        const filename = `${makeSafeId('prf')}.${detected.ext}`;
        if (pgStorage.isReady()) {
          await pgStorage.putMedia('payments', filename, detected.mime, body);
        } else {
          if (!fs.existsSync(PAYMENTS_DIR)) {
            fs.mkdirSync(PAYMENTS_DIR, { recursive: true });
          }
          const filePath = path.resolve(PAYMENTS_DIR, filename);
          if (!filePath.startsWith(PAYMENTS_DIR + path.sep)) {
            res.status(400).json({ error: 'Jalur file tidak valid.' });
            return;
          }
          fs.writeFileSync(filePath, body);
        }
        entry.proofFilename = filename;
        entry.updatedAt = Date.now();
        await flushSaveAsync();
        res.status(201).json({ request: serializePaymentRequest(entry) });
      } catch (err) {
        console.error('Payment proof upload error:', err);
        res.status(500).json({ error: 'Gagal menyimpan bukti pembayaran.' });
      }
    }
  );

  app.get('/api/topup/proof/:filename', async (req, res) => {
    const userToken = extractRawTokenFromHeaders(req.headers);
    const adminToken = extractAdminBearerToken(req);
    const userSession = userToken ? getUserByToken(userToken) : null;
    const isAdmin = isValidAdminToken(adminToken);
    if (!userSession && !isAdmin) {
      res.status(401).json({ error: 'Silakan masuk terlebih dahulu.' });
      return;
    }
    const { filename } = req.params;
    if (!TOPUP_FILE_REGEX.test(filename)) {
      res.status(400).json({ error: 'Nama file tidak valid.' });
      return;
    }
    if (!isAdmin) {
      const ownsFile = getPaymentRequestsList().some(
        (p) => p.proofFilename === filename && p.uid === userSession?.uid
      );
      if (!ownsFile) {
        res.status(403).json({ error: 'Anda tidak memiliki akses ke bukti ini.' });
        return;
      }
    }
    const ext = path.extname(filename).toLowerCase();
    if (pgStorage.isReady()) {
      try {
        const media = await pgStorage.getMedia('payments', filename);
        if (!media) {
          res.status(404).json({ error: 'Bukti pembayaran tidak ditemukan.' });
          return;
        }
        res.setHeader('Content-Type', media.mime || TOPUP_EXT_MIME[ext] || 'application/octet-stream');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(media.data);
      } catch (err) {
        console.error('Payment proof read error:', err);
        res.status(500).json({ error: 'Gagal memuat bukti pembayaran.' });
      }
      return;
    }
    const filePath = path.resolve(PAYMENTS_DIR, filename);
    if (!filePath.startsWith(PAYMENTS_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Bukti pembayaran tidak ditemukan.' });
      return;
    }
    res.setHeader('Content-Type', TOPUP_EXT_MIME[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.sendFile(filePath);
  });

  app.get('/api/admin/payments', requireAdmin, (_req, res) => {
    const order: Record<StoredPaymentStatus, number> = {
      pending: 0,
      approved: 1,
      rejected: 2,
    };
    const payments = getPaymentRequestsList()
      .map(serializePaymentRequest)
      .sort((a, b) => {
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        return b.createdAt - a.createdAt;
      });
    res.json({ payments });
  });

  app.post('/api/admin/payments/:id/approve', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const paymentId = req.params.id;
    if (!isValidId(paymentId)) {
      res.status(400).json({ error: 'ID pembayaran tidak valid.' });
      return;
    }
    const entry = getPaymentRequestsList().find((p) => p.id === paymentId);
    if (!entry) {
      res.status(404).json({ error: 'Data pembayaran tidak ditemukan.' });
      return;
    }
    const adminNote = clampString(req.body?.adminNote, 200);
    const now = Date.now();
    entry.status = 'approved';
    entry.adminNote = adminNote;
    entry.reviewedAt = now;
    entry.updatedAt = now;

    const target = store.users.find((u) => u.uid === entry.uid);
    if (target) {
      target.isVip = true;
      target.updatedAt = now;
    }
    await flushSaveAsync();
    broadcastAll({ type: 'sync:directory' });
    res.json({
      payment: serializePaymentRequest(entry),
      user: target ? toAdminUserRow(target) : null,
    });
  });

  app.post('/api/admin/payments/:id/reject', requireAdmin, async (req, res) => {
    if (!isAllowedOriginOrHeader(req)) {
      res.status(403).json({ error: 'Permintaan tidak valid.' });
      return;
    }
    const paymentId = req.params.id;
    if (!isValidId(paymentId)) {
      res.status(400).json({ error: 'ID pembayaran tidak valid.' });
      return;
    }
    const entry = getPaymentRequestsList().find((p) => p.id === paymentId);
    if (!entry) {
      res.status(404).json({ error: 'Data pembayaran tidak ditemukan.' });
      return;
    }
    const adminNote = clampString(req.body?.adminNote, 200);
    const now = Date.now();
    entry.status = 'rejected';
    entry.adminNote = adminNote || 'Pembayaran tidak dapat diverifikasi.';
    entry.reviewedAt = now;
    entry.updatedAt = now;
    await flushSaveAsync();
    res.json({ payment: serializePaymentRequest(entry) });
  });

  const server = http.createServer(app);
  setupWebSocketServer(server);

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const handleShutdown = () => {
    flushSave();
    const finalize = () => {
      server.close(() => {
        process.exit(0);
      });
    };
    if (pgStorage.isReady()) {
      pgStorage.close().finally(finalize);
    } else {
      finalize();
    }
    setTimeout(() => process.exit(0), 4000).unref();
  };
  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);

  server.listen(PORT, '0.0.0.0', () => {
    const persistent = pgStorage.isReady();
    const storageDesc = persistent ? 'postgres' : `file: ${DATA_DIR}`;
    console.log(
      `SapaChat server running on http://0.0.0.0:${PORT} (storage: ${storageDesc}, users: ${store.users.length}, sessions: ${store.sessions.length})`
    );
    if (!persistent) {
      console.warn(
        '[PERINGATAN] DATABASE_URL belum aktif! Data akun/chat disimpan di disk lokal sementara dan akan hilang setiap kali Render deploy ulang atau restart.'
      );
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
