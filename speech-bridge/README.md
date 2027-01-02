# Keep `/v1/audio/speech` working after 6 January 2027

OpenAI switches off `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` on 6 January 2027 ([their list](https://developers.openai.com/api/docs/deprecations)). No OpenAI model is left for `POST /v1/audio/speech` then, and the replacement, `gpt-realtime-2.1-mini`, only speaks over a WebSocket.

This small server takes the old request and has the new model speak it. Your program keeps its code and changes one address. It is one file without packages, MIT license.

**Not tried on OpenAI's real service by us: we have no key.** It ran against a server of our own that follows OpenAI's documentation. The words of its request come from [d47](https://github.com/dseelinger/d47/issues/2893), where 310 of 312 texts were read correctly on the real one. Try your own sentences before you rely on it.

## Start it

With Node 22 or later (and ffmpeg, if you want MP3, Opus, AAC or FLAC):

```
curl -O https://just-api.ai/data/openai/speech-bridge.mjs
node speech-bridge.mjs
```

With Docker:

```
docker build -t speech-bridge "https://github.com/indierob/just-api-plugin.git#main:speech-bridge"
docker run -d --name speech-bridge -p 127.0.0.1:8790:8790 speech-bridge
```

Or copy the service from [compose.yml](compose.yml) into your own file.

## Point your program to it

The base URL is `http://127.0.0.1:8790/v1`, or `http://speech:8790/v1` from another service of the same compose file. Change it for speech only.

```python
# OpenAI's package
client = OpenAI(base_url="http://127.0.0.1:8790/v1")
# LiveKit Agents
tts = openai.TTS(base_url="http://127.0.0.1:8790/v1")
```

LiveKit Agents 1.9.8 for Python (31 December 2026) refuses the old names at once: `ValueError: OpenAI is retiring 'gpt-4o-mini-tts' on January 6, 2027. Use openai.TTS(model="gpt-realtime-2.1-mini") instead. Realtime may rephrase the input.` With a `base_url` of your own it does not, so `openai.TTS(model="tts-1", voice="nova", base_url="http://127.0.0.1:8790/v1")` keeps working through this bridge. We ran that with 1.9.8 on 2 January 2027. [The ways without a bridge](https://just-api.ai/openai-tts-shutdown#livekit).

```
curl http://127.0.0.1:8790/v1/audio/speech -H "Authorization: Bearer $OPENAI_API_KEY" \
  -d '{"model":"tts-1","voice":"nova","input":"Your table is booked for eight."}' -o eight.mp3
```

## Settings

| Variable | What it does |
| --- | --- |
| `OPENAI_API_KEY` | The key for every request. Without it, each request brings its own, as it did for OpenAI. With it, whoever reaches the server speaks on your key, so do not open it to a network. |
| `STRICT=1` | Waits for the whole text, compares the spoken words with yours and asks once more if they differ. Slower. Good for files. |
| `SPEECH_MODEL` | `gpt-realtime-2.1-mini` unless you name another. |
| `PORT`, `HOST` | 8790 and 127.0.0.1. In the image, `HOST` is 0.0.0.0. |

## What is different

- `nova`, `onyx` and `fable` do not exist there. It uses `marin`, `cedar` and `ballad`. You can change that near the top of the file.
- Speed ends at 1.5.
- The new voice is a language model. It can answer a sentence when it should read it. The bridge compares the spoken words with yours and writes a line with `CHECK` when they differ.
- It costs about $0.024 a minute of speech, against about $0.015 with `gpt-4o-mini-tts`.

Which programs ask for an old voice today, a way for files with one normal request, and n8n nodes in place of "Generate Audio": https://just-api.ai/openai-tts-shutdown

`sh test/docker.sh` builds the image and asks it for sound, without a key. Something does not work? hello@just-api.ai

By [Just API](https://just-api.ai). Not connected with OpenAI.
