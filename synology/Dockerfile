FROM node:24-bookworm-slim
WORKDIR /opt/preview
RUN npm install --omit=dev --no-audit --no-fund sharp@0.34.5
RUN mkdir /pairing && chown node:node /pairing && chmod 700 /pairing
COPY connector.mjs ./
USER node
CMD ["node", "connector.mjs"]
