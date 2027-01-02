import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Database,
  Download,
  Loader2,
  LogOut,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { formatChatListTime } from '../lib/format';
import {
  convertStaticToDynamicQris,
  decodeQrisFromImage,
  formatRupiah,
  getQrisMerchantName,
  isValidQrisPayload,
  parsePriceAmount,
  renderQrDataUrl,
} from '../lib/qris';
import {
  LIMITS,
  type AdminOverviewResponse,
  type AdminStatusResponse,
  type AdminUserRow,
  type PaymentRequestDoc,
  type PaymentRequestStatus,
  type TopUpSettings,
} from '../types/chat';

interface AdminPanelProps {
  onBackToApp: () => void;
}

type AdminTab = 'payments' | 'vip' | 'subscription' | 'blocked';
type VipFilter = 'all' | 'vip' | 'regular';
type BlockFilter = 'all' | 'blocked' | 'active';
type PaymentFilter = 'all' | PaymentRequestStatus;

function AdminProofThumb({
  url,
  token,
  onOpen,
}: {
  url: string;
  token: string;
  onOpen: (objectUrl: string) => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setBlobUrl(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, token]);

  if (!blobUrl) return null;
  return (
    <button
      type="button"
      onClick={() => onOpen(blobUrl)}
      className="w-16 h-16 rounded-xl overflow-hidden border border-[#E9EDEF] dark:border-[#2A3942] bg-[#F8FAFB] dark:bg-[#202C33] shrink-0 cursor-pointer hover:opacity-90 transition-opacity"
      title="Lihat bukti pembayaran"
    >
      <img src={blobUrl} alt="Bukti bayar" className="w-full h-full object-cover" />
    </button>
  );
}

async function adminFetch<T>(
  path: string,
  token: string | null,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'sapachat',
    ...((options.headers as Record<string, string> | undefined) || {}),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const message =
      (data as { error?: string } | null)?.error || `Permintaan gagal (${res.status})`;
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return data as T;
}

