// store.js — JSON-backed points ledger, TikTok<->Discord links, XP, warns, config
const fs = require('fs')
const path = require('path')

// On Railway, mount a Volume at this path so data survives redeploys.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data')
const DATA_FILE = path.join(DATA_DIR, 'data.json')

const DEFAULT = {
  balances: {},   // canonicalId -> points   (canonicalId = discordId if linked, else "tt:<uniqueId>")
  links: {},      // tiktokUniqueId -> discordId
  names: {},      // tiktokUniqueId -> last known nickname
  pending: {},    // CODE -> { discordId, expires }
  xp: {},         // discordId -> { xp, level }
  warns: {},      // discordId -> [ { mod, reason, ts } ]
  config: {},     // guildId -> { ... }
  wagered: {},    // id -> total amount ever wagered
  stats: { giftsReceived: 0, pointsAwarded: 0 },
}

let db = null
let saveTimer = null

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    db = { ...DEFAULT, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }
  } catch {
    db = JSON.parse(JSON.stringify(DEFAULT))
  }
  return db
}

function save() {
  // debounce writes so a burst of gift/chat events doesn't hammer the disk
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), 'utf8')
    } catch (e) { console.error('[store] save failed:', e.message) }
  }, 800)
}

if (!db) load()

// ── canonical id resolution ───────────────────────────────────────────────
// Points earned on TikTok live to a uniqueId flow to the linked Discord id if present.
function canonicalForTikTok(uniqueId) {
  const linked = db.links[uniqueId]
  return linked ? linked : `tt:${uniqueId}`
}

// ── balances ──────────────────────────────────────────────────────────────
function getBalance(id) { return db.balances[id] || 0 }

function addPoints(id, amount) {
  db.balances[id] = Math.max(0, Math.round((db.balances[id] || 0) + amount))
  save()
  return db.balances[id]
}

function setBalance(id, amount) {
  db.balances[id] = Math.max(0, Math.round(amount))
  save()
  return db.balances[id]
}

// award to a tiktok viewer (resolves link automatically)
function awardTikTok(uniqueId, nickname, amount) {
  if (nickname) db.names[uniqueId] = nickname
  const id = canonicalForTikTok(uniqueId)
  db.stats.pointsAwarded += amount
  return addPoints(id, amount)
}

// ── wagered totals ──────────────────────────────────────────────────────────
function recordWager(id, amount) {
  if (!id || !amount) return
  db.wagered[id] = (db.wagered[id] || 0) + Math.round(amount)
  save()
}
function getWagered(id) { return db.wagered[id] || 0 }
function topWagered(n = 10) {
  return Object.entries(db.wagered).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id, wagered]) => ({ id, wagered }))
}

function topBalances(n = 10) {
  return Object.entries(db.balances)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([id, points]) => ({ id, points }))
}

// ── linking ────────────────────────────────────────────────────────────────
function genCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return `FUN-${s}`
}

function createLinkCode(discordId) {
  // remove any old codes for this user
  for (const c of Object.keys(db.pending)) {
    if (db.pending[c].discordId === discordId) delete db.pending[c]
  }
  const code = genCode()
  db.pending[code] = { discordId, expires: Date.now() + 15 * 60 * 1000 }
  save()
  return code
}

// Called for every TikTok chat message. If the text matches a pending code,
// links that TikTok account to the Discord user and merges any pending balance.
// Returns { discordId, uniqueId } on success, else null.
function tryClaimCode(uniqueId, nickname, text) {
  const code = String(text || '').trim().toUpperCase()
  const entry = db.pending[code]
  if (!entry) return null
  if (Date.now() > entry.expires) { delete db.pending[code]; save(); return null }

  const discordId = entry.discordId
  db.links[uniqueId] = discordId
  if (nickname) db.names[uniqueId] = nickname

  // merge any points earned before linking (stored under tt:<uniqueId>)
  const ttKey = `tt:${uniqueId}`
  if (db.balances[ttKey]) {
    db.balances[discordId] = (db.balances[discordId] || 0) + db.balances[ttKey]
    delete db.balances[ttKey]
  }
  delete db.pending[code]
  save()
  return { discordId, uniqueId }
}

function tiktokForDiscord(discordId) {
  const found = Object.entries(db.links).find(([, d]) => d === discordId)
  return found ? found[0] : null
}

function unlink(discordId) {
  let removed = null
  for (const [uid, d] of Object.entries(db.links)) {
    if (d === discordId) { removed = uid; delete db.links[uid] }
  }
  save()
  return removed
}

// ── XP / leveling ────────────────────────────────────────────────────────────
function xpNeeded(level) { return 5 * level * level + 50 * level + 100 }

function addXp(discordId, amount) {
  const rec = db.xp[discordId] || { xp: 0, level: 0 }
  rec.xp += amount
  let leveledUp = false
  while (rec.xp >= xpNeeded(rec.level)) {
    rec.xp -= xpNeeded(rec.level)
    rec.level++
    leveledUp = true
  }
  db.xp[discordId] = rec
  save()
  return { ...rec, leveledUp, need: xpNeeded(rec.level) }
}

function getXp(discordId) {
  const rec = db.xp[discordId] || { xp: 0, level: 0 }
  return { ...rec, need: xpNeeded(rec.level) }
}

function topXp(n = 10) {
  return Object.entries(db.xp)
    .sort((a, b) => (b[1].level - a[1].level) || (b[1].xp - a[1].xp))
    .slice(0, n)
    .map(([id, v]) => ({ id, ...v }))
}

// ── warns ────────────────────────────────────────────────────────────────────
function addWarn(discordId, mod, reason) {
  db.warns[discordId] = db.warns[discordId] || []
  db.warns[discordId].push({ mod, reason, ts: Date.now() })
  save()
  return db.warns[discordId].length
}
function getWarns(discordId) { return db.warns[discordId] || [] }
function clearWarns(discordId) { delete db.warns[discordId]; save() }

// ── config ────────────────────────────────────────────────────────────────────
function getConfig(guildId) { return db.config[guildId] || {} }
function setConfig(guildId, patch) {
  db.config[guildId] = { ...(db.config[guildId] || {}), ...patch }
  save()
  return db.config[guildId]
}

function raw() { return db }

module.exports = {
  load, save, raw,
  getBalance, addPoints, setBalance, awardTikTok, topBalances,
  recordWager, getWagered, topWagered,
  canonicalForTikTok,
  createLinkCode, tryClaimCode, tiktokForDiscord, unlink,
  addXp, getXp, topXp,
  addWarn, getWarns, clearWarns,
  getConfig, setConfig,
  nameFor: (uid) => db.names[uid] || uid,
}
