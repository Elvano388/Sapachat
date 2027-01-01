import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'full' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="h-11 px-5 rounded-xl bg-[#008069] hover:bg-[#006B58] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
        >
          <Download className="w-4 h-4 shrink-0" />
          Pasang Aplikasi
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title="Pasang SapaChat sebagai aplikasi"
          aria-label="Pasang Aplikasi"
          className="h-8 px-2.5 rounded-lg bg-[#00A884]/15 hover:bg-[#00A884]/25 text-[#008069] dark:text-[#00A884] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Install</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111B21] border border-[#E9EDEF] dark:border-[#222E35] p-6 shadow-xl text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="Ikon SapaChat"
                  className="w-10 h-10 rounded-xl shrink-0"
                />
                <div>
                  <h3 className="text-base font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                    Pasang SapaChat
                  </h3>
                  <p className="text-xs text-[#667781] dark:text-[#8696A0]">
                    Akses cepat dari layar utama
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup"
                className="p-1 rounded-lg text-[#667781] hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-[#41525D] dark:text-[#AEBAC1] list-decimal list-inside">
                <li>
                  Ketuk tombol <strong className="inline-flex items-center gap-1"><Share className="w-3.5 h-3.5 inline" /> Bagikan</strong> di Safari.
                </li>
                <li>
                  Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama</strong>.
                </li>
                <li>
                  Ketuk <strong>Tambah</strong> untuk memasang SapaChat.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-sm text-[#41525D] dark:text-[#AEBAC1] list-decimal list-inside">
                <li>
                  Buka menu titik tiga (<strong>⋮</strong>) di pojok kanan atas browser Chrome.
                </li>
                <li>
                  Pilih <strong>Install aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>.
                </li>
                <li>
                  Konfirmasi <strong>Install</strong> — ikon SapaChat akan muncul di HP Anda.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full h-10 rounded-xl bg-[#008069] hover:bg-[#006B58] text-white text-sm font-semibold cursor-pointer transition-colors"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}
