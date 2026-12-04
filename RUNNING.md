# Running KakiFlow SG — quick card

| I want to… | Do this |
|---|---|
| Try it now, in a browser | `npm install` then `npm run dev` → http://localhost:3000 |
| Install it as a desktop app | `npm run build && npm start`, open http://localhost:3000, click the install icon in Chrome/Edge's address bar |
| Put it on my phone | Open the URL → Share → **Add to Home Screen** |
| Share co-broke booking links with other agents | **Deploy it** (Vercel free tier, ~10 min). A `localhost` link does not open on anyone else's device. |

Requires **Node.js 18.18+**. Check with `node --version`.

It runs with **no configuration at all** — without Supabase keys it boots in demo mode with
seeded Singapore sample data so every screen is populated.

Full detail, including environment variables and deployment, is in `README.md`.
