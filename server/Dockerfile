FROM node:26-alpine

WORKDIR /app

# swagger-ui-dist pulls in an install-time analytics script; keep it off.
ENV SCARF_ANALYTICS=false

COPY package*.json ./
RUN npm install

COPY . .

EXPOSE 5001

CMD ["npm", "start"]
