import { fromURL, fromFiles, dropped, webURL } from './sources.mjs'
import markup from './template.html'
import css from './player.css'

// Each instance owns its media, timeline, gestures and resource lifetime.
function mount(host, root) {
  root.innerHTML = '<style>' + css + '</style><div class="shell">' + markup + '</div>'
  const shell = root.querySelector('.shell')
  const lifetime = new AbortController()
  const listen = (target, type, fn) =>
    target.addEventListener(type, fn, { signal: lifetime.signal })
  const page = host.hasAttribute('page')
  const emit = (type, detail) => host.dispatchEvent(new CustomEvent(type, { detail }))
  const error = (message) => {
    notice('Ouverture impossible', message)
    emit('error', { message })
  }
  const keys = page ? document : root
  let pendingPrompt = null,
    lastTimeUpdate = 0

  const el = (id) => root.getElementById(id)
  let currentLoad
  const frame = el('canvas'),
    dialog = el('dialog'),
    slider = el('seek')
  const num = (n, def = 0) => (Number.isFinite(Number(n)) ? Number(n) : def)
  const clamp = (x, a, b) => Math.max(a, Math.min(x, b))
  const pad = (n) => String(n).padStart(2, '0')
  function clock(time) {
    const x = Math.floor(time)
    return (
      (x >= 3600 ? Math.floor(x / 3600) + ':' : '') +
      pad(Math.floor(x / 60) % 60) +
      ':' +
      pad(x % 60)
    )
  }
  function icon(id, shape) {
    el(id)
      .querySelector('use')
      .setAttribute('href', '#' + shape)
  }
  function notice(title, text, yes = 'Fermer', onYes = null, cancel = 'Annuler', onNo = null) {
    if (dialog.open) dialog.close()
    dialog.querySelector('h2').textContent = title
    dialog.querySelector('p').textContent = text
    el('secondary').hidden = !onYes
    el('secondary').textContent = cancel
    el('ok').textContent = yes
    el('ok').onclick = () => {
      dialog.close()
      onYes?.()
    }
    el('secondary').onclick = () => {
      dialog.close()
      onNo?.()
    }
    dialog.oncancel = () => {
      onNo?.()
    }
    if (page) dialog.showModal()
    else dialog.setAttribute('open', '') // Keep the host page interactive, even if a source fails.
  }
  let project,
    version,
    continuous,
    position = 0,
    total = 0,
    running = false,
    now = 0,
    tick = 0,
    scene = 0,
    muted = false,
    captions = true,
    volume = 0.85,
    full = false,
    idle,
    online = false,
    warning,
    serial = 0
  let layers = new Map(),
    voice,
    bed,
    lastCaption = '',
    lastTitle = ''
  function warn(msg) {
    el('warning').textContent = msg
    el('warning').hidden = false
    clearTimeout(warning)
    warning = setTimeout(() => (el('warning').hidden = true), 5500)
  }
  function safe(url) {
    if (typeof url !== 'string') return ''
    return url.startsWith('blob:') || (online && /^https?:\/\//i.test(url)) ? url : ''
  }
  function clearMedia(m) {
    if (!m) return
    m.onerror = null
    m.onloadedmetadata = null
    m.onended = null
    m.pause?.()
    m.removeAttribute('src')
    m.load?.()
  }
  function reset() {
    serial++
    pause()
    for (const l of layers.values()) clearMedia(l.media)
    layers.clear()
    frame.replaceChildren()
    clearMedia(voice)
    clearMedia(bed)
    voice = bed = null
    el('stage').classList.remove('audio')
    el('audioPanel').hidden = true
    el('warning').hidden = true
    el('badge').style.backgroundImage = 'none'
    lastTitle = lastCaption = ''
    el('caption').hidden = el('title').hidden = true
  }
  function welcome() {
    reset()
    project?.dispose()
    project = version = null
    online = false
    position = 0
    if (page) document.title = 'DRIME Player 4.2'
    shell.classList.remove('playing')
    el('release').hidden = false
    if (full) toggleScreen()
    el('heading').textContent = ''
    el('start').hidden = false
    for (const name of ['viewer', 'heading', 'langs', 'browse']) el(name).hidden = true
  }
  function langName(code) {
    try {
      const name = new Intl.DisplayNames('fr', { type: 'language' }).of(code.replaceAll('_', '-'))
      return name.charAt(0).toUpperCase() + name.slice(1)
    } catch {
      return code
    }
  }
  function display(p, allow) {
    try {
      project = p
      online = allow
      el('release').hidden = true
      shell.classList.add('playing')
      frame.classList.toggle('native', !!p.standalone)
      el('cc').hidden = !!p.standalone
      const names = p.versions.map((v) => String(v.language))
      el('lang').replaceChildren(...names.map((c, i) => new Option(langName(c), String(i))))
      el('start').hidden = true
      for (const name of ['viewer', 'heading', 'browse']) el(name).hidden = false
      el('langs').hidden = names.length < 2
      const index = Math.max(0, names.indexOf(p.primary))
      select(index, 0)
      if (!p.standalone) ready()
      if (p.missing)
        warn(
          p.missing +
            ' ressource' +
            (p.missing > 1 ? 's manquantes ou bloquées' : ' manquante ou bloquée') +
            ' · ' +
            String(p.firstMissing).split(/[?#]/)[0].slice(0, 85),
        )
      else if (p.online && !online) warn('Médias distants désactivés pour ce projet.')
      else if (
        p.scenes.some((s) => !/^drime-sonorama-(basic|translatex|translatey|zoom)$/.test(s.anim))
      )
        warn('Certains effets personnalisés sont affichés en mode simple.')
    } catch (e) {
      welcome()
      error(e.message || 'La chronologie est invalide.')
    }
  }
  function select(index, at) {
    const was = running
    reset()
    el('lang').value = String(index)
    version = project.versions[index]
    continuous = !project.scenes.length
    const last = project.scenes.at(-1)
    total = continuous
      ? String(version.video_duration)
          .split(':')
          .reduce((n, v) => n * 60 + Number(v), 0)
      : num(last.timecode) + num(last.params[0]) / 1000
    if (
      !Number.isFinite(total) ||
      (!project.standalone && total <= 0) ||
      !Array.isArray(version.subtitles) ||
      (!continuous && !Array.isArray(version.images))
    )
      throw Error('Durée ou sous-titres illisibles.')
    position = clamp(at, 0, total)
    slider.max = total || 1
    slider.disabled = !total
    el('duration').textContent = '/ ' + clock(total)
    el('heading').textContent = version.name || project.name
    el('heading').title = version.name || project.name
    if (page) document.title = el('heading').textContent + ' · DRIME Player'
    const logo = safe(project.logo)
    el('badge').hidden = !logo
    if (logo) el('badge').style.backgroundImage = 'url(' + JSON.stringify(logo) + ')'
    frame.classList.toggle('vertical', !continuous)
    bed = audio(safe(continuous ? project.music : version.video_url), true, 'Bande-son')
    const single = safe(version.audio_url)
    if (single) voice = audio(single, false, 'Narration')
    for (const id of ['next', 'prev', 'counter'])
      el(id).hidden = continuous && version.subtitles.length < 2
    paint()
    controls()
    if (was) play()
  }
  function audio(src, loop, name) {
    if (!src) return null
    const a = name === 'Voix' ? narrator : new Audio()
    a.failed = false
    a.starting = false
    a.loop = loop
    a.preload = 'auto'
    a.dataset.url = src
    a.dataset.label = name
    a.onerror = () => {
      a.failed = true
      warn(name + ' indisponible.')
    }
    a.onloadedmetadata = () => {
      if (version) paint()
    }
    a.src = src
    return a
  }
  function align(m, seconds, active, level) {
    if (!m || m.failed) return
    const len = m.duration
    if (len > 0 && isFinite(len)) {
      if (m.loop) seconds = seconds % len
      else if (seconds >= len) active = false
    }
    m.muted = muted || !level
    m.volume = clamp(volume * level, 0, 1)
    // Audio-only elements may be subject to gesture policies even on muted
    // autoplay. Start them at the current cue when sound is enabled.
    if (!project.standalone && m.tagName === 'AUDIO' && (muted || !volume)) active = false
    if (!active && !m.paused) m.pause()
    if (
      m.readyState >= 1 &&
      (active || m.tagName === 'VIDEO') &&
      Math.abs(m.currentTime - seconds) > (m.paused ? 0.035 : 0.16)
    ) {
      m.currentTime = Math.max(0, Math.min(seconds, len || seconds))
    }
    if (active && m.paused && !m.starting) {
      const token = serial,
        source = m.src
      m.starting = true
      m.play()
        .catch((e) => {
          if (
            token === serial &&
            source === m.src &&
            e.name !== 'AbortError' &&
            m.hasAttribute('src')
          ) {
            if (e.name === 'NotAllowedError') {
              pause()
              warn('Cliquez sur Lecture pour activer le son.')
              return
            }
            m.failed = true
            warn((m.dataset.label || 'Vidéo') + ' indisponible.')
          }
        })
        .finally(() => (m.starting = false))
    }
  }
  function showAudio(media) {
    const active =
      !!project.standalone &&
      (media.tagName === 'AUDIO' || (!media.videoWidth && !media.videoHeight))
    el('stage').classList.toggle('audio', active)
    el('audioPanel').hidden = !active
    if (active) {
      const name = project.name
      el('trackName').textContent = name.replace(/\.(mp3|webm|wepm|weba|ogg|ogv)$/i, '') || name
      el('audioFormat').textContent =
        /\.mp3$/i.test(name) || project.mp3
          ? 'MP3'
          : /\.(webm|wepm|weba)$/i.test(name)
            ? 'WEBM'
            : 'AUDIO'
    }
    controls()
  }
  function createLayer(i) {
    const raw = continuous ? version.video_url : version.images[i]
    const src = safe(raw)
    const wrap = document.createElement('div')
    wrap.className = continuous ? 'layer film' : 'layer'
    wrap.style.zIndex = String(i)
    let media
    if (src) {
      const movie =
        continuous || project.videos.has(src) || /\.(mp4|webm|mov|ogv|m4v)(?:[?#]|$)/i.test(src)
      media = document.createElement(project.audioOnly ? 'audio' : movie ? 'video' : 'img')
      media.draggable = false
      media.referrerPolicy = 'no-referrer'
      if (movie) {
        media.playsInline = true
        media.dataset.label = project.audioOnly ? 'Audio' : 'Vidéo'
        media.muted = !continuous || muted
        media.preload = project.standalone ? 'metadata' : 'auto'
        if (continuous && safe(project.poster)) media.poster = safe(project.poster)
        if (project.standalone) {
          // A background tab may throttle requestAnimationFrame while a track finishes.
          media.onended = () => {
            if (running && layers.get(0)?.media === media && media.ended) {
              cancelAnimationFrame(tick)
              step(performance.now())
            }
          }
        }
        media.onloadedmetadata = () => {
          if (!version) return
          if (project.standalone) {
            total = Number.isFinite(media.duration) ? media.duration : 0
            slider.max = total || 1
            slider.disabled = !total
            el('duration').textContent = total ? '/ ' + clock(total) : 'Direct'
            showAudio(media)
            ready()
          } else if (continuous && position > 0) {
            // Preserve the clock when selecting a different language mid-film.
            media.currentTime = position
          }
          paint()
        }
      }
      media.onerror = () => {
        media.failed = true
        media.hidden = true
        if (continuous) {
          pause()
          error(
            'Média inaccessible ou format non pris en charge. Vérifiez le lien et le codec du fichier.',
          )
        } else warn('Média illisible · scène ' + (i + 1))
      }
      media.src = src
      wrap.append(media)
    } else {
      wrap.style.cssText += ';display:grid;place-items:center;color:#ddd'
      wrap.textContent = 'Média indisponible'
    }
    frame.append(wrap)
    const layer = { media, wrap }
    layers.set(i, layer)
    return layer
  }
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2)
  function draw(i, opacity) {
    const { wrap, media } = layers.get(i) || createLayer(i)
    wrap.style.opacity = opacity
    if (!media) return
    if (continuous) {
      // The film is the clock. Do not constantly seek it back to the last animation frame.
      align(media, media.currentTime, running, bed ? 0 : 1)
      return
    }
    const s = project.scenes[i]
    const dt = Math.max(0, position - num(s.timecode))
    if (media.tagName === 'VIDEO') align(media, dt, running, 0)
    const t = ease(clamp((dt * 1000) / num(s.params[0], 1), 0, 1))
    const a = clamp(num(s.params[1]), -100, 100)
    let fx = 'none'
    if (s.anim === 'drime-sonorama-zoom')
      fx = 'scale(' + (1 + (Math.abs(a) / 100) * (a < 0 ? 1 - t : t)) + ')'
    if (s.anim === 'drime-sonorama-translatex' || s.anim === 'drime-sonorama-translatey') {
      const axis = s.anim.endsWith('x') ? 'X' : 'Y'
      fx = 'translate' + axis + '(' + a * (t * 2 - 1) + '%) scale(' + (1 + Math.abs(a) / 50) + ')'
    }
    if (media.style.transform !== fx) media.style.transform = fx
    const [ms, start, end] = Array.isArray(s.responsive) ? s.responsive : []
    const crop =
      num(ms) <= 1 ? 0 : ease(clamp((dt * 1000) / (num(ms) || num(s.params[0], 1)), 0, 1))
    const shift = clamp(num(start) + (num(end) - num(start)) * crop, -100, 100)
    wrap.style.transform =
      'translateX(' + (shift / 200) * Math.max(0, wrap.offsetWidth - frame.clientWidth) + 'px)'
  }
  function current(items, at) {
    let lo = 0,
      hi = items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (num(items[mid].timecode) <= at) lo = mid + 1
      else hi = mid
    }
    return lo - 1
  }
  function paint() {
    if (!version) return
    const scenes = project.scenes,
      cues = version.subtitles
    const ci = current(cues, position),
      cue = cues[ci]
    scene = Math.max(0, current(continuous ? cues : scenes, position))
    const active = continuous ? 0 : scene
    const fade = active > 0 ? ease(clamp(position - num(scenes[active].timecode), 0, 1)) : 1
    for (const [j, l] of layers) {
      if (j === active || (j === active - 1 && fade < 1)) continue
      clearMedia(l.media)
      l.wrap.remove()
      layers.delete(j)
    }
    if (fade < 1) draw(active - 1, 1)
    draw(active, fade)
    const ticks = Math.floor(Math.max(0, position - Math.max(0, total - 3)) * 5)
    align(bed, position, running, 0.25 * 0.8 ** ticks)
    if (!continuous) {
      if (!version.audio_url) {
        const url = safe(cue?.voiceover_url)
        if ((voice?.dataset.url || '') !== url) {
          clearMedia(voice)
          voice = audio(url, false, 'Voix')
        }
      }
    }
    if (voice)
      align(voice, version.audio_url ? position : position - num(cue?.timecode), running, 1)
    const cap = captions && position < total ? String(cue?.sentence || '') : ''
    if (cap !== lastCaption) {
      el('caption').hidden = !cap
      el('caption').firstElementChild.textContent = cap
      lastCaption = cap
    }
    const titles = Array.isArray(version.titles) ? version.titles : []
    const title = titles[current(titles, position)]
    const titleText =
      title &&
      position <
        num(title.timecode) +
          (num(title.duration) > 100 ? num(title.duration) / 1000 : num(title.duration, 3))
        ? String(title.title || '')
        : ''
    if (titleText !== lastTitle) {
      el('title').hidden = !titleText
      el('title').textContent = titleText
      lastTitle = titleText
    }
    slider.value = position
    slider.style.setProperty('--value', (total ? (position / total) * 100 : 0) + '%')
    if (performance.now() - lastTimeUpdate > 240) {
      lastTimeUpdate = performance.now()
      emit('timeupdate')
    }
    el('clock').textContent = clock(position)
    const count = continuous ? cues.length : scenes.length
    el('counter').textContent = (continuous ? 'Repère ' : 'Scène ') + (scene + 1) + ' / ' + count
    el('next').disabled = scene >= count - 1
    el('prev').disabled = position === 0
  }
  function controls() {
    const shape = running ? 'pause' : total && position >= total ? 'again' : 'play'
    icon('toggle', shape)
    icon('big', shape)
    el('big').hidden = running && el('audioPanel').hidden
    const action = running ? 'Pause' : total && position >= total ? 'Revoir' : 'Lire'
    for (const name of ['toggle', 'big']) el(name).setAttribute('aria-label', action)
    icon('sound', muted || !volume ? 'muted' : 'volume')
    el('vol').style.setProperty('--value', (muted ? 0 : volume * 100) + '%')
    el('vol').value = muted ? 0 : Math.round(volume * 100)
    el('cc').setAttribute('aria-pressed', String(captions))
    shell.classList.toggle('full', full)
    icon('screen', full ? 'shrink' : 'expand')
    awaken()
  }
  function awaken() {
    clearTimeout(idle)
    shell.classList.remove('idle')
    if ((full || !page) && running) idle = setTimeout(() => shell.classList.add('idle'), 2200)
  }
  // A slow opening or seek must not skip the first words while the decoder starts.
  function waitingForMedia() {
    const m = layers.get(continuous ? 0 : scene)?.media
    return [voice, bed, m].some(
      (item) =>
        item &&
        !item.failed &&
        item.hasAttribute('src') &&
        (item.tagName === 'IMG' ? !item.complete : item.readyState === 0),
    )
  }
  function step(stamp) {
    if (!running) return
    const delta = Math.max(0, (stamp - now) / 1000)
    now = stamp
    const film = continuous ? layers.get(0)?.media : null
    if (waitingForMedia() && (stallSince ??= stamp) + 10000 > stamp) {
      if (voice && !voice.paused) voice.pause()
      if (bed && !bed.paused) bed.pause()
      if (film && !film.paused) film.pause()
      tick = requestAnimationFrame(step)
      return
    }
    if (!waitingForMedia()) stallSince = null
    if (film && !film.failed && film.readyState) position = film.currentTime
    else position = Math.min(total, position + delta)
    if ((total && position >= total) || film?.ended) {
      if (host.loop) {
        seek(0)
        tick = requestAnimationFrame(step)
        return
      }
      position = total || position
      pause()
      paint()
      emit('ended')
      return
    }
    paint()
    tick = requestAnimationFrame(step)
  }
  function play() {
    if (!version || running) return
    if (continuous && layers.get(0)?.media?.failed) {
      error('Média inaccessible ou codec non pris en charge.')
      return
    }
    if (!muted && volume && !continuous && !version.audio_url && !voice) primeVoice()
    if (total && position >= total) seek(0)
    stallSince = null
    now = performance.now()
    running = true
    controls()
    paint()
    emit('play')
    tick = requestAnimationFrame(step)
  }
  function pause() {
    const was = running
    running = false
    cancelAnimationFrame(tick)
    voice?.pause()
    bed?.pause()
    for (const l of layers.values()) l.media?.pause?.()
    controls()
    if (was) emit('pause')
  }
  function seek(t) {
    if (!version) return
    position = clamp(num(t), 0, total)
    if (continuous) {
      const film = layers.get(0)?.media
      if (film?.readyState) film.currentTime = position
    }
    now = performance.now()
    paint()
    controls()
    emit('seeked')
  }
  function jump(n) {
    const list = continuous ? version.subtitles : project.scenes
    const index = n < 0 && position - num(list[scene]?.timecode) > 1 ? scene : scene + n
    seek(num(list[clamp(index, 0, list.length - 1)]?.timecode))
  }
  function toggle() {
    running ? pause() : play()
  }
  function openFile() {
    pause()
    el('file').click()
  }
  function mute() {
    muted = !muted
    if (!volume) volume = 0.85
    controls()
    paint()
    emit('volumechange')
  }
  function cc() {
    captions = !captions
    controls()
    paint()
  }
  el('open').onclick = el('browse').onclick = openFile
  el('brand').onclick = goHome
  el('about').onclick = () => {
    pause()
    notice(
      'DRIME Player 4.2',
      'Déposez un .zdrime, un .drime, une archive ZIP, un MP3, un WebM ou une vidéo MP4 ou Ogg. Si votre .drime utilise des fichiers voisins, ouvrez le dossier complet.\n\nEspace   Lecture et pause\n← / →   Reculer ou avancer de 5 s\nF / Échap   Plein écran\nC   Sous-titres      M   Son\nCtrl + O   Ouvrir un fichier\n\nLe lecteur reproduit les effets standard sans exécuter les scripts des projets.',
    )
  }
  el('screen').onclick = toggleScreen
  el('lang').onchange = (e) => {
    select(Number(e.target.value), position)
    e.target.blur()
    emit('languagechange', version.language)
  }
  el('prev').onclick = () => jump(-1)
  el('next').onclick = () => jump(1)
  el('toggle').onclick = toggle
  el('stage').tabIndex = -1
  el('stage').onclick = () => {
    el('stage').focus({ preventScroll: true })
    toggle()
  }
  el('sound').onclick = mute
  el('cc').onclick = cc
  el('vol').oninput = (e) => {
    volume = Number(e.target.value) / 100
    muted = false
    controls()
    paint()
    emit('volumechange')
  }
  slider.oninput = (e) => seek(Number(e.target.value))
  listen(keys, 'keydown', (e) => {
    const target = e.composedPath()[0]
    if (e.key === ' ' && target.tagName === 'BUTTON' && !['toggle', 'big'].includes(target.id))
      return
    if (dialog.open || !el('loading').hidden) return
    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && key === 'o') {
      e.preventDefault()
      openFile()
      return
    }
    if (
      !project ||
      target.id === 'url' ||
      target.tagName === 'SELECT' ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      ((target === slider || target === el('vol')) && key.startsWith('arrow'))
    )
      return
    const actions = {
      ' ': toggle,
      arrowleft: () => seek(position - 5),
      arrowright: () => seek(position + 5),
      home: () => seek(0),
      end: () => seek(total),
      m: mute,
      c: cc,
      f: toggleScreen,
      escape: () => {
        if (full && !document.fullscreenElement) toggleScreen()
      },
    }
    if (Object.hasOwn(actions, key)) {
      e.preventDefault()
      actions[key]()
    }
  })
  const sizeObserver = new ResizeObserver(() => {
    if (version) paint()
  })
  sizeObserver.observe(host)
  listen(root, 'pointermove', awaken)
  listen(root, 'focusin', awaken)

  // Reuse one element for numbered narration so later cues keep the user's audio
  // gesture. The short WAV is silence, never a request to an external service.
  const narrator = new Audio()
  let stallSince = null
  function primeVoice() {
    if (!version.subtitles.some((s) => safe(s.voiceover_url))) return
    narrator.src =
      'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA=='
    narrator.play().catch(() => {})
  }
  function fullscreenChanged() {
    full = document.fullscreenElement === host
    controls()
  }
  listen(document, 'fullscreenchange', fullscreenChanged)
  async function toggleScreen() {
    try {
      if (document.fullscreenElement === host) return await document.exitFullscreen()
      if (!full && host.requestFullscreen) return await host.requestFullscreen()
    } catch {
      /* Still provide an expanded layout on devices without the Fullscreen API. */
    }
    full = !full
    host.classList.toggle('expanded', full)
    controls()
  }
  function clearSource() {
    if (page && (location.search || location.hash))
      history.replaceState(null, '', location.pathname)
  }
  function goHome() {
    currentLoad?.abort()
    pendingPrompt?.dispose()
    pendingPrompt = null
    welcome()
    clearSource()
    el('url').value = ''
  }
  function describeError(e) {
    if (e instanceof URIError || e instanceof RangeError)
      return 'Projet illisible. Vérifiez le contenu du fichier.'
    if (e.name === 'NotReadableError')
      return 'Accès au fichier impossible. Sélectionnez-le à nouveau.'
    if (e.name === 'EncodingError' || e instanceof TypeError)
      return 'Fichier incompatible ou endommagé. Vérifiez le format du projet.'
    return e.message || 'Ce projet ne peut pas être ouvert.'
  }
  async function loadProject(loader, { linked = false, language } = {}) {
    currentLoad?.abort()
    const controller = (currentLoad = new AbortController())
    const signal = controller.signal
    const report = (t) => {
      if (!signal.aborted) el('progress').textContent = t
    }
    pause()
    if (dialog.open) dialog.close()
    pendingPrompt?.dispose()
    pendingPrompt = null
    el('loading').hidden = false
    report('Ouverture du fichier…')
    try {
      const p = await loader({ signal, report })
      if (signal.aborted) {
        p.dispose()
        return
      }
      if (language) {
        const code = language.toLowerCase().replaceAll('_', '-')
        const names = p.versions.map((v) => v.language)
        p.primary =
          names.find((c) => c.toLowerCase().replaceAll('_', '-') === code) ||
          names.find((c) => c.toLowerCase().split(/[-_]/)[0] === code.split('-')[0]) ||
          p.primary
      }
      reset()
      project?.dispose()
      project = version = null
      if (!linked) clearSource()
      el('url').value = ''
      if (host.poster) {
        try {
          p.poster = webURL(host.poster, document.baseURI).href
        } catch {}
      }
      if (p.online) {
        welcome()
        pendingPrompt = p
        notice(
          'Médias en ligne',
          'Ce projet local contient des liens externes. Autorisez leur chargement uniquement si vous connaissez la provenance du fichier.',
          'Autoriser',
          () => {
            pendingPrompt = null
            display(p, true)
          },
          'Rester hors ligne',
          () => {
            pendingPrompt = null
            display(p, false)
          },
        )
      } else display(p, true)
    } catch (e) {
      if (!signal.aborted) error(describeError(e))
    } finally {
      if (currentLoad === controller) {
        currentLoad = null
        el('loading').hidden = true
      }
    }
  }
  el('cancel').onclick = () => currentLoad?.abort()
  el('remote').onsubmit = (e) => {
    e.preventDefault()
    const url = el('url').value.trim()
    if (url) loadProject((o) => fromURL(url, o))
  }
  el('openFolder').hidden = !('webkitdirectory' in el('directory'))
  el('openFolder').onclick = () => el('directory').click()
  for (const id of ['file', 'directory']) {
    el(id).onchange = (e) => {
      const files = Array.from(e.target.files, (file) => ({ file }))
      e.target.value = ''
      if (files.length) loadProject((o) => fromFiles(files, o))
    }
  }
  listen(keys, 'dragover', (e) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!dialog.open) el('drop').hidden = false
  })
  listen(keys, 'dragleave', (e) => {
    if (!e.relatedTarget || (!page && !host.contains(e.relatedTarget))) el('drop').hidden = true
  })
  listen(keys, 'drop', (e) => {
    el('drop').hidden = true
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    if (dialog.open) return
    const data = e.dataTransfer
    loadProject(async (o) => fromFiles(await dropped(data, o.signal), o))
  })
  listen(document, 'visibilitychange', () => {
    if (document.hidden && running && el('audioPanel').hidden) pause()
  })
  listen(window, 'pagehide', (e) => {
    if (!e.persisted) {
      currentLoad?.abort()
      project?.dispose()
    }
  })

  function ready() {
    emit('loadedmetadata')
    if (host.autoplay) play()
  }
  function chooseLanguage(code) {
    const n = project?.versions.findIndex((v) => v.language.toLowerCase() === code?.toLowerCase())
    if (n >= 0 && version !== project.versions[n]) {
      select(n, position)
      emit('languagechange', version.language)
    }
  }
  function open(source, language = host.getAttribute('lg') || host.getAttribute('lang')) {
    if (!source) {
      goHome()
      return
    }
    if (source instanceof File)
      return loadProject((o) => fromFiles([{ file: source }], o), { language })
    return loadProject(
      (o) => fromURL(source, { ...o, baseURL: document.baseURI, type: host.getAttribute('type') }),
      { language, linked: page },
    )
  }
  muted = host.hasAttribute('muted')
  return {
    open,
    play,
    pause,
    seek,
    chooseLanguage,
    toggleScreen,
    get currentTime() {
      return position
    },
    get duration() {
      return version ? total : 0
    },
    get paused() {
      return !running
    },
    get muted() {
      return muted
    },
    set muted(v) {
      muted = !!v
      controls()
      paint()
      emit('volumechange')
    },
    get volume() {
      return volume
    },
    set volume(v) {
      volume = clamp(num(v), 0, 1)
      controls()
      paint()
      emit('volumechange')
    },
    get language() {
      return version?.language || ''
    },
    get languages() {
      return project?.standalone ? [] : project?.versions.map((v) => v.language) || []
    },
    destroy() {
      lifetime.abort()
      sizeObserver.disconnect()
      currentLoad?.abort()
      pendingPrompt?.dispose()
      clearTimeout(warning)
      clearTimeout(idle)
      reset()
      clearMedia(narrator)
      project?.dispose()
      host.classList.remove('expanded')
      root.replaceChildren()
    },
  }
}

