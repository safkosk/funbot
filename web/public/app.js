// app.js — FunBot Casino front-end. Server decides outcomes; we animate to them.
const $ = s => document.querySelector(s)
const $$ = s => [...document.querySelectorAll(s)]
let TOKEN = localStorage.getItem('fc_token') || ''
const wait = ms => new Promise(r => setTimeout(r, ms))

// [id, cover emoji, name, glow, provider, badge, rtp]
const GAMES = [
  ['plinko','🔻','Plinko','#00b3ff','FunBot Originals','NEW',99],
  ['crash','🚀','Crash','#ff5c8a','FunBot Originals','HOT',99],
  ['roulette','🎡','Roulette','#e63b5e','European','HOT',97],
  ['slots','🎰','Slots','#ffcc4d','Classic',null,96],
  ['blackjack','🃏','Blackjack','#7c5cff','Table',null,99],
  ['dostihy','🏇','Dostihy','#34d17f','Racing',null,96],
  ['cups','🥤','Cups','#ff5c8a','Arcade',null,97],
  ['dice','🎲','Dice','#00e5a0','Arcade',null,98],
  ['coinflip','🪙','Coinflip','#ffcc4d','Arcade',null,98],
  ['higherlower','🔼','Higher / Lower','#00b3ff','Cards',null,98],
]
const AMTKEY = { rl:'roulette', sl:'slots', cr:'crash', bj:'blackjack', cf:'coinflip', dc:'dice', cp:'cups', dt:'dostihy', hl:'higherlower', pk:'plinko' }
const AMT = {}; Object.values(AMTKEY).forEach(g => AMT[g] = '100')
const amt = g => AMT[g]

async function api(path, data) {
  const res = await fetch(path, { method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-token': TOKEN }, body: data ? JSON.stringify(data) : undefined })
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || 'Error'); return j
}
function setBal(b) { if (b == null) return; const el = $('#bal'); el.textContent = Number(b).toLocaleString(); const c = el.closest('.balance'); c.classList.add('bump'); setTimeout(() => c.classList.remove('bump'), 200) }

// ── login ──
async function doLogin(code) {
  try { const r = await api('/api/login', { code }); TOKEN = r.token; localStorage.setItem('fc_token', TOKEN); setBal(r.balance); showApp() }
  catch (e) { $('#login-err').textContent = e.message }
}
$('#login-btn').onclick = () => doLogin($('#code').value)
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin($('#code').value) })
$('#logout').onclick = () => { localStorage.removeItem('fc_token'); location.reload() }
function showApp() { $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); buildLobby(); buildAmounts(); initWheel(); buildRouletteBets(); buildCrashTargets(); buildDice(); buildDostihy() }

// ── lobby + nav ──
function buildLobby() {
  $('#games').innerHTML = GAMES.map(([id,ico,name,glow,prov,badge,rtp]) =>
    `<div class="game-card" data-game="${id}" style="--glow:${glow}">
       ${badge ? `<span class="badge" style="background:${glow}">${badge}</span>` : ''}
       <div class="cover">${ico}</div>
       <div class="foot"><div class="gc-name">${name}</div><div class="gc-sub"><span>${prov}</span><span class="gc-rtp">RTP ${rtp}%</span></div></div>
     </div>`).join('')
  $$('.game-card').forEach(c => c.onclick = () => openView(c.dataset.game))
}
$$('.back').forEach(b => b.onclick = () => openView('lobby'))
$('#home-brand').onclick = () => openView('lobby')
function openView(id) { $$('.view').forEach(v => v.classList.remove('active')); $('#' + id).classList.add('active'); if (id === 'crash') drawCrash([[0,1]], 2, false); if (id === 'plinko') pkInit() }

