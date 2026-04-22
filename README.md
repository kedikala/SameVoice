# SameVoice

Local-first app for one-way realtime speech translation with a voice-cloning-first workflow:

- browser microphone capture
- OpenAI Realtime transcription
- OpenAI text translation
- optional ElevenLabs voice cloning and target-language speech playback

## Interface

![SameVoice UI](docs/app-screenshot.png)

## Use Cases

This workflow is most useful when translated output should still feel like it belongs to the original speaker instead of sounding like a generic synthetic voice.

- live demos where a presenter speaks once and wants a translated voice return
- one-way interpretation for talks, workshops, and small stage events
- creator workflows for testing how delivery sounds in another language
- multilingual avatar or character prototypes where voice identity matters
- accessibility and communication experiments where preserving the speaker feel is part of the product

## Inspirations

The app is influenced by a few clear product directions:

- realtime interpretation tools that optimize for low-latency speech loops
- voice cloning products where the main payoff is identity preservation
- broadcast and control-room interfaces that surface readiness, status, and playback clearly
- local-first developer tools that keep scope narrow and avoid unnecessary auth and persistence layers

The current project scope is intentionally narrow:

- single-user
- local file storage only
- no auth
- no database
- no session history persistence

## Supported languages

This starter ships with a conservative curated list that is validated on both the client and server:

- English (`en`)
- Spanish (`es`)
- French (`fr`)
- German (`de`)
- Hindi (`hi`)
- Italian (`it`)
- Japanese (`ja`)
- Portuguese (`pt`)

The app requires different source and target languages for a live session.

## Main flow

1. Record a 15-30 second sample and create a playback voice profile.
2. Choose a source and target language.
3. Open a realtime transcription session for the source language.
4. Translate finalized transcript segments into the target language.
5. Play translated speech back through the cloned voice when the profile is available.

Text-only translation still works without a cloned voice, but the product is optimized around the playback-voice path.

## What the app does

1. Loads runtime status and provider capabilities from the server.
2. Lets the user choose a source and target language.
3. Opens a realtime transcription session for the source language.
4. Translates finalized transcript segments into the target language.
5. Optionally plays translated speech if a local ElevenLabs voice profile exists.

## Privacy and local data

- `data/speaker.json` stores the current local voice profile metadata.
- uploaded sample files are deleted after enrollment succeeds or fails.
- transcript and translation history are not persisted on disk.
- the UI includes a delete action that clears the local voice profile and any retained uploads.

## Setup

Copy the environment template:

```bash
cp .env.example .env
```

Set the keys you need:

- `OPENAI_API_KEY` for transcription and translation
- `ELEVENLABS_API_KEY` for optional voice cloning and optional speech playback

## Run locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

If `ELEVENLABS_API_KEY` is missing, the app still boots and the translation flow stays available. Voice features remain disabled in the UI until that key is provided.

## Scripts

```bash
npm run dev
npm start
npm test
```

## API shape

- `GET /api/status`
- `POST /api/realtime-token`
- `POST /api/translate-speak`
- `POST /api/enroll`
- `DELETE /api/speaker`

`/api/status` returns:

- `supportedLanguages`
- `capabilities`
- `voiceProfile`
- default language selections

## Recommended recording setup

- use a quiet room
- keep the microphone distance steady
- record a clear 15-30 second voice sample
- avoid clipping and overlapping speakers

## Non-goals for this project

- multi-user routing
- durable session logs
- provider abstraction beyond the current OpenAI + ElevenLabs integration
- bidirectional conversation orchestration

## References

- [OpenAI Realtime transcription](https://platform.openai.com/docs/guides/realtime-transcription)
- [OpenAI speech-to-text](https://platform.openai.com/docs/guides/speech-to-text?lang=curl)
- [ElevenLabs text to speech](https://elevenlabs.io/docs/capabilities/text-to-speech)
