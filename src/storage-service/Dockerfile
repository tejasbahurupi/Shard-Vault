FROM node:22-alpine

RUN apk update && apk upgrade

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN mkdir -p /data
VOLUME /data

EXPOSE 3002

CMD ["node", "src/storage-service/server.js"] 