// ── amount selectors ──
function buildAmounts() {
  const presets = [['100','100'],['500','500'],['1K','1000'],['5K','5000'],['All','all']]
  $$('.amount-row').forEach(row => {
    const game = AMTKEY[row.dataset.amtFor]; row.innerHTML = ''
    presets.forEach(([label,val]) => { const b = document.createElement('button'); b.className = 'btn small' + (val === AMT[game] ? ' sel' : ''); b.textContent = label
      b.onclick = () => { AMT[game] = val; [...row.children].forEach(c => c.classList.remove('sel')); b.classList.add('sel') }; row.appendChild(b) })
  })
}

// ════ ROULETTE ════
const WHEEL=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26]
const REDN=new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36])
const rColor=n=>n===0?'#2a9d55':REDN.has(n)?'#d4263a':'#1c1c22'
let wheelRot=0,wheelCtx
function initWheel(){ wheelCtx=$('#wheel').getContext('2d'); drawWheel(0) }
function drawWheel(rot){ const c=wheelCtx,S=380,cx=S/2,cy=S/2,R=178,seg=(Math.PI*2)/37
  c.clearRect(0,0,S,S)
  for(let i=0;i<37;i++){const n=WHEEL[i],a1=-Math.PI/2+i*seg+rot,a2=a1+seg
    c.beginPath();c.moveTo(cx,cy);c.arc(cx,cy,R,a1,a2);c.closePath();c.fillStyle=rColor(n);c.fill();c.strokeStyle='#00000055';c.stroke()
    const am=a1+seg/2;c.save();c.translate(cx+Math.cos(am)*(R-15),cy+Math.sin(am)*(R-15));c.rotate(am+Math.PI/2)
    c.fillStyle='#fff';c.font='bold 13px sans-serif';c.textAlign='center';c.fillText(n,0,4);c.restore()}
  c.beginPath();c.arc(cx,cy,54,0,Math.PI*2);c.fillStyle='#c9a24b';c.fill()
  c.beginPath();c.arc(cx,cy,45,0,Math.PI*2);c.fillStyle='#151d30';c.fill()
  c.fillStyle='#c9a24b';c.font='bold 22px sans-serif';c.textAlign='center';c.fillText('🎡',cx,cy+8)}
function spinWheelTo(n,cb){ const idx=WHEEL.indexOf(n),seg=(Math.PI*2)/37,target=Math.PI*2*6-idx*seg,start=wheelRot,dur=4200,t0=performance.now()
  const ease=x=>1-Math.pow(1-x,3)
  function f(t){const p=Math.min(1,(t-t0)/dur);wheelRot=start+(target-start)*ease(p);drawWheel(wheelRot%(Math.PI*2));p<1?requestAnimationFrame(f):(wheelRot=target%(Math.PI*2),cb())}
  requestAnimationFrame(f)}
function buildRouletteBets(){ const bets=[['red','Red'],['black','Black'],['green','0'],['even','Even'],['odd','Odd'],['low','1-18'],['high','19-36']]
  $('#rl-bets').innerHTML=''; bets.forEach(([v,l])=>{const b=document.createElement('button');b.className='btn';b.textContent=l;b.onclick=()=>playRoulette(v,null);$('#rl-bets').appendChild(b)})
  $$('#roulette [data-bet="number"]')[0].onclick=()=>{const n=parseInt($('#rl-number').value);if(isNaN(n)||n<0||n>36)return;playRoulette('number',n)} }
let rlBusy=false
async function playRoulette(bet,number){ if(rlBusy)return;rlBusy=true;$('#rl-result').className='result';$('#rl-result').textContent='Spinning…'
  try{const r=await api('/api/roulette',{bet,number,amount:amt('roulette')})
    spinWheelTo(r.n,()=>{const dot=r.color==='red'?'🔴':r.color==='black'?'⚫':'🟢'
      $('#rl-result').className='result '+(r.win?'win':'lose');$('#rl-result').textContent=r.win?`${dot} ${r.n} — Won +${r.net.toLocaleString()}!`:`${dot} ${r.n} — Lost ${r.amount.toLocaleString()}`
      setBal(r.balance);rlBusy=false})}catch(e){$('#rl-result').textContent=e.message;rlBusy=false} }

