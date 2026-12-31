import test from 'node:test'
import assert from 'node:assert/strict'
import { crc32, deflateRawSync } from 'node:zlib'
import { fromURL, fromFiles, webURL, dropped, resolveProject } from '../src/sources.mjs'
import { bounded, pathKey, archiveIndex, MAX_DOC, MAX_PROJECT } from '../src/archive.mjs'

const doc = (version = {}) =>
  JSON.stringify({
    drime_version: '4.1',
    drime_editor: { primary: 'fr' },
    sonorama: [{ timecode: 0, params: [5000], anim: 'drime-sonorama-basic' }],
    versions: [
      {
        language: 'fr',
        images: ['./photo%20A.png'],
        audio_url: 'fr',
        steps: [1],
        subtitles: [{ timecode: 0, sentence: 'Bonjour', voiceover_url: '' }],
        ...version,
      },
    ],
  })
const entry = (path, body = 'data') => ({ path, file: new File([body], path.split('/').pop()) })
const base = 'https://test.invalid/videos/demo.drime'

test('resolve redirected .drime paths, voice numbering and query strings', async (t) => {
  const response = new Response(doc({ audio_url: 'fr/?id=123', video_url: 'music.mp3' }))
  Object.defineProperty(response, 'url', { value: base })
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    assert.equal(init.credentials, 'omit')
    return response
  })
  const p = await fromURL('https://test.invalid/go')
  const v = p.versions[0]
  assert.equal(p.primary, 'fr')
  assert.equal(v.images[0], 'https://test.invalid/videos/photo%20A.png')
  assert.equal(v.subtitles[0].voiceover_url, 'https://test.invalid/videos/fr/1.mp3?id=123')
  assert.equal(v.video_url, 'https://test.invalid/videos/music.mp3')
  assert.equal(p.missing, 0)
})
test('native video goes directly to the media element, including extensionless URLs with type', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('preloaded video'))
  for (const path of ['clip.MP4?v=1', 'clip.webm', 'clip.ogv', 'clip.mov', 'clip.m4v', 'stream']) {
    const p = await fromURL(path, { baseURL: base, type: path === 'stream' ? 'video/mp4' : null })
    assert.equal(p.standalone, true)
    assert.equal(p.versions[0].video_url, new URL(path, base).href)
    p.dispose()
  }
  assert.equal(fetch.mock.callCount(), 0)
})
test('local movie releases the object URL on disposal', async () => {
  const p = await fromFiles([entry('clip.webm')])
  const src = p.versions[0].video_url
  assert.equal(await (await fetch(src)).text(), 'data')
  p.dispose()
  await assert.rejects(fetch(src))
})
test('drop reads every batch of a nested folder and resolves encoded paths', async () => {
  const file = (name, body) => ({ name, isFile: true, file: (ok) => ok(entry(name, body).file) })
  const dir = (name, ...children) => ({
    name,
    isDirectory: true,
    createReader: () => ({
      readEntries: (ok) => ok(children.splice(0, 1)),
    }),
  })
  const folder = dir(
    'proj',
    file('demo.drime', doc()),
    file('photo A.png'),
    dir('fr', file('1.mp3')),
    file('unrelated.txt'),
  )
  const files = await dropped({ items: [{ webkitGetAsEntry: () => folder }] })
  assert.equal(files.length, 3)
  const p = await fromFiles(files)
  assert.equal(p.missing, 0)
  assert.equal(p.online, false)
  const v = p.versions[0]
  assert.equal((await fetch(v.images[0])).headers.get('Content-Type'), 'image/png')
  assert.equal(
    (await fetch(v.subtitles[0].voiceover_url)).headers.get('Content-Type'),
    'audio/mpeg',
  )
  p.dispose()
})
test('missing folders, multiple projects, invalid timeline and unknown formats', async () => {
  await assert.rejects(fromFiles([entry('demo.drime', doc())]), /dossier complet/)
  await assert.rejects(fromFiles([entry('1.drime'), entry('2.drime')]), /Plusieurs/)
  await assert.rejects(
    resolveProject(doc({ subtitles: [{ timecode: -5 }] }), { base }),
    /incomplète/,
  )
  await assert.rejects(resolveProject('<html>'), /illisible/)
  await assert.rejects(resolveProject('{}'), /compatible/)
})
test('local project flags external references before playback', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'))
  const p = await resolveProject(doc({ images: ['https://test.invalid/1.jpg'], audio_url: '0' }))
  assert.equal(p.online, true)
  assert.equal(fetch.mock.callCount(), 0)
})
test('disallow invalid file paths and non-web URLs', () => {
  for (const path of ['../test', './../escape', 'C:\\test', '/abs', 'a//b', 'a\\..\\b'])
    assert.throws(() => pathKey(path))
  for (const url of [
    'file:///C:/test',
    'javascript:void(0)',
    'https://user:pass@test.invalid',
    'C:\\test',
  ])
    assert.throws(() => webURL(url, base))
})
test('bound downloads and react to cancellation', async (t) => {
  const big = new Response('body', { headers: { 'Content-Length': String(MAX_PROJECT + 1) } })
  t.mock.method(globalThis, 'fetch', async () => big)
  await assert.rejects(fromURL(base), /1 Go/)
  await assert.rejects(bounded(new Blob(['12345']).stream(), 4), /volumineux/)
  await assert.rejects(bounded(new Blob(['12345']).stream(), 10, AbortSignal.abort()), {
    name: 'AbortError',
  })
  await assert.rejects(
    fromFiles([{ file: new File([new Uint8Array(MAX_DOC + 1)], 'big.drime') }]),
    /volumineux/,
  )
})

