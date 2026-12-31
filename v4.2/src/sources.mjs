import { archiveIndex, bounded, pathKey, MAX_DOC, MAX_FILES, MAX_PROJECT } from './archive.mjs'

const types = new Map(
  Object.entries({
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    jfif: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    avif: 'image/avif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    weba: 'audio/webm',
  }),
)
const extension = (path) => path.split('.').pop().toLowerCase()
const isProject = (name) => /\.(z?drime|zip)$/i.test(name)
const localHelp = 'Déposez un projet DRIME, un MP3, une vidéo ou un dossier.'
export function webURL(raw, base) {
  let u
  try {
    u = new URL(raw, base)
  } catch {}
  if (!u || u.username || u.password || !['https:', 'http:'].includes(u.protocol))
    throw Error(
      'Indiquez une URL HTTP ou HTTPS. Pour un fichier local, utilisez « Ouvrir un fichier ».',
    )
  if (globalThis.location?.protocol === 'https:' && u.protocol !== 'https:')
    throw Error('Cette page sécurisée nécessite un lien HTTPS.')
  return u
}
function numbered(folder, n) {
  const at = folder.search(/[?#]/)
  const path = at === -1 ? folder : folder.slice(0, at)
  return path.replace(/\/+$/, '') + '/' + n + '.mp3' + (at === -1 ? '' : folder.slice(at))
}
function when(t) {
  return Number.isFinite(Number(t)) && Number(t) >= 0
}
function validTimes(items) {
  return (
    Array.isArray(items) &&
    items.length <= 10000 &&
    items.every(
      (item, i) =>
        item &&
        when(item.timecode) &&
        (!i || Number(item.timecode) >= Number(items[i - 1].timecode)),
    )
  )
}
function parse(raw) {
  let doc
  try {
    doc = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw Error('Document illisible. Vérifiez le fichier .drime ou son adresse.')
  }
  if (
    !doc?.drime_version ||
    !Array.isArray(doc.versions) ||
    !doc.versions.length ||
    doc.versions.length > 200
  )
    throw Error('Ce document ne contient pas de projet DRIME compatible.')
  const scenes = doc.sonorama ?? []
  if (
    !validTimes(scenes) ||
    scenes.some((s) => !Array.isArray(s.params) || !when(s.params[0]) || !Number(s.params[0]))
  )
    throw Error('La chronologie du montage est invalide.')
  for (const v of doc.versions) {
    if (
      !v ||
      typeof v.language !== 'string' ||
      !v.language.trim() ||
      !validTimes(v.subtitles) ||
      (v.titles != null && !validTimes(v.titles)) ||
      (scenes.length
        ? !Array.isArray(v.images) || v.images.length !== scenes.length
        : !v.video_url || !/^\d+:[0-5]\d:[0-5]\d(?:\.\d+)?$/.test(v.video_duration))
    )
      throw Error('Une version du projet est incomplète. Vérifiez les médias et les sous-titres.')
  }
  return { ...doc, scenes }
}
export async function resolveProject(raw, { name, base, files, root = '', signal, report } = {}) {
  const doc = parse(raw)
  const urls = new Map(),
    missing = new Set(),
    videos = new Set()
  const project = {
    name,
    versions: doc.versions,
    scenes: doc.scenes,
    primary: doc.drime_editor?.primary,
    videos,
    online: false,
    local: !base,
    dispose() {
      for (const src of urls.values()) URL.revokeObjectURL(src)
      urls.clear()
      videos.clear()
    },
  }
  const absent = (ref) => {
    missing.add(ref)
    return ''
  }
  async function media(ref) {
    signal?.throwIfAborted()
    if (!ref || ref === '0') return ''
    if (typeof ref !== 'string') throw Error('Adresse de média non valide.')
    if (base || /^https?:\/\//i.test(ref)) {
      try {
        const u = webURL(ref, base)
        if (!base) project.online = true
        return u.href
      } catch {
        return absent(ref)
      }
    }
    let path
    try {
      path = root + pathKey(decodeURIComponent(ref.split(/[?#]/)[0]))
    } catch {
      return absent(ref)
    }
    if (urls.has(path)) return urls.get(path)
    const file = files?.get(path),
      type = types.get(extension(path))
    if (!file?.size || !type) return absent(ref)
    report?.('Préparation des médias · ' + (urls.size + 1))
    const blob = await file.get()
    signal?.throwIfAborted()
    const src = URL.createObjectURL(blob.slice(0, blob.size, type))
    urls.set(path, src)
    if (type.startsWith('video/')) videos.add(src)
    return src
  }
  // Imported animation code, fonts, HTML and metadata never enter a script or the DOM.
  try {
    project.logo = await media(doc.logo)
    project.poster = await media(doc.poster)
    const montage = doc.scenes.length > 0
    if (!montage) project.music = await media(doc.drime_editor?.soundtrackUrl)
    for (const v of doc.versions) {
      v.video_url = await media(v.video_url)
      if (montage) for (const [i, image] of v.images.entries()) v.images[i] = await media(image)
      const folder = typeof v.audio_url === 'string' && v.audio_url !== '0' ? v.audio_url : ''
      const perCue =
        montage &&
        (Number(v.steps?.[0]) === 1 ||
          v.subtitles.some((c) => c.voiceover_url) ||
          (!v.steps?.length && !/\.(mp3|wav|m4a|ogg|flac|aac|opus|weba)($|[?#])/i.test(folder)))
      v.audio_url = perCue ? '' : await media(folder)
      for (const [i, c] of v.subtitles.entries()) {
        const link = c.voiceover_url || (folder ? numbered(folder, i + 1) : '')
        c.voiceover_url = perCue ? await media(link) : ''
      }
    }
    project.missing = missing.size
    project.firstMissing = missing.values().next().value
    if (!base && !files && missing.size)
      throw Error(
        'Ce .drime utilise des fichiers voisins. Déposez le dossier complet ou ouvrez le .zdrime.',
      )
    return project
  } catch (e) {
    project.dispose()
    throw e
  }
}
async function fromIndex(files, options) {
  const docs = [...files.keys()].filter(
    (k) => /\.drime$/i.test(k) && !k.split('/').pop().startsWith('._'),
  )
  if (!docs.length) throw Error('Aucun fichier .drime dans le dossier ou l’archive.')
  if (docs.length > 1)
    throw Error('Plusieurs fichiers .drime trouvés. Choisissez un seul projet avec ses médias.')
  const name = docs[0],
    entry = files.get(name)
  if (entry.size > MAX_DOC) throw Error('Le fichier .drime est trop volumineux.')
  return resolveProject(await (await entry.get()).text(), {
    ...options,
    name,
    files,
    base: undefined,
    root: name.slice(0, name.lastIndexOf('/') + 1),
  })
}
async function readFile(file, name, opts) {
  opts.signal?.throwIfAborted()
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  if (/\.(zip|zdrime)$/i.test(name) || (signature[0] === 80 && signature[1] === 75)) {
    opts.report?.('Ouverture de l’archive…')
    return fromIndex(await archiveIndex(file, opts.signal), opts)
  }
  if (file.size > MAX_DOC) throw Error('Le fichier .drime est trop volumineux.')
  return resolveProject(await file.text(), { ...opts, name })
}
// Standalone media use the native media pipeline. In particular, do not
// fetch the entire MP4 or require CORS for ordinary progressive playback.
const mediaFile = (name, type = '') =>
  /\.(mp3|mp4|m4v|webm|wepm|weba|mov|ogv|ogg|m3u8)$/i.test(name) ||
  /^(video\/|audio\/(mpeg|mp3|webm)\b)/i.test(type)
function standalone(src, name, type, local = false) {
  const mp3 = /\.mp3$/i.test(name) || /^audio\/(mpeg|mp3)\b/i.test(type)
  return {
    name,
    standalone: true,
    mp3,
    audioOnly: mp3 || /\.weba$/i.test(name) || /^audio\//i.test(type),
    scenes: [],
    videos: new Set([src]),
    versions: [{ name, language: 'und', subtitles: [], video_url: src, video_duration: 0 }],
    dispose() {
      if (local) URL.revokeObjectURL(src)
    },
  }
}
export async function fromURL(url, options = {}) {
  const src = webURL(url, options.baseURL)
  let name = src.pathname.split('/').pop() || 'Média'
  try {
    name = decodeURIComponent(name)
  } catch {}
  if (mediaFile(name, options.type)) return standalone(src.href, name, options.type)
  const { signal, report } = options
  let response
  try {
    response = await fetch(src, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch (e) {
    signal?.throwIfAborted()
    throw Error(
      'Téléchargement impossible. Vérifiez la connexion et les autorisations de partage du serveur (CORS).',
    )
  }
  if (!response.ok || !response.body)
    throw Error('Projet inaccessible (HTTP ' + response.status + ').')
  const base = webURL(response.url || src.href)
  const type = response.headers.get('content-type')
  if (mediaFile(base.pathname, type)) {
    await response.body.cancel()
    return standalone(base.href, base.pathname.split('/').pop() || name, type)
  }
  const length = Number(response.headers.get('content-length'))
  if (length > MAX_PROJECT) {
    await response.body.cancel()
    throw Error('Cette archive dépasse 1 Go.')
  }
  const blob = await bounded(response.body, MAX_PROJECT, signal, (n) => {
    report?.(
      'Téléchargement · ' +
        (length
          ? Math.min(100, Math.round((100 * n) / length)) + ' %'
          : (n / 1048576).toFixed(1) + ' Mo'),
    )
  })
  return readFile(blob, base.pathname.split('/').pop() || 'Projet DRIME', { ...options, base })
}
export async function fromFiles(list, options = {}) {
  if (!list.length) throw Error(localHelp)
  if (list.length === 1) {
    const file = list[0].file
    if (!isProject(file.name) && mediaFile(file.name, file.type)) {
      // Preserve the bytes of a WebM accidentally named .wepm and hint the correct MIME type.
      const source = /\.wepm$/i.test(file.name) ? file.slice(0, file.size, 'video/webm') : file
      return standalone(URL.createObjectURL(source), file.name, file.type, true)
    }
  }
  if (list.length === 1 && isProject(list[0].file.name))
    return readFile(list[0].file, list[0].file.name, options)
  if (list.length > MAX_FILES) throw Error('Le dossier contient trop de fichiers.')
  const files = new Map()
  for (const { file, path } of list) {
    const key = pathKey(path || file.webkitRelativePath || file.name)
    if (files.has(key))
      throw Error('Deux fichiers portent le même nom. Déposez le dossier du projet.')
    files.set(key, { size: file.size, get: async () => file })
  }
  return fromIndex(files, options)
}

// Snapshot the entries in the drop event, before DataTransfer becomes protected.
// Directory readers can return entries in batches of 100.
export async function dropped(data, signal) {
  const entries = Array.from(data.items || [], (i) => i.webkitGetAsEntry?.()).filter(Boolean)
  const files = Array.from(data.files || [], (file) => ({ file }))
  if (!entries.some((item) => item.isDirectory)) return files
  const out = []
  let count = 0
  async function visit(entry, prefix = '') {
    signal?.throwIfAborted()
    if (++count > MAX_FILES)
      throw Error('Trop de fichiers. Déposez uniquement le dossier du projet.')
    const path = prefix + entry.name
    if (entry.isFile) {
      if (/\.drime$/i.test(path) || types.has(extension(path)))
        out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), path })
    } else {
      const reader = entry.createReader()
      for (;;) {
        const items = await new Promise((ok, no) => reader.readEntries(ok, no))
        if (!items.length) break
        for (const child of items) await visit(child, path + '/')
      }
    }
  }
  for (const entry of entries) await visit(entry)
  return out
}
