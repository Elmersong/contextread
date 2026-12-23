import type { SavedBookRecord, SavedBookSummary } from "../types";

const DB_NAME = "contextread_bookshelf_db";
const DB_VERSION = 1;
const STORE_NAME = "books";

function openBookshelfDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Failed to open IndexedDB"));
  });
}

export async function listLocalBooks(): Promise<SavedBookRecord[]> {
  try {
    const db = await openBookshelfDb();
    return await new Promise<SavedBookRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as SavedBookRecord[];
        items.sort((a, b) => b.created_at.localeCompare(a.created_at));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveLocalBook(book: SavedBookRecord): Promise<void> {
  try {
    const db = await openBookshelfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(book);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore storage failures gracefully
  }
}

export async function getLocalBook(id: string): Promise<SavedBookRecord | null> {
  try {
    const db = await openBookshelfDb();
    return await new Promise<SavedBookRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as SavedBookRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteLocalBook(id: string): Promise<void> {
  try {
    const db = await openBookshelfDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export function toBookSummary(book: SavedBookRecord): SavedBookSummary {
  return {
    id: book.id,
    server_id: book.server_id ?? null,
    filename: book.filename,
    title: book.title,
    page_count: book.page_count,
    chapter_count: book.chapters.length,
    detection_method: book.detection_method,
    created_at: book.created_at,
  };
}