// Minimal single-entry fixture. Stored exports can put sizes and CRC in a
// descriptor after the payload. Compressed exports use raw DEFLATE instead.
function zip({ name = 'demo/drime.drime', deflate = false, corrupt = false } = {}) {
  const filename = Buffer.from(name)
  const raw = Buffer.from(doc({ images: ['0'], audio_url: '0' }))
  const bytes = deflate ? deflateRawSync(raw) : raw
  const info = Buffer.alloc(12)
  info.writeUInt32LE(corrupt ? 0 : crc32(raw), 0)
  info.writeUInt32LE(bytes.length, 4)
  info.writeUInt32LE(raw.length, 8)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(deflate ? 0 : 8, 6)
  local.writeUInt16LE(deflate ? 8 : 0, 8)
  if (deflate) info.copy(local, 14)
  local.writeUInt16LE(filename.length, 26)
  const descriptor = deflate ? Buffer.alloc(0) : Buffer.concat([Buffer.from([80, 75, 7, 8]), info])
  const table = Buffer.alloc(46)
  table.writeUInt32LE(0x02014b50)
  table.writeUInt16LE(20, 4)
  local.copy(table, 6, 4, 14)
  info.copy(table, 16)
  table.writeUInt16LE(filename.length, 28)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(table.length + filename.length, 12)
  end.writeUInt32LE(local.length + filename.length + bytes.length + descriptor.length, 16)
  return new File([local, filename, bytes, descriptor, table, filename, end], 'sample.zdrime')
}
for (const deflate of [false, true])
  test('open .zdrime with ' + (deflate ? 'deflate' : 'trailing sizes'), async () => {
    const p = await fromFiles([{ file: zip({ deflate }) }])
    assert.equal(p.versions[0].language, 'fr')
    assert.equal(p.missing, 0)
    p.dispose()
  })
test('reject truncated, corrupt and unsafe archives', async () => {
  await assert.rejects(archiveIndex(zip().slice(0, -1)), /endommagée/)
  await assert.rejects(archiveIndex(zip({ name: '../test.drime' })), /Chemin/)
  await assert.rejects(fromFiles([{ file: zip({ corrupt: true }) }]), /endommagée/)
})

test('MP3 and audio WebM use native playback without prefetching', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('preloaded audio'))
  for (const [url, type] of [
    ['voix%20FR.MP3?key=a%2Bb', null],
    ['listen', 'audio/mpeg'],
    ['talk.webm', 'audio/webm'],
  ]) {
    const p = await fromURL(url, { baseURL: base, type })
    assert.equal(p.standalone, true)
    assert.equal(p.audioOnly, true)
    assert.equal(p.versions[0].video_url, new URL(url, base).href)
    if (url.endsWith('2Bb')) assert.equal(p.name, 'voix FR.MP3')
    p.dispose()
  }
  assert.equal(fetch.mock.callCount(), 0)
})
test('MP3 response without extension is handed back to the media element', async (t) => {
  const response = new Response('body', { headers: { 'Content-Type': 'audio/mpeg' } })
  t.mock.method(globalThis, 'fetch', async () => response)
  const p = await fromURL('media', { baseURL: base })
  assert.equal(p.mp3, true)
  assert.equal(p.audioOnly, true)
  assert.equal(await response.text().catch(() => null), null)
})
test('local MP3, audio WebM and mistyped extension preserve bytes and release URLs', async () => {
  for (const [name, type, audio] of [
    ['Track.Mp3', '', true],
    ['voice.webm', 'audio/webm', true],
    ['movie.wepm', '', false],
  ]) {
    const p = await fromFiles([{ file: new File(['test'], name, { type }) }])
    const src = p.versions[0].video_url
    assert.equal(p.audioOnly, audio)
    const result = await fetch(src)
    if (name.endsWith('.wepm')) assert.equal(result.headers.get('Content-Type'), 'video/webm')
    assert.equal(await result.text(), 'test')
    p.dispose()
    await assert.rejects(fetch(src))
  }
})
