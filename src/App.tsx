import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Check, Crown, MessageCircle, Video, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AdminPanel } from './components/AdminPanel';
import { ChatSidebar } from './components/ChatSidebar';
import { ChatWindow } from './components/ChatWindow';
import { CallOverlay } from './components/CallOverlay';
import { NewGroupModal } from './components/NewGroupModal';
import { ChatInfoDrawer } from './components/ChatInfoDrawer';
import { StatusViewerModal } from './components/StatusViewerModal';
import { TopUpPage } from './components/TopUpPage';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  createGroupChat,
  createGuestSession,
  createMediaStatusUpdate,
  createStatusUpdate,
  deleteMessage,
  deleteSavedContact,
  deleteStatusUpdate,
  editMessage,
  ensureDirectChat,
  ensureSelfChat,
  fetchCallLogs,
  fetchChats,
  fetchDirectory,
  fetchMessages,
  fetchSavedContacts,
  fetchSession,
  fetchStatuses,
  logoutAccount,
  removeAvatar,
  saveContact,
  sendMessage,
  sendVoiceMessage,
  toggleReaction,
  toggleStarMessage,
  updatePublicProfile,
  updateUserThemePref,
  uploadAvatar,
  upsertMemberPref,
} from './lib/chatService';
import { isProfileComplete } from './lib/format';
import { useWebSocketSignaling, type WsSyncEvent } from './hooks/useWebSocketSignaling';
import { useWebRTC } from './hooks/useWebRTC';
import type {
  CallLogDoc,
  CallMode,
  ChatDoc,
  MemberPrefDoc,
  MessageDoc,
  PublicUser,
  SavedContactDoc,
  SidebarTab,
  StatusDoc,
} from './types/chat';

const LAST_TAB_KEY = 'sapachat_last_tab';
const LAST_CHAT_KEY = 'sapachat_last_chat';
const VALID_TABS: ReadonlySet<SidebarTab> = new Set([
  'chats',
  'status',
  'calls',
  'contacts',
  'profile',
]);

function readLastTab(): SidebarTab {
  try {
    const raw = localStorage.getItem(LAST_TAB_KEY) as SidebarTab | null;
    return raw && VALID_TABS.has(raw) ? raw : 'chats';
  } catch {
    return 'chats';
  }
}

