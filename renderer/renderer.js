// renderer.js — dashboard UI logic (TikFinity-style navigation)
const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
let cfg = {}, overlayPort = 7788, servicesUp = false

// ── navigation model ──
const VIEWS = {
  start:    { title: 'Start',    sub: [['Overview', null], ['Connection', 's-connection'], ['Quick Access', 's-quick']] },
  setup:    { title: 'Setup',    sub: [['Discord', 'set-discord'], ['TikTok & Points', 'set-tiktok'], ['Economy', 'set-economy'], ['Advanced', 'set-advanced']] },
  overlays: { title: 'Overlays', sub: [['Overlay Gallery', null]] },
  feed:     { title: 'Feed',     sub: [['Live Feed', null]] },
  points:   { title: 'Points',   sub: [['Leaderboard', null]] },
  games:    { title: 'Games',    sub: [['Commands', null]] },
}
function switchView(name) {
  $$('.rail-item').forEach(r => r.classList.toggle('active', r.dataset.view === name))
  $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === name))
  const v = VIEWS[name]
  $('#submenu-title').innerHTML = `${v.title} <span class="chev">▾</span>`
  $('#submenu-list').innerHTML = v.sub.map((s, i) => `<a data-anchor="${s[1] || ''}" class="${i === 0 ? 'active' : ''}">${s[0]}</a>`).join('')
  $$('#submenu-list a').forEach(a => a.addEventListener('click', () => {
    $$('#submenu-list a').forEach(x => x.classList.remove('active')); a.classList.add('active')
    if (a.dataset.anchor) $('#' + a.dataset.anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    else $('#main').scrollTo({ top: 0, behavior: 'smooth' })
  }))
  $('#crumbs').textContent = `${v.title} / ${v.sub[0][0]}`
  if (name === 'points') loadPoints()
}
$$('.rail-item').forEach(r => r.addEventListener('click', () => switchView(r.dataset.view)))

// ── status ──
function applyState(s) {
  servicesUp = s.services
  const d = s.bot?.up, t = s.tiktok
  set('#st-discord', d ? 'Online' : 'Offline', d)
  set('#st-tiktok', t?.connected ? 'Live' : (t?.enabled ? 'Waiting' : 'Offline'), t?.connected)
  $('#st-viewers').textContent = t?.activeViewers ?? 0
  const ps = $('#pstatus')
  ps.textContent = servicesUp ? (d ? 'Connected' : 'Starting…') : 'Disconnected'
  ps.className = 'pstate ' + (servicesUp && d ? 'on' : 'off')
  const btn = $('#btn-connect')
  btn.textContent = servicesUp ? '■ Stop Services' : '▶ Start Services'
  btn.classList.toggle('up', servicesUp)
  overlayPort = s.overlayPort || overlayPort
  if (s.leaderboard) $('#coins').textContent = '🪙 ' + s.leaderboard.reduce((a, r) => a + r.points, 0).toLocaleString()
}
function set(sel, txt, ok) { const e = $(sel); e.textContent = txt; e.className = 'stat-val ' + (ok ? 'on' : 'off') }

// ── live feed ──
const ICONS = { gift: '🎁', chat: '💬', join: '👋', follow: '➕', share: '🔁', link: '🔗', watch: '⏱️', system: 'ℹ️' }
function renderEvent(e) {
  if ($('#filter-gifts')?.checked && e.type !== 'gift') return
  const div = document.createElement('div'); div.className = 'event ' + e.type
  let body
  if (e.type === 'gift') body = `<span class="who">${esc(e.user)}</span> sent <b>${e.count}× ${esc(e.gift)}</b> → <b style="color:var(--gold)">+${e.points}</b>`
  else if (e.type === 'chat') body = `<span class="who">${esc(e.user)}</span>: ${esc(e.text || '')}`
  else if (e.type === 'link') body = `<span class="who">${esc(e.user)}</span> linked their Discord ✅`
  else if (e.type === 'watch') body = `Watch-time payout: +${e.each} to ${e.count} viewers`
  else if (e.type === 'system') body = `<span class="muted">${esc(e.text)}</span>`
  else body = `<span class="who">${esc(e.user || '')}</span> ${e.type}`
  div.innerHTML = `<span class="ico">${ICONS[e.type] || '•'}</span><span class="txt">${body}</span><span class="meta">${new Date(e.ts || Date.now()).toLocaleTimeString()}</span>`
  const feed = $('#feed'); feed.prepend(div); while (feed.children.length > 150) feed.lastChild.remove()
}

// ── points ──
async function loadPoints() {
  const s = await window.api.getState()
  const body = $('#points-body'); body.innerHTML = ''
  if (!s.leaderboard.length) { body.innerHTML = '<tr><td colspan="5" class="muted" style="padding:24px;text-align:center">No points yet — go live and let viewers earn.</td></tr>'; return }
  s.leaderboard.forEach((r, idx) => {
    const tr = document.createElement('tr')
    tr.innerHTML = `<td>${idx + 1}</td><td>${esc(r.name)}</td><td class="idc">${esc(r.id)}</td>
      <td class="pts">${r.points.toLocaleString()}</td>
      <td><input type="number" value="0" data-id="${esc(r.id)}" placeholder="±"/><button class="btn small" data-adj="${esc(r.id)}">Apply</button></td>`
    body.appendChild(tr)
  })
  body.querySelectorAll('[data-adj]').forEach(btn => btn.addEventListener('click', async () => {
    const inp = body.querySelector(`input[data-id="${CSS.escape(btn.dataset.adj)}"]`); const amt = Number(inp.value)
    if (amt) { await window.api.adjustPoints(btn.dataset.adj, amt); loadPoints(); refresh() }
  }))
}
$('#refresh-points').addEventListener('click', loadPoints)

