FROM node:22-alpine AS sandbox-runner

WORKDIR /sandbox

RUN addgroup -S veie && adduser -S veie -G veie

COPY package.json tsconfig.json ./
COPY src/veie/types.ts ./src/veie/types.ts
COPY sandbox-runner ./sandbox-runner

RUN npm install --omit=dev && npm cache clean --force

USER veie
ENV NODE_ENV=production
ENV SANDBOX_RUNNER_PORT=4100
ENV VEIE_SANDBOX_IMAGE=veie-node22-minimal:1.0

EXPOSE 4100

# Run container with:
# docker run --rm --network=none --cap-drop=ALL --read-only \
#   --tmpfs /tmp:rw,noexec,nosuid,size=64m --memory=256m --cpus=1 \
#   --pids-limit=32 -e SANDBOX_RUNNER_TOKEN=... veie-sandbox-runner
CMD ["npx", "tsx", "sandbox-runner/server.ts"]
