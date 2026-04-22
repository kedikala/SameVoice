import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApp } from "../server/app.js";
import { getCapabilities } from "../server/config.js";
import {
  buildStatusPayload,
  createRealtimeTokenPayload,
  enrollVoiceProfile,
  translateSegment,
  validateLanguagePair,
} from "../server/runtime.js";
import { buildOrderedItemIds, getReadyTranslationItemIds } from "../public/session-order.js";

async function createRuntime({ config = {}, services = {} } = {}) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "realtime-translation-"));
  const dataDir = path.join(tempDir, "data");
  const uploadsDir = path.join(dataDir, "uploads");
  const speakerFile = path.join(dataDir, "speaker.json");

  const runtime = createApp({
    config: {
      rootDir: process.cwd(),
      publicDir: path.join(process.cwd(), "public"),
      dataDir,
      uploadsDir,
      speakerFile,
      ...config,
    },
    services,
  });

  await runtime.store.ensureDataFiles();
  return { ...runtime, tempDir };
}

test("GET /api/status reports disabled capabilities when keys are missing", async (t) => {
  const runtime = await createRuntime({
    config: {
      openAiApiKey: "",
      elevenLabsApiKey: "",
    },
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const payload = await buildStatusPayload({
    config: runtime.config,
    capabilities: getCapabilities(runtime.config),
    store: runtime.store,
  });

  assert.deepEqual(payload.capabilities, {
    canTranscribe: false,
    canTranslate: false,
    canCloneVoice: false,
    canSynthesize: false,
  });
  assert.equal(payload.voiceProfile.hasVoice, false);
});

test("GET /api/status reports enabled capabilities when keys are present", async (t) => {
  const runtime = await createRuntime({
    config: {
      openAiApiKey: "openai-test-key",
      elevenLabsApiKey: "eleven-test-key",
    },
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const payload = await buildStatusPayload({
    config: runtime.config,
    capabilities: getCapabilities(runtime.config),
    store: runtime.store,
  });

  assert.deepEqual(payload.capabilities, {
    canTranscribe: true,
    canTranslate: true,
    canCloneVoice: true,
    canSynthesize: true,
  });
});

test("language validation rejects invalid realtime and translation requests", async (t) => {
  const runtime = await createRuntime({
    config: {
      openAiApiKey: "openai-test-key",
    },
    services: {
      async createRealtimeTranscriptionToken() {
        throw new Error("should not be called");
      },
      async translateText() {
        throw new Error("should not be called");
      },
    },
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  await assert.rejects(
    () =>
      createRealtimeTokenPayload(
        { sourceLanguage: "xx" },
        { services: runtime.services, capabilities: getCapabilities(runtime.config) }
      ),
    /Unsupported sourceLanguage/
  );

  assert.throws(() => validateLanguagePair("en", "en"), /must be different/);
});

test("text translation succeeds without a stored voice profile", async (t) => {
  const runtime = await createRuntime({
    config: {
      openAiApiKey: "openai-test-key",
      elevenLabsApiKey: "eleven-test-key",
    },
    services: {
      async translateText() {
        return "bonjour";
      },
      async synthesizeSpeech() {
        throw new Error("synthesizeSpeech should not be called without a voice profile");
      },
    },
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const payload = await translateSegment(
    {
      text: "hello",
      sourceLanguage: "en",
      targetLanguage: "fr",
      voiceEnabled: true,
    },
    {
      store: runtime.store,
      services: runtime.services,
      capabilities: getCapabilities(runtime.config),
    }
  );

  assert.equal(payload.translation, "bonjour");
  assert.equal(payload.audioBase64, null);
  assert.deepEqual(payload.speech, {
    requested: true,
    generated: false,
    reason: "no_voice_profile",
    error: null,
  });
});

test("DELETE /api/speaker resets voice profile data and clears uploads", async (t) => {
  const runtime = await createRuntime();
  await runtime.store.writeSpeaker({
    speakerName: "Demo",
    voiceId: "voice-123",
  });
  await fs.writeFile(path.join(runtime.config.uploadsDir, "temp-upload.wav"), "abc");

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const resetSpeaker = await runtime.store.deleteSpeakerProfile();
  const storedSpeaker = JSON.parse(await fs.readFile(runtime.config.speakerFile, "utf8"));
  const uploadFiles = await fs.readdir(runtime.config.uploadsDir);

  assert.equal(Boolean(resetSpeaker.voiceId), false);
  assert.equal(storedSpeaker.voiceId, "");
  assert.deepEqual(uploadFiles, []);
});

test("sample upload files are deleted after enrollment success and failure", async (t) => {
  const successRuntime = await createRuntime({
    config: {
      elevenLabsApiKey: "eleven-test-key",
    },
    services: {
      async createInstantVoiceClone() {
        return { voice_id: "voice-success" };
      },
    },
  });

  const failureRuntime = await createRuntime({
    config: {
      elevenLabsApiKey: "eleven-test-key",
    },
    services: {
      async createInstantVoiceClone() {
        throw new Error("clone failed");
      },
    },
  });

  t.after(async () => {
    await fs.rm(successRuntime.tempDir, { recursive: true, force: true });
    await fs.rm(failureRuntime.tempDir, { recursive: true, force: true });
  });

  const successSamplePath = path.join(successRuntime.config.uploadsDir, "success-sample.webm");
  await fs.writeFile(successSamplePath, "sample");

  const successPayload = await enrollVoiceProfile(
    {
      speakerName: "Success",
      sampleAudio: {
        path: successSamplePath,
        mimetype: "audio/webm",
      },
    },
    {
      store: successRuntime.store,
      services: successRuntime.services,
      capabilities: getCapabilities(successRuntime.config),
    }
  );
  const successUploads = await fs.readdir(successRuntime.config.uploadsDir);

  assert.equal(successPayload.voiceProfile.hasVoice, true);
  assert.deepEqual(successUploads, []);

  const failureSamplePath = path.join(failureRuntime.config.uploadsDir, "failure-sample.webm");
  await fs.writeFile(failureSamplePath, "sample");

  await assert.rejects(
    () =>
      enrollVoiceProfile(
        {
          speakerName: "Failure",
          sampleAudio: {
            path: failureSamplePath,
            mimetype: "audio/webm",
          },
        },
        {
          store: failureRuntime.store,
          services: failureRuntime.services,
          capabilities: getCapabilities(failureRuntime.config),
        }
      ),
    /clone failed/
  );
  const failureUploads = await fs.readdir(failureRuntime.config.uploadsDir);

  assert.deepEqual(failureUploads, []);
});

test("sample upload files are deleted when enrollment fails validation before cloning", async (t) => {
  const runtime = await createRuntime({
    config: {
      elevenLabsApiKey: "",
    },
    services: {
      async createInstantVoiceClone() {
        throw new Error("should not be called");
      },
    },
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const samplePath = path.join(runtime.config.uploadsDir, "validation-failure.webm");
  await fs.writeFile(samplePath, "sample");

  await assert.rejects(
    () =>
      enrollVoiceProfile(
        {
          speakerName: "",
          sampleAudio: {
            path: samplePath,
            mimetype: "audio/webm",
          },
        },
        {
          store: runtime.store,
          services: runtime.services,
          capabilities: getCapabilities(runtime.config),
        }
      ),
    /Voice cloning is unavailable|speakerName is required/
  );

  await assert.rejects(() => fs.access(samplePath));
});

test("translation succeeds even when optional speech synthesis fails", async (t) => {
  const runtime = await createRuntime({
    config: {
      openAiApiKey: "openai-test-key",
      elevenLabsApiKey: "eleven-test-key",
    },
    services: {
      async translateText() {
        return "bonjour";
      },
      async synthesizeSpeech() {
        throw new Error("language not supported");
      },
    },
  });

  await runtime.store.writeSpeaker({
    speakerName: "Demo",
    voiceId: "voice-123",
  });

  t.after(async () => {
    await fs.rm(runtime.tempDir, { recursive: true, force: true });
  });

  const payload = await translateSegment(
    {
      text: "hello",
      sourceLanguage: "en",
      targetLanguage: "fr",
      voiceEnabled: true,
    },
    {
      store: runtime.store,
      services: runtime.services,
      capabilities: getCapabilities(runtime.config),
    }
  );

  assert.equal(payload.translation, "bonjour");
  assert.equal(payload.audioBase64, null);
  assert.deepEqual(payload.speech, {
    requested: true,
    generated: false,
    reason: "synthesis_failed",
    error: "language not supported",
  });
});

test("session ordering waits for earlier finalized transcript items", () => {
  const itemsById = new Map([
    [
      "b",
      {
        id: "b",
        previousItemId: "a",
        final: "second",
        translationQueued: false,
      },
    ],
    [
      "a",
      {
        id: "a",
        previousItemId: null,
        final: "",
        translationQueued: false,
      },
    ],
  ]);

  assert.deepEqual(buildOrderedItemIds(itemsById), ["a", "b"]);
  assert.deepEqual(getReadyTranslationItemIds(["a", "b"], itemsById), []);

  itemsById.get("a").final = "first";

  assert.deepEqual(getReadyTranslationItemIds(["a", "b"], itemsById), ["a", "b"]);
});
