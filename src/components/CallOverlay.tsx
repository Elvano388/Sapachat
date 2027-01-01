import { useEffect, useRef } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorUp,
  Phone,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { formatDuration } from '../lib/format';
import type { ActiveCallState, PeerMediaState } from '../types/chat';

interface CallOverlayProps {
  callState: ActiveCallState;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  audioMuted: boolean;
  videoOff: boolean;
  screenSharing: boolean;
  peerMedia: PeerMediaState;
  callError: string | null;
  minimized: boolean;
  onToggleMinimize: () => void;
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onFlipCamera: () => void;
  onToggleScreenShare: () => void;
}

export function CallOverlay({
  callState,
  localStream,
  remoteStream,
  audioMuted,
  videoOff,
  screenSharing,
  peerMedia,
  callError,
  minimized,
  onToggleMinimize,
  onAccept,
  onReject,
  onHangup,
  onToggleMute,
  onToggleVideo,
  onFlipCamera,
  onToggleScreenShare,
}: CallOverlayProps) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, minimized, callState.phase]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream, minimized, callState.phase]);

  if (callState.phase === 'idle') return null;

  const isVideo = callState.mode === 'video';
  const hasRemoteVideo =
    isVideo &&
    remoteStream &&
    remoteStream.getVideoTracks().length > 0 &&
    !peerMedia.videoOff;

  const statusText = (() => {
    switch (callState.phase) {
      case 'calling':
        return 'Memanggil...';
      case 'ringing':
        return 'Berdering...';
      case 'incoming':
        return isVideo ? 'Panggilan video masuk' : 'Panggilan suara masuk';
      case 'connecting':
        return 'Menghubungkan...';
      case 'connected':
        return formatDuration(callState.durationSec);
      case 'ended':
        return callState.endReason || 'Panggilan berakhir';
      default:
        return '';
    }
  })();

  // Minimized Floating Call Bar (lets user keep chatting while on call)
  if (minimized && callState.phase !== 'incoming') {
    return (
      <div className="fixed top-4 right-4 z-50 bg-[#111B21] text-white border border-white/10 rounded-2xl shadow-2xl p-3 flex items-center gap-3 min-w-[260px]">
        <audio ref={remoteAudioRef} autoPlay playsInline />
        <Avatar
          name={callState.peerName}
          src={callState.peerPhotoURL}
          seed={callState.peerUid}
          size="sm"
        />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate">{callState.peerName}</p>
          <p className="text-xs text-[#00A884] font-mono-tabular">{statusText}</p>
        </div>
        <button
          type="button"
          onClick={onToggleMinimize}
          aria-label="Perbesar layar panggilan"
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onHangup}
          aria-label="Tutup panggilan"
          className="w-9 h-9 rounded-full bg-rose-600 hover:bg-rose-700 flex items-center justify-center cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
        </button>
      </div>
    );
  }

  // Incoming Call Modal
  if (callState.phase === 'incoming') {
    return (
      <div className="fixed inset-0 z-50 bg-[#0B141A]/90 backdrop-blur-md flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-3xl bg-[#111B21] border border-white/10 p-8 text-center text-white shadow-2xl">
          <div className="relative inline-flex items-center justify-center my-4">
            <span className="absolute w-28 h-28 rounded-full border-2 border-[#00A884]/60 animate-call-ring" />
            <Avatar
              name={callState.peerName}
              src={callState.peerPhotoURL}
              seed={callState.peerUid}
              size="xl"
            />
          </div>

          <h2 className="mt-4 text-2xl font-bold tracking-tight truncate">
            {callState.peerName}
          </h2>
          <p className="mt-1.5 text-sm text-[#8696A0] flex items-center justify-center gap-1.5">
            {isVideo ? <Video className="w-4 h-4 text-[#00A884]" /> : <Phone className="w-4 h-4 text-[#00A884]" />}
            {statusText}
          </p>

          <div className="mt-10 flex items-center justify-center gap-10">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onReject}
                aria-label="Tolak panggilan"
                className="w-16 h-16 rounded-full bg-rose-600 hover:bg-rose-700 flex items-center justify-center transition-colors cursor-pointer"
              >
                <PhoneOff className="w-7 h-7" />
              </button>
              <span className="text-xs text-[#AEBAC1]">Tolak</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={onAccept}
                aria-label="Terima panggilan"
                className="w-16 h-16 rounded-full bg-[#00A884] hover:bg-[#029475] flex items-center justify-center transition-colors cursor-pointer"
              >
                {isVideo ? <Video className="w-7 h-7" /> : <Phone className="w-7 h-7" />}
              </button>
              <span className="text-xs text-[#AEBAC1]">Terima</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Active / Outgoing Call Full-Screen Stage
  return (
    <div className="fixed inset-0 z-50 bg-[#0B141A] text-white flex flex-col">
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {/* Top Call Bar */}
      <div className="absolute top-0 left-0 right-0 z-20 px-4 sm:px-6 py-4 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent">
        <div>
          <p className="text-base sm:text-lg font-semibold leading-tight">{callState.peerName}</p>
          <p className="text-xs sm:text-sm text-white/80 font-mono-tabular mt-0.5">{statusText}</p>
        </div>

        <button
          type="button"
          onClick={onToggleMinimize}
          aria-label="Perkecil panggilan"
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
        >
          <Minimize2 className="w-5 h-5" />
        </button>
      </div>

      {/* Main Media Stage */}
      <div className="flex-1 relative flex items-center justify-center overflow-hidden">
        {hasRemoteVideo ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center text-center px-6">
            <div className="relative inline-flex items-center justify-center">
              {(callState.phase === 'calling' || callState.phase === 'ringing') && (
                <span className="absolute w-32 h-32 rounded-full border-2 border-[#00A884]/50 animate-call-ring" />
              )}
              <Avatar
                name={callState.peerName}
                src={callState.peerPhotoURL}
                seed={callState.peerUid}
                size="xl"
              />
            </div>
            <p className="mt-6 text-xl font-semibold">{callState.peerName}</p>
            <p className="mt-1 text-sm text-[#8696A0] font-mono-tabular">{statusText}</p>
            {callState.phase === 'connected' && peerMedia.videoOff && isVideo && (
              <p className="mt-3 text-xs text-white/60">Kamera lawan bicara dimatikan</p>
            )}
          </div>
        )}

        {/* Peer Muted Indicator */}
        {callState.phase === 'connected' && peerMedia.audioMuted && (
          <div className="absolute bottom-28 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-black/60 backdrop-blur-sm text-xs flex items-center gap-1.5">
            <MicOff className="w-3.5 h-3.5 text-rose-400" />
            <span>{callState.peerName} membisukan mikrofon</span>
          </div>
        )}

        {/* Local Self PiP Preview */}
        {isVideo && localStream && !videoOff && (
          <div className="absolute top-20 right-4 sm:right-6 w-28 sm:w-44 aspect-[3/4] sm:aspect-video rounded-2xl overflow-hidden bg-[#111B21] border border-white/15 shadow-2xl z-20">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover ${screenSharing ? '' : 'scale-x-[-1]'}`}
            />
          </div>
        )}

        {/* Non-fatal Error Banner */}
        {callError && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-xl bg-amber-500/90 text-[#111B21] text-xs font-medium max-w-sm text-center">
            {callError}
          </div>
        )}
      </div>

      {/* Bottom Control Bar */}
      <div className="relative z-20 pb-8 pt-4 px-4 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex justify-center">
        <div className="flex items-center gap-3 sm:gap-4 px-4 py-3 rounded-full bg-[#202C33]/90 backdrop-blur-md border border-white/10">
          <button
            type="button"
            title={audioMuted ? 'Nyalakan mikrofon' : 'Bisukan mikrofon'}
            aria-label={audioMuted ? 'Nyalakan mikrofon' : 'Bisukan mikrofon'}
            onClick={onToggleMute}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              audioMuted ? 'bg-white text-[#111B21]' : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {audioMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {isVideo && (
            <button
              type="button"
              title={videoOff ? 'Nyalakan kamera' : 'Matikan kamera'}
              aria-label={videoOff ? 'Nyalakan kamera' : 'Matikan kamera'}
              onClick={onToggleVideo}
              className={`w-12 h-12 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                videoOff ? 'bg-white text-[#111B21]' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              {videoOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
            </button>
          )}

          {isVideo && (
            <button
              type="button"
              title="Balik kamera"
              aria-label="Balik kamera depan/belakang"
              onClick={onFlipCamera}
              className="w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw className="w-5 h-5" />
            </button>
          )}

          {isVideo && callState.phase === 'connected' && (
            <button
              type="button"
              title={screenSharing ? 'Hentikan berbagi layar' : 'Bagikan layar'}
              aria-label={screenSharing ? 'Hentikan berbagi layar' : 'Bagikan layar'}
              onClick={onToggleScreenShare}
              className={`hidden sm:flex w-12 h-12 rounded-full items-center justify-center transition-colors cursor-pointer ${
                screenSharing ? 'bg-[#00A884] text-white' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              <MonitorUp className="w-5 h-5" />
            </button>
          )}

          <button
            type="button"
            title="Akhiri panggilan"
            aria-label="Akhiri panggilan"
            onClick={onHangup}
            className="w-14 h-12 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center transition-colors cursor-pointer"
          >
            <PhoneOff className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