// ════ SLOTS ════
const SYM=['🍒','🍋','🍉','🔔','⭐','💎','7️⃣'],rndSym=()=>SYM[Math.floor(Math.random()*SYM.length)]
function fillReel(el,final){const strip=el.querySelector('.strip'),list=[];for(let k=0;k<26;k++)list.push(rndSym());list.push(final)
  strip.innerHTML=list.map(s=>`<div class="sym">${s}</div>`).join('');strip.style.transition='none';strip.style.transform='translateY(0)';return list.length}
let slBusy=false
async function playSlots(){ if(slBusy)return;slBusy=true;$('#sl-result').className='result';$('#sl-result').textContent=''
  $$('.reel').forEach(r=>r.classList.remove('win'))
  try{const r=await api('/api/slots',{amount:amt('slots')});let done=0
    r.reels.forEach((sym,idx)=>{const el=$('#reel'+idx),len=fillReel(el,sym),strip=el.querySelector('.strip');el.classList.add('spinning')
      requestAnimationFrame(()=>requestAnimationFrame(()=>{strip.style.transition=`transform ${2.3+idx*0.5}s cubic-bezier(.12,.66,.2,1)`;strip.style.transform=`translateY(${-(len-1)*120}px)`}))
      const onEnd=()=>{strip.removeEventListener('transitionend',onEnd);el.classList.remove('spinning');if(++done===3)finishSlots(r)};strip.addEventListener('transitionend',onEnd)})
  }catch(e){$('#sl-result').textContent=e.message;slBusy=false} }
function finishSlots(r){ if(r.kind==='triple')$$('.reel').forEach(x=>x.classList.add('win'))
  $('#sl-result').className='result '+(r.net>0?'win':'lose')
  $('#sl-result').textContent=r.kind==='triple'?`🎉 JACKPOT! +${r.net.toLocaleString()}`:r.net>0?`Match! +${r.net.toLocaleString()}`:`Lost ${r.amount.toLocaleString()}`
  setBal(r.balance);slBusy=false }
$('#sl-spin').onclick=playSlots

// ════ CRASH ════
let crTarget=2
function buildCrashTargets(){const opts=[['1.5×',1.5],['2×',2],['3×',3],['5×',5],['10×',10]];$('#cr-targets').innerHTML=''
  opts.forEach(([l,v])=>{const b=document.createElement('button');b.className='btn small'+(v===crTarget?' sel':'');b.textContent=l
    b.onclick=()=>{crTarget=v;[...$('#cr-targets').children].forEach(c=>c.classList.remove('sel'));b.classList.add('sel')};$('#cr-targets').appendChild(b)})}
function drawCrash(points,curMax,crashed){const cv=$('#crashCanvas'),c=cv.getContext('2d'),W=cv.width,H=cv.height
  c.clearRect(0,0,W,H);c.strokeStyle='#18213a';c.lineWidth=1
  for(let g=1;g<=Math.max(2,Math.ceil(curMax));g++){const y=H-(g/Math.max(2,curMax))*(H-24)-12;c.beginPath();c.moveTo(0,y);c.lineTo(W,y);c.stroke()}
  const lastX=(pt)=>(pt[0]/(points[points.length-1][0]||1))*W,lastY=(pt)=>H-((pt[1]-1)/(Math.max(2,curMax)-1||1))*(H-24)-12
  c.beginPath();points.forEach((p,i)=>{const x=lastX(p),y=lastY(p);i?c.lineTo(x,y):c.moveTo(x,y)})
  const grad=c.createLinearGradient(0,0,W,0);grad.addColorStop(0,'#00e5a0');grad.addColorStop(1,crashed?'#f0556a':'#7c5cff')
  c.strokeStyle=crashed?'#f0556a':grad;c.lineWidth=3;c.stroke()
  const lp=points[points.length-1];$('#crash-rocket').style.left=(lastX(lp)-6)+'px';$('#crash-rocket').style.bottom=(H-lastY(lp)-6)+'px'}
