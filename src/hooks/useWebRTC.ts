import { useCallback, useEffect, useRef, useState } from 'react';
import { createCallLog, sendMessage, updateCallLog } from '../lib/chatService';
import { formatDuration, makeSafeId } from '../lib/format';
import type { ActiveCallState, CallMode, PeerMediaState, PublicUser } from '../types/chat';
import type { WsInboundEvent } from './useWebSocketSignaling';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

const IDLE_CALL: ActiveCallState = {
  phase: 'idle',
  callId: '',
  chatId: '',
  mode: 'video',
  direction: 'outgoing',
  peerUid: '',
  peerName: '',
  peerPhotoURL: '',
  startedAt: null,
  durationSec: 0,
};

function createTonePlayer() {
  let ctx: AudioContext | null = null;
  let timer: number | null = null;

  const playBeep = (freqA: number, freqB: number, duration = 0.25) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!ctx) ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqA, ctx.currentTime);
      osc.frequency.setValueAtTime(freqB, ctx.currentTime + duration * 0.45);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + duration + 0.02);
    } catch {
      // Ignore autoplay errors
    }
  };

  return {
    startRing() {
      this.stop();
      playBeep(523.25, 659.25, 0.35);
      timer = window.setInterval(() => playBeep(523.25, 659.25, 0.35), 2200);
    },
    startDial() {
      this.stop();
      playBeep(425, 425, 0.42);
      timer = window.setInterval(() => playBeep(425, 425, 0.42), 2600);
    },
    stop() {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    },
  };
}

