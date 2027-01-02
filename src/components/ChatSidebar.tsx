import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Archive,
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  CircleDashed,
  Copy,
  Crown,
  Image as ImageIcon,
  Loader2,
  Lock,
  MessageSquareText,
  Mic,
  MapPin,
  Moon,
  MoreVertical,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Pin,
  Plus,
  Search,
  Sun,
  Trash2,
  Type,
  User,
  UserPlus,
  Users,
  Video,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';
import { useAuthMediaUrl } from '../hooks/useAuthMediaUrl';
import {
  formatChatListTime,
  formatDuration,
  formatRelativeTime,
  isProfileComplete,
  toDate,
} from '../lib/format';
import {
  LIMITS,
  type CallLogDoc,
  type CallMode,
  type ChatDoc,
  type ChatFilter,
  type MemberPrefDoc,
  type PublicUser,
  type SavedContactDoc,
  type SidebarTab,
  type StatusDoc,
  type TypingState,
} from '../types/chat';

interface ChatSidebarProps {
  currentUser: PublicUser;
  userEmail: string;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  profileLocked?: boolean;
  chats: ChatDoc[];
  selectedChatId: string | null;
  onSelectChat: (chatId: string) => void;
  memberPrefs: Record<string, MemberPrefDoc>;
  peerLastReadAt?: Record<string, number>;
  directory: PublicUser[];
  savedContacts: SavedContactDoc[];
  onlineUids: Set<string>;
  typingByChat: Record<string, TypingState>;
  callLogs: CallLogDoc[];
  statuses: StatusDoc[];
  darkMode: boolean;
  onToggleTheme: () => void;
  onStartDirectChat: (user: PublicUser) => void;
  onSaveContact: (name: string, phone: string) => Promise<void>;
  onDeleteSavedContact: (contactId: string) => Promise<void>;
  onOpenSelfChat: () => void;
  onOpenNewGroup: () => void;
  onStartCall: (chatId: string, peer: PublicUser, mode: CallMode) => void;
  onCreateStatus: (text: string, bgColor: string) => Promise<void>;
  onCreateMediaStatus: (
    blob: Blob,
    mimeType: string,
    caption: string,
    bgColor: string
  ) => Promise<void>;
  onDeleteStatus: (statusId: string) => Promise<void>;
  onViewStatus: (status: StatusDoc) => void;
  onSaveProfile: (updates: {
    displayName: string;
    handle: string;
    phone?: string;
    about: string;
    isDiscoverable: boolean;
  }) => Promise<void>;
  onUploadAvatar: (imageBase64: string) => Promise<void>;
  onRemoveAvatar: () => Promise<void>;
  onSignOut: () => void;
  onCopyInviteLink: () => void;
  onOpenTopUp: () => void;
  copiedInvite: boolean;
}

const STATUS_COLORS = ['#008069', '#1F5F5B', '#2C4251', '#7C3E66', '#9A5B25', '#3B4D71'];
const MAX_STATUS_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_STATUS_VIDEO_BYTES = 15 * 1024 * 1024;
const MAX_STATUS_VIDEO_SECONDS = 60;