let crBusy=false
async function playCrash(){ if(crBusy)return;crBusy=true;$('#cr-result').className='result';$('#cr-result').textContent=''
  const mult=$('#crash-mult');mult.className='crash-mult';mult.textContent='1.00×'
  try{const r=await api('/api/crash',{target:crTarget,amount:amt('crash')}),stopAt=r.win?crTarget:r.crash,pts=[[0,1]],t0=performance.now(),speed=1500
    function f(t){const el=(t-t0)/speed;let m=+(Math.pow(1.9,el)).toFixed(2)
      if(m>=stopAt){m=stopAt;pts.push([el,m]);drawCrash(pts,Math.max(2,m),!r.win);mult.textContent=m.toFixed(2)+'×'
        if(r.win){mult.className='crash-mult cashed';$('#cr-result').className='result win';$('#cr-result').textContent=`Cashed out ${crTarget}× — +${r.net.toLocaleString()}!`}
        else{mult.className='crash-mult crashed';mult.textContent='💥 '+r.crash.toFixed(2)+'×';$('#cr-result').className='result lose';$('#cr-result').textContent=`Crashed — lost ${r.amount.toLocaleString()}`}
        setBal(r.balance);crBusy=false;return}
      pts.push([el,m]);drawCrash(pts,Math.max(2,m),false);mult.textContent=m.toFixed(2)+'×';requestAnimationFrame(f)}
    requestAnimationFrame(f)}catch(e){$('#cr-result').textContent=e.message;crBusy=false} }
$('#cr-play').onclick=playCrash

// ════ BLACKJACK ════
const suitRed=s=>s==='♥'||s==='♦'
const cardLabel=cd=>{const r=cd.rank===1?'A':cd.rank===11?'J':cd.rank===12?'Q':cd.rank===13?'K':cd.rank;return r+cd.suit}
function renderCards(el,cards,hideSecond){el.innerHTML=cards.map((cd,idx)=>(hideSecond&&idx===1)?`<div class="pcard back">🂠</div>`:`<div class="pcard ${suitRed(cd.suit)?'red':''}">${cardLabel(cd)}</div>`).join('')}
async function bjDeal(){ $('#bj-result').textContent='';$('#bj-result').className='result'
  try{const r=await api('/api/bj/start',{amount:amt('blackjack')})
    renderCards($('#bj-player'),r.player,false);renderCards($('#bj-dealer'),r.dealer,!r.result)
    $('#bj-pv').textContent='('+r.playerValue+')';$('#bj-dv').textContent=r.dealerValue!=null?'('+r.dealerValue+')':'';setBal(r.balance)
    if(r.result==='blackjack'){$('#bj-result').className='result win';$('#bj-result').textContent=`🃏 Blackjack! +${r.net.toLocaleString()}`;return}
    $('#bj-bet-controls').classList.add('hidden');$('#bj-actions').classList.remove('hidden')
  }catch(e){$('#bj-result').textContent=e.message} }
async function bjHit(){ try{const r=await api('/api/bj/hit',{});renderCards($('#bj-player'),r.player,false);$('#bj-pv').textContent='('+r.playerValue+')'
    if(r.bust){$('#bj-result').className='result lose';$('#bj-result').textContent='Bust! You lost.';setBal(r.balance);bjEnd()}}catch(e){$('#bj-result').textContent=e.message} }
async function bjStand(){ try{const r=await api('/api/bj/stand',{});renderCards($('#bj-dealer'),r.dealer,false);$('#bj-dv').textContent='('+r.dealerValue+')'
    const msg=r.result==='win'?`You win! +${r.net.toLocaleString()}`:r.result==='push'?'Push — bet returned':'Dealer wins — you lost'
    $('#bj-result').className='result '+(r.result==='win'?'win':r.result==='push'?'':'lose');$('#bj-result').textContent=msg;setBal(r.balance);bjEnd()}catch(e){$('#bj-result').textContent=e.message} }
function bjEnd(){$('#bj-actions').classList.add('hidden');$('#bj-bet-controls').classList.remove('hidden')}
$('#bj-deal').onclick=bjDeal;$('#bj-hit').onclick=bjHit;$('#bj-stand').onclick=bjStand