export function useWebRTC(
  currentUser: PublicUser | null,
  sendSignal: (payload: Record<string, unknown>) => boolean
) {
  const [callState, setCallState] = useState<ActiveCallState>(IDLE_CALL);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [audioMuted, setAudioMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [peerMedia, setPeerMedia] = useState<PeerMediaState>({
    audioMuted: false,
    videoOff: false,
    screenSharing: false,
  });
  const [callError, setCallError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const remoteCandidatesQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const callStateRef = useRef<ActiveCallState>(IDLE_CALL);
  const iceServersRef = useRef<RTCIceServer[]>(DEFAULT_ICE_SERVERS);
  const endTimerRef = useRef<number | null>(null);
  const toneRef = useRef(createTonePlayer());
  const currentUserRef = useRef(currentUser);
  currentUserRef.current = currentUser;
  callStateRef.current = callState;

  // Fetch ICE server config from Express backend once
  useEffect(() => {
    fetch('/api/ice-servers')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.iceServers && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers as RTCIceServer[];
        }
      })
      .catch(() => {
        // Fallback STUN already configured
      });
  }, []);

  // Live duration timer when connected
  useEffect(() => {
    if (callState.phase !== 'connected' || !callState.startedAt) return;
    const id = window.setInterval(() => {
      setCallState((prev) =>
        prev.phase === 'connected' && prev.startedAt
          ? { ...prev, durationSec: Math.floor((Date.now() - prev.startedAt) / 1000) }
          : prev
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [callState.phase, callState.startedAt]);

  const cleanupMediaAndPeer = useCallback(() => {
    toneRef.current.stop();
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteCandidatesQueueRef.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setAudioMuted(false);
    setVideoOff(false);
    setScreenSharing(false);
    setMinimized(false);
    setPeerMedia({ audioMuted: false, videoOff: false, screenSharing: false });
  }, []);

  const scheduleResetToIdle = useCallback((delayMs = 1800) => {
    if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
    endTimerRef.current = window.setTimeout(() => {
      setCallState(IDLE_CALL);
      setCallError(null);
    }, delayMs);
  }, []);

  const finishCall = useCallback(
    (
      reason: string,
      finalStatus: 'ended' | 'missed' | 'rejected',
      notifyPeer: boolean,
      logMessageToChat = false
    ) => {
      const snap = callStateRef.current;
      const duration = snap.startedAt ? Math.floor((Date.now() - snap.startedAt) / 1000) : 0;

      if (notifyPeer && snap.callId && snap.peerUid) {
        sendSignal({
          type: 'call:hangup',
          callId: snap.callId,
          targetUid: snap.peerUid,
        });
      }

      if (snap.callId) {
        void updateCallLog(snap.callId, finalStatus, duration);
      }

      if (logMessageToChat && currentUserRef.current && snap.chatId && snap.phase !== 'idle') {
        const modeText = snap.mode === 'video' ? 'Panggilan video' : 'Panggilan suara';
        const summary =
          finalStatus === 'ended' && duration > 0
            ? `${modeText} · ${formatDuration(duration)}`
            : finalStatus === 'rejected'
            ? `${modeText} ditolak`
            : `${modeText} tak terjawab`;
        void sendMessage(snap.chatId, currentUserRef.current, {
          type: 'call',
          text: summary,
          durationSec: duration,
        }).catch(() => {});
      }

      cleanupMediaAndPeer();
      setCallState((prev) =>
        prev.phase === 'idle' ? IDLE_CALL : { ...prev, phase: 'ended', durationSec: duration, endReason: reason }
      );
      scheduleResetToIdle(1800);
    },
    [cleanupMediaAndPeer, scheduleResetToIdle, sendSignal]
  );

  const acquireLocalMedia = useCallback(async (mode: CallMode, facing: 'user' | 'environment' = 'user') => {
    setCallError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: mode === 'video' ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      return stream;
    } catch (err) {
      if (mode === 'video') {
        // Fallback to audio-only when camera is unavailable
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          setVideoOff(true);
          setCallError('Kamera tidak tersedia — melanjutkan dengan suara saja.');
          return audioOnly;
        } catch {
          // Fall through to error message
        }
      }
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Izin kamera/mikrofon ditolak oleh browser.'
          : 'Tidak dapat mengakses mikrofon atau kamera perangkat.';
      setCallError(message);
      return null;
    }
  }, []);

  const createPeerConnection = useCallback(
    (callId: string, peerUid: string, stream: MediaStream | null) => {
      if (pcRef.current) {
        pcRef.current.close();
      }
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcRef.current = pc;

      const remote = new MediaStream();
      setRemoteStream(remote);

      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      }

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remote.addTrack(track);
        });
        // Trigger fresh reference so video elements re-bind reliably
        setRemoteStream(new MediaStream(remote.getTracks()));
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendSignal({
            type: 'call:signal',
            callId,
            targetUid: peerUid,
            signal: { candidate: event.candidate.toJSON() },
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          toneRef.current.stop();
          setCallState((prev) =>
            prev.callId === callId
              ? { ...prev, phase: 'connected', startedAt: prev.startedAt ?? Date.now() }
              : prev
          );
          void updateCallLog(callId, 'answered', 0);
        } else if (pc.connectionState === 'failed') {
          finishCall('Koneksi terputus', 'ended', true, true);
        }
      };

      return pc;
    },
    [finishCall, sendSignal]
  );

  const flushIceCandidates = useCallback(async (pc: RTCPeerConnection) => {
    const queue = remoteCandidatesQueueRef.current;
    remoteCandidatesQueueRef.current = [];
    for (const cand of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const startCall = useCallback(
    async (chatId: string, peer: { uid: string; displayName: string; photoURL: string }, mode: CallMode) => {
      if (!currentUserRef.current) return;
      if (callStateRef.current.phase !== 'idle') return;
      if (peer.uid === currentUserRef.current.uid) return;

      const callId = makeSafeId('call');
      const nextState: ActiveCallState = {
        phase: 'calling',
        callId,
        chatId,
        mode,
        direction: 'outgoing',
        peerUid: peer.uid,
        peerName: peer.displayName,
        peerPhotoURL: peer.photoURL || '',
        startedAt: null,
        durationSec: 0,
      };
      setCallState(nextState);
      setCallError(null);
      setMinimized(false);
      toneRef.current.startDial();

      const stream = await acquireLocalMedia(mode, 'user');
      if (!stream) {
        toneRef.current.stop();
        scheduleResetToIdle(2600);
        setCallState((prev) => ({ ...prev, phase: 'ended', endReason: 'Perangkat media tidak tersedia' }));
        return;
      }

      void createCallLog({
        callId,
        chatId,
        caller: currentUserRef.current,
        calleeId: peer.uid,
        calleeName: peer.displayName,
        mode,
      }).catch(() => {});

      const sent = sendSignal({
        type: 'call:invite',
        callId,
        chatId,
        mode,
        targetUid: peer.uid,
        fromPhotoURL: currentUserRef.current.photoURL || '',
      });

      if (!sent) {
        toneRef.current.stop();
        cleanupMediaAndPeer();
        setCallState((prev) => ({ ...prev, phase: 'ended', endReason: 'Koneksi real-time belum siap' }));
        scheduleResetToIdle(2200);
      }
    },
    [acquireLocalMedia, cleanupMediaAndPeer, scheduleResetToIdle, sendSignal]
  );

  const acceptIncomingCall = useCallback(async () => {
    const snap = callStateRef.current;
    if (snap.phase !== 'incoming') return;
    toneRef.current.stop();
    setCallState((prev) => ({ ...prev, phase: 'connecting' }));

    const stream = await acquireLocalMedia(snap.mode, 'user');
    createPeerConnection(snap.callId, snap.peerUid, stream);

    sendSignal({
      type: 'call:accept',
      callId: snap.callId,
      targetUid: snap.peerUid,
    });
  }, [acquireLocalMedia, createPeerConnection, sendSignal]);

  const rejectIncomingCall = useCallback(() => {
    const snap = callStateRef.current;
    if (snap.phase !== 'incoming') return;
    toneRef.current.stop();
    sendSignal({
      type: 'call:reject',
      callId: snap.callId,
      targetUid: snap.peerUid,
      reason: 'declined',
    });
    void updateCallLog(snap.callId, 'rejected', 0);
    cleanupMediaAndPeer();
    setCallState(IDLE_CALL);
  }, [cleanupMediaAndPeer, sendSignal]);

  const hangupCall = useCallback(() => {
    const snap = callStateRef.current;
    if (snap.phase === 'idle') return;
    const isAnswered = snap.phase === 'connected';
    finishCall('Panggilan berakhir', isAnswered ? 'ended' : 'missed', true, snap.direction === 'outgoing');
  }, [finishCall]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !audioMuted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setAudioMuted(nextMuted);
    const snap = callStateRef.current;
    if (snap.callId && snap.peerUid) {
      sendSignal({
        type: 'call:media-state',
        callId: snap.callId,
        targetUid: snap.peerUid,
        audioMuted: nextMuted,
        videoOff,
        screenSharing,
      });
    }
  }, [audioMuted, screenSharing, sendSignal, videoOff]);

  const toggleVideo = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !videoOff;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setVideoOff(nextOff);
    const snap = callStateRef.current;
    if (snap.callId && snap.peerUid) {
      sendSignal({
        type: 'call:media-state',
        callId: snap.callId,
        targetUid: snap.peerUid,
        audioMuted,
        videoOff: nextOff,
        screenSharing,
      });
    }
  }, [audioMuted, screenSharing, sendSignal, videoOff]);

  const flipCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const pc = pcRef.current;
    if (!stream || callStateRef.current.mode !== 'video') return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;

      const oldTrack = stream.getVideoTracks()[0];
      if (oldTrack) {
        stream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      stream.addTrack(newTrack);

      const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
      }
      setFacingMode(nextFacing);
      setLocalStream(new MediaStream(stream.getTracks()));
    } catch {
      setCallError('Tidak dapat mengganti kamera pada perangkat ini.');
    }
  }, [facingMode]);

  const toggleScreenShare = useCallback(async () => {
    const pc = pcRef.current;
    const stream = localStreamRef.current;
    if (!pc || !stream) return;
    const snap = callStateRef.current;

    if (screenSharing) {
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      const camTrack = stream.getVideoTracks()[0] || null;
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && camTrack) {
        await sender.replaceTrack(camTrack);
      }
      setScreenSharing(false);
      sendSignal({
        type: 'call:media-state',
        callId: snap.callId,
        targetUid: snap.peerUid,
        audioMuted,
        videoOff,
        screenSharing: false,
      });
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;
      screenStreamRef.current = displayStream;

      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenTrack);
      }
      screenTrack.onended = () => {
        const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
        if (sender && camTrack) void sender.replaceTrack(camTrack);
        screenStreamRef.current = null;
        setScreenSharing(false);
      };
      setScreenSharing(true);
      sendSignal({
        type: 'call:media-state',
        callId: snap.callId,
        targetUid: snap.peerUid,
        audioMuted,
        videoOff,
        screenSharing: true,
      });
    } catch {
      // User cancelled screen share dialog
    }
  }, [audioMuted, screenSharing, sendSignal, videoOff]);

  const handleWsCallEvent = useCallback(
    async (event: WsInboundEvent) => {
      const snap = callStateRef.current;

      if (event.type === 'call:invite') {
        if (snap.phase !== 'idle') {
          sendSignal({
            type: 'call:reject',
            callId: event.callId,
            targetUid: event.fromUid,
            reason: 'busy',
          });
          return;
        }
        toneRef.current.startRing();
        setCallError(null);
        setMinimized(false);
        setCallState({
          phase: 'incoming',
          callId: event.callId,
          chatId: event.chatId,
          mode: event.mode,
          direction: 'incoming',
          peerUid: event.fromUid,
          peerName: event.fromName,
          peerPhotoURL: event.fromPhotoURL,
          startedAt: null,
          durationSec: 0,
        });
        sendSignal({
          type: 'call:ringing',
          callId: event.callId,
          targetUid: event.fromUid,
        });
        return;
      }

      if (event.type === 'call:offline' && event.callId === snap.callId) {
        finishCall('Pengguna sedang offline', 'missed', false, true);
        return;
      }

      if (event.type === 'call:vip-required' && event.callId === snap.callId) {
        finishCall(event.error || 'Fitur panggilan khusus pengguna VIP', 'ended', false, false);
        return;
      }

      if (event.type === 'call:ringing' && event.callId === snap.callId) {
        setCallState((prev) => (prev.phase === 'calling' ? { ...prev, phase: 'ringing' } : prev));
        return;
      }

      if (event.type === 'call:accept' && event.callId === snap.callId) {
        toneRef.current.stop();
        setCallState((prev) => ({ ...prev, phase: 'connecting' }));
        const pc = createPeerConnection(snap.callId, snap.peerUid, localStreamRef.current);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sendSignal({
            type: 'call:signal',
            callId: snap.callId,
            targetUid: snap.peerUid,
            signal: { sdp: pc.localDescription },
          });
        } catch {
          finishCall('Gagal membuat koneksi video', 'ended', true, true);
        }
        return;
      }

      if (event.type === 'call:reject' && event.callId === snap.callId) {
        const msg = event.reason === 'busy' ? 'Sedang dalam panggilan lain' : 'Panggilan ditolak';
        finishCall(msg, 'rejected', false, true);
        return;
      }

      if (event.type === 'call:hangup' && event.callId === snap.callId) {
        const isAnswered = snap.phase === 'connected';
        finishCall('Panggilan selesai', isAnswered ? 'ended' : 'missed', false, false);
        return;
      }

      if (event.type === 'call:media-state' && event.callId === snap.callId) {
        setPeerMedia({
          audioMuted: event.audioMuted,
          videoOff: event.videoOff,
          screenSharing: event.screenSharing,
        });
        return;
      }

      if (event.type === 'call:signal' && event.callId === snap.callId) {
        let pc = pcRef.current;
        if (!pc) {
          pc = createPeerConnection(snap.callId, snap.peerUid, localStreamRef.current);
        }
        const sig = event.signal as {
          sdp?: RTCSessionDescriptionInit;
          candidate?: RTCIceCandidateInit;
        };
        try {
          if (sig.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
            await flushIceCandidates(pc);
            if (sig.sdp.type === 'offer') {
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendSignal({
                type: 'call:signal',
                callId: snap.callId,
                targetUid: snap.peerUid,
                signal: { sdp: pc.localDescription },
              });
            }
          } else if (sig.candidate) {
            if (pc.remoteDescription && pc.remoteDescription.type) {
              await pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
            } else {
              remoteCandidatesQueueRef.current.push(sig.candidate);
            }
          }
        } catch {
          // Ignore malformed signaling races
        }
      }
    },
    [createPeerConnection, finishCall, flushIceCandidates, sendSignal]
  );

  useEffect(() => {
    return () => {
      if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
      cleanupMediaAndPeer();
    };
  }, [cleanupMediaAndPeer]);

  return {
    callState,
    localStream,
    remoteStream,
    audioMuted,
    videoOff,
    screenSharing,
    peerMedia,
    callError,
    minimized,
    setMinimized,
    startCall,
    acceptIncomingCall,
    rejectIncomingCall,
    hangupCall,
    toggleMute,
    toggleVideo,
    flipCamera,
    toggleScreenShare,
    handleWsCallEvent,
  };
}
