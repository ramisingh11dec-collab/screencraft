import type { TelemetryData } from '@shared/types';

export interface StoredExtensionRecording {
  id: string;
  name: string;
  createdAt: string;
  screenBlob: Blob;
  telemetry: TelemetryData;
}

const DB_NAME = 'screencraft_ext_recordings_v1';
const STORE_NAME = 'recordings';

function openRecordingDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveExtensionRecording(rec: StoredExtensionRecording): Promise<void> {
  const db = await openRecordingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save recording'));
    });
  } finally {
    db.close();
  }
}

export async function loadExtensionRecording(id: string): Promise<StoredExtensionRecording | null> {
  const db = await openRecordingDb();
  try {
    return await new Promise<StoredExtensionRecording | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredExtensionRecording | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to load recording'));
    });
  } finally {
    db.close();
  }
}

export async function deleteExtensionRecording(id: string): Promise<void> {
  const db = await openRecordingDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete recording'));
    });
  } finally {
    db.close();
  }
}
