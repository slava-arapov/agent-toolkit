FROM node:24.16.0-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
ENV PATH="/app/node_modules/.bin:${PATH}" PROMPTFOO_DISABLE_TELEMETRY=1
USER node
