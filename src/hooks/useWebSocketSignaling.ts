import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionToken } from '../lib/api';
import type { PublicUser, TypingState } from '../types/chat';

export type WsSyncEvent =
  | { type: 'sync:directory' }
  | { type: 'sync:chats' }
  | { type: 'sync:messages'; chatId: string }
  | { type: 'sync:calls' }
  | { type: 'sync:statuses' };

export type WsInboundEvent =
  | { type: 'registered'; uid: string }
  | { type: 'presence:snapshot'; onlineUids: string[] }
  | { type: 'typing'; chatId: string; fromUid: string; fromName: string; isTyping: boolean }
  | WsSyncEvent
  | {
      type: 'call:invite';
      callId: string;
      chatId: string;
      mode: 'video' | 'audio';
      fromUid: string;
      fromName: string;
      fromPhotoURL: string;
    }
  | { type: 'call:offline'; callId: string; targetUid: string }
  | { type: 'call:vip-required'; callId: string; error?: string }
  | { type: 'call:ringing'; callId: string; fromUid: string }
  | { type: 'call:accept'; callId: string; fromUid: string; fromName: string }
  | { type: 'call:reject'; callId: string; fromUid: string; reason?: string }
  | { type: 'call:hangup'; callId: string; fromUid: string }
  | { type: 'call:signal'; callId: string; fromUid: string; signal: Record<string, unknown> }
  | {
      type: 'call:media-state';
      callId: string;
      fromUid: string;
      audioMuted: boolean;
      videoOff: boolean;
      screenSharing: boolean;
    };

export function useWebSocketSignaling(
  currentUser: PublicUser | null,
  onCallEvent: (event: WsInboundEvent) => void,
  onSyncEvent?: (event: WsSyncEvent) => void
) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const callEventRef = useRef(onCallEvent);
  const syncEventRef = useRef(onSyncEvent);
  const [onlineUids, setOnlineUids] = useState<Set<string>>(new Set());
  const [typingByChat, setTypingByChat] = useState<Record<string, TypingState>>({});
  const [connected, setConnected] = useState(false);

  callEventRef.current = onCallEvent;
  syncEventRef.current = onSyncEvent;

  const sendSignal = useCallback((payload: Record<string, unknown>): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
  }, []);

  const sendTyping = useCallback(
    (chatId: string, targetUids: string[], isTyping: boolean) => {
      sendSignal({
        type: 'typing',
        chatId,
        targetUids,
        isTyping,
      });
    },
    [sendSignal]
  );

  // Prune stale typing indicators
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTypingByChat((prev) => {
        let changed = false;
        const next: Record<string, TypingState> = {};
        for (const [chatId, state] of Object.entries(prev)) {
          if (state.expiresAt > now) {
            next[chatId] = state;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1500);
    return () => window.clearInterval(timer);
  }, []);

  const uid = currentUser?.uid || '';

  useEffect(() => {
    if (!uid) {
      setOnlineUids(new Set());
      setConnected(false);
      return;
    }

    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        const token = getSessionToken();
        if (token) {
          ws.send(
            JSON.stringify({
              type: 'register',
              token,
            })
          );
        }
      };

      ws.onmessage = (msg) => {
        let data: WsInboundEvent;
        try {
          data = JSON.parse(String(msg.data)) as WsInboundEvent;
        } catch {
          return;
        }
        if (!data || typeof data.type !== 'string') return;

        if (data.type === 'presence:snapshot') {
          setOnlineUids(new Set(Array.isArray(data.onlineUids) ? data.onlineUids : []));
          return;
        }

        if (data.type === 'typing') {
          setTypingByChat((prev) => {
            const next = { ...prev };
            if (data.isTyping) {
              next[data.chatId] = {
                uid: data.fromUid,
                name: data.fromName,
                expiresAt: Date.now() + 4500,
              };
            } else {
              delete next[data.chatId];
            }
            return next;
          });
          return;
        }

        if (data.type.startsWith('sync:')) {
          syncEventRef.current?.(data as WsSyncEvent);
          return;
        }

        if (data.type.startsWith('call:')) {
          callEventRef.current(data);
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (!disposed) {
          attempt = Math.min(attempt + 1, 6);
          const delay = Math.min(1000 * Math.pow(1.6, attempt), 12000);
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [uid]);

  return {
    connected,
    onlineUids,
    typingByChat,
    sendSignal,
    sendTyping,
  };
}
