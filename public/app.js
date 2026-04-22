import { buildOrderedItemIds, getReadyTranslationItemIds } from "./session-order.js";

const MIN_SAMPLE_DURATION_SECONDS = 15;
const MAX_SAMPLE_DURATION_SECONDS = 30;

const state = {
  supportedLanguages: [],
  capabilities: {
    canTranscribe: false,
    canTranslate: false,
    canCloneVoice: false,
    canSynthesize: false,
  },
  defaults: {
    sourceLanguage: "en",
    targetLanguage: "es",
  },
  models: {},
  voiceProfile: null,
  stream: null,
  micReady: false,
  sampleRecorder: null,
  sampleStopPromise: null,
  sampleResolveStop: null,
  sampleRejectStop: null,
  sampleChunks: [],
  sampleBlob: null,
  sampleDurationSeconds: 0,
  sampleTimerId: null,
  sampleStartedAt: 0,
  peerConnection: null,
  dataChannel: null,
  playbackQueue: [],
  playing: false,
  sessionActive: false,
  orderedItemIds: [],
  transcriptItems: new Map(),
  translationItems: new Map(),
  translateQueue: [],
  processingTranslation: false,
};

const appStatusEl = document.getElementById("app-status");
const runtimeCapabilitiesEl = document.getElementById("runtime-capabilities");
const modelMetaEl = document.getElementById("model-meta");
const flowModeEl = document.getElementById("flow-mode");
const voiceProfileMetaEl = document.getElementById("voice-profile-meta");
const prepReadinessEl = document.getElementById("prep-readiness");
const sampleProgressFillEl = document.getElementById("sample-progress-fill");
const sampleProgressLabelEl = document.getElementById("sample-progress-label");
const sessionPairPreviewEl = document.getElementById("session-pair-preview");
const sessionTelemetryEl = document.getElementById("session-telemetry");
const sourceLanguageEl = document.getElementById("source-language");
const targetLanguageEl = document.getElementById("target-language");
const sessionStatusEl = document.getElementById("session-status");
const liveMessageEl = document.getElementById("live-message");
const transcriptLabelEl = document.getElementById("transcript-label");
const translationLabelEl = document.getElementById("translation-label");
const transcriptCountEl = document.getElementById("transcript-count");
const translationCountEl = document.getElementById("translation-count");
const transcriptEl = document.getElementById("transcript");
const transcriptPartialEl = document.getElementById("transcript-partial");
const translationEl = document.getElementById("translation");
const translationStatusEl = document.getElementById("translation-status");
const playbackIndicatorEl = document.getElementById("playback-indicator");
const voicePlaybackEl = document.getElementById("voice-playback");
const voicePriorityNoteEl = document.getElementById("voice-priority-note");
const voiceStatusEl = document.getElementById("voice-status");
const speakerNameEl = document.getElementById("speaker-name");
const sampleMetaEl = document.getElementById("sample-meta");
const enrollMessageEl = document.getElementById("enroll-message");
const enrollRequirementsEl = document.getElementById("enroll-requirements");
const playerEl = document.getElementById("player");

const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const recordStartBtn = document.getElementById("record-start-btn");
const recordStopBtn = document.getElementById("record-stop-btn");
const enrollBtn = document.getElementById("enroll-btn");
const deleteVoiceBtn = document.getElementById("delete-voice-btn");

function setMessage(target, text, isError = false) {
  target.textContent = text;
  if (target) {
    target.dataset.tone = isError ? "error" : "default";
  }
}

function setBadgeState(target, text, tone = "default") {
  if (!target) {
    return;
  }

  target.textContent = text;
  target.classList.remove("muted", "live");

  if (tone === "muted" || tone === "live") {
    target.classList.add(tone);
  }
}

