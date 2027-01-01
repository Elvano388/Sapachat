import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { Avatar } from './Avatar';
import { LIMITS, type PublicUser } from '../types/chat';

interface NewGroupModalProps {
  contacts: PublicUser[];
  onlineUids: Set<string>;
  onClose: () => void;
  onCreate: (name: string, description: string, memberUids: string[]) => Promise<void>;
}

export function NewGroupModal({ contacts, onlineUids, onClose, onCreate }: NewGroupModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);

  const toggleMember = (uid: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else if (next.size < LIMITS.MAX_PARTICIPANTS - 1) {
        next.add(uid);
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      await onCreate(name.trim(), description.trim(), Array.from(selected));
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl overflow-hidden shadow-2xl"
      >
        <div className="px-5 py-4 bg-[#F0F2F5] dark:bg-[#202C33] flex items-center justify-between border-b border-[#E9EDEF] dark:border-[#222E35]">
          <h2 className="text-base font-semibold text-[#111B21] dark:text-[#E9EDEF]">
            Buat Grup Baru
          </h2>
          <button
            type="button"
            aria-label="Tutup"
            onClick={onClose}
            className="w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-black/5 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
              Nama Grup
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, LIMITS.CHAT_NAME_MAX))}
              placeholder="Contoh: Keluarga Besar, Tim Proyek"
              className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
              Deskripsi (opsional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value.slice(0, LIMITS.CHAT_DESC_MAX))}
              placeholder="Tujuan atau catatan singkat grup"
              className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
            />
          </div>

          <div>
            <p className="text-xs font-medium text-[#667781] dark:text-[#8696A0] mb-2">
              Pilih Anggota ({selected.size} dipilih)
            </p>
            <div className="max-h-56 overflow-y-auto divide-y divide-[#F0F2F5] dark:divide-[#202C33] border border-[#E9EDEF] dark:border-[#222E35] rounded-xl">
              {contacts.length === 0 ? (
                <p className="p-4 text-xs text-[#667781] dark:text-[#8696A0] text-center">
                  Anda tetap bisa membuat grup sekarang dan menambah anggota nanti.
                </p>
              ) : (
                contacts.map((user) => {
                  const picked = selected.has(user.uid);
                  return (
                    <button
                      key={user.uid}
                      type="button"
                      onClick={() => toggleMember(user.uid)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] cursor-pointer text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={user.displayName}
                          src={user.photoURL}
                          seed={user.uid}
                          size="xs"
                          isOnline={onlineUids.has(user.uid)}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                            {user.displayName}
                          </p>
                          <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                            @{user.handle}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                          picked
                            ? 'bg-[#00A884] text-white'
                            : 'border border-[#8696A0]/50'
                        }`}
                      >
                        {picked && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-lg text-sm font-medium text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!name.trim() || creating}
              className="h-10 px-5 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
            >
              {creating ? 'Membuat...' : 'Buat Grup'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
