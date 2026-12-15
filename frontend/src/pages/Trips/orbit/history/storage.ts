import { acceptFix, LIMIT, validFix, type Fix } from "./track"

// Use one read/write transaction per change. A tab with an old view of the
// trail cannot put its entire stale copy back after a deletion in another tab.
export async function historyStore(key: string, update?: Fix | "clear"): Promise<Fix[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("orbit-private-trails", 1)
    request.onupgradeneeded = () => request.result.createObjectStore("tracks")
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  try {
    return await new Promise<Fix[]>((resolve, reject) => {
      const tx = db.transaction("tracks", update ? "readwrite" : "readonly")
      const records = tx.objectStore("tracks")
      let result: Fix[] = []
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error)
      if (update === "clear") {
        records.delete(key)
        return
      }
      const read = records.get(key)
      read.onsuccess = () => {
        result = Array.isArray(read.result) ? read.result.slice(-LIMIT).filter(validFix) : []
        if (!update) return
        const accepted = acceptFix(result[result.length - 1], update, Date.now())
        if (accepted) {
          result = [...result.slice(-(LIMIT - 1)), accepted]
          records.put(result, key)
        }
      }
    })
  } finally {
    db.close()
  }
}
