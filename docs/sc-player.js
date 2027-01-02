(function () {
  if (document.getElementById("sc-dock")) return;

  const STORAGE_KEY = "sc_player_state_v1";

  const ICONS = {
    search:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    play:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5.5v13l11-6.5-11-6.5z"/></svg>',
    pause:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
    next:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 6.5v11l8-5.5-8-5.5zm9 0v11l8-5.5-8-5.5z"/></svg>',
    music:
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  };

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return m + ":" + (s < 10 ? "0" + s : s);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function loadState() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveState(state) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }

  const dock = document.createElement("aside");
  dock.id = "sc-dock";
  dock.className = "sc-dock";
  dock.setAttribute("aria-label", "Music player");

  dock.innerHTML = [
    '<div class="sc-popover" id="sc-popover" role="dialog" aria-label="Search music">',
    '  <form class="sc-search-form" id="sc-search-form">',
    "    " + ICONS.search,
    '    <input class="sc-search-input" id="sc-search-input" type="search" placeholder="Search Mochy Music" autocomplete="off" />',
    "  </form>",
    '  <div class="sc-list" id="sc-list"><div class="sc-empty">Search a track and press Enter</div></div>',
    '  <div class="sc-pop-foot">',
    '    <div class="sc-sources" role="group" aria-label="Music source">',
    '      <button type="button" class="sc-src-btn" data-src="mochy">Mochy</button>',
    '      <button type="button" class="sc-src-btn" data-src="soundcloud">SoundCloud</button>',
    "    </div>",
    '    <a class="sc-attrib" href="https://mochy-music.cc.cd" target="_blank" rel="noopener noreferrer">Powered by Mochy Music</a>',
    "  </div>",
    "</div>",
    '<div class="sc-bar">',
    '  <button type="button" class="sc-btn" id="sc-search-toggle" aria-label="Search tracks" title="Search tracks">' + ICONS.search + "</button>",
    '  <div class="sc-art" id="sc-art">' + ICONS.music + "</div>",
    '  <div class="sc-meta">',
    '    <div class="sc-title" id="sc-title">Mochy Music</div>',
    '    <div class="sc-artist" id="sc-artist">Click search to pick a track</div>',
    "  </div>",
    '  <div class="sc-controls">',
    '    <button type="button" class="sc-btn" id="sc-play-btn" aria-label="Play or pause" title="Play / Pause">' + ICONS.play + "</button>",
    '    <button type="button" class="sc-btn" id="sc-next-btn" aria-label="Next track" title="Next track">' + ICONS.next + "</button>",
    "  </div>",
    "</div>",
  ].join("\n");

  document.body.appendChild(dock);

  const audio = new Audio();
  audio.preload = "none";

  let hlsInstance = null;
  let hlsLoaderPromise = null;

  function loadHlsLibrary() {
    if (window.Hls) return Promise.resolve(window.Hls);
    if (hlsLoaderPromise) return hlsLoaderPromise;
    hlsLoaderPromise = new Promise(function (resolve, reject) {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js";
      s.async = true;
      s.onload = function () {
        resolve(window.Hls);
      };
      s.onerror = function () {
        hlsLoaderPromise = null;
        reject(new Error("Failed to load HLS player"));
      };
      document.head.appendChild(s);
    });
    return hlsLoaderPromise;
  }

  function destroyHls() {
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
  }

  const popover = document.getElementById("sc-popover");
  const searchToggle = document.getElementById("sc-search-toggle");
  const searchForm = document.getElementById("sc-search-form");
  const searchInput = document.getElementById("sc-search-input");
  const listEl = document.getElementById("sc-list");
  const artEl = document.getElementById("sc-art");
  const titleEl = document.getElementById("sc-title");
  const artistEl = document.getElementById("sc-artist");
  const playBtn = document.getElementById("sc-play-btn");
  const nextBtn = document.getElementById("sc-next-btn");
  const srcBtns = dock.querySelectorAll(".sc-src-btn");

  const saved = loadState();
  let source = saved?.source === "soundcloud" ? "soundcloud" : "mochy";
  let queue = Array.isArray(saved?.queue) ? saved.queue : [];
  let currentTrack = saved?.track || null;
  let isPlaying = false;
  let hasLoadedDefault = false;

  function renderSourceUi() {
    searchInput.placeholder =
      source === "mochy" ? "Search Mochy Music" : "Search SoundCloud";
    srcBtns.forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-src") === source);
    });
  }

  function renderBar() {
    renderSourceUi();
    if (currentTrack) {
      titleEl.textContent = currentTrack.title || "Untitled";
      artistEl.textContent = currentTrack.artist || "Unknown artist";
      if (currentTrack.artwork_url) {
        artEl.innerHTML = '<img src="' + escapeHtml(currentTrack.artwork_url) + '" alt="" loading="lazy" />';
      } else {
        artEl.innerHTML = ICONS.music;
      }
    } else {
      titleEl.textContent = source === "mochy" ? "Mochy Music" : "SoundCloud";
      artistEl.textContent = "Click search to pick a track";
      artEl.innerHTML = ICONS.music;
    }

    playBtn.innerHTML = isPlaying ? ICONS.pause : ICONS.play;
    playBtn.classList.toggle("is-active", isPlaying);
    nextBtn.disabled = queue.length < 2;
  }

  function renderList(tracks, emptyMessage) {
    if (!tracks.length) {
      listEl.innerHTML = '<div class="sc-empty">' + escapeHtml(emptyMessage || "No tracks found") + "</div>";
      return;
    }

    listEl.innerHTML = tracks
      .map(function (t, idx) {
        const active =
          currentTrack && String(currentTrack.id) === String(t.id);
        const art = t.artwork_url
          ? '<img src="' + escapeHtml(t.artwork_url) + '" alt="" loading="lazy" />'
          : ICONS.music;
        return [
          '<div class="sc-row' + (active ? " is-playing" : "") + '" data-idx="' + idx + '" role="button" tabindex="0">',
          '  <div class="sc-row-art">' + art + "</div>",
          '  <div class="sc-row-meta">',
          '    <div class="sc-row-title">' + escapeHtml(t.title) + "</div>",
          '    <div class="sc-row-sub">' + escapeHtml(t.artist) + "</div>",
          "  </div>",
          '  <span class="sc-row-dur">' + formatDuration(t.duration_ms) + "</span>",
          '  <button type="button" class="sc-btn" aria-label="Play ' + escapeHtml(t.title) + '">' + (active && isPlaying ? ICONS.pause : ICONS.play) + "</button>",
          "</div>",
        ].join("");
      })
      .join("");
  }

  let loadedTrackKey = null;
  let currentObjectUrl = null;

  function revokeObjectUrl() {
    if (currentObjectUrl) {
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
    }
  }

  function decodeBase64(b64) {
    return Uint8Array.from(atob(b64), function (c) {
      return c.charCodeAt(0);
    });
  }

  async function loadMochyDecryptedUrl(trackId) {
    const [keyRes, streamRes] = await Promise.all([
      fetch("/api/mochy/key?id=" + encodeURIComponent(trackId)),
      fetch("/api/mochy/stream?id=" + encodeURIComponent(trackId)),
    ]);
    if (!streamRes.ok) {
      throw new Error("Mochy stream unavailable (" + streamRes.status + ")");
    }
    const cipherBuf = await streamRes.arrayBuffer();
    const mime =
      streamRes.headers.get("X-Mochy-Mime") ||
      streamRes.headers.get("Content-Type") ||
      "audio/mp4";

    if (keyRes.ok) {
      const k = await keyRes.json();
      if (k && k.key && k.iv) {
        const aes = await crypto.subtle.importKey(
          "raw",
          decodeBase64(k.key),
          { name: "AES-CTR" },
          false,
          ["decrypt"]
        );
        const plainBuf = await crypto.subtle.decrypt(
          { name: "AES-CTR", counter: decodeBase64(k.iv), length: 64 },
          aes,
          cipherBuf
        );
        revokeObjectUrl();
        currentObjectUrl = URL.createObjectURL(
          new Blob([plainBuf], { type: mime })
        );
        return currentObjectUrl;
      }
    }

    revokeObjectUrl();
    currentObjectUrl = URL.createObjectURL(
      new Blob([cipherBuf], { type: mime })
    );
    return currentObjectUrl;
  }

  async function playTrack(track) {
    if (!track || !track.id) return;
    const trackSrc = track.source || source;
    const trackKey = trackSrc + ":" + String(track.id);
    if (loadedTrackKey === trackKey && audio.src) {
      togglePlay();
      return;
    }

    currentTrack = Object.assign({}, track, { source: trackSrc });
    loadedTrackKey = trackKey;
    isPlaying = false;
    renderBar();
    artistEl.textContent = "Loading...";

    try {
      destroyHls();
      revokeObjectUrl();
      audio.removeAttribute("src");

      if (trackSrc === "mochy") {
        audio.src = await loadMochyDecryptedUrl(track.id);
      } else {
        const infoRes = await fetch("/api/soundcloud/stream?id=" + encodeURIComponent(track.id) + "&info=1");
        const info = await infoRes.json();
        if (!infoRes.ok || !info?.url) {
          throw new Error(info?.error || "Stream unavailable");
        }

        if (info.type === "hls" && !audio.canPlayType("application/vnd.apple.mpegurl")) {
          const Hls = await loadHlsLibrary();
          if (!Hls || !Hls.isSupported()) {
            throw new Error("HLS playback is not supported in this browser");
          }
          hlsInstance = new Hls({ enableWorker: true });
          await new Promise(function (resolve, reject) {
            let settled = false;
            let attached = false;
            let parsed = false;
            function maybeReady() {
              if (!settled && attached && parsed && audio.src) {
                settled = true;
                resolve();
              }
            }
            hlsInstance.on(Hls.Events.MEDIA_ATTACHED, function () {
              attached = true;
              hlsInstance.loadSource(info.url);
              maybeReady();
            });
            hlsInstance.on(Hls.Events.MANIFEST_PARSED, function () {
              parsed = true;
              maybeReady();
            });
            hlsInstance.on(Hls.Events.ERROR, function (_, data) {
              if (data && data.fatal) {
                console.warn("[sc-player] hls fatal:", data.type, data.details, data);
                if (!settled) {
                  settled = true;
                  reject(new Error(data.details || "Stream unavailable"));
                } else {
                  isPlaying = false;
                  artistEl.textContent = "Stream unavailable";
                  renderBar();
                }
              }
            });
            hlsInstance.attachMedia(audio);
          });
        } else {
          audio.src = info.url;
        }
      }

      await audio.play();
      isPlaying = true;
      saveState({ source: source, track: currentTrack, queue: queue });
      renderBar();
      renderList(queue);
    } catch (err) {
      loadedTrackKey = null;
      isPlaying = false;
      renderBar();
      artistEl.textContent = err?.message || "Playback blocked or unavailable";
    }
  }

  function togglePlay() {
    if (!currentTrack) {
      if (queue.length > 0) {
        playTrack(queue[0]);
      } else {
        openPopover();
      }
      return;
    }

    const expectedKey = (currentTrack.source || source) + ":" + String(currentTrack.id);
    if (!loadedTrackKey || loadedTrackKey !== expectedKey || !audio.src) {
      playTrack(currentTrack);
      return;
    }

    if (audio.paused) {
      audio.play().then(
        function () {
          isPlaying = true;
          renderBar();
          renderList(queue);
        },
        function () {
          isPlaying = false;
          renderBar();
        }
      );
    } else {
      audio.pause();
      isPlaying = false;
      renderBar();
      renderList(queue);
    }
  }

  function playNext() {
    if (!queue.length) return;
    const currentIdx = currentTrack
      ? queue.findIndex(function (t) { return String(t.id) === String(currentTrack.id); })
      : -1;
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % queue.length : 0;
    playTrack(queue[nextIdx]);
  }

  async function searchTracks(query) {
    const label = source === "mochy" ? "Mochy Music" : "SoundCloud";
    listEl.innerHTML = '<div class="sc-empty">Searching ' + label + "...</div>";
    try {
      const endpoint =
        source === "mochy"
          ? "/api/mochy/search?q="
          : "/api/soundcloud/search?q=";
      const res = await fetch(endpoint + encodeURIComponent(query || ""));
      const data = await res.json();
      if (!res.ok) {
        renderList([], data?.error || "Search unavailable");
        return;
      }
      queue = Array.isArray(data.tracks)
        ? data.tracks.map(function (t) {
            return Object.assign({}, t, { source: t.source || source });
          })
        : [];
      if (!currentTrack && queue.length > 0) {
        currentTrack = queue[0];
        saveState({ source: source, track: currentTrack, queue: queue });
        renderBar();
      }
      renderList(queue, "No playable tracks found");
    } catch {
      renderList([], "Network error while searching");
    }
  }

  srcBtns.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const nextSource = btn.getAttribute("data-src");
      if (!nextSource || nextSource === source) return;
      source = nextSource;
      saveState({ source: source, track: currentTrack, queue: queue });
      renderBar();
      searchTracks(searchInput.value.trim());
    });
  });

  function openPopover() {
    popover.classList.add("is-open");
    searchToggle.classList.add("is-active");
    searchInput.focus();
    if (!hasLoadedDefault && queue.length === 0) {
      hasLoadedDefault = true;
      searchTracks("");
    } else if (queue.length > 0) {
      renderList(queue);
    }
  }

  function closePopover() {
    popover.classList.remove("is-open");
    searchToggle.classList.remove("is-active");
  }

  searchToggle.addEventListener("click", function () {
    if (popover.classList.contains("is-open")) {
      closePopover();
    } else {
      openPopover();
    }
  });

  searchForm.addEventListener("submit", function (e) {
    e.preventDefault();
    searchTracks(searchInput.value.trim());
  });

  listEl.addEventListener("click", function (e) {
    const row = e.target.closest(".sc-row");
    if (!row) return;
    const idx = Number(row.getAttribute("data-idx"));
    if (Number.isInteger(idx) && queue[idx]) {
      playTrack(queue[idx]);
    }
  });

  listEl.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    const row = e.target.closest(".sc-row");
    if (!row) return;
    e.preventDefault();
    const idx = Number(row.getAttribute("data-idx"));
    if (Number.isInteger(idx) && queue[idx]) {
      playTrack(queue[idx]);
    }
  });

  playBtn.addEventListener("click", togglePlay);
  nextBtn.addEventListener("click", playNext);

  audio.addEventListener("ended", function () {
    isPlaying = false;
    renderBar();
    renderList(queue);
  });
  audio.addEventListener("error", function () {
    isPlaying = false;
    artistEl.textContent = "Stream unavailable";
    renderBar();
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && popover.classList.contains("is-open")) {
      closePopover();
    }
  });

  document.addEventListener("click", function (e) {
    if (popover.classList.contains("is-open") && !dock.contains(e.target)) {
      closePopover();
    }
  });

  renderBar();
})();
