FROM node:24.14.0 as web-session

RUN npm install -g npm@11.11.0

WORKDIR /app

# Copy the workspace manifests + root lockfile, then install ONLY this
# workspace (same pattern as connectors.Dockerfile).
COPY package.json package-lock.json ./
COPY web-session/package.json ./web-session/

RUN --mount=type=cache,id=npm-cache,target=/root/.npm npm ci -w web-session

WORKDIR /app/web-session
COPY /web-session/ .

RUN find . -name "*.test.ts" -delete && npm run build

ARG COMMIT_HASH
ARG COMMIT_HASH_LONG
ARG DD_GIT_REPOSITORY_URL=https://github.com/prossima-ai/Beta-App-ProssimaAI
ARG DD_GIT_COMMIT_SHA=${COMMIT_HASH_LONG}
ENV DD_GIT_REPOSITORY_URL=${DD_GIT_REPOSITORY_URL}
ENV DD_GIT_COMMIT_SHA=${DD_GIT_COMMIT_SHA}
ENV DD_VERSION=${COMMIT_HASH}

EXPOSE 3010

CMD ["npm", "run", "start"]
