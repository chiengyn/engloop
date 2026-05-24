// ========================================
// EngLoop — YouTube English Learning Controller
// Core Application Logic
// ========================================

(function () {
  'use strict';

  // --- State ---
  const state = {
    player: null,
    videoId: null,
    duration: 0,
    isPlaying: false,
    speed: 1,
    segments: [],
    activeSegmentIndex: -1,
    loopingSegmentIndex: -1,
    loopCount: 0,       // 0 = infinite
    loopCurrent: 0,
    subtitlesEnabled: true,
    updateInterval: null,
    subtitleCues: [],          // [{ start, end, text }]
    subtitleSource: null,      // 'youtube' | 'upload' | null
    subtitleCueIndex: -1,
    pendingSegmentStart: null,
    recordingSegmentIndex: -1,
    recordings: {},
  };

  let mediaRecorder = null;
  let mediaStream = null;
  let recordingChunks = [];
  let recordingAudio = null;

  // --- Segment Colors ---
  const SEGMENT_COLORS = [
    '#0891B2', '#6366F1', '#EC4899', '#F59E0B',
    '#10B981', '#8B5CF6', '#EF4444', '#14B8A6',
  ];

  // --- DOM Elements ---
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => document.querySelectorAll(sel);

  const els = {
    urlInput: $('#urlInput'),
    loadBtn: $('#loadBtn'),
    videoRow: document.querySelector('.video-row'),
    videoWrapper: $('#videoWrapper'),
    videoPlaceholder: $('#videoPlaceholder'),
    playerContainer: $('#playerContainer'),
    timeline: $('#timeline'),
    timelineProgress: $('#timelineProgress'),
    timelinePlayhead: $('#timelinePlayhead'),
    currentTime: $('#currentTime'),
    totalTime: $('#totalTime'),
    playPauseBtn: $('#playPauseBtn'),
    skipBackBtn: $('#skipBackBtn'),
    skipForwardBtn: $('#skipForwardBtn'),
    prevSegmentBtn: $('#prevSegmentBtn'),
    nextSegmentBtn: $('#nextSegmentBtn'),
    speedSlider: $('#speedSlider'),
    speedValue: $('#speedValue'),
    markSegmentBtn: $('#markSegmentBtn'),
    markSegmentLabel: $('#markSegmentLabel'),
    markPendingLabel: $('#markPendingLabel'),
    cancelMarkBtn: $('#cancelMarkBtn'),
    segmentMenuBtn: $('#segmentMenuBtn'),
    segmentMenu: $('#segmentMenu'),
    importSegmentsFileBtn: $('#importSegmentsFileBtn'),
    importSegmentsClipBtn: $('#importSegmentsClipBtn'),
    importSegmentsFile: $('#importSegmentsFile'),
    exportSegmentsFileBtn: $('#exportSegmentsFileBtn'),
    exportSegmentsClipBtn: $('#exportSegmentsClipBtn'),
    segmentList: $('#segmentList'),
    segmentEmpty: $('#segmentEmpty'),
    toastContainer: $('#toastContainer'),
    fetchSubBtn: $('#fetchSubBtn'),
    subFileInput: $('#subFileInput'),
    clearSubBtn: $('#clearSubBtn'),
    subtitleStatus: $('#subtitleStatus'),
    subtitleCue: $('#subtitleCue'),
    subtitleCueNext: $('#subtitleCueNext'),
    subtitleDetails: $('#subtitleDetails'),
    subtitleSummaryBadge: $('#subtitleSummaryBadge'),
  };

  // ========================================
  // YouTube Player
  // ========================================

  // The API calls this global function
  window.onYouTubeIframeAPIReady = function () {
    // Player will be created when user loads a video
    console.log('YouTube IFrame API ready');
    // Check for saved video
    const savedId = localStorage.getItem('engloop_lastVideoId');
    if (savedId) {
      els.urlInput.value = `https://youtube.com/watch?v=${savedId}`;
    }
  };

  function extractVideoId(url) {
    if (!url) return null;
    // Handle various URL formats
    const patterns = [
      /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([a-zA-Z0-9_-]{11})/,
      /^([a-zA-Z0-9_-]{11})$/,
    ];
    for (const p of patterns) {
      const match = url.match(p);
      if (match) return match[1];
    }
    return null;
  }

  function loadVideo() {
    const url = els.urlInput.value.trim();
    const videoId = extractVideoId(url);
    if (!videoId) {
      showToast('Invalid YouTube URL. Please paste a valid link.', 'error');
      return;
    }

    state.videoId = videoId;
    localStorage.setItem('engloop_lastVideoId', videoId);
    loadSegmentsFromStorage();
    setSubtitleCues([], null);
    if (state.recordingSegmentIndex >= 0) stopRecording();
    state.recordings = {};
    state.recordingSegmentIndex = -1;

    // Destroy existing player
    if (state.player) {
      state.player.destroy();
      state.player = null;
    }

    els.videoPlaceholder.classList.add('hidden');

    // Center the video row in the viewport
    if (els.videoRow) {
      els.videoRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    // Create new player div
    els.playerContainer.innerHTML = '<div id="ytPlayer"></div>';

    state.player = new YT.Player('ytPlayer', {
      videoId: videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        autoplay: 0,
        controls: 0,
        modestbranding: 1,
        rel: 0,
        iv_load_policy: 3,
        cc_load_policy: 1,
        disablekb: 1,
        fs: 0,
        playsinline: 1,
      },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerStateChange,
      },
    });
  }

  function onPlayerReady(event) {
    state.duration = state.player.getDuration();
    els.totalTime.textContent = formatTime(state.duration);

    // Apply saved speed
    state.player.setPlaybackRate(state.speed);

    // Start update loop
    startUpdateLoop();

    // Render segments on timeline
    renderTimelineSegments();
    renderSegmentList();

    // Enable YouTube's built-in captions
    enableYouTubeCaptions();

    showToast('Video loaded! Use the controls below to practice.', 'success');
  }

  function onPlayerStateChange(event) {
    switch (event.data) {
      case YT.PlayerState.PLAYING:
        state.isPlaying = true;
        els.playPauseBtn.textContent = '⏸';
        break;
      case YT.PlayerState.PAUSED:
        state.isPlaying = false;
        els.playPauseBtn.textContent = '▶';
        break;
      case YT.PlayerState.ENDED:
        state.isPlaying = false;
        els.playPauseBtn.textContent = '▶';
        break;
    }
  }

  // ========================================
  // Update Loop (100ms tick)
  // ========================================

  function startUpdateLoop() {
    if (state.updateInterval) clearInterval(state.updateInterval);
    state.updateInterval = setInterval(updateTick, 100);
  }

  function updateTick() {
    if (!state.player || typeof state.player.getCurrentTime !== 'function') return;

    const currentTime = state.player.getCurrentTime();
    const duration = state.duration || state.player.getDuration();

    if (duration <= 0) return;

    // Update time display
    els.currentTime.textContent = formatTime(currentTime);

    // Update timeline
    const progress = (currentTime / duration) * 100;
    els.timelineProgress.style.width = `${progress}%`;
    els.timelinePlayhead.style.left = `${progress}%`;

    // Segment loop check
    if (state.loopingSegmentIndex >= 0) {
      const seg = state.segments[state.loopingSegmentIndex];
      if (seg && currentTime >= seg.end) {
        if (state.loopCount > 0) {
          state.loopCurrent++;
          if (state.loopCurrent >= state.loopCount) {
            stopSegmentLoop();
            showToast('Loop completed!', 'success');
            return;
          }
        }
        state.player.seekTo(seg.start, true);
      }
    }

    // Highlight active segment
    updateActiveSegment(currentTime);

    // Update separate subtitle display
    updateSubtitleDisplay(currentTime);
  }

  function updateActiveSegment(time) {
    let foundIndex = -1;
    for (let i = 0; i < state.segments.length; i++) {
      const seg = state.segments[i];
      if (time >= seg.start && time < seg.end) {
        foundIndex = i;
        break;
      }
    }

    if (foundIndex !== state.activeSegmentIndex) {
      state.activeSegmentIndex = foundIndex;
      // Update timeline segments
      $$('.timeline-segment').forEach((el, i) => {
        el.classList.toggle('active', i === foundIndex);
      });
      // Update segment list
      $$('.segment-item').forEach((el, i) => {
        el.classList.toggle('active', i === foundIndex);
        if (i === foundIndex) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  // ========================================
  // Subtitles (YouTube built-in captions)
  // ========================================

  function enableYouTubeCaptions() {
    // Use YouTube's built-in caption rendering inside the player.
    // cc_load_policy: 1 already shows captions by default.
    // We also try to load the captions module for programmatic control.
    try {
      if (state.player && state.player.loadModule) {
        state.player.loadModule('captions');
        // Small delay to let the module load before setting options
        setTimeout(() => {
          try {
            state.player.setOption('captions', 'track', { languageCode: 'en' });
          } catch (e) {
            // Some videos may not have English captions
          }
        }, 1000);
      }
    } catch (e) {
      // Captions module may not be available for all videos
    }

  }

  function toggleYouTubeCaptions(show) {
    try {
      if (state.player && state.player.loadModule) {
        if (show) {
          state.player.loadModule('captions');
          setTimeout(() => {
            try {
              state.player.setOption('captions', 'track', { languageCode: 'en' });
            } catch (e) {}
          }, 500);
        } else {
          state.player.unloadModule('captions');
        }
      }
    } catch (e) {
      // Ignore
    }
  }

  // ========================================
  // Separate Subtitle Panel
  // ========================================

  function setSubtitleStatus(text) {
    els.subtitleStatus.textContent = text;
  }

  function setSubtitleCues(cues, source) {
    state.subtitleCues = cues;
    state.subtitleSource = source;
    state.subtitleCueIndex = -1;
    els.subtitleCue.textContent = '';
    els.subtitleCueNext.textContent = '';
    if (cues.length > 0) {
      els.clearSubBtn.classList.remove('hidden');
      setSubtitleStatus(`${cues.length} cues · source: ${source}`);
      els.subtitleSummaryBadge.textContent = source;
      els.subtitleSummaryBadge.classList.add('on');
    } else {
      els.clearSubBtn.classList.add('hidden');
      setSubtitleStatus('No subtitle track loaded — fetch from YouTube or upload an SRT/VTT file.');
      els.subtitleSummaryBadge.textContent = 'off';
      els.subtitleSummaryBadge.classList.remove('on');
    }
  }

  function clearSubtitles() {
    setSubtitleCues([], null);
  }

  function updateSubtitleDisplay(time) {
    const cues = state.subtitleCues;
    if (cues.length === 0) return;

    let idx = state.subtitleCueIndex;
    // Re-scan if current index doesn't match (handles seeking)
    if (idx < 0 || idx >= cues.length || time < cues[idx].start || time >= cues[idx].end) {
      idx = -1;
      // Binary search would be nicer; linear is fine for typical track sizes
      for (let i = 0; i < cues.length; i++) {
        if (time >= cues[i].start && time < cues[i].end) {
          idx = i;
          break;
        }
      }
      if (idx !== state.subtitleCueIndex) {
        state.subtitleCueIndex = idx;
        if (idx >= 0) {
          els.subtitleCue.textContent = cues[idx].text;
          els.subtitleCueNext.textContent = cues[idx + 1] ? cues[idx + 1].text : '';
        } else {
          // No cue at current time; show upcoming cue dimmed
          const upcoming = cues.find(c => c.start > time);
          els.subtitleCue.textContent = '';
          els.subtitleCueNext.textContent = upcoming ? upcoming.text : '';
        }
      }
    }
  }

  // --- Fetch from YouTube timedtext ---
  async function fetchYouTubeSubtitles() {
    if (!state.videoId) {
      showToast('Load a video first!', 'warning');
      return;
    }
    setSubtitleStatus('Fetching…');

    const variants = [
      `https://www.youtube.com/api/timedtext?lang=en&v=${state.videoId}&fmt=json3`,
      `https://www.youtube.com/api/timedtext?lang=en&v=${state.videoId}`,
      `https://www.youtube.com/api/timedtext?lang=en-US&v=${state.videoId}&fmt=json3`,
      `https://video.google.com/timedtext?lang=en&v=${state.videoId}`,
    ];

    for (const url of variants) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.trim()) continue;
        let cues = null;
        if (url.includes('fmt=json3')) {
          cues = parseJson3(text);
        } else {
          cues = parseTimedtextXml(text);
        }
        if (cues && cues.length > 0) {
          setSubtitleCues(cues, 'youtube');
          showToast(`Loaded ${cues.length} subtitle cues from YouTube`, 'success');
          return;
        }
      } catch (e) {
        // CORS or network — try next variant
      }
    }

    setSubtitleStatus('Fetch failed — try uploading an SRT/VTT file instead.');
    showToast('Could not fetch subtitles (CORS or no English track). Upload an SRT/VTT instead.', 'error');
  }

  function parseJson3(text) {
    try {
      const data = JSON.parse(text);
      if (!data.events) return [];
      const cues = [];
      for (const ev of data.events) {
        if (!ev.segs) continue;
        const txt = ev.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
        if (!txt) continue;
        const start = (ev.tStartMs || 0) / 1000;
        const end = start + (ev.dDurationMs || 0) / 1000;
        cues.push({ start, end, text: txt });
      }
      return cues;
    } catch (e) {
      return [];
    }
  }

  function parseTimedtextXml(text) {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/xml');
      const nodes = doc.querySelectorAll('text');
      const cues = [];
      nodes.forEach(n => {
        const start = parseFloat(n.getAttribute('start') || '0');
        const dur = parseFloat(n.getAttribute('dur') || '0');
        const raw = (n.textContent || '')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/\n/g, ' ')
          .trim();
        if (raw) cues.push({ start, end: start + dur, text: raw });
      });
      return cues;
    } catch (e) {
      return [];
    }
  }

  // --- SRT / VTT upload ---
  function handleSubFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const isVtt = /^WEBVTT/m.test(text) || /\.vtt$/i.test(file.name);
      const cues = isVtt ? parseVtt(text) : parseSrt(text);
      if (cues.length === 0) {
        showToast('Could not parse subtitle file', 'error');
        return;
      }
      setSubtitleCues(cues, 'upload');
      showToast(`Loaded ${cues.length} cues from ${file.name}`, 'success');
    };
    reader.readAsText(file);
  }

  function parseTimestamp(str) {
    // "HH:MM:SS,mmm" or "HH:MM:SS.mmm" or "MM:SS.mmm"
    const m = str.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
    if (!m) return null;
    const h = parseInt(m[1] || '0', 10);
    const min = parseInt(m[2], 10);
    const s = parseInt(m[3], 10);
    const ms = parseInt(m[4].padEnd(3, '0'), 10);
    return h * 3600 + min * 60 + s + ms / 1000;
  }

  function parseSrt(text) {
    const cues = [];
    const blocks = text.replace(/\r/g, '').split(/\n\n+/);
    for (const block of blocks) {
      const lines = block.split('\n').filter(Boolean);
      if (lines.length < 2) continue;
      // Skip optional numeric index
      let i = 0;
      if (/^\d+$/.test(lines[0].trim())) i = 1;
      const timing = lines[i];
      if (!timing || !timing.includes('-->')) continue;
      const [a, b] = timing.split('-->').map(s => s.trim());
      const start = parseTimestamp(a);
      const end = parseTimestamp(b);
      if (start === null || end === null) continue;
      const body = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (body) cues.push({ start, end, text: body });
    }
    return cues;
  }

  function parseVtt(text) {
    const cues = [];
    const stripped = text.replace(/\r/g, '').replace(/^WEBVTT.*\n/, '');
    const blocks = stripped.split(/\n\n+/);
    for (const block of blocks) {
      const lines = block.split('\n').filter(Boolean);
      const timingIdx = lines.findIndex(l => l.includes('-->'));
      if (timingIdx === -1) continue;
      const timing = lines[timingIdx].split(/\s+/);
      const start = parseTimestamp(timing[0]);
      const end = parseTimestamp(timing[2]);
      if (start === null || end === null) continue;
      const body = lines.slice(timingIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim();
      if (body) cues.push({ start, end, text: body });
    }
    return cues;
  }

  // ========================================
  // Playback Controls
  // ========================================

  function togglePlayPause() {
    if (!state.player) return;
    if (state.isPlaying) {
      state.player.pauseVideo();
    } else {
      state.player.playVideo();
    }
  }

  function skip(seconds) {
    if (!state.player) return;
    const time = state.player.getCurrentTime();
    state.player.seekTo(Math.max(0, time + seconds), true);
  }

  function setSpeed(speed) {
    speed = Math.round(speed * 100) / 100;
    speed = Math.max(0.25, Math.min(2, speed));
    state.speed = speed;
    els.speedSlider.value = speed;
    els.speedValue.textContent = `${speed.toFixed(2)}×`;

    // Update slider fill
    const percent = ((speed - 0.25) / (2 - 0.25)) * 100;
    els.speedSlider.style.setProperty('--speed-percent', `${percent}%`);

    if (state.player) {
      state.player.setPlaybackRate(speed);
    }
  }

  // ========================================
  // Segments
  // ========================================

  function updateMarkButtonUI() {
    if (state.pendingSegmentStart !== null) {
      els.markSegmentBtn.classList.add('pending');
      els.markSegmentLabel.textContent = '🏁 Mark Segment End';
      els.markPendingLabel.classList.remove('hidden');
      els.markPendingLabel.textContent = `Start: ${formatTimePrecise(state.pendingSegmentStart)}`;
      els.cancelMarkBtn.classList.remove('hidden');
    } else {
      els.markSegmentBtn.classList.remove('pending');
      els.markSegmentLabel.textContent = '📍 Mark Segment Start';
      els.markPendingLabel.classList.add('hidden');
      els.markPendingLabel.textContent = '';
      els.cancelMarkBtn.classList.add('hidden');
    }
  }

  function markSegment() {
    if (!state.player) {
      showToast('Load a video first!', 'warning');
      return;
    }

    const now = state.player.getCurrentTime();

    if (state.pendingSegmentStart === null) {
      state.pendingSegmentStart = now;
      updateMarkButtonUI();
      showToast(`Start marked at ${formatTimePrecise(now)}. Click again to set end.`, 'info');
      return;
    }

    const start = state.pendingSegmentStart;
    const end = now;

    if (end <= start) {
      showToast('End must be after start. Keep playing, then click again.', 'warning');
      return;
    }

    if (state.duration && end > state.duration) {
      showToast('End time exceeds video duration', 'error');
      return;
    }

    const color = SEGMENT_COLORS[state.segments.length % SEGMENT_COLORS.length];
    state.segments.push({
      name: `Segment ${state.segments.length + 1}`,
      start,
      end,
      color,
    });

    state.pendingSegmentStart = null;
    updateMarkButtonUI();
    saveSegmentsToStorage();
    renderTimelineSegments();
    renderSegmentList();
    showToast(`Segment added: ${formatTimePrecise(start)} → ${formatTimePrecise(end)}`, 'success');
    playSegment(state.segments.length - 1);
  }

  function cancelPendingSegment() {
    if (state.pendingSegmentStart === null) return;
    state.pendingSegmentStart = null;
    updateMarkButtonUI();
    showToast('Segment mark cancelled', 'warning');
  }

  function deleteSegment(index) {
    if (state.loopingSegmentIndex === index) {
      stopSegmentLoop();
    }
    if (state.recordingSegmentIndex === index) stopRecording();
    delete state.recordings[index];
    const rekeyed = {};
    for (const k in state.recordings) {
      const ki = parseInt(k);
      if (ki > index) rekeyed[ki - 1] = state.recordings[k];
      else rekeyed[ki] = state.recordings[k];
    }
    state.recordings = rekeyed;
    if (state.recordingSegmentIndex > index) state.recordingSegmentIndex--;
    state.segments.splice(index, 1);
    saveSegmentsToStorage();
    renderTimelineSegments();
    renderSegmentList();
    showToast('Segment deleted', 'warning');
  }

  function playSegment(index) {
    const seg = state.segments[index];
    if (!seg || !state.player) return;
    state.player.seekTo(seg.start, true);
    if (!state.isPlaying) state.player.playVideo();
  }

  function startSegmentLoop(index, count = 0) {
    // Stop any existing loops
    stopSegmentLoop();

    state.loopingSegmentIndex = index;
    state.loopCount = count;
    state.loopCurrent = 0;

    const seg = state.segments[index];
    state.player.seekTo(seg.start, true);
    if (!state.isPlaying) state.player.playVideo();

    renderSegmentList();
    showToast(
      count > 0 ? `Looping segment ${count} times` : 'Looping segment (infinite)',
      'success'
    );
  }

  function stopSegmentLoop() {
    state.loopingSegmentIndex = -1;
    state.loopCount = 0;
    state.loopCurrent = 0;
    renderSegmentList();
  }

  // --- Voice Recording ---

  function startRecording(segmentIndex) {
    if (state.recordingSegmentIndex >= 0) {
      stopRecording();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Microphone not available (requires HTTPS)', 'error');
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      mediaStream = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : undefined;
      mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});
      recordingChunks = [];
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordingChunks.push(e.data); };
      mediaRecorder.onstop = () => finalizeRecording(segmentIndex);
      mediaRecorder.start();
      state.recordingSegmentIndex = segmentIndex;
      renderSegmentList();
      showToast('Recording…', 'info');
    }).catch(() => {
      showToast('Microphone access denied', 'error');
    });
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop();
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach(t => t.stop());
      mediaStream = null;
    }
  }

  function finalizeRecording(segmentIndex) {
    const blob = new Blob(recordingChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
    state.recordings[segmentIndex] = blob;
    recordingChunks = [];
    mediaRecorder = null;
    state.recordingSegmentIndex = -1;
    renderSegmentList();
    showToast('Recording saved', 'success');
  }

  function playRecording(segmentIndex) {
    if (recordingAudio) {
      recordingAudio.pause();
      recordingAudio = null;
    }
    const blob = state.recordings[segmentIndex];
    if (!blob) { showToast('No recording for this segment', 'warning'); return; }
    const url = URL.createObjectURL(blob);
    recordingAudio = new Audio(url);
    recordingAudio.onended = () => { URL.revokeObjectURL(url); recordingAudio = null; };
    recordingAudio.play();
  }

  function jumpToSegment(direction) {
    if (!state.player || state.segments.length === 0) return;
    const time = state.player.getCurrentTime();

    // Sort segments by start time
    const sorted = state.segments.map((s, i) => ({ ...s, idx: i })).sort((a, b) => a.start - b.start);

    if (direction === 'next') {
      const next = sorted.find(s => s.start > time + 0.5);
      if (next) {
        state.player.seekTo(next.start, true);
        if (!state.isPlaying) state.player.playVideo();
      }
    } else {
      const prev = sorted.filter(s => s.start < time - 0.5).pop();
      if (prev) {
        state.player.seekTo(prev.start, true);
        if (!state.isPlaying) state.player.playVideo();
      }
    }
  }

  // ========================================
  // Rendering
  // ========================================

  function renderTimelineSegments() {
    // Remove existing segment bars
    $$('.timeline-segment').forEach(el => el.remove());

    if (!state.duration) return;

    state.segments.forEach((seg, i) => {
      const el = document.createElement('div');
      el.className = 'timeline-segment';
      el.style.left = `${(seg.start / state.duration) * 100}%`;
      el.style.width = `${((seg.end - seg.start) / state.duration) * 100}%`;
      el.style.backgroundColor = seg.color;
      el.style.color = seg.color;
      el.title = `${seg.name} (${formatTimePrecise(seg.start)} — ${formatTimePrecise(seg.end)})`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        playSegment(i);
      });
      els.timeline.appendChild(el);
    });
  }

  function renderSegmentList() {
    // Clear non-empty indicator
    const items = els.segmentList.querySelectorAll('.segment-item');
    items.forEach(el => el.remove());

    if (state.segments.length === 0) {
      els.segmentEmpty.classList.remove('hidden');
      return;
    }

    els.segmentEmpty.classList.add('hidden');

    state.segments.forEach((seg, i) => {
      const el = document.createElement('div');
      el.className = 'segment-item';
      if (i === state.activeSegmentIndex) el.classList.add('active');
      if (i === state.loopingSegmentIndex) el.classList.add('looping');
      if (i === state.recordingSegmentIndex) el.classList.add('recording');

      const isRec = i === state.recordingSegmentIndex;
      const hasRec = !!state.recordings[i];
      el.innerHTML = `
        <div class="segment-color" style="background:${seg.color}"></div>
        <div class="segment-info">
          <input class="segment-name" value="${escapeHtml(seg.name)}" data-index="${i}" maxlength="50">
          <div class="segment-time">
            <input class="segment-time-input" data-field="start" data-index="${i}" value="${formatTimePrecise(seg.start)}" aria-label="Segment start time">
            <span class="segment-time-sep">→</span>
            <input class="segment-time-input" data-field="end" data-index="${i}" value="${formatTimePrecise(seg.end)}" aria-label="Segment end time">
            <span class="segment-time-dur">· ${formatDuration(seg.end - seg.start)}</span>
          </div>
        </div>
        <div class="segment-actions">
          <button class="btn btn-icon btn-secondary" data-action="play" data-index="${i}" data-tooltip="Play">▶</button>
          <button class="btn btn-icon ${i === state.loopingSegmentIndex ? 'btn-primary' : 'btn-secondary'}" data-action="loop" data-index="${i}" data-tooltip="Loop">🔁</button>
          <button class="btn btn-icon btn-rec ${isRec ? 'recording' : 'btn-secondary'}" data-action="record" data-index="${i}" data-tooltip="${isRec ? 'Stop' : 'Record'}">${isRec ? '⏹' : '🎙'}</button>
          <button class="btn btn-icon ${hasRec ? 'btn-secondary' : 'btn-disabled'}" data-action="play-recording" data-index="${i}" data-tooltip="Play Recording" ${hasRec ? '' : 'disabled'}>🔊</button>
          <button class="btn btn-icon btn-secondary" data-action="delete" data-index="${i}" data-tooltip="Delete" style="color:var(--color-danger)">✕</button>
        </div>
      `;

      // Click on segment item to play
      el.addEventListener('click', (e) => {
        if (
          e.target.closest('.segment-actions') ||
          e.target.closest('.segment-name') ||
          e.target.closest('.segment-time')
        ) return;
        playSegment(i);
      });

      els.segmentList.appendChild(el);
    });

    // Bind segment name edit
    els.segmentList.querySelectorAll('.segment-name').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = parseInt(e.target.dataset.index);
        state.segments[idx].name = e.target.value;
        saveSegmentsToStorage();
        renderTimelineSegments();
      });
    });

    // Bind segment time edit (start/end)
    els.segmentList.querySelectorAll('.segment-time-input').forEach(input => {
      input.addEventListener('change', (e) => {
        const idx = parseInt(e.target.dataset.index);
        const field = e.target.dataset.field; // 'start' | 'end'
        const seg = state.segments[idx];
        if (!seg) return;
        const parsed = parseTimeInput(e.target.value.trim());
        if (parsed === null || parsed < 0) {
          showToast('Invalid time format. Use M:SS.ss or H:MM:SS.ss', 'error');
          e.target.value = formatTimePrecise(seg[field]);
          return;
        }
        if (state.duration && parsed > state.duration) {
          showToast('Time exceeds video duration', 'error');
          e.target.value = formatTimePrecise(seg[field]);
          return;
        }
        const otherStart = field === 'start' ? parsed : seg.start;
        const otherEnd = field === 'end' ? parsed : seg.end;
        if (otherStart >= otherEnd) {
          showToast('Start must be before end', 'error');
          e.target.value = formatTimePrecise(seg[field]);
          return;
        }
        seg[field] = parsed;
        if (state.loopingSegmentIndex === idx) stopSegmentLoop();
        saveSegmentsToStorage();
        renderTimelineSegments();
        renderSegmentList();
      });
    });

    // Bind action buttons
    els.segmentList.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.dataset.action;
        const idx = parseInt(btn.dataset.index);
        switch (action) {
          case 'play':
            playSegment(idx);
            break;
          case 'loop':
            if (state.loopingSegmentIndex === idx) {
              stopSegmentLoop();
            } else {
              // Prompt for loop count
              const countStr = prompt('How many times to loop? (0 or empty = infinite)', '0');
              const count = parseInt(countStr) || 0;
              startSegmentLoop(idx, count);
            }
            break;
          case 'delete':
            deleteSegment(idx);
            break;
          case 'record':
            if (state.recordingSegmentIndex === idx) stopRecording();
            else startRecording(idx);
            break;
          case 'play-recording':
            playRecording(idx);
            break;
        }
      });
    });
  }

  // ========================================
  // Storage
  // ========================================

  function saveSegmentsToStorage() {
    if (!state.videoId) return;
    localStorage.setItem(`engloop_segments_${state.videoId}`, JSON.stringify(state.segments));
  }

  function loadSegmentsFromStorage() {
    if (!state.videoId) return;
    const data = localStorage.getItem(`engloop_segments_${state.videoId}`);
    if (data) {
      try {
        state.segments = JSON.parse(data);
      } catch (e) {
        state.segments = [];
      }
    } else {
      state.segments = [];
    }
    state.loopingSegmentIndex = -1;
    state.activeSegmentIndex = -1;
  }

  function exportSegmentsToJSON() {
    return JSON.stringify(state.segments, null, 2);
  }

  function exportSegmentsToFile() {
    if (!state.segments.length) {
      showToast('No segments to export', 'warning');
      return;
    }
    const blob = new Blob([exportSegmentsToJSON()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `engloop-segments-${state.videoId || 'unknown'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Segments exported to file', 'success');
  }

  function exportSegmentsToClipboard() {
    if (!state.segments.length) {
      showToast('No segments to export', 'warning');
      return;
    }
    navigator.clipboard.writeText(exportSegmentsToJSON()).then(() => {
      showToast('Segments copied to clipboard', 'success');
    }, () => {
      showToast('Failed to copy to clipboard', 'error');
    });
  }

  function importSegmentsFromJSON(json) {
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch {
      showToast('Invalid JSON', 'error');
      return;
    }
    if (!Array.isArray(parsed)) {
      showToast('Invalid format: expected an array of segments', 'error');
      return;
    }
    const valid = parsed.every(s =>
      typeof s.start === 'number' && typeof s.end === 'number' && s.end > s.start
    );
    if (!valid) {
      showToast('Invalid segments: each must have numeric start/end with end > start', 'error');
      return;
    }
    parsed.forEach((s, i) => {
      if (!s.name) s.name = `Segment ${state.segments.length + i + 1}`;
      if (!s.color) s.color = SEGMENT_COLORS[(state.segments.length + i) % SEGMENT_COLORS.length];
    });
    state.segments.push(...parsed);
    saveSegmentsToStorage();
    renderTimelineSegments();
    renderSegmentList();
    showToast(`Imported ${parsed.length} segment(s)`, 'success');
  }

  function importSegmentsFromFile(file) {
    const reader = new FileReader();
    reader.onload = () => importSegmentsFromJSON(reader.result);
    reader.readAsText(file);
  }

  // ========================================
  // Utilities
  // ========================================

  function formatTime(seconds) {
    if (isNaN(seconds) || seconds < 0) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function formatDuration(seconds) {
    if (seconds < 60) return `${seconds.toFixed(2)}s`;
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}m ${s.toFixed(2)}s`;
  }

  // Like formatTime but keeps 2 decimal places on the seconds (centiseconds).
  function formatTimePrecise(seconds) {
    if (isNaN(seconds) || seconds < 0) return '0:00.00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds - h * 3600 - m * 60;
    const sStr = s.toFixed(2).padStart(5, '0'); // "SS.ss"
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${sStr}`;
    }
    return `${m}:${sStr}`;
  }

  function parseTimeInput(str) {
    if (!str) return null;
    const parts = str.split(':').map(Number);
    if (parts.some(isNaN)) return null;

    if (parts.length === 3) {
      return parts[0] * 3600 + parts[1] * 60 + parts[2];
    } else if (parts.length === 2) {
      return parts[0] * 60 + parts[1];
    } else if (parts.length === 1) {
      return parts[0];
    }
    return null;
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    els.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateX(40px)';
      toast.style.transition = 'all 0.3s ease-in';
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  }

  // ========================================
  // Event Listeners
  // ========================================

  // Subtitle panel — restore + persist open/closed preference
  els.subtitleDetails.open = localStorage.getItem('engloop_subtitleOpen') !== '0';
  els.subtitleDetails.addEventListener('toggle', () => {
    localStorage.setItem('engloop_subtitleOpen', els.subtitleDetails.open ? '1' : '0');
  });

  els.fetchSubBtn.addEventListener('click', fetchYouTubeSubtitles);
  els.subFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleSubFile(file);
    e.target.value = '';
  });
  els.clearSubBtn.addEventListener('click', clearSubtitles);

  // Load video
  els.loadBtn.addEventListener('click', loadVideo);
  els.urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadVideo();
  });

  // Playback
  els.playPauseBtn.addEventListener('click', togglePlayPause);
  els.skipBackBtn.addEventListener('click', () => skip(-5));
  els.skipForwardBtn.addEventListener('click', () => skip(5));
  els.prevSegmentBtn.addEventListener('click', () => jumpToSegment('prev'));
  els.nextSegmentBtn.addEventListener('click', () => jumpToSegment('next'));

  // Speed slider
  els.speedSlider.addEventListener('input', (e) => {
    setSpeed(parseFloat(e.target.value));
  });

  // Speed markers (click to set speed)
  $$('.speed-markers span').forEach(marker => {
    marker.addEventListener('click', () => {
      setSpeed(parseFloat(marker.dataset.speed));
    });
  });

  // Segment creation
  els.markSegmentBtn.addEventListener('click', markSegment);
  els.cancelMarkBtn.addEventListener('click', cancelPendingSegment);
  // Segment menu dropdown
  els.segmentMenuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    els.segmentMenu.classList.toggle('hidden');
  });
  document.addEventListener('click', () => els.segmentMenu.classList.add('hidden'));
  els.segmentMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    els.segmentMenu.classList.add('hidden');
  });
  els.importSegmentsFileBtn.addEventListener('click', () => els.importSegmentsFile.click());
  els.importSegmentsClipBtn.addEventListener('click', () => {
    navigator.clipboard.readText().then(
      text => importSegmentsFromJSON(text),
      () => showToast('Failed to read clipboard', 'error')
    );
  });
  els.importSegmentsFile.addEventListener('change', (e) => {
    if (e.target.files[0]) importSegmentsFromFile(e.target.files[0]);
    e.target.value = '';
  });
  els.exportSegmentsFileBtn.addEventListener('click', exportSegmentsToFile);
  els.exportSegmentsClipBtn.addEventListener('click', exportSegmentsToClipboard);

  // Timeline click to seek
  els.timeline.addEventListener('click', (e) => {
    if (!state.player || !state.duration) return;
    const rect = els.timeline.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    const time = fraction * state.duration;
    state.player.seekTo(time, true);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    // Don't trigger shortcuts when typing in inputs
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    switch (e.key) {
      case ' ':
        e.preventDefault();
        togglePlayPause();
        break;
      case '[':
        e.preventDefault();
        setSpeed(state.speed - 0.25);
        break;
      case ']':
        e.preventDefault();
        setSpeed(state.speed + 0.25);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        skip(-5);
        break;
      case 'ArrowRight':
        e.preventDefault();
        skip(5);
        break;
      case 'Escape':
        e.preventDefault();
        if (state.recordingSegmentIndex >= 0) stopRecording();
        else if (state.loopingSegmentIndex >= 0) stopSegmentLoop();
        else if (state.pendingSegmentStart !== null) cancelPendingSegment();
        break;
      case 'r':
        e.preventDefault();
        if (state.activeSegmentIndex >= 0) {
          if (state.recordingSegmentIndex === state.activeSegmentIndex) stopRecording();
          else startRecording(state.activeSegmentIndex);
        }
        break;
      case 'p':
        e.preventDefault();
        if (state.activeSegmentIndex >= 0 && state.recordings[state.activeSegmentIndex]) {
          playRecording(state.activeSegmentIndex);
        }
        break;
    }
  });

  // Initialize speed display
  setSpeed(1);

  // --- Column resize via custom handle ---
  (function initResizeHandle() {
    const handle = document.getElementById('resizeHandle');
    const main = document.querySelector('.video-row-main');
    const row = document.querySelector('.video-row');
    if (!handle || !main || !row) return;

    let dragging = false;

    function onMove(clientX) {
      const rowRect = row.getBoundingClientRect();
      const cs = getComputedStyle(row);
      const padLeft = parseFloat(cs.paddingLeft) || 0;
      const padRight = parseFloat(cs.paddingRight) || 0;
      const gap = parseFloat(cs.columnGap || cs.gap) || 16;
      const handleW = handle.getBoundingClientRect().width;

      const rowInner = rowRect.width - padLeft - padRight;
      const minLeft = 360;
      const minRight = 240;
      const maxLeft = rowInner - handleW - gap * 2 - minRight;

      let newWidth = clientX - rowRect.left - padLeft;
      newWidth = Math.max(minLeft, Math.min(maxLeft, newWidth));
      main.style.width = `${newWidth}px`;
    }

    handle.addEventListener('mousedown', (e) => {
      dragging = true;
      handle.classList.add('dragging');
      document.body.style.cursor = 'ew-resize';
      document.body.style.userSelect = 'none';
      e.preventDefault();
    });
    handle.addEventListener('touchstart', (e) => {
      dragging = true;
      handle.classList.add('dragging');
    }, { passive: true });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      onMove(e.clientX);
    });
    document.addEventListener('touchmove', (e) => {
      if (!dragging || !e.touches[0]) return;
      onMove(e.touches[0].clientX);
    }, { passive: true });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }
    document.addEventListener('mouseup', endDrag);
    document.addEventListener('touchend', endDrag);
    document.addEventListener('touchcancel', endDrag);
  })();

  // --- Sync segments-section height to player section ---
  (function initSegmentsHeightSync() {
    const playerSection = document.querySelector('.player-section');
    const segmentsSection = document.querySelector('.segments-section');
    if (!playerSection || !segmentsSection || !window.ResizeObserver) return;
    const ro = new ResizeObserver(entries => {
      segmentsSection.style.maxHeight = entries[0].borderBoxSize
        ? entries[0].borderBoxSize[0].blockSize + 'px'
        : playerSection.getBoundingClientRect().height + 'px';
    });
    ro.observe(playerSection);
  })();

})();
