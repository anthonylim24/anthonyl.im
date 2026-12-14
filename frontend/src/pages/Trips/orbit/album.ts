// A small, device-only album. Never add images to the synced trip document.
// Re-encoding strips EXIF metadata, including GPS and the original filename.
export async function resizePhoto(file: File, maxEdge = 1600): Promise<Blob> {
  if (file.size > 20 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Unsupported image")
  const source = await createImageBitmap(file)
  try {
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(source.width * scale))
    canvas.height = Math.max(1, Math.round(source.height * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("No canvas")
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/jpeg", .86))
  } finally {
    source.close()
  }
}

export async function albumPhoto(key: string, update?: Blob | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("orbit-personal-album", 1)
    open.onupgradeneeded = () => open.result.createObjectStore("photos")
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction("photos", update === undefined ? "readonly" : "readwrite")
      const store = tx.objectStore("photos")
      if (update === null) store.delete(key)
      else if (update) store.put(update, key)
      const read = store.get(key)
      tx.oncomplete = () => resolve(read.result instanceof Blob ? read.result : null)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
