const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('nl-NL', {style:'currency',currency:'USD'});
const date = new Intl.DateTimeFormat('nl-NL',{dateStyle:'short',timeStyle:'short'});
const dateOnly = new Intl.DateTimeFormat('nl-NL',{dateStyle:'short'});
let active = 'day';
let data;
let history = [];
try { history = JSON.parse(localStorage.getItem('xauusd-history') || '[]'); } catch {}
const value = n => Number.isFinite(n) ? money.format(n) : '—';
const set = (id,text) => { $(id).textContent = text; };

function list(id, items, empty) {
  const nodes = items.map(item => {
    const li = document.createElement('li');
    const title = document.createElement(item.url ? 'a' : 'span');
    if (item.url) {
      title.href = item.url;
      title.target = '_blank';
      title.rel = 'noopener noreferrer';
    }
    title.textContent = item.title;
    const details = document.createElement('small');
    details.textContent = [item.source, Number.isFinite(item.date) ? date.format(item.date) : ''].filter(Boolean).join(' · ');
    li.append(title,details);
    return li;
  });
  if (!nodes.length) {
    const li = document.createElement('li');
    li.textContent = empty;
    nodes.push(li);
  }
  $(id).replaceChildren(...nodes);
}
function draw(points) {
  const chart = $('chart');
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  const scale = window.devicePixelRatio || 1;
  chart.width = width * scale;
  chart.height = height * scale;
  const ctx = chart.getContext('2d');
  ctx.scale(scale,scale);
  ctx.font = '11px system-ui';
  if (points.length < 2) {
    ctx.fillStyle = '#a8b3a6';
    ctx.fillText('Onvoldoende koershistorie', 5, height/2);
    return;
  }
  const prices = points.map(p => p[1]);
  const times = points.map(p => p[0]);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const margin = 12;
  const span = Math.max(high - low, 0.01);
  const x = t => 4 + (t-times[0]) / (times.at(-1)-times[0]) * Math.max(1,width-67);
  const y = n => height-margin - ((n-low) / span) * (height-2*margin);
  ctx.fillStyle = '#a8b3a6';
  for (const level of [low,(low+high)/2,high]) {
    ctx.strokeStyle = '#405044';
    ctx.beginPath();
    ctx.moveTo(4,y(level));
    ctx.lineTo(width-58,y(level));
    ctx.stroke();
    ctx.fillText(level.toFixed(2),width-54,y(level)+4);
  }
  ctx.beginPath();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ebcd82';
  points.forEach(([t,p],i) => i ? ctx.lineTo(x(t),y(p)) : ctx.moveTo(x(t),y(p)));
  ctx.stroke();
}
function mt5Details() {
  const setup = data?.setups?.[active];
  const quote = data?.quote;
  const now = Date.now();
  if (!setup || data.pause || !quote?.fresh || now - data.checked >= 150000 ||
      now - quote.asOf > 300000 || !['BUY','SELL'].includes(setup.side) ||
      ![setup.entry, setup.stop, setup.target].every(price => Number.isFinite(price) && price > 0)) return '';
  return [
    'XAUUSD ' + setup.side,
    'Instap: ' + setup.entry.toFixed(2),
    'Stop loss: ' + setup.stop.toFixed(2),
    'Take profit: ' + setup.target.toFixed(2)
  ].join('\n');
}

$('mt5-copy').addEventListener('click', async () => {
  const details = mt5Details();
  if (!details) {
    $('mt5-details').hidden = true;
    set('mt5-status','Dit signaal is niet meer actueel.');
    return;
  }
  const field = $('mt5-details');
  field.value = details;
  field.hidden = false;
  try {
    await navigator.clipboard.writeText(details);
    set('mt5-status','Gekopieerd. Neem de waarden over in je MT5-order.');
  } catch {
    field.focus();
    field.select();
    set('mt5-status','Selecteer en kopieer de waarden hieronder.');
  }
});

