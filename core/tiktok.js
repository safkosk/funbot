// tiktok.js — connects to a TikTok LIVE, awards points for watch time + gifts,
// and emits activity to the shared bus (for the app UI + OBS overlays).
// Uses tiktok-live-connector (unofficial webcast). No API key; account must be LIVE.
const pkg = require('tiktok-live-connector')
const Connection = pkg.WebcastPushConnection || pkg.TikTokLiveConnection
const bus = require('./bus')

let conn = null
let username = null
let connected = false
let reconnectTimer = null
let watchTimer = null
const activeViewers = new Map() // uniqueId -> { nickname, lastActive }

function markActive(uniqueId, nickname) {
  if (!uniqueId) return
  activeViewers.set(uniqueId, { nickname: nickname || uniqueId, lastActive: Date.now() })
}

function feed(type, data) { bus.emit('feed', { type, ts: Date.now(), ...data }) }
function pushStatus() {
  bus.emit('status', { enabled: !!username, username, connected, activeViewers: activeViewers.size })
}

// store: core/store.js. cfg: { username, watchPerMin, activeWindowMin, giftPerCoin }
function startTikTok(store, cfg = {}) {
  stopTikTok()
  username = (cfg.username || process.env.TIKTOK_USERNAME || '').replace(/^@/, '')
  const watchPerMin = Number(cfg.watchPerMin ?? process.env.WATCH_POINTS_PER_MIN ?? 1)
  const activeWindowMs = Number(cfg.activeWindowMin ?? process.env.WATCH_ACTIVE_WINDOW_MIN ?? 5) * 60000
  const giftPerCoin = Number(cfg.giftPerCoin ?? process.env.GIFT_POINTS_PER_COIN ?? 1)
  const giftTable = cfg.giftTable || {} // { giftName: pointsOverride }

  if (!username) {
    console.log('[tiktok] no username set — disabled')
    pushStatus()
    return status
  }

  function build() {
    conn = new Connection(username, {
      processInitialData: false,
      enableExtendedGiftInfo: true,
      requestPollingIntervalMs: 2000,
    })

    conn.on('chat', d => {
      markActive(d.uniqueId, d.nickname)
      feed('chat', { user: d.nickname, uniqueId: d.uniqueId, text: d.comment })
      const linked = store.tryClaimCode(d.uniqueId, d.nickname, d.comment)
      if (linked) {
        bus.emit('link', { ...linked, nickname: d.nickname })
        feed('link', { user: d.nickname, uniqueId: d.uniqueId, discordId: linked.discordId })
      }
    })

    conn.on('like', d => { markActive(d.uniqueId, d.nickname) })
    conn.on('member', d => { markActive(d.uniqueId, d.nickname); feed('join', { user: d.nickname, uniqueId: d.uniqueId }) })
    conn.on('social', d => {
      markActive(d.uniqueId, d.nickname)
      const kind = /follow/i.test(d.displayType || '') ? 'follow' : 'share'
      feed(kind, { user: d.nickname, uniqueId: d.uniqueId })
    })

    conn.on('gift', d => {
      markActive(d.uniqueId, d.nickname)
      if (d.giftType === 1 && !d.repeatEnd) return // wait for streak end
      const count = d.repeatCount || 1
      const coins = (d.diamondCount || 0) * count
      const override = giftTable[d.giftName]
      const points = override != null ? Math.round(override * count) : Math.round(coins * giftPerCoin)
      if (points <= 0) return
      const total = store.awardTikTok(d.uniqueId, d.nickname, points)
      store.raw().stats.giftsReceived += 1
      feed('gift', { user: d.nickname, uniqueId: d.uniqueId, gift: d.giftName || 'gift', count, coins, points, balance: total })
      bus.emit('points', { uniqueId: d.uniqueId, user: d.nickname, delta: points, balance: total, reason: 'gift' })
    })

    conn.on('connected', () => { connected = true; console.log(`[tiktok] connected @${username}`); feed('system', { text: `Connected to @${username}'s live` }); pushStatus() })
    conn.on('disconnected', () => { connected = false; feed('system', { text: 'Disconnected' }); pushStatus(); scheduleReconnect() })
    conn.on('streamEnd', () => { connected = false; feed('system', { text: 'Stream ended' }); pushStatus(); scheduleReconnect() })
    conn.on('error', e => console.error('[tiktok] error:', e?.message || e))
  }

  function connect() {
    build()
    conn.connect().then(state => { console.log('[tiktok] roomId', state.roomId) })
      .catch(err => { feed('system', { text: `Offline (${err?.message || 'not live'}), retrying…` }); pushStatus(); scheduleReconnect(30000) })
  }

  function scheduleReconnect(delay = 15000) {
    clearTimeout(reconnectTimer)
    reconnectTimer = setTimeout(connect, delay)
  }

  watchTimer = setInterval(() => {
    if (!connected) return
    const now = Date.now()
    let rewarded = 0
    for (const [uid, v] of activeViewers) {
      if (now - v.lastActive > activeWindowMs) { activeViewers.delete(uid); continue }
      store.awardTikTok(uid, v.nickname, watchPerMin)
      rewarded++
    }
    if (rewarded) { feed('watch', { count: rewarded, each: watchPerMin }); pushStatus() }
  }, 60000)

  connect()
  return status
}

function stopTikTok() {
  clearTimeout(reconnectTimer)
  clearInterval(watchTimer)
  try { conn?.disconnect?.() } catch {}
  conn = null; connected = false; activeViewers.clear()
}

const status = {
  status: () => ({ enabled: !!username, username, connected, activeViewers: activeViewers.size }),
  reconnect: () => { stopTikTok(); },
}

module.exports = { startTikTok, stopTikTok, status: () => status.status() }