function formatCount(label, count) {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

function getFinalTranscriptCount() {
  return Array.from(state.transcriptItems.values()).filter((item) => item?.final).length;
}

function updateSessionTelemetry() {
  if (!sessionTelemetryEl) {
    return;
  }

  const transcriptCount = getFinalTranscriptCount();
  const translationCount = state.translationItems.size;
  const playbackCount = state.playbackQueue.length + (state.playing ? 1 : 0);
  const micState = state.micReady ? "mic-armed" : "mic-idle";
  const sessionState = state.sessionActive ? "session-live" : "session-idle";

  sessionTelemetryEl.textContent =
    `${micState} | ${sessionState} | transcripts:${transcriptCount} | translations:${translationCount} | playback:${playbackCount}`;
}

function updatePlaybackIndicator() {
  document.body.dataset.playbackState = state.playing ? "playing" : "idle";

  if (playbackIndicatorEl) {
    playbackIndicatorEl.setAttribute("data-state", state.playing ? "playing" : "idle");
  }
}

function updateRuntimeMeta() {
  if (runtimeCapabilitiesEl) {
    const capabilityEntries = [
      { key: "canTranscribe", label: "Transcribe" },
      { key: "canTranslate", label: "Translate" },
      { key: "canCloneVoice", label: "Clone Voice" },
      { key: "canSynthesize", label: "Speak Back" },
    ];

    runtimeCapabilitiesEl.innerHTML = capabilityEntries
      .map(({ key, label }) => {
        const enabled = Boolean(state.capabilities[key]);
        const stateClass = enabled ? "" : " off";
        const stateLabel = enabled ? "ready" : "offline";
        return `<span class="capability-chip${stateClass}">${label}: ${stateLabel}</span>`;
      })
      .join("");
  }

  if (modelMetaEl) {
    const modelBits = [];
    const models = state.models || {};

    if (models.transcription) {
      modelBits.push(`transcribe ${models.transcription}`);
    }

    if (models.translation) {
      modelBits.push(`translate ${models.translation}`);
    }

    if (models.tts) {
      modelBits.push(`tts ${models.tts}`);
    }

    modelMetaEl.textContent = modelBits.length
      ? modelBits.join(" / ")
      : "Model details will appear when runtime status loads.";
  }
}

function updateSessionPairPreview() {
  if (!sessionPairPreviewEl || !flowModeEl) {
    return;
  }

  const { sourceLanguage, targetLanguage } = getSelectedLanguages();
  const hasPair = hasDistinctLanguages();

  sessionPairPreviewEl.textContent = hasPair
    ? `${getLanguageLabel(sourceLanguage)} -> ${getLanguageLabel(targetLanguage)}`
    : "Choose a source and target language.";

  if (!hasPair) {
    flowModeEl.textContent = "Voice-first mode is preferred when playback is available.";
    return;
  }

  if (hasVoiceProfile() && state.capabilities.canSynthesize && voicePlaybackEl.checked) {
    flowModeEl.textContent = "Cloned-voice return is armed for this lane.";
    return;
  }

  if (hasVoiceProfile()) {
    flowModeEl.textContent = "Voice profile is present, but this lane is currently text-first.";
    return;
  }

  flowModeEl.textContent = "Text-first lane. Add a voice profile to preserve speaker identity on playback.";
}

function updateVoiceProfileMeta() {
  if (!voiceProfileMetaEl) {
    return;
  }

  if (!hasVoiceProfile()) {
    voiceProfileMetaEl.textContent = state.capabilities.canCloneVoice
      ? "No saved local voice yet. Record a sample and enroll it before running the ideal playback path."
      : "Voice cloning is unavailable until ElevenLabs credentials are configured.";
    return;
  }

  const updatedAt = state.voiceProfile?.updatedAt
    ? new Date(state.voiceProfile.updatedAt).toLocaleString()
    : "recently";
  voiceProfileMetaEl.textContent = `${state.voiceProfile.speakerName || "Voice profile"} is ready. Last updated ${updatedAt}.`;
}

function updateSampleProgress() {
  const seconds = state.sampleDurationSeconds || 0;
  const progress = Math.min(seconds / MAX_SAMPLE_DURATION_SECONDS, 1);

  if (sampleProgressFillEl) {
    sampleProgressFillEl.style.width = `${Math.max(progress * 100, 0)}%`;
  }

  if (!sampleProgressLabelEl) {
    return;
  }

  if (!seconds) {
    sampleProgressLabelEl.textContent = "0% of the recommended range";
    return;
  }

  if (state.sampleRecorder) {
    sampleProgressLabelEl.textContent = `${Math.round(progress * 100)}% recorded`;
    return;
  }

  if (hasValidSample()) {
    sampleProgressLabelEl.textContent = "Validated for voice enrollment";
    return;
  }

  if (seconds < MIN_SAMPLE_DURATION_SECONDS) {
    sampleProgressLabelEl.textContent = `${seconds.toFixed(1)}s captured, keep going`;
    return;
  }

  sampleProgressLabelEl.textContent = `${seconds.toFixed(1)}s captured`;
}

function getSelectedLanguages() {
  return {
    sourceLanguage: sourceLanguageEl.value,
    targetLanguage: targetLanguageEl.value,
  };
}

function getLanguageLabel(code) {
  return state.supportedLanguages.find((language) => language.code === code)?.label || code;
}

function hasDistinctLanguages() {
  const { sourceLanguage, targetLanguage } = getSelectedLanguages();
  return Boolean(sourceLanguage && targetLanguage && sourceLanguage !== targetLanguage);
}

function canRunTranslationFlow() {
  return hasDistinctLanguages() && state.capabilities.canTranscribe && state.capabilities.canTranslate;
}

function hasValidSample() {
  return Boolean(
    state.sampleBlob &&
      state.sampleDurationSeconds >= MIN_SAMPLE_DURATION_SECONDS &&
      state.sampleDurationSeconds <= MAX_SAMPLE_DURATION_SECONDS
  );
}

function hasVoiceProfile() {
  return Boolean(state.voiceProfile?.hasVoice);
}

function resetPlaybackQueue() {
  state.playbackQueue.forEach((url) => URL.revokeObjectURL(url));
  state.playbackQueue = [];
  state.playing = false;
  playerEl.pause();
  playerEl.removeAttribute("src");
  playerEl.load();
  updatePlaybackIndicator();
  updateSessionTelemetry();
}

function resetLiveOutput() {
  transcriptEl.textContent = "Waiting for speech...";
  transcriptPartialEl.textContent = "Live partials appear here.";
  translationEl.textContent = "Translation will appear here...";
  translationStatusEl.textContent = "Finalized segments translate automatically.";
  state.orderedItemIds = [];
  state.transcriptItems = new Map();
  state.translationItems = new Map();
  state.translateQueue = [];
  state.processingTranslation = false;
  resetPlaybackQueue();
  renderTranscript();
  renderTranslation();
  updateSessionTelemetry();
}

function updateOutputLabels() {
  const { sourceLanguage, targetLanguage } = getSelectedLanguages();
  transcriptLabelEl.textContent = sourceLanguage
    ? `${getLanguageLabel(sourceLanguage)} transcript`
    : "Source transcript";
  translationLabelEl.textContent = targetLanguage
    ? `${getLanguageLabel(targetLanguage)} translation`
    : "Target translation";
  updateSessionPairPreview();
}

function updateVoiceBadge() {
  if (!state.capabilities.canCloneVoice && !state.voiceProfile?.hasVoice) {
    setBadgeState(voiceStatusEl, "Voice tools unavailable", "muted");
    updateVoiceProfileMeta();
    return;
  }

  if (state.voiceProfile?.hasVoice) {
    setBadgeState(voiceStatusEl, `Voice ready: ${state.voiceProfile.speakerName || "profile"}`);
    updateVoiceProfileMeta();
    return;
  }

  setBadgeState(voiceStatusEl, "No voice profile", "muted");
  updateVoiceProfileMeta();
}

function updateAppStatus() {
  if (!state.capabilities.canTranscribe || !state.capabilities.canTranslate) {
    setMessage(
      appStatusEl,
      "Add OPENAI_API_KEY to enable live transcription and translation.",
      true
    );
    return;
  }

  if (!state.capabilities.canCloneVoice || !state.capabilities.canSynthesize) {
    setMessage(
      appStatusEl,
      "Translation is ready. Add ELEVENLABS_API_KEY for voice cloning and playback."
    );
    return;
  }

  setMessage(
    appStatusEl,
    "Runtime ready. Create a voice, then start live translation."
  );
}

function updateSampleMeta() {
  if (state.sampleRecorder) {
    sampleMetaEl.textContent = `Recording sample... ${state.sampleDurationSeconds.toFixed(1)}s`;
    updateSampleProgress();
    return;
  }

  if (!state.sampleBlob) {
    sampleMetaEl.textContent = "No recording yet. Aim for 15-30 seconds.";
    updateSampleProgress();
    return;
  }

  if (hasValidSample()) {
    sampleMetaEl.textContent = `Sample ready: ${state.sampleDurationSeconds.toFixed(1)}s. This clip is valid for enrollment.`;
    updateSampleProgress();
    return;
  }

  sampleMetaEl.textContent = `Sample ready: ${state.sampleDurationSeconds.toFixed(1)}s. Record 15-30 seconds before enrolling.`;
  updateSampleProgress();
}

function updateEnrollRequirements() {
  if (!enrollRequirementsEl) {
    return;
  }

  const missing = [];

  if (!state.capabilities.canCloneVoice) {
    missing.push("set ELEVENLABS_API_KEY in .env");
  }

  if (!speakerNameEl.value.trim()) {
    missing.push("enter a profile name");
  }

  if (!hasValidSample()) {
    missing.push("record a 15-30 second sample");
  }

  enrollRequirementsEl.textContent = missing.length
    ? `Create voice profile is disabled until you ${missing.join(", ")}.`
    : "Ready to create the voice profile.";
}

function syncControls() {
  const languagesReady = hasDistinctLanguages();
  const canTranslate = canRunTranslationFlow();
  const canStart = canTranslate && !state.sessionActive;
  const canUseVoicePlayback = Boolean(hasVoiceProfile() && state.capabilities.canSynthesize);

  startBtn.disabled = !canStart;
  stopBtn.disabled = !state.sessionActive;

  sourceLanguageEl.disabled = state.sessionActive;
  targetLanguageEl.disabled = state.sessionActive;

  recordStartBtn.disabled = Boolean(state.sampleRecorder);
  recordStopBtn.disabled = !state.sampleRecorder;
  enrollBtn.disabled = !state.capabilities.canCloneVoice || !speakerNameEl.value.trim() || !hasValidSample();
  deleteVoiceBtn.disabled = !state.voiceProfile?.hasVoice;

  voicePlaybackEl.disabled = !canUseVoicePlayback;
  if (!canUseVoicePlayback) {
    voicePlaybackEl.checked = false;
  }

  updateVoiceBadge();
  updateSampleMeta();
  updateEnrollRequirements();
  updateOutputLabels();
  updateRuntimeMeta();
  updateSessionTelemetry();

  if (prepReadinessEl) {
    if (hasVoiceProfile()) {
      setBadgeState(prepReadinessEl, "Voice ready");
    } else if (hasValidSample()) {
      setBadgeState(prepReadinessEl, "Ready to enroll");
    } else if (state.sampleRecorder) {
      setBadgeState(prepReadinessEl, "Recording", "live");
    } else {
      setBadgeState(prepReadinessEl, "Sample missing", "muted");
    }
  }

  document.body.dataset.sessionState = state.sessionActive ? "live" : state.micReady ? "armed" : "idle";

  if (state.sessionActive) {
    setBadgeState(sessionStatusEl, "Live", "live");
  } else if (canTranslate) {
    setBadgeState(sessionStatusEl, "Ready");
  } else {
    setBadgeState(sessionStatusEl, "Setup required", "muted");
  }

  if (!languagesReady) {
    setMessage(liveMessageEl, "Choose different source and target languages.");
  } else if (!state.capabilities.canTranscribe || !state.capabilities.canTranslate) {
    setMessage(liveMessageEl, "Translation is disabled until OPENAI_API_KEY is set.", true);
  } else if (!hasVoiceProfile()) {
    setMessage(liveMessageEl, "Text mode works now. Add a voice profile for playback.");
  } else if (!state.sessionActive) {
    setMessage(liveMessageEl, "Language pair ready. Start translation.");
  }

  if (!state.capabilities.canCloneVoice) {
    voicePriorityNoteEl.textContent = "Voice cloning is unavailable until ELEVENLABS_API_KEY is set.";
  } else if (!hasVoiceProfile()) {
    voicePriorityNoteEl.textContent = "Create a voice profile to unlock playback.";
  } else if (!state.capabilities.canSynthesize) {
    voicePriorityNoteEl.textContent = "Voice exists, but speech playback is unavailable.";
  } else {
    voicePriorityNoteEl.textContent = "Cloned voice ready for playback.";
  }
}

function renderLanguageOptions(defaultSource, defaultTarget) {
  const placeholder = `<option value="">Select a language</option>`;
  const options = state.supportedLanguages
    .map((language) => `<option value="${language.code}">${language.label}</option>`)
    .join("");

  sourceLanguageEl.innerHTML = `${placeholder}${options}`;
  targetLanguageEl.innerHTML = `${placeholder}${options}`;

  sourceLanguageEl.value = defaultSource || "";
  targetLanguageEl.value = defaultTarget || "";
}

function playNextAudio() {
  if (state.playing || !state.playbackQueue.length) {
    updatePlaybackIndicator();
    updateSessionTelemetry();
    return;
  }

  state.playing = true;
  playerEl.src = state.playbackQueue.shift();
  updatePlaybackIndicator();
  updateSessionTelemetry();
  playerEl.play().catch(() => {
    state.playing = false;
    updatePlaybackIndicator();
    updateSessionTelemetry();
  });
}

playerEl.addEventListener("ended", () => {
  URL.revokeObjectURL(playerEl.src);
  state.playing = false;
  updatePlaybackIndicator();
  updateSessionTelemetry();
  playNextAudio();
});

playerEl.addEventListener("error", () => {
  state.playing = false;
  updatePlaybackIndicator();
  updateSessionTelemetry();
});

function ensureTranscriptItem(itemId) {
  if (!state.transcriptItems.has(itemId)) {
    state.transcriptItems.set(itemId, {
      id: itemId,
      previousItemId: null,
      partial: "",
      final: "",
      translationQueued: false,
    });
  }

  return state.transcriptItems.get(itemId);
}

function rebuildOrderedItems() {
  state.orderedItemIds = buildOrderedItemIds(state.transcriptItems);
}

function getOrderedTranscriptSegments(uptoItemId) {
  const segments = [];

  for (const itemId of state.orderedItemIds) {
    const item = state.transcriptItems.get(itemId);
    if (item?.final) {
      segments.push(item.final);
    }

    if (itemId === uptoItemId) {
      break;
    }
  }

  return segments;
}

function getOrderedTranslationSegments(beforeItemId) {
  const segments = [];

  for (const itemId of state.orderedItemIds) {
    if (itemId === beforeItemId) {
      break;
    }

    const translation = state.translationItems.get(itemId);
    if (translation) {
      segments.push(translation);
    }
  }

  return segments;
}

function renderTranslation() {
  const orderedTranslations = getOrderedTranslationSegments();
  translationEl.textContent = orderedTranslations.length
    ? orderedTranslations.join(" ")
    : "Translation will appear here...";
  if (translationCountEl) {
    translationCountEl.textContent = formatCount("segment", orderedTranslations.length);
  }
  updateSessionTelemetry();
}

function queueReadyTranslations() {
  const readyItemIds = getReadyTranslationItemIds(state.orderedItemIds, state.transcriptItems);

  for (const itemId of readyItemIds) {
    const item = state.transcriptItems.get(itemId);
    if (!item?.final) {
      continue;
    }

    item.translationQueued = true;
    state.translateQueue.push({ itemId: item.id, text: item.final });
  }

  if (readyItemIds.length) {
    translationStatusEl.textContent = "Queued for translation...";
    updateSessionTelemetry();
    void processTranslationQueue();
  }
}

function renderTranscript() {
  const finalSegments = [];
  const partialSegments = [];

  for (const itemId of state.orderedItemIds) {
    const item = state.transcriptItems.get(itemId);
    if (!item) {
      continue;
    }

    if (item.final) {
      finalSegments.push(item.final);
    } else if (item.partial) {
      partialSegments.push(item.partial);
    }
  }

  transcriptEl.textContent = finalSegments.length ? finalSegments.join(" ") : "Waiting for speech...";
  transcriptPartialEl.textContent = partialSegments.length
    ? partialSegments.join(" ")
    : "Live partials appear here.";
  if (transcriptCountEl) {
    transcriptCountEl.textContent = formatCount("segment", finalSegments.length);
  }
  updateSessionTelemetry();
}

async function processTranslationQueue() {
  if (state.processingTranslation || !state.translateQueue.length) {
    return;
  }

  state.processingTranslation = true;
  translationStatusEl.textContent = "Translating latest segment...";

  const segment = state.translateQueue.shift();
  const { sourceLanguage, targetLanguage } = getSelectedLanguages();

  try {
    const recentTranscriptSegments = getOrderedTranscriptSegments(segment.itemId);

    const response = await fetch("/api/translate-speak", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: segment.text,
        sourceLanguage,
        targetLanguage,
        recentTranscriptSegments,
        recentTranslationSegments: getOrderedTranslationSegments(segment.itemId),
        voiceEnabled: voicePlaybackEl.checked,
      }),
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Translation failed");
    }

    state.translationItems.set(segment.itemId, payload.translation);
    renderTranslation();

    if (payload.speech.generated && payload.audioBase64) {
      const bytes = Uint8Array.from(atob(payload.audioBase64), (char) => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: payload.format || "audio/mpeg" });
      state.playbackQueue.push(URL.createObjectURL(blob));
      playNextAudio();
      translationStatusEl.textContent = "Translated and queued for playback.";
    } else if (payload.speech.requested && payload.speech.reason !== "generated") {
      const speechReason = payload.speech.reason.replaceAll("_", " ");
      const speechDetail = payload.speech.error ? ` ${payload.speech.error}` : "";
      translationStatusEl.textContent = `Translated. Playback skipped: ${speechReason}.${speechDetail}`;
    } else {
      translationStatusEl.textContent = "Latest segment translated.";
    }
  } catch (error) {
    translationStatusEl.textContent = error.message;
    setMessage(liveMessageEl, error.message, true);
  } finally {
    state.processingTranslation = false;
    updateSessionTelemetry();
    if (state.translateQueue.length) {
      void processTranslationQueue();
    }
  }
}

