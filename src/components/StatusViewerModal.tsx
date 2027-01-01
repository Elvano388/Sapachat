import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { useAuthMediaUrl } from '../hooks/useAuthMediaUrl';
import { formatRelativeTime } from '../lib/format';
import type { StatusDoc } from '../types/chat';

interface StatusViewerModalProps {
  status: StatusDoc;
  statuses?: StatusDoc[];
  currentUserUid?: string;
  onSelectStatus?: (status: StatusDoc) => void;
  onDeleteStatus?: (statusId: string) => Promise<void>;
  onClose: () => void;
}

const IMAGE_OR_TEXT_DURATION_MS = 6000;

export function StatusViewerModal({
  status,
  statuses,
  currentUserUid,
  onSelectStatus,
  onDeleteStatus,
  onClose,
}: StatusViewerModalProps) {
  const playlist = statuses && statuses.length > 0 ? statuses : [status];
  const currentIndex = Math.max(0, playlist.findIndex((s) => s.id === status.id));
  const activeStatus = playlist[currentIndex] || status;
  const mediaType = activeStatus.mediaType || 'text';
  const isMedia = mediaType === 'image' || mediaType === 'video';

  const { url: mediaUrl, loading: mediaLoading, error: mediaError } = useAuthMediaUrl(
    isMedia ? activeStatus.mediaURL : null
  );

  const [progress, setProgress] = useState(0); // 0..100
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timerStartRef = useRef<number>(Date.now());
  const elapsedBeforePauseRef = useRef<number>(0);

  const goNext = useCallback(() => {
    if (currentIndex + 1 < playlist.length && onSelectStatus) {
      onSelectStatus(playlist[currentIndex + 1]);
    } else {
      onClose();
    }
  }, [currentIndex, playlist, onSelectStatus, onClose]);

  const goPrev = useCallback(() => {
    if (currentIndex > 0 && onSelectStatus) {
      onSelectStatus(playlist[currentIndex - 1]);
    } else {
      setProgress(0);
      elapsedBeforePauseRef.current = 0;
      timerStartRef.current = Date.now();
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }
    }
  }, [currentIndex, playlist, onSelectStatus]);

  // Reset progress whenever active status changes
  useEffect(() => {
    setProgress(0);
    setPaused(false);
    elapsedBeforePauseRef.current = 0;
    timerStartRef.current = Date.now();
  }, [activeStatus.id]);

  // Auto-advance timer for text and photo statuses
  useEffect(() => {
    if (mediaType === 'video') return;
    if (mediaType === 'image' && (mediaLoading || !mediaUrl) && !mediaError) return;
    if (paused) return;

    timerStartRef.current = Date.now();
    const interval = window.setInterval(() => {
      const elapsed = elapsedBeforePauseRef.current + (Date.now() - timerStartRef.current);
      const pct = Math.min(100, (elapsed / IMAGE_OR_TEXT_DURATION_MS) * 100);
      setProgress(pct);
      if (pct >= 100) {
        window.clearInterval(interval);
        goNext();
      }
    }, 50);

    return () => {
      window.clearInterval(interval);
      elapsedBeforePauseRef.current += Date.now() - timerStartRef.current;
    };
  }, [activeStatus.id, mediaType, mediaLoading, mediaUrl, mediaError, paused, goNext]);

  // Sync video playback with paused state
  useEffect(() => {
    if (mediaType !== 'video' || !videoRef.current) return;
    if (paused) {
      videoRef.current.pause();
    } else {
      void videoRef.current.play().catch(() => {
        // Fallback to muted autoplay if browser blocks audio autoplay
        if (videoRef.current) {
          videoRef.current.muted = true;
          setMuted(true);
          void videoRef.current.play().catch(() => {});
        }
      });
    }
  }, [paused, mediaType, mediaUrl]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, goNext, goPrev]);

  const handleDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onDeleteStatus || deleting) return;
    setDeleting(true);
    setPaused(true);
    try {
      await onDeleteStatus(activeStatus.id);
      if (playlist.length <= 1) {
        onClose();
      } else if (currentIndex + 1 < playlist.length && onSelectStatus) {
        onSelectStatus(playlist[currentIndex + 1]);
      } else if (currentIndex > 0 && onSelectStatus) {
        onSelectStatus(playlist[currentIndex - 1]);
      } else {
        onClose();
      }
    } finally {
      setDeleting(false);
    }
  };

  const isOwn = Boolean(currentUserUid && activeStatus.authorId === currentUserUid);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center text-white select-none touch-none"
      style={{
        backgroundColor: isMedia ? '#000000' : activeStatus.bgColor || '#008069',
      }}
      onPointerDown={() => setPaused(true)}
      onPointerUp={() => setPaused(false)}
      onPointerLeave={() => setPaused(false)}
      onPointerCancel={() => setPaused(false)}
    >
      {/* Top Progress Bars + Author Header */}
      <div
        className="absolute top-0 left-0 right-0 z-20 pt-3 px-3 sm:px-6 pb-8 bg-gradient-to-b from-black/60 via-black/25 to-transparent"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <div className="max-w-3xl mx-auto flex items-center gap-1 mb-3">
          {playlist.map((item, idx) => {
            const fill =
              idx < currentIndex ? 100 : idx === currentIndex ? progress : 0;
            return (
              <div
                key={item.id}
                className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden"
              >
                <div
                  className="h-full bg-white rounded-full transition-[width] duration-75 ease-linear"
                  style={{ width: `${fill}%` }}
                />
              </div>
            );
          })}
        </div>

        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar
              name={activeStatus.authorName}
              src={activeStatus.authorPhotoURL}
              seed={activeStatus.authorId}
              size="sm"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">
                {isOwn ? 'Saya' : activeStatus.authorName}
              </p>
              <p className="text-xs text-white/80">
                {formatRelativeTime(activeStatus.createdAt)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {mediaType === 'video' && (
              <button
                type="button"
                aria-label={muted ? 'Nyalakan suara' : 'Bisukan suara'}
                onClick={() => setMuted((m) => !m)}
                className="w-9 h-9 rounded-full bg-black/30 hover:bg-black/50 flex items-center justify-center cursor-pointer"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            )}
            {isOwn && onDeleteStatus && (
              <button
                type="button"
                disabled={deleting}
                aria-label="Hapus status"
                onClick={handleDelete}
                className="w-9 h-9 rounded-full bg-black/30 hover:bg-rose-600/80 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                {deleting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              aria-label="Tutup status"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-black/30 hover:bg-black/50 flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
        {mediaType === 'image' ? (
          mediaLoading ? (
            <Loader2 className="w-8 h-8 animate-spin text-white/75" />
          ) : mediaError || !mediaUrl ? (
            <p className="text-sm text-white/75 px-6 text-center">
              Gagal memuat foto status.
            </p>
          ) : (
            <img
              src={mediaUrl}
              alt={activeStatus.text || 'Status foto'}
              className="max-w-full max-h-full object-contain"
              draggable={false}
            />
          )
        ) : mediaType === 'video' ? (
          mediaLoading ? (
            <Loader2 className="w-8 h-8 animate-spin text-white/75" />
          ) : mediaError || !mediaUrl ? (
            <p className="text-sm text-white/75 px-6 text-center">
              Gagal memuat video status.
            </p>
          ) : (
            <video
              key={activeStatus.id}
              ref={videoRef}
              src={mediaUrl}
              autoPlay
              playsInline
              muted={muted}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                  setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
                }
              }}
              onEnded={goNext}
              className="max-w-full max-h-full object-contain bg-black"
            />
          )
        ) : (
          <p className="max-w-2xl text-center text-2xl sm:text-4xl font-semibold leading-snug tracking-tight px-8 whitespace-pre-wrap break-words">
            {activeStatus.text}
          </p>
        )}

        {/* Left / Right Tap Navigation Zones */}
        <div
          className="absolute inset-y-20 left-0 w-1/3 z-10 cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
        />
        <div
          className="absolute inset-y-20 right-0 w-1/3 z-10 cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
        />

        {/* Desktop Prev / Next Arrows */}
        {playlist.length > 1 && currentIndex > 0 && (
          <button
            type="button"
            aria-label="Status sebelumnya"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/40 hover:bg-black/65 items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        {playlist.length > 1 && currentIndex + 1 < playlist.length && (
          <button
            type="button"
            aria-label="Status berikutnya"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/40 hover:bg-black/65 items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      {/* Caption Overlay for Photo / Video Statuses */}
      {isMedia && activeStatus.text && (
        <div
          className="absolute bottom-0 left-0 right-0 z-20 px-5 pt-10 pb-6 sm:pb-8 bg-gradient-to-t from-black/80 via-black/45 to-transparent flex justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="max-w-2xl text-center text-sm sm:text-base font-medium leading-relaxed text-white whitespace-pre-wrap break-words drop-shadow-sm">
            {activeStatus.text}
          </p>
        </div>
      )}
    </div>
  );
}
