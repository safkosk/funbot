// auth.js — shared login-code + session store for the web casino.
// Lives in the same process as the bot, so codes created by /weblogin are
// immediately redeemable by the website.
const crypto = require('crypto')

const loginCodes = new Map() // CODE -> { discordId, expires }
const sessions = new Map()   // token -> { discordId }

function genCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let k = 0; k < 5; k++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

// Called by the Discord /weblogin command.
function createLoginCode(discordId) {
  for (const [c, v] of loginCodes) if (v.discordId === discordId) loginCodes.delete(c)
  const code = genCode()
  loginCodes.set(code, { discordId, expires: Date.now() + 10 * 60 * 1000 })
  return code
}

// Called by the website when a player enters their code. Returns a session token.
function redeem(code) {
  const entry = loginCodes.get(String(code || '').trim().toUpperCase())
  if (!entry) return null
  if (Date.now() > entry.expires) { loginCodes.delete(code); return null }
  loginCodes.delete(String(code).trim().toUpperCase())
  const token = crypto.randomBytes(24).toString('hex')
  sessions.set(token, { discordId: entry.discordId })
  return { token, discordId: entry.discordId }
}

function userForToken(token) {
  const s = sessions.get(token)
  return s ? s.discordId : null
}

module.exports = { createLoginCode, redeem, userForToken }