function handleRealtimeEvent(payload) {
  if (payload.type === "input_audio_buffer.speech_started") {
    setMessage(liveMessageEl, "Speech detected...");
    return;
  }

  if (payload.type === "input_audio_buffer.speech_stopped") {
    setMessage(liveMessageEl, "Speech paused. Finalizing the current segment...");
    return;
  }

  if (payload.type === "input_audio_buffer.committed") {
    const item = ensureTranscriptItem(payload.item_id);
    item.previousItemId = payload.previous_item_id || null;
    rebuildOrderedItems();
    renderTranscript();
    renderTranslation();
    queueReadyTranslations();
    return;
  }

  if (payload.type === "conversation.item.input_audio_transcription.delta") {
    const item = ensureTranscriptItem(payload.item_id);
    item.partial = `${item.partial || ""}${payload.delta || ""}`;
    renderTranscript();
    return;
  }

  if (payload.type === "conversation.item.input_audio_transcription.completed") {
    const item = ensureTranscriptItem(payload.item_id);
    item.final = (payload.transcript || "").trim();
    item.partial = "";
    renderTranscript();
    queueReadyTranslations();
  }
}

async function refreshStatus() {
  const response = await fetch("/api/status");
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || "Failed to load runtime status");
  }

  state.supportedLanguages = payload.supportedLanguages || [];
  state.capabilities = payload.capabilities || state.capabilities;
  state.defaults = payload.defaults || state.defaults;
  state.models = payload.models || {};
  state.voiceProfile = payload.voiceProfile || null;

  renderLanguageOptions(state.defaults.sourceLanguage, state.defaults.targetLanguage);
  speakerNameEl.value = state.voiceProfile?.speakerName || "";
  if (hasVoiceProfile() && state.capabilities.canSynthesize) {
    voicePlaybackEl.checked = true;
  }
  updateAppStatus();
  syncControls();
}

