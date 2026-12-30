FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
COPY package.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p /data
EXPOSE 3000
CMD ["node", "server.js"]