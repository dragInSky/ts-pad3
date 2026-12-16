FROM alpine:3.23 AS ollama
RUN apk add --no-cache ollama
ENV OLLAMA_HOST=0.0.0.0
CMD ["ollama", "serve"]

FROM alpine:3.23 AS app
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY index.ts index.html ./
CMD ["node", "index.ts"]
