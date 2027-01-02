import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Copy,
  Info,
  MapPin,
  Mic,
  Pause,
  Pencil,
  Phone,
  Play,
  Reply,
  Search,
  Send,
  Square,
  Star,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { getSessionToken } from '../lib/api';
import {
  formatDayLabel,
  formatDuration,
  formatTimeHHMM,
  isSameDay,
} from '../lib/format';
import {
  LIMITS,
  type CallMode,
  type ChatDoc,
  type MessageDoc,
  type PublicUser,
  type TypingState,
} from '../types/chat';

interface ChatWindowProps {
  chat: ChatDoc;
  currentUser: PublicUser;
  peer: PublicUser | null;
  members?: PublicUser[];
  memberCount: number;
  messages: MessageDoc[];
  isPeerOnline: boolean;
  peerLastReadAt?: number;
  typing: TypingState | undefined;
  onBackMobile: () => void;
  onSendText: (text: string, replyTo?: { id: string; text: string; sender: string } | null) => Promise<void>;
  onSendVoice: (audioBase64: string, durationSec: number) => Promise<void>;
  onSendLocation: (lat: number, lng: number, label: string) => Promise<void>;
  onEditMessage: (messageId: string, newText: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onToggleReaction: (message: MessageDoc, emoji: string) => Promise<void>;
  onToggleStar: (message: MessageDoc) => Promise<void>;
  onTypingChange: (isTyping: boolean) => void;
  onStartCall: (mode: CallMode) => void;
  onOpenInfo: () => void;
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function getVoiceBars(seed: string, count = 28): number[] {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash = (hash * 1664525 + 1013904223) >>> 0;
    const wave = (hash % 100) / 100;
    // Create natural pauses (tiny dots) and speech bursts like WhatsApp
    if (wave < 0.24) {
      bars.push(14);
    } else if (wave < 0.45) {
      bars.push(28 + Math.round(((hash >> 8) % 18)));
    } else {
      bars.push(48 + Math.round(((hash >> 12) % 44)));
    }
  }
  return bars;
}

export function ChatWindow({
  chat,
  currentUser,
  peer,
  members = [],
  memberCount,
  messages,
  isPeerOnline,
  peerLastReadAt = 0,
  typing,
  onBackMobile,
  onSendText,
  onSendVoice,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onToggleStar,
  onTypingChange,
  onStartCall,
  onOpenInfo,
}: ChatWindowProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTarget, setReplyTarget] = useState<MessageDoc | null>(null);
  const [editTarget, setEditTarget] = useState<MessageDoc | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeMenuMsgId, setActiveMenuMsgId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [locError, setLocError] = useState<string | null>(null);

  // Voice recording & playback state
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [loadingVoiceId, setLoadingVoiceId] = useState<string | null>(null);
  const [voiceProgress, setVoiceProgress] = useState<Record<string, { current: number; duration: number }>>({});
  const pendingSeekRef = useRef<Map<string, number>>(new Map());
  const localAudioUrlsRef = useRef<Map<string, string>>(new Map());
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recStartRef = useRef<number>(0);
  const recTimerRef = useRef<number | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const chatTitle =
    chat.type === 'self'
      ? 'Pesan Tersimpan'
      : chat.type === 'group'
      ? chat.name || 'Grup'
      : peer?.displayName || 'Pengguna SapaChat';

  const subtitle = (() => {
    if (typing) {
      return chat.type === 'group'
        ? `${typing.name} sedang mengetik...`
        : 'sedang mengetik...';
    }
    if (chat.type === 'self') return 'Ruang catatan pribadi Anda';
    if (chat.type === 'group') return `${memberCount} anggota`;
    return isPeerOnline ? 'online' : peer?.about || 'terakhir dilihat baru saja';
  })();

