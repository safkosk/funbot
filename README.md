# FunBot Studio 🎰🎵

A **desktop app** (like TikFinity) that connects to your **TikTok LIVE**, lets viewers earn
**points** by watching + sending gifts, and lets them **gamble** those points on your Discord
(roulette, slots, coinflip, dice). Includes a live dashboard and **OBS overlays**.

## What's inside

- **Desktop dashboard** (Electron) with four tabs:
  - 📡 **Live Feed** — real-time gifts, comments, follows, links, watch-time payouts
  - 🪙 **Points** — leaderboard + balances, manually add/remove points per user
  - 🖥️ **Overlays** — copy OBS browser-source URLs
  - ⚙️ **Settings** — Discord token, TikTok username, earning rates, gift values, gambling — no env files needed
- **TikTok → points**: watch time (per minute active) + gifts (scaled by coin value, or custom per-gift values)
- **Secure linking**: viewer runs `/link` in Discord → gets a code → types it in the live chat → points move to their Discord account (points earned before linking are merged automatically)
- **Discord bot**: `/roulette` `/slots` `/coinflip` `/dice` `/balance` `/daily` `/give` `/leaderboard` `/rank` `/levels`, moderation (`/kick` `/ban` `/timeout` `/purge` `/warn`), utility (`/ping` `/userinfo` `/serverinfo` `/poll`), `/config`, `/addpoints`
- **OBS overlays** (transparent, auto-updating): Leaderboard, Latest Gifter, Recent Winners

## Run the app (development)

```bash
cd funbot
npm install
npm start
```

Then in **Settings**, fill in:
- **Bot Token** + **Application (Client) ID** from <https://discord.com/developers/applications>
  (enable **Server Members** + **Message Content** intents; invite with `bot` + `applications.commands`)
- **Test Server (Guild) ID** — optional, makes slash commands appear instantly while testing
- **TikTok Username** — the account whose live to watch (no `@`)

Click **Save & Restart services**, then **▶ Start**. Go live on TikTok and it connects automatically
(it retries every ~30s while you're offline).

## Build a Windows installer (.exe)

```bash
npm run build
```

Produces an installer in `dist/` (NSIS, like SXS Tweaks).

## OBS overlays

The app runs a local server (default port **7788**). In OBS add a **Browser Source** with:

- Leaderboard: `http://localhost:7788/leaderboard`
- Latest gifter: `http://localhost:7788/latest-gift`
- Recent winners: `http://localhost:7788/winners`

(Copy buttons for these are on the Overlays tab.)

## Data & persistence

Points, links, XP and config are saved under Electron's userData folder
(`%APPDATA%/FunBot Studio/`), so they survive app restarts.

## Optional: headless / server mode

To run just the bot + overlays on a server (e.g. Railway) without the UI, use env vars
(see `.env.example`) and:

```bash
npm run bot
```

## Notes / limits

- TikTok Live uses the unofficial `tiktok-live-connector` (webcast) — no API key, but it can break
  if TikTok changes their protocol; keep it updated.
- Gambling payouts have a small house edge (roulette ≈ 4%). Tune multipliers in `core/games.js`
  and earning rates in Settings.
