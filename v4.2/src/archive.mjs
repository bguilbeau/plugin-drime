// DRIME exports use ordinary ZIP entries. Read the central directory first:
// client-zip writes the size and CRC *after* each streamed local entry.
// Slicing a Blob avoids copying all stored videos into JS memory.
export const MAX_DOC = 12 * 1024 * 1024
export const MAX_PROJECT = 1024 ** 3
export const MAX_FILES = 20000
const bad = () => {
  throw Error('Archive .zdrime incomplète ou endommagée.')
}
const utf8 = new TextDecoder('utf-8', { fatal: true })
export function pathKey(name) {
  const clean = name.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
  if (
    !clean ||
    clean.length > 2048 ||
    /[\u0000-\u001f:]/.test(clean) ||
    clean.split('/').some((s) => !s || s === '..' || s === '.')
  )
    throw Error('Chemin de fichier non valide dans le projet.')
  return clean
}
export async function bounded(stream, limit, signal, progress) {
  const reader = stream.getReader(),
    chunks = []
  let size = 0
  try {
    while (true) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw Error('Fichier trop volumineux pour la lecture dans le navigateur.')
      chunks.push(value)
      progress?.(size)
    }
    return new Blob(chunks)
  } catch (e) {
    await reader.cancel().catch(() => {})
    throw e
  } finally {
    reader.releaseLock()
  }
}

const lookup = Uint32Array.from({ length: 256 }, (_, c) => {
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
async function verify(blob, expected, signal) {
  let crc = -1
  const reader = blob.stream().getReader()
  try {
    while (true) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      for (let j = 0; j < value.length; j++) crc = (crc >>> 8) ^ lookup[(crc ^ value[j]) & 255]
    }
  } finally {
    reader.releaseLock()
  }
  if (~crc >>> 0 !== expected) bad()
}
const read = async (blob, start, length) =>
  new DataView(await blob.slice(start, start + length).arrayBuffer())
const u16 = (v, i) => v.getUint16(i, true)
const u32 = (v, i) => v.getUint32(i, true)
export async function archiveIndex(file, signal) {
  if (file.size > MAX_PROJECT) throw Error('Le lecteur accepte les archives jusqu’à 1 Go.')
  const start = Math.max(0, file.size - 65557)
  const tail = await read(file, start, file.size - start)
  let end = tail.byteLength - 22
  while (
    end >= 0 &&
    (u32(tail, end) !== 0x06054b50 || end + 22 + u16(tail, end + 20) !== tail.byteLength)
  )
    end--
  if (end < 0 || u32(tail, end + 4) || u16(tail, end + 8) !== u16(tail, end + 10)) bad()
  const count = u16(tail, end + 10),
    size = u32(tail, end + 12),
    offset = u32(tail, end + 16)
  if (count > MAX_FILES || size > 16 * 1024 * 1024) throw Error('Trop de fichiers dans l’archive.')
  if (offset + size !== start + end) bad()
  const table = await read(file, offset, size)
  const entries = new Map()
  let cursor = 0,
    total = 0
  for (let n = 0; n < count; n++) {
    signal?.throwIfAborted()
    const pos = cursor
    if (pos + 46 > size || u32(table, pos) !== 0x02014b50) bad()
    const method = u16(table, pos + 10),
      crc = u32(table, pos + 16),
      packed = u32(table, pos + 20)
    const length = u32(table, pos + 24),
      nameLength = u16(table, pos + 28),
      local = u32(table, pos + 42)
    cursor += 46 + nameLength + u16(table, pos + 30) + u16(table, pos + 32)
    if (cursor > size || local + 30 + packed > offset || !nameLength || u16(table, pos + 34)) bad()
    const name = utf8.decode(new Uint8Array(table.buffer, pos + 46, nameLength))
    const path = pathKey(name.replace(/\/$/, ''))
    if (
      name.endsWith('/') ||
      path.startsWith('__MACOSX/') ||
      path.split('/').pop().startsWith('._')
    )
      continue
    if (entries.has(path)) throw Error('Deux fichiers portent le même nom dans l’archive.')
    if (u16(table, pos + 8) & 1 || ![0, 8].includes(method))
      throw Error('Utilisez une archive ZIP standard sans mot de passe.')
    total += length
    if (total > MAX_PROJECT) throw Error('Les médias décompressés dépassent 1 Go.')
    if (!method && length !== packed) bad()
    entries.set(path, {
      size: length,
      async get() {
        const header = await read(file, local, 30)
        if (u32(header, 0) !== 0x04034b50 || u16(header, 8) !== method || u16(header, 6) & 1) bad()
        const at = local + 30 + u16(header, 26) + u16(header, 28)
        if (
          at + packed > offset ||
          utf8.decode(await file.slice(local + 30, local + 30 + u16(header, 26)).arrayBuffer()) !==
            name
        )
          bad()
        let blob = file.slice(at, at + packed)
        if (method === 8) {
          if (!globalThis.DecompressionStream)
            throw Error('Ce navigateur ne prend pas en charge les archives compressées.')
          blob = await bounded(
            blob.stream().pipeThrough(new DecompressionStream('deflate-raw')),
            length,
            signal,
          )
        }
        if (blob.size !== length) bad()
        await verify(blob, crc, signal)
        return blob
      },
    })
  }
  if (cursor !== size) bad()
  return entries
}