function render() {
  const setup = data?.setups?.[active];
  const test = data?.tests?.[active];
  const quote = data?.quote;
  const current = data && Date.now() - data.checked < 150000;
  const fresh = current && quote?.fresh && Date.now() - quote.asOf <= 300000;
  const side = current && (fresh || setup?.side === 'NO TRADE') ? (setup?.side || 'NO TRADE') : 'NO TRADE';
  set('price',value(quote?.price));
  set('source',quote ? quote.source + ' · USD per troy ounce · ' + date.format(quote.asOf) : 'Spotkoers tijdelijk niet beschikbaar');
  set('status',data?.pause || (fresh ? 'Recente spotkoers' : 'Geen actuele koers'));
  $('status').dataset.tone = fresh && !data?.pause ? 'buy' : 'stale';
  set('side',side);
  $('side').dataset.tone = side.toLowerCase();
  set('reason',!current ? 'Verbinding of update ontbreekt.' : (fresh || setup?.side === 'NO TRADE') ? setup?.reason : 'Geen recente spotkoers.');
  for (const name of ['entry','stop','target']) set(name,value(side !== 'NO TRADE' ? setup?.[name] : null));
  const details = mt5Details();
  $('mt5-export').hidden = !details;
  if ($('mt5-details').value !== details) {
    $('mt5-details').hidden = true;
    $('mt5-details').value = '';
    set('mt5-status','');
  }
  set('series',setup ? setup.interval + ' · ' + data.seriesSource : '');
  const available = Boolean(test?.bars);
  set('range',available ? dateOnly.format(test.from) + ' – ' + dateOnly.format(test.to) + ' · ' + test.bars + ' intervallen' + (test.open ? ' · één open positie' : '') : 'Historie tijdelijk niet beschikbaar.');
  set('closed',available ? test.closed : '—');
  set('win',test?.closed ? Math.round(100*test.wins/test.closed) + '%' : '—');
  set('net',test?.closed ? value(test.net) : '—');
  if (!$('dashboard').hidden) draw(setup?.chart || []);
}
function renderResults() {
  const filter = $('results-filter').value;
  const entries = history.filter(item => filter === 'all' || item.profile === filter);
  const counts = { win: 0, loss: 0, open: 0, unknown: 0 };
  for (const item of entries) counts[item.outcome ?? 'unknown']++;
  const total = counts.win + counts.loss;
  const percent = new Intl.NumberFormat('nl-NL', { style: 'percent', maximumFractionDigits: 1 });
  const scored = count => total ? percent.format(count / total) + ' (' + count + ')' : '— (0)';
  set('wins-forward', scored(counts.win));
  set('losses-forward', scored(counts.loss));
  set('open-forward', counts.open);
  set('unknown-forward', counts.unknown);
  set('results-basis', total ? 'Berekend over ' + total + ' beoordeelde signalen.' : 'Nog geen beoordeelde signalen in deze selectie.');
  const labels = { win: 'Goed · take profit', loss: 'Fout · stop loss', open: 'Open', unknown: 'Onbekend' };
  list('history', entries.map(item => ({
    title: item.label + ' · ' + item.side + ' · ' + labels[item.outcome ?? 'unknown'],
    source: 'Entry ' + value(item.entry) + ' · SL ' + value(item.stop) + ' · TP ' + value(item.target)
      + (item.closedAt ? ' · Uitkomst ' + date.format(item.closedAt) : ''), date: item.date
  })), 'Er zijn nog geen signalen in deze selectie.');
}

function received(snapshot) {
  data = snapshot;
  const remote = new Map((data.history || []).map(item => [item.id, item]));
  for (const item of history) {
    const latest = remote.get(item.id);
    const resolved = item.outcome === 'win' || item.outcome === 'loss';
    if (resolved && latest?.outcome !== 'win' && latest?.outcome !== 'loss') remote.set(item.id, item);
    else if (!latest) remote.set(item.id, item.outcome === 'open' ? { ...item, outcome: 'unknown' } : item);
  }
  history = [...remote.values()].sort((a,b) => b.date-a.date).slice(0,250);
  try { localStorage.setItem('xauusd-history',JSON.stringify(history)); } catch {}
  renderResults();
  list('news',data.news,data.checked ? 'Geen nieuws ontvangen bij de laatste controle.' : 'Nieuws ophalen…');
  list('telegram',data.telegram,'Geen openbare berichten opgehaald. Open de bron rechtstreeks.');
  if (!data.telegram.length) {
    const link = document.createElement('a');
    link.textContent = '@financialjuice openen';
    link.href = 'https://t.me/s/financialjuice';
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    $('telegram').append(Object.assign(document.createElement('li'),{}));
    $('telegram').lastElementChild.append(link);
  }
  render();
}
let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch('/api/dashboard',{signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('Dashboard niet beschikbaar');
    received(await response.json());
  } catch { render(); }
  finally { loading = false; }
}
const botStorage = 'xauusd-bot-draft';
const botForm = $('bot-form');
const botProfile = $('bot-profile');
const testResult = $('bot-test-result');
function showBotSummary(name, profile) {
  const strategy = [...botProfile.options].find(option => option.value === profile);
  if (strategy) set('bot-summary', name + ' · ' + strategy.textContent + ' · Concept');
}
try {
  const draft = JSON.parse(localStorage.getItem(botStorage) || 'null');
  if (typeof draft?.name === 'string' && [...botProfile.options].some(option => option.value === draft.profile)) {
    $('bot-name').value = draft.name;
    botProfile.value = draft.profile;
    showBotSummary(draft.name, draft.profile);
  }
} catch {}
botForm.addEventListener('submit', event => {
  event.preventDefault();
  const name = $('bot-name').value.trim();
  if (!name) {
    set('bot-status','Vul een botnaam in.');
    return;
  }
  try {
    localStorage.setItem(botStorage, JSON.stringify({name, profile:botProfile.value}));
    showBotSummary(name, botProfile.value);
    set('bot-status','Concept bewaard op dit apparaat.');
  } catch {
    set('bot-status','Bewaren op dit apparaat lukt niet.');
  }
});
botForm.addEventListener('input', () => {
  testResult.hidden = true;
  set('bot-status','');
});
$('bot-test').addEventListener('click', () => {
  const test = data?.tests?.[botProfile.value];
  if (!test?.bars) {
    testResult.hidden = true;
    set('bot-status','De historische gegevens zijn nog niet beschikbaar.');
    return;
  }
  set('bot-test-title','Backtest · ' + botProfile.selectedOptions[0].textContent);
  set('bot-test-period',dateOnly.format(test.from) + ' – ' + dateOnly.format(test.to) + ' · ' + test.bars + ' intervallen');
  set('bot-closed',test.closed);
  set('bot-win',test.closed ? Math.round(100 * test.wins / test.closed) + '%' : '—');
  set('bot-net',test.closed ? value(test.net) : '—');
  set('bot-status','Historische simulatie geladen.');
  testResult.hidden = false;
});

