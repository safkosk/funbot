// discordBot.js — Discord side of FunBot, driven by the Electron app (or standalone).
// Exports startBot(cfg) / stopBot(). Emits 'winner' and 'points' on the shared bus.
const {
  Client, GatewayIntentBits, Partials, REST, Routes,
  SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
} = require('discord.js')
const store = require('./store')
const games = require('./games')
const bus = require('./bus')
const webAuth = require('../web/auth')

let client = null
let CFG = {}
const dailyCooldown = new Map()
const xpCooldown = new Map()

const C = () => ({
  currency: CFG.currencyName || 'points',
  cur: CFG.currencyEmoji || '🪙',
  daily: Number(CFG.dailyAmount ?? 100),
  minBet: Number(CFG.minBet ?? 1),
  color: 0x00e5a0,
})
const fmt = n => `${C().cur} **${Number(n).toLocaleString()}** ${C().currency}`
const embed = (title, desc, color = 0x00e5a0) =>
  new EmbedBuilder().setColor(color).setTitle(title).setDescription(desc).setTimestamp()

function readBet(raw, balance) {
  if (typeof raw === 'string' && raw.toLowerCase() === 'all') return balance
  const n = Math.floor(Number(raw))
  return Number.isFinite(n) ? n : null
}
function betError(uid, amount) {
  const { currency, minBet } = C()
  if (amount === null || isNaN(amount)) return 'Enter a valid amount (a number or "all").'
  if (amount < minBet) return `Minimum bet is ${minBet}.`
  if (store.getBalance(uid) < amount) return `Not enough ${currency}. You have ${store.getBalance(uid)}.`
  return null
}
function progressBar(cur, max, len = 14) {
  const filled = Math.max(0, Math.min(len, Math.round((cur / max) * len)))
  return `\`${'█'.repeat(filled)}${'░'.repeat(len - filled)}\``
}
function announceWin(user, game, net, balance) {
  bus.emit('winner', { user, game, net, balance, ts: Date.now() })
}

// ── Blackjack state + helpers ──
const bjGames = new Map() // uid -> { uid, amount, player[], dealer[] }
function bjButtons(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bj_hit').setLabel('Hit').setEmoji('🃏').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId('bj_stand').setLabel('Stand').setEmoji('✋').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  )
}
function bjEmbed(g, reveal, footer, color = 0x00e5a0) {
  const pv = games.handValue(g.player)
  const dealerCards = reveal ? `${games.handStr(g.dealer)}  (**${games.handValue(g.dealer)}**)` : `${games.cardLabel(g.dealer[0])}  ❓`
  return new EmbedBuilder().setColor(color).setTitle('🃏 Blackjack')
    .addFields(
      { name: 'Your hand', value: `${games.handStr(g.player)}  (**${pv}**)`, inline: false },
      { name: 'Dealer', value: dealerCards, inline: false },
    )
    .setDescription(`Bet: ${fmt(g.amount)}`)
    .setFooter({ text: footer }).setTimestamp()
}
async function handleBlackjackButton(i) {
  const g = bjGames.get(i.user.id)
  if (!g) return i.reply({ content: 'This game has ended. Start a new one with /blackjack.', ephemeral: true })
  if (i.customId === 'bj_hit') {
    g.player.push(games.drawCard())
    if (games.handValue(g.player) > 21) {
      bjGames.delete(i.user.id)
      return i.update({ embeds: [bjEmbed(g, true, `💥 Bust! Lost ${fmt(g.amount)}\nBalance: ${fmt(store.getBalance(i.user.id))}`, 0xe74c3c)], components: [againRow('blackjack', i.user.id)] })
    }
    return i.update({ embeds: [bjEmbed(g, false, 'Hit or Stand?')], components: [bjButtons()] })
  }
  // stand -> dealer plays
  while (games.handValue(g.dealer) < 17) g.dealer.push(games.drawCard())
  const pv = games.handValue(g.player), dv = games.handValue(g.dealer)
  bjGames.delete(i.user.id)
  let footer, color, net = -g.amount
  if (dv > 21 || pv > dv) { const win = g.amount * 2; store.addPoints(i.user.id, win); net = win - g.amount; announceWin(i.user.username, 'Blackjack', net, store.getBalance(i.user.id)); footer = `🎉 You win! +${fmt(net)}`; color = 0x2ecc71 }
  else if (pv === dv) { store.addPoints(i.user.id, g.amount); net = 0; footer = `🤝 Push — bet returned`; color = 0xf0a020 }
  else { footer = `💥 Dealer wins — lost ${fmt(g.amount)}`; color = 0xe74c3c }
  return i.update({ embeds: [bjEmbed(g, true, `${footer}\nBalance: ${fmt(store.getBalance(i.user.id))}`, color)], components: [againRow('blackjack', i.user.id)] })
}

