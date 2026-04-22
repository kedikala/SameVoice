import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultRootDir = path.resolve(__dirname, "..");

export function resolveConfig(overrides = {}) {
  const rootDir = overrides.rootDir || defaultRootDir;
  const dataDir = overrides.dataDir || path.join(rootDir, "data");

  return {
    rootDir,
    publicDir: overrides.publicDir || path.join(rootDir, "public"),
    dataDir,
    uploadsDir: overrides.uploadsDir || path.join(dataDir, "uploads"),
    speakerFile: overrides.speakerFile || path.join(dataDir, "speaker.json"),
    port: Number(overrides.port || process.env.PORT || 3000),
    openAiApiKey: overrides.openAiApiKey ?? process.env.OPENAI_API_KEY ?? "",
    transcriptionModel:
      overrides.transcriptionModel ?? process.env.OPENAI_TRANSCRIPTION_MODEL ?? "gpt-4o-mini-transcribe",
    translationModel: overrides.translationModel ?? process.env.OPENAI_TRANSLATION_MODEL ?? "gpt-5.1",
    elevenLabsApiKey: overrides.elevenLabsApiKey ?? process.env.ELEVENLABS_API_KEY ?? "",
    elevenLabsTtsModel: overrides.elevenLabsTtsModel ?? process.env.ELEVENLABS_TTS_MODEL ?? "eleven_flash_v2_5",
  };
}

export function getCapabilities(config) {
  return {
    canTranscribe: Boolean(config.openAiApiKey),
    canTranslate: Boolean(config.openAiApiKey),
    canCloneVoice: Boolean(config.elevenLabsApiKey),
    canSynthesize: Boolean(config.elevenLabsApiKey),
  };
}

export function getStartupWarnings(config) {
  const warnings = [];
  const capabilities = getCapabilities(config);

  if (!capabilities.canTranscribe || !capabilities.canTranslate) {
    warnings.push("OPENAI_API_KEY is missing. Transcription and translation features will be disabled.");
  }

  if (!capabilities.canCloneVoice || !capabilities.canSynthesize) {
    warnings.push("ELEVENLABS_API_KEY is missing. Voice cloning and speech playback will be disabled.");
  }

  return warnings;
}
