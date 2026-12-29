#!/bin/sh
# Builds the image and asks it for speech, as a program made for tts-1 does. A stand-in answers in place of OpenAI, so no key is needed.
set -eu
cd "$(dirname "$0")/.."
docker build -q -t speech-bridge .
node test/realtime.mjs 8911 > /dev/null & BACK=$!
docker run -d --rm --name speech-bridge-test --network host -e REALTIME_URL=ws://127.0.0.1:8911/v1/realtime speech-bridge > /dev/null
trap 'docker logs speech-bridge-test; docker stop speech-bridge-test > /dev/null; kill $BACK' EXIT
sleep 3
for f in mp3 opus wav pcm; do
  curl -sS --fail-with-body -m 20 -o "/tmp/speech.$f" http://127.0.0.1:8790/v1/audio/speech -H 'authorization: Bearer sk-test' \
    -d "{\"model\":\"tts-1\",\"voice\":\"nova\",\"input\":\"Your table is booked for eight.\",\"response_format\":\"$f\"}"
  echo "$f: $(wc -c < "/tmp/speech.$f") bytes"
  [ "$(wc -c < "/tmp/speech.$f")" -gt 2000 ]
done
[ "$(head -c 4 /tmp/speech.wav)" = RIFF ]
code=$(curl -s -o /dev/null -w '%{http_code}' -m 20 http://127.0.0.1:8790/v1/audio/speech -H 'authorization: Bearer sk-bad' -d '{"model":"tts-1","voice":"ash","input":"One","response_format":"pcm"}')
echo "wrong key: $code"; [ "$code" = 401 ]