// ════ COINFLIP ════
let cfRot=0,cfBusy=false
$$('[data-cf]').forEach(b=>b.onclick=()=>playCoin(b.dataset.cf))
async function playCoin(side){ if(cfBusy)return;cfBusy=true;$('#cf-result').className='result';$('#cf-result').textContent='Flipping…'
  try{const r=await api('/api/coinflip',{side,amount:amt('coinflip')})
    const coin=$('#coin');cfRot=Math.ceil(cfRot/360)*360+360*5+(r.result==='tails'?180:0)
    coin.style.transition='transform 2.1s cubic-bezier(.2,.7,.2,1)';coin.style.transform=`rotateY(${cfRot}deg)`
    await wait(2200)
    $('#cf-result').className='result '+(r.win?'win':'lose');$('#cf-result').textContent=r.win?`${r.result}! +${r.net.toLocaleString()}`:`${r.result} — lost ${r.amount.toLocaleString()}`
    setBal(r.balance);cfBusy=false}catch(e){$('#cf-result').textContent=e.message;cfBusy=false} }

// ════ DICE ════
const DIE=['⚀','⚁','⚂','⚃','⚄','⚅']
let dcBusy=false
function buildDice(){$('#dc-bets').innerHTML='';for(let n=1;n<=6;n++){const b=document.createElement('button');b.className='btn';b.textContent=DIE[n-1]+' '+n;b.onclick=()=>playDice(n);$('#dc-bets').appendChild(b)}}
async function playDice(guess){ if(dcBusy)return;dcBusy=true;$('#dc-result').className='result';$('#dc-result').textContent=''
  const die=$('#die');die.classList.add('rolling')
  try{const r=await api('/api/dice',{guess,amount:amt('dice')})
    const iv=setInterval(()=>die.textContent=DIE[Math.floor(Math.random()*6)],90)
    await wait(1200);clearInterval(iv);die.classList.remove('rolling');die.textContent=DIE[r.roll-1]
    $('#dc-result').className='result '+(r.win?'win':'lose');$('#dc-result').textContent=r.win?`Rolled ${r.roll} — Won +${r.net.toLocaleString()}!`:`Rolled ${r.roll} — lost ${r.amount.toLocaleString()}`
    setBal(r.balance);dcBusy=false}catch(e){die.classList.remove('rolling');$('#dc-result').textContent=e.message;dcBusy=false} }

// ════ CUPS ════
let cpBusy=false
$$('#cups-stage .cup').forEach(c=>c.onclick=()=>playCups(parseInt(c.dataset.cup)))
async function playCups(pick){ if(cpBusy)return;cpBusy=true
  const stage=$('#cups-stage'),cups=$$('#cups-stage .cup');cups.forEach(c=>{c.classList.remove('lift');c.querySelector('.ball')?.remove()})
  $('#cp-result').className='result';$('#cp-result').textContent='Shuffling…'
  try{const r=await api('/api/cups',{pick,amount:amt('cups')})
    stage.classList.add('shuffling');await wait(600);stage.classList.remove('shuffling')
    const ball=document.createElement('span');ball.className='ball';ball.textContent='🔴';cups[r.ball].appendChild(ball)
    cups[pick].classList.add('lift');if(r.ball!==pick)cups[r.ball].classList.add('lift');await wait(200)
    $('#cp-result').className='result '+(r.win?'win':'lose');$('#cp-result').textContent=r.win?`Found it! +${r.net.toLocaleString()}`:`Empty — lost ${r.amount.toLocaleString()}`
    setBal(r.balance);cpBusy=false}catch(e){$('#cp-result').textContent=e.message;cpBusy=false} }

