// main.js — Electron main process for FunBot Studio.
// Boots the Discord bot + TikTok listener in-process, serves OBS overlays, and
// bridges the shared event bus to the dashboard UI.
const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const http = require('http')

// Persist data + config under Electron's userData so it survives app restarts.
const USER_DIR = app.getPath('userData')
process.env.DATA_DIR = path.join(USER_DIR, 'data')
const CONFIG_FILE = path.join(USER_DIR, 'config.json')

// require core AFTER DATA_DIR is set (store reads it on load)
const store = require('./core/store')
const bus = require('./core/bus')
const bot = require('./core/discordBot')
const tiktok = require('./core/tiktok')

const DEFAULT_CONFIG = {
  botToken: '', clientId: '', guildId: '',
  tiktokUsername: '',
  currencyName: 'points', currencyEmoji: '🪙',
  dailyAmount: 100, minBet: 1,
  watchPerMin: 1, activeWindowMin: 5, giftPerCoin: 1,
  giftTable: {},        // { "Rose": 5, "Galaxy": 1000 }
  overlayPort: 7788,
}

function loadConfig() {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) } }
  catch { return { ...DEFAULT_CONFIG } }
}
function saveConfig(cfg) {
  fs.mkdirSync(USER_DIR, { recursive: true })
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8')
}

let config = loadConfig()
let win = null
let overlayServer = null
const sseClients = new Set()
const recentFeed = []       // ring buffer for the UI
const recentWinners = []    // for winners overlay
let lastGift = null

// ── forward bus → renderer + overlays ─────────────────────────────────────────
function broadcastSSE(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of sseClients) { try { res.write(payload) } catch {} }
}
function toRenderer(channel, data) { if (win && !win.isDestroyed()) win.webContents.send(channel, data) }

bus.on('feed', e => {
  recentFeed.unshift(e); if (recentFeed.length > 200) recentFeed.pop()
  if (e.type === 'gift') { lastGift = e; broadcastSSE('gift', e) }
  toRenderer('feed', e)
  broadcastSSE('feed', e)
})
bus.on('winner', e => {
  recentWinners.unshift(e); if (recentWinners.length > 50) recentWinners.pop()
  toRenderer('winner', e); broadcastSSE('winner', e)
})
bus.on('status', s => toRenderer('status', s))
bus.on('points', p => toRenderer('points', p))

// ── overlay HTTP server ───────────────────────────────────────────────────────
function resolveName(id) {
  if (id.startsWith('tt:')) return '🎵 ' + store.nameFor(id.slice(3))
  return 'User ' + id.slice(-4)
}
function leaderboardJSON(n = 10) {
  return store.topBalances(n).map(r => ({ id: r.id, name: resolveName(r.id), points: r.points }))
}

function startOverlayServer() {
  stopOverlayServer()
  overlayServer = http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost`)
    const p = url.pathname
    // SSE stream
    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' })
      res.write('\n')
      sseClients.add(res)
      req.on('close', () => sseClients.delete(res))
      return
    }
    // JSON APIs
    if (p === '/api/leaderboard') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      return res.end(JSON.stringify(leaderboardJSON(Number(url.searchParams.get('n')) || 10)))
    }
    if (p === '/api/latest-gift') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      return res.end(JSON.stringify(lastGift || {}))
    }
    if (p === '/api/winners') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
      return res.end(JSON.stringify(recentWinners.slice(0, 10)))
    }
    // static overlay pages
    const map = { '/': 'index.html', '/leaderboard': 'leaderboard.html', '/latest-gift': 'latest-gift.html', '/winners': 'winners.html' }
    const file = map[p] || p.replace(/^\//, '')
    const full = path.join(__dirname, 'overlays', path.basename(file))
    fs.readFile(full, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found') }
      const ext = path.extname(full)
      const ct = ext === '.html' ? 'text/html' : ext === '.css' ? 'text/css' : ext === '.js' ? 'text/javascript' : 'text/plain'
      res.writeHead(200, { 'Content-Type': ct })
      res.end(buf)
    })
  })
  overlayServer.listen(config.overlayPort, () => console.log(`[overlay] http://localhost:${config.overlayPort}`))
  overlayServer.on('error', e => console.error('[overlay] server error:', e.message))
}
function stopOverlayServer() { try { overlayServer?.close() } catch {} overlayServer = null }

// ── service lifecycle ─────────────────────────────────────────────────────────
let servicesUp = false
async function startServices() {
  if (servicesUp) return { ok: true, already: true }
  try {
    await bot.startBot({
      botToken: config.botToken, clientId: config.clientId, guildId: config.guildId,
      currencyName: config.currencyName, currencyEmoji: config.currencyEmoji,
      dailyAmount: config.dailyAmount, minBet: config.minBet,
    })
    tiktok.startTikTok(store, {
      username: config.tiktokUsername,
      watchPerMin: config.watchPerMin, activeWindowMin: config.activeWindowMin,
      giftPerCoin: config.giftPerCoin, giftTable: config.giftTable,
    })
    servicesUp = true
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}
async function stopServices() {
  await bot.stopBot(); tiktok.stopTikTok(); servicesUp = false
  return { ok: true }
}

// ── IPC ───────────────────────────────────────────────────────────────────────
ipcMain.handle('get-config', () => config)
ipcMain.handle('save-config', (_e, patch) => { config = { ...config, ...patch }; saveConfig(config); return config })
ipcMain.handle('start-services', () => startServices())
ipcMain.handle('stop-services', () => stopServices())
ipcMain.handle('restart-services', async () => { await stopServices(); return startServices() })
ipcMain.handle('get-state', () => ({
  services: servicesUp, bot: bot.botStatus(), tiktok: tiktok.status(),
  leaderboard: leaderboardJSON(15), feed: recentFeed.slice(0, 100), winners: recentWinners.slice(0, 20),
  overlayPort: config.overlayPort,
}))
ipcMain.handle('adjust-points', (_e, { id, amount }) => ({ balance: store.addPoints(id, Number(amount)) }))
ipcMain.handle('set-points', (_e, { id, amount }) => ({ balance: store.setBalance(id, Number(amount)) }))
ipcMain.handle('open-external', (_e, url) => shell.openExternal(url))

// ── window ──────────────────────────────────────────────────────────────────
function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 900, minHeight: 600,
    backgroundColor: '#0d1117', title: 'FunBot Studio',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  })
  win.removeMenu()
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
}

app.whenReady().then(() => {
  startOverlayServer()
  createWindow()
  // auto-start services if a token is already configured
  if (config.botToken && config.clientId) startServices()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => { stopOverlayServer() })
