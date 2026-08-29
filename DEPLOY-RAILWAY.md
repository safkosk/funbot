# Deploy FunBot Casino to Railway (always-on, one public URL)

This puts the **Discord bot + animated web casino** (and optional TikTok points) online 24/7
on a single Railway service with a fixed public URL — no need to keep your PC on.

## 0. What you'll end up with
- A URL like `https://funbot-casino-production.up.railway.app`
- Viewers run `/weblogin` in Discord → get that URL + a code → play.
- Points shared between the website and the Discord bot, saved on a Railway Volume.

## 1. Put the code in a GitHub repo
The `bot-config.json` (with your token) is **gitignored** — good, it will NOT be uploaded.
On the server you provide secrets as **environment variables** instead.

```bash
cd funbot
git init
git add .
git commit -m "FunBot casino"
# create an empty repo on github.com, then:
git remote add origin https://github.com/<you>/funbot.git
git push -u origin main
```

(If your repo root is `SafkoWare` instead of `funbot`, that's fine — you'll set the service
**Root Directory** to `funbot` in step 2.)

## 2. Create the Railway service
1. https://railway.app → **New Project → Deploy from GitHub repo** → pick the repo.
2. If the repo root isn't `funbot`, open the service **Settings → Root Directory** → `funbot`.
3. Build/start are already defined in `railway.json` + `nixpacks.toml` (start = `node discord-bot.js`).

## 3. Set environment variables (service → Variables)
Required:
- `BOT_TOKEN` — your Discord bot token
- `CLIENT_ID` — Discord Application ID (`1543327414237798482`)
- `GUILD_ID` — your server ID (for instant slash commands)
- `NODE_ENV` = `production`  ← makes the build skip the Electron dev-deps

Recommended:
- `CURRENCY_NAME` = `points`
- `CURRENCY_EMOJI` = `🪙`
- `DAILY_AMOUNT` = `100`
- `MIN_BET` = `1`

Optional (TikTok Live points):
- `TIKTOK_USERNAME` = your TikTok @ (no @)
- `WATCH_POINTS_PER_MIN`, `WATCH_ACTIVE_WINDOW_MIN`, `GIFT_POINTS_PER_COIN`

Set AFTER the first deploy (see step 5):
- `WEB_URL` — the public Railway URL, so `/weblogin` hands out the right link.

## 4. Add a Volume (so points aren't wiped on redeploy)
Service → **Volumes → New Volume**, mount path `/data`. Then add a variable:
- `DATA_DIR` = `/data`

Without this, Railway's filesystem resets on every deploy and all balances reset.

## 5. Deploy, then wire the public URL
1. Railway builds and starts it. Under **Settings → Networking → Generate Domain** to get your public URL.
2. Copy that URL into the `WEB_URL` variable (step 3) and let it redeploy.
3. Open the URL — the casino loads. Run `/weblogin` in Discord and it now points at the public site.

## Notes
- The bot connects to Discord's gateway and stays online as long as the service runs.
- Free trial credit runs it for a while; a Hobby plan keeps it always-on.
- Redeploys keep points because they're on the `/data` volume.
