# The API as a container for Azure Container Apps. Build from the repository root:
#   docker build -f api/Dockerfile -t ask-cv-api .
FROM node:22-slim AS build
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci
COPY api/tsconfig.json ./
COPY api/scripts ./scripts
COPY api/src ./src
COPY docs/content.json /app/docs/content.json
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production PORT=8080 CLIENT_IP_HOP=1
WORKDIR /app
COPY --from=build /app/api/node_modules ./node_modules
COPY --from=build /app/api/dist ./dist
COPY --from=build /app/api/content ./content
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
