<p align="center">
  <img src="public/connectai-green.svg" alt="ConnectAI logo" width="76">
</p>

<h1 align="center">ConnectAI</h1>

<p align="center"><strong>Direct and group messaging, with file sharing and an optional Gemini assistant</strong></p>

<p align="center">
  <a href="https://talk-on-connectai.vercel.app/"><img alt="Open ConnectAI on Vercel" src="https://img.shields.io/badge/Live_Demo-Vercel-15803D?style=for-the-badge&amp;logo=vercel&amp;logoColor=white"></a>
  <img alt="React frontend" src="https://img.shields.io/badge/Frontend-React-087EA4?style=for-the-badge&amp;logo=react&amp;logoColor=white">
  <img alt="Express API" src="https://img.shields.io/badge/API-Express-222222?style=for-the-badge&amp;logo=express&amp;logoColor=white">
  <img alt="Socket.IO" src="https://img.shields.io/badge/Chat-Socket.IO-111827?style=for-the-badge&amp;logo=socketdotio&amp;logoColor=white">
  <img alt="Neon PostgreSQL" src="https://img.shields.io/badge/Database-Neon_PostgreSQL-336791?style=for-the-badge&amp;logo=postgresql&amp;logoColor=white">
</p>

---

## 📌 Overview

ConnectAI is a full-stack web app for one-to-one and group conversations. Create an account to start with a clean inbox, find a contact, and share messages or files. The interface supports a light theme and a black-and-green dark theme.

**[Open the live deployment ↗](https://talk-on-connectai.vercel.app/)**

Hosted sign-in and profile photo uploads have been verified. Socket.IO messaging passed local two-account tests; end-to-end WebSocket delivery on the public deployment is still being verified. The Gemini assistant is optional and is not enabled on the hosted demo.

## ✨ Key features

- 💬 **Direct and group chat:** send messages, reply in context, react with emoji, edit or delete your messages, and search a conversation.
- ⚡ **Live updates:** Socket.IO powers message delivery, typing, presence, and read receipts. PostgreSQL shares events across server instances.
- 📎 **Files and profiles:** share images, PDFs, text, or audio. Cloudinary stores hosted files, and the API checks access to chat attachments. Set a profile photo and bio from Settings.
- 🔒 **Contact controls:** hide your profile from search, require invites, block contacts, or report a message.
- 🎨 **Workspace preferences:** switch themes, pin or mute chats, archive conversations, and change group details if you are an admin.
- 🤖 **Optional Gemini tools:** summarize a conversation, draft or translate a reply, or ask about a document. The interface shows the context before sending it to Gemini.

## 🛠️ Technology stack

| Layer | Technologies |
| --- | --- |
| Interface | React 19, JavaScript (JSX), Vite, Tailwind CSS, Framer Motion, Lucide |
| API | Node.js, Express 5, Helmet, CORS, express-rate-limit |
| Authentication | Email/password, bcryptjs, signed JWTs with database-backed sessions |
| Messaging | Socket.IO, WebSockets, Socket.IO PostgreSQL adapter |
| Database | Neon PostgreSQL on Vercel, PostgreSQL driver `pg`, MongoDB for local development |
| File handling | Multer, Cloudinary for hosted uploads, local disk in development |
| AI | Google Gemini API, optional |
| Deployment and tests | Vercel Functions, npm, Node.js test runner |

## 🏗️ Architecture

```mermaid
flowchart LR
    User["Browser"] --> UI["React + Vite"]
    UI -->|"Same-origin API"| API["Express on Vercel"]
    UI <-->|"Socket.IO"| API
    API --> DB[("Neon PostgreSQL")]
    API --> Files[("Cloudinary")]
    API -.-> AI["Gemini, when configured"]

    classDef app fill:#dcfce7,stroke:#16a34a,color:#14532d;
    classDef storage fill:#dbeafe,stroke:#2563eb,color:#172554;
    class UI,API app;
    class DB,Files storage;
```

PostgreSQL keeps accounts, sessions, chats, and message history. Cloudinary holds uploaded file bytes. The same-origin API serves chat attachments only after checking conversation access.

## 🚀 Run locally

Use **Node.js 22.12–24**, **npm**, and a running **MongoDB Community Server**. If you prefer Docker, start MongoDB with this command:

```sh
docker run -d --name connectai-mongo -p 127.0.0.1:27017:27017 -v connectai-mongo-data:/data/db mongo:8.0
```

In the project folder on Windows PowerShell:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd ci
npm.cmd run dev
```

On macOS or Linux, use `cp -n .env.example .env`, `npm ci`, and `npm run dev`.

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). The Vite dev server forwards API and Socket.IO requests to Express on port 3107. To try a conversation with two regular accounts, use separate browser profiles or a normal and an incognito window. The optional local demo requires `DEMO_MODE=true`; it is off on Vercel.

## ☁️ Deployment

The frontend and Express API run on the same Vercel project. The current deployment uses Neon and Cloudinary, not Render.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Pooled Neon PostgreSQL connection |
| `DATABASE_URL_UNPOOLED` | Direct Neon connection for PostgreSQL notifications |
| `JWT_SECRET` | Server-side JWT signing secret of at least 32 characters |
| `CLOUDINARY_URL` | Server-side Cloudinary configuration |
| `FRONTEND_ORIGIN` | Exact HTTPS production origin, if set explicitly |
| `GEMINI_API_KEY` | Optional server-side key for live Gemini features |

Use the **Vite** preset, **`npm run build:vercel`** as the build command, and **`dist`** as the output directory. Keep Fluid compute enabled and use separate database credentials for previews. The hosted upload limit is **4 MB**. Keep all credentials out of Git; use `.env.example` as a template only.

## 🧪 Tests

```sh
npm test
npm run build:vercel
```

Tests cover registration, sign-in, chat membership, messaging, profile uploads, and persistence. Tests default to local MongoDB; set `TEST_POSTGRES_URL` to a **disposable local PostgreSQL server** for the PostgreSQL and cross-instance Socket.IO checks. Hosted deployments should also be checked through `/api/health` and with two test accounts.

## 📁 Project structure

| Path | Purpose |
| --- | --- |
| `src/` | React workspace, chat interface, settings, and styles |
| `server/` | API routes, auth, Socket.IO, and data/media services |
| `api/connectai.js` | Vercel Node.js Function entry point |
| `public/` | ConnectAI logo, fonts, and local demo artwork |
| `test/` | Integration tests |
| `vercel.json` | Vercel routing and security headers |

## ⚖️ License

Released under the [MIT License](LICENSE).
