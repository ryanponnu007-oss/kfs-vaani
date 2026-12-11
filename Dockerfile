FROM node:20-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY index.html styles.css kfs-data.js translations.js qa-engine.js audio-engine.js speech-recognition.js app.js server.js ./
COPY docs ./docs

RUN mkdir -p /app/data

EXPOSE 8080

CMD ["node", "server.js"]
