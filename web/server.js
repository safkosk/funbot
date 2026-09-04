// server.js — HTTP server for the animated web casino.
// Server-authoritative: outcomes are decided here with games.js; the browser
// only animates to the result it's given. Shares the bot's in-process store.
const http = require('http')
const fs = require('fs')
const path = require('path')
const store = require('../core/store')
const games = require('../core/games')
const auth = require('./auth')

const PUBLIC = path.join(__dirname, 'public')
const MIN_BET = Number(process.env.MIN_BET || 1)

// per-session blackjack hands
const bjHands = new Map() // token -> { amount, player[], dealer[] }

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
  res.end(JSON.stringify(obj))
}
function body(req) {
  return new Promise(resolve => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { resolve(JSON.parse(d || '{}')) } catch { resolve({}) } }) })
}
function auth_user(req) { return auth.userForToken(req.headers['x-token']) }

function betCheck(uid, amount) {
  const amt = String(amount).toLowerCase() === 'all' ? store.getBalance(uid) : Math.floor(Number(amount))
  if (!Number.isFinite(amt) || amt < MIN_BET) return { err: `Minimum bet is ${MIN_BET}.` }
  if (store.getBalance(uid) < amt) return { err: 'Not enough points.' }
  return { amt }
}

async function api(req, res, pathname) {
  // login: exchange a /weblogin code for a session token
  if (pathname === '/api/login' && req.method === 'POST') {
    const { code } = await body(req)
    const r = auth.redeem(code)
    if (!r) return send(res, 401, { error: 'Invalid or expired code. Run /weblogin in Discord.' })
    return send(res, 200, { token: r.token, userId: r.discordId, balance: store.getBalance(r.discordId) })
  }

  const uid = auth_user(req)
  if (!uid) return send(res, 401, { error: 'Not logged in.' })

  if (pathname === '/api/me') return send(res, 200, { userId: uid, balance: store.getBalance(uid) })

  if (pathname === '/api/roulette' && req.method === 'POST') {
    const { bet, number, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playRoulette({ type: bet, number: Number(number) }, c.amt)
    if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }

  if (pathname === '/api/slots' && req.method === 'POST') {
    const { amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playSlots(c.amt)
    if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }

  if (pathname === '/api/crash' && req.method === 'POST') {
    const { target, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playCrash(Number(target), c.amt)
    if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }

  if (pathname === '/api/coinflip' && req.method === 'POST') {
    const { side, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playCoinflip(side, c.amt); if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }
  if (pathname === '/api/dice' && req.method === 'POST') {
    const { guess, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playDice(Number(guess), c.amt); if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }
  if (pathname === '/api/cups' && req.method === 'POST') {
    const { pick, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playCups(Number(pick), c.amt); if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }
  if (pathname === '/api/dostihy' && req.method === 'POST') {
    const { pick, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playRace(Number(pick), c.amt); if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }
  if (pathname === '/api/higherlower' && req.method === 'POST') {
    const { guess, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playHigherLower(guess, c.amt); if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }

  if (pathname === '/api/plinko' && req.method === 'POST') {
    const { rows, risk, amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const r = games.playPlinko(Number(rows) || 16, risk || 'medium', c.amt)
    if (r.payout) store.addPoints(uid, r.payout)
    return send(res, 200, { ...r, amount: c.amt, balance: store.getBalance(uid) })
  }
  if (pathname === '/api/plinko/table') {
    const url = new URL(req.url, 'http://localhost')
    return send(res, 200, { table: games.plinkoTable(Number(url.searchParams.get('rows')) || 16, url.searchParams.get('risk') || 'medium') })
  }

  // ── Blackjack (stateful) ──
  if (pathname === '/api/bj/start' && req.method === 'POST') {
    const { amount } = await body(req)
    const c = betCheck(uid, amount); if (c.err) return send(res, 400, { error: c.err })
    store.addPoints(uid, -c.amt); store.recordWager(uid, c.amt)
    const g = { amount: c.amt, player: [games.drawCard(), games.drawCard()], dealer: [games.drawCard(), games.drawCard()] }
    bjHands.set(req.headers['x-token'], g)
    const natural = games.isBlackjack(g.player)
    let result = null, net = -c.amt
    if (natural) { const win = Math.floor(c.amt * 2.5); store.addPoints(uid, win); net = win - c.amt; result = 'blackjack'; bjHands.delete(req.headers['x-token']) }
    return send(res, 200, {
      player: g.player, dealer: natural ? g.dealer : [g.dealer[0]], playerValue: games.handValue(g.player),
      dealerValue: natural ? games.handValue(g.dealer) : null, result, net, balance: store.getBalance(uid), amount: c.amt,
    })
  }
  if (pathname === '/api/bj/hit' && req.method === 'POST') {
    const g = bjHands.get(req.headers['x-token']); if (!g) return send(res, 400, { error: 'No active hand.' })
    g.player.push(games.drawCard())
    const pv = games.handValue(g.player)
    if (pv > 21) { bjHands.delete(req.headers['x-token']); return send(res, 200, { player: g.player, playerValue: pv, bust: true, result: 'lose', net: -g.amount, balance: store.getBalance(uid) }) }
    return send(res, 200, { player: g.player, playerValue: pv, bust: false })
  }
  if (pathname === '/api/bj/stand' && req.method === 'POST') {
    const g = bjHands.get(req.headers['x-token']); if (!g) return send(res, 400, { error: 'No active hand.' })
    while (games.handValue(g.dealer) < 17) g.dealer.push(games.drawCard())
    const pv = games.handValue(g.player), dv = games.handValue(g.dealer)
    bjHands.delete(req.headers['x-token'])
    let result, net = -g.amount
    if (dv > 21 || pv > dv) { const win = g.amount * 2; store.addPoints(uid, win); net = win - g.amount; result = 'win' }
    else if (pv === dv) { store.addPoints(uid, g.amount); net = 0; result = 'push' }
    else result = 'lose'
    return send(res, 200, { dealer: g.dealer, dealerValue: dv, playerValue: pv, result, net, balance: store.getBalance(uid) })
  }

  return send(res, 404, { error: 'Unknown endpoint' })
}

function serveStatic(res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '')
  const full = path.join(PUBLIC, path.normalize(file).replace(/^(\.\.[/\\])+/, ''))
  fs.readFile(full, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found') }
    const ext = path.extname(full)
    const ct = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'text/plain'
    res.writeHead(200, { 'Content-Type': ct }); res.end(buf)
  })
}

function start({ port = 3000 } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname.startsWith('/api/')) return api(req, res, url.pathname).catch(e => { console.error('[web]', e); send(res, 500, { error: 'Server error' }) })
    serveStatic(res, url.pathname)
  })
  server.listen(port, () => console.log(`[web] Casino at http://localhost:${port}`))
  server.on('error', e => console.error('[web] server error:', e.message))
  return server
}

module.exports = { start }