function readLastChatId(): string | null {
  try {
    const raw = localStorage.getItem(LAST_CHAT_KEY);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

function SapaChatApp() {
  const [authReady, setAuthReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('sapachat_theme') === 'dark';
    } catch {
      return false;
    }
  });

  // Navigation & UI state (restored from localStorage so refresh keeps the last view)
  const [activeTab, setActiveTab] = useState<SidebarTab>(readLastTab);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(readLastChatId);
  const [showInfo, setShowInfo] = useState(false);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  const [vipCallPrompt, setVipCallPrompt] = useState<{
    mode: CallMode;
    reason: 'self' | 'peer';
    peerName?: string;
  } | null>(null);
  const [viewingStatus, setViewingStatus] = useState<StatusDoc | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  // Server real-time synced state
  const [chats, setChats] = useState<ChatDoc[]>([]);
  const [messages, setMessages] = useState<MessageDoc[]>([]);
  const [directory, setDirectory] = useState<PublicUser[]>([]);
  const [callLogs, setCallLogs] = useState<CallLogDoc[]>([]);
  const [statuses, setStatuses] = useState<StatusDoc[]>([]);
  const [savedContacts, setSavedContacts] = useState<SavedContactDoc[]>([]);
  const [memberPrefs, setMemberPrefs] = useState<Record<string, MemberPrefDoc>>({});
  const [peerLastReadAt, setPeerLastReadAt] = useState<Record<string, number>>({});

  const selectedChatIdRef = useRef<string | null>(null);
  selectedChatIdRef.current = selectedChatId;

  const activeTabRef = useRef<SidebarTab>(activeTab);
  activeTabRef.current = activeTab;
  const showInfoRef = useRef<boolean>(showInfo);
  showInfoRef.current = showInfo;
  const showNewGroupRef = useRef<boolean>(showNewGroup);
  showNewGroupRef.current = showNewGroup;
  const showTopUpRef = useRef<boolean>(showTopUp);
  showTopUpRef.current = showTopUp;
  const viewingStatusRef = useRef<StatusDoc | null>(viewingStatus);
  viewingStatusRef.current = viewingStatus;
  const statusesRef = useRef<StatusDoc[]>(statuses);
  statusesRef.current = statuses;
  const profileLocked = Boolean(currentUser && !isProfileComplete(currentUser));
  const profileLockedRef = useRef<boolean>(profileLocked);
  profileLockedRef.current = profileLocked;
  const skipPopRef = useRef(0);

  interface NavSnapshot {
    sapachat: true;
    tab: SidebarTab;
    chatId: string | null;
    info: boolean;
    newGroup: boolean;
    topUp?: boolean;
    statusId: string | null;
  }

  const makeSnapshot = (overrides: Partial<NavSnapshot> = {}): NavSnapshot => ({
    sapachat: true,
    tab: overrides.tab ?? activeTabRef.current,
    chatId: overrides.chatId !== undefined ? overrides.chatId : selectedChatIdRef.current,
    info: overrides.info !== undefined ? overrides.info : showInfoRef.current,
    newGroup: overrides.newGroup !== undefined ? overrides.newGroup : showNewGroupRef.current,
    topUp: overrides.topUp !== undefined ? overrides.topUp : showTopUpRef.current,
    statusId:
      overrides.statusId !== undefined
        ? overrides.statusId
        : viewingStatusRef.current?.id ?? null,
  });

  const sameSnapshot = (a: NavSnapshot | null, b: NavSnapshot) =>
    Boolean(
      a &&
        a.sapachat &&
        a.tab === b.tab &&
        a.chatId === b.chatId &&
        a.info === b.info &&
        a.newGroup === b.newGroup &&
        Boolean(a.topUp) === Boolean(b.topUp) &&
        a.statusId === b.statusId
    );

  const pushNav = useCallback((overrides: Partial<NavSnapshot>, replace = false) => {
    const next = makeSnapshot(overrides);
    const cur = window.history.state as NavSnapshot | null;
    if (replace) {
      window.history.replaceState(next, '');
      return;
    }
    if (!sameSnapshot(cur, next)) {
      window.history.pushState(next, '');
    }
  }, []);

  // Sync Android/browser hardware Back button with in-app views & overlays
  useEffect(() => {
    const initial: NavSnapshot = {
      sapachat: true,
      tab: activeTabRef.current,
      chatId: selectedChatIdRef.current,
      info: false,
      newGroup: false,
      statusId: null,
    };
    if (!(window.history.state && (window.history.state as NavSnapshot).sapachat)) {
      window.history.replaceState(initial, '');
    }

    const handlePopState = (e: PopStateEvent) => {
      if (skipPopRef.current > 0) {
        skipPopRef.current -= 1;
        return;
      }
      if (profileLockedRef.current) {
        setActiveTab('profile');
        setSelectedChatId(null);
        setShowInfo(false);
        setShowNewGroup(false);
        setViewingStatus(null);
        setShowTopUp(Boolean((e.state as NavSnapshot | null)?.topUp));
        pushNav(
          {
            tab: 'profile',
            chatId: null,
            info: false,
            newGroup: false,
            topUp: Boolean((e.state as NavSnapshot | null)?.topUp),
            statusId: null,
          },
          true
        );
        return;
      }
      const state = e.state as NavSnapshot | null;
      if (state && state.sapachat) {
        setActiveTab(state.tab);
        setSelectedChatId(state.chatId);
        setShowInfo(Boolean(state.info));
        setShowNewGroup(Boolean(state.newGroup));
        setShowTopUp(Boolean(state.topUp));
        setViewingStatus(
          state.statusId
            ? statusesRef.current.find((s) => s.id === state.statusId) || null
            : null
        );
        return;
      }
      // Fallback: step back one layer inside the app
      if (viewingStatusRef.current) {
        setViewingStatus(null);
      } else if (showTopUpRef.current) {
        setShowTopUp(false);
      } else if (showNewGroupRef.current) {
        setShowNewGroup(false);
      } else if (showInfoRef.current) {
        setShowInfo(false);
      } else if (selectedChatIdRef.current) {
        setSelectedChatId(null);
      } else if (activeTabRef.current !== 'chats') {
        setActiveTab('chats');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigateTab = useCallback(
    (tab: SidebarTab) => {
      if (profileLockedRef.current && tab !== 'profile') return;
      if (tab === activeTabRef.current) return;
      setActiveTab(tab);
      pushNav({ tab, chatId: selectedChatIdRef.current, info: false, newGroup: false, statusId: null });
    },
    [pushNav]
  );

  const openChat = useCallback(
    (chatId: string, nextTab?: SidebarTab) => {
      if (profileLockedRef.current) return;
      const targetTab = nextTab ?? activeTabRef.current;
      setShowInfo(false);
      setShowNewGroup(false);
      setViewingStatus(null);
      if (nextTab) setActiveTab(nextTab);
      setSelectedChatId(chatId);
      pushNav({ tab: targetTab, chatId, info: false, newGroup: false, statusId: null });
    },
    [pushNav]
  );

  const closeChat = useCallback(() => {
    setSelectedChatId(null);
    setShowInfo(false);
    const cur = window.history.state as NavSnapshot | null;
    if (cur?.sapachat && cur.chatId && !cur.info && !cur.newGroup && !cur.statusId) {
      skipPopRef.current += 1;
      window.history.back();
    } else {
      pushNav({ chatId: null, info: false }, true);
    }
  }, [pushNav]);

  const toggleInfoDrawer = useCallback(() => {
    const nextInfo = !showInfoRef.current;
    setShowInfo(nextInfo);
    if (nextInfo) {
      pushNav({ info: true });
    } else {
      const cur = window.history.state as NavSnapshot | null;
      if (cur?.sapachat && cur.info) {
        skipPopRef.current += 1;
        window.history.back();
      }
    }
  }, [pushNav]);

  const closeInfoDrawer = useCallback(() => {
    setShowInfo(false);
    const cur = window.history.state as NavSnapshot | null;
    if (cur?.sapachat && cur.info) {
      skipPopRef.current += 1;
      window.history.back();
    }
  }, []);

  const openNewGroupModal = useCallback(() => {
    if (profileLockedRef.current) return;
    setShowNewGroup(true);
    pushNav({ newGroup: true });
  }, [pushNav]);

  const closeNewGroupModal = useCallback(() => {
    setShowNewGroup(false);
    const cur = window.history.state as NavSnapshot | null;
    if (cur?.sapachat && cur.newGroup) {
      skipPopRef.current += 1;
      window.history.back();
    }
  }, []);

  const openTopUpPage = useCallback(() => {
    setShowTopUp(true);
    pushNav({ topUp: true });
  }, [pushNav]);

  const closeTopUpPage = useCallback(() => {
    setShowTopUp(false);
    const cur = window.history.state as NavSnapshot | null;
    if (cur?.sapachat && cur.topUp) {
      skipPopRef.current += 1;
      window.history.back();
    }
  }, []);

  const openStatusViewer = useCallback(
    (status: StatusDoc) => {
      if (profileLockedRef.current) return;
      setViewingStatus(status);
      pushNav({ statusId: status.id });
    },
    [pushNav]
  );

  const replaceStatusViewer = useCallback(
    (status: StatusDoc) => {
      setViewingStatus(status);
      pushNav({ statusId: status.id }, true);
    },
    [pushNav]
  );

  const closeStatusViewer = useCallback(() => {
    setViewingStatus(null);
    const cur = window.history.state as NavSnapshot | null;
    if (cur?.sapachat && cur.statusId) {
      skipPopRef.current += 1;
      window.history.back();
    }
  }, []);

  // Sync Tailwind v4 class-based dark mode on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('sapachat_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  // Restore existing session or automatically start a new guest session
  const initSession = useCallback(async () => {
    setInitError(null);
    setAuthReady(false);
    try {
      const existing = await fetchSession();
      if (existing) {
        setCurrentUser(existing.user);
        setDarkMode(existing.theme === 'dark');
        if (!isProfileComplete(existing.user)) {
          setActiveTab('profile');
          setSelectedChatId(null);
          pushNav({ tab: 'profile', chatId: null, info: false, newGroup: false, statusId: null }, true);
        }
        setAuthReady(true);
        return;
      }
      const created = await createGuestSession(darkMode ? 'dark' : 'light');
      setCurrentUser(created.user);
      setDarkMode(created.theme === 'dark');
      setActiveTab('profile');
      setSelectedChatId(null);
      pushNav({ tab: 'profile', chatId: null, info: false, newGroup: false, statusId: null }, true);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      setAuthReady(true);
    }
  }, [pushNav]);

  useEffect(() => {
    void initSession();
  }, [initSession]);

  // Keep incomplete profiles strictly on the Profile tab
  useEffect(() => {
    if (!authReady || !currentUser || !profileLocked) return;
    if (activeTab !== 'profile') {
      setActiveTab('profile');
    }
    if (selectedChatId !== null) setSelectedChatId(null);
    if (showInfo) setShowInfo(false);
    if (showNewGroup) setShowNewGroup(false);
    if (viewingStatus) setViewingStatus(null);
  }, [authReady, currentUser, profileLocked, activeTab, selectedChatId, showInfo, showNewGroup, viewingStatus]);

  // Persist last active tab and open chat so refreshing restores where the user left off
  useEffect(() => {
    if (!authReady || !currentUser || profileLocked) return;
    try {
      localStorage.setItem(LAST_TAB_KEY, activeTab);
      if (selectedChatId) {
        localStorage.setItem(LAST_CHAT_KEY, selectedChatId);
      } else {
        localStorage.removeItem(LAST_CHAT_KEY);
      }
    } catch {
      // ignore storage quota/privacy errors
    }
  }, [authReady, currentUser, profileLocked, activeTab, selectedChatId]);

  const uid = currentUser?.uid || '';

  const refreshDirectory = useCallback(async () => {
    if (!uid) return;
    try {
      const list = await fetchDirectory();
      setDirectory(list);
      const me = list.find((u) => u.uid === uid);
      if (me) setCurrentUser(me);
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  const refreshChats = useCallback(async () => {
    if (!uid) return;
    try {
      const data = await fetchChats();
      setChats(data.chats);
      setMemberPrefs((prev) => ({ ...prev, ...data.memberPrefs }));
      if (data.peerLastReadAt) {
        setPeerLastReadAt(data.peerLastReadAt);
      }
      setSelectedChatId((prev) =>
        prev && data.chats.some((c) => c.id === prev) ? prev : null
      );
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  const refreshMessages = useCallback(async (chatId: string) => {
    if (!uid || !chatId) return;
    try {
      const list = await fetchMessages(chatId);
      if (selectedChatIdRef.current === chatId) {
        setMessages(list);
      }
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  const refreshCalls = useCallback(async () => {
    if (!uid) return;
    try {
      const list = await fetchCallLogs();
      setCallLogs(list);
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  const refreshStatuses = useCallback(async () => {
    if (!uid) return;
    try {
      const list = await fetchStatuses();
      setStatuses(list);
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  const refreshSavedContacts = useCallback(async () => {
    if (!uid) return;
    try {
      const list = await fetchSavedContacts();
      setSavedContacts(list);
    } catch {
      // ignore transient errors
    }
  }, [uid]);

  // Load initial data when signed in
  useEffect(() => {
    if (!authReady || !uid) return;
    void refreshDirectory();
    void refreshChats();
    void refreshCalls();
    void refreshStatuses();
    void refreshSavedContacts();
  }, [authReady, uid, refreshDirectory, refreshChats, refreshCalls, refreshStatuses, refreshSavedContacts]);

  // Load messages when active chat changes
  useEffect(() => {
    if (!authReady || !uid || !selectedChatId) {
      setMessages([]);
      return;
    }
    void refreshMessages(selectedChatId);
    void upsertMemberPref(selectedChatId, uid, memberPrefs[selectedChatId], { markRead: true })
      .then((pref) => {
        setMemberPrefs((prev) => ({ ...prev, [selectedChatId]: pref }));
      })
      .catch(() => {});
  }, [authReady, uid, selectedChatId, refreshMessages]);

  // Handle real-time sync notifications from WebSocket
  const handleSyncEvent = useCallback(
    (event: WsSyncEvent) => {
      switch (event.type) {
        case 'sync:directory':
          void refreshDirectory();
          void refreshSavedContacts();
          break;
        case 'sync:chats':
          void refreshChats();
          break;
        case 'sync:messages':
          if (selectedChatIdRef.current === event.chatId) {
            void refreshMessages(event.chatId);
            if (uid && document.visibilityState !== 'hidden') {
              void upsertMemberPref(event.chatId, uid, undefined, { markRead: true })
                .then((pref) => {
                  setMemberPrefs((prev) => ({ ...prev, [event.chatId]: pref }));
                })
                .catch(() => {});
            }
          }
          break;
        case 'sync:calls':
          void refreshCalls();
          break;
        case 'sync:statuses':
          void refreshStatuses();
          break;
      }
    },
    [refreshDirectory, refreshSavedContacts, refreshChats, refreshMessages, refreshCalls, refreshStatuses]
  );

  // WebRTC event ref bridge so WS signaling hook can forward call events cleanly
  const wsCallHandlerRef = useRef<(event: Parameters<ReturnType<typeof useWebRTC>['handleWsCallEvent']>[0]) => void>(() => {});
  const { onlineUids, typingByChat, sendSignal, sendTyping } = useWebSocketSignaling(
    currentUser,
    useCallback((event) => {
      wsCallHandlerRef.current(event);
    }, []),
    handleSyncEvent
  );

  const rtc = useWebRTC(currentUser, sendSignal);
  wsCallHandlerRef.current = rtc.handleWsCallEvent;

  // Handle invite link (?invite=<uid>) once authenticated
  useEffect(() => {
    if (!currentUser || directory.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const inviteUid = params.get('invite');
    if (!inviteUid || inviteUid === currentUser.uid) return;
    const target = directory.find((u) => u.uid === inviteUid);
    if (target) {
      params.delete('invite');
      const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', cleanUrl);
      void ensureDirectChat(currentUser, target).then((chatId) => {
        void refreshChats();
        setSelectedChatId(chatId);
        setActiveTab('chats');
      });
    }
  }, [currentUser, directory, refreshChats]);

  const userMap = useMemo(() => {
    const map = new Map<string, PublicUser>();
    if (currentUser) map.set(currentUser.uid, currentUser);
    for (const u of directory) map.set(u.uid, u);
    return map;
  }, [currentUser, directory]);

  const selectedChat = useMemo(
    () => chats.find((c) => c.id === selectedChatId) || null,
    [chats, selectedChatId]
  );

  const selectedPeer = useMemo(() => {
    if (!selectedChat || selectedChat.type !== 'direct' || !currentUser) return null;
    const peerUid = selectedChat.participantIds.find((id) => id !== currentUser.uid);
    return peerUid ? userMap.get(peerUid) || null : null;
  }, [selectedChat, currentUser, userMap]);

  const selectedMembers = useMemo(() => {
    if (!selectedChat) return [];
    return selectedChat.participantIds
      .map((id) => userMap.get(id))
      .filter((u): u is PublicUser => Boolean(u));
  }, [selectedChat, userMap]);

  const starredMessages = useMemo(
    () => (currentUser ? messages.filter((m) => m.starredBy?.includes(currentUser.uid)) : []),
    [messages, currentUser]
  );

  const handleSignOut = async () => {
    await logoutAccount();
    setChats([]);
    setMessages([]);
    setDirectory([]);
    setCallLogs([]);
    setStatuses([]);
    setSavedContacts([]);
    setMemberPrefs({});
    setSelectedChatId(null);
    setShowInfo(false);
    setCurrentUser(null);
    try {
      localStorage.removeItem(LAST_TAB_KEY);
      localStorage.removeItem(LAST_CHAT_KEY);
    } catch {
      // ignore
    }
    void initSession();
  };

  const handleToggleTheme = async () => {
    const next = !darkMode;
    setDarkMode(next);
    if (currentUser) {
      await updateUserThemePref(currentUser.uid, next ? 'dark' : 'light').catch(() => {});
    }
  };

  const handleStartDirectChat = async (user: PublicUser) => {
    if (!currentUser) return;
    const chatId = await ensureDirectChat(currentUser, user);
    await refreshChats();
    openChat(chatId, 'chats');
  };

  const handleOpenSelfChat = async () => {
    if (!currentUser) return;
    const chatId = await ensureSelfChat(currentUser);
    await refreshChats();
    openChat(chatId, 'chats');
  };

  const handleCreateGroup = async (name: string, description: string, memberUids: string[]) => {
    if (!currentUser) return;
    const chatId = await createGroupChat(currentUser, name, description, memberUids);
    await refreshChats();
    setShowNewGroup(false);
    setActiveTab('chats');
    setSelectedChatId(chatId);
    pushNav({ tab: 'chats', chatId, info: false, newGroup: false, statusId: null }, true);
  };

  const handleCopyInviteLink = async () => {
    if (!currentUser) return;
    const url = `${window.location.origin}/?invite=${currentUser.uid}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleTogglePref = async (field: 'pinned' | 'muted' | 'archived') => {
    if (!currentUser || !selectedChat) return;
    const current = memberPrefs[selectedChat.id];
    const nextVal = !(current?.[field] ?? false);
    const updated = await upsertMemberPref(selectedChat.id, currentUser.uid, current, { [field]: nextVal });
    setMemberPrefs((prev) => ({
      ...prev,
      [selectedChat.id]: updated,
    }));
  };

  const handleStartCallForChat = (chatId: string, peer: PublicUser, mode: CallMode) => {
    if (!currentUser?.isVip) {
      setVipCallPrompt({ mode, reason: 'self' });
      return;
    }
    if (!peer.isVip) {
      setVipCallPrompt({ mode, reason: 'peer', peerName: peer.displayName });
      return;
    }
    void rtc.startCall(chatId, peer, mode);
  };

  // Loading gate
  if (!authReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F0F2F5] dark:bg-[#0B141A]">
        <div className="w-12 h-12 rounded-2xl bg-[#00A884] text-white flex items-center justify-center">
          <MessageCircle className="w-6 h-6" />
        </div>
        <p className="mt-4 text-sm font-medium text-[#667781] dark:text-[#8696A0]">
          Menyiapkan SapaChat...
        </p>
      </div>
    );
  }

  // Retry gate if server unreachable on startup (no login/register form)
  if (!currentUser) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F0F2F5] dark:bg-[#0B141A] px-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[#00A884] text-white flex items-center justify-center">
          <MessageCircle className="w-6 h-6" />
        </div>
        <p className="mt-4 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
          {initError || 'Menyiapkan SapaChat...'}
        </p>
        <button
          type="button"
          onClick={() => void initSession()}
          className="mt-4 h-10 px-5 rounded-xl bg-[#008069] hover:bg-[#006B58] text-white text-sm font-semibold cursor-pointer transition-colors"
        >
          Coba Lagi
        </button>
      </div>
    );
  }

  return (
    <div className="h-screen w-full overflow-hidden bg-[#F0F2F5] dark:bg-[#0B141A] flex">
      {/* Left Sidebar (hidden on mobile when a chat is actively open) */}
      <div
        className={`h-full w-full md:w-[380px] lg:w-[420px] shrink-0 ${
          selectedChat ? 'hidden md:flex' : 'flex'
        }`}
      >
        <ChatSidebar
          currentUser={currentUser}
          userEmail={`@${currentUser.handle}`}
          activeTab={activeTab}
          onTabChange={navigateTab}
          profileLocked={profileLocked}
          chats={chats}
          selectedChatId={selectedChatId}
          onSelectChat={(id) => openChat(id)}
          memberPrefs={memberPrefs}
          peerLastReadAt={peerLastReadAt}
          directory={directory}
          savedContacts={savedContacts}
          onlineUids={onlineUids}
          typingByChat={typingByChat}
          callLogs={callLogs}
          statuses={statuses}
          darkMode={darkMode}
          onToggleTheme={() => void handleToggleTheme()}
          onStartDirectChat={(u) => void handleStartDirectChat(u)}
          onSaveContact={async (name, phone) => {
            await saveContact(name, phone);
            await refreshSavedContacts();
          }}
          onDeleteSavedContact={async (id) => {
            await deleteSavedContact(id);
            await refreshSavedContacts();
          }}
          onOpenSelfChat={() => void handleOpenSelfChat()}
          onOpenNewGroup={openNewGroupModal}
          onStartCall={handleStartCallForChat}
          onCreateStatus={async (text, bg) => {
            await createStatusUpdate(currentUser, text, bg);
            await refreshStatuses();
          }}
          onCreateMediaStatus={async (blob, mimeType, caption, bg) => {
            await createMediaStatusUpdate(blob, mimeType, caption, bg);
            await refreshStatuses();
          }}
          onDeleteStatus={async (id) => {
            await deleteStatusUpdate(id);
            await refreshStatuses();
          }}
          onViewStatus={openStatusViewer}
          onSaveProfile={async (updates) => {
            const wasLocked = profileLockedRef.current;
            const updated = await updatePublicProfile(currentUser.uid, updates);
            setCurrentUser(updated);
            await refreshDirectory();
            if (wasLocked && isProfileComplete(updated)) {
              setActiveTab('chats');
              pushNav({ tab: 'chats', chatId: null, info: false, newGroup: false, statusId: null }, true);
            }
          }}
          onUploadAvatar={async (imageBase64) => {
            const updated = await uploadAvatar(imageBase64);
            setCurrentUser(updated);
            await Promise.all([refreshDirectory(), refreshStatuses()]);
          }}
          onRemoveAvatar={async () => {
            const updated = await removeAvatar();
            setCurrentUser(updated);
            await Promise.all([refreshDirectory(), refreshStatuses()]);
          }}
          onSignOut={() => void handleSignOut()}
          onCopyInviteLink={() => void handleCopyInviteLink()}
          onOpenTopUp={openTopUpPage}
          copiedInvite={copiedInvite}
        />
      </div>

      {/* Main Conversation Viewport */}
      <main
        className={`flex-1 h-full min-w-0 ${
          selectedChat ? 'flex' : 'hidden md:flex'
        }`}
      >
        {selectedChat ? (
          <>
            <div className="flex-1 min-w-0 h-full">
              <ChatWindow
                chat={selectedChat}
                currentUser={currentUser}
                peer={selectedPeer}
                members={selectedMembers}
                memberCount={selectedChat.participantIds.length}
                messages={messages}
                isPeerOnline={Boolean(selectedPeer && onlineUids.has(selectedPeer.uid))}
                peerLastReadAt={peerLastReadAt[selectedChat.id] || 0}
                typing={typingByChat[selectedChat.id]}
                onBackMobile={closeChat}
                onSendText={async (text, replyTo) => {
                  await sendMessage(selectedChat.id, currentUser, {
                    type: 'text',
                    text,
                    replyTo,
                  });
                  await Promise.all([refreshMessages(selectedChat.id), refreshChats()]);
                }}
                onSendVoice={async (audioBase64, durationSec) => {
                  await sendVoiceMessage(selectedChat.id, audioBase64, durationSec);
                  await Promise.all([refreshMessages(selectedChat.id), refreshChats()]);
                }}
                onSendLocation={async (lat, lng, label) => {
                  await sendMessage(selectedChat.id, currentUser, {
                    type: 'location',
                    text: `Lokasi: ${label}`,
                    locationLabel: label,
                    latitude: lat,
                    longitude: lng,
                  });
                  await Promise.all([refreshMessages(selectedChat.id), refreshChats()]);
                }}
                onEditMessage={async (id, text) => {
                  await editMessage(selectedChat.id, id, text);
                  await refreshMessages(selectedChat.id);
                }}
                onDeleteMessage={async (id) => {
                  await deleteMessage(selectedChat.id, id);
                  await refreshMessages(selectedChat.id);
                }}
                onToggleReaction={async (msg, emoji) => {
                  await toggleReaction(selectedChat.id, msg, emoji, currentUser.uid);
                  await refreshMessages(selectedChat.id);
                }}
                onToggleStar={async (msg) => {
                  await toggleStarMessage(selectedChat.id, msg, currentUser.uid);
                  await refreshMessages(selectedChat.id);
                }}
                onTypingChange={(isTyping) => {
                  const targets = selectedChat.participantIds.filter((id) => id !== currentUser.uid);
                  if (targets.length > 0) {
                    sendTyping(selectedChat.id, targets, isTyping);
                  }
                }}
                onStartCall={(mode) => {
                  if (selectedPeer) {
                    handleStartCallForChat(selectedChat.id, selectedPeer, mode);
                  }
                }}
                onOpenInfo={toggleInfoDrawer}
              />
            </div>

            {showInfo && (
              <div className="fixed inset-0 z-40 md:static md:inset-auto md:z-auto flex justify-end bg-black/40 md:bg-transparent">
                <ChatInfoDrawer
                  chat={selectedChat}
                  currentUser={currentUser}
                  peer={selectedPeer}
                  members={selectedMembers}
                  pref={memberPrefs[selectedChat.id]}
                  starredMessages={starredMessages}
                  onlineUids={onlineUids}
                  onClose={closeInfoDrawer}
                  onStartCall={(mode) => {
                    if (selectedPeer) {
                      closeInfoDrawer();
                      handleStartCallForChat(selectedChat.id, selectedPeer, mode);
                    }
                  }}
                  onTogglePref={(field) => void handleTogglePref(field)}
                />
              </div>
            )}
          </>
        ) : (
          /* Desktop Empty Welcome State (authentic WhatsApp Web feel) */
          <div className="w-full h-full flex flex-col items-center justify-center p-10 bg-[#F0F2F5] dark:bg-[#222E35] border-b-[6px] border-[#00A884] text-center">
            <div className="w-20 h-20 rounded-3xl bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] flex items-center justify-center">
              <MessageCircle className="w-10 h-10" />
            </div>
            <h2 className="mt-6 text-3xl font-light tracking-tight text-[#41525D] dark:text-[#E9EDEF]">
              SapaChat Web
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-[#667781] dark:text-[#8696A0]">
              {profileLocked
                ? 'Lengkapi Nama Pengguna dan No HP Anda pada panel profil di sebelah kiri untuk membuka menu Obrolan, Status, dan Panggilan.'
                : 'Pilih obrolan di panel kiri atau mulai percakapan baru untuk berkirim pesan real-time dan melakukan panggilan video langsung dari browser.'}
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              {!profileLocked && (
                <button
                  type="button"
                  onClick={() => void handleOpenSelfChat()}
                  className="h-11 px-5 rounded-xl bg-[#008069] hover:bg-[#006B58] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Buka Pesan Tersimpan
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopyInviteLink()}
                className="h-11 px-5 rounded-xl bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#2A3942] text-[#111B21] dark:text-[#E9EDEF] text-sm font-medium flex items-center gap-2 hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] cursor-pointer transition-colors"
              >
                {copiedInvite ? <Check className="w-4 h-4 text-[#00A884]" /> : <Copy className="w-4 h-4" />}
                {copiedInvite ? 'Tautan disalin' : 'Salin tautan undangan'}
              </button>
              <PWAInstallButton variant="full" />
            </div>

            <div className="mt-10 flex items-center gap-2 text-xs text-[#667781] dark:text-[#8696A0]">
              <Video className="w-4 h-4 text-[#00A884]" />
              <span>Mendukung panggilan video HD, suara, berbagi layar, dan grup hingga 20 orang.</span>
            </div>
          </div>
        )}
      </main>

      {/* Modals & Overlays */}
      {showNewGroup && (
        <NewGroupModal
          contacts={directory.filter((u) => u.uid !== currentUser.uid)}
          onlineUids={onlineUids}
          onClose={closeNewGroupModal}
          onCreate={handleCreateGroup}
        />
      )}

      {showTopUp && (
        <TopUpPage
          isVip={Boolean(currentUser.isVip)}
          displayName={currentUser.displayName}
          phone={currentUser.phone}
          onClose={closeTopUpPage}
        />
      )}

      {viewingStatus && (
        <StatusViewerModal
          status={viewingStatus}
          statuses={statuses}
          currentUserUid={currentUser.uid}
          onSelectStatus={replaceStatusViewer}
          onDeleteStatus={async (id) => {
            await deleteStatusUpdate(id);
            await refreshStatuses();
          }}
          onClose={closeStatusViewer}
        />
      )}

      <CallOverlay
        callState={rtc.callState}
        localStream={rtc.localStream}
        remoteStream={rtc.remoteStream}
        audioMuted={rtc.audioMuted}
        videoOff={rtc.videoOff}
        screenSharing={rtc.screenSharing}
        peerMedia={rtc.peerMedia}
        callError={rtc.callError}
        minimized={rtc.minimized}
        onToggleMinimize={() => rtc.setMinimized((m) => !m)}
        onAccept={() => void rtc.acceptIncomingCall()}
        onReject={rtc.rejectIncomingCall}
        onHangup={rtc.hangupCall}
        onToggleMute={rtc.toggleMute}
        onToggleVideo={rtc.toggleVideo}
        onFlipCamera={() => void rtc.flipCamera()}
        onToggleScreenShare={() => void rtc.toggleScreenShare()}
      />

      {vipCallPrompt && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setVipCallPrompt(null)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#111B21] rounded-2xl border border-[#E9EDEF] dark:border-[#222E35] p-6 shadow-xl text-center relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setVipCallPrompt(null)}
              aria-label="Tutup"
              className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-[#667781] dark:text-[#8696A0] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Crown className="w-7 h-7" />
            </div>
            <h3 className="mt-4 text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
              {vipCallPrompt.reason === 'peer' ? 'Khusus Sesama VIP' : 'Fitur Khusus VIP'}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#54656F] dark:text-[#AEBAC1]">
              {vipCallPrompt.reason === 'peer'
                ? `${vipCallPrompt.peerName || 'Pengguna ini'} belum berlangganan VIP. ${
                    vipCallPrompt.mode === 'video' ? 'Panggilan video' : 'Panggilan suara'
                  } hanya dapat dilakukan sesama pengguna VIP. Kamu tetap bisa mengirim pesan chat seperti biasa.`
                : `${
                    vipCallPrompt.mode === 'video'
                      ? 'Panggilan video hanya tersedia untuk pengguna VIP / berlangganan.'
                      : 'Panggilan suara hanya tersedia untuk pengguna VIP / berlangganan.'
                  } Pengguna reguler tetap dapat mengirim pesan chat seperti biasa.`}
            </p>
            <div className="mt-5 flex items-center gap-2">
              {vipCallPrompt.reason === 'peer' ? (
                <button
                  type="button"
                  onClick={() => setVipCallPrompt(null)}
                  className="flex-1 h-10 rounded-xl bg-[#008069] hover:bg-[#006B58] text-xs font-semibold text-white cursor-pointer transition-colors"
                >
                  Mengerti
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setVipCallPrompt(null)}
                    className="flex-1 h-10 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942] text-xs font-semibold text-[#54656F] dark:text-[#AEBAC1] cursor-pointer transition-colors"
                  >
                    Nanti Saja
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVipCallPrompt(null);
                      openTopUpPage();
                    }}
                    className="flex-1 h-10 rounded-xl bg-[#008069] hover:bg-[#006B58] text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    <span>Langganan VIP</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

function isAdminPath(): boolean {
  const p = window.location.pathname;
  return p === '/admin' || p.startsWith('/admin/');
}

export default function App() {
  const [adminRoute, setAdminRoute] = useState<boolean>(isAdminPath);

  useEffect(() => {
    const onPop = () => setAdminRoute(isAdminPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleBackToApp = useCallback(() => {
    window.history.pushState(null, '', '/');
    setAdminRoute(false);
  }, []);

  return (
    <ErrorBoundary>
      {adminRoute ? <AdminPanel onBackToApp={handleBackToApp} /> : <SapaChatApp />}
    </ErrorBoundary>
  );
}
