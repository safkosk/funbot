// headless.js — run the bot + TikTok + overlay server WITHOUT the desktop UI.
// Useful for hosting the bot on a server (e.g. Railway) while using env vars.
// Config comes from environment variables (see .env.example).
const path = require('path')
const http = require('http')
const fs = require('fs')

process.env.DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data')
const store = require('./core/store')
const bus = require('./core/bus')
const bot = require('./core/discordBot')
const tiktok = require('./core/tiktok')

const PORT = Number(process.env.OVERLAY_PORT || process.env.PORT || 7788)
const recentWinners = []
let lastGift = null
const sse = new Set()

bus.on('winner', w => { recentWinners.unshift(w); if (recentWinners.length > 50) recentWinners.pop(); push('winner', w) })
bus.on('feed', e => { if (e.type === 'gift') { lastGift = e; push('gift', e) } push('feed', e) })
function push(ev, d) { const s = `event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`; for (const r of sse) { try { r.write(s) } catch {} } }
function name(id) { return id.startsWith('tt:') ? '🎵 ' + store.nameFor(id.slice(3)) : 'User ' + id.slice(-4) }

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost'); const p = u.pathname
  if (p === '/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' }); res.write('\n'); sse.add(res); req.on('close', () => sse.delete(res)); return }
  if (p === '/api/leaderboard') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(store.topBalances(10).map(r => ({ id: r.id, name: name(r.id), points: r.points })))) }
  if (p === '/api/latest-gift') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(lastGift || {})) }
  if (p === '/api/winners') { res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end(JSON.stringify(recentWinners.slice(0, 10))) }
  const map = { '/leaderboard': 'leaderboard.html', '/latest-gift': 'latest-gift.html', '/winners': 'winners.html' }
  const file = map[p]
  if (file) { return fs.readFile(path.join(__dirname, 'overlays', file), (e, b) => { if (e) { res.writeHead(404); return res.end() } res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(b) }) }
  res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('FunBot headless OK')
}).listen(PORT, () => console.log(`[overlay] http://localhost:${PORT}`))

;(async () => {
  await bot.startBot({
    botToken: process.env.BOT_TOKEN, clientId: process.env.CLIENT_ID, guildId: process.env.GUILD_ID,
    currencyName: process.env.CURRENCY_NAME, currencyEmoji: process.env.CURRENCY_EMOJI,
    dailyAmount: process.env.DAILY_AMOUNT, minBet: process.env.MIN_BET,
  })
  tiktok.startTikTok(store, {
    username: process.env.TIKTOK_USERNAME,
    watchPerMin: process.env.WATCH_POINTS_PER_MIN, activeWindowMin: process.env.WATCH_ACTIVE_WINDOW_MIN,
    giftPerCoin: process.env.GIFT_POINTS_PER_COIN,
  })
})().catch(e => { console.error(e); process.exit(1) })

process.on('unhandledRejection', e => console.error('[unhandledRejection]', e))
