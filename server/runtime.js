import fs from "fs/promises";
import { getLanguageLabel, isSupportedLanguage, SUPPORTED_LANGUAGES } from "./languages.js";
import { toPublicVoiceProfile } from "./store.js";

export function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function removeFileIfPresent(filePath) {
  if (!filePath) {
    return;
  }

  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

export function readLanguage(value) {
  return String(value || "").trim().toLowerCase();
}

export function assertCapability(enabled, message) {
  if (!enabled) {
    throw createHttpError(503, message);
  }
}

export function validateSourceLanguage(sourceLanguage) {
  if (!sourceLanguage) {
    throw createHttpError(400, "sourceLanguage is required");
  }

  if (!isSupportedLanguage(sourceLanguage)) {
    throw createHttpError(400, "Unsupported sourceLanguage");
  }
}

export function validateLanguagePair(sourceLanguage, targetLanguage) {
  if (!sourceLanguage || !targetLanguage) {
    throw createHttpError(400, "sourceLanguage and targetLanguage are required");
  }

  if (!isSupportedLanguage(sourceLanguage) || !isSupportedLanguage(targetLanguage)) {
    throw createHttpError(400, "Unsupported language selection");
  }

  if (sourceLanguage === targetLanguage) {
    throw createHttpError(400, "sourceLanguage and targetLanguage must be different");
  }
}

export async function buildStatusPayload({ config, capabilities, store }) {
  const speaker = await store.readSpeaker();

  return {
    ok: true,
    supportedLanguages: SUPPORTED_LANGUAGES,
    capabilities,
    voiceProfile: toPublicVoiceProfile(speaker),
    defaults: {
      sourceLanguage: "en",
      targetLanguage: "es",
    },
    models: {
      transcription: config.transcriptionModel,
      translation: config.translationModel,
      tts: config.elevenLabsTtsModel,
    },
  };
}

export async function enrollVoiceProfile(
  { speakerName, sampleAudio },
  { store, services, capabilities }
) {
  const samplePath = sampleAudio?.path;

  try {
    assertCapability(
      capabilities.canCloneVoice,
      "Voice cloning is unavailable until ELEVENLABS_API_KEY is configured"
    );

    const name = String(speakerName || "").trim();
    if (!name) {
      throw createHttpError(400, "speakerName is required");
    }

    if (!samplePath) {
      throw createHttpError(400, "sampleAudio is required");
    }

    const voice = await services.createInstantVoiceClone({
      speakerName: name,
      filePath: samplePath,
      mimeType: sampleAudio.mimetype || sampleAudio.mimeType || "audio/webm",
    });

    const speaker = await store.writeSpeaker({
      speakerName: name,
      voiceId: voice.voice_id,
      voiceProvider: "elevenlabs",
    });

    return {
      ok: true,
      voiceProfile: toPublicVoiceProfile(speaker),
      voice: {
        voiceId: voice.voice_id,
        provider: "elevenlabs",
      },
    };
  } finally {
    await removeFileIfPresent(samplePath);
  }
}

export async function createRealtimeTokenPayload(
  { sourceLanguage },
  { services, capabilities }
) {
  assertCapability(capabilities.canTranscribe, "Realtime transcription is unavailable until OPENAI_API_KEY is configured");

  const normalizedSource = readLanguage(sourceLanguage);
  validateSourceLanguage(normalizedSource);

  return services.createRealtimeTranscriptionToken({
    sourceLanguage: normalizedSource,
  });
}

export async function translateSegment(
  {
    text,
    sourceLanguage,
    targetLanguage,
    recentTranscriptSegments = [],
    recentTranslationSegments = [],
    voiceEnabled = false,
  },
  { store, services, capabilities }
) {
  assertCapability(capabilities.canTranslate, "Translation is unavailable until OPENAI_API_KEY is configured");

  const transcript = String(text || "").trim();
  if (!transcript) {
    throw createHttpError(400, "text is required");
  }

  const normalizedSource = readLanguage(sourceLanguage);
  const normalizedTarget = readLanguage(targetLanguage);

  validateLanguagePair(normalizedSource, normalizedTarget);

  const speaker = await store.readSpeaker();
  const translation = await services.translateText({
    text: transcript,
    sourceLanguage: normalizedSource,
    targetLanguage: normalizedTarget,
    recentTranscriptSegments: recentTranscriptSegments
      .map((item) => String(item || "").trim())
      .filter(Boolean),
    recentTranslationSegments: recentTranslationSegments
      .map((item) => String(item || "").trim())
      .filter(Boolean),
  });

  let audioBase64 = null;
  let format = null;
  let speechGenerated = false;
  let speechReason = "disabled";
  let speechError = null;

  if (voiceEnabled) {
    if (!capabilities.canSynthesize) {
      speechReason = "synthesis_unavailable";
    } else if (!speaker.voiceId) {
      speechReason = "no_voice_profile";
    } else {
      try {
        const audio = await services.synthesizeSpeech({
          text: translation,
          voiceId: speaker.voiceId,
          targetLanguage: normalizedTarget,
        });
        audioBase64 = audio.toString("base64");
        format = "audio/mpeg";
        speechGenerated = true;
        speechReason = "generated";
      } catch (error) {
        speechReason = "synthesis_failed";
        speechError = error.message || "Speech synthesis failed";
      }
    }
  }

  return {
    ok: true,
    transcript,
    translation,
    sourceLanguage: normalizedSource,
    sourceLanguageLabel: getLanguageLabel(normalizedSource),
    targetLanguage: normalizedTarget,
    targetLanguageLabel: getLanguageLabel(normalizedTarget),
    audioBase64,
    format,
    speech: {
      requested: Boolean(voiceEnabled),
      generated: speechGenerated,
      reason: speechReason,
      error: speechError,
    },
  };
}
