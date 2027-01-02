import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CheckCircle2, Crown, Loader2, QrCode, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuthMediaUrl } from '../hooks/useAuthMediaUrl';
import {
  convertStaticToDynamicQris,
  formatRupiah,
  getQrisMerchantName,
  isValidQrisPayload,
  parsePriceAmount,
  renderQrDataUrl,
} from '../lib/qris';
import type { TopUpSettings } from '../types/chat';

interface TopUpPageProps {
  isVip: boolean;
  displayName: string;
  phone?: string;
  onClose: () => void;
}

export function TopUpPage({ isVip, displayName, phone, onClose }: TopUpPageProps) {
  const [settings, setSettings] = useState<TopUpSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dynamicQrDataUrl, setDynamicQrDataUrl] = useState<string | null>(null);

  const { url: qrBlobUrl } = useAuthMediaUrl(settings?.qrImageURL || '');

  const dynamicInfo = useMemo(() => {
    const raw = settings?.qrisPayload?.trim() || '';
    const amount = parsePriceAmount(settings?.priceText);
    if (!isValidQrisPayload(raw) || !amount) {
      return null;
    }
    const payload = convertStaticToDynamicQris(raw, amount);
    if (!payload) return null;
    return {
      payload,
      amount,
      merchantName: getQrisMerchantName(raw),
    };
  }, [settings?.qrisPayload, settings?.priceText]);

  useEffect(() => {
    if (!dynamicInfo) {
      setDynamicQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void renderQrDataUrl(dynamicInfo.payload, 380)
      .then((dataUrl) => {
        if (!cancelled) setDynamicQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setDynamicQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [dynamicInfo]);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ topUp: TopUpSettings }>('/api/topup/info');
      setSettings(res.topUp);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat halaman Top Up.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const hasAnyQr = Boolean(dynamicInfo || settings?.qrImageURL);

  return (
    <div className="fixed inset-0 z-40 bg-[#F0F2F5] dark:bg-[#0B141A] flex flex-col">
      <header className="h-16 shrink-0 bg-white dark:bg-[#111B21] border-b border-[#E9EDEF] dark:border-[#222E35] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Kembali"
            className="w-9 h-9 rounded-full flex items-center justify-center text-[#111B21] dark:text-[#E9EDEF] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF] truncate">
              Top Up Langganan
            </h1>
            <p className="text-[11px] text-[#667781] dark:text-[#8696A0] truncate">
              {dynamicInfo ? 'QRIS Dinamis · Nominal otomatis' : 'Pembayaran melalui QR'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadSettings()}
          disabled={loading}
          title="Muat ulang"
          aria-label="Muat ulang"
          className="w-9 h-9 rounded-full flex items-center justify-center text-[#54656F] dark:text-[#AEBAC1] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-6">
        <div className="max-w-md mx-auto space-y-4">
          {/* Current Account Subscription Status */}
          <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-[#667781] dark:text-[#8696A0]">Status saat ini</p>
              <p className="text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF] truncate mt-0.5">
                {displayName}
              </p>
              {phone && (
                <p className="text-xs text-[#667781] dark:text-[#8696A0] font-mono-tabular">
                  {phone}
                </p>
              )}
            </div>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold shrink-0 ${
                isVip
                  ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300'
                  : 'bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#AEBAC1]'
              }`}
            >
              <Crown className="w-3.5 h-3.5" />
              {isVip ? 'VIP Aktif' : 'Reguler'}
            </span>
          </div>

          {error && (
            <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* QR Card */}
          <div className="bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] rounded-2xl p-5 text-center space-y-4">
            {loading ? (
              <div className="py-12 flex flex-col items-center justify-center text-[#667781] dark:text-[#8696A0]">
                <Loader2 className="w-6 h-6 animate-spin text-[#008069] dark:text-[#00A884]" />
                <p className="mt-2 text-xs">Memuat kode QR...</p>
              </div>
            ) : (
              <>
                <div>
                  <h2 className="text-base font-bold text-[#111B21] dark:text-[#E9EDEF]">
                    {settings?.title || 'Top Up Langganan VIP'}
                  </h2>
                  {settings?.priceText && (
                    <p className="mt-1 text-lg font-bold text-[#008069] dark:text-[#00A884]">
                      {settings.priceText}
                    </p>
                  )}
                </div>

                {hasAnyQr ? (
                  dynamicInfo ? (
                    <div className="space-y-3">
                      <div className="mx-auto max-w-[300px] bg-white p-4 rounded-2xl border border-[#E9EDEF] shadow-xs">
                        <div className="flex items-center justify-between text-[11px] font-bold tracking-wide text-[#111B21] pb-2 border-b border-[#F0F2F5] mb-3">
                          <span>QRIS</span>
                          <span className="text-[#008069]">{formatRupiah(dynamicInfo.amount)}</span>
                        </div>
                        {dynamicInfo.merchantName && (
                          <p className="text-xs font-semibold text-[#111B21] truncate mb-2">
                            {dynamicInfo.merchantName}
                          </p>
                        )}
                        {dynamicQrDataUrl ? (
                          <img
                            src={dynamicQrDataUrl}
                            alt={`QRIS Dinamis ${formatRupiah(dynamicInfo.amount)}`}
                            className="w-full h-auto rounded-lg object-contain"
                          />
                        ) : (
                          <div className="aspect-square flex items-center justify-center text-[#667781]">
                            <Loader2 className="w-6 h-6 animate-spin text-[#008069]" />
                          </div>
                        )}
                        <p className="mt-2 text-[10px] font-medium text-[#667781]">
                          Satu QRIS untuk semua e-wallet &amp; bank lokal
                        </p>
                      </div>
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Nominal {formatRupiah(dynamicInfo.amount)} terisi otomatis saat di-scan
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="mx-auto max-w-[300px] bg-white p-3 rounded-2xl border border-[#E9EDEF] shadow-xs">
                      {qrBlobUrl ? (
                        <img
                          src={qrBlobUrl}
                          alt="Kode QR Top Up"
                          className="w-full h-auto rounded-xl object-contain"
                        />
                      ) : (
                        <div className="aspect-square flex items-center justify-center text-[#667781]">
                          <Loader2 className="w-6 h-6 animate-spin text-[#008069]" />
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="mx-auto max-w-[280px] py-10 px-5 rounded-2xl bg-[#F0F2F5] dark:bg-[#202C33] text-[#667781] dark:text-[#8696A0] flex flex-col items-center">
                    <QrCode className="w-10 h-10 opacity-50" />
                    <p className="mt-3 text-sm font-medium text-[#111B21] dark:text-[#E9EDEF]">
                      Foto QR belum tersedia
                    </p>
                    <p className="mt-1 text-xs leading-relaxed">
                      Admin belum mengunggah foto QR pembayaran. Silakan cek kembali beberapa saat lagi.
                    </p>
                  </div>
                )}

                {settings?.instructions && (
                  <p className="text-xs text-[#54656F] dark:text-[#AEBAC1] leading-relaxed whitespace-pre-line">
                    {settings.instructions}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
