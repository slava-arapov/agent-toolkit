FROM node:24.16.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git=1:2.39.5-0+deb12u3 && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/document
COPY package*.json ./
RUN npm ci --no-audit --no-fund
ENV PATH="/opt/document/node_modules/.bin:${PATH}"
USER node