class DrimePlayer extends HTMLElement {
  static get observedAttributes() {
    return ['src', 'muted', 'lg', 'lang', 'type', 'poster']
  }
  constructor() {
    super()
    this.attachShadow({ mode: 'open' })
  }
  connectedCallback() {
    if (this.controller) return
    this.controller = mount(this, this.shadowRoot)
    if (this.hasAttribute('page')) {
      const params = new URLSearchParams(location.search)
      const src = params.get('src')?.trim()
      if (src) {
        this.controller.open(src, params.get('lg') || params.get('lang'))
        return
      }
    }
    if (this.src) this.load()
  }
  disconnectedCallback() {
    const current = this.controller
    this.controller = null
    current?.destroy()
  }
  attributeChangedCallback(name, old, value) {
    if (old === value || !this.controller) return
    if (name === 'muted') this.controller.muted = this.hasAttribute('muted')
    else if (name === 'lg' || name === 'lang') this.controller.chooseLanguage(value)
    else this.load()
  }
  get src() {
    return this.getAttribute('src') || ''
  }
  set src(value) {
    this.setAttribute('src', value)
  }
  get poster() {
    return this.getAttribute('poster') || ''
  }
  set poster(value) {
    this.setAttribute('poster', value)
  }
  get loop() {
    return this.hasAttribute('loop')
  }
  set loop(value) {
    this.toggleAttribute('loop', !!value)
  }
  get autoplay() {
    return this.hasAttribute('autoplay')
  }
  set autoplay(value) {
    this.toggleAttribute('autoplay', !!value)
  }
  get muted() {
    return this.controller?.muted ?? this.hasAttribute('muted')
  }
  set muted(value) {
    this.toggleAttribute('muted', !!value)
    if (this.controller && this.controller.muted !== !!value) this.controller.muted = value
  }
  get volume() {
    return this.controller?.volume ?? 0.85
  }
  set volume(value) {
    if (this.controller) this.controller.volume = value
  }
  get duration() {
    return this.controller?.duration || 0
  }
  get currentTime() {
    return this.controller?.currentTime || 0
  }
  set currentTime(t) {
    this.controller?.seek(t)
  }
  get paused() {
    return this.controller?.paused ?? true
  }
  get language() {
    return this.controller?.language || ''
  }
  set language(code) {
    this.controller?.chooseLanguage(code)
  }
  get languages() {
    return this.controller?.languages || []
  }
  load() {
    return this.controller?.open(this.src)
  }
  open(file) {
    return this.controller?.open(file)
  }
  play() {
    this.controller?.play()
  }
  pause() {
    this.controller?.pause()
  }
}
if (!customElements.get('drime-player')) customElements.define('drime-player', DrimePlayer)
