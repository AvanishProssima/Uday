FROM node:24.14.0 as connectors

RUN apt-get update && \
  apt-get install -y postgresql-client && \
  rm -rf /var/lib/apt/lists/*

RUN npm install -g npm@11.11.0

WORKDIR /app

# Copy all package.json files and lockfile
COPY package.json package-lock.json ./
COPY connectors/package.json ./connectors/
COPY sdks/js/package.json ./sdks/js/

RUN --mount=type=cache,id=npm-cache,target=/root/.npm npm ci -w sdks/js -w connectors

# Build SDK
WORKDIR /app/sdks/js
COPY /sdks/js/ .
RUN npm run build

# Build connectors
WORKDIR /app/connectors
COPY /connectors/ .

# Remove test files
RUN find . -name "*.test.ts" -delete
RUN find . -name "*.test.tsx" -delete

# Copy shared migration tooling (scripts/migrate.ts imports ../../scripts/db/migration-runner)
COPY /scripts/db /app/scripts/db

# Build temporal workers
RUN CONNECTORS_DATABASE_URI="postgres://fake:fake@localhost:5432/fake" npm run build:temporal-bundles
# Build all components (server, worker, cli) with esbuild
RUN npm run build

EXPOSE 3002

# Set a default command, it will start the API service if no command is provided
CMD ["npm", "run", "start:web"]
