import pg from 'pg';

const { Pool } = pg;

export type MediaBucket = 'avatars' | 'voices' | 'statuses' | 'topup' | 'payments';

const ALLOWED_BUCKETS = new Set<MediaBucket>(['avatars', 'voices', 'statuses', 'topup', 'payments']);
const SAFE_MEDIA_FILENAME_REGEX =
  /^[a-zA-Z0-9_-]+\.(jpg|png|webp|mp4|webm|mov|ogg|m4a|aac|wav|mp3)$/;

function isValidMediaKey(bucket: MediaBucket, filename: string): boolean {
  return ALLOWED_BUCKETS.has(bucket) && SAFE_MEDIA_FILENAME_REGEX.test(filename);
}

function makeMediaKey(bucket: MediaBucket, filename: string): string {
  return `${bucket}:${filename}`;
}

function resolveSslConfig(databaseUrl: string): boolean | { rejectUnauthorized: boolean } | undefined {
  if (process.env.DATABASE_SSL === 'false') return false;
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    if (parsed.searchParams.has('sslmode')) {
      return undefined;
    }
  } catch {
    // Fall back to default TLS check below
  }
  return {
    rejectUnauthorized: process.env.DATABASE_SSL_NO_VERIFY !== 'true',
  };
}

class PostgresStorage {
  private pool: pg.Pool | null = null;
  private ready = false;
  private mediaKeys = new Set<string>();
  private saveQueue: Promise<void> = Promise.resolve();
  private latestPendingPayload: string | null = null;
  private writeLoopRunning = false;
  private lastError: string | null = null;

  isEnabled(): boolean {
    return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
  }

  isReady(): boolean {
    return this.ready && this.pool !== null;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  async init(): Promise<unknown | null> {
    const rawUrl = process.env.DATABASE_URL?.trim();
    if (!rawUrl) {
      this.lastError = null;
      return null;
    }

    try {
      const ssl = resolveSslConfig(rawUrl);
      this.pool = new Pool({
        connectionString: rawUrl,
        ...(ssl !== undefined ? { ssl } : {}),
        max: 5,
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 15_000,
      });

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS sapachat_store (
          id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at BIGINT NOT NULL
        );
      `);

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS sapachat_media (
          bucket TEXT NOT NULL,
          filename TEXT NOT NULL,
          mime TEXT NOT NULL,
          data BYTEA NOT NULL,
          updated_at BIGINT NOT NULL,
          PRIMARY KEY (bucket, filename)
        );
      `);

      const mediaRes = await this.pool.query<{ bucket: string; filename: string }>(
        'SELECT bucket, filename FROM sapachat_media'
      );
      this.mediaKeys.clear();
      for (const row of mediaRes.rows) {
        if (ALLOWED_BUCKETS.has(row.bucket as MediaBucket) && SAFE_MEDIA_FILENAME_REGEX.test(row.filename)) {
          this.mediaKeys.add(makeMediaKey(row.bucket as MediaBucket, row.filename));
        }
      }

      const storeRes = await this.pool.query<{ payload: unknown }>(
        'SELECT payload FROM sapachat_store WHERE id = $1',
        ['main']
      );

      this.ready = true;
      this.lastError = null;
      return storeRes.rows[0]?.payload ?? null;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  queueStoreSave(serializedJson: string): Promise<void> {
    if (!this.isReady()) return Promise.resolve();
    this.latestPendingPayload = serializedJson;

    if (!this.writeLoopRunning) {
      this.writeLoopRunning = true;
      this.saveQueue = this.drainSaveQueue();
    }

    return this.saveQueue;
  }

  private async drainSaveQueue(): Promise<void> {
    let consecutiveFailures = 0;
    try {
      while (this.latestPendingPayload !== null && this.pool) {
        const payload = this.latestPendingPayload;
        this.latestPendingPayload = null;
        try {
          await this.pool.query(
            `INSERT INTO sapachat_store (id, payload, updated_at)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (id)
             DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
            ['main', payload, Date.now()]
          );
          this.lastError = null;
          consecutiveFailures = 0;
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          consecutiveFailures += 1;
          console.error(
            `Failed to persist store to PostgreSQL (attempt ${consecutiveFailures}):`,
            err
          );
          if (this.latestPendingPayload === null) {
            this.latestPendingPayload = payload;
          }
          if (consecutiveFailures >= 3) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 600 * consecutiveFailures));
        }
      }
    } finally {
      this.writeLoopRunning = false;
    }
  }

  async flushPendingSaves(): Promise<void> {
    await this.saveQueue;
    if (this.latestPendingPayload !== null) {
      await this.drainSaveQueue();
    }
  }

  hasMedia(bucket: MediaBucket, filename: string): boolean {
    if (!isValidMediaKey(bucket, filename)) return false;
    return this.mediaKeys.has(makeMediaKey(bucket, filename));
  }

  async putMedia(
    bucket: MediaBucket,
    filename: string,
    mime: string,
    data: Buffer
  ): Promise<void> {
    if (!this.isReady() || !this.pool) {
      throw new Error('PostgreSQL storage is not initialized');
    }
    if (!isValidMediaKey(bucket, filename)) {
      throw new Error('Invalid media bucket or filename');
    }
    const safeMime = mime.slice(0, 100);
    await this.pool.query(
      `INSERT INTO sapachat_media (bucket, filename, mime, data, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (bucket, filename)
       DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
      [bucket, filename, safeMime, data, Date.now()]
    );
    this.mediaKeys.add(makeMediaKey(bucket, filename));
  }

  async getMedia(
    bucket: MediaBucket,
    filename: string
  ): Promise<{ mime: string; data: Buffer } | null> {
    if (!this.isReady() || !this.pool) return null;
    if (!isValidMediaKey(bucket, filename)) return null;
    const res = await this.pool.query<{ mime: string; data: Buffer }>(
      'SELECT mime, data FROM sapachat_media WHERE bucket = $1 AND filename = $2',
      [bucket, filename]
    );
    const row = res.rows[0];
    if (!row) {
      this.mediaKeys.delete(makeMediaKey(bucket, filename));
      return null;
    }
    return { mime: row.mime, data: row.data };
  }

  async deleteMedia(bucket: MediaBucket, filename: string): Promise<void> {
    if (!this.isReady() || !this.pool) return;
    if (!isValidMediaKey(bucket, filename)) return;
    this.mediaKeys.delete(makeMediaKey(bucket, filename));
    try {
      await this.pool.query(
        'DELETE FROM sapachat_media WHERE bucket = $1 AND filename = $2',
        [bucket, filename]
      );
    } catch (err) {
      console.error('Failed to delete media from PostgreSQL:', err);
    }
  }

  async close(): Promise<void> {
    await this.flushPendingSaves();
    if (this.pool) {
      const p = this.pool;
      this.pool = null;
      this.ready = false;
      await p.end();
    }
  }
}

export const pgStorage = new PostgresStorage();