async function ensureMediaStream() {
  if (!state.stream) {
    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  }

  state.micReady = true;
  return state.stream;
}

function releaseMediaStream() {
  if (!state.stream) {
    state.micReady = false;
    return;
  }

  for (const track of state.stream.getTracks()) {
    track.stop();
  }

  state.stream = null;
  state.micReady = false;
}

function startSampleTimer() {
  clearInterval(state.sampleTimerId);
  state.sampleTimerId = window.setInterval(() => {
    state.sampleDurationSeconds = Math.min(
      (Date.now() - state.sampleStartedAt) / 1000,
      MAX_SAMPLE_DURATION_SECONDS
    );
    updateSampleMeta();

    if (state.sampleRecorder && state.sampleDurationSeconds >= MAX_SAMPLE_DURATION_SECONDS) {
      void stopSampleRecording(true).catch((error) => {
        setMessage(enrollMessageEl, error.message, true);
      });
    }
  }, 200);
}

function stopSampleTimer() {
  clearInterval(state.sampleTimerId);
  state.sampleTimerId = null;
}

async function startSampleRecording() {
  if (state.sampleRecorder) {
    return;
  }

  const stream = await ensureMediaStream();
  const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);

  state.sampleChunks = [];
  state.sampleBlob = null;
  state.sampleDurationSeconds = 0;
  state.sampleStartedAt = Date.now();
  state.sampleRecorder = recorder;
  state.sampleStopPromise = new Promise((resolve, reject) => {
    state.sampleResolveStop = resolve;
    state.sampleRejectStop = reject;
  });

  recorder.ondataavailable = (event) => {
    if (event.data?.size) {
      state.sampleChunks.push(event.data);
    }
  };

  recorder.onerror = () => {
    state.sampleRejectStop?.(new Error("Failed to record the sample"));
    state.sampleRecorder = null;
    state.sampleResolveStop = null;
    state.sampleRejectStop = null;
    stopSampleTimer();
    releaseMediaStream();
    syncControls();
  };

  recorder.onstop = () => {
    stopSampleTimer();
    state.sampleDurationSeconds = Math.min(
      (Date.now() - state.sampleStartedAt) / 1000,
      MAX_SAMPLE_DURATION_SECONDS
    );
    const type = mimeType || "audio/webm";
    state.sampleBlob = new Blob(state.sampleChunks, { type });
    state.sampleRecorder = null;
    state.sampleResolveStop?.(state.sampleBlob);
    state.sampleResolveStop = null;
    state.sampleRejectStop = null;
    releaseMediaStream();
    syncControls();
  };

  recorder.start();
  startSampleTimer();
  syncControls();
  setMessage(enrollMessageEl, "Recording. It will auto-stop at 30 seconds.");
}

