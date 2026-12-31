/*! DRIME Player 4.2 | bguilbeau/plugin-drime | generated with npm run build */
(() => {
  // src/archive.mjs
  var MAX_DOC = 12 * 1024 * 1024;
  var MAX_PROJECT = 1024 ** 3;
  var MAX_FILES = 2e4;
  var bad = () => {
    throw Error("Archive .zdrime incomplète ou endommagée.");
  };
  var utf8 = new TextDecoder("utf-8", { fatal: true });
  function pathKey(name) {
    const clean = name.replaceAll("\\", "/").replace(/^(\.\/)+/, "");
    if (!clean || clean.length > 2048 || /[\u0000-\u001f:]/.test(clean) || clean.split("/").some((s) => !s || s === ".." || s === "."))
      throw Error("Chemin de fichier non valide dans le projet.");
    return clean;
  }
  async function bounded(stream, limit, signal, progress) {
    const reader = stream.getReader(), chunks = [];
    let size = 0;
    try {
      while (true) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw Error("Fichier trop volumineux pour la lecture dans le navigateur.");
        chunks.push(value);
        progress?.(size);
      }
      return new Blob(chunks);
    } catch (e) {
      await reader.cancel().catch(() => {
      });
      throw e;
    } finally {
      reader.releaseLock();
    }
  }
  var lookup = Uint32Array.from({ length: 256 }, (_, c) => {
    for (let j = 0; j < 8; j++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    return c;
  });
  async function verify(blob, expected, signal) {
    let crc = -1;
    const reader = blob.stream().getReader();
    try {
      while (true) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        for (let j = 0; j < value.length; j++) crc = crc >>> 8 ^ lookup[(crc ^ value[j]) & 255];
      }
    } finally {
      reader.releaseLock();
    }
    if (~crc >>> 0 !== expected) bad();
  }
  var read = async (blob, start, length) => new DataView(await blob.slice(start, start + length).arrayBuffer());
  var u16 = (v, i) => v.getUint16(i, true);
  var u32 = (v, i) => v.getUint32(i, true);
  async function archiveIndex(file, signal) {
    if (file.size > MAX_PROJECT) throw Error("Le lecteur accepte les archives jusqu’à 1 Go.");
    const start = Math.max(0, file.size - 65557);
    const tail = await read(file, start, file.size - start);
    let end = tail.byteLength - 22;
    while (end >= 0 && (u32(tail, end) !== 101010256 || end + 22 + u16(tail, end + 20) !== tail.byteLength))
      end--;
    if (end < 0 || u32(tail, end + 4) || u16(tail, end + 8) !== u16(tail, end + 10)) bad();
    const count = u16(tail, end + 10), size = u32(tail, end + 12), offset = u32(tail, end + 16);
    if (count > MAX_FILES || size > 16 * 1024 * 1024) throw Error("Trop de fichiers dans l’archive.");
    if (offset + size !== start + end) bad();
    const table = await read(file, offset, size);
    const entries = /* @__PURE__ */ new Map();
    let cursor = 0, total = 0;
    for (let n = 0; n < count; n++) {
      signal?.throwIfAborted();
      const pos = cursor;
      if (pos + 46 > size || u32(table, pos) !== 33639248) bad();
      const method = u16(table, pos + 10), crc = u32(table, pos + 16), packed = u32(table, pos + 20);
      const length = u32(table, pos + 24), nameLength = u16(table, pos + 28), local = u32(table, pos + 42);
      cursor += 46 + nameLength + u16(table, pos + 30) + u16(table, pos + 32);
      if (cursor > size || local + 30 + packed > offset || !nameLength || u16(table, pos + 34)) bad();
      const name = utf8.decode(new Uint8Array(table.buffer, pos + 46, nameLength));
      const path = pathKey(name.replace(/\/$/, ""));
      if (name.endsWith("/") || path.startsWith("__MACOSX/") || path.split("/").pop().startsWith("._"))
        continue;
      if (entries.has(path)) throw Error("Deux fichiers portent le même nom dans l’archive.");
      if (u16(table, pos + 8) & 1 || ![0, 8].includes(method))
        throw Error("Utilisez une archive ZIP standard sans mot de passe.");
      total += length;
      if (total > MAX_PROJECT) throw Error("Les médias décompressés dépassent 1 Go.");
      if (!method && length !== packed) bad();
      entries.set(path, {
        size: length,
        async get() {
          const header = await read(file, local, 30);
          if (u32(header, 0) !== 67324752 || u16(header, 8) !== method || u16(header, 6) & 1) bad();
          const at = local + 30 + u16(header, 26) + u16(header, 28);
          if (at + packed > offset || utf8.decode(await file.slice(local + 30, local + 30 + u16(header, 26)).arrayBuffer()) !== name)
            bad();
          let blob = file.slice(at, at + packed);
          if (method === 8) {
            if (!globalThis.DecompressionStream)
              throw Error("Ce navigateur ne prend pas en charge les archives compressées.");
            blob = await bounded(
              blob.stream().pipeThrough(new DecompressionStream("deflate-raw")),
              length,
              signal
            );
          }
          if (blob.size !== length) bad();
          await verify(blob, crc, signal);
          return blob;
        }
      });
    }
    if (cursor !== size) bad();
    return entries;
  }

  // src/sources.mjs
  var types = new Map(
    Object.entries({
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      jfif: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      svg: "image/svg+xml",
      avif: "image/avif",
      webp: "image/webp",
      bmp: "image/bmp",
      ico: "image/x-icon",
      mp4: "video/mp4",
      m4v: "video/mp4",
      mov: "video/quicktime",
      webm: "video/webm",
      ogv: "video/ogg",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      m4a: "audio/mp4",
      aac: "audio/aac",
      ogg: "audio/ogg",
      opus: "audio/ogg",
      flac: "audio/flac",
      weba: "audio/webm"
    })
  );
  var extension = (path) => path.split(".").pop().toLowerCase();
  var isProject = (name) => /\.(z?drime|zip)$/i.test(name);
  var localHelp = "Déposez un projet DRIME, un MP3, une vidéo ou un dossier.";
  function webURL(raw, base) {
    let u;
    try {
      u = new URL(raw, base);
    } catch {
    }
    if (!u || u.username || u.password || !["https:", "http:"].includes(u.protocol))
      throw Error(
        "Indiquez une URL HTTP ou HTTPS. Pour un fichier local, utilisez « Ouvrir un fichier »."
      );
    if (globalThis.location?.protocol === "https:" && u.protocol !== "https:")
      throw Error("Cette page sécurisée nécessite un lien HTTPS.");
    return u;
  }
  function numbered(folder, n) {
    const at = folder.search(/[?#]/);
    const path = at === -1 ? folder : folder.slice(0, at);
    return path.replace(/\/+$/, "") + "/" + n + ".mp3" + (at === -1 ? "" : folder.slice(at));
  }
  function when(t) {
    return Number.isFinite(Number(t)) && Number(t) >= 0;
  }
  function validTimes(items) {
    return Array.isArray(items) && items.length <= 1e4 && items.every(
      (item, i) => item && when(item.timecode) && (!i || Number(item.timecode) >= Number(items[i - 1].timecode))
    );
  }
  function parse(raw) {
    let doc;
    try {
      doc = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch {
      throw Error("Document illisible. Vérifiez le fichier .drime ou son adresse.");
    }
    if (!doc?.drime_version || !Array.isArray(doc.versions) || !doc.versions.length || doc.versions.length > 200)
      throw Error("Ce document ne contient pas de projet DRIME compatible.");
    const scenes = doc.sonorama ?? [];
    if (!validTimes(scenes) || scenes.some((s) => !Array.isArray(s.params) || !when(s.params[0]) || !Number(s.params[0])))
      throw Error("La chronologie du montage est invalide.");
    for (const v of doc.versions) {
      if (!v || typeof v.language !== "string" || !v.language.trim() || !validTimes(v.subtitles) || v.titles != null && !validTimes(v.titles) || (scenes.length ? !Array.isArray(v.images) || v.images.length !== scenes.length : !v.video_url || !/^\d+:[0-5]\d:[0-5]\d(?:\.\d+)?$/.test(v.video_duration)))
        throw Error("Une version du projet est incomplète. Vérifiez les médias et les sous-titres.");
    }
    return { ...doc, scenes };
  }
  async function resolveProject(raw, { name, base, files, root = "", signal, report } = {}) {
    const doc = parse(raw);
    const urls = /* @__PURE__ */ new Map(), missing = /* @__PURE__ */ new Set(), videos = /* @__PURE__ */ new Set();
    const project = {
      name,
      versions: doc.versions,
      scenes: doc.scenes,
      primary: doc.drime_editor?.primary,
      videos,
      online: false,
      local: !base,
      dispose() {
        for (const src of urls.values()) URL.revokeObjectURL(src);
        urls.clear();
        videos.clear();
      }
    };
    const absent = (ref) => {
      missing.add(ref);
      return "";
    };
    async function media(ref) {
      signal?.throwIfAborted();
      if (!ref || ref === "0") return "";
      if (typeof ref !== "string") throw Error("Adresse de média non valide.");
      if (base || /^https?:\/\//i.test(ref)) {
        try {
          const u = webURL(ref, base);
          if (!base) project.online = true;
          return u.href;
        } catch {
          return absent(ref);
        }
      }
      let path;
      try {
        path = root + pathKey(decodeURIComponent(ref.split(/[?#]/)[0]));
      } catch {
        return absent(ref);
      }
      if (urls.has(path)) return urls.get(path);
      const file = files?.get(path), type = types.get(extension(path));
      if (!file?.size || !type) return absent(ref);
      report?.("Préparation des médias · " + (urls.size + 1));
      const blob = await file.get();
      signal?.throwIfAborted();
      const src = URL.createObjectURL(blob.slice(0, blob.size, type));
      urls.set(path, src);
      if (type.startsWith("video/")) videos.add(src);
      return src;
    }
    try {
      project.logo = await media(doc.logo);
      project.poster = await media(doc.poster);
      const montage = doc.scenes.length > 0;
      if (!montage) project.music = await media(doc.drime_editor?.soundtrackUrl);
      for (const v of doc.versions) {
        v.video_url = await media(v.video_url);
        if (montage) for (const [i, image] of v.images.entries()) v.images[i] = await media(image);
        const folder = typeof v.audio_url === "string" && v.audio_url !== "0" ? v.audio_url : "";
        const perCue = montage && (Number(v.steps?.[0]) === 1 || v.subtitles.some((c) => c.voiceover_url) || !v.steps?.length && !/\.(mp3|wav|m4a|ogg|flac|aac|opus|weba)($|[?#])/i.test(folder));
        v.audio_url = perCue ? "" : await media(folder);
        for (const [i, c] of v.subtitles.entries()) {
          const link = c.voiceover_url || (folder ? numbered(folder, i + 1) : "");
          c.voiceover_url = perCue ? await media(link) : "";
        }
      }
      project.missing = missing.size;
      project.firstMissing = missing.values().next().value;
      if (!base && !files && missing.size)
        throw Error(
          "Ce .drime utilise des fichiers voisins. Déposez le dossier complet ou ouvrez le .zdrime."
        );
      return project;
    } catch (e) {
      project.dispose();
      throw e;
    }
  }
  async function fromIndex(files, options) {
    const docs = [...files.keys()].filter(
      (k) => /\.drime$/i.test(k) && !k.split("/").pop().startsWith("._")
    );
    if (!docs.length) throw Error("Aucun fichier .drime dans le dossier ou l’archive.");
    if (docs.length > 1)
      throw Error("Plusieurs fichiers .drime trouvés. Choisissez un seul projet avec ses médias.");
    const name = docs[0], entry = files.get(name);
    if (entry.size > MAX_DOC) throw Error("Le fichier .drime est trop volumineux.");
    return resolveProject(await (await entry.get()).text(), {
      ...options,
      name,
      files,
      base: void 0,
      root: name.slice(0, name.lastIndexOf("/") + 1)
    });
  }
  async function readFile(file, name, opts) {
    opts.signal?.throwIfAborted();
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (/\.(zip|zdrime)$/i.test(name) || signature[0] === 80 && signature[1] === 75) {
      opts.report?.("Ouverture de l’archive…");
      return fromIndex(await archiveIndex(file, opts.signal), opts);
    }
    if (file.size > MAX_DOC) throw Error("Le fichier .drime est trop volumineux.");
    return resolveProject(await file.text(), { ...opts, name });
  }
  var mediaFile = (name, type = "") => /\.(mp3|mp4|m4v|webm|wepm|weba|mov|ogv|ogg|m3u8)$/i.test(name) || /^(video\/|audio\/(mpeg|mp3|webm)\b)/i.test(type);
  function standalone(src, name, type, local = false) {
    const mp3 = /\.mp3$/i.test(name) || /^audio\/(mpeg|mp3)\b/i.test(type);
    return {
      name,
      standalone: true,
      mp3,
      audioOnly: mp3 || /\.weba$/i.test(name) || /^audio\//i.test(type),
      scenes: [],
      videos: /* @__PURE__ */ new Set([src]),
      versions: [{ name, language: "und", subtitles: [], video_url: src, video_duration: 0 }],
      dispose() {
        if (local) URL.revokeObjectURL(src);
      }
    };
  }
  async function fromURL(url, options = {}) {
    const src = webURL(url, options.baseURL);
    let name = src.pathname.split("/").pop() || "Média";
    try {
      name = decodeURIComponent(name);
    } catch {
    }
    if (mediaFile(name, options.type)) return standalone(src.href, name, options.type);
    const { signal, report } = options;
    let response;
    try {
      response = await fetch(src, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
    } catch (e) {
      signal?.throwIfAborted();
      throw Error(
        "Téléchargement impossible. Vérifiez la connexion et les autorisations de partage du serveur (CORS)."
      );
    }
    if (!response.ok || !response.body)
      throw Error("Projet inaccessible (HTTP " + response.status + ").");
    const base = webURL(response.url || src.href);
    const type = response.headers.get("content-type");
    if (mediaFile(base.pathname, type)) {
      await response.body.cancel();
      return standalone(base.href, base.pathname.split("/").pop() || name, type);
    }
    const length = Number(response.headers.get("content-length"));
    if (length > MAX_PROJECT) {
      await response.body.cancel();
      throw Error("Cette archive dépasse 1 Go.");
    }
    const blob = await bounded(response.body, MAX_PROJECT, signal, (n) => {
      report?.(
        "Téléchargement · " + (length ? Math.min(100, Math.round(100 * n / length)) + " %" : (n / 1048576).toFixed(1) + " Mo")
      );
    });
    return readFile(blob, base.pathname.split("/").pop() || "Projet DRIME", { ...options, base });
  }
  async function fromFiles(list, options = {}) {
    if (!list.length) throw Error(localHelp);
    if (list.length === 1) {
      const file = list[0].file;
      if (!isProject(file.name) && mediaFile(file.name, file.type)) {
        const source = /\.wepm$/i.test(file.name) ? file.slice(0, file.size, "video/webm") : file;
        return standalone(URL.createObjectURL(source), file.name, file.type, true);
      }
    }
    if (list.length === 1 && isProject(list[0].file.name))
      return readFile(list[0].file, list[0].file.name, options);
    if (list.length > MAX_FILES) throw Error("Le dossier contient trop de fichiers.");
    const files = /* @__PURE__ */ new Map();
    for (const { file, path } of list) {
      const key = pathKey(path || file.webkitRelativePath || file.name);
      if (files.has(key))
        throw Error("Deux fichiers portent le même nom. Déposez le dossier du projet.");
      files.set(key, { size: file.size, get: async () => file });
    }
    return fromIndex(files, options);
  }
  async function dropped(data, signal) {
    const entries = Array.from(data.items || [], (i) => i.webkitGetAsEntry?.()).filter(Boolean);
    const files = Array.from(data.files || [], (file) => ({ file }));
    if (!entries.some((item) => item.isDirectory)) return files;
    const out = [];
    let count = 0;
    async function visit(entry, prefix = "") {
      signal?.throwIfAborted();
      if (++count > MAX_FILES)
        throw Error("Trop de fichiers. Déposez uniquement le dossier du projet.");
      const path = prefix + entry.name;
      if (entry.isFile) {
        if (/\.drime$/i.test(path) || types.has(extension(path)))
          out.push({ file: await new Promise((ok, no) => entry.file(ok, no)), path });
      } else {
        const reader = entry.createReader();
        for (; ; ) {
          const items = await new Promise((ok, no) => reader.readEntries(ok, no));
          if (!items.length) break;
          for (const child of items) await visit(child, path + "/");
        }
      }
    }
    for (const entry of entries) await visit(entry);
    return out;
  }

  // src/template.html
  var template_default = '<svg aria-hidden="true" class="icons" xmlns="http://www.w3.org/2000/svg">\n  <defs>\n    <symbol id="folder" viewBox="0 0 24 24">\n      <path d="M3 19V5a1 1 0 0 1 1-1h5l3 3h7a1 1 0 0 1 1 1v2M3 19l3-9h16l-3 10H4a1 1 0 0 1-1-1Z" />\n    </symbol>\n    <symbol id="play" viewBox="0 0 24 24"><path fill="currentColor" d="M6 4v16l14-8Z" /></symbol>\n    <symbol id="pause" viewBox="0 0 24 24"><path stroke-width="4.3" d="M8 5v14m8-14v14" /></symbol>\n    <symbol id="again" viewBox="0 0 24 24"><path d="M4 4v6h6M4 10a8.6 8.6 0 1 1 0 6" /></symbol>\n    <symbol id="volume" viewBox="0 0 24 24">\n      <path d="M3 9h4l5-4v14l-5-4H3ZM16 9q3 3 0 6m3-9q6 6 0 12" />\n    </symbol>\n    <symbol id="muted" viewBox="0 0 24 24">\n      <path d="M3 9h4l5-4v14l-5-4H3Zm13 1 5 5m0-5-5 5" />\n    </symbol>\n    <symbol id="expand" viewBox="0 0 24 24">\n      <path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6" />\n    </symbol>\n    <symbol id="shrink" viewBox="0 0 24 24">\n      <path d="M9 4v5H4m11-5v5h5m-5 11v-5h5M9 20v-5H4" />\n    </symbol>\n    <symbol id="homeIcon" viewBox="0 0 24 24"><path d="M4 10 12 3l8 7v10h-6v-6h-4v6H4Z" /></symbol>\n    <symbol id="globe" viewBox="0 0 24 24">\n      <circle cx="12" cy="12" r="9" />\n      <ellipse cx="12" cy="12" rx="4" ry="9" />\n      <path d="M3 12h18" />\n    </symbol>\n    <symbol id="nextIcon" viewBox="0 0 24 24"><path d="M6 5v14l10-7ZM19 5v14" /></symbol>\n    <symbol id="info" viewBox="0 0 24 24">\n      <circle cx="12" cy="12" r="9" />\n      <path d="M12 16v-5m0-3v.1" />\n    </symbol>\n  </defs>\n</svg>\n<header>\n  <button id="brand" title="Accueil">\n    <img\n      src="data:image/png;base64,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"\n      alt="DRIME"\n    /><span>Player</span>\n  </button>\n  <div id="heading" hidden></div>\n  <div class="tools">\n    <span id="release">4.2</span>\n    <label id="langs" hidden\n      ><svg><use href="#globe" /></svg\n      ><select id="lang" aria-label="Langue"></select\n    ></label>\n    <button\n      id="browse"\n      class="outlined"\n      hidden\n      aria-label="Ouvrir un autre fichier"\n      title="Ouvrir un autre fichier (Ctrl+O)"\n    >\n      <svg><use href="#folder" /></svg><span>Ouvrir</span>\n    </button>\n    <button id="about" title="À propos de DRIME Player" aria-label="À propos">\n      <svg><use href="#info" /></svg>\n    </button>\n  </div>\n</header>\n<main id="start">\n  <section>\n    <div class="art">\n      <div class="tile left"></div>\n      <div class="tile right"></div>\n      <div class="tile front">\n        <svg><use href="#play" /></svg>\n      </div>\n    </div>\n    <h1><em>DRIME</em> Player</h1>\n    <p>Déposez un projet <b>DRIME</b>, un <b>MP3</b>, un <b>WebM</b> ou un <b>MP4</b>.</p>\n    <div class="file-actions">\n      <button id="open" class="solid">\n        <svg><use href="#folder" /></svg>Ouvrir un fichier\n      </button>\n      <button id="openFolder" class="outlined">Ouvrir un dossier</button>\n    </div>\n    <div class="divider">ou</div>\n    <form id="remote">\n      <svg viewBox="0 0 24 24" aria-hidden="true">\n        <path\n          d="M10 14l4-4m-6 2 4-4 3-3a4.25 4.25 0 016 6l-3 3m-2-2-4 4-3 3a4.25 4.25 0 01-6-6l3-3"\n        />\n      </svg>\n      <input\n        type="url"\n        aria-label="Adresse du projet, de la piste audio ou de la vidéo"\n        placeholder="Coller l’URL d’un fichier"\n        id="url"\n        required\n        autocomplete="off"\n        spellcheck="false"\n      />\n      <button class="submit" aria-label="Ouvrir le lien" title="Ouvrir le lien">\n        <svg viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>\n      </button>\n    </form>\n  </section>\n  <div class="tip">Les fichiers que vous déposez restent sur votre appareil.</div>\n  <input\n    type="file"\n    id="file"\n    accept=".drime,.zdrime,.zip,.mp3,.mp4,.webm,.wepm,.weba,.mov,.m4v,.ogv,.ogg,video/*"\n    hidden\n  />\n  <input type="file" id="directory" webkitdirectory multiple hidden />\n  <noscript>Activez JavaScript pour ouvrir un projet DRIME.</noscript>\n</main>\n<main id="viewer" hidden>\n  <div id="stage">\n    <div id="canvas"></div>\n    <div id="audioPanel" hidden>\n      <svg viewBox="0 0 256 100" aria-hidden="true">\n        <path\n          d="M2 46v8 M8 46v8 M14 44v12 M20 41v18 M26 43v14 M32 35v30 M38 35v30 M44 34v32 M50 26v48 M56 36v28 M62 32v36 M68 36v28 M74 45v10 M80 32v36 M86 38v24 M92 28v44 M98 14v72 M104 23v54 M110 9v82 M116 19v62 M122 31v38 M128 24v52 M134 44v12 M140 35v30 M146 30v40 M152 36v28 M158 17v66 M164 24v52 M170 24v52 M176 18v64 M182 34v32 M188 28v44 M194 33v34 M200 40v20 M206 32v36 M212 41v18 M218 39v22 M224 38v24 M230 44v12 M236 40v20 M242 43v14 M248 45v10 M254 45v10"\n        />\n      </svg>\n      <svg viewBox="0 0 256 100" aria-hidden="true">\n        <path\n          d="M2 46v8 M8 46v8 M14 44v12 M20 41v18 M26 43v14 M32 35v30 M38 35v30 M44 34v32 M50 26v48 M56 36v28 M62 32v36 M68 36v28 M74 45v10 M80 32v36 M86 38v24 M92 28v44 M98 14v72 M104 23v54 M110 9v82 M116 19v62 M122 31v38 M128 24v52 M134 44v12 M140 35v30 M146 30v40 M152 36v28 M158 17v66 M164 24v52 M170 24v52 M176 18v64 M182 34v32 M188 28v44 M194 33v34 M200 40v20 M206 32v36 M212 41v18 M218 39v22 M224 38v24 M230 44v12 M236 40v20 M242 43v14 M248 45v10 M254 45v10"\n        />\n      </svg>\n      <div class="track">\n        <span id="audioFormat"></span><strong id="trackName" dir="auto"></strong>\n      </div>\n    </div>\n    <div id="badge" hidden></div>\n    <div id="title" hidden></div>\n    <div id="caption" dir="auto" hidden><span></span></div>\n    <button type="button" id="big" aria-label="Lire">\n      <svg><use href="#play" /></svg>\n    </button>\n    <div id="warning" hidden role="status"></div>\n  </div>\n  <div id="controls">\n    <div id="rail">\n      <input\n        id="seek"\n        type="range"\n        min="0"\n        max="1"\n        step="0.01"\n        value="0"\n        aria-label="Position de lecture"\n      />\n    </div>\n    <div class="bar">\n      <button id="toggle" aria-label="Lire" title="Lecture / Pause (Espace)">\n        <svg><use href="#play" /></svg>\n      </button>\n      <button id="prev" title="Scène précédente" aria-label="Scène précédente">\n        <svg><use href="#nextIcon" /></svg>\n      </button>\n      <button id="next" title="Scène suivante" aria-label="Scène suivante">\n        <svg><use href="#nextIcon" /></svg>\n      </button>\n      <time id="clock">00:00</time><span id="duration"></span> <span class="spacer"></span\n      ><span id="counter"></span>\n      <button id="sound" title="Couper ou rétablir le son (M)" aria-label="Son">\n        <svg><use href="#volume" /></svg>\n      </button>\n      <input id="vol" type="range" min="0" max="100" step="1" value="85" aria-label="Volume" />\n      <button id="cc" aria-pressed="true" title="Sous-titres (C)"><span>CC</span></button>\n      <button id="screen" title="Plein écran (F)" aria-label="Plein écran">\n        <svg><use href="#expand" /></svg>\n      </button>\n    </div>\n  </div>\n</main>\n<div id="drop" hidden>Déposez votre fichier ici</div>\n<div id="loading" hidden>\n  <i></i><span id="progress" role="status">Ouverture du fichier…</span\n  ><button id="cancel" class="outlined">Annuler</button>\n</div>\n<dialog id="dialog">\n  <h2></h2>\n  <p></p>\n  <div>\n    <button id="secondary" class="outlined">Annuler</button\n    ><button id="ok" class="solid">Fermer</button>\n  </div>\n</dialog>\n';

  // src/player.css
  var player_default = ":host {\n  display: block;\n  position: relative;\n  min-width: 0;\n  aspect-ratio: 16/9;\n  container: drime / size;\n  background: #141311;\n  isolation: isolate;\n}\n:host([hidden]) {\n  display: none;\n}\n:host([page]) {\n  width: 100%;\n  height: 100vh;\n  height: 100dvh;\n  aspect-ratio: auto;\n}\n:host(:fullscreen),\n:host(.expanded) {\n  position: fixed;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n  z-index: 2147483647;\n}\n* {\n  box-sizing: border-box;\n}\n.shell {\n  position: relative;\n  font:\n    15px 'Segoe UI',\n    system-ui,\n    sans-serif;\n  color: #231f1b;\n  background: #faf8f4;\n  --accent: #cb461f;\n  --border: #e5dfd5;\n  --paper: #fffefa;\n}\n.shell {\n  margin: 0;\n  height: 100%;\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  user-select: none;\n}\n[hidden],\n.icons {\n  display: none !important;\n}\nbutton,\nselect {\n  font: inherit;\n  color: inherit;\n  cursor: pointer;\n  background: none;\n  border: 0;\n}\nbutton,\n.tools,\n#langs,\nheader,\n.bar {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n}\nbutton {\n  font-weight: 600;\n  justify-content: center;\n  border-radius: 12px;\n  padding: 8px;\n  transition:\n    background 0.18s,\n    color 0.18s;\n}\nbutton:hover {\n  background: #eee9e1;\n}\nbutton:disabled {\n  opacity: 0.35;\n  cursor: default;\n}\nbutton:focus-visible,\nselect:focus-visible,\ninput:focus-visible {\n  outline: 2px solid #e07743;\n  outline-offset: 3px;\n}\nsvg {\n  width: 21px;\n  height: 21px;\n  fill: none;\n  stroke: currentColor;\n  stroke-width: 1.75;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n  flex: none;\n}\nheader {\n  height: 74px;\n  padding: 0 clamp(16px, 3cqw, 46px);\n  gap: 24px;\n  border-bottom: 1px solid var(--border);\n  background: var(--paper);\n}\n#brand {\n  gap: 12px;\n  padding: 0;\n}\n#brand:hover {\n  background: none;\n}\n#brand img {\n  width: 102px;\n  height: auto;\n}\n#brand span {\n  border-left: 1px solid #dcd5c9;\n  padding-left: 13px;\n  font-size: 16px;\n  letter-spacing: -0.3px;\n  font-weight: 500;\n  color: #736c62;\n}\n#heading {\n  min-width: 0;\n  font-size: 15px;\n  white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  font-weight: 600;\n}\n.tools {\n  margin-left: auto;\n  gap: 12px;\n  flex-shrink: 0;\n}\n#about {\n  color: #7d766d;\n}\n#langs,\n.outlined {\n  height: 39px;\n  border: 1px solid var(--border);\n  border-radius: 24px;\n  background: var(--paper);\n  font-size: 14px;\n  gap: 8px;\n  padding: 0 16px;\n}\n#langs {\n  padding: 0 11px 0 13px;\n  gap: 5px;\n}\n#langs svg,\n.outlined svg {\n  width: 18px;\n}\nselect {\n  max-width: 145px;\n  font-weight: 500;\n  padding-block: 6px;\n}\n.solid {\n  background: #27231f;\n  color: #fffefa;\n  border-radius: 25px;\n  padding: 13px 23px;\n  font-size: 15px;\n}\n.solid:hover {\n  background: var(--accent);\n}\n#start {\n  position: relative;\n  display: grid;\n  place-items: center;\n  text-align: center;\n  flex: 1;\n  padding: 8px 24px 44px;\n  background: radial-gradient(ellipse at 50% 12%, #f6ead954, transparent 65%);\n}\n#start section {\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n}\n.art {\n  width: 190px;\n  height: 122px;\n  position: relative;\n  margin: 0 auto 30px;\n}\n.tile {\n  width: 98px;\n  height: 108px;\n  position: absolute;\n  top: 6px;\n  left: 46px;\n  border-radius: 22px;\n  box-shadow: 0 12px 24px #43290414;\n}\n.left {\n  background: #e2a53a;\n  transform: translate(-29px, 4px) rotate(-17deg);\n}\n.right {\n  background: #8c9da7;\n  transform: translate(29px, 4px) rotate(17deg);\n}\n.front {\n  display: grid;\n  place-items: center;\n  background: linear-gradient(145deg, #e4562a, #b83110);\n  color: #fff7e6;\n  transform: translateY(-3px);\n}\n.front svg {\n  height: 40px;\n  width: 40px;\n}\nh1 {\n  font-size: clamp(31px, 4.7cqw, 56px);\n  font-weight: 650;\n  letter-spacing: -0.052em;\n  line-height: 1.18;\n  margin: 0;\n}\nem {\n  font-style: normal;\n  color: var(--accent);\n}\n#start p {\n  font-size: clamp(15px, 1.8cqw, 19px);\n  color: #6b6259;\n  margin: 17px 0 30px;\n}\n#start b {\n  font-weight: 600;\n}\n.tip {\n  font-size: 13px;\n  color: #786e64;\n  position: absolute;\n  bottom: 25px;\n  padding: 0 30px;\n}\n#viewer {\n  min-height: 0;\n  flex: 1;\n  display: flex;\n  flex-direction: column;\n  background: #141311;\n  position: relative;\n  color: white;\n}\n#stage {\n  min-height: 0;\n  flex: 1;\n  position: relative;\n  display: grid;\n  place-items: center;\n  overflow: hidden;\n  cursor: pointer;\n  container-type: size;\n}\n#canvas {\n  isolation: isolate;\n  overflow: hidden;\n  position: absolute;\n  inset: 0;\n  margin: auto;\n  width: min(100cqw, 177.778cqh);\n  height: min(100cqh, 56.25cqw);\n  background: #121110;\n}\n.layer {\n  position: absolute;\n  inset: 0;\n  overflow: hidden;\n}\n.layer img,\n.layer video {\n  width: 100%;\n  height: 100%;\n  object-fit: cover;\n  display: block;\n}\n.layer.film video {\n  object-fit: contain;\n}\n#badge {\n  position: absolute;\n  top: 4%;\n  right: 3.5%;\n  background-size: contain;\n  background-position: top right;\n  background-repeat: no-repeat;\n  width: 13%;\n  height: 10%;\n  filter: drop-shadow(0 1px 5px #0001);\n}\n#title {\n  position: absolute;\n  padding: 12px 22px;\n  top: 13%;\n  left: 5%;\n  max-width: 80%;\n  background: #151412c9;\n  border-left: 5px solid #ea5a25;\n  border-radius: 5px;\n  color: white;\n  font-size: clamp(18px, 4cqw, 48px);\n  font-weight: 650;\n  white-space: pre-line;\n}\n#caption {\n  position: absolute;\n  bottom: 6%;\n  width: 86%;\n  text-align: center;\n  line-height: 1.52;\n  font-size: clamp(15px, min(3cqw, 5.1cqh), 41px);\n  font-weight: 500;\n  pointer-events: none;\n  text-wrap: balance;\n  white-space: pre-line;\n}\n#caption span {\n  background: #100f0de0;\n  color: white;\n  border-radius: 6px;\n  padding: 0.08em 0.38em 0.17em;\n  box-decoration-break: clone;\n  -webkit-box-decoration-break: clone;\n}\n#big {\n  width: clamp(56px, 9cqw, 90px);\n  aspect-ratio: 1;\n  border-radius: 50%;\n  background: #d44a21;\n  color: white;\n  box-shadow: 0 12px 35px #220c0638;\n  position: absolute;\n}\n#big svg {\n  width: 46%;\n  height: 46%;\n}\n#big:hover {\n  background: #b73614;\n}\n#controls {\n  padding: 0 24px 13px;\n  background: #1a1918;\n  z-index: 5;\n}\n.bar {\n  gap: 8px;\n  min-height: 43px;\n  font-weight: 500;\n}\n.bar button {\n  width: 39px;\n  height: 39px;\n  color: #f6f2ec;\n  border-radius: 50%;\n}\n.bar button:hover:not(:disabled) {\n  background: #ffffff1a;\n}\n#prev svg {\n  transform: rotate(180deg);\n}\n#toggle {\n  background: #cf4720;\n  color: white;\n}\n#toggle:hover {\n  background: #b43916;\n}\ntime,\n#duration,\n#counter {\n  font-size: 14px;\n  font-variant-numeric: tabular-nums;\n}\ntime {\n  margin-left: 7px;\n}\n#duration,\n#counter {\n  color: #bab5ad;\n}\n#counter {\n  margin-right: 15px;\n}\n.spacer {\n  flex: 1;\n}\ninput[type='range'] {\n  appearance: none;\n  display: block;\n  margin: 0;\n  height: 5px;\n  border-radius: 8px;\n  background: linear-gradient(to right, #ed6035 var(--value, 0%), #5c5855 var(--value, 0%));\n  cursor: pointer;\n}\ninput[type='range']::-webkit-slider-thumb {\n  appearance: none;\n  display: block;\n  border-radius: 50%;\n  height: 13px;\n  width: 13px;\n  background: #fff;\n  box-shadow: 0 1px 3px #0002;\n}\n#rail {\n  padding: 14px 0 12px;\n}\n#seek {\n  width: 100%;\n}\n#vol {\n  width: 82px;\n  margin-right: 10px;\n  --value: 85%;\n}\n#cc span {\n  font-size: 12px;\n  font-weight: 750;\n  border: 1.5px solid;\n  border-radius: 4px;\n  padding: 0 3px 1px;\n}\n#cc[aria-pressed='true'] span {\n  background: white;\n  color: #1a1918;\n  border-color: white;\n}\n#warning {\n  position: absolute;\n  top: 12px;\n  left: 12px;\n  padding: 10px 15px;\n  border-radius: 12px;\n  font-size: 13px;\n  background: #201e1de6;\n  max-width: 80%;\n}\n#drop,\n#loading {\n  position: absolute;\n  inset: 0;\n  z-index: 15;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  gap: 12px;\n  background: #fcfaf2f5;\n  font-weight: 600;\n  font-size: 19px;\n}\n#drop {\n  border: 3px dashed var(--accent);\n  inset: 12px;\n  border-radius: 20px;\n  pointer-events: none;\n}\n#loading i {\n  width: 22px;\n  height: 22px;\n  border: 3px solid #eadbd2;\n  border-top-color: var(--accent);\n  border-radius: 50%;\n  animation: spin 1s linear infinite;\n}\n@keyframes spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\ndialog {\n  max-width: min(490px, 90cqw);\n  border: none;\n  border-radius: 21px;\n  padding: 24px 26px;\n  color: inherit;\n  box-shadow: 0 12px 55px #1c120628;\n}\n:host(:not([page])) dialog[open] {\n  position: absolute;\n  inset: 0;\n  margin: auto;\n  max-height: 96cqh;\n  overflow: auto;\n  z-index: 9999;\n  box-shadow: 0 0 0 100vmax #1b16105c;\n}\n:host(:not([page])) dialog div {\n  flex-wrap: wrap;\n}\ndialog::backdrop {\n  background: #1b16105c;\n}\ndialog h2 {\n  margin: 0;\n  font-size: 21px;\n  letter-spacing: -0.5px;\n}\ndialog p {\n  line-height: 1.55;\n  white-space: pre-wrap;\n  max-height: 48cqh;\n  overflow: auto;\n  overflow-wrap: anywhere;\n  user-select: text;\n  color: #655d55;\n}\ndialog div {\n  display: flex;\n  gap: 12px;\n  justify-content: flex-end;\n  align-items: center;\n}\ndialog button.solid {\n  padding: 10px 17px;\n  font-size: 14px;\n}\n.shell.full header {\n  display: none;\n}\n.shell.full #controls {\n  position: absolute;\n  bottom: 0;\n  left: 0;\n  right: 0;\n  background: linear-gradient(transparent, #000a 28%, #000d);\n  padding-top: 20px;\n  transition: opacity 0.2s;\n}\n.shell.full:not(.idle) #caption {\n  bottom: 18%;\n}\n.shell.full.idle #controls {\n  opacity: 0;\n  pointer-events: none;\n}\n.shell.full.idle #stage {\n  cursor: none;\n}\n@container drime (max-width:800px) {\n  #brand span,\n  #browse span,\n  #counter {\n    display: none;\n  }\n  header {\n    gap: 15px;\n  }\n  #browse {\n    padding: 0;\n    width: 39px;\n  }\n  .bar {\n    gap: 4px;\n  }\n  #controls {\n    padding-inline: 13px;\n  }\n}\n@container drime (max-width:590px) {\n  #vol,\n  #heading {\n    display: none;\n  }\n  header {\n    padding: 0 12px;\n  }\n  .tools {\n    gap: 7px;\n  }\n  .bar {\n    gap: 1px;\n  }\n  #brand img {\n    width: 82px;\n  }\n  #langs select {\n    max-width: 99px;\n  }\n}\n@container drime (max-height:570px) {\n  header {\n    height: 55px;\n  }\n  .art {\n    transform: scale(0.62);\n    margin: -25px auto -5px;\n  }\n  #start p {\n    margin: 10px 0 18px;\n  }\n  .tip {\n    bottom: 10px;\n    font-size: 12px;\n  }\n  #controls {\n    padding-bottom: 6px;\n  }\n}\n@container drime (max-height:420px) {\n  .art,\n  .tip {\n    display: none;\n  }\n  #start {\n    padding: 5px;\n  }\n}\n@container (aspect-ratio < 1) {\n  #canvas.vertical {\n    height: 100cqh;\n    width: 100cqw;\n  }\n  #canvas.vertical .layer {\n    width: 177.778cqh;\n    left: calc((100cqw - 177.778cqh) / 2);\n  }\n  #caption {\n    font-size: clamp(16px, 4.2cqw, 32px);\n  }\n}\n#start {\n  min-height: 0;\n  overflow: auto;\n  align-content: safe center;\n  padding: 26px 18px 62px;\n}\n#start section {\n  width: min(100%, 520px);\n  min-width: 0;\n}\n#start p {\n  margin: 14px 0 24px;\n}\n#release {\n  color: #786e64;\n  font-size: 13px;\n  font-variant-numeric: tabular-nums;\n}\n.file-actions {\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  gap: 12px;\n}\n.file-actions button {\n  height: 48px;\n  font-size: 15px;\n  padding-inline: 21px;\n}\n.divider {\n  width: 88%;\n  display: flex;\n  align-items: center;\n  gap: 14px;\n  color: #87796c;\n  font-size: 13px;\n  margin: 21px 0;\n}\n.divider:before,\n.divider:after {\n  content: '';\n  flex: 1;\n  height: 1px;\n  background: var(--border);\n}\n#remote {\n  display: flex;\n  align-items: center;\n  width: 88%;\n  padding: 5px 5px 5px 17px;\n  border-radius: 28px;\n  background: var(--paper);\n  border: 1px solid #dbd3c7;\n  gap: 12px;\n  box-shadow: 0 3px 6px #64390005;\n}\n#remote:focus-within {\n  border-color: var(--accent);\n  box-shadow: 0 0 0 3px #cb461f12;\n}\n#remote > svg {\n  color: #81776c;\n}\n#url {\n  font: inherit;\n  font-size: 16px;\n  flex: 1;\n  min-width: 0;\n  outline: none;\n  border: none;\n  background: none;\n  user-select: text;\n  color: #231f1b;\n}\n#url::placeholder {\n  color: #81776c;\n}\n.submit {\n  background: var(--accent);\n  color: white;\n  border-radius: 50%;\n  height: 38px;\n  width: 38px;\n}\n.submit:hover {\n  background: #a93716;\n}\n#loading {\n  flex-wrap: wrap;\n  align-content: center;\n  padding: 18px;\n  text-align: center;\n}\n#dialog p {\n  max-width: 42ch;\n}\n#badge,\n#title,\n#caption,\n#big,\n#warning {\n  z-index: 2;\n}\n#prev,\n#next,\n#toggle,\n#screen,\n#cc,\n#sound {\n  flex-shrink: 0;\n}\n#viewer {\n  overflow: hidden;\n}\n#rail {\n  cursor: pointer;\n}\ninput[type='range']::-moz-range-thumb {\n  border: 0;\n  width: 13px;\n  height: 13px;\n  background: white;\n  border-radius: 50%;\n}\n@container drime (max-width:800px) {\n  #release {\n    display: none;\n  }\n  .bar button {\n    width: 37px;\n  }\n  .tip {\n    max-width: 100%;\n  }\n  #remote,\n  .divider {\n    width: 95%;\n  }\n}\n@container drime (max-width:520px) {\n  header {\n    height: 60px;\n    gap: 6px;\n    flex-shrink: 0;\n  }\n  .tools {\n    gap: 4px;\n  }\n  #about {\n    padding: 5px;\n  }\n  #langs {\n    padding: 3px 5px;\n    max-width: 128px;\n  }\n  #langs svg {\n    display: none;\n  }\n  #start h1 {\n    font-size: clamp(26px, 8.35cqw, 38px);\n  }\n  #start p {\n    font-size: 15px;\n  }\n  .file-actions button {\n    font-size: 14px;\n    padding-inline: 14px;\n    height: 45px;\n  }\n  .file-actions {\n    gap: 8px;\n  }\n  #remote,\n  .divider {\n    width: 100%;\n  }\n  .tip {\n    padding-inline: 8px;\n    font-size: 12px;\n  }\n  #controls {\n    padding-inline: 8px;\n  }\n  time,\n  #duration {\n    font-size: 12px;\n  }\n  time {\n    margin-left: 3px;\n  }\n  .bar {\n    gap: 1px;\n  }\n  .bar button {\n    width: 34px;\n    height: 36px;\n    padding: 5px;\n  }\n}\n@container drime (max-width:365px) {\n  #duration,\n  #open svg {\n    display: none;\n  }\n  .file-actions button {\n    font-size: 13px;\n  }\n  #brand img {\n    width: 69px;\n  }\n  #langs select {\n    max-width: 85px;\n  }\n}\n@container drime (max-height:665px) {\n  .art {\n    transform: scale(0.72);\n    margin: -15px auto 4px;\n  }\n  #start p {\n    margin: 8px 0 15px;\n  }\n  .divider {\n    margin: 13px 0;\n  }\n  .tip {\n    display: none;\n  }\n  #start {\n    padding: 12px 18px;\n  }\n}\n@container drime (max-height:520px) {\n  .art {\n    display: none;\n  }\n  #start h1 {\n    font-size: 28px;\n  }\n  .file-actions button {\n    height: 39px;\n  }\n  .divider {\n    margin: 9px 0;\n  }\n}\n@container drime (max-height:340px) {\n  #start {\n    display: block;\n  }\n  #start section {\n    margin: auto;\n  }\n}\n@media (prefers-reduced-motion: reduce) {\n  * {\n    transition: none !important;\n  }\n}\n\n#canvas.native {\n  width: 100%;\n  height: 100%;\n}\n:host(:not([page])) .shell.playing header {\n  position: absolute;\n  inset: 10px 12px auto auto;\n  z-index: 5;\n  height: auto;\n  padding: 0;\n  border: 0;\n  background: transparent;\n}\n:host(:not([page])) .shell.playing :is(#heading, #browse, #about, #brand) {\n  display: none;\n}\n:host(:not([page])) .shell.playing.idle header {\n  opacity: 0;\n  pointer-events: none;\n}\n:host(:not([page])) #langs {\n  background: #171614c9;\n  color: #fff;\n  border-color: #fff4;\n  backdrop-filter: blur(8px);\n  height: 34px;\n}\n:host(:not([page])) #langs option {\n  background: #1b1918;\n  color: white;\n}\n:host(:not([page])) #controls {\n  position: absolute;\n  inset: auto 0 0;\n  background: linear-gradient(transparent, #000b 27%, #000e);\n  padding-top: 14px;\n  transition: opacity 0.2s;\n}\n:host(:not([page])) .idle #controls {\n  opacity: 0;\n  pointer-events: none;\n}\n:host(:not([page])) .shell.playing:not(.idle) #caption {\n  bottom: min(90px, 31cqh);\n}\n:host(:not([page])) .shell.playing #badge {\n  right: auto;\n  left: 3.5%;\n  background-position: top left;\n}\n:host(:not([page])) .tip {\n  display: none;\n}\n:host(:not([page])) .shell.full.playing header {\n  display: flex;\n}\n#canvas .film video {\n  object-fit: contain;\n}\n@container drime (max-height:300px) {\n  #controls {\n    padding-bottom: 2px !important;\n    padding-top: 4px !important;\n  }\n  .bar {\n    min-height: 32px;\n  }\n  #rail {\n    padding: 9px 0;\n  }\n  .art {\n    display: none;\n  }\n  #start {\n    padding: 4px 10px;\n  }\n  #start h1 {\n    display: none;\n  }\n  #start p {\n    margin: 3px 0 10px;\n    font-size: 13px;\n  }\n  #remote {\n    height: 39px;\n  }\n  #remote .submit {\n    height: 30px;\n    width: 30px;\n  }\n  #url {\n    font-size: 14px;\n  }\n  .shell:not(.playing) header {\n    display: none;\n  }\n  #big {\n    width: 44px;\n  }\n  #caption {\n    font-size: clamp(11px, 4.2cqw, 16px);\n  }\n  :host(:not([page])) .shell.playing:not(.idle) #caption {\n    bottom: 59px;\n  }\n}\n@container drime (max-width:320px) {\n  #prev,\n  #next,\n  #openFolder,\n  #vol,\n  #duration {\n    display: none;\n  }\n  #remote > svg {\n    display: none;\n  }\n  #langs select {\n    font-size: 12px;\n  }\n  .tools {\n    gap: 2px;\n  }\n  #start p {\n    margin-top: 0;\n  }\n}\n#remote input {\n  font-family: inherit;\n}\n@container drime (max-width:450px) {\n  #remote {\n    gap: 6px;\n    padding-left: 12px;\n  }\n  #url {\n    font-size: 14px;\n  }\n  #remote > svg {\n    display: none;\n  }\n}\n@container drime (max-height:170px) {\n  #start p,\n  .divider {\n    display: none;\n  }\n  #remote {\n    margin-top: 8px;\n  }\n}\n\n#audioPanel {\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n  background: radial-gradient(ellipse at 50% 36%, #44241c 0%, #211915 42%, #141312 80%);\n  color: #fffaf4;\n}\n#audioPanel svg {\n  position: absolute;\n  top: 40%;\n  right: calc(50% + min(9cqw, 16cqh));\n  width: min(33cqw, 52cqh);\n  height: auto;\n  transform: translateY(-50%);\n  stroke: #f68156;\n  stroke-linecap: round;\n  stroke-width: 2.8;\n  opacity: 0.8;\n  fill: none;\n}\n#audioPanel svg + svg {\n  left: calc(50% + min(9cqw, 16cqh));\n  right: auto;\n  transform: translateY(-50%) scaleX(-1);\n}\n#audioPanel .track {\n  position: absolute;\n  top: 61%;\n  width: 100%;\n  padding: 0 8%;\n  text-align: center;\n}\n#audioFormat {\n  font-size: clamp(10px, 2.4cqh, 14px);\n  color: #ff976e;\n  letter-spacing: 0.16em;\n  font-weight: 650;\n}\n#trackName {\n  display: block;\n  font-size: clamp(14px, 4.6cqh, 31px);\n  letter-spacing: -0.02em;\n  margin-top: 1cqh;\n  overflow: hidden;\n  white-space: nowrap;\n  text-overflow: ellipsis;\n}\n#stage.audio #big {\n  display: flex;\n  top: 40%;\n  transform: translateY(-50%);\n  width: min(14cqw, 25cqh, 90px);\n}\n#stage.audio #warning {\n  z-index: 3;\n}\n@container (max-height: 340px) {\n  #audioPanel svg,\n  #stage.audio #big {\n    top: 30%;\n  }\n  #audioPanel .track {\n    top: 46%;\n  }\n  #audioPanel .track span {\n    display: none;\n  }\n}\n@container (max-height: 150px) {\n  #audioPanel .track {\n    display: none;\n  }\n}\n";

  // src/player.mjs
  function mount(host, root) {
    root.innerHTML = "<style>" + player_default + '</style><div class="shell">' + template_default + "</div>";
    const shell = root.querySelector(".shell");
    const lifetime = new AbortController();
    const listen = (target, type, fn) => target.addEventListener(type, fn, { signal: lifetime.signal });
    const page = host.hasAttribute("page");
    const emit = (type, detail) => host.dispatchEvent(new CustomEvent(type, { detail }));
    const error = (message) => {
      notice("Ouverture impossible", message);
      emit("error", { message });
    };
    const keys = page ? document : root;
    let pendingPrompt = null, lastTimeUpdate = 0;
    const el = (id) => root.getElementById(id);
    let currentLoad;
    const frame = el("canvas"), dialog = el("dialog"), slider = el("seek");
    const num = (n, def = 0) => Number.isFinite(Number(n)) ? Number(n) : def;
    const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
    const pad = (n) => String(n).padStart(2, "0");
    function clock(time) {
      const x = Math.floor(time);
      return (x >= 3600 ? Math.floor(x / 3600) + ":" : "") + pad(Math.floor(x / 60) % 60) + ":" + pad(x % 60);
    }
    function icon(id, shape) {
      el(id).querySelector("use").setAttribute("href", "#" + shape);
    }
    function notice(title, text, yes = "Fermer", onYes = null, cancel = "Annuler", onNo = null) {
      if (dialog.open) dialog.close();
      dialog.querySelector("h2").textContent = title;
      dialog.querySelector("p").textContent = text;
      el("secondary").hidden = !onYes;
      el("secondary").textContent = cancel;
      el("ok").textContent = yes;
      el("ok").onclick = () => {
        dialog.close();
        onYes?.();
      };
      el("secondary").onclick = () => {
        dialog.close();
        onNo?.();
      };
      dialog.oncancel = () => {
        onNo?.();
      };
      if (page) dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    let project, version, continuous, position = 0, total = 0, running = false, now = 0, tick = 0, scene = 0, muted = false, captions = true, volume = 0.85, full = false, idle, online = false, warning, serial = 0;
    let layers = /* @__PURE__ */ new Map(), voice, bed, lastCaption = "", lastTitle = "";
    function warn(msg) {
      el("warning").textContent = msg;
      el("warning").hidden = false;
      clearTimeout(warning);
      warning = setTimeout(() => el("warning").hidden = true, 5500);
    }
    function safe(url) {
      if (typeof url !== "string") return "";
      return url.startsWith("blob:") || online && /^https?:\/\//i.test(url) ? url : "";
    }
    function clearMedia(m) {
      if (!m) return;
      m.onerror = null;
      m.onloadedmetadata = null;
      m.onended = null;
      m.pause?.();
      m.removeAttribute("src");
      m.load?.();
    }
    function reset() {
      serial++;
      pause();
      for (const l of layers.values()) clearMedia(l.media);
      layers.clear();
      frame.replaceChildren();
      clearMedia(voice);
      clearMedia(bed);
      voice = bed = null;
      el("stage").classList.remove("audio");
      el("audioPanel").hidden = true;
      el("warning").hidden = true;
      el("badge").style.backgroundImage = "none";
      lastTitle = lastCaption = "";
      el("caption").hidden = el("title").hidden = true;
    }
    function welcome() {
      reset();
      project?.dispose();
      project = version = null;
      online = false;
      position = 0;
      if (page) document.title = "DRIME Player 4.2";
      shell.classList.remove("playing");
      el("release").hidden = false;
      if (full) toggleScreen();
      el("heading").textContent = "";
      el("start").hidden = false;
      for (const name of ["viewer", "heading", "langs", "browse"]) el(name).hidden = true;
    }
    function langName(code) {
      try {
        const name = new Intl.DisplayNames("fr", { type: "language" }).of(code.replaceAll("_", "-"));
        return name.charAt(0).toUpperCase() + name.slice(1);
      } catch {
        return code;
      }
    }
    function display(p, allow) {
      try {
        project = p;
        online = allow;
        el("release").hidden = true;
        shell.classList.add("playing");
        frame.classList.toggle("native", !!p.standalone);
        el("cc").hidden = !!p.standalone;
        const names = p.versions.map((v) => String(v.language));
        el("lang").replaceChildren(...names.map((c, i) => new Option(langName(c), String(i))));
        el("start").hidden = true;
        for (const name of ["viewer", "heading", "browse"]) el(name).hidden = false;
        el("langs").hidden = names.length < 2;
        const index = Math.max(0, names.indexOf(p.primary));
        select(index, 0);
        if (!p.standalone) ready();
        if (p.missing)
          warn(
            p.missing + " ressource" + (p.missing > 1 ? "s manquantes ou bloquées" : " manquante ou bloquée") + " · " + String(p.firstMissing).split(/[?#]/)[0].slice(0, 85)
          );
        else if (p.online && !online) warn("Médias distants désactivés pour ce projet.");
        else if (p.scenes.some((s) => !/^drime-sonorama-(basic|translatex|translatey|zoom)$/.test(s.anim)))
          warn("Certains effets personnalisés sont affichés en mode simple.");
      } catch (e) {
        welcome();
        error(e.message || "La chronologie est invalide.");
      }
    }
    function select(index, at) {
      const was = running;
      reset();
      el("lang").value = String(index);
      version = project.versions[index];
      continuous = !project.scenes.length;
      const last = project.scenes.at(-1);
      total = continuous ? String(version.video_duration).split(":").reduce((n, v) => n * 60 + Number(v), 0) : num(last.timecode) + num(last.params[0]) / 1e3;
      if (!Number.isFinite(total) || !project.standalone && total <= 0 || !Array.isArray(version.subtitles) || !continuous && !Array.isArray(version.images))
        throw Error("Durée ou sous-titres illisibles.");
      position = clamp(at, 0, total);
      slider.max = total || 1;
      slider.disabled = !total;
      el("duration").textContent = "/ " + clock(total);
      el("heading").textContent = version.name || project.name;
      el("heading").title = version.name || project.name;
      if (page) document.title = el("heading").textContent + " · DRIME Player";
      const logo = safe(project.logo);
      el("badge").hidden = !logo;
      if (logo) el("badge").style.backgroundImage = "url(" + JSON.stringify(logo) + ")";
      frame.classList.toggle("vertical", !continuous);
      bed = audio(safe(continuous ? project.music : version.video_url), true, "Bande-son");
      const single = safe(version.audio_url);
      if (single) voice = audio(single, false, "Narration");
      for (const id of ["next", "prev", "counter"])
        el(id).hidden = continuous && version.subtitles.length < 2;
      paint();
      controls();
      if (was) play();
    }
    function audio(src, loop, name) {
      if (!src) return null;
      const a = name === "Voix" ? narrator : new Audio();
      a.failed = false;
      a.starting = false;
      a.loop = loop;
      a.preload = "auto";
      a.dataset.url = src;
      a.dataset.label = name;
      a.onerror = () => {
        a.failed = true;
        warn(name + " indisponible.");
      };
      a.onloadedmetadata = () => {
        if (version) paint();
      };
      a.src = src;
      return a;
    }
    function align(m, seconds, active, level) {
      if (!m || m.failed) return;
      const len = m.duration;
      if (len > 0 && isFinite(len)) {
        if (m.loop) seconds = seconds % len;
        else if (seconds >= len) active = false;
      }
      m.muted = muted || !level;
      m.volume = clamp(volume * level, 0, 1);
      if (!project.standalone && m.tagName === "AUDIO" && (muted || !volume)) active = false;
      if (!active && !m.paused) m.pause();
      if (m.readyState >= 1 && (active || m.tagName === "VIDEO") && Math.abs(m.currentTime - seconds) > (m.paused ? 0.035 : 0.16)) {
        m.currentTime = Math.max(0, Math.min(seconds, len || seconds));
      }
      if (active && m.paused && !m.starting) {
        const token = serial, source = m.src;
        m.starting = true;
        m.play().catch((e) => {
          if (token === serial && source === m.src && e.name !== "AbortError" && m.hasAttribute("src")) {
            if (e.name === "NotAllowedError") {
              pause();
              warn("Cliquez sur Lecture pour activer le son.");
              return;
            }
            m.failed = true;
            warn((m.dataset.label || "Vidéo") + " indisponible.");
          }
        }).finally(() => m.starting = false);
      }
    }
    function showAudio(media) {
      const active = !!project.standalone && (media.tagName === "AUDIO" || !media.videoWidth && !media.videoHeight);
      el("stage").classList.toggle("audio", active);
      el("audioPanel").hidden = !active;
      if (active) {
        const name = project.name;
        el("trackName").textContent = name.replace(/\.(mp3|webm|wepm|weba|ogg|ogv)$/i, "") || name;
        el("audioFormat").textContent = /\.mp3$/i.test(name) || project.mp3 ? "MP3" : /\.(webm|wepm|weba)$/i.test(name) ? "WEBM" : "AUDIO";
      }
      controls();
    }
    function createLayer(i) {
      const raw = continuous ? version.video_url : version.images[i];
      const src = safe(raw);
      const wrap = document.createElement("div");
      wrap.className = continuous ? "layer film" : "layer";
      wrap.style.zIndex = String(i);
      let media;
      if (src) {
        const movie = continuous || project.videos.has(src) || /\.(mp4|webm|mov|ogv|m4v)(?:[?#]|$)/i.test(src);
        media = document.createElement(project.audioOnly ? "audio" : movie ? "video" : "img");
        media.draggable = false;
        media.referrerPolicy = "no-referrer";
        if (movie) {
          media.playsInline = true;
          media.dataset.label = project.audioOnly ? "Audio" : "Vidéo";
          media.muted = !continuous || muted;
          media.preload = project.standalone ? "metadata" : "auto";
          if (continuous && safe(project.poster)) media.poster = safe(project.poster);
          if (project.standalone) {
            media.onended = () => {
              if (running && layers.get(0)?.media === media && media.ended) {
                cancelAnimationFrame(tick);
                step(performance.now());
              }
            };
          }
          media.onloadedmetadata = () => {
            if (!version) return;
            if (project.standalone) {
              total = Number.isFinite(media.duration) ? media.duration : 0;
              slider.max = total || 1;
              slider.disabled = !total;
              el("duration").textContent = total ? "/ " + clock(total) : "Direct";
              showAudio(media);
              ready();
            } else if (continuous && position > 0) {
              media.currentTime = position;
            }
            paint();
          };
        }
        media.onerror = () => {
          media.failed = true;
          media.hidden = true;
          if (continuous) {
            pause();
            error(
              "Média inaccessible ou format non pris en charge. Vérifiez le lien et le codec du fichier."
            );
          } else warn("Média illisible · scène " + (i + 1));
        };
        media.src = src;
        wrap.append(media);
      } else {
        wrap.style.cssText += ";display:grid;place-items:center;color:#ddd";
        wrap.textContent = "Média indisponible";
      }
      frame.append(wrap);
      const layer = { media, wrap };
      layers.set(i, layer);
      return layer;
    }
    const ease = (t) => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
    function draw(i, opacity) {
      const { wrap, media } = layers.get(i) || createLayer(i);
      wrap.style.opacity = opacity;
      if (!media) return;
      if (continuous) {
        align(media, media.currentTime, running, bed ? 0 : 1);
        return;
      }
      const s = project.scenes[i];
      const dt = Math.max(0, position - num(s.timecode));
      if (media.tagName === "VIDEO") align(media, dt, running, 0);
      const t = ease(clamp(dt * 1e3 / num(s.params[0], 1), 0, 1));
      const a = clamp(num(s.params[1]), -100, 100);
      let fx = "none";
      if (s.anim === "drime-sonorama-zoom")
        fx = "scale(" + (1 + Math.abs(a) / 100 * (a < 0 ? 1 - t : t)) + ")";
      if (s.anim === "drime-sonorama-translatex" || s.anim === "drime-sonorama-translatey") {
        const axis = s.anim.endsWith("x") ? "X" : "Y";
        fx = "translate" + axis + "(" + a * (t * 2 - 1) + "%) scale(" + (1 + Math.abs(a) / 50) + ")";
      }
      if (media.style.transform !== fx) media.style.transform = fx;
      const [ms, start, end] = Array.isArray(s.responsive) ? s.responsive : [];
      const crop = num(ms) <= 1 ? 0 : ease(clamp(dt * 1e3 / (num(ms) || num(s.params[0], 1)), 0, 1));
      const shift = clamp(num(start) + (num(end) - num(start)) * crop, -100, 100);
      wrap.style.transform = "translateX(" + shift / 200 * Math.max(0, wrap.offsetWidth - frame.clientWidth) + "px)";
    }
    function current(items, at) {
      let lo = 0, hi = items.length;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (num(items[mid].timecode) <= at) lo = mid + 1;
        else hi = mid;
      }
      return lo - 1;
    }
    function paint() {
      if (!version) return;
      const scenes = project.scenes, cues = version.subtitles;
      const ci = current(cues, position), cue = cues[ci];
      scene = Math.max(0, current(continuous ? cues : scenes, position));
      const active = continuous ? 0 : scene;
      const fade = active > 0 ? ease(clamp(position - num(scenes[active].timecode), 0, 1)) : 1;
      for (const [j, l] of layers) {
        if (j === active || j === active - 1 && fade < 1) continue;
        clearMedia(l.media);
        l.wrap.remove();
        layers.delete(j);
      }
      if (fade < 1) draw(active - 1, 1);
      draw(active, fade);
      const ticks = Math.floor(Math.max(0, position - Math.max(0, total - 3)) * 5);
      align(bed, position, running, 0.25 * 0.8 ** ticks);
      if (!continuous) {
        if (!version.audio_url) {
          const url = safe(cue?.voiceover_url);
          if ((voice?.dataset.url || "") !== url) {
            clearMedia(voice);
            voice = audio(url, false, "Voix");
          }
        }
      }
      if (voice)
        align(voice, version.audio_url ? position : position - num(cue?.timecode), running, 1);
      const cap = captions && position < total ? String(cue?.sentence || "") : "";
      if (cap !== lastCaption) {
        el("caption").hidden = !cap;
        el("caption").firstElementChild.textContent = cap;
        lastCaption = cap;
      }
      const titles = Array.isArray(version.titles) ? version.titles : [];
      const title = titles[current(titles, position)];
      const titleText = title && position < num(title.timecode) + (num(title.duration) > 100 ? num(title.duration) / 1e3 : num(title.duration, 3)) ? String(title.title || "") : "";
      if (titleText !== lastTitle) {
        el("title").hidden = !titleText;
        el("title").textContent = titleText;
        lastTitle = titleText;
      }
      slider.value = position;
      slider.style.setProperty("--value", (total ? position / total * 100 : 0) + "%");
      if (performance.now() - lastTimeUpdate > 240) {
        lastTimeUpdate = performance.now();
        emit("timeupdate");
      }
      el("clock").textContent = clock(position);
      const count = continuous ? cues.length : scenes.length;
      el("counter").textContent = (continuous ? "Repère " : "Scène ") + (scene + 1) + " / " + count;
      el("next").disabled = scene >= count - 1;
      el("prev").disabled = position === 0;
    }
    function controls() {
      const shape = running ? "pause" : total && position >= total ? "again" : "play";
      icon("toggle", shape);
      icon("big", shape);
      el("big").hidden = running && el("audioPanel").hidden;
      const action = running ? "Pause" : total && position >= total ? "Revoir" : "Lire";
      for (const name of ["toggle", "big"]) el(name).setAttribute("aria-label", action);
      icon("sound", muted || !volume ? "muted" : "volume");
      el("vol").style.setProperty("--value", (muted ? 0 : volume * 100) + "%");
      el("vol").value = muted ? 0 : Math.round(volume * 100);
      el("cc").setAttribute("aria-pressed", String(captions));
      shell.classList.toggle("full", full);
      icon("screen", full ? "shrink" : "expand");
      awaken();
    }
    function awaken() {
      clearTimeout(idle);
      shell.classList.remove("idle");
      if ((full || !page) && running) idle = setTimeout(() => shell.classList.add("idle"), 2200);
    }
    function waitingForMedia() {
      const m = layers.get(continuous ? 0 : scene)?.media;
      return [voice, bed, m].some(
        (item) => item && !item.failed && item.hasAttribute("src") && (item.tagName === "IMG" ? !item.complete : item.readyState === 0)
      );
    }
    function step(stamp) {
      if (!running) return;
      const delta = Math.max(0, (stamp - now) / 1e3);
      now = stamp;
      const film = continuous ? layers.get(0)?.media : null;
      if (waitingForMedia() && (stallSince ??= stamp) + 1e4 > stamp) {
        if (voice && !voice.paused) voice.pause();
        if (bed && !bed.paused) bed.pause();
        if (film && !film.paused) film.pause();
        tick = requestAnimationFrame(step);
        return;
      }
      if (!waitingForMedia()) stallSince = null;
      if (film && !film.failed && film.readyState) position = film.currentTime;
      else position = Math.min(total, position + delta);
      if (total && position >= total || film?.ended) {
        if (host.loop) {
          seek(0);
          tick = requestAnimationFrame(step);
          return;
        }
        position = total || position;
        pause();
        paint();
        emit("ended");
        return;
      }
      paint();
      tick = requestAnimationFrame(step);
    }
    function play() {
      if (!version || running) return;
      if (continuous && layers.get(0)?.media?.failed) {
        error("Média inaccessible ou codec non pris en charge.");
        return;
      }
      if (!muted && volume && !continuous && !version.audio_url && !voice) primeVoice();
      if (total && position >= total) seek(0);
      stallSince = null;
      now = performance.now();
      running = true;
      controls();
      paint();
      emit("play");
      tick = requestAnimationFrame(step);
    }
    function pause() {
      const was = running;
      running = false;
      cancelAnimationFrame(tick);
      voice?.pause();
      bed?.pause();
      for (const l of layers.values()) l.media?.pause?.();
      controls();
      if (was) emit("pause");
    }
    function seek(t) {
      if (!version) return;
      position = clamp(num(t), 0, total);
      if (continuous) {
        const film = layers.get(0)?.media;
        if (film?.readyState) film.currentTime = position;
      }
      now = performance.now();
      paint();
      controls();
      emit("seeked");
    }
    function jump(n) {
      const list = continuous ? version.subtitles : project.scenes;
      const index = n < 0 && position - num(list[scene]?.timecode) > 1 ? scene : scene + n;
      seek(num(list[clamp(index, 0, list.length - 1)]?.timecode));
    }
    function toggle() {
      running ? pause() : play();
    }
    function openFile() {
      pause();
      el("file").click();
    }
    function mute() {
      muted = !muted;
      if (!volume) volume = 0.85;
      controls();
      paint();
      emit("volumechange");
    }
    function cc() {
      captions = !captions;
      controls();
      paint();
    }
    el("open").onclick = el("browse").onclick = openFile;
    el("brand").onclick = goHome;
    el("about").onclick = () => {
      pause();
      notice(
        "DRIME Player 4.2",
        "Déposez un .zdrime, un .drime, une archive ZIP, un MP3, un WebM ou une vidéo MP4 ou Ogg. Si votre .drime utilise des fichiers voisins, ouvrez le dossier complet.\n\nEspace   Lecture et pause\n← / →   Reculer ou avancer de 5 s\nF / Échap   Plein écran\nC   Sous-titres      M   Son\nCtrl + O   Ouvrir un fichier\n\nLe lecteur reproduit les effets standard sans exécuter les scripts des projets."
      );
    };
    el("screen").onclick = toggleScreen;
    el("lang").onchange = (e) => {
      select(Number(e.target.value), position);
      e.target.blur();
      emit("languagechange", version.language);
    };
    el("prev").onclick = () => jump(-1);
    el("next").onclick = () => jump(1);
    el("toggle").onclick = toggle;
    el("stage").tabIndex = -1;
    el("stage").onclick = () => {
      el("stage").focus({ preventScroll: true });
      toggle();
    };
    el("sound").onclick = mute;
    el("cc").onclick = cc;
    el("vol").oninput = (e) => {
      volume = Number(e.target.value) / 100;
      muted = false;
      controls();
      paint();
      emit("volumechange");
    };
    slider.oninput = (e) => seek(Number(e.target.value));
    listen(keys, "keydown", (e) => {
      const target = e.composedPath()[0];
      if (e.key === " " && target.tagName === "BUTTON" && !["toggle", "big"].includes(target.id))
        return;
      if (dialog.open || !el("loading").hidden) return;
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "o") {
        e.preventDefault();
        openFile();
        return;
      }
      if (!project || target.id === "url" || target.tagName === "SELECT" || e.ctrlKey || e.metaKey || e.altKey || (target === slider || target === el("vol")) && key.startsWith("arrow"))
        return;
      const actions = {
        " ": toggle,
        arrowleft: () => seek(position - 5),
        arrowright: () => seek(position + 5),
        home: () => seek(0),
        end: () => seek(total),
        m: mute,
        c: cc,
        f: toggleScreen,
        escape: () => {
          if (full && !document.fullscreenElement) toggleScreen();
        }
      };
      if (Object.hasOwn(actions, key)) {
        e.preventDefault();
        actions[key]();
      }
    });
    const sizeObserver = new ResizeObserver(() => {
      if (version) paint();
    });
    sizeObserver.observe(host);
    listen(root, "pointermove", awaken);
    listen(root, "focusin", awaken);
    const narrator = new Audio();
    let stallSince = null;
    function primeVoice() {
      if (!version.subtitles.some((s) => safe(s.voiceover_url))) return;
      narrator.src = "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==";
      narrator.play().catch(() => {
      });
    }
    function fullscreenChanged() {
      full = document.fullscreenElement === host;
      controls();
    }
    listen(document, "fullscreenchange", fullscreenChanged);
    async function toggleScreen() {
      try {
        if (document.fullscreenElement === host) return await document.exitFullscreen();
        if (!full && host.requestFullscreen) return await host.requestFullscreen();
      } catch {
      }
      full = !full;
      host.classList.toggle("expanded", full);
      controls();
    }
    function clearSource() {
      if (page && (location.search || location.hash))
        history.replaceState(null, "", location.pathname);
    }
    function goHome() {
      currentLoad?.abort();
      pendingPrompt?.dispose();
      pendingPrompt = null;
      welcome();
      clearSource();
      el("url").value = "";
    }
    function describeError(e) {
      if (e instanceof URIError || e instanceof RangeError)
        return "Projet illisible. Vérifiez le contenu du fichier.";
      if (e.name === "NotReadableError")
        return "Accès au fichier impossible. Sélectionnez-le à nouveau.";
      if (e.name === "EncodingError" || e instanceof TypeError)
        return "Fichier incompatible ou endommagé. Vérifiez le format du projet.";
      return e.message || "Ce projet ne peut pas être ouvert.";
    }
    async function loadProject(loader, { linked = false, language } = {}) {
      currentLoad?.abort();
      const controller = currentLoad = new AbortController();
      const signal = controller.signal;
      const report = (t) => {
        if (!signal.aborted) el("progress").textContent = t;
      };
      pause();
      if (dialog.open) dialog.close();
      pendingPrompt?.dispose();
      pendingPrompt = null;
      el("loading").hidden = false;
      report("Ouverture du fichier…");
      try {
        const p = await loader({ signal, report });
        if (signal.aborted) {
          p.dispose();
          return;
        }
        if (language) {
          const code = language.toLowerCase().replaceAll("_", "-");
          const names = p.versions.map((v) => v.language);
          p.primary = names.find((c) => c.toLowerCase().replaceAll("_", "-") === code) || names.find((c) => c.toLowerCase().split(/[-_]/)[0] === code.split("-")[0]) || p.primary;
        }
        reset();
        project?.dispose();
        project = version = null;
        if (!linked) clearSource();
        el("url").value = "";
        if (host.poster) {
          try {
            p.poster = webURL(host.poster, document.baseURI).href;
          } catch {
          }
        }
        if (p.online) {
          welcome();
          pendingPrompt = p;
          notice(
            "Médias en ligne",
            "Ce projet local contient des liens externes. Autorisez leur chargement uniquement si vous connaissez la provenance du fichier.",
            "Autoriser",
            () => {
              pendingPrompt = null;
              display(p, true);
            },
            "Rester hors ligne",
            () => {
              pendingPrompt = null;
              display(p, false);
            }
          );
        } else display(p, true);
      } catch (e) {
        if (!signal.aborted) error(describeError(e));
      } finally {
        if (currentLoad === controller) {
          currentLoad = null;
          el("loading").hidden = true;
        }
      }
    }
    el("cancel").onclick = () => currentLoad?.abort();
    el("remote").onsubmit = (e) => {
      e.preventDefault();
      const url = el("url").value.trim();
      if (url) loadProject((o) => fromURL(url, o));
    };
    el("openFolder").hidden = !("webkitdirectory" in el("directory"));
    el("openFolder").onclick = () => el("directory").click();
    for (const id of ["file", "directory"]) {
      el(id).onchange = (e) => {
        const files = Array.from(e.target.files, (file) => ({ file }));
        e.target.value = "";
        if (files.length) loadProject((o) => fromFiles(files, o));
      };
    }
    listen(keys, "dragover", (e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!dialog.open) el("drop").hidden = false;
    });
    listen(keys, "dragleave", (e) => {
      if (!e.relatedTarget || !page && !host.contains(e.relatedTarget)) el("drop").hidden = true;
    });
    listen(keys, "drop", (e) => {
      el("drop").hidden = true;
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      if (dialog.open) return;
      const data = e.dataTransfer;
      loadProject(async (o) => fromFiles(await dropped(data, o.signal), o));
    });
    listen(document, "visibilitychange", () => {
      if (document.hidden && running && el("audioPanel").hidden) pause();
    });
    listen(window, "pagehide", (e) => {
      if (!e.persisted) {
        currentLoad?.abort();
        project?.dispose();
      }
    });
    function ready() {
      emit("loadedmetadata");
      if (host.autoplay) play();
    }
    function chooseLanguage(code) {
      const n = project?.versions.findIndex((v) => v.language.toLowerCase() === code?.toLowerCase());
      if (n >= 0 && version !== project.versions[n]) {
        select(n, position);
        emit("languagechange", version.language);
      }
    }
    function open(source, language = host.getAttribute("lg") || host.getAttribute("lang")) {
      if (!source) {
        goHome();
        return;
      }
      if (source instanceof File)
        return loadProject((o) => fromFiles([{ file: source }], o), { language });
      return loadProject(
        (o) => fromURL(source, { ...o, baseURL: document.baseURI, type: host.getAttribute("type") }),
        { language, linked: page }
      );
    }
    muted = host.hasAttribute("muted");
    return {
      open,
      play,
      pause,
      seek,
      chooseLanguage,
      toggleScreen,
      get currentTime() {
        return position;
      },
      get duration() {
        return version ? total : 0;
      },
      get paused() {
        return !running;
      },
      get muted() {
        return muted;
      },
      set muted(v) {
        muted = !!v;
        controls();
        paint();
        emit("volumechange");
      },
      get volume() {
        return volume;
      },
      set volume(v) {
        volume = clamp(num(v), 0, 1);
        controls();
        paint();
        emit("volumechange");
      },
      get language() {
        return version?.language || "";
      },
      get languages() {
        return project?.standalone ? [] : project?.versions.map((v) => v.language) || [];
      },
      destroy() {
        lifetime.abort();
        sizeObserver.disconnect();
        currentLoad?.abort();
        pendingPrompt?.dispose();
        clearTimeout(warning);
        clearTimeout(idle);
        reset();
        clearMedia(narrator);
        project?.dispose();
        host.classList.remove("expanded");
        root.replaceChildren();
      }
    };
  }
  var DrimePlayer = class extends HTMLElement {
    static get observedAttributes() {
      return ["src", "muted", "lg", "lang", "type", "poster"];
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
    }
    connectedCallback() {
      if (this.controller) return;
      this.controller = mount(this, this.shadowRoot);
      if (this.hasAttribute("page")) {
        const params = new URLSearchParams(location.search);
        const src = params.get("src")?.trim();
        if (src) {
          this.controller.open(src, params.get("lg") || params.get("lang"));
          return;
        }
      }
      if (this.src) this.load();
    }
    disconnectedCallback() {
      const current = this.controller;
      this.controller = null;
      current?.destroy();
    }
    attributeChangedCallback(name, old, value) {
      if (old === value || !this.controller) return;
      if (name === "muted") this.controller.muted = this.hasAttribute("muted");
      else if (name === "lg" || name === "lang") this.controller.chooseLanguage(value);
      else this.load();
    }
    get src() {
      return this.getAttribute("src") || "";
    }
    set src(value) {
      this.setAttribute("src", value);
    }
    get poster() {
      return this.getAttribute("poster") || "";
    }
    set poster(value) {
      this.setAttribute("poster", value);
    }
    get loop() {
      return this.hasAttribute("loop");
    }
    set loop(value) {
      this.toggleAttribute("loop", !!value);
    }
    get autoplay() {
      return this.hasAttribute("autoplay");
    }
    set autoplay(value) {
      this.toggleAttribute("autoplay", !!value);
    }
    get muted() {
      return this.controller?.muted ?? this.hasAttribute("muted");
    }
    set muted(value) {
      this.toggleAttribute("muted", !!value);
      if (this.controller && this.controller.muted !== !!value) this.controller.muted = value;
    }
    get volume() {
      return this.controller?.volume ?? 0.85;
    }
    set volume(value) {
      if (this.controller) this.controller.volume = value;
    }
    get duration() {
      return this.controller?.duration || 0;
    }
    get currentTime() {
      return this.controller?.currentTime || 0;
    }
    set currentTime(t) {
      this.controller?.seek(t);
    }
    get paused() {
      return this.controller?.paused ?? true;
    }
    get language() {
      return this.controller?.language || "";
    }
    set language(code) {
      this.controller?.chooseLanguage(code);
    }
    get languages() {
      return this.controller?.languages || [];
    }
    load() {
      return this.controller?.open(this.src);
    }
    open(file) {
      return this.controller?.open(file);
    }
    play() {
      this.controller?.play();
    }
    pause() {
      this.controller?.pause();
    }
  };
  if (!customElements.get("drime-player")) customElements.define("drime-player", DrimePlayer);
})();