// ════ DOSTIHY ════
const HORSES=[['Red','🐎','#f0556a'],['Blue','🐎','#5b8dff'],['Green','🐎','#34d17f'],['Yellow','🐎','#ffcc4d']]
let dtBusy=false
function buildDostihy(){ $('#track').innerHTML=HORSES.map((h,i)=>`<div class="lane" data-lane="${i}"><span class="horse">${h[1]}</span><span class="flag">🏁</span></div>`).join('')
  $('#dt-bets').innerHTML=''; HORSES.forEach((h,i)=>{const b=document.createElement('button');b.className='btn';b.textContent=h[1]+' '+h[0];b.style.borderColor=h[2];b.onclick=()=>playRace(i);$('#dt-bets').appendChild(b)}) }
async function playRace(pick){ if(dtBusy)return;dtBusy=true;$('#dt-result').className='result';$('#dt-result').textContent='And they’re off…'
  const lanes=$$('#track .lane');lanes.forEach((l,i)=>{l.classList.remove('won');l.classList.toggle('mine',i===pick);l.querySelector('.horse').style.transition='none';l.querySelector('.horse').style.left='4px'})
  try{const r=await api('/api/dostihy',{pick,amount:amt('dostihy')})
    const W=$('#track').clientWidth-46
    lanes.forEach((l,i)=>{const dur=i===r.winner?1.9:2.1+Math.random()*0.9;const h=l.querySelector('.horse')
      requestAnimationFrame(()=>{h.style.transition=`left ${dur}s cubic-bezier(.3,.1,.5,1)`;h.style.left=W+'px'})})
    await wait(2100);lanes[r.winner].classList.add('won')
    $('#dt-result').className='result '+(r.win?'win':'lose');$('#dt-result').textContent=r.win?`${HORSES[r.winner][0]} wins — +${r.net.toLocaleString()}!`:`${HORSES[r.winner][0]} wins — you lost ${r.amount.toLocaleString()}`
    setBal(r.balance);dtBusy=false}catch(e){$('#dt-result').textContent=e.message;dtBusy=false} }

// ════ HIGHER / LOWER ════
let hlBusy=false
$$('[data-hl]').forEach(b=>b.onclick=()=>playHL(b.dataset.hl))
async function playHL(guess){ if(hlBusy)return;hlBusy=true;$('#hl-result').className='result';$('#hl-result').textContent=''
  $('#hl-a').textContent='?';$('#hl-b').className='pcard big back';$('#hl-b').textContent='🂠'
  try{const r=await api('/api/higherlower',{guess,amount:amt('higherlower')})
    $('#hl-a').textContent=r.a;await wait(500)
    $('#hl-b').className='pcard big';$('#hl-b').textContent=r.b;await wait(300)
    $('#hl-result').className='result '+(r.win?'win':'lose');$('#hl-result').textContent=r.win?`${r.a} → ${r.b} — Correct! +${r.net.toLocaleString()}`:`${r.a} → ${r.b} — lost ${r.amount.toLocaleString()}`
    setBal(r.balance);hlBusy=false}catch(e){$('#hl-result').textContent=e.message;hlBusy=false} }

