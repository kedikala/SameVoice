import "dotenv/config";
import fs from "fs";
import express from "express";
import http from "http";
import multer from "multer";
import { resolveConfig, getCapabilities, getStartupWarnings } from "./config.js";
import { createAiServices } from "./openai.js";
import { createSpeakerStore } from "./store.js";
import {
  buildStatusPayload,
  createRealtimeTokenPayload,
  enrollVoiceProfile,
  translateSegment,
} from "./runtime.js";

export function createApp(options = {}) {
  const config = resolveConfig(options.config);
  const capabilities = getCapabilities(config);
  const store = options.store || createSpeakerStore(config);
  const services = {
    ...createAiServices(config),
    ...(options.services || {}),
  };

  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const upload = multer({
    dest: config.uploadsDir,
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(express.static(config.publicDir));

  app.get("/api/status", async (_req, res, next) => {
    try {
      res.json(await buildStatusPayload({ config, capabilities, store }));
    } catch (error) {
      next(error);
    }
  });

  app.post(
    "/api/enroll",
    upload.fields([{ name: "sampleAudio", maxCount: 1 }]),
    async (req, res, next) => {
      try {
        res.json(
          await enrollVoiceProfile(
            {
              speakerName: req.body.speakerName,
              sampleAudio: req.files?.sampleAudio?.[0],
            },
            { store, services, capabilities }
          )
        );
      } catch (error) {
        next(error);
      }
    }
  );

  app.delete("/api/speaker", async (_req, res, next) => {
    try {
      const speaker = await store.deleteSpeakerProfile();
      res.json({
        ok: true,
        voiceProfile: {
          speakerName: speaker.speakerName || "",
          voiceProvider: speaker.voiceProvider || "elevenlabs",
          hasVoice: Boolean(speaker.voiceId),
          createdAt: speaker.createdAt || "",
          updatedAt: speaker.updatedAt || "",
        },
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/realtime-token", async (req, res, next) => {
    try {
      res.json(
        await createRealtimeTokenPayload(
          { sourceLanguage: req.body?.sourceLanguage },
          { services, capabilities }
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/translate-speak", async (req, res, next) => {
    try {
      res.json(
        await translateSegment(
          {
            text: req.body?.text,
            sourceLanguage: req.body?.sourceLanguage,
            targetLanguage: req.body?.targetLanguage,
            recentTranscriptSegments: Array.isArray(req.body?.recentTranscriptSegments)
              ? req.body.recentTranscriptSegments
              : [],
            recentTranslationSegments: Array.isArray(req.body?.recentTranslationSegments)
              ? req.body.recentTranslationSegments
              : [],
            voiceEnabled: req.body?.voiceEnabled,
          },
          { store, services, capabilities }
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({
      error: error.message || "Unexpected server error",
      details: error.details || null,
    });
  });

  return {
    app,
    config,
    store,
    services,
  };
}

export async function startServer(runtime) {
  const { app, config, store } = runtime;
  await store.ensureDataFiles();

  const warnings = getStartupWarnings(config);
  for (const warning of warnings) {
    console.warn(`Warning: ${warning}`);
  }

  const server = http.createServer(app);

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, () => {
      console.log(`Realtime translation starter listening on http://localhost:${config.port}`);
      resolve(server);
    });
  });
}
