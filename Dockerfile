FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
COPY config.example.json ./
ENV NODE_ENV=production \
    GEZELLIG_DATA=/data \
    PORT=8080
VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