const menu = $('site-menu');
const links = [...menu.querySelectorAll('a')];
const destinations = new Set(links.map(link => link.hash.slice(1)));
function navigate(moveFocus = false) {
  const requested = location.hash.slice(1);
  const destination = destinations.has(requested) ? requested : 'dashboard';
  const standalonePage = ['results','bots'].includes(destination);
  $('dashboard').hidden = standalonePage;
  $('results').hidden = destination !== 'results';
  $('bots').hidden = destination !== 'bots';
  for (const link of links) {
    if (link.hash === '#' + destination) link.setAttribute('aria-current', standalonePage || destination === 'dashboard' ? 'page' : 'location');
    else link.removeAttribute('aria-current');
  }
  menu.open = false;
  if (!standalonePage) render();
  if (moveFocus || destinations.has(requested)) {
    const target = $(standalonePage ? destination + '-title' : destination);
    target.focus({preventScroll:true});
    if (standalonePage || destination === 'dashboard') window.scrollTo(0,0);
    else target.scrollIntoView({block:'start'});
  }
}
menu.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link?.hash === location.hash) navigate(true);
});
document.addEventListener('click', event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.open) {
    menu.open = false;
    menu.querySelector('summary').focus();
  }
});
window.addEventListener('hashchange', () => navigate(true));
navigate();
const registration = 'serviceWorker' in navigator ? navigator.serviceWorker.register('/sw.js').catch(() => null) : Promise.resolve(null);
function applicationKey(key) {
  const raw = atob(key.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(key.length/4)*4,'='));
  return Uint8Array.from(raw,c => c.charCodeAt(0));
}
async function connect(sub, remove) {
  const response = await fetch('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({subscription:sub.toJSON(),remove})});
  if (!response.ok) throw new Error((await response.json()).error);
}
let pushActive = false;
$('push').addEventListener('click', async () => {
  if (!data?.pushKey || !('PushManager' in window)) {
    set('push-status','Open de app vanaf je iPhone-beginscherm om meldingen in te schakelen.');
    return;
  }
  $('push').disabled = true;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Toestemming voor meldingen ontbreekt.');
    const reg = await registration;
    if (!reg) throw new Error('Installatie ontbreekt.');
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (pushActive && sub) {
      await connect(sub,true);
      await sub.unsubscribe();
      pushActive = false;
      set('push-status','Meldingen uitgeschakeld.');
    } else {
      sub ||= await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:applicationKey(data.pushKey)});
      await connect(sub,false);
      pushActive = true;
      set('push-status','Meldingen ingeschakeld. Er is een testmelding verstuurd.');
    }
    set('push',pushActive ? 'Meldingen uitzetten' : 'Meldingen');
  } catch (error) { set('push-status',error.message || 'Meldingen tijdelijk niet beschikbaar.'); }
  finally { $('push').disabled = false; }
});
document.querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click',() => {
  active = button.dataset.profile;
  document.querySelectorAll('[data-profile]').forEach(item => item.setAttribute('aria-pressed',String(item===button)));
  render();
}));
window.addEventListener('resize',render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
$('results-filter').addEventListener('change', renderResults);
renderResults();
load();
setInterval(load,30000);
