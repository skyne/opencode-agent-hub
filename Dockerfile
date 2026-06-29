FROM oven/bun:1.2-alpine
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN mkdir -p /app/data
ENV PORT=3738
EXPOSE 3738
CMD ["bun", "run", "src/index.ts"]
