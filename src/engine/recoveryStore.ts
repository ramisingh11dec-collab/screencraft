import type { TelemetryData } from '@shared/types';

const DB_NAME = 'screencraft_recovery_v1';
const DB_VERSION = 1;
const STORE_META = 'sessions';
const STORE_CHUNKS = 'chunks';

export interface RecoverySessionMeta {
  id: string;
  name: string;
  startedAt: string;
  mimeType: string;
  updatedAt: number;
  chunkCount: number;
  telemetry?: TelemetryData;
}

export interface RecoveredRecording {
  id: string;
  name: string;
  startedAt: string;
  mimeType: string;
  blob: Blob;
  telemetry: TelemetryData;
}

function openRecoveryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
          const store = db.createObjectStore(STORE_CHUNKS, { keyPath: 'key' });
          store.createIndex('sessionId', 'sessionId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function beginRecoverySession(
  id: string,
  name: string,
  mimeType: string,
): Promise<void> {
  const db = await openRecoveryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({
      id,
      name,
      startedAt: new Date().toISOString(),
      mimeType,
      updatedAt: Date.now(),
      chunkCount: 0,
    } satisfies RecoverySessionMeta);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function appendRecoveryChunk(
  sessionId: string,
  seq: number,
  chunk: Blob,
): Promise<void> {
  const db = await openRecoveryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([STORE_CHUNKS, STORE_META], 'readwrite');
    tx.objectStore(STORE_CHUNKS).put({
      key: `${sessionId}_${String(seq).padStart(6, '0')}`,
      sessionId,
      seq,
      blob: chunk,
    });
    const metaStore = tx.objectStore(STORE_META);
    const getReq = metaStore.get(sessionId);
    getReq.onsuccess = () => {
      const meta = getReq.result as RecoverySessionMeta | undefined;
      if (meta) {
        meta.chunkCount = Math.max(meta.chunkCount, seq + 1);
        meta.updatedAt = Date.now();
        metaStore.put(meta);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function saveRecoveryTelemetry(
  sessionId: string,
  telemetry: TelemetryData,
): Promise<void> {
  const db = await openRecoveryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const req = store.get(sessionId);
    req.onsuccess = () => {
      const meta = req.result as RecoverySessionMeta | undefined;
      if (meta) {
        meta.telemetry = telemetry;
        meta.updatedAt = Date.now();
        store.put(meta);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function clearRecoverySession(sessionId?: string): Promise<void> {
  const db = await openRecoveryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction([STORE_META, STORE_CHUNKS], 'readwrite');
    if (!sessionId) {
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_CHUNKS).clear();
    } else {
      tx.objectStore(STORE_META).delete(sessionId);
      const idx = tx.objectStore(STORE_CHUNKS).index('sessionId');
      const cur = idx.openCursor(IDBKeyRange.only(sessionId));
      cur.onsuccess = () => {
        const cursor = cur.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();
}

export async function getPendingRecoverySession(): Promise<RecoveredRecording | null> {
  const db = await openRecoveryDb();
  if (!db) return null;
  try {
    const metas = await new Promise<RecoverySessionMeta[]>((resolve) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => resolve((req.result as RecoverySessionMeta[]) ?? []);
      req.onerror = () => resolve([]);
    });

    const candidate = metas
      .filter((m) => m.chunkCount > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!candidate) return null;

    const chunks = await new Promise<Array<{ seq: number; blob: Blob }>>((resolve) => {
      const tx = db.transaction(STORE_CHUNKS, 'readonly');
      const idx = tx.objectStore(STORE_CHUNKS).index('sessionId');
      const req = idx.getAll(IDBKeyRange.only(candidate.id));
      req.onsuccess = () => resolve((req.result as Array<{ seq: number; blob: Blob }>) ?? []);
      req.onerror = () => resolve([]);
    });

    if (chunks.length === 0) return null;
    chunks.sort((a, b) => a.seq - b.seq);
    const blob = new Blob(
      chunks.map((c) => c.blob),
      { type: candidate.mimeType || 'video/webm' },
    );
    if (blob.size < 1024) return null;

    const telemetry: TelemetryData = candidate.telemetry ?? {
      fps: 60,
      durationMs: Math.max(3000, chunks.length * 1000),
      display: { width: 1920, height: 1080, scaleFactor: 1 },
      events: [],
    };

    return {
      id: candidate.id,
      name: `${candidate.name} (Recovered)`,
      startedAt: candidate.startedAt,
      mimeType: candidate.mimeType || 'video/webm',
      blob,
      telemetry,
    };
  } finally {
    db.close();
  }
}

export async function checkStorageHeadroom(): Promise<{
  availableGb: number;
  lowSpace: boolean;
}> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { availableGb: 99, lowSpace: false };
    }
    const est = await navigator.storage.estimate();
    const quota = est.quota ?? 0;
    const usage = est.usage ?? 0;
    if (quota <= 0) return { availableGb: 99, lowSpace: false };
    const availGb = Math.max(0, (quota - usage) / (1024 * 1024 * 1024));
    return {
      availableGb: Number(availGb.toFixed(2)),
      lowSpace: availGb < 1.0,
    };
  } catch {
    return { availableGb: 99, lowSpace: false };
  }
}