// ── overlays ──
function buildOverlays() {
  const base = `http://localhost:${overlayPort}`
  const cards = [
    { name: '🏆 Leaderboard', desc: 'Top point holders, auto-updating.', path: '/leaderboard' },
    { name: '🎁 Latest Gifter', desc: 'Most recent gift + points, animated.', path: '/latest-gift' },
    { name: '🎉 Recent Winners', desc: 'Latest gambling wins scroll by.', path: '/winners' },
  ]
  $('#overlay-list').innerHTML = cards.map(c => `<div class="ocard"><h3>${c.name}</h3><div class="muted">${c.desc}</div>
    <div class="url"><input readonly value="${base}${c.path}"/><button class="btn small" data-copy="${base}${c.path}">Copy URL</button>
    <button class="btn small" data-open="${base}${c.path}">Test</button></div></div>`).join('')
  $$('#overlay-list [data-copy]').forEach(b => b.addEventListener('click', () => { navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied!'; setTimeout(() => b.textContent = 'Copy URL', 1200) }))
  $$('#overlay-list [data-open]').forEach(b => b.addEventListener('click', () => window.api.openExternal(b.dataset.open)))
}

// ── games ──
function buildGames() {
  const cmds = [
    { h: '🎡 Roulette', d: 'Bet on colors, ranges or a single number (up to 36x).', c: ['/roulette red', '/roulette green', '/roulette number'] },
    { h: '🃏 Blackjack', d: 'Beat the dealer with live Hit/Stand buttons. BJ pays 2.5x.', c: ['/blackjack 100'] },
    { h: '🚀 Crash', d: 'Set a cash-out multiplier before it crashes.', c: ['/crash 2.0 100'] },
    { h: '🏇 Dostihy', d: 'Horse race — bet on 1 of 4 horses (≈4x).', c: ['/dostihy 2 50'] },
    { h: '🥤 Cups', d: 'Find the ball under 3 cups (3x).', c: ['/cups 1 50'] },
    { h: '🎰 Slots', d: 'Match three to hit the jackpot (up to 50x).', c: ['/slots 100', '/slots all'] },
    { h: '🔼 Higher / Lower', d: 'Guess the next card (2x).', c: ['/higherlower higher 50'] },
    { h: '🪙 Coinflip', d: 'Double or nothing.', c: ['/coinflip heads', '/coinflip tails'] },
    { h: '🎲 Dice', d: 'Guess the roll, win 6x.', c: ['/dice 4 50'] },
    { h: '🪙 Economy', d: 'Wallets, daily rewards, transfers.', c: ['/balance', '/daily', '/give', '/leaderboard'] },
    { h: '🔗 TikTok Link', d: 'Claim your live points on Discord.', c: ['/link', '/linkstatus', '/unlink'] },
    { h: '📊 Leveling', d: 'XP for chatting.', c: ['/rank', '/levels'] },
    { h: '🛡️ Moderation', d: 'Keep the server clean.', c: ['/kick', '/ban', '/timeout', '/purge', '/warn'] },
  ]
  $('#cmd-grid').innerHTML = cmds.map(x => `<div class="cmd"><h3>${x.h}</h3><div class="muted">${x.d}</div>
    <div class="cmds">${x.c.map(c => `<code>${c}</code>`).join('')}</div></div>`).join('')
}

// ── settings ──
function fillForm() {
  const f = $('#settings-form')
  for (const [k, v] of Object.entries(cfg)) if (f.elements[k]) f.elements[k].value = k === 'giftTable' ? JSON.stringify(v || {}) : v
}
function readForm() {
  const out = {}
  for (const el of $('#settings-form').elements) {
    if (!el.name) continue
    if (el.type === 'number') out[el.name] = Number(el.value)
    else if (el.name === 'giftTable') { try { out[el.name] = JSON.parse(el.value || '{}') } catch { out[el.name] = cfg.giftTable || {} } }
    else out[el.name] = el.value
  }
  return out
}
$('#settings-form').addEventListener('submit', async e => {
  e.preventDefault(); cfg = await window.api.saveConfig(readForm())
  $('#save-msg').textContent = 'Saved ✓'; setTimeout(() => $('#save-msg').textContent = '', 1500); buildOverlays()
})
$('#save-restart').addEventListener('click', async () => {
  cfg = await window.api.saveConfig(readForm()); $('#save-msg').textContent = 'Restarting…'
  const r = await window.api.restartServices()
  $('#save-msg').textContent = r.ok ? 'Restarted ✓' : ('Error: ' + r.error); buildOverlays(); refresh()
})

// ── connect button ──
$('#btn-connect').addEventListener('click', async () => {
  if (servicesUp) { await window.api.stopServices() }
  else { const r = await window.api.startServices(); if (!r.ok) alert('Could not start: ' + r.error) }
  refresh()
})
$('#open-discord').addEventListener('click', () => window.api.openExternal('https://discord.com/developers/applications'))

// ── live wiring ──
window.api.onFeed(renderEvent)
window.api.onStatus(() => refresh())
window.api.onWinner(w => renderEvent({ type: 'system', ts: w.ts, text: `🎉 ${w.user} won ${w.net} on ${w.game}` }))
async function refresh() { applyState(await window.api.getState()) }

;(async () => {
  cfg = await window.api.getConfig(); overlayPort = cfg.overlayPort || 7788
  fillForm(); buildOverlays(); buildGames(); switchView('start')
  const s = await window.api.getState(); applyState(s); s.feed.slice().reverse().forEach(renderEvent)
})()
setInterval(refresh, 5000)