// ════ PLINKO ════
let pkBusy = false, pkCtx, pkTable = []
const pkRows = () => parseInt($('#pk-rows').value) || 16
const pkRisk = () => $('#pk-risk').value || 'medium'
function bucketColor(m) { return m >= 10 ? '#ffd54a' : m >= 3 ? '#ffb020' : m >= 1 ? '#7bd945' : '#3a9d55' }
let pkWired = false
async function pkInit() {
  pkCtx = $('#plinkoCanvas').getContext('2d')
  if (!pkWired) {
    pkWired = true
    $('#pk-rows').onchange = () => { pkLoadTable(); pkDrawBoard(null) }
    $('#pk-risk').onchange = () => { pkLoadTable(); pkDrawBoard(null) }
    $('#pk-drop').onclick = pkDrop
  }
  await pkLoadTable(); pkDrawBoard(null)
}
async function pkLoadTable() {
  try { const r = await api(`/api/plinko/table?rows=${pkRows()}&risk=${pkRisk()}`); pkTable = r.table } catch { pkTable = [] }
  renderBuckets()
}
function renderBuckets() {
  $('#plinko-buckets').innerHTML = pkTable.map((m, i) => `<div class="bk" data-i="${i}" style="background:${bucketColor(m)}">${m}×</div>`).join('')
}
function pkGeom() {
  const cv = $('#plinkoCanvas'), W = cv.width, H = cv.height, R = pkRows()
  const m = 18, top = 22, bottom = H - 20, rowH = (bottom - top) / R, bucketW = (W - 2 * m) / (R + 1)
  const xAt = col => m + (col + 0.5) * bucketW, yAt = r => top + r * rowH
  return { W, H, R, m, top, rowH, bucketW, xAt, yAt }
}
// Multiple balls can fall at once (spamable). Each ball animates independently.
let pkBalls = [], pkLoop = null
const SEG_MS = 85
function pkDrawBoard() {
  const g = pkGeom(), c = pkCtx
  c.clearRect(0, 0, g.W, g.H)
  c.fillStyle = '#cdd6e6'
  for (let r = 0; r < g.R; r++) {
    const start = g.R / 2 - r / 2
    for (let k = 0; k <= r; k++) { c.beginPath(); c.arc(g.xAt(start + k), g.yAt(r), 3, 0, Math.PI * 2); c.fill() }
  }
  for (const b of pkBalls) {
    if (b.x == null) continue
    c.beginPath(); c.arc(b.x, b.y, 7, 0, Math.PI * 2); c.fillStyle = '#ffd54a'; c.shadowColor = '#ffd54a'; c.shadowBlur = 12; c.fill(); c.shadowBlur = 0
  }
}
function pkTick(t) {
  const g = pkGeom()
  for (const b of pkBalls) {
    if (b.landed) continue
    const seg = Math.floor((t - b.t0) / SEG_MS)
    if (seg >= b.cols.length - 1) {
      b.x = g.xAt(b.cols[b.cols.length - 1]); b.y = g.yAt(b.cols.length - 1); b.landed = true; b.landedAt = t; pkOnLand(b)
    } else {
      const p = ((t - b.t0) - seg * SEG_MS) / SEG_MS, from = b.cols[seg], to = b.cols[seg + 1]
      b.x = g.xAt(from + (to - from) * p)
      b.y = g.yAt(seg) + (g.yAt(seg + 1) - g.yAt(seg)) * p - Math.sin(p * Math.PI) * 6
    }
  }
  pkBalls = pkBalls.filter(b => !b.landed || (t - b.landedAt < 350))
  pkDrawBoard()
  if (pkBalls.length) pkLoop = requestAnimationFrame(pkTick)
  else { pkLoop = null; pkDrawBoard() }
}
function pkOnLand(b) {
  const r = b.result
  const bk = $(`#plinko-buckets .bk[data-i="${r.index}"]`)
  if (bk) { bk.classList.add('hit'); setTimeout(() => bk.classList.remove('hit'), 450) }
  $('#pk-result').className = 'result ' + (r.net > 0 ? 'win' : 'lose')
  $('#pk-result').textContent = `${r.mult}× — ${r.net >= 0 ? `Won +${r.net.toLocaleString()}` : `Lost ${(-r.net).toLocaleString()}`}`
  setBal(r.balance)
}
async function pkDrop() {
  try {
    const r = await api('/api/plinko', { rows: pkRows(), risk: pkRisk(), amount: amt('plinko') })
    pkTable = r.table; renderBuckets()
    const cols = [pkGeom().R / 2]
    for (let i = 0; i < r.rows; i++) cols.push(cols[i] + (r.path[i] ? 0.5 : -0.5))
    pkBalls.push({ cols, t0: performance.now(), result: r, landed: false, x: null })
    if (!pkLoop) pkLoop = requestAnimationFrame(pkTick)
  } catch (e) { $('#pk-result').textContent = e.message }
}
// ── boot ──
if (TOKEN) api('/api/me').then(r => { setBal(r.balance); showApp() }).catch(() => localStorage.removeItem('fc_token'))
