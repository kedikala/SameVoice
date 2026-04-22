import fs from "fs/promises";
import path from "path";

export const defaultSpeaker = {
  speakerName: "",
  voiceId: "",
  voiceProvider: "elevenlabs",
  createdAt: "",
  updatedAt: "",
};

export function toPublicVoiceProfile(speaker = defaultSpeaker) {
  return {
    speakerName: speaker.speakerName || "",
    voiceProvider: speaker.voiceProvider || "elevenlabs",
    hasVoice: Boolean(speaker.voiceId),
    createdAt: speaker.createdAt || "",
    updatedAt: speaker.updatedAt || "",
  };
}

async function removeFileIfPresent(filePath) {
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
}

export function createSpeakerStore(config) {
  async function ensureDataFiles() {
    await fs.mkdir(config.dataDir, { recursive: true });
    await fs.mkdir(config.uploadsDir, { recursive: true });

    try {
      await fs.access(config.speakerFile);
    } catch {
      await fs.writeFile(config.speakerFile, JSON.stringify(defaultSpeaker, null, 2));
    }
  }

  async function readSpeaker() {
    await ensureDataFiles();
    const raw = await fs.readFile(config.speakerFile, "utf8");
    const parsed = JSON.parse(raw);

    return {
      ...defaultSpeaker,
      ...parsed,
    };
  }

  async function writeSpeaker(update) {
    const current = await readSpeaker();
    const next = {
      ...current,
      ...update,
      updatedAt: new Date().toISOString(),
    };

    if (!next.createdAt) {
      next.createdAt = next.updatedAt;
    }

    await fs.writeFile(config.speakerFile, JSON.stringify(next, null, 2));
    return next;
  }

  async function resetSpeaker() {
    await ensureDataFiles();
    await fs.writeFile(config.speakerFile, JSON.stringify(defaultSpeaker, null, 2));
    return readSpeaker();
  }

  async function clearUploads() {
    await ensureDataFiles();
    const files = await fs.readdir(config.uploadsDir);

    await Promise.all(
      files
        .filter((name) => name !== ".gitkeep")
        .map((name) => removeFileIfPresent(path.join(config.uploadsDir, name)))
    );
  }

  async function deleteSpeakerProfile() {
    await clearUploads();
    return resetSpeaker();
  }

  return {
    ensureDataFiles,
    readSpeaker,
    writeSpeaker,
    resetSpeaker,
    clearUploads,
    deleteSpeakerProfile,
  };
}
