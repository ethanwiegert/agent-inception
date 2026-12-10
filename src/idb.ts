export type Upgrade = (db: IDBDatabase, tx: IDBTransaction, oldVersion: number) => void;

export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function idbDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function openDbPool(
  name: string,
  version: number,
  upgrade: Upgrade,
): () => Promise<IDBDatabase> {
  let pending: Promise<IDBDatabase> | null = null;
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(name, version);
      req.onupgradeneeded = (e) => upgrade(req.result, req.transaction!, e.oldVersion);
      req.onsuccess = () => {
        const db = req.result;
        const forget = () => {
          pending = null;
          db.close();
        };
        db.onversionchange = forget;
        db.onclose = () => (pending = null);
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  return () => {
    pending ??= open().catch((e) => {
      pending = null;
      throw e;
    });
    return pending;
  };
}
