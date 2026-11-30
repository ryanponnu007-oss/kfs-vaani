FROM nginx:alpine
COPY index.html styles.css kfs-data.js translations.js qa-engine.js audio-engine.js speech-recognition.js app.js /usr/share/nginx/html/
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