function StatusRingThumbnail({ status }: { status: StatusDoc }) {
  const isImage = status.mediaType === 'image' && Boolean(status.mediaURL);
  const { url } = useAuthMediaUrl(isImage ? status.mediaURL : null);

  if (isImage && url) {
    return (
      <div className="p-0.5 rounded-full ring-2 ring-[#00A884] shrink-0">
        <img
          src={url}
          alt={status.text || status.authorName}
          className="w-10 h-10 rounded-full object-cover bg-[#DFE5E7] dark:bg-[#2A3942]"
        />
      </div>
    );
  }

  return (
    <div className="relative p-0.5 rounded-full ring-2 ring-[#00A884] shrink-0">
      <Avatar
        name={status.authorName}
        src={status.authorPhotoURL}
        seed={status.authorId}
        size="sm"
      />
      {status.mediaType === 'video' && (
        <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-[#008069] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#111B21]">
          <Video className="w-2.5 h-2.5" />
        </span>
      )}
    </div>
  );
}

export function ChatSidebar({
  currentUser,
  userEmail,
  activeTab,
  onTabChange,
  profileLocked = false,
  chats,
  selectedChatId,
  onSelectChat,
  memberPrefs,
  peerLastReadAt = {},
  directory,
  savedContacts,
  onlineUids,
  typingByChat,
  callLogs,
  statuses,
  darkMode,
  onToggleTheme,
  onStartDirectChat,
  onSaveContact,
  onDeleteSavedContact,
  onOpenSelfChat,
  onOpenNewGroup,
  onStartCall,
  onCreateStatus,
  onCreateMediaStatus,
  onDeleteStatus,
  onViewStatus,
  onSaveProfile,
  onUploadAvatar,
  onRemoveAvatar,
  onSignOut,
  onCopyInviteLink,
  onOpenTopUp,
  copiedInvite,
}: ChatSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showHeaderMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setShowHeaderMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowHeaderMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showHeaderMenu]);

  // Status composer state
  const [statusMode, setStatusMode] = useState<'text' | 'image' | 'video'>('text');
  const [statusDraft, setStatusDraft] = useState('');
  const [statusColor, setStatusColor] = useState(STATUS_COLORS[0]);
  const [statusMediaBlob, setStatusMediaBlob] = useState<Blob | null>(null);
  const [statusMediaMime, setStatusMediaMime] = useState('');
  const [statusPreviewUrl, setStatusPreviewUrl] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [postingStatus, setPostingStatus] = useState(false);
  const statusImageInputRef = useRef<HTMLInputElement | null>(null);
  const statusVideoInputRef = useRef<HTMLInputElement | null>(null);

  // Saved contact composer state
  const [showAddContact, setShowAddContact] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [savingContact, setSavingContact] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<string | null>(null);
  const [contactError, setContactError] = useState<string | null>(null);

  // Profile editor state
  const [editName, setEditName] = useState(currentUser.displayName);
  const [editPhone, setEditPhone] = useState(currentUser.phone || '');
  const [editAbout, setEditAbout] = useState(currentUser.about);
  const [editDiscoverable, setEditDiscoverable] = useState(currentUser.isDiscoverable);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<string | null>(null);
  const [profileFeedbackIsError, setProfileFeedbackIsError] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditName(currentUser.displayName);
    setEditPhone(currentUser.phone || '');
    setEditAbout(currentUser.about);
    setEditDiscoverable(currentUser.isDiscoverable);
    setProfileFeedback(null);
    setProfileFeedbackIsError(false);
  }, [currentUser.uid]);

  const fieldsLocked = Boolean(
    currentUser.profileLocked || isProfileComplete(currentUser)
  );

  const resizeImageToDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('File bukan gambar yang valid.'));
        img.onload = () => {
          const size = 256;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Browser tidak mendukung pengolahan gambar.'));
            return;
          }
          // Center-crop square
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const handleAvatarFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProfileFeedback('Pilih file foto (JPG, PNG, atau WebP).');
      return;
    }
    setUploadingAvatar(true);
    setProfileFeedback(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      await onUploadAvatar(dataUrl);
      setProfileFeedback('Foto profil diperbarui.');
    } catch (err) {
      setProfileFeedback(
        err instanceof Error ? err.message : 'Gagal mengunggah foto profil.'
      );
    } finally {
      setUploadingAvatar(false);
    }
  };

  const userMap = useMemo(() => {
    const map = new Map<string, PublicUser>();
    map.set(currentUser.uid, currentUser);
    for (const u of directory) {
      map.set(u.uid, u);
    }
    return map;
  }, [currentUser, directory]);

  const getChatMeta = (chat: ChatDoc) => {
    if (chat.type === 'self') {
      return {
        title: 'Pesan Tersimpan',
        photoURL: '',
        peer: null as PublicUser | null,
        isOnline: false,
      };
    }
    if (chat.type === 'group') {
      return {
        title: chat.name || 'Grup',
        photoURL: chat.avatarURL,
        peer: null as PublicUser | null,
        isOnline: false,
      };
    }
    const peerUid = chat.participantIds.find((id) => id !== currentUser.uid) || currentUser.uid;
    const peer = userMap.get(peerUid) || null;
    return {
      title: peer?.displayName || 'Pengguna SapaChat',
      photoURL: peer?.photoURL || '',
      peer,
      isOnline: onlineUids.has(peerUid),
    };
  };

  const isUnread = (chat: ChatDoc): boolean => {
    if (chat.id === selectedChatId) return false;
    if (!chat.lastMessageSenderId || chat.lastMessageSenderId === currentUser.uid) return false;
    const pref = memberPrefs[chat.id];
    const chatUpdated = toDate(chat.updatedAt)?.getTime() || 0;
    const lastRead = toDate(pref?.lastReadAt)?.getTime() || 0;
    return chatUpdated > lastRead;
  };

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...chats]
      .filter((chat) => {
        const pref = memberPrefs[chat.id];
        const archived = Boolean(pref?.archived);
        if (chatFilter === 'archived') {
          if (!archived) return false;
        } else if (archived) {
          return false;
        }
        if (chatFilter === 'unread' && !isUnread(chat)) return false;
        if (chatFilter === 'groups' && chat.type !== 'group') return false;
        if (!q) return true;
        const meta = getChatMeta(chat);
        return (
          meta.title.toLowerCase().includes(q) ||
          chat.lastMessageText.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pinA = memberPrefs[a.id]?.pinned ? 1 : 0;
        const pinB = memberPrefs[b.id]?.pinned ? 1 : 0;
        if (pinA !== pinB) return pinB - pinA;
        const ta = toDate(a.updatedAt)?.getTime() || 0;
        const tb = toDate(b.updatedAt)?.getTime() || 0;
        return tb - ta;
      });
  }, [chats, chatFilter, memberPrefs, searchQuery, userMap, onlineUids, selectedChatId]);

  const filteredSavedContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    return savedContacts.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (qDigits.length >= 2 && c.normalizedPhone.includes(qDigits)) ||
        (c.matchedUser?.displayName.toLowerCase().includes(q) ?? false) ||
        (c.matchedUser?.handle.toLowerCase().includes(q) ?? false)
      );
    });
  }, [savedContacts, searchQuery]);

  const unregisteredSavedContacts = useMemo(
    () => filteredSavedContacts.filter((c) => !c.matchedUser),
    [filteredSavedContacts]
  );

  const registeredSavedContacts = useMemo(() => {
    return filteredSavedContacts
      .filter((c): c is SavedContactDoc & { matchedUser: PublicUser } => c.matchedUser !== null)
      .map((contact) => ({
        contact,
        user: userMap.get(contact.matchedUser.uid) || contact.matchedUser,
      }))
      .sort((a, b) => {
        const oa = onlineUids.has(a.user.uid) ? 1 : 0;
        const ob = onlineUids.has(b.user.uid) ? 1 : 0;
        if (oa !== ob) return ob - oa;
        return a.contact.name.localeCompare(b.contact.name, 'id');
      });
  }, [filteredSavedContacts, onlineUids, userMap]);

  const handleAddContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setContactFeedback(null);
    const cleanName = newContactName.trim();
    const digits = newContactPhone.replace(/\D/g, '');
    if (!cleanName) {
      setContactError('Nama kontak tidak boleh kosong.');
      return;
    }
    if (digits.length < 8) {
      setContactError('Masukkan No HP yang valid (minimal 8 angka).');
      return;
    }
    setSavingContact(true);
    try {
      await onSaveContact(cleanName, newContactPhone.trim());
      setNewContactName('');
      setNewContactPhone('');
      setContactFeedback('Nomor kontak berhasil disimpan.');
      setShowAddContact(false);
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Gagal menyimpan kontak.');
    } finally {
      setSavingContact(false);
    }
  };

  const archivedCount = useMemo(
    () => chats.filter((c) => memberPrefs[c.id]?.archived).length,
    [chats, memberPrefs]
  );

  const unreadCount = useMemo(
    () => chats.filter((c) => !memberPrefs[c.id]?.archived && isUnread(c)).length,
    [chats, memberPrefs, selectedChatId]
  );

  const activeStatuses = useMemo(() => {
    const now = Date.now();
    return statuses.filter((s) => {
      const exp = toDate(s.expiresAt)?.getTime() || now + 1000;
      return exp > now;
    });
  }, [statuses]);

  const clearStatusMedia = () => {
    if (statusPreviewUrl) {
      URL.revokeObjectURL(statusPreviewUrl);
    }
    setStatusPreviewUrl(null);
    setStatusMediaBlob(null);
    setStatusMediaMime('');
    setStatusError(null);
    if (statusImageInputRef.current) statusImageInputRef.current.value = '';
    if (statusVideoInputRef.current) statusVideoInputRef.current.value = '';
  };

  const handleSwitchStatusMode = (mode: 'text' | 'image' | 'video') => {
    if (mode === statusMode) return;
    clearStatusMedia();
    setStatusMode(mode);
  };

  const compressStatusImage = (file: File): Promise<{ blob: Blob; mime: string }> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Gagal membaca foto.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('File bukan gambar yang valid.'));
        img.onload = () => {
          const maxDim = 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ blob: file, mime: file.type || 'image/jpeg' });
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (outBlob) => {
              if (!outBlob) {
                resolve({ blob: file, mime: file.type || 'image/jpeg' });
                return;
              }
              resolve({ blob: outBlob, mime: 'image/jpeg' });
            },
            'image/jpeg',
            0.85
          );
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const handlePickStatusImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusError(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setStatusError('Format foto tidak didukung. Gunakan JPG, PNG, atau WebP.');
      e.target.value = '';
      return;
    }
    try {
      const compressed = await compressStatusImage(file);
      if (compressed.blob.size > MAX_STATUS_IMAGE_BYTES) {
        setStatusError('Ukuran foto terlalu besar (maksimal 5 MB).');
        e.target.value = '';
        return;
      }
      if (statusPreviewUrl) URL.revokeObjectURL(statusPreviewUrl);
      const preview = URL.createObjectURL(compressed.blob);
      setStatusMediaBlob(compressed.blob);
      setStatusMediaMime(compressed.mime);
      setStatusPreviewUrl(preview);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Gagal memproses foto.');
      e.target.value = '';
    }
  };

  const handlePickStatusVideo = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusError(null);
    const cleanType = file.type.split(';')[0].trim().toLowerCase();
    if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(cleanType)) {
      setStatusError('Format video tidak didukung. Gunakan MP4, WebM, atau MOV.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_STATUS_VIDEO_BYTES) {
      setStatusError('Ukuran video terlalu besar (maksimal 15 MB).');
      e.target.value = '';
      return;
    }
    if (statusPreviewUrl) URL.revokeObjectURL(statusPreviewUrl);
    const preview = URL.createObjectURL(file);
    setStatusMediaBlob(file);
    setStatusMediaMime(cleanType);
    setStatusPreviewUrl(preview);
  };

  const handleStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (postingStatus) return;
    setStatusError(null);

    if (statusMode === 'text') {
      if (!statusDraft.trim()) return;
      setPostingStatus(true);
      try {
        await onCreateStatus(statusDraft.trim(), statusColor);
        setStatusDraft('');
      } catch (err) {
        setStatusError(err instanceof Error ? err.message : 'Gagal mengirim status.');
      } finally {
        setPostingStatus(false);
      }
      return;
    }

    if (!statusMediaBlob) {
      setStatusError(statusMode === 'image' ? 'Pilih foto terlebih dahulu.' : 'Pilih video terlebih dahulu.');
      return;
    }

    setPostingStatus(true);
    try {
      await onCreateMediaStatus(
        statusMediaBlob,
        statusMediaMime || statusMediaBlob.type,
        statusDraft.trim(),
        '#111B21'
      );
      setStatusDraft('');
      clearStatusMedia();
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Gagal mengunggah media status.');
    } finally {
      setPostingStatus(false);
    }
  };

  const handleProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldsLocked) {
      const cleanName = editName.trim();
      const phoneDigits = editPhone.replace(/\D/g, '');
      if (cleanName.length < 2) {
        setProfileFeedbackIsError(true);
        setProfileFeedback('Nama pengguna minimal 2 karakter.');
        return;
      }
      if (phoneDigits.length < 8) {
        setProfileFeedbackIsError(true);
        setProfileFeedback('Masukkan No HP yang valid (minimal 8 angka).');
        return;
      }
    }
    setSavingProfile(true);
    setProfileFeedback(null);
    setProfileFeedbackIsError(false);
    try {
      await onSaveProfile({
        displayName: fieldsLocked ? currentUser.displayName : editName.trim(),
        handle: currentUser.handle,
        phone: fieldsLocked ? currentUser.phone || '' : editPhone.trim(),
        about: fieldsLocked ? currentUser.about : editAbout,
        isDiscoverable: editDiscoverable,
      });
      setProfileFeedbackIsError(false);
      setProfileFeedback(fieldsLocked ? 'Pengaturan tersimpan.' : 'Profil tersimpan.');
    } catch {
      setProfileFeedbackIsError(true);
      setProfileFeedback('Gagal menyimpan perubahan.');
    } finally {
      setSavingProfile(false);
    }
  };

  const navItems: { id: SidebarTab; label: string; icon: typeof MessageSquareText }[] = [
    { id: 'chats', label: 'Obrolan', icon: MessageSquareText },
    { id: 'status', label: 'Status', icon: CircleDashed },
    { id: 'calls', label: 'Panggilan', icon: Phone },
  ];

  const handleOpenProfile = () => {
    setEditName(currentUser.displayName);
    setEditPhone(currentUser.phone || '');
    setEditAbout(currentUser.about);
    setEditDiscoverable(currentUser.isDiscoverable);
    setProfileFeedback(null);
    setProfileFeedbackIsError(false);
    onTabChange('profile');
  };

  return (
    <div className="flex h-full w-full bg-white dark:bg-[#111B21] border-r border-[#E9EDEF] dark:border-[#222E35] flex-col md:flex-row">
      {/* Desktop Slim Icon Navigation Rail */}
      <nav
        aria-label="Navigasi utama"
        className="hidden md:flex flex-col items-center justify-between w-[64px] shrink-0 py-3 bg-[#F0F2F5] dark:bg-[#202C33] border-r border-[#E9EDEF] dark:border-[#222E35]"
      >
        <div className="flex flex-col items-center gap-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={profileLocked}
                title={
                  profileLocked
                    ? 'Lengkapi Nama Pengguna & No HP terlebih dahulu'
                    : item.label
                }
                aria-label={item.label}
                onClick={() => onTabChange(item.id)}
                className={`relative w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
                  profileLocked
                    ? 'opacity-40 cursor-not-allowed text-[#54656F] dark:text-[#AEBAC1]'
                    : active
                    ? 'bg-[#D9FDD3] dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884] cursor-pointer'
                    : 'text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer'
                }`}
              >
                <Icon className="w-5 h-5" />
                {!profileLocked && item.id === 'chats' && unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00A884] text-white text-[10px] font-semibold flex items-center justify-center font-mono-tabular">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            title={darkMode ? 'Mode terang' : 'Mode gelap'}
            aria-label={darkMode ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
            onClick={onToggleTheme}
            className="w-11 h-11 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
          <button
            type="button"
            title="Profil saya"
            aria-label="Buka profil saya"
            onClick={handleOpenProfile}
            className={`p-1 rounded-full transition-colors cursor-pointer ${
              activeTab === 'profile' ? 'ring-2 ring-[#00A884]' : ''
            }`}
          >
            <Avatar
              name={currentUser.displayName}
              src={currentUser.photoURL}
              seed={currentUser.uid}
              size="xs"
            />
          </button>
        </div>
      </nav>

      {/* Main Sidebar Panel */}
      <div className="relative flex-1 flex flex-col min-w-0 h-full">
        {/* Top Sidebar Header */}
        <header className="h-[60px] shrink-0 px-4 flex items-center justify-between gap-2 bg-white dark:bg-[#111B21]">
          <h1 className="text-[20px] font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF] truncate">
            {activeTab === 'chats' && 'SapaChat'}
            {activeTab === 'status' && 'Status'}
            {activeTab === 'calls' && 'Panggilan'}
            {activeTab === 'contacts' && 'Kontak'}
            {activeTab === 'profile' && 'Profil'}
          </h1>

          <div className="flex items-center gap-1 shrink-0">
            <PWAInstallButton variant="compact" />
            {activeTab === 'contacts' && (
              <button
                type="button"
                title="Buat grup baru"
                aria-label="Buat grup baru"
                onClick={onOpenNewGroup}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] transition-colors cursor-pointer"
              >
                <Plus className="w-5 h-5" />
              </button>
            )}
            <div ref={headerMenuRef} className="relative">
              <button
                type="button"
                title="Menu"
                aria-label="Menu"
                aria-expanded={showHeaderMenu}
                aria-haspopup="menu"
                onClick={() => setShowHeaderMenu((v) => !v)}
                className="w-10 h-10 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] transition-colors cursor-pointer"
              >
                <MoreVertical className="w-5 h-5" />
              </button>

              {showHeaderMenu && (
                <div
                  role="menu"
                  className="absolute right-0 top-11 z-40 w-52 rounded-xl bg-white dark:bg-[#233138] border border-[#E9EDEF] dark:border-[#2A3942] shadow-lg py-1.5"
                >
                  {!profileLocked && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenNewGroup();
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                      >
                        <Users className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                        <span>Grup baru</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onTabChange('contacts');
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                      >
                        <UserPlus className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                        <span>Kontak baru</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowHeaderMenu(false);
                          onOpenSelfChat();
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                      >
                        <MessageSquareText className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                        <span>Pesan tersimpan</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onOpenTopUp();
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                  >
                    <Crown
                      className={`w-4 h-4 ${
                        currentUser.isVip
                          ? 'text-amber-500'
                          : 'text-[#54656F] dark:text-[#AEBAC1]'
                      }`}
                    />
                    <span>Langganan VIP</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onToggleTheme();
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                  >
                    {darkMode ? (
                      <Sun className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                    ) : (
                      <Moon className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                    )}
                    <span>{darkMode ? 'Mode terang' : 'Mode gelap'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowHeaderMenu(false);
                      onTabChange('profile');
                    }}
                    className="w-full px-4 py-2.5 text-left text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#182229] flex items-center gap-3 cursor-pointer"
                  >
                    <User className="w-4 h-4 text-[#54656F] dark:text-[#AEBAC1]" />
                    <span>Profil</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Search Input (for chats & contacts) */}
        {(activeTab === 'chats' || activeTab === 'contacts') && (
          <div className="px-3 pb-2 shrink-0">
            <div className="flex items-center gap-3 h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33]">
              <Search className="w-4 h-4 text-[#54656F] dark:text-[#8696A0] shrink-0" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === 'chats'
                    ? 'Cari atau mulai obrolan baru'
                    : 'Cari nama atau handle...'
                }
                className="w-full bg-transparent text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder-[#667781] dark:placeholder-[#8696A0] focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* Interactive Filter Tabs for Chats */}
        {activeTab === 'chats' && (
          <div className="px-3 pb-2.5 flex items-center gap-1.5 overflow-x-auto shrink-0 border-b border-[#E9EDEF] dark:border-[#222E35]">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'unread', label: unreadCount > 0 ? `Belum dibaca (${unreadCount})` : 'Belum dibaca' },
                { id: 'groups', label: 'Grup' },
                { id: 'archived', label: archivedCount > 0 ? `Arsip (${archivedCount})` : 'Arsip' },
              ] as { id: ChatFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setChatFilter(tab.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  chatFilter === tab.id
                    ? 'bg-[#D9FDD3] dark:bg-[#0A332C] text-[#008069] dark:text-[#00A884]'
                    : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:bg-[#E9EDEF] dark:hover:bg-[#2A3942]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        {/* Scrollable Content Area */}
        <div
          className={`flex-1 overflow-y-auto ${
            activeTab === 'chats' ? 'pb-36 md:pb-24' : 'pb-16 md:pb-0'
          }`}
        >
          {/* TAB 1: CHATS */}
          {activeTab === 'chats' && (
            <>
              {filteredChats.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                    {chatFilter === 'archived'
                      ? 'Belum ada obrolan di arsip'
                      : chatFilter === 'unread'
                      ? 'Semua obrolan sudah dibaca'
                      : chatFilter === 'groups'
                      ? 'Belum ada grup yang dibuat'
                      : 'Belum ada obrolan'}
                  </p>
                  <p className="mt-1.5 text-xs text-[#667781] dark:text-[#8696A0]">
                    Pilih kontak untuk mulai berkirim pesan atau buat catatan pribadi Anda.
                  </p>
                  <div className="mt-5 flex flex-col gap-2 max-w-[220px] mx-auto">
                    <button
                      type="button"
                      onClick={() => onTabChange('contacts')}
                      className="h-10 px-4 rounded-lg bg-[#008069] hover:bg-[#006B58] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Cari Kontak Baru
                    </button>
                    <button
                      type="button"
                      onClick={onOpenSelfChat}
                      className="h-10 px-4 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] text-xs font-medium hover:bg-[#E9EDEF] dark:hover:bg-[#2A3942] transition-colors cursor-pointer"
                    >
                      Buka Pesan Tersimpan
                    </button>
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                  {filteredChats.map((chat) => {
                    const meta = getChatMeta(chat);
                    const pref = memberPrefs[chat.id];
                    const selected = chat.id === selectedChatId;
                    const unread = isUnread(chat);
                    const typing = typingByChat[chat.id];
                    const isMine = chat.lastMessageSenderId === currentUser.uid;

                    return (
                      <li key={chat.id}>
                        <button
                          type="button"
                          onClick={() => onSelectChat(chat.id)}
                          className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer min-h-[70px] ${
                            selected
                              ? 'bg-[#F0F2F5] dark:bg-[#2A3942]'
                              : 'hover:bg-[#F5F6F6] dark:hover:bg-[#202C33]'
                          }`}
                        >
                          <Avatar
                            name={meta.title}
                            src={meta.photoURL}
                            seed={chat.id}
                            size="md"
                            isOnline={meta.isOnline}
                            isGroup={chat.type === 'group'}
                            isSelf={chat.type === 'self'}
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[15px] truncate ${
                                  unread
                                    ? 'font-semibold text-[#111B21] dark:text-[#E9EDEF]'
                                    : 'font-medium text-[#111B21] dark:text-[#E9EDEF]'
                                }`}
                              >
                                {meta.title}
                              </span>
                              <span
                                className={`text-[11px] font-mono-tabular shrink-0 ${
                                  unread
                                    ? 'text-[#00A884] font-semibold'
                                    : 'text-[#667781] dark:text-[#8696A0]'
                                }`}
                              >
                                {formatChatListTime(chat.updatedAt)}
                              </span>
                            </div>

                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1 min-w-0 text-[13px] text-[#667781] dark:text-[#8696A0]">
                                {typing ? (
                                  <span className="text-[#008069] dark:text-[#00A884] font-medium truncate">
                                    {chat.type === 'group'
                                      ? `${typing.name} mengetik...`
                                      : 'sedang mengetik...'}
                                  </span>
                                ) : (
                                  <>
                                    {isMine && chat.lastMessageType !== 'system' && (() => {
                                      const lastMsgTime = toDate(chat.updatedAt)?.getTime() || 0;
                                      const peerReadTime = peerLastReadAt[chat.id] || 0;
                                      const isRead =
                                        chat.type === 'self' ||
                                        (peerReadTime > 0 && lastMsgTime > 0 && peerReadTime >= lastMsgTime);
                                      return (
                                        <CheckCheck
                                          className={`w-4 h-4 shrink-0 ${
                                            isRead
                                              ? 'text-[#53BDEB]'
                                              : 'text-[#667781] dark:text-[#8696A0]'
                                          }`}
                                        />
                                      );
                                    })()}
                                    {chat.lastMessageType === 'voice' && (
                                      <Mic className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    {chat.lastMessageType === 'location' && (
                                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    {chat.lastMessageType === 'call' && (
                                      <Phone className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span className="truncate">
                                      {chat.lastMessageText || 'Belum ada pesan'}
                                    </span>
                                  </>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 text-[#8696A0]">
                                {pref?.muted && <VolumeX className="w-3.5 h-3.5" />}
                                {pref?.pinned && <Pin className="w-3.5 h-3.5 rotate-45" />}
                                {pref?.archived && <Archive className="w-3.5 h-3.5" />}
                                {unread && (
                                  <span className="w-2.5 h-2.5 rounded-full bg-[#00A884]" aria-label="Pesan belum dibaca" />
                                )}
                              </div>
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}

          {/* TAB 2: STATUS (24h Stories - Teks, Foto, Video) */}
          {activeTab === 'status' && (
            <div className="p-4 space-y-5">
              <form
                onSubmit={handleStatusSubmit}
                className="p-4 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-3"
              >
                <div className="flex items-center gap-3">
                  <Avatar
                    name={currentUser.displayName}
                    src={currentUser.photoURL}
                    seed={currentUser.uid}
                    size="sm"
                  />
                  <div>
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      Buat Status Saya
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Foto, video, atau teks · aktif 24 jam
                    </p>
                  </div>
                </div>

                {/* Mode switcher */}
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-white/80 dark:bg-[#111B21]/60">
                  {([
                    { id: 'text', label: 'Teks', icon: Type },
                    { id: 'image', label: 'Foto', icon: ImageIcon },
                    { id: 'video', label: 'Video', icon: Video },
                  ] as const).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleSwitchStatusMode(id)}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                        statusMode === id
                          ? 'bg-[#008069] text-white shadow-xs'
                          : 'text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {statusMode === 'text' ? (
                  <>
                    <textarea
                      value={statusDraft}
                      onChange={(e) => setStatusDraft(e.target.value.slice(0, LIMITS.STATUS_TEXT_MAX))}
                      rows={3}
                      placeholder="Tulis kabar singkat Anda hari ini..."
                      className="w-full rounded-xl p-3 text-sm text-white placeholder-white/75 focus:outline-none resize-none"
                      style={{ backgroundColor: statusColor }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {STATUS_COLORS.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => setStatusColor(hex)}
                            aria-label={`Pilih warna ${hex}`}
                            className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                              statusColor === hex ? 'scale-110 ring-2 ring-offset-1 ring-[#111B21] dark:ring-white dark:ring-offset-[#202C33]' : ''
                            }`}
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                      <button
                        type="submit"
                        disabled={!statusDraft.trim() || postingStatus}
                        className="px-4 py-2 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {postingStatus ? 'Mengirim...' : 'Bagikan'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2.5">
                    <input
                      ref={statusImageInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePickStatusImage}
                      className="hidden"
                    />
                    <input
                      ref={statusVideoInputRef}
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime"
                      onChange={handlePickStatusVideo}
                      className="hidden"
                    />

                    {!statusPreviewUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          statusMode === 'image'
                            ? statusImageInputRef.current?.click()
                            : statusVideoInputRef.current?.click()
                        }
                        className="w-full py-7 px-4 rounded-xl border-2 border-dashed border-[#00A884]/45 hover:border-[#008069] bg-white/60 dark:bg-[#111B21]/40 flex flex-col items-center justify-center gap-1.5 text-[#54656F] dark:text-[#AEBAC1] cursor-pointer transition-colors"
                      >
                        {statusMode === 'image' ? (
                          <ImageIcon className="w-7 h-7 text-[#008069] dark:text-[#00A884]" />
                        ) : (
                          <Video className="w-7 h-7 text-[#008069] dark:text-[#00A884]" />
                        )}
                        <span className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                          {statusMode === 'image' ? 'Pilih Foto dari Galeri / Kamera' : 'Pilih Video dari Galeri / Kamera'}
                        </span>
                        <span className="text-[11px] text-[#667781] dark:text-[#8696A0]">
                          {statusMode === 'image'
                            ? 'JPG, PNG, atau WebP · maks. 5 MB'
                            : 'MP4, WebM, atau MOV · maks. 15 MB & 60 detik'}
                        </span>
                      </button>
                    ) : (
                      <div className="relative rounded-xl overflow-hidden bg-[#111B21] flex items-center justify-center max-h-60">
                        {statusMode === 'image' ? (
                          <img
                            src={statusPreviewUrl}
                            alt="Pratinjau status foto"
                            className="w-full max-h-60 object-contain"
                          />
                        ) : (
                          <video
                            src={statusPreviewUrl}
                            controls
                            playsInline
                            muted
                            onLoadedMetadata={(e) => {
                              const dur = e.currentTarget.duration;
                              if (Number.isFinite(dur) && dur > MAX_STATUS_VIDEO_SECONDS) {
                                setStatusError('Durasi video maksimal 60 detik.');
                                setStatusMediaBlob(null);
                                URL.revokeObjectURL(statusPreviewUrl);
                                setStatusPreviewUrl(null);
                                if (statusVideoInputRef.current) statusVideoInputRef.current.value = '';
                              }
                            }}
                            className="w-full max-h-60 object-contain bg-black"
                          />
                        )}
                        <button
                          type="button"
                          onClick={clearStatusMedia}
                          aria-label="Hapus media"
                          className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <input
                      type="text"
                      value={statusDraft}
                      onChange={(e) => setStatusDraft(e.target.value.slice(0, LIMITS.STATUS_TEXT_MAX))}
                      placeholder="Tambahkan keterangan (opsional)..."
                      className="w-full rounded-lg px-3 py-2 text-xs bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none focus:ring-1 focus:ring-[#00A884]"
                    />

                    <div className="flex items-center justify-end gap-2">
                      {statusPreviewUrl && (
                        <button
                          type="button"
                          disabled={postingStatus}
                          onClick={() =>
                            statusMode === 'image'
                              ? statusImageInputRef.current?.click()
                              : statusVideoInputRef.current?.click()
                          }
                          className="px-3 py-2 rounded-lg text-xs font-medium text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                        >
                          Ganti
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={!statusMediaBlob || postingStatus}
                        className="px-4 py-2 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {postingStatus && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{postingStatus ? 'Mengunggah...' : 'Bagikan'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {statusError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-3 py-2">
                    {statusError}
                  </p>
                )}
              </form>

              <div>
                <p className="text-xs font-semibold text-[#667781] dark:text-[#8696A0] mb-2">
                  Pembaruan Terbaru
                </p>
                {activeStatuses.length === 0 ? (
                  <p className="text-sm text-[#667781] dark:text-[#8696A0] py-6 text-center">
                    Belum ada status aktif dalam 24 jam terakhir.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {activeStatuses.map((status) => {
                      const summary =
                        status.mediaType === 'image'
                          ? status.text
                            ? `Foto · ${status.text}`
                            : 'Foto'
                          : status.mediaType === 'video'
                          ? status.text
                            ? `Video · ${status.text}`
                            : 'Video'
                          : status.text;
                      return (
                        <li
                          key={status.id}
                          className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => onViewStatus(status)}
                            className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                          >
                            <StatusRingThumbnail status={status} />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                                {status.authorId === currentUser.uid ? 'Saya' : status.authorName}
                              </p>
                              <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate flex items-center gap-1">
                                {status.mediaType === 'image' && <ImageIcon className="w-3 h-3 shrink-0" />}
                                {status.mediaType === 'video' && <Video className="w-3 h-3 shrink-0" />}
                                <span className="truncate">
                                  {summary} · {formatRelativeTime(status.createdAt)}
                                </span>
                              </p>
                            </div>
                          </button>
                          {status.authorId === currentUser.uid && (
                            <button
                              type="button"
                              title="Hapus status"
                              aria-label="Hapus status"
                              onClick={() => onDeleteStatus(status.id)}
                              className="w-9 h-9 rounded-full flex items-center justify-center text-[#667781] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: CALLS */}
          {activeTab === 'calls' && (
            <div className="p-3">
              {callLogs.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <Phone className="w-10 h-10 mx-auto text-[#8696A0]/60" />
                  <p className="mt-3 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                    Belum ada riwayat panggilan
                  </p>
                  <p className="mt-1 text-xs text-[#667781] dark:text-[#8696A0]">
                    Panggilan video atau suara yang Anda lakukan akan tercatat otomatis di sini.
                  </p>
                  <button
                    type="button"
                    onClick={() => onTabChange('contacts')}
                    className="mt-5 h-10 px-4 rounded-lg bg-[#008069] hover:bg-[#006B58] text-white text-xs font-semibold cursor-pointer"
                  >
                    Pilih Kontak untuk Menelepon
                  </button>
                </div>
              ) : (
                <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                  {callLogs.map((log) => {
                    const isOutgoing = log.callerId === currentUser.uid;
                    const peerId = isOutgoing ? log.calleeId : log.callerId;
                    const peerName = isOutgoing ? log.calleeName : log.callerName;
                    const peer = userMap.get(peerId);
                    const isMissed = log.status === 'missed' || log.status === 'rejected';
                    return (
                      <li
                        key={log.id}
                        className="px-2 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            name={peerName}
                            src={peer?.photoURL}
                            seed={peerId}
                            size="sm"
                            isOnline={onlineUids.has(peerId)}
                          />
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-medium truncate ${
                                isMissed
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-[#111B21] dark:text-[#E9EDEF]'
                              }`}
                            >
                              {peerName}
                            </p>
                            <div className="flex items-center gap-1.5 text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">
                              {isMissed ? (
                                <PhoneMissed className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              ) : isOutgoing ? (
                                <PhoneOutgoing className="w-3.5 h-3.5 text-[#00A884] shrink-0" />
                              ) : (
                                <PhoneIncoming className="w-3.5 h-3.5 text-[#00A884] shrink-0" />
                              )}
                              <span className="truncate font-mono-tabular">
                                {log.status === 'rejected'
                                  ? 'Ditolak'
                                  : log.status === 'missed'
                                  ? 'Tak terjawab'
                                  : log.durationSec > 0
                                  ? formatDuration(log.durationSec)
                                  : 'Terhubung'}
                                {' · '}
                                {formatChatListTime(log.createdAt)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {peer && (
                          <button
                            type="button"
                            title={log.mode === 'video' ? 'Panggil video lagi' : 'Panggil suara lagi'}
                            onClick={() => onStartCall(log.chatId, peer, log.mode)}
                            className="w-10 h-10 rounded-full flex items-center justify-center text-[#008069] dark:text-[#00A884] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer shrink-0"
                          >
                            {log.mode === 'video' ? (
                              <Video className="w-5 h-5" />
                            ) : (
                              <Phone className="w-5 h-5" />
                            )}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* TAB 4: CONTACTS */}
          {activeTab === 'contacts' && (
            <div className="pb-4">
              <div className="px-3 py-2 space-y-1 border-b border-[#E9EDEF] dark:border-[#222E35]">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddContact((v) => !v);
                    setContactError(null);
                    setContactFeedback(null);
                  }}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors cursor-pointer text-left"
                >
                  <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                    <UserPlus className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      Kontak baru
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Simpan nomor HP teman seperti di WA
                    </p>
                  </div>
                </button>

                {showAddContact && (
                  <form
                    onSubmit={(e) => void handleAddContactSubmit(e)}
                    className="mx-1 mt-1 mb-2 p-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] space-y-2.5"
                  >
                    <div>
                      <label className="block text-[11px] font-medium text-[#008069] dark:text-[#00A884] mb-1">
                        Nama Kontak
                      </label>
                      <input
                        type="text"
                        value={newContactName}
                        onChange={(e) =>
                          setNewContactName(e.target.value.slice(0, LIMITS.DISPLAY_NAME_MAX))
                        }
                        placeholder="Contoh: Budi"
                        required
                        className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#008069] dark:text-[#00A884] mb-1">
                        No HP
                      </label>
                      <input
                        type="tel"
                        inputMode="tel"
                        value={newContactPhone}
                        onChange={(e) =>
                          setNewContactPhone(
                            e.target.value.replace(/[^\d+\s-]/g, '').slice(0, LIMITS.PHONE_MAX)
                          )
                        }
                        placeholder="Contoh: 081234567890"
                        required
                        className="w-full h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] text-sm text-[#111B21] dark:text-[#E9EDEF] font-mono-tabular focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                      />
                    </div>
                    {contactError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">{contactError}</p>
                    )}
                    <div className="flex items-center justify-end gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddContact(false);
                          setContactError(null);
                        }}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        disabled={savingContact}
                        className="px-4 py-1.5 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                      >
                        {savingContact ? 'Menyimpan...' : 'Simpan Nomor'}
                      </button>
                    </div>
                  </form>
                )}

                {contactFeedback && !showAddContact && (
                  <p className="mx-2.5 text-xs font-medium text-[#008069] dark:text-[#00A884]">
                    {contactFeedback}
                  </p>
                )}

                <button
                  type="button"
                  onClick={onOpenNewGroup}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors cursor-pointer text-left"
                >
                  <div className="w-10 h-10 rounded-full bg-[#00A884] text-white flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      Grup baru
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Obrolan hingga 20 anggota
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onOpenSelfChat}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors cursor-pointer text-left"
                >
                  <Avatar name="Pesan Tersimpan" size="sm" isSelf />
                  <div>
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      Pesan Tersimpan (Saya)
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Catatan pribadi lintas perangkat
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onCopyInviteLink}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors cursor-pointer text-left"
                >
                  <div className="w-10 h-10 rounded-full bg-[#F0F2F5] dark:bg-[#202C33] text-[#008069] dark:text-[#00A884] flex items-center justify-center shrink-0">
                    {copiedInvite ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                      {copiedInvite ? 'Tautan undangan disalin' : 'Undang teman lewat tautan'}
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Bagikan agar bisa chat &amp; video call bareng
                    </p>
                  </div>
                </button>
              </div>

              {/* Unregistered Saved Phone Contacts Section */}
              {unregisteredSavedContacts.length > 0 && (
                <>
                  <div className="px-4 pt-4 pb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-[#008069] dark:text-[#00A884]">
                      Kontak Tersimpan ({unregisteredSavedContacts.length})
                    </p>
                  </div>
                  <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                    {unregisteredSavedContacts.map((contact) => (
                      <li
                        key={contact.id}
                        className="px-4 py-2.5 flex items-center gap-2 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={onCopyInviteLink}
                          className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                        >
                          <Avatar
                            name={contact.name}
                            seed={contact.normalizedPhone}
                            size="sm"
                            isOnline={false}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                              {contact.name}
                            </p>
                            <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate font-mono-tabular">
                              {contact.phone}
                              <span className="font-sans"> · Belum terdaftar</span>
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={onCopyInviteLink}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[#008069] dark:text-[#00A884] hover:bg-[#00A884]/10 cursor-pointer shrink-0"
                        >
                          Undang
                        </button>
                        <button
                          type="button"
                          title="Hapus kontak"
                          aria-label="Hapus kontak"
                          onClick={() => void onDeleteSavedContact(contact.id)}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-[#667781] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              <div className="px-4 pt-4 pb-2 flex items-center justify-between">
                <p className="text-xs font-semibold text-[#008069] dark:text-[#00A884]">
                  Pengguna Terdaftar ({registeredSavedContacts.length})
                </p>
              </div>

              {registeredSavedContacts.length === 0 ? (
                <div className="px-6 py-8 text-center">
                  <p className="text-sm text-[#111B21] dark:text-[#E9EDEF] font-medium">
                    Belum ada nomor tersimpan yang terdaftar
                  </p>
                  <p className="mt-1.5 text-xs text-[#667781] dark:text-[#8696A0] leading-relaxed">
                    Ketuk Kontak baru di atas untuk menyimpan nomor HP teman. Nomor yang sudah terdaftar di SapaChat akan otomatis muncul di sini.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                  {registeredSavedContacts.map(({ contact, user }) => (
                    <li
                      key={contact.id}
                      className="px-4 py-2.5 flex items-center gap-2 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onStartDirectChat(user)}
                        className="flex-1 flex items-center gap-3 text-left min-w-0 cursor-pointer"
                      >
                        <Avatar
                          name={contact.name}
                          src={user.photoURL}
                          seed={user.uid}
                          size="sm"
                          isOnline={onlineUids.has(user.uid)}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate">
                            {contact.name}
                          </p>
                          <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate">
                            <span className="font-mono-tabular">{contact.phone}</span>
                            {' · '}
                            {onlineUids.has(user.uid) ? 'Online' : user.about}
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        title="Hapus kontak"
                        aria-label="Hapus kontak"
                        onClick={() => void onDeleteSavedContact(contact.id)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#667781] hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* TAB 5: PROFILE */}
          {activeTab === 'profile' && (
            <form onSubmit={handleProfileSubmit} className="p-5 space-y-5">
              <div className="flex flex-col items-center text-center pt-2">
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleAvatarFileChange(e)}
                  className="hidden"
                />
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    title="Ubah foto profil"
                    aria-label="Ubah foto profil"
                    className="relative rounded-full focus:outline-none focus:ring-2 focus:ring-[#00A884] cursor-pointer disabled:opacity-70"
                  >
                    <Avatar
                      name={currentUser.displayName}
                      src={currentUser.photoURL}
                      seed={currentUser.uid}
                      size="xl"
                    />
                    <span className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#008069] hover:bg-[#006B58] text-white flex items-center justify-center ring-2 ring-white dark:ring-[#111B21] transition-colors">
                      {uploadingAvatar ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Camera className="w-4 h-4" />
                      )}
                    </span>
                  </button>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    className="px-3 py-1 rounded-lg bg-[#00A884]/15 hover:bg-[#00A884]/25 text-[#008069] dark:text-[#00A884] text-xs font-semibold cursor-pointer transition-colors disabled:opacity-60"
                  >
                    {uploadingAvatar ? 'Mengunggah...' : 'Ubah Foto'}
                  </button>
                </div>
                <p className="mt-2.5 text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  {currentUser.displayName}
                </p>
                <p
                  className={`text-xs mt-0.5 inline-flex items-center gap-1 font-semibold ${
                    currentUser.isVip
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-[#667781] dark:text-[#8696A0]'
                  }`}
                >
                  <Crown className="w-3.5 h-3.5" />
                  <span>{currentUser.isVip ? 'VIP' : 'Belum VIP'}</span>
                </p>
              </div>

              {profileLocked && (
                <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                  Lengkapi <strong>Nama Pengguna</strong> dan <strong>No HP</strong> terlebih dahulu untuk membuka menu Obrolan, Status, dan Panggilan. Setelah disimpan, Nama Pengguna, No HP, dan Info tidak dapat diubah lagi.
                </div>
              )}

              {!profileLocked && fieldsLocked && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] border border-[#E9EDEF] dark:border-[#2A3942] text-xs text-[#54656F] dark:text-[#AEBAC1] flex items-center gap-2 leading-relaxed">
                  <Lock className="w-3.5 h-3.5 shrink-0 text-[#008069] dark:text-[#00A884]" />
                  <span>Nama Pengguna, No HP, dan Info sudah tersimpan dan terkunci permanen.</span>
                </div>
              )}

              <div className="space-y-4">
                {!fieldsLocked && (
                  <>
                    <div>
                      <label className="flex items-center justify-between text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                        <span>Nama Pengguna</span>
                      </label>
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value.slice(0, LIMITS.DISPLAY_NAME_MAX))}
                        placeholder="Masukkan nama pengguna"
                        required
                        className="w-full h-10 px-3 rounded-lg text-sm focus:outline-none bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] focus:ring-2 focus:ring-[#00A884]"
                      />
                    </div>

                    <div>
                      <label className="flex items-center justify-between text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                        <span>No HP</span>
                      </label>
                      <input
                        type="tel"
                        inputMode="tel"
                        value={editPhone}
                        onChange={(e) =>
                          setEditPhone(
                            e.target.value.replace(/[^\d+\s-]/g, '').slice(0, LIMITS.PHONE_MAX)
                          )
                        }
                        placeholder="Contoh: 081234567890"
                        required
                        className="w-full h-10 px-3 rounded-lg text-sm font-mono-tabular focus:outline-none bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] focus:ring-2 focus:ring-[#00A884]"
                      />
                    </div>

                    <div>
                      <label className="flex items-center justify-between text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                        <span>Info</span>
                      </label>
                      <input
                        type="text"
                        value={editAbout}
                        onChange={(e) => setEditAbout(e.target.value.slice(0, LIMITS.ABOUT_MAX))}
                        placeholder="Tulis info singkat"
                        className="w-full h-10 px-3 rounded-lg text-sm focus:outline-none bg-[#F0F2F5] dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] focus:ring-2 focus:ring-[#00A884]"
                      />
                    </div>
                  </>
                )}

                <label className="flex items-center justify-between gap-3 py-1 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                      Tampilkan di daftar kontak
                    </p>
                    <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                      Pengguna lain dapat menemukan handle Anda
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={editDiscoverable}
                    onChange={(e) => setEditDiscoverable(e.target.checked)}
                    className="w-4 h-4 accent-[#00A884]"
                  />
                </label>
              </div>

              {profileFeedback && (
                <p
                  className={`text-xs font-medium ${
                    profileFeedbackIsError
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-[#008069] dark:text-[#00A884]'
                  }`}
                >
                  {profileFeedback}
                </p>
              )}

              <button
                type="submit"
                disabled={
                  savingProfile ||
                  (fieldsLocked && editDiscoverable === currentUser.isDiscoverable)
                }
                className="w-full h-11 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {savingProfile
                  ? 'Menyimpan...'
                  : profileLocked
                  ? 'Simpan & Mulai Chat'
                  : 'Simpan Pengaturan'}
              </button>

              <div className="pt-4 border-t border-[#E9EDEF] dark:border-[#222E35] space-y-2">
                <button
                  type="button"
                  onClick={onOpenTopUp}
                  className="w-full h-10 px-3 rounded-lg flex items-center justify-between text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Crown
                      className={`w-4 h-4 ${
                        currentUser.isVip
                          ? 'text-amber-500'
                          : 'text-[#667781] dark:text-[#8696A0]'
                      }`}
                    />
                    <span>Langganan</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`text-xs font-semibold ${
                        currentUser.isVip
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-[#667781] dark:text-[#8696A0]'
                      }`}
                    >
                      {currentUser.isVip ? 'VIP' : 'Reguler'}
                    </span>
                    <ChevronRight className="w-4 h-4 text-[#667781] dark:text-[#8696A0]" />
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* WhatsApp-style Floating New Chat Button (Chats tab) */}
        {activeTab === 'chats' && (
          <button
            type="button"
            title="Mulai obrolan baru"
            aria-label="Mulai obrolan baru"
            onClick={() => onTabChange('contacts')}
            className="absolute bottom-20 right-4 md:bottom-5 md:right-5 z-20 w-14 h-14 rounded-2xl bg-[#1DA851] hover:bg-[#179647] active:scale-95 text-[#1DA851] hover:text-[#179647] shadow-lg shadow-black/20 flex items-center justify-center transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#1DA851]"
          >
            <svg
              viewBox="0 0 24 24"
              className="w-7 h-7"
              aria-hidden="true"
            >
              <path
                fill="#FFFFFF"
                d="M2.2 5.2c0-.44.36-.8.8-.8h15.6c1.66 0 3 1.34 3 3v8.4c0 1.66-1.34 3-3 3H7.4c-1.66 0-3-1.34-3-3V8.6L2.37 5.74A.8.8 0 0 1 2.2 5.2Z"
              />
              <path
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="round"
                d="M13 8.2v6.8M9.6 11.6h6.8"
              />
            </svg>
          </button>
        )}

        {/* Mobile Bottom Tab Bar */}
        <nav
          aria-label="Navigasi seluler"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-[#111B21]/95 backdrop-blur-md border-t border-[#E9EDEF] dark:border-[#222E35] grid grid-cols-3 items-center"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={profileLocked}
                title={
                  profileLocked
                    ? 'Lengkapi Nama Pengguna & No HP terlebih dahulu'
                    : item.label
                }
                onClick={() => onTabChange(item.id)}
                className={`relative h-full flex flex-col items-center justify-center gap-0.5 ${
                  profileLocked
                    ? 'opacity-40 cursor-not-allowed text-[#667781] dark:text-[#8696A0]'
                    : active
                    ? 'text-[#008069] dark:text-[#00A884] cursor-pointer'
                    : 'text-[#667781] dark:text-[#8696A0] cursor-pointer'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium">{item.label}</span>
                {!profileLocked && item.id === 'chats' && unreadCount > 0 && (
                  <span className="absolute top-2 right-4 w-2 h-2 rounded-full bg-[#00A884]" />
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
