import { Archive, BellOff, Phone, Pin, Star, Video, X } from 'lucide-react';
import { Avatar } from './Avatar';
import { formatTimeHHMM } from '../lib/format';
import type { CallMode, ChatDoc, MemberPrefDoc, MessageDoc, PublicUser } from '../types/chat';

interface ChatInfoDrawerProps {
  chat: ChatDoc;
  currentUser: PublicUser;
  peer: PublicUser | null;
  members: PublicUser[];
  pref: MemberPrefDoc | undefined;
  starredMessages: MessageDoc[];
  onlineUids: Set<string>;
  onClose: () => void;
  onStartCall: (mode: CallMode) => void;
  onTogglePref: (field: 'pinned' | 'muted' | 'archived') => void;
}

export function ChatInfoDrawer({
  chat,
  currentUser,
  peer,
  members,
  pref,
  starredMessages,
  onlineUids,
  onClose,
  onStartCall,
  onTogglePref,
}: ChatInfoDrawerProps) {
  const title =
    chat.type === 'self'
      ? 'Pesan Tersimpan'
      : chat.type === 'group'
      ? chat.name
      : peer?.displayName || 'Pengguna SapaChat';

  const subtitle =
    chat.type === 'self'
      ? 'Catatan pribadi Anda'
      : chat.type === 'group'
      ? `Grup · ${chat.participantIds.length} anggota`
      : peer
      ? `@${peer.handle}`
      : '';

  return (
    <aside className="w-full md:w-[340px] shrink-0 h-full bg-white dark:bg-[#111B21] border-l border-[#E9EDEF] dark:border-[#222E35] flex flex-col">
      <header className="h-[60px] shrink-0 px-4 bg-[#F0F2F5] dark:bg-[#202C33] border-b border-[#E9EDEF] dark:border-[#222E35] flex items-center gap-3">
        <button
          type="button"
          aria-label="Tutup info obrolan"
          onClick={onClose}
          className="w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
        <h2 className="text-[15px] font-semibold text-[#111B21] dark:text-[#E9EDEF]">
          {chat.type === 'group' ? 'Info Grup' : 'Info Kontak'}
        </h2>
      </header>

      <div className="flex-1 overflow-y-auto divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
        <div className="p-6 flex flex-col items-center text-center">
          <Avatar
            name={title}
            src={chat.type === 'group' ? chat.avatarURL : peer?.photoURL}
            seed={chat.id}
            size="xl"
            isOnline={chat.type === 'direct' && Boolean(peer && onlineUids.has(peer.uid))}
            isGroup={chat.type === 'group'}
            isSelf={chat.type === 'self'}
          />
          <h3 className="mt-4 text-lg font-bold text-[#111B21] dark:text-[#E9EDEF]">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">{subtitle}</p>
          )}
          {(chat.type === 'group' ? chat.description : peer?.about) && (
            <p className="mt-3 text-sm text-[#54656F] dark:text-[#AEBAC1]">
              {chat.type === 'group' ? chat.description : peer?.about}
            </p>
          )}

          {chat.type === 'direct' && peer && (
            <div className="mt-5 flex items-center gap-4">
              <button
                type="button"
                onClick={() => onStartCall('audio')}
                className="flex flex-col items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E9EDEF] dark:hover:bg-[#2A3942] text-[#008069] dark:text-[#00A884] text-xs font-medium cursor-pointer"
              >
                <Phone className="w-5 h-5" />
                Suara
              </button>
              <button
                type="button"
                onClick={() => onStartCall('video')}
                className="flex flex-col items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E9EDEF] dark:hover:bg-[#2A3942] text-[#008069] dark:text-[#00A884] text-xs font-medium cursor-pointer"
              >
                <Video className="w-5 h-5" />
                Video
              </button>
            </div>
          )}
        </div>

        <div className="p-3 space-y-1">
          <button
            type="button"
            onClick={() => onTogglePref('pinned')}
            className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Pin className="w-4 h-4 text-[#667781]" />
              Sematkan obrolan
            </span>
            <span className="text-xs font-medium text-[#008069] dark:text-[#00A884]">
              {pref?.pinned ? 'Aktif' : 'Nonaktif'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onTogglePref('muted')}
            className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <BellOff className="w-4 h-4 text-[#667781]" />
              Bisukan notifikasi
            </span>
            <span className="text-xs font-medium text-[#008069] dark:text-[#00A884]">
              {pref?.muted ? 'Aktif' : 'Nonaktif'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onTogglePref('archived')}
            className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-sm text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] cursor-pointer"
          >
            <span className="flex items-center gap-3">
              <Archive className="w-4 h-4 text-[#667781]" />
              {pref?.archived ? 'Keluarkan dari arsip' : 'Arsipkan obrolan'}
            </span>
            <span className="text-xs font-medium text-[#008069] dark:text-[#00A884]">
              {pref?.archived ? 'Diarsip' : 'Normal'}
            </span>
          </button>
        </div>

        {chat.type === 'group' && (
          <div className="p-4">
            <p className="text-xs font-semibold text-[#667781] dark:text-[#8696A0] mb-3">
              Anggota Grup ({members.length})
            </p>
            <ul className="space-y-2.5">
              {members.map((m) => (
                <li key={m.uid} className="flex items-center gap-3">
                  <Avatar
                    name={m.displayName}
                    src={m.photoURL}
                    seed={m.uid}
                    size="xs"
                    isOnline={onlineUids.has(m.uid)}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                      {m.uid === currentUser.uid ? 'Anda' : m.displayName}
                    </p>
                    <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                      @{m.handle}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="p-4">
          <p className="text-xs font-semibold text-[#667781] dark:text-[#8696A0] mb-2.5 flex items-center gap-1.5">
            <Star className="w-3.5 h-3.5" />
            Pesan Berbintang ({starredMessages.length})
          </p>
          {starredMessages.length === 0 ? (
            <p className="text-xs text-[#667781] dark:text-[#8696A0]">
              Klik pesan lalu pilih &ldquo;Bintangi pesan&rdquo; untuk menyimpannya di sini.
            </p>
          ) : (
            <ul className="space-y-2">
              {starredMessages.slice(0, 8).map((msg) => (
                <li
                  key={msg.id}
                  className="p-2.5 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-xs"
                >
                  <div className="flex items-center justify-between text-[#667781] dark:text-[#8696A0] mb-1">
                    <span className="font-semibold text-[#008069] dark:text-[#00A884]">
                      {msg.senderId === currentUser.uid ? 'Anda' : msg.senderName}
                    </span>
                    <span className="font-mono-tabular">{formatTimeHHMM(msg.createdAt)}</span>
                  </div>
                  <p className="text-[#111B21] dark:text-[#E9EDEF] line-clamp-3">{msg.text}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
