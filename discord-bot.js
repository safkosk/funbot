// discord-bot.js — Discord bot + animated web casino (+ optional TikTok points).
// Runs locally (bot-config.json) or on a host like Railway (env vars).
// Run: node discord-bot.js
const path = require('path')
const fs = require('fs')

process.env.DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data')

let cfg = {}
try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'bot-config.json'), 'utf8')) } catch {}

const clean = v => (v && !/^PASTE_/.test(v)) ? v : ''
const botToken = process.env.BOT_TOKEN || clean(cfg.botToken)
const clientId = process.env.CLIENT_ID || clean(cfg.clientId)
const guildId  = process.env.GUILD_ID  || clean(cfg.guildId)

if (!botToken || !clientId) {
  console.error('\n❌ Missing bot token or client ID.')
  console.error('   Locally: fill bot-config.json.  On a host: set BOT_TOKEN and CLIENT_ID env vars.\n')
  process.exit(1)
}

const bot = require('./core/discordBot')
const web = require('./web/server')

// Railway/Render/etc. inject PORT — the public port must be the web casino.
const webPort = process.env.PORT || process.env.WEB_PORT || cfg.webPort || 3000
process.env.MIN_BET = String(process.env.MIN_BET || cfg.minBet || 1)

bot.startBot({
  botToken, clientId, guildId,
  currencyName: process.env.CURRENCY_NAME || cfg.currencyName || 'points',
  currencyEmoji: process.env.CURRENCY_EMOJI || cfg.currencyEmoji || '🪙',
  dailyAmount: process.env.DAILY_AMOUNT ?? cfg.dailyAmount ?? 100,
  minBet: process.env.MIN_BET,
  webPort,
  webUrl: process.env.WEB_URL || cfg.webUrl,
  // Enable only if "Server Members Intent" is ON in the Discord Developer Portal,
  // otherwise the bot fails to start with "disallowed intents".
  privilegedIntents: (process.env.PRIVILEGED_INTENTS || cfg.privilegedIntents) === 'true' || cfg.privilegedIntents === true,
}).then(() => {
  web.start({ port: webPort })
  console.log('\n✅ Bot online. Slash commands registering…')
  console.log(`🕹️  Web casino on port ${webPort}  (use /weblogin in Discord)`)

  // Optional TikTok Live points — only if a username is configured.
  const ttUser = process.env.TIKTOK_USERNAME || cfg.tiktokUsername
  if (ttUser) {
    const store = require('./core/store')
    const tiktok = require('./core/tiktok')
    tiktok.startTikTok(store, {
      username: ttUser,
      watchPerMin: process.env.WATCH_POINTS_PER_MIN || cfg.watchPerMin,
      activeWindowMin: process.env.WATCH_ACTIVE_WINDOW_MIN || cfg.activeWindowMin,
      giftPerCoin: process.env.GIFT_POINTS_PER_COIN || cfg.giftPerCoin,
      giftTable: cfg.giftTable,
    })
    console.log(`🎵 TikTok Live points enabled for @${String(ttUser).replace(/^@/, '')}`)
  }
}).catch(e => {
  console.error('\n❌ Failed to start:', e.message, '\n')
  process.exit(1)
})

process.on('unhandledRejection', e => console.error('[unhandledRejection]', e))
