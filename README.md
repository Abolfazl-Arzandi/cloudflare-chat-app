# Cloudflare Chat App

A complete realtime chat website built for Cloudflare Workers, Static Assets, and Durable Objects.

## 🛠️ Tech Stack

- **Backend:** TypeScript on Cloudflare Workers
- **Realtime state:** Durable Objects (one `ChatRoom` per room, SQLite-backed) over WebSockets
- **Frontend:** Vanilla HTML/CSS/JavaScript in `public/`, served as Cloudflare Static Assets
- **Tooling:** Wrangler for local development and deployment

## Features

- Realtime rooms over WebSockets
- Room links you can share
- Online participant list
- Typing indicators
- Recent message history stored per room
- Responsive frontend for desktop and mobile
- Single Cloudflare deployment, no separate backend needed

## Local Setup

```bash
npm install
npm run dev
```

Open the local URL from Wrangler, usually `http://localhost:8787`.

## Deploy To Cloudflare

```bash
npm install
npx wrangler login
npm run deploy
```

After deploy, Wrangler prints your public Cloudflare Workers URL.

## Project Structure

```text
public/         Frontend website
src/worker.ts  Cloudflare Worker and Durable Object chat backend
wrangler.jsonc Cloudflare deployment configuration
```

## Notes

- Room names use lowercase letters, numbers, and hyphens.
- The app stores the latest 100 messages for each room in Durable Object storage.
- For production moderation, add authentication, rate limits, and content policy rules before opening large public rooms.

## 📄 License

MIT — see [LICENSE](LICENSE).
