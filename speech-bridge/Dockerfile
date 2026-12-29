# The bridge itself is one file without packages. ffmpeg makes MP3, Opus, AAC and FLAC.
FROM node:24-alpine
RUN apk add --no-cache ffmpeg
COPY speech-bridge.mjs /app/speech-bridge.mjs
ENV HOST=0.0.0.0 PORT=8790
USER node
EXPOSE 8790
CMD ["node", "/app/speech-bridge.mjs"]