function buildCommands() {
  const { currency } = C()
  return [
    new SlashCommandBuilder().setName('balance').setDescription(`Check your ${currency}`)
      .addUserOption(o => o.setName('user').setDescription('Whose balance')),
    new SlashCommandBuilder().setName('daily').setDescription(`Claim your daily ${currency}`),
    new SlashCommandBuilder().setName('give').setDescription(`Give ${currency} to a user`)
      .addUserOption(o => o.setName('user').setDescription('Recipient').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('How much').setRequired(true).setMinValue(1)),
    new SlashCommandBuilder().setName('leaderboard').setDescription(`Top ${currency} holders`),
    new SlashCommandBuilder().setName('topmoney').setDescription(`💰 Richest players (top balances)`),
    new SlashCommandBuilder().setName('wagered').setDescription(`🎲 Biggest bettors (total wagered)`),
    new SlashCommandBuilder().setName('addwagered').setDescription('Admin: add to a user\'s wagered total (seed past bets)')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('Amount to add').setRequired(true).setMinValue(1))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('roulette').setDescription('Spin the roulette wheel — pick amount & bet with buttons')
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all" (or use buttons)'))
      .addStringOption(o => o.setName('bet').setDescription('Optional: bet directly (else use buttons)')
        .addChoices(
          { name: 'Red (2x)', value: 'red' }, { name: 'Black (2x)', value: 'black' },
          { name: 'Green/0 (14x)', value: 'green' }, { name: 'Even (2x)', value: 'even' },
          { name: 'Odd (2x)', value: 'odd' }, { name: 'Low 1-18 (2x)', value: 'low' },
          { name: 'High 19-36 (2x)', value: 'high' }, { name: 'Single number (36x)', value: 'number' }))
      .addIntegerOption(o => o.setName('number').setDescription('Single number (0-36)').setMinValue(0).setMaxValue(36)),
    new SlashCommandBuilder().setName('coinflip').setDescription('Flip a coin, double or nothing')
      .addStringOption(o => o.setName('side').setDescription('heads or tails').setRequired(true)
        .addChoices({ name: 'Heads', value: 'heads' }, { name: 'Tails', value: 'tails' }))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('dice').setDescription('Guess the roll (1-6), win 6x')
      .addIntegerOption(o => o.setName('guess').setDescription('1-6').setRequired(true).setMinValue(1).setMaxValue(6))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('slots').setDescription('Spin the slot machine — pick amount with buttons')
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all" (or use buttons)')),
    new SlashCommandBuilder().setName('casino').setDescription('🎰 Open the casino — pick any game with buttons'),
    new SlashCommandBuilder().setName('weblogin').setDescription('Get a code to play in the animated web casino'),
    new SlashCommandBuilder().setName('blackjack').setDescription('Play blackjack vs the dealer (Hit/Stand)')
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all" (or use buttons)')),
    new SlashCommandBuilder().setName('crash').setDescription('Crash — cash out before it crashes')
      .addNumberOption(o => o.setName('target').setDescription('Auto cash-out multiplier, e.g. 2.0').setRequired(true).setMinValue(1.01).setMaxValue(100))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('cups').setDescription('Find the ball under one of 3 cups (3x)')
      .addIntegerOption(o => o.setName('cup').setDescription('Cup 1, 2 or 3').setRequired(true).setMinValue(1).setMaxValue(3))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('dostihy').setDescription('Horse race — bet on a horse (≈4x)')
      .addIntegerOption(o => o.setName('horse').setDescription('Horse 1-4 (Red/Blue/Green/Yellow)').setRequired(true).setMinValue(1).setMaxValue(4))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('higherlower').setDescription('Will the next card be higher or lower? (2x)')
      .addStringOption(o => o.setName('guess').setDescription('higher or lower').setRequired(true)
        .addChoices({ name: 'Higher', value: 'higher' }, { name: 'Lower', value: 'lower' }))
      .addStringOption(o => o.setName('amount').setDescription('Amount, or "all"').setRequired(true)),
    new SlashCommandBuilder().setName('link').setDescription('Link your TikTok to claim live points'),
    new SlashCommandBuilder().setName('unlink').setDescription('Unlink your TikTok account'),
    new SlashCommandBuilder().setName('linkstatus').setDescription('Show your TikTok link status'),
    new SlashCommandBuilder().setName('rank').setDescription('Show your level')
      .addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('levels').setDescription('Server level leaderboard'),
    new SlashCommandBuilder().setName('ping').setDescription('Bot latency'),
    new SlashCommandBuilder().setName('userinfo').setDescription('Info about a user')
      .addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('serverinfo').setDescription('Info about this server'),
    new SlashCommandBuilder().setName('avatar').setDescription('Show a user\'s avatar')
      .addUserOption(o => o.setName('user').setDescription('User')),
    new SlashCommandBuilder().setName('poll').setDescription('Create a yes/no poll')
      .addStringOption(o => o.setName('question').setDescription('Question').setRequired(true)),
    new SlashCommandBuilder().setName('tiktok-status').setDescription('TikTok live connection status'),
    new SlashCommandBuilder().setName('kick').setDescription('Kick a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason'))
      .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
    new SlashCommandBuilder().setName('ban').setDescription('Ban a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason'))
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
    new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addIntegerOption(o => o.setName('minutes').setDescription('Minutes').setRequired(true).setMinValue(1).setMaxValue(40320))
      .addStringOption(o => o.setName('reason').setDescription('Reason'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    new SlashCommandBuilder().setName('purge').setDescription('Delete N messages')
      .addIntegerOption(o => o.setName('amount').setDescription('1-100').setRequired(true).setMinValue(1).setMaxValue(100))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('lock').setDescription('Lock a channel (nobody can send)')
      .addChannelOption(o => o.setName('channel').setDescription('Channel (default: here)'))
      .addStringOption(o => o.setName('reason').setDescription('Reason'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
    new SlashCommandBuilder().setName('unlock').setDescription('Unlock a channel')
      .addChannelOption(o => o.setName('channel').setDescription('Channel (default: here)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
    new SlashCommandBuilder().setName('lockdown').setDescription('Lock or unlock EVERY text channel')
      .addStringOption(o => o.setName('mode').setDescription('on = lock all, off = unlock all').setRequired(true)
        .addChoices({ name: 'on', value: 'on' }, { name: 'off', value: 'off' }))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('slowmode').setDescription('Set channel slowmode')
      .addIntegerOption(o => o.setName('seconds').setDescription('0-21600 (0 = off)').setRequired(true).setMinValue(0).setMaxValue(21600))
      .addChannelOption(o => o.setName('channel').setDescription('Channel (default: here)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
    new SlashCommandBuilder().setName('nick').setDescription('Change a member\'s nickname')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption(o => o.setName('nickname').setDescription('New nickname (empty to reset)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageNicknames),
    new SlashCommandBuilder().setName('addrole').setDescription('Give a role to a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    new SlashCommandBuilder().setName('removerole').setDescription('Remove a role from a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addRoleOption(o => o.setName('role').setDescription('Role').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
    new SlashCommandBuilder().setName('unban').setDescription('Unban a user by ID')
      .addStringOption(o => o.setName('userid').setDescription('User ID').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
    new SlashCommandBuilder().setName('unmute').setDescription('Remove a member\'s timeout')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    new SlashCommandBuilder().setName('say').setDescription('Make the bot say something')
      .addStringOption(o => o.setName('message').setDescription('Message').setRequired(true))
      .addChannelOption(o => o.setName('channel').setDescription('Channel (default: here)'))
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
    new SlashCommandBuilder().setName('warn').setDescription('Warn a member')
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    new SlashCommandBuilder().setName('addpoints').setDescription(`Admin: adjust ${currency}`)
      .addUserOption(o => o.setName('user').setDescription('User').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('Amount (+/-)').setRequired(true))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('announce').setDescription('Post a styled announcement embed')
      .addStringOption(o => o.setName('message').setDescription('Announcement text (use \\n for new lines)').setRequired(true))
      .addChannelOption(o => o.setName('channel').setDescription('Channel to post in (default: here)'))
      .addBooleanOption(o => o.setName('ping').setDescription('Ping @everyone'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('config').setDescription('Configure this server')
      .addChannelOption(o => o.setName('levelup_channel').setDescription('Level-up messages channel'))
      .addChannelOption(o => o.setName('welcome_channel').setDescription('Welcome messages channel'))
      .addStringOption(o => o.setName('welcome_message').setDescription('Welcome text — use {user} {username} {server} {count}'))
      .addRoleOption(o => o.setName('autorole').setDescription('Role for new members'))
      .addRoleOption(o => o.setName('support_role').setDescription('Role allowed to use staff commands'))
      .addChannelOption(o => o.setName('leaderboard_channel').setDescription('Channel for the daily-updating money leaderboard'))
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('counters').setDescription('Create live member-count channels (📊 Server Stats)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
    new SlashCommandBuilder().setName('testwelcome').setDescription('Preview the welcome message (posts it as if you just joined)')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  ].map(c => c.toJSON())
}

async function registerCommands() {
  const rest = new REST().setToken(CFG.botToken)
  const body = buildCommands()
  if (CFG.guildId) {
    await rest.put(Routes.applicationGuildCommands(CFG.clientId, CFG.guildId), { body })
    console.log(`[bot] registered ${body.length} guild commands`)
  } else {
    await rest.put(Routes.applicationCommands(CFG.clientId), { body })
    console.log(`[bot] registered ${body.length} global commands`)
  }
}

// ── Animated / clickable Roulette + Slots ──
const wait = ms => new Promise(r => setTimeout(r, ms))
// ── Unified casino engine: hub → amount buttons → choice buttons → animated result ──
const GAME_INFO = {
  roulette: { t: '🎡 Roulette' }, slots: { t: '🎰 Slots' }, blackjack: { t: '🃏 Blackjack' },
  crash: { t: '🚀 Crash' }, coinflip: { t: '🪙 Coinflip' }, dice: { t: '🎲 Dice' },
  cups: { t: '🥤 Cups' }, dostihy: { t: '🏇 Dostihy' }, higherlower: { t: '🔼 Higher / Lower' },
}
const notYours = i => i.reply({ content: 'Run the command yourself to play your own game.', ephemeral: true })

function amountRows(game, uid) {
  const presets = [['100', '100'], ['500', '500'], ['1K', '1000'], ['5K', '5000'], ['All', 'all']]
  return [new ActionRowBuilder().addComponents(presets.map(([label, val]) =>
    new ButtonBuilder().setCustomId(`amt|${game}|${val}|${uid}`).setLabel(label)
      .setStyle(val === 'all' ? ButtonStyle.Danger : ButtonStyle.Secondary)))]
}
function choiceRow(game, amount, uid, opts) {
  return new ActionRowBuilder().addComponents(opts.map(o =>
    new ButtonBuilder().setCustomId(`play|${game}|${o.v}|${amount}|${uid}`).setLabel(o.l)
      .setEmoji(o.e || null).setStyle(o.s || ButtonStyle.Secondary)))
}
function againRow(game, uid) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`again|${game}|${uid}`).setLabel('Play again').setEmoji('🔄').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`hub|${uid}`).setLabel('Casino').setEmoji('🎰').setStyle(ButtonStyle.Secondary))
}
function casinoRows(uid) {
  const g = Object.entries(GAME_INFO), rows = []
  for (let x = 0; x < g.length; x += 5) {
    rows.push(new ActionRowBuilder().addComponents(g.slice(x, x + 5).map(([key, info]) =>
      new ButtonBuilder().setCustomId(`game|${key}|${uid}`).setLabel(info.t.replace(/^\S+\s/, '')).setEmoji(info.t.split(' ')[0]).setStyle(ButtonStyle.Secondary))))
  }
  return rows
}
async function handleGamePick(i) {
  const [, game, uid] = i.customId.split('|'); if (i.user.id !== uid) return notYours(i)
  return i.update({ embeds: [embed(GAME_INFO[game].t, 'Pick your **bet amount:**')], components: amountRows(game, uid) })
}
async function handleHub(i) {
  const [, uid] = i.customId.split('|'); if (i.user.id !== uid) return notYours(i)
  return i.update({ embeds: [embed('🎰 Casino', 'Choose a game:')], components: casinoRows(uid) })
}
async function handleAgain(i) {
  const [, game, uid] = i.customId.split('|'); if (i.user.id !== uid) return notYours(i)
  return i.update({ embeds: [embed(GAME_INFO[game].t, 'Pick your **bet amount:**')], components: amountRows(game, uid) })
}
async function handleAmountPick(i) {
  const [, game, val, uid] = i.customId.split('|'); if (i.user.id !== uid) return notYours(i)
  const amt = readBet(val, store.getBalance(uid))
  const e = betError(uid, amt); if (e) return i.reply({ content: e, ephemeral: true })
  const T = GAME_INFO[game].t, U = (embeds, components) => i.update({ embeds, components })
  switch (game) {
    case 'roulette': return U([embed(T, `Betting ${fmt(amt)} — **pick your bet:**`)], rouletteRows(val, uid))
    case 'slots': return spinSlots(i, true, val)
    case 'blackjack': return startBlackjack(i, true, val)
    case 'coinflip': return U([embed(T, `Bet ${fmt(amt)} — heads or tails?`)], [choiceRow('coinflip', val, uid, [{ v: 'heads', l: 'Heads', e: '🙂' }, { v: 'tails', l: 'Tails', e: '🪙' }])])
    case 'dice': return U([embed(T, `Bet ${fmt(amt)} — guess the roll (win 6x):`)], [choiceRow('dice', val, uid, [1,2,3].map(n => ({ v: String(n), l: String(n) }))), choiceRow('dice', val, uid, [4,5,6].map(n => ({ v: String(n), l: String(n) })))])
    case 'cups': return U([embed(T, `Bet ${fmt(amt)} — pick a cup (3x):`)], [choiceRow('cups', val, uid, [{ v: '0', l: 'Cup 1', e: '🥤' }, { v: '1', l: 'Cup 2', e: '🥤' }, { v: '2', l: 'Cup 3', e: '🥤' }])])
    case 'crash': return U([embed(T, `Bet ${fmt(amt)} — cash-out target:`)], [choiceRow('crash', val, uid, [{ v: '1.5', l: '1.5x' }, { v: '2', l: '2x' }, { v: '3', l: '3x' }, { v: '5', l: '5x' }, { v: '10', l: '10x' }])])
    case 'dostihy': return U([embed(T, `Bet ${fmt(amt)} — pick a horse (≈4x):`)], [choiceRow('dostihy', val, uid, [{ v: '0', l: 'Red', e: '🐎' }, { v: '1', l: 'Blue', e: '🐎' }, { v: '2', l: 'Green', e: '🐎' }, { v: '3', l: 'Yellow', e: '🐎' }])])
    case 'higherlower': return U([embed(T, `Bet ${fmt(amt)} — next card higher or lower?`)], [choiceRow('higherlower', val, uid, [{ v: 'higher', l: 'Higher', e: '🔼' }, { v: 'lower', l: 'Lower', e: '🔽' }])])
  }
}
async function handlePlay(i) {
  const [, game, choice, amount, uid] = i.customId.split('|'); if (i.user.id !== uid) return notYours(i)
  const amt = readBet(amount, store.getBalance(uid))
  const e = betError(uid, amt); if (e) return i.reply({ content: e, ephemeral: true })
  store.addPoints(uid, -amt); store.recordWager(uid, amt)
  const end = (embeds) => i.editReply({ embeds, components: [againRow(game, uid)] })
  const pay = (r, label) => { if (r.payout) { store.addPoints(uid, r.payout); if (r.net > 0) announceWin(i.user.username, label, r.net, store.getBalance(uid)) } }
  const bal = () => `\nBalance: ${fmt(store.getBalance(uid))}`
  if (game === 'coinflip') {
    const r = games.playCoinflip(choice, amt)
    await i.update({ embeds: [embed('🪙 Coinflip', 'Flipping… 🪙')], components: [] }); await wait(700); pay(r, 'Coinflip')
    return end([embed('🪙 Coinflip', `It landed **${r.result}**!\n\n${r.win ? `🎉 Won +${fmt(r.net)}` : `💥 Lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
  if (game === 'dice') {
    const r = games.playDice(choice ? parseInt(choice) : 0, amt)
    await i.update({ embeds: [embed('🎲 Dice', 'Rolling… 🎲')], components: [] })
    for (let k = 0; k < 3; k++) { await wait(350); await i.editReply({ embeds: [embed('🎲 Dice', `Rolling… **${Math.floor(Math.random()*6)+1}**`)] }) }
    pay(r, 'Dice')
    return end([embed('🎲 Dice', `You guessed **${choice}**, rolled **${r.roll}**\n\n${r.win ? `🎉 Won +${fmt(r.net)}` : `💥 Lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
  if (game === 'cups') {
    const pick = parseInt(choice); const r = games.playCups(pick, amt)
    await i.update({ embeds: [embed('🥤 Cups', 'Shuffling… 🥤🥤🥤')], components: [] }); await wait(800); pay(r, 'Cups')
    const row = [0,1,2].map(x => x === r.ball ? '🏀' : '🥤').join('   ')
    return end([embed('🥤 Cups', `You picked **cup ${pick+1}**\n\n${row}\n\n${r.win ? `🎉 Found it! +${fmt(r.net)}` : `💥 Empty — lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
  if (game === 'crash') {
    const target = parseFloat(choice); const r = games.playCrash(target, amt)
    await i.update({ embeds: [embed('🚀 Crash', `Target **${target}x** — rising…\n\n**1.00x**`)], components: [] })
    let m = 1; const top = Math.min(r.crash, target)
    while (m < top) { m = Math.min(top, +(m + Math.max(0.2, m * 0.35)).toFixed(2)); await wait(320); await i.editReply({ embeds: [embed('🚀 Crash', `Target **${target}x** — rising…\n\n**${m.toFixed(2)}x**`)] }) }
    await wait(300); pay(r, 'Crash')
    return end([embed('🚀 Crash', `Target: **${target}x**\nCrashed at: **${r.crash.toFixed(2)}x** 💥\n\n${r.win ? `🎉 Cashed out! +${fmt(r.net)}` : `💥 Crashed first — lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
  if (game === 'dostihy') {
    const pick = parseInt(choice); const r = games.playRace(pick, amt)
    await i.update({ embeds: [embed('🏇 Dostihy', 'And they\'re off… 🏇')], components: [] }); await wait(900); pay(r, 'Dostihy')
    const board = r.order.map((h, pos) => `${['🥇','🥈','🥉','🏁'][pos]} ${r.horses[h]}${h === pick ? ' ⬅️ you' : ''}`).join('\n')
    return end([embed('🏇 Dostihy', `${board}\n\n${r.win ? `🎉 Your horse won! +${fmt(r.net)}` : `💥 Lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
  if (game === 'higherlower') {
    const r = games.playHigherLower(choice, amt)
    await i.update({ embeds: [embed('🔼 Higher / Lower', `First card: **${r.a}**\nYou guessed **${choice}**…`)], components: [] }); await wait(700); pay(r, 'Higher/Lower')
    return end([embed('🔼 Higher / Lower', `First card: **${r.a}**\nYou guessed **${choice}**\nNext card: **${r.b}**\n\n${r.win ? `🎉 Correct! +${fmt(r.net)}` : `💥 Lost ${fmt(amt)}`}${bal()}`, r.win ? 0x2ecc71 : 0xe74c3c)])
  }
}
async function startBlackjack(i, isButton, rawAmount) {
  const uid = i.user.id
  const amount = readBet(rawAmount, store.getBalance(uid))
  const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
  store.addPoints(uid, -amount); store.recordWager(uid, amount)
  const g = { uid, amount, player: [games.drawCard(), games.drawCard()], dealer: [games.drawCard(), games.drawCard()] }
  if (games.isBlackjack(g.player)) {
    const win = Math.floor(amount * 2.5); store.addPoints(uid, win); announceWin(i.user.username, 'Blackjack', win - amount, store.getBalance(uid))
    const payload = { embeds: [bjEmbed(g, true, `🃏 Blackjack! +${fmt(win - amount)}\nBalance: ${fmt(store.getBalance(uid))}`, 0x2ecc71)], components: [againRow('blackjack', uid)] }
    return isButton ? i.update(payload) : i.reply(payload)
  }
  bjGames.set(uid, g)
  const payload = { embeds: [bjEmbed(g, false, 'Your move:')], components: [bjButtons()] }
  return isButton ? i.update(payload) : i.reply(payload)
}
const colorDot = c => c === 'red' ? '🔴' : c === 'black' ? '⚫' : '🟢'
function betLabel(type, number) {
  if (type === 'number') return `Number ${number}`
  return { red: 'Red', black: 'Black', green: 'Green/0', even: 'Even', odd: 'Odd', low: 'Low 1-18', high: 'High 19-36' }[type] || type
}
function rouletteRows(rawAmount, uid) {
  const b = (id, label, emoji, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`rlt|${id}|${rawAmount}|${uid}`).setLabel(label).setEmoji(emoji).setStyle(style)
  return [
    new ActionRowBuilder().addComponents(
      b('red', 'Red', '🔴', ButtonStyle.Danger), b('black', 'Black', '⚫'), b('green', 'Green', '🟢', ButtonStyle.Success)),
    new ActionRowBuilder().addComponents(
      b('even', 'Even', '2️⃣'), b('odd', 'Odd', '1️⃣'), b('low', '1-18', '⬇️'), b('high', '19-36', '⬆️')),
  ]
}
async function spinRoulette(i, isButton, betType, number, rawAmount) {
  const uid = i.user.id
  const amount = readBet(rawAmount, store.getBalance(uid))
  const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
  store.addPoints(uid, -amount); store.recordWager(uid, amount)
  const r = games.playRoulette({ type: betType, number }, amount)
  const frame = n => embed('🎡 Roulette', `Bet: ${fmt(amount)} on **${betLabel(betType, number)}**\n\n➡️  ${colorDot(games.rouletteColor(n))}  **${n}**\n\n*spinning…*`)
  if (isButton) await i.update({ embeds: [frame(rnd37())], components: [] })
  else await i.reply({ embeds: [frame(rnd37())] })
  for (let k = 0; k < 4; k++) { await wait(430); await i.editReply({ embeds: [frame(rnd37())] }) }
  await wait(450)
  if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Roulette', r.net, store.getBalance(uid)) }
  const desc = `Bet: ${fmt(amount)} on **${betLabel(betType, number)}**\nBall landed on ${colorDot(r.color)} **${r.n}** (${r.color})\n\n${r.win ? `🎉 **You won!** +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`
  await i.editReply({ embeds: [embed('🎡 Roulette', desc, r.win ? 0x2ecc71 : 0xe74c3c)], components: rouletteRows(rawAmount, uid) })
}
const rnd37 = () => Math.floor(Math.random() * 37)
async function handleRouletteButton(i) {
  const [, type, rawAmount, uid] = i.customId.split('|')
  if (i.user.id !== uid) return i.reply({ content: 'This isn\'t your table — run `/roulette` to play your own.', ephemeral: true })
  return spinRoulette(i, true, type, null, rawAmount)
}

const SLOT_ANIM = ['🍒','🍋','🍉','🔔','⭐','💎','7️⃣']
const slotSpin = () => [0,0,0].map(() => SLOT_ANIM[Math.floor(Math.random() * SLOT_ANIM.length)])
async function spinSlots(i, isButton, rawAmount) {
  const uid = i.user.id
  const amount = readBet(rawAmount, store.getBalance(uid))
  const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
  store.addPoints(uid, -amount); store.recordWager(uid, amount)
  const r = games.playSlots(amount)
  const frame = reels => embed('🎰 Slots', `Bet: ${fmt(amount)}\n\n**[ ${reels.join('  |  ')} ]**\n\n*spinning…*`)
  if (isButton) await i.update({ embeds: [frame(slotSpin())], components: [] })
  else await i.reply({ embeds: [frame(slotSpin())] })
  for (let k = 0; k < 3; k++) { await wait(430); await i.editReply({ embeds: [frame(slotSpin())] }) }
  await wait(450)
  if (r.payout) { store.addPoints(uid, r.payout); if (r.net > 0) announceWin(i.user.username, 'Slots', r.net, store.getBalance(uid)) }
  const msg = r.kind === 'triple' ? `🎉 **JACKPOT!** +${fmt(r.net)}` : r.kind === 'pair' ? `✨ Two match! +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`
  const againRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`slot|${rawAmount}|${uid}`).setLabel('Spin again').setEmoji('🎰').setStyle(ButtonStyle.Primary))
  await i.editReply({ embeds: [embed('🎰 Slots', `Bet: ${fmt(amount)}\n\n**[ ${r.reels.join('  |  ')} ]**\n\n${msg}\nBalance: ${fmt(store.getBalance(uid))}`, r.payout ? 0x2ecc71 : 0xe74c3c)], components: [againRow] })
}
async function handleSlotsButton(i) {
  const [, rawAmount, uid] = i.customId.split('|')
  if (i.user.id !== uid) return i.reply({ content: 'This isn\'t your machine — run `/slots` to play.', ephemeral: true })
  return spinSlots(i, true, rawAmount)
}

// ── Staff permission gate ──
const STAFF_COMMANDS = new Set([
  'lock', 'unlock', 'lockdown', 'slowmode', 'nick', 'addrole', 'removerole',
  'unban', 'unmute', 'say', 'kick', 'ban', 'timeout', 'purge', 'warn', 'warnings',
  'clearwarns', 'announce', 'counters', 'config', 'addpoints', 'testwelcome', 'addwagered',
])
function canStaff(i) {
  if (!i.guild || !i.member) return false
  if (i.user.id === i.guild.ownerId) return true
  try { if (i.member.permissions.has(PermissionFlagsBits.Administrator)) return true } catch {}
  const supportRole = store.getConfig(i.guildId).supportRole
  const roles = i.member.roles?.cache
  if (!roles) return false
  if (supportRole && roles.has(supportRole)) return true
  // fallback if no support role is configured yet
  if (!supportRole && roles.some(r => /support|staff|moderator|admin/i.test(r.name))) return true
  return false
}

// ── Leaderboard embeds (used by commands + the daily auto-refresh) ──
const lbName = r => r.id.startsWith('tt:') ? `🎵 ${store.nameFor(r.id.slice(3))}` : `<@${r.id}>`
function buildTopMoneyEmbed() {
  const top = store.topBalances(10)
  const total = top.reduce((a, r) => a + r.points, 0)
  const lines = top.length ? top.map((r, idx) => `${['🥇','🥈','🥉'][idx] || `\`#${idx+1}\``} ${lbName(r)} — ${fmt(r.points)}`).join('\n') : 'No balances yet.'
  return new EmbedBuilder().setColor(0xffd54a).setTitle('💰 Richest Players').setDescription(lines).setFooter({ text: `Top 10 hold ${total.toLocaleString()} ${C().currency}` }).setTimestamp()
}
function buildWageredEmbed() {
  const top = store.topWagered(10)
  const total = top.reduce((a, r) => a + r.wagered, 0)
  const lines = top.length ? top.map((r, idx) => `${['🥇','🥈','🥉'][idx] || `\`#${idx+1}\``} ${lbName(r)} — ${C().cur} **${r.wagered.toLocaleString()}**`).join('\n') : 'Nobody has placed a bet yet.'
  return new EmbedBuilder().setColor(0x7c5cff).setTitle('🎲 Biggest Bettors — Total Wagered').setDescription(lines).setFooter({ text: `Total wagered by top 10: ${total.toLocaleString()} • updates daily` }).setTimestamp()
}
async function postLeaderboards(guild) {
  const cfg = store.getConfig(guild.id)
  if (!cfg.leaderboardChannel) return
  const ch = guild.channels.cache.get(cfg.leaderboardChannel); if (!ch) return
  const embeds = [buildTopMoneyEmbed(), buildWageredEmbed()]
  if (cfg.leaderboardMsg) {
    const m = await ch.messages.fetch(cfg.leaderboardMsg).catch(() => null)
    if (m) { await m.edit({ embeds }).catch(() => {}); return }
  }
  const m = await ch.send({ embeds }).catch(() => null)
  if (m) store.setConfig(guild.id, { leaderboardMsg: m.id })
}

async function handleInteraction(i) {
  if (i.isButton()) {
    if (i.customId.startsWith('bj_')) return handleBlackjackButton(i).catch(e => console.error('[bj]', e))
    if (i.customId.startsWith('game|')) return handleGamePick(i).catch(e => console.error('[game]', e))
    if (i.customId.startsWith('hub|')) return handleHub(i).catch(e => console.error('[hub]', e))
    if (i.customId.startsWith('amt|')) return handleAmountPick(i).catch(e => console.error('[amt]', e))
    if (i.customId.startsWith('play|')) return handlePlay(i).catch(e => console.error('[play]', e))
    if (i.customId.startsWith('again|')) return handleAgain(i).catch(e => console.error('[again]', e))
    if (i.customId.startsWith('rlt|')) return handleRouletteButton(i).catch(e => console.error('[rlt]', e))
    if (i.customId.startsWith('slot|')) return handleSlotsButton(i).catch(e => console.error('[slot]', e))
    return
  }
  if (!i.isChatInputCommand()) return
  const uid = i.user.id
  // Staff-only gate: server owner or the configured Support role (admins included).
  if (STAFF_COMMANDS.has(i.commandName) && !canStaff(i)) {
    return i.reply({ content: '🚫 Only the server owner and staff (Support role) can use this command.', ephemeral: true })
  }
  try {
    switch (i.commandName) {
      case 'balance': { const t = i.options.getUser('user') || i.user; return i.reply({ embeds: [embed(`${t.username}'s wallet`, fmt(store.getBalance(t.id)))] }) }
      case 'daily': {
        const last = dailyCooldown.get(uid) || 0, wait = 22 * 3600000
        if (Date.now() - last < wait) { const l = wait - (Date.now() - last); return i.reply({ embeds: [embed('⏳ Already claimed', `Back in **${Math.floor(l/3600000)}h ${Math.floor((l%3600000)/60000)}m**`, 0xf0a020)], ephemeral: true }) }
        dailyCooldown.set(uid, Date.now())
        return i.reply({ embeds: [embed('✅ Daily claimed', `+${fmt(C().daily)}\nBalance: ${fmt(store.addPoints(uid, C().daily))}`)] })
      }
      case 'give': {
        const t = i.options.getUser('user'), amount = i.options.getInteger('amount')
        if (t.bot || t.id === uid) return i.reply({ content: 'Pick another (non-bot) user.', ephemeral: true })
        if (store.getBalance(uid) < amount) return i.reply({ content: `Not enough ${C().currency}.`, ephemeral: true })
        store.addPoints(t.id, amount); store.addPoints(uid, 0 - amount)
        return i.reply({ embeds: [embed('💸 Transfer', `<@${uid}> gave ${fmt(amount)} to <@${t.id}>`)] })
      }
      case 'leaderboard': {
        const top = store.topBalances(10)
        if (!top.length) return i.reply('No balances yet.')
        const lines = top.map((r, idx) => `${['🥇','🥈','🥉'][idx] || `**${idx+1}.**`} ${r.id.startsWith('tt:') ? `🎵 ${store.nameFor(r.id.slice(3))} (unlinked)` : `<@${r.id}>`} — ${fmt(r.points)}`)
        return i.reply({ embeds: [embed(`🏆 ${C().currency} Leaderboard`, lines.join('\n'))] })
      }
      case 'topmoney': return i.reply({ embeds: [buildTopMoneyEmbed()] })
      case 'wagered': return i.reply({ embeds: [buildWageredEmbed()] })
      case 'addwagered': {
        const u = i.options.getUser('user'), amount = i.options.getInteger('amount')
        store.recordWager(u.id, amount)
        return i.reply({ embeds: [embed('🎲 Wagered adjusted', `Added ${C().cur} **${amount.toLocaleString()}** to <@${u.id}>'s wagered total.\nNew total: **${store.getWagered(u.id).toLocaleString()}**`)], ephemeral: true })
      }
      case 'roulette': {
        const rawAmount = i.options.getString('amount'), bet = i.options.getString('bet'), number = i.options.getInteger('number')
        if (!rawAmount) return i.reply({ embeds: [embed('🎡 Roulette', 'Pick your **bet amount:**')], components: amountRows('roulette', uid) })
        const amount = readBet(rawAmount, store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        if (bet) {
          if (bet === 'number' && number === null) return i.reply({ content: 'Provide `number` (0-36) for a single-number bet.', ephemeral: true })
          return spinRoulette(i, false, bet, number, rawAmount)
        }
        // no bet chosen → show clickable bet buttons
        return i.reply({ embeds: [embed('🎡 Roulette', `Betting ${fmt(amount)} — **pick your bet:**`)], components: rouletteRows(rawAmount, uid) })
      }
      case 'coinflip': {
        const side = i.options.getString('side'), amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playCoinflip(side, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Coinflip', r.net, store.getBalance(uid)) }
        return i.reply({ embeds: [embed('🪙 Coinflip', `🪙 ${r.result[0].toUpperCase()+r.result.slice(1)}\n\n${r.win ? `🎉 **Won!** +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'dice': {
        const guess = i.options.getInteger('guess'), amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playDice(guess, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Dice', r.net, store.getBalance(uid)) }
        return i.reply({ embeds: [embed('🎲 Dice', `Guessed **${guess}**, rolled **${r.roll}**\n\n${r.win ? `🎉 **Won!** +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'slots': {
        const rawAmount = i.options.getString('amount')
        if (!rawAmount) return i.reply({ embeds: [embed('🎰 Slots', 'Pick your **bet amount:**')], components: amountRows('slots', uid) })
        return spinSlots(i, false, rawAmount)
      }
      case 'crash': {
        const target = i.options.getNumber('target'), amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playCrash(target, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Crash', r.net, store.getBalance(uid)) }
        return i.reply({ embeds: [embed('🚀 Crash', `Cash-out target: **${target.toFixed(2)}x**\nCrashed at: **${r.crash.toFixed(2)}x** 💥\n\n${r.win ? `🎉 **Cashed out!** +${fmt(r.net)}` : `💥 Crashed first — lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'cups': {
        const pick = i.options.getInteger('cup') - 1, amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playCups(pick, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Cups', r.net, store.getBalance(uid)) }
        const row = [0,1,2].map(x => x === r.ball ? '🏀' : '🥤').join('  ')
        return i.reply({ embeds: [embed('🥤 Cups', `You picked cup **${pick+1}**\n\n${row}\n\n${r.win ? `🎉 **Found it!** +${fmt(r.net)}` : `💥 Empty — lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'dostihy': {
        const pick = i.options.getInteger('horse') - 1, amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playRace(pick, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Dostihy', r.net, store.getBalance(uid)) }
        const board = r.order.map((h, pos) => `${['🥇','🥈','🥉','🏁'][pos]} ${r.horses[h]}${h === pick ? ' ⬅️ you' : ''}`).join('\n')
        return i.reply({ embeds: [embed('🏇 Dostihy', `${board}\n\n${r.win ? `🎉 **Your horse won!** +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'higherlower': {
        const guess = i.options.getString('guess'), amount = readBet(i.options.getString('amount'), store.getBalance(uid))
        const e = betError(uid, amount); if (e) return i.reply({ content: e, ephemeral: true })
        store.addPoints(uid, -amount); store.recordWager(uid, amount)
        const r = games.playHigherLower(guess, amount)
        if (r.payout) { store.addPoints(uid, r.payout); announceWin(i.user.username, 'Higher/Lower', r.net, store.getBalance(uid)) }
        return i.reply({ embeds: [embed('🔼 Higher / Lower', `First card: **${r.a}**\nYou guessed **${guess}**\nNext card: **${r.b}**\n\n${r.win ? `🎉 **Correct!** +${fmt(r.net)}` : `💥 Lost ${fmt(amount)}`}\nBalance: ${fmt(store.getBalance(uid))}`, r.win ? 0x2ecc71 : 0xe74c3c)] })
      }
      case 'announce': {
        const msg = i.options.getString('message').replace(/\\n/g, '\n')
        const ch = i.options.getChannel('channel') || i.channel
        const ping = i.options.getBoolean('ping')
        await ch.send({ content: ping ? '@everyone' : undefined, embeds: [embed('📢 Announcement', msg, 0x00e5a0)] })
        return i.reply({ content: `Posted in <#${ch.id}> ✓`, ephemeral: true })
      }
      case 'casino':
        return i.reply({ embeds: [embed('🎰 Casino', 'Choose a game:')], components: casinoRows(uid) })
      case 'weblogin': {
        const code = webAuth.createLoginCode(uid)
        const url = CFG.webUrl || `http://localhost:${CFG.webPort || 3000}`
        return i.reply({ embeds: [embed('🕹️ Web Casino Login', `Open **${url}** and enter this code:\n\n# \`${code}\`\n\nExpires in 10 minutes. Your balance and winnings are the same as here.`)], ephemeral: true })
      }
      case 'blackjack': {
        const rawAmount = i.options.getString('amount')
        if (!rawAmount) return i.reply({ embeds: [embed('🃏 Blackjack', 'Pick your **bet amount:**')], components: amountRows('blackjack', uid) })
        return startBlackjack(i, false, rawAmount)
      }
      case 'link': {
        const ex = store.tiktokForDiscord(uid)
        if (ex) return i.reply({ content: `Already linked to **@${store.nameFor(ex)}**. Use /unlink first.`, ephemeral: true })
        const code = store.createLinkCode(uid)
        return i.reply({ embeds: [embed('🔗 Link your TikTok', `1. Join the TikTok LIVE.\n2. Type this in the live chat:\n\n# \`${code}\`\n\nExpires in 15 min. Your live points move here automatically.`)], ephemeral: true })
      }
      case 'unlink': { const r = store.unlink(uid); return i.reply({ content: r ? `Unlinked from **@${store.nameFor(r)}**.` : 'No linked TikTok.', ephemeral: true }) }
      case 'linkstatus': { const tt = store.tiktokForDiscord(uid); return i.reply({ embeds: [embed('🔗 Link status', tt ? `Linked to **@${store.nameFor(tt)}**\nBalance: ${fmt(store.getBalance(uid))}` : 'Not linked. Use /link.')], ephemeral: true }) }
      case 'rank': { const t = i.options.getUser('user') || i.user, x = store.getXp(t.id); return i.reply({ embeds: [embed(`📊 ${t.username}`, `**Level ${x.level}**\n${progressBar(x.xp, x.need)}\n${x.xp} / ${x.need} XP`)] }) }
      case 'levels': { const top = store.topXp(10); if (!top.length) return i.reply('No XP yet.'); return i.reply({ embeds: [embed('📈 Level Leaderboard', top.map((r, idx) => `${['🥇','🥈','🥉'][idx] || `**${idx+1}.**`} <@${r.id}> — Level **${r.level}** (${r.xp} XP)`).join('\n'))] }) }
      case 'ping': return i.reply({ embeds: [embed('🏓 Pong', `WebSocket: **${Math.round(client.ws.ping)}ms**`)] })
      case 'userinfo': {
        const t = i.options.getUser('user') || i.user, m = await i.guild?.members.fetch(t.id).catch(() => null)
        return i.reply({ embeds: [new EmbedBuilder().setColor(0x00e5a0).setTitle(`👤 ${t.username}`).setThumbnail(t.displayAvatarURL()).addFields(
          { name: 'ID', value: t.id, inline: true },
          { name: 'Created', value: `<t:${Math.floor(t.createdTimestamp/1000)}:R>`, inline: true },
          ...(m ? [{ name: 'Joined', value: `<t:${Math.floor(m.joinedTimestamp/1000)}:R>`, inline: true }] : []),
          { name: 'Balance', value: fmt(store.getBalance(t.id)), inline: true },
          { name: 'Level', value: `${store.getXp(t.id).level}`, inline: true })] })
      }
      case 'serverinfo': { const g = i.guild; return i.reply({ embeds: [new EmbedBuilder().setColor(0x00e5a0).setTitle(`🏠 ${g.name}`).setThumbnail(g.iconURL()).addFields(
        { name: 'Members', value: `${g.memberCount}`, inline: true },
        { name: 'Created', value: `<t:${Math.floor(g.createdTimestamp/1000)}:R>`, inline: true },
        { name: 'Owner', value: `<@${g.ownerId}>`, inline: true })] }) }
      case 'avatar': { const t = i.options.getUser('user') || i.user; return i.reply({ embeds: [new EmbedBuilder().setColor(0x00e5a0).setTitle(`${t.username}'s avatar`).setImage(t.displayAvatarURL({ size: 512 }))] }) }
      case 'poll': { const q = i.options.getString('question'), m = await i.reply({ embeds: [embed('📊 Poll', q)], fetchReply: true }); await m.react('👍'); await m.react('👎'); return }
      case 'tiktok-status': { const s = require('./tiktok').status(); return i.reply({ embeds: [embed('🎵 TikTok Status', !s.enabled ? 'Disabled (no username set).' : `Account: **@${s.username}**\nLive: ${s.connected ? '🟢 Connected' : '🔴 Offline'}\nActive viewers: **${s.activeViewers}**`)] }) }
      case 'kick': { const t = i.options.getMember('user'), reason = i.options.getString('reason') || 'No reason'; if (!t?.kickable) return i.reply({ content: 'Can\'t kick that user.', ephemeral: true }); await t.kick(reason); return i.reply({ embeds: [embed('👢 Kicked', `<@${t.id}> — ${reason}`, 0xf0a020)] }) }
      case 'ban': { const u = i.options.getUser('user'), reason = i.options.getString('reason') || 'No reason'; await i.guild.members.ban(u.id, { reason }).catch(() => null); return i.reply({ embeds: [embed('🔨 Banned', `<@${u.id}> — ${reason}`, 0xe74c3c)] }) }
      case 'timeout': { const t = i.options.getMember('user'), min = i.options.getInteger('minutes'), reason = i.options.getString('reason') || 'No reason'; if (!t?.moderatable) return i.reply({ content: 'Can\'t timeout that user.', ephemeral: true }); await t.timeout(min*60000, reason); return i.reply({ embeds: [embed('🔇 Timed out', `<@${t.id}> for **${min}m** — ${reason}`, 0xf0a020)] }) }
      case 'purge': { const n = i.options.getInteger('amount'), d = await i.channel.bulkDelete(n, true).catch(() => null); return i.reply({ content: `🧹 Deleted **${d?.size || 0}** messages.`, ephemeral: true }) }
      case 'lock': {
        const ch = i.options.getChannel('channel') || i.channel, reason = i.options.getString('reason')
        await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: false }).catch(() => null)
        return i.reply({ embeds: [embed('🔒 Locked', `<#${ch.id}> is locked.${reason ? `\n${reason}` : ''}`, 0xf0a020)] })
      }
      case 'unlock': {
        const ch = i.options.getChannel('channel') || i.channel
        await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: null }).catch(() => null)
        return i.reply({ embeds: [embed('🔓 Unlocked', `<#${ch.id}> is unlocked.`, 0x2ecc71)] })
      }
      case 'lockdown': {
        const on = i.options.getString('mode') === 'on'
        await i.reply({ content: `${on ? '🔒 Locking' : '🔓 Unlocking'} all text channels…`, ephemeral: true })
        const chans = i.guild.channels.cache.filter(c => c.type === 0)
        let n = 0
        for (const ch of chans.values()) { await ch.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: on ? false : null }).catch(() => null); n++ }
        return i.editReply(`${on ? '🔒 Locked' : '🔓 Unlocked'} **${n}** channels.`)
      }
      case 'slowmode': {
        const s = i.options.getInteger('seconds'), ch = i.options.getChannel('channel') || i.channel
        await ch.setRateLimitPerUser(s).catch(() => null)
        return i.reply({ embeds: [embed('🐌 Slowmode', s ? `<#${ch.id}> → **${s}s** between messages.` : `Slowmode off in <#${ch.id}>.`)] })
      }
      case 'nick': {
        const m = i.options.getMember('user'), name = i.options.getString('nickname') || null
        if (!m?.manageable) return i.reply({ content: 'I can\'t change that user\'s nickname.', ephemeral: true })
        await m.setNickname(name).catch(() => null)
        return i.reply({ embeds: [embed('✏️ Nickname', `<@${m.id}> → ${name ? `**${name}**` : 'reset'}`)] })
      }
      case 'addrole': {
        const m = i.options.getMember('user'), role = i.options.getRole('role')
        await m.roles.add(role).catch(() => null)
        return i.reply({ embeds: [embed('✅ Role added', `<@&${role.id}> → <@${m.id}>`)] })
      }
      case 'removerole': {
        const m = i.options.getMember('user'), role = i.options.getRole('role')
        await m.roles.remove(role).catch(() => null)
        return i.reply({ embeds: [embed('➖ Role removed', `<@&${role.id}> from <@${m.id}>`, 0xf0a020)] })
      }
      case 'unban': {
        const id = i.options.getString('userid')
        await i.guild.members.unban(id).catch(() => null)
        return i.reply({ embeds: [embed('♻️ Unbanned', `<@${id}> (\`${id}\`)`, 0x2ecc71)] })
      }
      case 'unmute': {
        const m = i.options.getMember('user')
        await m?.timeout(null).catch(() => null)
        return i.reply({ embeds: [embed('🔊 Unmuted', `<@${m.id}> timeout removed.`, 0x2ecc71)] })
      }
      case 'say': {
        const msg = i.options.getString('message'), ch = i.options.getChannel('channel') || i.channel
        await ch.send(msg).catch(() => null)
        return i.reply({ content: `Sent in <#${ch.id}> ✓`, ephemeral: true })
      }
      case 'testwelcome': {
        const cfg = store.getConfig(i.guildId)
        const target = cfg.welcomeChannel ? i.guild.channels.cache.get(cfg.welcomeChannel) : i.channel
        if (!target) return i.reply({ content: 'Welcome channel not found — set one with `/config welcome_channel:#ch`.', ephemeral: true })
        await target.send(buildWelcome(i.member)).catch(() => null)
        return i.reply({ content: `✅ Test welcome posted in <#${target.id}>${cfg.welcomeChannel ? '' : ' (no welcome channel set — used here)'}.`, ephemeral: true })
      }
      case 'warn': { const u = i.options.getUser('user'), reason = i.options.getString('reason'), c = store.addWarn(u.id, uid, reason); u.send(`⚠️ Warned in **${i.guild.name}**: ${reason}`).catch(() => null); return i.reply({ embeds: [embed('⚠️ Warned', `<@${u.id}> — ${reason}\nTotal: **${c}**`, 0xf0a020)] }) }
      case 'addpoints': { const u = i.options.getUser('user'), amount = i.options.getInteger('amount'), b = store.addPoints(u.id, amount); return i.reply({ embeds: [embed('🛠️ Balance adjusted', `<@${u.id}> ${amount>=0?'+':''}${amount}\nNew: ${fmt(b)}`)] }) }
      case 'config': {
        const patch = {}
        const lc = i.options.getChannel('levelup_channel'); if (lc) patch.levelupChannel = lc.id
        const wc = i.options.getChannel('welcome_channel'); if (wc) patch.welcomeChannel = wc.id
        const wm = i.options.getString('welcome_message'); if (wm) patch.welcomeMessage = wm
        const ar = i.options.getRole('autorole'); if (ar) patch.autorole = ar.id
        const sr = i.options.getRole('support_role'); if (sr) patch.supportRole = sr.id
        const lbc = i.options.getChannel('leaderboard_channel'); if (lbc) { patch.leaderboardChannel = lbc.id; patch.leaderboardMsg = null }
        if (!Object.keys(patch).length) { const c = store.getConfig(i.guildId); return i.reply({ embeds: [embed('⚙️ Config', `Level-up: ${c.levelupChannel?`<#${c.levelupChannel}>`:'—'}\nWelcome: ${c.welcomeChannel?`<#${c.welcomeChannel}>`:'—'}\nWelcome msg: ${c.welcomeMessage?'custom':'default'}\nAutorole: ${c.autorole?`<@&${c.autorole}>`:'—'}\nCounters: ${c.counters?'✅ set up':'—'}`)], ephemeral: true }) }
        store.setConfig(i.guildId, patch)
        if (patch.leaderboardChannel) postLeaderboards(i.guild).catch(() => {})
        return i.reply({ embeds: [embed('✅ Config updated', Object.keys(patch).filter(k => k !== 'leaderboardMsg').join(', '))], ephemeral: true })
      }
      case 'counters': {
        await i.reply({ content: '⏳ Creating the 📊 Server Stats category…', ephemeral: true })
        try { await setupCounters(i.guild); return i.editReply('✅ Created **📊 Server Stats** with live Members / Humans / Boosts counters. They auto-update as people join & leave.') }
        catch (e) { return i.editReply('❌ Could not create channels — make sure I have **Manage Channels**. ' + e.message) }
      }
    }
  } catch (e) {
    console.error('[bot] interaction error:', e)
    if (!i.replied && !i.deferred) i.reply({ content: '⚠️ Something went wrong.', ephemeral: true }).catch(() => {})
  }
}

function onMessage(msg) {
  if (msg.author.bot || !msg.guild) return
  const now = Date.now()
  if ((xpCooldown.get(msg.author.id) || 0) > now) return
  xpCooldown.set(msg.author.id, now + 60000)
  const res = store.addXp(msg.author.id, 15 + Math.floor(Math.random() * 11))
  if (res.leveledUp) {
    const cfg = store.getConfig(msg.guild.id)
    const ch = cfg.levelupChannel ? msg.guild.channels.cache.get(cfg.levelupChannel) : msg.channel
    ch?.send({ embeds: [embed('⬆️ Level Up!', `<@${msg.author.id}> reached **Level ${res.level}**!`)] }).catch(() => {})
  }
}

function buildWelcome(member) {
  const cfg = store.getConfig(member.guild.id)
  const count = member.guild.memberCount
  const text = (cfg.welcomeMessage || 'Welcome {user} to **{server}**! You’re our **{count}th** member. 🎉\nUse `/link` to connect your TikTok and grab your points.')
    .replace(/{user}/g, `<@${member.id}>`).replace(/{username}/g, member.user.username)
    .replace(/{server}/g, member.guild.name).replace(/{count}/g, count)
  const e = new EmbedBuilder().setColor(0x00e5a0)
    .setAuthor({ name: `${member.user.username} just joined`, iconURL: member.user.displayAvatarURL() })
    .setTitle('👋 Welcome!')
    .setDescription(text)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .addFields(
      { name: '📊 Member', value: `#${count}`, inline: true },
      { name: '📅 Account age', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`, inline: true },
    )
    .setFooter({ text: member.guild.name }).setTimestamp()
  return { content: `<@${member.id}>`, embeds: [e] }
}
function onMemberAdd(member) {
  const cfg = store.getConfig(member.guild.id)
  if (cfg.autorole) member.roles.add(cfg.autorole).catch(() => {})
  updateCounters(member.guild)
  if (cfg.welcomeChannel) {
    const ch = member.guild.channels.cache.get(cfg.welcomeChannel)
    ch?.send(buildWelcome(member)).catch(() => {})
  }
}
function onMemberRemove(member) { updateCounters(member.guild) }

// ── Live member-count channels ──
const _counterTimers = new Map() // guildId -> debounce timer
function updateCounters(guild) {
  const c = store.getConfig(guild.id).counters
  if (!c) return
  clearTimeout(_counterTimers.get(guild.id))
  _counterTimers.set(guild.id, setTimeout(async () => {
    try {
      let bots = guild.members.cache.filter(m => m.user.bot).size
      try { const all = await guild.members.fetch(); bots = all.filter(m => m.user.bot).size } catch {}
      const total = guild.memberCount, boosts = guild.premiumSubscriptionCount || 0
      const set = async (id, name) => { if (!id) return; const ch = guild.channels.cache.get(id); if (ch) await ch.setName(name).catch(() => {}) }
      await set(c.members, `👥 Members: ${total}`)
      await set(c.humans, `🧑 Humans: ${total - bots}`)
      await set(c.boosts, `🚀 Boosts: ${boosts}`)
    } catch {}
  }, 4000)) // debounce — Discord rate-limits channel renames (~2 / 10min)
}
async function setupCounters(guild) {
  // Compute correct values up front so channels are created with final names
  // (Discord rate-limits renames, so avoid an immediate rename).
  let bots = 0
  try { const all = await guild.members.fetch(); bots = all.filter(m => m.user.bot).size } catch {}
  const total = guild.memberCount, boosts = guild.premiumSubscriptionCount || 0
  const cat = await guild.channels.create({
    name: '📊 Server Stats', type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.Connect] }],
  })
  const mk = name => guild.channels.create({
    name, type: ChannelType.GuildVoice, parent: cat.id,
    permissionOverwrites: [{ id: guild.id, deny: [PermissionFlagsBits.Connect] }],
  })
  const membersCh = await mk(`👥 Members: ${total}`)
  const humansCh = await mk(`🧑 Humans: ${bots ? total - bots : total}`)
  const boostsCh = await mk(`🚀 Boosts: ${boosts}`)
  store.setConfig(guild.id, { counters: { members: membersCh.id, humans: humansCh.id, boosts: boostsCh.id } })
}

// DM users when their TikTok link is confirmed (fired from tiktok.js via bus)
bus.on('link', async ({ discordId, nickname }) => {
  const u = client && await client.users.fetch(discordId).catch(() => null)
  u?.send(`✅ Your TikTok **@${nickname}** is now linked! Your live points are on this account — use /balance.`).catch(() => {})
})

async function startBot(cfg) {
  CFG = cfg || {}
  if (!CFG.botToken || !CFG.clientId) throw new Error('BOT_TOKEN and CLIENT_ID are required')
  // Base intents need NO privileged toggles. If the app has the privileged
  // intents enabled in the Developer Portal, we add them for XP/welcome/autorole.
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
  if (CFG.privilegedIntents) intents.push(GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent)
  client = new Client({ intents, partials: [Partials.Channel] })
  client.on('interactionCreate', handleInteraction)
  client.on('messageCreate', onMessage)
  client.on('guildMemberAdd', onMemberAdd)
  client.on('guildMemberRemove', onMemberRemove)
  client.once('ready', async () => {
    console.log(`[bot] logged in as ${client.user.tag}`)
    client.user.setActivity('TikTok LIVE 🎰', { type: 3 })
    bus.emit('status', { discord: true, tag: client.user.tag })
    try { await registerCommands() } catch (e) { console.error('[bot] register failed', e.message) }
    client.guilds.cache.forEach(g => updateCounters(g))
    setInterval(() => client.guilds.cache.forEach(g => updateCounters(g)), 10 * 60 * 1000)
    // Money leaderboard: refresh now + every 24h
    client.guilds.cache.forEach(g => postLeaderboards(g).catch(() => {}))
    setInterval(() => client.guilds.cache.forEach(g => postLeaderboards(g).catch(() => {})), 24 * 60 * 60 * 1000)
  })
  await client.login(CFG.botToken)
  return client
}

async function stopBot() { try { await client?.destroy() } catch {} client = null }

module.exports = { startBot, stopBot, botStatus: () => ({ up: !!client, tag: client?.user?.tag || null }) }
