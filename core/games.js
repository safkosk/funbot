// games.js — pure gambling logic (no Discord dependency), returns result objects

// ── Roulette (European single-zero) ──────────────────────────────────────────
const RED = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36])
function rouletteColor(n) { return n === 0 ? 'green' : RED.has(n) ? 'red' : 'black' }
function playRoulette(bet, amount) {
  const n = Math.floor(Math.random() * 37)
  const color = rouletteColor(n)
  let win = false, multiplier = 0
  switch (bet.type) {
    case 'red':    win = color === 'red';   multiplier = 2; break
    case 'black':  win = color === 'black'; multiplier = 2; break
    case 'green':  win = color === 'green'; multiplier = 14; break
    case 'even':   win = n !== 0 && n % 2 === 0; multiplier = 2; break
    case 'odd':    win = n % 2 === 1; multiplier = 2; break
    case 'low':    win = n >= 1 && n <= 18; multiplier = 2; break
    case 'high':   win = n >= 19 && n <= 36; multiplier = 2; break
    case 'number': win = n === bet.number; multiplier = 36; break
  }
  const payout = win ? amount * multiplier : 0
  return { n, color, win, payout, net: payout - amount, multiplier }
}

// ── Coinflip ──────────────────────────────────────────────────────────────────
function playCoinflip(side, amount) {
  const result = Math.random() < 0.5 ? 'heads' : 'tails'
  const win = result === side
  const payout = win ? amount * 2 : 0
  return { result, win, payout, net: payout - amount }
}

// ── Dice ──────────────────────────────────────────────────────────────────────
function playDice(guess, amount) {
  const roll = Math.floor(Math.random() * 6) + 1
  const win = roll === guess
  const payout = win ? amount * 6 : 0
  return { roll, win, payout, net: payout - amount }
}

// ── Slots ─────────────────────────────────────────────────────────────────────
const SLOT = ['🍒','🍋','🍉','🔔','⭐','💎','7️⃣']
const SLOT_PAY = { '🍒':3,'🍋':4,'🍉':5,'🔔':8,'⭐':12,'💎':25,'7️⃣':50 }
function playSlots(amount) {
  const reels = [0,0,0].map(() => SLOT[Math.floor(Math.random() * SLOT.length)])
  let payout = 0, kind = 'none'
  if (reels[0] === reels[1] && reels[1] === reels[2]) { payout = amount * SLOT_PAY[reels[0]]; kind = 'triple' }
  else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) { payout = Math.floor(amount * 1.5); kind = 'pair' }
  return { reels, payout, net: payout - amount, kind }
}

// ── Crash ──────────────────────────────────────────────────────────────────────
// Player sets an auto cash-out target. Crash point is drawn with ~1% house edge.
function playCrash(target, amount) {
  const r = Math.random()
  const crash = Math.max(1, Math.floor((0.99 / (1 - r)) * 100) / 100) // median ~2x
  const win = crash >= target
  const payout = win ? Math.floor(amount * target) : 0
  return { crash, target, win, payout, net: payout - amount }
}

// ── Cups (shell game) ────────────────────────────────────────────────────────
function playCups(pick, amount) {
  const ball = Math.floor(Math.random() * 3) // 0,1,2
  const win = pick === ball
  const payout = win ? amount * 3 : 0
  return { ball, pick, win, payout, net: payout - amount }
}

// ── Dostihy (horse race) ──────────────────────────────────────────────────────
const HORSES = ['🐎 Red','🐎 Blue','🐎 Green','🐎 Yellow']
function playRace(pick, amount) {
  const winner = Math.floor(Math.random() * HORSES.length)
  const win = pick === winner
  const mult = HORSES.length - 0.2 // slight house edge (~3.8x for 4 horses)
  const payout = win ? Math.floor(amount * mult) : 0
  // little animated finish order for flavor
  const order = [...HORSES.keys()].sort(() => Math.random() - 0.5)
  order.splice(order.indexOf(winner), 1); order.unshift(winner)
  return { winner, pick, win, payout, net: payout - amount, order, horses: HORSES }
}

// ── Higher / Lower ────────────────────────────────────────────────────────────
function playHigherLower(guess, amount) {
  const a = Math.floor(Math.random() * 13) + 1
  const b = Math.floor(Math.random() * 13) + 1
  let win = false
  if (guess === 'higher') win = b > a
  else win = b < a // ties lose (house edge)
  const payout = win ? amount * 2 : 0
  return { a, b, guess, win, payout, net: payout - amount }
}

// ── Plinko ────────────────────────────────────────────────────────────────────
// Ball drops through `rows` peg rows, bouncing L/R, landing in one of rows+1 buckets.
const PLINKO = {
  8:  { low:[5.6,2.1,1.1,1,0.5,1,1.1,2.1,5.6], medium:[13,3,1.3,0.7,0.4,0.7,1.3,3,13], high:[29,4,1.5,0.3,0.2,0.3,1.5,4,29] },
  12: { low:[10,3,1.6,1.4,1.1,1,0.5,1,1.1,1.4,1.6,3,10], medium:[24,5,3,1.5,1,0.5,0.3,0.5,1,1.5,3,5,24], high:[58,11,4,2,1.1,0.3,0.2,0.3,1.1,2,4,11,58] },
  16: { low:[16,9,2,1.4,1.4,1.2,1.1,1,0.5,1,1.1,1.2,1.4,1.4,2,9,16], medium:[110,41,10,5,3,1.5,1,0.5,0.3,0.5,1,1.5,3,5,10,41,110], high:[1000,130,26,9,4,2,0.2,0.2,0.2,0.2,0.2,2,4,9,26,130,1000] },
}
function plinkoTable(rows, risk) {
  const r = PLINKO[rows] ? rows : 16
  return (PLINKO[r][risk] || PLINKO[r].medium)
}
function playPlinko(rows, risk, amount) {
  rows = PLINKO[rows] ? rows : 16
  const table = plinkoTable(rows, risk)
  const path = []
  let index = 0
  for (let i = 0; i < rows; i++) { const right = Math.random() < 0.5 ? 0 : 1; path.push(right); index += right }
  const mult = table[index]
  const payout = Math.floor(amount * mult)
  return { path, index, mult, payout, net: payout - amount, rows, risk, table }
}

// ── Blackjack helpers (stateful game managed by the bot) ──────────────────────
const SUITS = ['♠','♥','♦','♣']
function drawCard() {
  const rank = Math.floor(Math.random() * 13) + 1 // 1=A .. 13=K
  return { rank, suit: SUITS[Math.floor(Math.random() * 4)] }
}
function cardLabel(c) {
  const r = c.rank === 1 ? 'A' : c.rank === 11 ? 'J' : c.rank === 12 ? 'Q' : c.rank === 13 ? 'K' : String(c.rank)
  return `${r}${c.suit}`
}
function handValue(cards) {
  let total = 0, aces = 0
  for (const c of cards) {
    if (c.rank === 1) { aces++; total += 11 }
    else total += Math.min(c.rank, 10)
  }
  while (total > 21 && aces) { total -= 10; aces-- }
  return total
}
function handStr(cards) { return cards.map(cardLabel).join(' ') }
function isBlackjack(cards) { return cards.length === 2 && handValue(cards) === 21 }

module.exports = {
  rouletteColor, playRoulette, playCoinflip, playDice, playSlots,
  playCrash, playCups, playRace, playHigherLower, playPlinko, plinkoTable,
  drawCard, cardLabel, handValue, handStr, isBlackjack, HORSES,
}
