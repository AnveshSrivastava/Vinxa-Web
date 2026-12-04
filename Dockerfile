FROM node:26-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
ENV DATABASE_PATH=/data/vinxa.db
ENV TEMP_AUDIO_DIR=/data/temp

RUN mkdir -p /data/temp

VOLUME ["/data"]
EXPOSE 3001

CMD ["npm", "start"]
