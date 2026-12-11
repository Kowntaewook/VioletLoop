FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./server.mjs
COPY records ./records
ENV PORT=4181
EXPOSE 4181
USER 10001:10001
CMD ["node", "server.mjs"]
