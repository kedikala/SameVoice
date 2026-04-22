import fs from "fs/promises";
import path from "path";
import { getLanguageLabel } from "./languages.js";

const OPENAI_URL = "https://api.openai.com/v1";
const ELEVENLABS_URL = "https://api.elevenlabs.io/v1";

function requireApiKey(config) {
  if (!config.openAiApiKey) {
    const error = new Error("Missing OPENAI_API_KEY");
    error.status = 503;
    throw error;
  }
}

function requireElevenLabsKey(config) {
  if (!config.elevenLabsApiKey) {
    const error = new Error("Missing ELEVENLABS_API_KEY");
    error.status = 503;
    throw error;
  }
}

async function parseResponse(response) {
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    const json = await response.json();
    if (!response.ok) {
      const message =
        json.detail?.message ||
        json.error?.message ||
        json.detail ||
        "Provider request failed";
      const error = new Error(message);
      error.status = response.status;
      error.details = json;
      throw error;
    }

    return json;
  }

  const text = await response.text();
  if (!response.ok) {
    const error = new Error(text || "Provider request failed");
    error.status = response.status;
    throw error;
  }

  return text;
}

async function openAiFetch(config, pathname, options = {}) {
  requireApiKey(config);
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${config.openAiApiKey}`);

  return fetch(`${OPENAI_URL}${pathname}`, {
    ...options,
    headers,
  });
}

async function elevenLabsFetch(config, pathname, options = {}) {
  requireElevenLabsKey(config);
  const headers = new Headers(options.headers || {});
  headers.set("xi-api-key", config.elevenLabsApiKey);

  return fetch(`${ELEVENLABS_URL}${pathname}`, {
    ...options,
    headers,
  });
}

function createAudioFile(buffer, filename, type) {
  return new File([buffer], filename, { type });
}

function readOutputText(payload) {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  for (const item of payload.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text?.trim()) {
        return content.text.trim();
      }
    }
  }

  return "";
}

export function createAiServices(config) {
  return {
    async createInstantVoiceClone({ speakerName, filePath, mimeType }) {
      const form = new FormData();
      const buffer = await fs.readFile(filePath);

      form.set("name", `${speakerName}-translation-voice`);
      form.append("files", createAudioFile(buffer, path.basename(filePath), mimeType));
      form.append("remove_background_noise", "true");

      const response = await elevenLabsFetch(config, "/voices/add", {
        method: "POST",
        body: form,
      });

      return parseResponse(response);
    },

    async createRealtimeTranscriptionToken({ sourceLanguage }) {
      const sourceLanguageLabel = getLanguageLabel(sourceLanguage);
      const response = await openAiFetch(config, "/realtime/client_secrets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expires_after: {
            anchor: "created_at",
            seconds: 600,
          },
          session: {
            type: "transcription",
            audio: {
              input: {
                noise_reduction: {
                  type: "near_field",
                },
                turn_detection: {
                  type: "server_vad",
                  threshold: 0.5,
                  silence_duration_ms: 350,
                  prefix_padding_ms: 250,
                },
                transcription: {
                  model: config.transcriptionModel,
                  language: sourceLanguage,
                  prompt: `Transcribe spoken ${sourceLanguageLabel} faithfully. Do not translate.`,
                },
              },
            },
          },
        }),
      });

      return parseResponse(response);
    },

    async translateText({
      text,
      sourceLanguage,
      targetLanguage,
      recentTranscriptSegments = [],
      recentTranslationSegments = [],
    }) {
      const sourceLanguageLabel = getLanguageLabel(sourceLanguage);
      const targetLanguageLabel = getLanguageLabel(targetLanguage);
      const transcriptContext = recentTranscriptSegments.filter(Boolean).slice(-3).join("\n");
      const translationContext = recentTranslationSegments.filter(Boolean).slice(-3).join("\n");

      const response = await openAiFetch(config, "/responses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: config.translationModel,
          reasoning: { effort: "low" },
          instructions:
            [
              `Translate spoken ${sourceLanguageLabel} into natural, conversational ${targetLanguageLabel}.`,
              "Preserve meaning, intent, tone, and implied subject.",
              "Resolve pronouns and omitted words using recent context when available.",
              "Do not transliterate unless it is a proper noun or there is no sensible target-language equivalent.",
              `Output only the ${targetLanguageLabel} translation for the latest source segment with no commentary.`,
            ].join(" "),
          input: [
            {
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: [
                    `Recent ${sourceLanguageLabel} context:`,
                    transcriptContext || "(none)",
                    "",
                    `Recent ${targetLanguageLabel} translations:`,
                    translationContext || "(none)",
                    "",
                    `Latest ${sourceLanguageLabel} segment to translate:`,
                    text,
                  ].join("\n"),
                },
              ],
            },
          ],
        }),
      });

      const payload = await parseResponse(response);
      return readOutputText(payload);
    },

    async synthesizeSpeech({ text, voiceId, targetLanguage }) {
      if (!voiceId) {
        const error = new Error("No voice is enrolled for speech playback");
        error.status = 400;
        throw error;
      }

      const response = await elevenLabsFetch(config, `/text-to-speech/${voiceId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: config.elevenLabsTtsModel,
          language_code: targetLanguage,
          voice_settings: {
            stability: 0.45,
            similarity_boost: 0.82,
            style: 0.2,
            use_speaker_boost: true,
          },
        }),
      });

      if (!response.ok) {
        const contentType = response.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const payload = await response.json();
          const error = new Error(payload.detail?.message || payload.detail || "Speech synthesis failed");
          error.status = response.status;
          error.details = payload;
          throw error;
        }

        const textBody = await response.text();
        const error = new Error(textBody || "Speech synthesis failed");
        error.status = response.status;
        throw error;
      }

      const arrayBuffer = await response.arrayBuffer();
      return Buffer.from(arrayBuffer);
    },
  };
}