async function stopSampleRecording(autoStopped = false) {
  if (!state.sampleRecorder) {
    return;
  }

  if (state.sampleRecorder.state === "inactive") {
    return;
  }

  state.sampleRecorder.stop();
  await state.sampleStopPromise;
  updateSampleMeta();

  if (hasValidSample()) {
    setMessage(
      enrollMessageEl,
      autoStopped
        ? "30-second sample saved. You can create the voice profile now."
        : "Sample saved. You can create the voice profile now."
    );
  } else {
    setMessage(enrollMessageEl, "Sample must be between 15 and 30 seconds.", true);
  }
}

async function enrollVoice() {
  try {
    if (!state.capabilities.canCloneVoice) {
      throw new Error("Voice cloning is unavailable until ELEVENLABS_API_KEY is set.");
    }

    if (!speakerNameEl.value.trim()) {
      throw new Error("Enter a profile name before enrolling.");
    }

    if (!hasValidSample()) {
      throw new Error("Record a clean 15-30 second sample before enrolling.");
    }

    enrollBtn.disabled = true;
    setMessage(enrollMessageEl, "Cloning your playback voice...");

    const form = new FormData();
    form.append("speakerName", speakerNameEl.value.trim());
    form.append("sampleAudio", state.sampleBlob, "voice-sample.webm");

    const response = await fetch("/api/enroll", {
      method: "POST",
      body: form,
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Enrollment failed");
    }

    state.voiceProfile = payload.voiceProfile;
    voicePlaybackEl.checked = state.capabilities.canSynthesize;
    setMessage(enrollMessageEl, "Voice profile created. Playback will use it when available.");
    syncControls();
  } catch (error) {
    setMessage(enrollMessageEl, error.message, true);
  } finally {
    syncControls();
  }
}

async function deleteVoiceProfile() {
  try {
    const response = await fetch("/api/speaker", {
      method: "DELETE",
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || "Failed to delete the voice profile");
    }

    state.voiceProfile = payload.voiceProfile;
    voicePlaybackEl.checked = false;
    setMessage(enrollMessageEl, "Local voice profile deleted.");
    syncControls();
  } catch (error) {
    setMessage(enrollMessageEl, error.message, true);
  }
}

async function createRealtimeSession() {
  const { sourceLanguage } = getSelectedLanguages();

  const tokenResponse = await fetch("/api/realtime-token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ sourceLanguage }),
  });

  const tokenPayload = await tokenResponse.json();
  if (!tokenResponse.ok) {
    throw new Error(tokenPayload.error || "Failed to fetch realtime token");
  }

  const stream = await ensureMediaStream();
  const pc = new RTCPeerConnection();
  const dc = pc.createDataChannel("oai-events");

  for (const track of stream.getTracks()) {
    pc.addTrack(track, stream);
  }

  dc.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    handleRealtimeEvent(payload);
  };

  const openPromise = new Promise((resolve, reject) => {
    dc.onopen = () => resolve();
    dc.onerror = () => reject(new Error("OpenAI realtime data channel failed"));
  });

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);

  const sdpResponse = await fetch("https://api.openai.com/v1/realtime/calls", {
    method: "POST",
    body: offer.sdp,
    headers: {
      Authorization: `Bearer ${tokenPayload.value}`,
      "Content-Type": "application/sdp",
    },
  });

  if (!sdpResponse.ok) {
    throw new Error(await sdpResponse.text());
  }

  await pc.setRemoteDescription({
    type: "answer",
    sdp: await sdpResponse.text(),
  });

  await openPromise;

  state.peerConnection = pc;
  state.dataChannel = dc;
}

