# X Engagement Reply Agent — runs the web dashboard on port 3000
FROM node:22-slim

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json package-lock.json ./
RUN npm ci

# Copy the rest of the source (config, prompts, src, public)
COPY . .

EXPOSE 3000

# tsx runs the TypeScript directly — no build step needed
CMD ["npm", "run", "dashboard"]
