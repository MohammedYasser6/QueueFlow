# One image for both the api and the worker containers (ADR-001: worker started from the same image).
FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY api ./api

EXPOSE 3000

# The api container uses this command; docker-compose.yml overrides it for the worker.
CMD ["npx", "tsx", "api/src/http/startServer.ts"]