function teardownRealtimeSession() {
  if (state.dataChannel) {
    state.dataChannel.close();
    state.dataChannel = null;
  }

  if (state.peerConnection) {
    state.peerConnection.close();
    state.peerConnection = null;
  }

  state.sessionActive = false;
  resetPlaybackQueue();
  releaseMediaStream();
  syncControls();
}

async function startStreaming() {
  try {
    if (!canRunTranslationFlow()) {
      throw new Error("Choose different source and target languages.");
    }

    resetLiveOutput();
    setMessage(liveMessageEl, "Requesting microphone access...");
    await createRealtimeSession();
    state.sessionActive = true;
    syncControls();
    translationStatusEl.textContent = hasVoiceProfile()
      ? "Listening and preparing playback..."
      : "Listening...";
    setMessage(
      liveMessageEl,
      hasVoiceProfile()
        ? "Session live. Translated speech will play back as segments finalize."
        : "Session live. This run is text-first."
    );
  } catch (error) {
    teardownRealtimeSession();
    setMessage(liveMessageEl, error.message, true);
  }
}

function stopStreaming() {
  teardownRealtimeSession();
  setMessage(liveMessageEl, "Translation stopped. Microphone released.");
}

sourceLanguageEl.addEventListener("change", () => {
  state.micReady = false;
  updateOutputLabels();
  syncControls();
});

targetLanguageEl.addEventListener("change", () => {
  state.micReady = false;
  updateOutputLabels();
  syncControls();
});

voicePlaybackEl.addEventListener("change", () => {
  updateSessionPairPreview();
  updateSessionTelemetry();
});

speakerNameEl.addEventListener("input", () => {
  syncControls();
});

recordStartBtn.addEventListener("click", () => {
  void startSampleRecording().catch((error) => {
    setMessage(enrollMessageEl, error.message, true);
  });
});

recordStopBtn.addEventListener("click", () => {
  void stopSampleRecording().catch((error) => {
    setMessage(enrollMessageEl, error.message, true);
  });
});

enrollBtn.addEventListener("click", () => {
  void enrollVoice();
});

deleteVoiceBtn.addEventListener("click", () => {
  void deleteVoiceProfile();
});

startBtn.addEventListener("click", () => {
  void startStreaming();
});

stopBtn.addEventListener("click", stopStreaming);

refreshStatus().catch((error) => {
  setMessage(appStatusEl, error.message, true);
});

updatePlaybackIndicator();
