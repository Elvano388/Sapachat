import { useEffect, useState } from 'react';
import { getSessionToken } from '../lib/api';

const mediaBlobCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 50;

function rememberBlobUrl(src: string, blobUrl: string) {
  if (mediaBlobCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = mediaBlobCache.keys().next().value;
    if (oldestKey) {
      const oldestUrl = mediaBlobCache.get(oldestKey);
      if (oldestUrl) URL.revokeObjectURL(oldestUrl);
      mediaBlobCache.delete(oldestKey);
    }
  }
  mediaBlobCache.set(src, blobUrl);
}

/**
 * Fetches protected `/api/*` media URLs with both cookie credentials and the
 * in-memory Bearer token so images/videos work reliably across standalone PWAs
 * and embedded preview iframes where third-party cookies may be blocked.
 */
export function useAuthMediaUrl(src: string | undefined | null): {
  url: string | null;
  loading: boolean;
  error: boolean;
} {
  const [url, setUrl] = useState<string | null>(() => {
    if (!src) return null;
    if (!src.startsWith('/api/')) return src;
    return mediaBlobCache.get(src) || null;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (!src || !src.startsWith('/api/')) return false;
    return !mediaBlobCache.has(src);
  });
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!src) {
      setUrl(null);
      setLoading(false);
      setError(false);
      return;
    }
    if (!src.startsWith('/api/')) {
      setUrl(src);
      setLoading(false);
      setError(false);
      return;
    }
    const cached = mediaBlobCache.get(src);
    if (cached) {
      setUrl(cached);
      setLoading(false);
      setError(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(false);

    const token = getSessionToken();
    void fetch(src, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const objectUrl = URL.createObjectURL(blob);
        rememberBlobUrl(src, objectUrl);
        setUrl(objectUrl);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled || err?.name === 'AbortError') return;
        setError(true);
        setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  return { url, loading, error };
}