export function AdminPanel({ onBackToApp }: AdminPanelProps) {
  // Admin bearer token is kept strictly in React memory (never localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [activeTab, setActiveTab] = useState<AdminTab>('vip');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);

  const [vipSearch, setVipSearch] = useState('');
  const [vipFilter, setVipFilter] = useState<VipFilter>('all');

  const [blockSearch, setBlockSearch] = useState('');
  const [blockFilter, setBlockFilter] = useState<BlockFilter>('all');

  // Edit Halaman Langganan (QRIS) state
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const [topUp, setTopUp] = useState<TopUpSettings | null>(null);
  const [topUpQrPreview, setTopUpQrPreview] = useState<string | null>(null);
  const [topUpTitle, setTopUpTitle] = useState('Top Up Langganan VIP');
  const [topUpPrice, setTopUpPrice] = useState('');
  const [topUpInstructions, setTopUpInstructions] = useState('');
  const [topUpQrisPayload, setTopUpQrisPayload] = useState('');
  const [dynamicQrPreviewUrl, setDynamicQrPreviewUrl] = useState<string | null>(null);
  const [detectingQris, setDetectingQris] = useState(false);
  const [savingTopUp, setSavingTopUp] = useState(false);
  const [uploadingQr, setUploadingQr] = useState(false);
  const [topUpMessage, setTopUpMessage] = useState<string | null>(null);
  const [topUpError, setTopUpError] = useState<string | null>(null);

  // Storage backup & restore state
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  // Payment confirmation queue state
  const [payments, setPayments] = useState<PaymentRequestDoc[]>([]);
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [processingPaymentId, setProcessingPaymentId] = useState<string | null>(null);
  const [adminNotesById, setAdminNotesById] = useState<Record<string, string>>({});
  const [proofLightboxUrl, setProofLightboxUrl] = useState<string | null>(null);

  const checkStatus = useCallback(async (token: string | null) => {
    setLoadingStatus(true);
    setAuthError(null);
    try {
      const res = await adminFetch<AdminStatusResponse>('/api/admin/status', token);
      setStatus(res);
      if (token && !res.authenticated) {
        setAdminToken(null);
        setOverview(null);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal menghubungi server.');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus(null);
  }, [checkStatus]);

  const loadOverview = useCallback(async (token: string) => {
    setLoadingOverview(true);
    setDashboardError(null);
    try {
      const [overviewRes, topUpRes, paymentsRes] = await Promise.all([
        adminFetch<AdminOverviewResponse>('/api/admin/overview', token),
        adminFetch<{ topUp: TopUpSettings }>('/api/admin/topup', token),
        adminFetch<{ payments: PaymentRequestDoc[] }>('/api/admin/payments', token),
      ]);
      setOverview(overviewRes);
      setPayments(paymentsRes.payments);
      setTopUp(topUpRes.topUp);
      setTopUpTitle(topUpRes.topUp.title || 'Top Up Langganan VIP');
      setTopUpPrice(topUpRes.topUp.priceText || '');
      setTopUpInstructions(topUpRes.topUp.instructions || '');
      setTopUpQrisPayload(topUpRes.topUp.qrisPayload || '');
    } catch (err) {
      const statusErr = (err as { status?: number }).status;
      if (statusErr === 401) {
        setAdminToken(null);
        setOverview(null);
        setStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
        setAuthError('Sesi admin berakhir. Silakan masuk kembali.');
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Gagal memuat data admin.');
      }
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    const url = topUp?.qrImageURL;
    if (!adminToken || !url) {
      setTopUpQrPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    fetch(url, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setTopUpQrPreview((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return objectUrl;
        });
      })
      .catch(() => {
        if (!cancelled) setTopUpQrPreview(null);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [adminToken, topUp?.qrImageURL, topUp?.updatedAt]);

  useEffect(() => {
    if (adminToken) {
      void loadOverview(adminToken);
    }
  }, [adminToken, loadOverview]);

  const dynamicQrInfo = useMemo(() => {
    const raw = topUpQrisPayload.trim();
    const amount = parsePriceAmount(topUpPrice);
    if (!isValidQrisPayload(raw) || !amount) return null;
    const payload = convertStaticToDynamicQris(raw, amount);
    if (!payload) return null;
    return {
      payload,
      amount,
      merchantName: getQrisMerchantName(raw),
    };
  }, [topUpQrisPayload, topUpPrice]);

  useEffect(() => {
    if (!dynamicQrInfo) {
      setDynamicQrPreviewUrl(null);
      return;
    }
    let cancelled = false;
    void renderQrDataUrl(dynamicQrInfo.payload, 320)
      .then((url) => {
        if (!cancelled) setDynamicQrPreviewUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDynamicQrPreviewUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [dynamicQrInfo]);

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (password.length < LIMITS.PASSWORD_MIN) {
      setAuthError(`Password minimal ${LIMITS.PASSWORD_MIN} karakter.`);
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('Konfirmasi password tidak cocok.');
      return;
    }
    setSubmittingAuth(true);
    try {
      const res = await adminFetch<{ token: string; source: 'claimed' }>(
        '/api/admin/setup',
        null,
        {
          method: 'POST',
          body: JSON.stringify({ password }),
        }
      );
      setPassword('');
      setConfirmPassword('');
      setStatus({ configured: true, source: res.source, authenticated: true });
      setAdminToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Gagal menyimpan password admin.');
      void checkStatus(null);
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!password) {
      setAuthError('Masukkan password admin.');
      return;
    }
    setSubmittingAuth(true);
    try {
      const res = await adminFetch<{ token: string; source: 'env' | 'claimed' }>(
        '/api/admin/login',
        null,
        {
          method: 'POST',
          body: JSON.stringify({ password }),
        }
      );
      setPassword('');
      setStatus({ configured: true, source: res.source, authenticated: true });
      setAdminToken(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Password admin salah.');
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleLogout = async () => {
    const current = adminToken;
    setAdminToken(null);
    setOverview(null);
    setPassword('');
    setStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
    if (current) {
      await adminFetch('/api/admin/logout', current, { method: 'POST' }).catch(() => {});
    }
  };

  const applyUpdatedUser = (updated: AdminUserRow) => {
    setOverview((prev) => {
      if (!prev) return prev;
      const users = prev.users
        .map((u) => (u.uid === updated.uid ? updated : u))
        .sort((a, b) => {
          if (a.isVip !== b.isVip) return a.isVip ? -1 : 1;
          return b.updatedAt - a.updatedAt;
        });
      const vipUsers = users.filter((u) => u.isVip).length;
      const blockedUsers = users.filter((u) => u.isBlocked).length;
      return {
        stats: {
          ...prev.stats,
          totalUsers: users.length,
          vipUsers,
          regularUsers: users.length - vipUsers,
          blockedUsers,
        },
        users,
      };
    });
  };

  const handleToggleVip = async (user: AdminUserRow) => {
    if (!adminToken) return;
    setUpdatingUid(user.uid);
    setDashboardError(null);
    try {
      const res = await adminFetch<{ user: AdminUserRow }>(
        `/api/admin/users/${encodeURIComponent(user.uid)}/vip`,
        adminToken,
        {
          method: 'PATCH',
          body: JSON.stringify({ isVip: !user.isVip }),
        }
      );
      applyUpdatedUser(res.user);
    } catch (err) {
      const statusErr = (err as { status?: number }).status;
      if (statusErr === 401) {
        setAdminToken(null);
        setOverview(null);
        setStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
        setAuthError('Sesi admin berakhir. Silakan masuk kembali.');
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Gagal mengubah status VIP.');
      }
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleToggleBlock = async (user: AdminUserRow) => {
    if (!adminToken) return;
    setUpdatingUid(user.uid);
    setDashboardError(null);
    try {
      const res = await adminFetch<{ user: AdminUserRow }>(
        `/api/admin/users/${encodeURIComponent(user.uid)}/block`,
        adminToken,
        {
          method: 'PATCH',
          body: JSON.stringify({ isBlocked: !user.isBlocked }),
        }
      );
      applyUpdatedUser(res.user);
    } catch (err) {
      const statusErr = (err as { status?: number }).status;
      if (statusErr === 401) {
        setAdminToken(null);
        setOverview(null);
        setStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
        setAuthError('Sesi admin berakhir. Silakan masuk kembali.');
      } else {
        setDashboardError(err instanceof Error ? err.message : 'Gagal mengubah status blokir.');
      }
    } finally {
      setUpdatingUid(null);
    }
  };

  const handleQrFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !adminToken) return;
    setTopUpError(null);
    setTopUpMessage(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setTopUpError('Format foto QRIS harus JPG, PNG, atau WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setTopUpError('Ukuran foto QRIS maksimal 5 MB.');
      return;
    }
    setUploadingQr(true);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch('/api/admin/topup/qr', {
        method: 'POST',
        headers: {
          'X-Requested-With': 'sapachat',
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': file.type,
        },
        body: buf,
      });
      const data = (await res.json().catch(() => null)) as
        | { topUp?: TopUpSettings; error?: string }
        | null;
      if (!res.ok || !data?.topUp) {
        throw new Error(data?.error || 'Gagal mengunggah foto QRIS.');
      }
      setTopUp(data.topUp);
      // Automatically extract EMVCo QRIS payload from the uploaded image
      const decoded = await decodeQrisFromImage(file);
      if (decoded && isValidQrisPayload(decoded)) {
        setTopUpQrisPayload(decoded);
        try {
          const updated = await adminFetch<{ topUp: TopUpSettings }>(
            '/api/admin/topup',
            adminToken,
            {
              method: 'PATCH',
              body: JSON.stringify({
                title: topUpTitle,
                priceText: topUpPrice,
                instructions: topUpInstructions,
                qrisPayload: decoded,
              }),
            }
          );
          setTopUp(updated.topUp);
          const amt = parsePriceAmount(topUpPrice);
          setTopUpMessage(
            amt
              ? `Foto QRIS berhasil diunggah & QRIS Dinamis aktif (${formatRupiah(amt)} otomatis terisi saat di-scan).`
              : 'Foto QRIS & kode QRIS berhasil dideteksi. Isi harga nominal agar otomatis terisi saat di-scan.'
          );
        } catch {
          setTopUpMessage(
            'Foto QRIS diunggah & kode QRIS terdeteksi. Klik Simpan Pengaturan untuk mengaktifkan nominal otomatis.'
          );
        }
      } else {
        setTopUpMessage(
          'Foto QRIS berhasil diunggah. Jika ingin nominal terisi otomatis, tempel string QRIS secara manual di kolom Data QRIS.'
        );
      }
    } catch (err) {
      setTopUpError(err instanceof Error ? err.message : 'Gagal mengunggah foto QRIS.');
    } finally {
      setUploadingQr(false);
    }
  };

  const handleDetectQrisFromExisting = async () => {
    if (!adminToken || !topUp?.qrImageURL) return;
    setTopUpError(null);
    setTopUpMessage(null);
    setDetectingQris(true);
    try {
      const imgRes = await fetch(topUp.qrImageURL, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!imgRes.ok) {
        throw new Error('Gagal membaca foto QRIS saat ini.');
      }
      const blob = await imgRes.blob();
      const decoded = await decodeQrisFromImage(blob);
      if (!decoded || !isValidQrisPayload(decoded)) {
        throw new Error(
          'Kode QRIS belum terbaca dari gambar. Coba unggah gambar QR yang lebih tajam atau tempel string QRIS manual.'
        );
      }
      setTopUpQrisPayload(decoded);
      const updated = await adminFetch<{ topUp: TopUpSettings }>(
        '/api/admin/topup',
        adminToken,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: topUpTitle,
            priceText: topUpPrice,
            instructions: topUpInstructions,
            qrisPayload: decoded,
          }),
        }
      );
      setTopUp(updated.topUp);
      const amt = parsePriceAmount(topUpPrice);
      setTopUpMessage(
        amt
          ? `QRIS Dinamis aktif! Saat di-scan langsung muncul ${formatRupiah(amt)}.`
          : 'Kode QRIS berhasil dideteksi. Isi harga nominal lalu klik Simpan Pengaturan.'
      );
    } catch (err) {
      setTopUpError(err instanceof Error ? err.message : 'Gagal mendeteksi kode QRIS.');
    } finally {
      setDetectingQris(false);
    }
  };

  const handleRemoveQr = async () => {
    if (!adminToken) return;
    setTopUpError(null);
    setTopUpMessage(null);
    setUploadingQr(true);
    try {
      const res = await adminFetch<{ topUp: TopUpSettings }>(
        '/api/admin/topup/qr',
        adminToken,
        { method: 'DELETE' }
      );
      setTopUp(res.topUp);
      setTopUpMessage('Foto QRIS berhasil dihapus.');
    } catch (err) {
      setTopUpError(err instanceof Error ? err.message : 'Gagal menghapus foto QRIS.');
    } finally {
      setUploadingQr(false);
    }
  };

  const handleSaveTopUpInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setTopUpError(null);
    setTopUpMessage(null);
    setSavingTopUp(true);
    try {
      const res = await adminFetch<{ topUp: TopUpSettings }>(
        '/api/admin/topup',
        adminToken,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: topUpTitle,
            priceText: topUpPrice,
            instructions: topUpInstructions,
            qrisPayload: topUpQrisPayload.trim(),
          }),
        }
      );
      setTopUp(res.topUp);
      setTopUpTitle(res.topUp.title);
      setTopUpPrice(res.topUp.priceText);
      setTopUpInstructions(res.topUp.instructions);
      setTopUpQrisPayload(res.topUp.qrisPayload || '');
      setTopUpMessage('Pengaturan halaman Langganan berhasil disimpan.');
    } catch (err) {
      setTopUpError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setSavingTopUp(false);
    }
  };

  const vipUsersList = useMemo(() => {
    const list = overview?.users || [];
    const q = vipSearch.trim().toLowerCase();
    return list.filter((u) => {
      if (vipFilter === 'vip' && !u.isVip) return false;
      if (vipFilter === 'regular' && u.isVip) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        u.handle.toLowerCase().includes(q) ||
        u.about.toLowerCase().includes(q)
      );
    });
  }, [overview, vipSearch, vipFilter]);

  const blockUsersList = useMemo(() => {
    const list = overview?.users || [];
    const q = blockSearch.trim().toLowerCase();
    return list
      .filter((u) => {
        if (blockFilter === 'blocked' && !u.isBlocked) return false;
        if (blockFilter === 'active' && u.isBlocked) return false;
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.phone.toLowerCase().includes(q) ||
          u.handle.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isBlocked !== b.isBlocked) return a.isBlocked ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [overview, blockSearch, blockFilter]);

  const filteredPayments = useMemo(() => {
    if (paymentFilter === 'all') return payments;
    return payments.filter((p) => p.status === paymentFilter);
  }, [payments, paymentFilter]);

  const pendingPaymentsCount = useMemo(
    () => payments.filter((p) => p.status === 'pending').length,
    [payments]
  );

  const handleReviewPayment = async (
    payment: PaymentRequestDoc,
    action: 'approve' | 'reject'
  ) => {
    if (!adminToken) return;
    setProcessingPaymentId(payment.id);
    setDashboardError(null);
    try {
      const adminNote = (adminNotesById[payment.id] || '').trim();
      const res = await adminFetch<{
        payment: PaymentRequestDoc;
        user?: AdminUserRow | null;
      }>(`/api/admin/payments/${encodeURIComponent(payment.id)}/${action}`, adminToken, {
        method: 'POST',
        body: JSON.stringify({ adminNote }),
      });
      setPayments((prev) => prev.map((p) => (p.id === payment.id ? res.payment : p)));
      setAdminNotesById((prev) => {
        const next = { ...prev };
        delete next[payment.id];
        return next;
      });
      await loadOverview(adminToken);
    } catch (err) {
      setDashboardError(
        err instanceof Error
          ? err.message
          : action === 'approve'
            ? 'Gagal menyetujui pembayaran.'
            : 'Gagal menolak pembayaran.'
      );
    } finally {
      setProcessingPaymentId(null);
    }
  };

  const handleDownloadBackup = async () => {
    if (!adminToken) return;
    setDownloadingBackup(true);
    setBackupError(null);
    setBackupMessage(null);
    try {
      const res = await fetch('/api/admin/backup', {
        headers: {
          'X-Requested-With': 'sapachat',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (!res.ok) {
        throw new Error(`Gagal mengunduh backup (${res.status}).`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sapachat-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMessage('File backup berhasil diunduh.');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Gagal mengunduh backup.');
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleRestoreBackupChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !adminToken) return;
    setRestoringBackup(true);
    setBackupError(null);
    setBackupMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await adminFetch<{ ok: boolean; users: number; chats: number; messages: number }>(
        '/api/admin/restore',
        adminToken,
        {
          method: 'POST',
          body: JSON.stringify(parsed),
        }
      );
      setBackupMessage(
        `Backup dipulihkan: ${res.users} akun, ${res.chats} obrolan, ${res.messages} pesan.`
      );
      await loadOverview(adminToken);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'File backup tidak valid atau gagal dipulihkan.'
      );
    } finally {
      setRestoringBackup(false);
    }
  };

  if (loadingStatus) {
    return (
      <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B141A] flex flex-col items-center justify-center px-6">
        <Loader2 className="w-7 h-7 animate-spin text-[#008069] dark:text-[#00A884]" />
        <p className="mt-3 text-sm text-[#54656F] dark:text-[#AEBAC1]">Memuat panel admin...</p>
      </div>
    );
  }

  if (!adminToken) {
    const needsSetup = status?.source === 'none';
    return (
      <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B141A] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white dark:bg-[#111B21] rounded-2xl border border-[#E9EDEF] dark:border-[#222E35] p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-[#008069] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF]">
                Panel Admin SapaChat
              </h1>
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                {needsSetup
                  ? 'Atur password admin untuk pertama kali'
                  : 'Kelola anggota VIP, halaman Langganan, dan blokir user'}
              </p>
            </div>
          </div>

          {needsSetup && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
              Password admin belum diatur. Buat password minimal {LIMITS.PASSWORD_MIN} karakter
              sekarang. Pengaturan ini otomatis terkunci setelah disimpan.
            </div>
          )}

          {authError && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300">
              {authError}
            </div>
          )}

          <form
            onSubmit={needsSetup ? handleSetupSubmit : handleLoginSubmit}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                {needsSetup ? 'Password Admin Baru' : 'Password Admin'}
              </label>
              <input
                type="password"
                autoFocus
                required
                minLength={needsSetup ? LIMITS.PASSWORD_MIN : 1}
                maxLength={LIMITS.PASSWORD_MAX}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  needsSetup
                    ? `Minimal ${LIMITS.PASSWORD_MIN} karakter`
                    : 'Masukkan password admin'
                }
                className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
              />
            </div>

            {needsSetup && (
              <div>
                <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                  Ulangi Password Admin
                </label>
                <input
                  type="password"
                  required
                  minLength={LIMITS.PASSWORD_MIN}
                  maxLength={LIMITS.PASSWORD_MAX}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang password"
                  className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submittingAuth}
              className="w-full h-10 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {submittingAuth
                ? 'Memproses...'
                : needsSetup
                  ? 'Simpan & Masuk ke Panel Admin'
                  : 'Masuk Panel Admin'}
            </button>
          </form>

          <button
            type="button"
            onClick={onBackToApp}
            className="mt-4 w-full h-9 rounded-lg text-xs font-medium text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke SapaChat</span>
          </button>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminTab; label: string; icon: typeof Crown; badge?: number }[] = [
    {
      id: 'payments',
      label: 'Konfirmasi Bayar',
      icon: Receipt,
      badge: pendingPaymentsCount > 0 ? pendingPaymentsCount : undefined,
    },
    {
      id: 'vip',
      label: 'Edit Anggota VIP',
      icon: Crown,
      badge: overview?.stats.vipUsers,
    },
    {
      id: 'subscription',
      label: 'Edit Halaman Langganan',
      icon: QrCode,
    },
    {
      id: 'blocked',
      label: 'Blokir User',
      icon: Ban,
      badge: overview?.stats.blockedUsers,
    },
  ];

  return (
    <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B141A] text-[#111B21] dark:text-[#E9EDEF]">
      {/* Top Header + Navbar */}
      <header className="sticky top-0 z-20 bg-white dark:bg-[#111B21] border-b border-[#E9EDEF] dark:border-[#222E35]">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#008069] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-base font-bold truncate">Panel Admin SapaChat</h1>
              <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
                {overview ? `${overview.stats.totalUsers} pengguna terdaftar` : 'Mengelola aplikasi'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview(adminToken)}
              disabled={loadingOverview}
              title="Muat ulang"
              aria-label="Muat ulang"
              className="h-9 w-9 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942] flex items-center justify-center cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onBackToApp}
              className="h-9 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Aplikasi</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="h-9 px-3 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          aria-label="Menu panel admin"
          className="max-w-5xl mx-auto px-4 flex items-center gap-1 overflow-x-auto border-t border-[#F0F2F5] dark:border-[#202C33]"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative px-3.5 h-11 text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                  active
                    ? 'text-[#008069] dark:text-[#00A884]'
                    : 'text-[#54656F] dark:text-[#AEBAC1] hover:text-[#111B21] dark:hover:text-[#E9EDEF]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-[#00A884]/15 text-[#008069] dark:text-[#00A884]'
                        : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#667781] dark:text-[#8696A0]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 left-2 right-2 h-0.5 rounded-full bg-[#008069] dark:bg-[#00A884]" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-5">
        {dashboardError && (
          <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300">
            {dashboardError}
          </div>
        )}

        {overview?.storage && (
          <section
            className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              overview.storage.persistent
                ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/50'
                : 'bg-amber-50/80 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/50'
            }`}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  overview.storage.persistent
                    ? 'bg-emerald-600 text-white'
                    : 'bg-amber-500 text-white'
                }`}
              >
                <Database className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p
                  className={`text-xs sm:text-sm font-semibold ${
                    overview.storage.persistent
                      ? 'text-emerald-900 dark:text-emerald-200'
                      : 'text-amber-900 dark:text-amber-200'
                  }`}
                >
                  {overview.storage.persistent
                    ? 'Penyimpanan Permanen Aktif (PostgreSQL)'
                    : 'Penyimpanan Sementara (File Lokal) — Data Bisa Hilang Saat Deploy'}
                </p>
                <p
                  className={`text-[11px] leading-relaxed mt-0.5 ${
                    overview.storage.persistent
                      ? 'text-emerald-800/90 dark:text-emerald-300/90'
                      : 'text-amber-800/90 dark:text-amber-300/90'
                  }`}
                >
                  {overview.storage.persistent
                    ? 'Semua akun, sesi, obrolan, kontak, status, dan media tersimpan permanen di PostgreSQL.'
                    : 'Tambahkan DATABASE_URL PostgreSQL (mis. Neon / Supabase) di Environment Render agar akun & data tidak hilang saat redeploy atau restart.'}
                </p>
                {overview.storage.lastError && (
                  <p className="text-[11px] text-rose-700 dark:text-rose-300 mt-1 break-words">
                    Error database terakhir: {overview.storage.lastError}
                  </p>
                )}
                {backupMessage && (
                  <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 mt-1">
                    {backupMessage}
                  </p>
                )}
                {backupError && (
                  <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300 mt-1">
                    {backupError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadBackup}
                disabled={downloadingBackup}
                className="h-9 px-3 rounded-lg bg-white dark:bg-[#111B21] border border-[#D1D7DB] dark:border-[#2A3942] text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F5F6F6] dark:hover:bg-[#202C33] flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
              >
                {downloadingBackup ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Unduh Backup</span>
              </button>
              <input
                ref={backupFileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleRestoreBackupChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => backupFileInputRef.current?.click()}
                disabled={restoringBackup}
                className="h-9 px-3 rounded-lg bg-[#008069] hover:bg-[#006B58] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 transition-colors"
              >
                {restoringBackup ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Pulihkan</span>
              </button>
            </div>
          </section>
        )}

        {/* TAB 1: EDIT ANGGOTA VIP */}
        {activeTab === 'vip' && (
          <>
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-4">
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">Total Pengguna Terdaftar</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {overview?.stats.totalUsers ?? '–'}
                </p>
              </div>
              <div className="bg-white dark:bg-[#111B21] border border-amber-200 dark:border-amber-800/50 rounded-2xl p-4">
                <p className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1">
                  <Crown className="w-3.5 h-3.5" />
                  <span>Anggota VIP</span>
                </p>
                <p className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  {overview?.stats.vipUsers ?? '–'}
                </p>
              </div>
              <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-4">
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">Belum VIP (Reguler)</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {overview?.stats.regularUsers ?? '–'}
                </p>
              </div>
            </section>

            <section className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-[#E9EDEF] dark:border-[#222E35] flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#667781] dark:text-[#8696A0] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={vipSearch}
                    onChange={(e) => setVipSearch(e.target.value)}
                    placeholder="Cari nama, nomor HP, atau info..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'vip', label: 'VIP' },
                      { id: 'regular', label: 'Reguler' },
                    ] as { id: VipFilter; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVipFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        vipFilter === item.id
                          ? 'bg-[#008069] text-white'
                          : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingOverview && !overview ? (
                <div className="py-12 flex flex-col items-center justify-center text-[#667781] dark:text-[#8696A0]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#008069]" />
                  <p className="mt-2 text-xs">Memuat daftar pengguna...</p>
                </div>
              ) : vipUsersList.length === 0 ? (
                <div className="py-12 px-4 text-center text-[#667781] dark:text-[#8696A0]">
                  <Users className="w-8 h-8 mx-auto opacity-50" />
                  <p className="mt-2 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                    Tidak ada pengguna yang cocok
                  </p>
                  <p className="mt-1 text-xs">Coba ubah kata kunci pencarian atau filter di atas.</p>
                </div>
              ) : (
                <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                  {vipUsersList.map((user) => {
                    const isBusy = updatingUid === user.uid;
                    return (
                      <li
                        key={user.uid}
                        className="p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between hover:bg-[#F5F6F6] dark:hover:bg-[#202C33]/60 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            name={user.displayName}
                            src={user.photoURL}
                            seed={user.uid}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-semibold truncate">{user.displayName}</p>
                              {user.isVip ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                  <Crown className="w-3 h-3" />
                                  VIP
                                </span>
                              ) : (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#E9EDEF] dark:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1] text-[10px] font-medium">
                                  Reguler
                                </span>
                              )}
                              {user.isBlocked && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  <Ban className="w-3 h-3" />
                                  Diblokir
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate mt-0.5">
                              {user.phone ? (
                                <span className="font-mono-tabular">{user.phone}</span>
                              ) : (
                                <span>No HP belum diisi</span>
                              )}
                              {' · '}
                              <span>
                                {user.profileLocked ? 'Profil lengkap' : 'Profil belum lengkap'}
                              </span>
                              {user.updatedAt
                                ? ` · ${formatChatListTime(new Date(user.updatedAt))}`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleVip(user)}
                          className={`h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-60 ${
                            user.isVip
                              ? 'bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/50'
                              : 'bg-amber-500 hover:bg-amber-600 text-white'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Crown className="w-3.5 h-3.5" />
                          )}
                          <span>{user.isVip ? 'Cabut VIP' : 'Konfirmasi VIP'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}

        {/* TAB 2: EDIT HALAMAN LANGGANAN (QRIS) */}
        {activeTab === 'subscription' && (
          <section className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-5 sm:p-6">
            <div className="flex items-center gap-3 mb-5">
              <div className="w-10 h-10 rounded-xl bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold">Edit Halaman Langganan &amp; Foto QRIS</h2>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Atur foto QRIS, judul, harga, dan catatan yang tampil saat pengguna membuka menu Langganan.
                </p>
              </div>
            </div>

            <div className="grid md:grid-cols-[240px_1fr] gap-6 items-start">
              <div className="space-y-3">
                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleQrFileChange(e)}
                  className="hidden"
                />
                <div className="aspect-square w-full max-w-[240px] rounded-2xl border border-dashed border-[#CBD2D9] dark:border-[#2A3942] bg-[#F8FAFB] dark:bg-[#202C33] flex items-center justify-center overflow-hidden p-3">
                  {dynamicQrPreviewUrl ? (
                    <img
                      src={dynamicQrPreviewUrl}
                      alt="Preview QRIS Dinamis"
                      className="w-full h-full object-contain rounded-xl bg-white p-1"
                    />
                  ) : topUpQrPreview ? (
                    <img
                      src={topUpQrPreview}
                      alt="Preview QRIS Top Up"
                      className="w-full h-full object-contain rounded-xl bg-white"
                    />
                  ) : (
                    <div className="text-center px-3 text-[#667781] dark:text-[#8696A0]">
                      <QrCode className="w-10 h-10 mx-auto opacity-50" />
                      <p className="mt-2 text-xs">Belum ada foto QRIS</p>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingQr}
                    onClick={() => qrFileInputRef.current?.click()}
                    className="flex-1 h-10 px-3 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {uploadingQr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{topUp?.qrImageURL ? 'Ganti QRIS' : 'Unggah QRIS'}</span>
                  </button>
                  {topUp?.qrImageURL && (
                    <button
                      type="button"
                      disabled={uploadingQr}
                      onClick={() => void handleRemoveQr()}
                      title="Hapus foto QRIS"
                      aria-label="Hapus foto QRIS"
                      className="h-10 w-10 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 flex items-center justify-center cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#667781] dark:text-[#8696A0]">
                  Format JPG, PNG, atau WebP (maks. 5 MB). Saat diunggah, kode QRIS otomatis dibaca agar nominal terisi otomatis.
                </p>
                {topUp?.qrImageURL && !dynamicQrInfo && (
                  <button
                    type="button"
                    disabled={detectingQris}
                    onClick={() => void handleDetectQrisFromExisting()}
                    className="w-full h-9 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942] text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {detectingQris ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <QrCode className="w-3.5 h-3.5" />
                    )}
                    <span>Deteksi QRIS Otomatis</span>
                  </button>
                )}
                {dynamicQrInfo && (
                  <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 text-[11px] text-emerald-700 dark:text-emerald-300 leading-relaxed">
                    <p className="font-semibold">QRIS Dinamis Aktif</p>
                    <p>
                      Scan langsung muncul{' '}
                      <span className="font-bold">{formatRupiah(dynamicQrInfo.amount)}</span>
                      {dynamicQrInfo.merchantName ? ` · ${dynamicQrInfo.merchantName}` : ''}
                    </p>
                  </div>
                )}
              </div>

              <form onSubmit={(e) => void handleSaveTopUpInfo(e)} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                    Judul Halaman Langganan
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={topUpTitle}
                    onChange={(e) => setTopUpTitle(e.target.value)}
                    placeholder="Contoh: Top Up Langganan VIP"
                    className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                    Harga Langganan (opsional)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={topUpPrice}
                    onChange={(e) => setTopUpPrice(e.target.value)}
                    placeholder="Contoh: Rp 25.000 / bulan"
                    className="w-full h-10 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                    Catatan Pembayaran
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={topUpInstructions}
                    onChange={(e) => setTopUpInstructions(e.target.value)}
                    placeholder="Contoh: Scan QRIS di atas lalu kirim bukti ke admin untuk aktivasi VIP."
                    className="w-full px-3 py-2.5 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm focus:outline-none focus:ring-2 focus:ring-[#00A884] resize-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#008069] dark:text-[#00A884] mb-1">
                    Data QRIS Nominal Otomatis (otomatis dari foto / tempel manual)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={topUpQrisPayload}
                    onChange={(e) => setTopUpQrisPayload(e.target.value)}
                    placeholder="Otomatis terisi saat unggah foto QRIS (diawali 000201...)"
                    className="w-full px-3 py-2 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#00A884] resize-none"
                  />
                </div>
                {topUpError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{topUpError}</p>
                )}
                {topUpMessage && (
                  <p className="text-xs font-medium text-[#008069] dark:text-[#00A884]">
                    {topUpMessage}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={savingTopUp}
                  className="h-10 px-5 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                >
                  {savingTopUp ? 'Menyimpan...' : 'Simpan Pengaturan Langganan'}
                </button>
              </form>
            </div>
          </section>
        )}

        {/* TAB 3: BLOKIR USER */}
        {activeTab === 'blocked' && (
          <>
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-4">
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">Total Pengguna</p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {overview?.stats.totalUsers ?? '–'}
                </p>
              </div>
              <div className="bg-white dark:bg-[#111B21] border border-rose-200 dark:border-rose-800/50 rounded-2xl p-4">
                <p className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1">
                  <Ban className="w-3.5 h-3.5" />
                  <span>Diblokir</span>
                </p>
                <p className="mt-1 text-2xl font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                  {overview?.stats.blockedUsers ?? '–'}
                </p>
              </div>
              <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-4">
                <p className="text-xs text-[#008069] dark:text-[#00A884] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Pengguna Aktif</span>
                </p>
                <p className="mt-1 text-2xl font-bold tabular-nums">
                  {overview
                    ? overview.stats.totalUsers - overview.stats.blockedUsers
                    : '–'}
                </p>
              </div>
            </section>

            <section className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-[#E9EDEF] dark:border-[#222E35] flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-[#667781] dark:text-[#8696A0] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={blockSearch}
                    onChange={(e) => setBlockSearch(e.target.value)}
                    placeholder="Cari nama atau nomor HP untuk blokir..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-sm focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'Semua' },
                      { id: 'blocked', label: 'Diblokir' },
                      { id: 'active', label: 'Aktif' },
                    ] as { id: BlockFilter; label: string }[]
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setBlockFilter(item.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        blockFilter === item.id
                          ? 'bg-[#008069] text-white'
                          : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {loadingOverview && !overview ? (
                <div className="py-12 flex flex-col items-center justify-center text-[#667781] dark:text-[#8696A0]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#008069]" />
                  <p className="mt-2 text-xs">Memuat daftar pengguna...</p>
                </div>
              ) : blockUsersList.length === 0 ? (
                <div className="py-12 px-4 text-center text-[#667781] dark:text-[#8696A0]">
                  <Users className="w-8 h-8 mx-auto opacity-50" />
                  <p className="mt-2 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                    Tidak ada pengguna yang cocok
                  </p>
                  <p className="mt-1 text-xs">Coba ubah kata kunci pencarian atau filter di atas.</p>
                </div>
              ) : (
                <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                  {blockUsersList.map((user) => {
                    const isBusy = updatingUid === user.uid;
                    return (
                      <li
                        key={user.uid}
                        className="p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between hover:bg-[#F5F6F6] dark:hover:bg-[#202C33]/60 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            name={user.displayName}
                            src={user.photoURL}
                            seed={user.uid}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-semibold truncate">{user.displayName}</p>
                              {user.isBlocked ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  <Ban className="w-3 h-3" />
                                  Diblokir
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#00A884]/15 text-[#008069] dark:text-[#00A884] text-[10px] font-semibold">
                                  Aktif
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#667781] dark:text-[#8696A0] truncate mt-0.5">
                              {user.phone ? (
                                <span className="font-mono-tabular">{user.phone}</span>
                              ) : (
                                <span>No HP belum diisi</span>
                              )}
                              {' · '}
                              <span>{user.isVip ? 'VIP' : 'Reguler'}</span>
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleBlock(user)}
                          className={`h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-60 ${
                            user.isBlocked
                              ? 'bg-[#008069] hover:bg-[#006B58] text-white'
                              : 'bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/50'
                          }`}
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : user.isBlocked ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Ban className="w-3.5 h-3.5" />
                          )}
                          <span>{user.isBlocked ? 'Buka Blokir' : 'Blokir User'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
        {/* TAB: KONFIRMASI PEMBAYARAN */}
        {activeTab === 'payments' && (
          <section className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-[#E9EDEF] dark:border-[#222E35] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold">Konfirmasi Pembayaran Langganan</h2>
                <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                  Setujui untuk langsung mengaktifkan status VIP pengguna, atau tolak jika pembayaran belum masuk.
                </p>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'pending', label: `Menunggu (${pendingPaymentsCount})` },
                    { id: 'approved', label: 'Disetujui' },
                    { id: 'rejected', label: 'Ditolak' },
                  ] as { id: PaymentFilter; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPaymentFilter(item.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                      paymentFilter === item.id
                        ? 'bg-[#008069] text-white'
                        : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#E2E6EA] dark:hover:bg-[#2A3942]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {loadingOverview && payments.length === 0 ? (
              <div className="py-12 flex flex-col items-center justify-center text-[#667781] dark:text-[#8696A0]">
                <Loader2 className="w-6 h-6 animate-spin text-[#008069]" />
                <p className="mt-2 text-xs">Memuat daftar konfirmasi...</p>
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="py-12 px-4 text-center text-[#667781] dark:text-[#8696A0]">
                <Receipt className="w-8 h-8 mx-auto opacity-50" />
                <p className="mt-2 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                  Belum ada konfirmasi pembayaran
                </p>
                <p className="mt-1 text-xs">
                  Saat pengguna menekan &quot;Saya Sudah Bayar&quot; di menu Langganan, permintaannya akan muncul di sini.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                {filteredPayments.map((item) => {
                  const isBusy = processingPaymentId === item.id;
                  return (
                    <li
                      key={item.id}
                      className="p-4 flex flex-col gap-3 hover:bg-[#F5F6F6]/70 dark:hover:bg-[#202C33]/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <Avatar
                            name={item.displayName}
                            src={item.photoURL}
                            seed={item.uid}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-semibold truncate">{item.displayName}</p>
                              {item.status === 'pending' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                                  <Clock className="w-3 h-3" />
                                  Menunggu
                                </span>
                              )}
                              {item.status === 'approved' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Disetujui
                                </span>
                              )}
                              {item.status === 'rejected' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  <XCircle className="w-3 h-3" />
                                  Ditolak
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">
                              {item.phone ? `${item.phone} · ` : ''}
                              {item.amountText ? `${item.amountText} · ` : ''}
                              {formatChatListTime(new Date(item.createdAt))}
                            </p>
                            {item.note && (
                              <p className="text-xs text-[#111B21] dark:text-[#E9EDEF] mt-1">
                                Catatan user: <span className="font-medium">{item.note}</span>
                              </p>
                            )}
                            {item.adminNote && (
                              <p
                                className={`text-xs mt-1 ${
                                  item.status === 'rejected'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                Catatan admin: {item.adminNote}
                              </p>
                            )}
                          </div>
                        </div>

                        {item.proofImageURL && adminToken && (
                          <AdminProofThumb
                            url={item.proofImageURL}
                            token={adminToken}
                            onOpen={setProofLightboxUrl}
                          />
                        )}
                      </div>

                      {item.status === 'pending' && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                          <input
                            type="text"
                            maxLength={200}
                            value={adminNotesById[item.id] || ''}
                            onChange={(e) =>
                              setAdminNotesById((prev) => ({
                                ...prev,
                                [item.id]: e.target.value,
                              }))
                            }
                            placeholder="Catatan / alasan penolakan (opsional)"
                            className="flex-1 h-9 px-3 rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] text-xs focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                          />
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewPayment(item, 'approve')}
                              className="flex-1 sm:flex-none h-9 px-3.5 rounded-lg bg-[#008069] hover:bg-[#006B58] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>Setujui</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleReviewPayment(item, 'reject')}
                              className="flex-1 sm:flex-none h-9 px-3.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50 border border-rose-200 dark:border-rose-800/50 disabled:opacity-60 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Tolak</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
      </main>

      {proofLightboxUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setProofLightboxUrl(null)}
        >
          <div className="relative max-w-lg w-full" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setProofLightboxUrl(null)}
              aria-label="Tutup bukti"
              className="absolute -top-10 right-0 w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={proofLightboxUrl}
              alt="Bukti pembayaran"
              className="w-full max-h-[80vh] object-contain rounded-2xl bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}