  const filteredMessages = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter((m) => m.text.toLowerCase().includes(q));
  }, [messages, searchTerm]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, chat.id]);

  useEffect(() => {
    setDraft('');
    setReplyTarget(null);
    setEditTarget(null);
    setShowSearch(false);
    setSearchTerm('');
    setActiveMenuMsgId(null);
    setLocError(null);
    audioPlayerRef.current?.pause();
    audioPlayerRef.current = null;
    setPlayingVoiceId(null);
    setLoadingVoiceId(null);
  }, [chat.id]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
      if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
      if (audioPlayerRef.current) audioPlayerRef.current.pause();
    };
  }, []);

  const handleDraftChange = (value: string) => {
    setDraft(value.slice(0, LIMITS.MESSAGE_TEXT_MAX));
    if (chat.type !== 'self') {
      onTypingChange(true);
      if (typingTimeoutRef.current !== null) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => onTypingChange(false), 2200);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setSending(true);
    onTypingChange(false);
    try {
      if (editTarget) {
        await onEditMessage(editTarget.id, text);
        setEditTarget(null);
      } else {
        await onSendText(
          text,
          replyTarget
            ? {
                id: replyTarget.id,
                text: replyTarget.text,
                sender: replyTarget.senderId === currentUser.uid ? 'Anda' : replyTarget.senderName,
              }
            : null
        );
        setReplyTarget(null);
      }
      setDraft('');
      inputRef.current?.focus();
    } finally {
      setSending(false);
    }
  };

  const handleStartRecording = async () => {
    if (recording) return;
    setLocError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenType =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ''
          : '';
      const recorder = chosenType
        ? new MediaRecorder(stream, { mimeType: chosenType })
        : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const duration = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        if (chunks.length === 0) return;
        const mime = (recorder.mimeType || chosenType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunks, { type: mime });
        if (blob.size > 2 * 1024 * 1024) {
          setLocError('Pesan suara terlalu panjang (maksimal 2 MB).');
          return;
        }
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl) {
            setLocError('Gagal membaca rekaman suara.');
            return;
          }
          void onSendVoice(dataUrl, duration).catch((err) => {
            setLocError(err instanceof Error ? err.message : 'Gagal mengirim pesan suara.');
          });
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = recorder;
      recStartRef.current = Date.now();
      setRecSeconds(0);
      setRecording(true);
      recorder.start();
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds(Math.floor((Date.now() - recStartRef.current) / 1000));
      }, 500);
    } catch {
      setLocError('Izin mikrofon diperlukan untuk merekam pesan suara.');
    }
  };

  const handleStopRecording = (cancel = false) => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    setRecSeconds(0);
    if (!recorder) return;
    if (cancel) {
      recorder.onstop = () => {
        recorder.stream.getTracks().forEach((t) => t.stop());
      };
    }
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
  };

  const handleCopyText = async (msg: MessageDoc) => {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
    setActiveMenuMsgId(null);
  };

  const groupReactions = (reactions: string[]) => {
    const counts = new Map<string, number>();
    for (const r of reactions) {
      const emoji = r.split(':')[0];
      if (!emoji) continue;
      counts.set(emoji, (counts.get(emoji) || 0) + 1);
    }
    return Array.from(counts.entries());
  };

  return (
    <div className="flex flex-col h-full w-full min-w-0 bg-[#EFEAE2] dark:bg-[#0B141A]">
      {/* Chat Top Header */}
      <header className="h-[60px] shrink-0 px-3 sm:px-4 flex items-center justify-between gap-2 bg-[#F0F2F5] dark:bg-[#202C33] border-b border-[#E9EDEF] dark:border-[#222E35] z-10">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Kembali ke daftar obrolan"
            onClick={onBackMobile}
            className="md:hidden w-10 h-10 -ml-1 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onOpenInfo}
            className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
          >
            <Avatar
              name={chatTitle}
              src={chat.type === 'group' ? chat.avatarURL : peer?.photoURL}
              seed={chat.id}
              size="sm"
              isOnline={chat.type === 'direct' && isPeerOnline}
              isGroup={chat.type === 'group'}
              isSelf={chat.type === 'self'}
            />
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate leading-tight">
                {chatTitle}
              </p>
              <p
                className={`text-xs truncate mt-0.5 ${
                  typing || (chat.type === 'direct' && isPeerOnline)
                    ? 'text-[#008069] dark:text-[#00A884] font-medium'
                    : 'text-[#667781] dark:text-[#8696A0]'
                }`}
              >
                {subtitle}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {chat.type === 'direct' && peer && (
            <>
              <button
                type="button"
                title="Panggilan Video"
                aria-label="Mulai panggilan video"
                onClick={() => onStartCall('video')}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <Video className="w-5 h-5" />
              </button>
              <button
                type="button"
                title="Panggilan Suara"
                aria-label="Mulai panggilan suara"
                onClick={() => onStartCall('audio')}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              >
                <Phone className="w-5 h-5" />
              </button>
            </>
          )}
          <button
            type="button"
            title="Cari pesan"
            aria-label="Cari pesan dalam obrolan"
            onClick={() => {
              setShowSearch((s) => !s);
              setSearchTerm('');
            }}
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              showSearch
                ? 'bg-[#D9FDD3] dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884]'
                : 'text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            <Search className="w-5 h-5" />
          </button>
          <button
            type="button"
            title="Info obrolan"
            aria-label="Buka info obrolan"
            onClick={onOpenInfo}
            className="w-10 h-10 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
          >
            <Info className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* In-Chat Search Bar */}
      {showSearch && (
        <div className="px-4 py-2 bg-white dark:bg-[#111B21] border-b border-[#E9EDEF] dark:border-[#222E35] flex items-center gap-2 shrink-0">
          <Search className="w-4 h-4 text-[#667781] shrink-0" />
          <input
            type="search"
            autoFocus
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Cari teks pesan..."
            className="flex-1 bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none"
          />
          <span className="text-xs text-[#667781] font-mono-tabular">
            {filteredMessages.length} hasil
          </span>
          <button
            type="button"
            aria-label="Tutup pencarian"
            onClick={() => {
              setShowSearch(false);
              setSearchTerm('');
            }}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#667781] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Message Canvas with Subtle Generated Doodle Wallpaper */}
      <div
        className="flex-1 overflow-y-auto px-3 sm:px-8 lg:px-14 py-4 space-y-1.5 chat-wallpaper-light"
        onClick={() => {
          if (activeMenuMsgId) setActiveMenuMsgId(null);
        }}
      >
        {filteredMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center">
            <div className="bg-white/90 dark:bg-[#182229]/90 px-5 py-3 rounded-xl text-center max-w-sm shadow-xs">
              <p className="text-xs text-[#54656F] dark:text-[#8696A0]">
                {searchTerm
                  ? 'Tidak ada pesan yang cocok dengan pencarian Anda.'
                  : 'Belum ada pesan. Kirim sapaan pertama Anda sekarang.'}
              </p>
            </div>
          </div>
        ) : (
          filteredMessages.map((msg, idx) => {
            const prev = idx > 0 ? filteredMessages[idx - 1] : null;
            const showDayDivider = !prev || !isSameDay(prev.createdAt, msg.createdAt);
            const isMine = msg.senderId === currentUser.uid;
            const isStarred = msg.starredBy?.includes(currentUser.uid);
            const reactionGroups = groupReactions(msg.reactions || []);
            const menuOpen = activeMenuMsgId === msg.id;

            return (
              <Fragment key={msg.id}>
                {showDayDivider && (
                  <div className="flex justify-center my-3">
                    <span className="px-3 py-1 rounded-lg bg-white/92 dark:bg-[#182229] text-[11px] font-medium text-[#54656F] dark:text-[#8696A0] shadow-xs">
                      {formatDayLabel(msg.createdAt)}
                    </span>
                  </div>
                )}

                {msg.type === 'system' ? (
                  <div className="flex justify-center my-2">
                    <span className="px-3.5 py-1.5 rounded-lg bg-[#FFF3C4]/90 dark:bg-[#182229] text-[12px] text-[#54656F] dark:text-[#FFD279] text-center max-w-md shadow-xs">
                      {msg.text}
                    </span>
                  </div>
                ) : (
                  <div
                    className={`flex flex-col animate-msg-in ${
                      isMine ? 'items-end' : 'items-start'
                    }`}
                  >
                    <div className="group relative max-w-[85%] sm:max-w-[70%] lg:max-w-[60%]">
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuMsgId(menuOpen ? null : msg.id);
                        }}
                        className={`relative px-3 pt-2 pb-1.5 rounded-lg shadow-xs cursor-pointer ${
                          isMine
                            ? 'bg-[#D9FDD3] dark:bg-[#005C4B] text-[#111B21] dark:text-[#E9EDEF] bubble-tail-out'
                            : 'bg-white dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] bubble-tail-in'
                        }`}
                      >
                        {/* Sender Name in Group */}
                        {chat.type === 'group' && !isMine && (
                          <p className="text-[11px] font-semibold text-[#008069] dark:text-[#00A884] mb-0.5">
                            {msg.senderName}
                          </p>
                        )}

                        {/* Reply Quote Preview */}
                        {msg.replyToId && !msg.deleted && (
                          <div className="mb-1.5 px-2.5 py-1.5 rounded bg-black/5 dark:bg-black/20">
                            <p className="text-[11px] font-semibold text-[#008069] dark:text-[#00A884]">
                              {msg.replyToSender}
                            </p>
                            <p className="text-xs text-[#54656F] dark:text-[#AEBAC1] truncate">
                              {msg.replyToText}
                            </p>
                          </div>
                        )}

                        {/* Message Body by Type */}
                        {msg.deleted ? (
                          <p className="text-[13px] italic text-[#667781] dark:text-[#8696A0]">
                            Pesan ini telah dihapus
                          </p>
                        ) : msg.type === 'voice' ? (
                          (() => {
                            const hasAudio = Boolean(
                              msg.audioURL ||
                                localAudioUrlsRef.current.get(msg.id) ||
                                localAudioUrlsRef.current.get(`last_${msg.durationSec}`)
                            );
                            const senderUser =
                              msg.senderId === currentUser.uid
                                ? currentUser
                                : members.find((m) => m.uid === msg.senderId) ||
                                  (peer?.uid === msg.senderId ? peer : null);
                            const bars = getVoiceBars(msg.id, 28);
                            const prog = voiceProgress[msg.id];
                            const totalSec =
                              prog && Number.isFinite(prog.duration) && prog.duration > 0
                                ? prog.duration
                                : Math.max(msg.durationSec || 0, 0);
                            const currentSec = prog ? Math.min(prog.current, totalSec || prog.current) : 0;
                            const isPlaying = playingVoiceId === msg.id;
                            const isLoading = loadingVoiceId === msg.id;
                            const ratio = totalSec > 0 ? Math.max(0, Math.min(1, currentSec / totalSec)) : 0;

                            const handleTogglePlay = (e: React.MouseEvent) => {
                              e.stopPropagation();
                              if (isPlaying) {
                                audioPlayerRef.current?.pause();
                                setPlayingVoiceId(null);
                                return;
                              }
                              if (
                                audioPlayerRef.current &&
                                audioPlayerRef.current.dataset.msgId === msg.id
                              ) {
                                const pending = pendingSeekRef.current.get(msg.id);
                                if (pending !== undefined && Number.isFinite(audioPlayerRef.current.duration) && audioPlayerRef.current.duration > 0) {
                                  audioPlayerRef.current.currentTime = pending * audioPlayerRef.current.duration;
                                  pendingSeekRef.current.delete(msg.id);
                                }
                                setPlayingVoiceId(msg.id);
                                void audioPlayerRef.current.play().catch(() => {
                                  setPlayingVoiceId(null);
                                  setLocError('Browser memblokir pemutaran audio.');
                                });
                                return;
                              }

                              audioPlayerRef.current?.pause();
                              audioPlayerRef.current = null;
                              setPlayingVoiceId(null);

                              const cachedUrl =
                                localAudioUrlsRef.current.get(msg.id) ||
                                localAudioUrlsRef.current.get(`last_${msg.durationSec}`);

                              const playUrl = (src: string) => {
                                const audio = new Audio(src);
                                audio.dataset.msgId = msg.id;
                                audioPlayerRef.current = audio;
                                setLoadingVoiceId(null);
                                setPlayingVoiceId(msg.id);

                                audio.onloadedmetadata = () => {
                                  const dur = Number.isFinite(audio.duration) && audio.duration > 0
                                    ? audio.duration
                                    : msg.durationSec || 0;
                                  const pending = pendingSeekRef.current.get(msg.id);
                                  if (pending !== undefined && dur > 0) {
                                    audio.currentTime = pending * dur;
                                    pendingSeekRef.current.delete(msg.id);
                                  }
                                  setVoiceProgress((prev) => ({
                                    ...prev,
                                    [msg.id]: { current: audio.currentTime || 0, duration: dur },
                                  }));
                                };

                                audio.ontimeupdate = () => {
                                  const dur = Number.isFinite(audio.duration) && audio.duration > 0
                                    ? audio.duration
                                    : msg.durationSec || 0;
                                  setVoiceProgress((prev) => ({
                                    ...prev,
                                    [msg.id]: { current: audio.currentTime || 0, duration: dur },
                                  }));
                                };

                                audio.onended = () => {
                                  setPlayingVoiceId(null);
                                  setVoiceProgress((prev) => ({
                                    ...prev,
                                    [msg.id]: {
                                      current: 0,
                                      duration:
                                        Number.isFinite(audio.duration) && audio.duration > 0
                                          ? audio.duration
                                          : msg.durationSec || 0,
                                    },
                                  }));
                                  audioPlayerRef.current = null;
                                };

                                audio.onerror = () => {
                                  setPlayingVoiceId(null);
                                  setLoadingVoiceId(null);
                                  audioPlayerRef.current = null;
                                  setLocError('Gagal memutar pesan suara.');
                                };

                                void audio.play().catch(() => {
                                  setPlayingVoiceId(null);
                                  setLoadingVoiceId(null);
                                  audioPlayerRef.current = null;
                                  setLocError('Browser memblokir pemutaran audio.');
                                });
                              };

                              if (cachedUrl) {
                                playUrl(cachedUrl);
                                return;
                              }
                              if (!msg.audioURL) {
                                setLocError('Audio pesan suara ini tidak tersedia.');
                                return;
                              }
                              const token = getSessionToken();
                              setLoadingVoiceId(msg.id);
                              void fetch(msg.audioURL, {
                                credentials: 'include',
                                headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                              })
                                .then((res) => {
                                  if (!res.ok) throw new Error('Audio tidak dapat diakses.');
                                  return res.blob();
                                })
                                .then((blob) => {
                                  const objUrl = URL.createObjectURL(blob);
                                  localAudioUrlsRef.current.set(msg.id, objUrl);
                                  playUrl(objUrl);
                                })
                                .catch(() => {
                                  setLoadingVoiceId(null);
                                  setPlayingVoiceId(null);
                                  setLocError('Gagal memuat pesan suara.');
                                });
                            };

                            const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
                              e.stopPropagation();
                              if (!hasAudio) return;
                              const rect = e.currentTarget.getBoundingClientRect();
                              if (rect.width <= 0) return;
                              const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                              const targetSec = totalSec > 0 ? clickRatio * totalSec : 0;
                              setVoiceProgress((prev) => ({
                                ...prev,
                                [msg.id]: { current: targetSec, duration: totalSec },
                              }));
                              if (
                                audioPlayerRef.current &&
                                audioPlayerRef.current.dataset.msgId === msg.id &&
                                Number.isFinite(audioPlayerRef.current.duration) &&
                                audioPlayerRef.current.duration > 0
                              ) {
                                audioPlayerRef.current.currentTime = clickRatio * audioPlayerRef.current.duration;
                              } else {
                                pendingSeekRef.current.set(msg.id, clickRatio);
                              }
                            };

                            const playBtn = (
                              <button
                                type="button"
                                aria-label={isPlaying ? 'Jeda pesan suara' : 'Putar pesan suara'}
                                disabled={!hasAudio || isLoading}
                                onClick={handleTogglePlay}
                                className="w-8 h-8 flex items-center justify-center shrink-0 text-[#667781] dark:text-[#AEBAC1] hover:text-[#3B4A54] dark:hover:text-[#E9EDEF] cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 focus:outline-none transition-colors"
                              >
                                {isLoading ? (
                                  <span className="w-5 h-5 rounded-full border-2 border-[#667781]/30 border-t-[#007AFF] animate-spin" />
                                ) : isPlaying ? (
                                  <Pause className="w-6 h-6 fill-current" />
                                ) : (
                                  <Play className="w-6 h-6 fill-current ml-0.5" />
                                )}
                              </button>
                            );

                            const waveformBlock = (
                              <div className="flex-1 min-w-[140px] sm:min-w-[168px] flex flex-col justify-center gap-0.5 pt-1.5">
                                <div
                                  role="slider"
                                  aria-label="Posisi pesan suara"
                                  aria-valuemin={0}
                                  aria-valuemax={Math.round(totalSec)}
                                  aria-valuenow={Math.round(currentSec)}
                                  tabIndex={0}
                                  onClick={handleSeek}
                                  className="relative h-7 flex items-center justify-between gap-[2px] cursor-pointer select-none"
                                >
                                  {bars.map((h, i) => {
                                    const barPos = (i + 0.5) / bars.length;
                                    const isActive = barPos <= ratio;
                                    return (
                                      <span
                                        key={i}
                                        className={`w-[2.5px] rounded-full transition-colors duration-100 shrink-0 ${
                                          isActive
                                            ? 'bg-[#667781] dark:bg-[#CFD8DC]'
                                            : 'bg-[#BFC8CC] dark:bg-[#52646D]'
                                        }`}
                                        style={{ height: `${h}%` }}
                                      />
                                    );
                                  })}
                                  <span
                                    className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full bg-[#007AFF] dark:bg-[#53BDEB] shadow-xs transition-[left] duration-75"
                                    style={{ left: `${ratio * 100}%` }}
                                  />
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[11px] leading-tight text-[#667781] dark:text-[#AEBAC1] font-mono-tabular">
                                  <span>
                                    {hasAudio
                                      ? formatDuration(isPlaying || currentSec > 0 ? currentSec : totalSec)
                                      : `Tidak tersedia · ${formatDuration(totalSec)}`}
                                  </span>
                                  <span className="flex items-center gap-1 text-[10px]">
                                    {isStarred && <Star className="w-3 h-3 fill-current" />}
                                    <span>{formatTimeHHMM(msg.createdAt)}</span>
                                    {isMine && !msg.deleted && (() => {
                                      const msgMs = typeof msg.createdAt === 'number' ? msg.createdAt : 0;
                                      const isRead =
                                        chat.type === 'self' ||
                                        (peerLastReadAt > 0 && msgMs > 0 && peerLastReadAt >= msgMs);
                                      return (
                                        <CheckCheck
                                          className={`w-3.5 h-3.5 ${
                                            isRead
                                              ? 'text-[#53BDEB]'
                                              : 'text-[#667781] dark:text-[#8696A0]'
                                          }`}
                                        />
                                      );
                                    })()}
                                  </span>
                                </div>
                              </div>
                            );

                            const avatarBlock = (
                              <div className="relative shrink-0">
                                <Avatar
                                  name={senderUser?.displayName || msg.senderName}
                                  src={senderUser?.photoURL}
                                  seed={msg.senderId}
                                  size="md"
                                />
                                <span
                                  className={`absolute -bottom-0.5 ${
                                    isMine ? '-right-1.5' : '-left-1.5'
                                  } w-5 h-5 rounded-full flex items-center justify-center ${
                                    isMine
                                      ? 'bg-[#D9FDD3] dark:bg-[#005C4B]'
                                      : 'bg-white dark:bg-[#202C33]'
                                  }`}
                                >
                                  <Mic className="w-3.5 h-3.5 stroke-[2.25] text-[#007AFF] dark:text-[#53BDEB]" />
                                </span>
                              </div>
                            );

                            return (
                              <div className="flex items-center gap-2.5 py-0.5 min-w-[248px] sm:min-w-[276px]">
                                {isMine ? (
                                  <>
                                    {avatarBlock}
                                    {playBtn}
                                    {waveformBlock}
                                  </>
                                ) : (
                                  <>
                                    {playBtn}
                                    {waveformBlock}
                                    {avatarBlock}
                                  </>
                                )}
                              </div>
                            );
                          })()
                        ) : msg.type === 'location' ? (
                          <a
                            href={`https://maps.google.com/?q=${msg.latitude},${msg.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-2.5 py-1 text-sm hover:underline"
                          >
                            <div className="w-9 h-9 rounded-lg bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] flex items-center justify-center shrink-0">
                              <MapPin className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[13px]">Lokasi Dibagikan</p>
                              <p className="text-[11px] text-[#667781] dark:text-[#8696A0] font-mono-tabular truncate">
                                {msg.locationLabel || `${msg.latitude.toFixed(4)}, ${msg.longitude.toFixed(4)}`}
                              </p>
                            </div>
                          </a>
                        ) : msg.type === 'call' ? (
                          <div className="flex items-center gap-2.5 py-0.5 text-[13px]">
                            <Phone className="w-4 h-4 text-[#008069] dark:text-[#00A884] shrink-0" />
                            <span>{msg.text}</span>
                          </div>
                        ) : (
                          <p className="text-[14px] leading-[1.45] whitespace-pre-wrap break-words pr-2">
                            {msg.text}
                          </p>
                        )}

                        {/* Timestamp + Status Row (voice note displays it inline beneath the waveform) */}
                        {(msg.type !== 'voice' || msg.deleted) && (
                          <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#667781] dark:text-[#AEBAC1] font-mono-tabular">
                            {isStarred && <Star className="w-3 h-3 fill-current" />}
                            {msg.edited && !msg.deleted && <span className="mr-0.5 font-sans">diedit</span>}
                            <span>{formatTimeHHMM(msg.createdAt)}</span>
                            {isMine && !msg.deleted && (() => {
                              const msgMs = typeof msg.createdAt === 'number' ? msg.createdAt : 0;
                              const isRead =
                                chat.type === 'self' ||
                                (peerLastReadAt > 0 && msgMs > 0 && peerLastReadAt >= msgMs);
                              return (
                                <CheckCheck
                                  className={`w-3.5 h-3.5 ${
                                    isRead
                                      ? 'text-[#53BDEB]'
                                      : 'text-[#667781] dark:text-[#8696A0]'
                                  }`}
                                />
                              );
                            })()}
                          </div>
                        )}
                      </div>

                      {/* Reactions Row */}
                      {reactionGroups.length > 0 && (
                        <div
                          className={`flex items-center gap-1 mt-0.5 ${
                            isMine ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {reactionGroups.map(([emoji, count]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onToggleReaction(msg, emoji);
                              }}
                              className="px-1.5 py-0.5 rounded-full bg-white dark:bg-[#202C33] border border-[#E9EDEF] dark:border-[#2A3942] text-xs flex items-center gap-1 cursor-pointer shadow-xs"
                            >
                              <span>{emoji}</span>
                              {count > 1 && (
                                <span className="text-[10px] text-[#667781] font-mono-tabular">
                                  {count}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Action Popover (Hover / Tap) */}
                      {menuOpen && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute z-20 top-full mt-1 bg-white dark:bg-[#233138] border border-[#E9EDEF] dark:border-[#2A3942] rounded-xl shadow-lg p-1.5 min-w-[200px] ${
                            isMine ? 'right-0' : 'left-0'
                          }`}
                        >
                          {!msg.deleted && (
                            <div className="flex items-center justify-between px-1 pb-1.5 mb-1 border-b border-[#E9EDEF] dark:border-[#2A3942]">
                              {QUICK_REACTIONS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => {
                                    void onToggleReaction(msg, emoji);
                                    setActiveMenuMsgId(null);
                                  }}
                                  className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#111B21] flex items-center justify-center text-base cursor-pointer"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}

                          {!msg.deleted && (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTarget(msg);
                                setEditTarget(null);
                                setActiveMenuMsgId(null);
                                inputRef.current?.focus();
                              }}
                              className="w-full px-3 py-2 rounded-lg text-xs text-left text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#111B21] flex items-center gap-2.5 cursor-pointer"
                            >
                              <Reply className="w-3.5 h-3.5" />
                              Balas
                            </button>
                          )}

                          {!msg.deleted && msg.type === 'text' && (
                            <button
                              type="button"
                              onClick={() => void handleCopyText(msg)}
                              className="w-full px-3 py-2 rounded-lg text-xs text-left text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#111B21] flex items-center gap-2.5 cursor-pointer"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3.5 h-3.5 text-[#00A884]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              {copiedId === msg.id ? 'Tersalin' : 'Salin teks'}
                            </button>
                          )}

                          {!msg.deleted && (
                            <button
                              type="button"
                              onClick={() => {
                                void onToggleStar(msg);
                                setActiveMenuMsgId(null);
                              }}
                              className="w-full px-3 py-2 rounded-lg text-xs text-left text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#111B21] flex items-center gap-2.5 cursor-pointer"
                            >
                              <Star className={`w-3.5 h-3.5 ${isStarred ? 'fill-current text-amber-500' : ''}`} />
                              {isStarred ? 'Hapus bintang' : 'Bintangi pesan'}
                            </button>
                          )}

                          {isMine && !msg.deleted && msg.type === 'text' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditTarget(msg);
                                setReplyTarget(null);
                                setDraft(msg.text);
                                setActiveMenuMsgId(null);
                                inputRef.current?.focus();
                              }}
                              className="w-full px-3 py-2 rounded-lg text-xs text-left text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#111B21] flex items-center gap-2.5 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit pesan
                            </button>
                          )}

                          {isMine && !msg.deleted && (
                            <button
                              type="button"
                              onClick={() => {
                                void onDeleteMessage(msg.id);
                                setActiveMenuMsgId(null);
                              }}
                              className="w-full px-3 py-2 rounded-lg text-xs text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Hapus untuk semua
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </Fragment>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Location/Mic feedback */}
      {locError && (
        <div className="px-4 py-1.5 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between shrink-0">
          <span>{locError}</span>
          <button type="button" onClick={() => setLocError(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Reply or Edit Preview Strip */}
      {(replyTarget || editTarget) && (
        <div className="px-4 py-2 bg-[#F0F2F5] dark:bg-[#202C33] border-t border-[#E9EDEF] dark:border-[#222E35] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex-1 pl-3 border-l-2 border-[#00A884]">
            <p className="text-xs font-semibold text-[#008069] dark:text-[#00A884]">
              {editTarget
                ? 'Mengedit pesan'
                : `Membalas ${
                    replyTarget?.senderId === currentUser.uid ? 'Anda' : replyTarget?.senderName
                  }`}
            </p>
            <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
              {(editTarget || replyTarget)?.text}
            </p>
          </div>
          <button
            type="button"
            aria-label="Batalkan"
            onClick={() => {
              setReplyTarget(null);
              setEditTarget(null);
              if (editTarget) setDraft('');
            }}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Bottom Composer Bar */}
      <footer className="px-2 sm:px-4 py-2.5 bg-[#F0F2F5] dark:bg-[#202C33] border-t border-[#E9EDEF] dark:border-[#222E35] flex items-end gap-2 shrink-0">
        {recording ? (
          <div className="flex-1 flex items-center justify-between gap-3 h-11 px-4 rounded-xl bg-white dark:bg-[#2A3942]">
            <button
              type="button"
              aria-label="Batalkan rekaman"
              onClick={() => handleStopRecording(true)}
              className="text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              Batal
            </button>
            <div className="flex items-center gap-2 text-sm font-mono-tabular text-[#111B21] dark:text-[#E9EDEF]">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              <span>{formatDuration(recSeconds)}</span>
            </div>
            <button
              type="button"
              onClick={() => handleStopRecording(false)}
              className="h-8 px-3 rounded-lg bg-[#008069] hover:bg-[#006B58] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              Kirim
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={handleSubmit} className="flex-1 flex items-end gap-2 min-w-0">
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                rows={1}
                placeholder="Ketik pesan"
                className="flex-1 min-h-[42px] max-h-28 px-4 py-2.5 rounded-xl bg-white dark:bg-[#2A3942] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder-[#667781] dark:placeholder-[#8696A0] focus:outline-none resize-none leading-snug"
              />

              {draft.trim() ? (
                <button
                  type="submit"
                  disabled={sending}
                  aria-label="Kirim pesan"
                  className="w-11 h-11 rounded-full bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <Send className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Rekam pesan suara"
                  onClick={() => void handleStartRecording()}
                  className="w-11 h-11 rounded-full bg-[#008069] hover:bg-[#006B58] text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <Mic className="w-5 h-5" />
                </button>
              )}
            </form>
          </>
        )}
      </footer>
    </div>
  );
}
