const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('nl-NL', {style:'currency',currency:'USD'});
const euros = new Intl.NumberFormat('nl-NL', {style:'currency',currency:'EUR'});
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
let chartPoints = [];
let selectedTime;
let chartOffset = 0;
const chartPageSize = 75;
function drawHistory(points) {
  const maxOffset = Math.max(0, Math.floor((points.length - 1) / chartPageSize) * chartPageSize);
  chartOffset = Math.min(chartOffset, maxOffset);
  const end = points.length - chartOffset;
  const start = Math.max(0, end - chartPageSize);
  $('chart-older').disabled = start === 0;
  $('chart-newer').disabled = chartOffset === 0;
  set('chart-range', end > start ? dateOnly.formatRange(points[start][0], points[end - 1][0]) : '');
  draw(points.slice(start, end));
}
for (const [id, change] of [['chart-older',chartPageSize],['chart-newer',-chartPageSize]]) {
  $(id).onclick = () => {
    chartOffset = Math.max(0, chartOffset + change);
    selectedTime = undefined;
    render();
  };
}
const chart = $('chart');
function inspectChart(index) {
  const point = chartPoints[Math.max(0, Math.min(index, chartPoints.length - 1))];
  if (!point) return;
  selectedTime = point[0];
  draw(chartPoints);
}
chart.addEventListener('click', event => {
  if (chartPoints.length < 2) return;
  const bounds = chart.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left - 4) / Math.max(1, bounds.width - 67)));
  const target = chartPoints[0][0] + fraction * (chartPoints.at(-1)[0] - chartPoints[0][0]);
  const nearest = chartPoints.reduce((best, point, index) =>
    Math.abs(point[0] - target) < Math.abs(chartPoints[best][0] - target) ? index : best, 0);
  inspectChart(nearest);
});
chart.addEventListener('keydown', event => {
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key) || !chartPoints.length) return;
  event.preventDefault();
  const current = chartPoints.findIndex(([time]) => time === selectedTime);
  if (event.key === 'Home') inspectChart(0);
  else if (event.key === 'End') inspectChart(chartPoints.length - 1);
  else inspectChart(current < 0 ? chartPoints.length - 1 : current + (event.key === 'ArrowLeft' ? -1 : 1));
});

function draw(points) {
  chartPoints = points;
  const readout = $('chart-point');
  const selected = points.find(([time]) => time === selectedTime);
  readout.hidden = !selected;
  if (selected) set('chart-point', date.format(selected[0]) + ' · ' + value(selected[1]));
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
  const x = t => 4 + (t-times[0]) / Math.max(1,times.at(-1)-times[0]) * Math.max(1,width-67);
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
  if (selected) {
    const [t, price] = selected;
    ctx.strokeStyle = '#a8b3a6';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x(t), margin);
    ctx.lineTo(x(t), height - margin);
    ctx.stroke();
    ctx.fillStyle = '#ebcd82';
    ctx.beginPath();
    ctx.arc(x(t), y(price), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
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
  set('price',fresh && !data.pause ? value(quote.price) : '—');
  set('source',quote ? (fresh && !data.pause ? quote.source + ' · USD per troy ounce · ' : 'Laatste ' + quote.source + '-koers: ' + value(quote.price) + ' · ')
    + date.format(quote.asOf) : 'Referentiekoers tijdelijk niet beschikbaar');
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
  set('series',setup ? setup.label + ' · ' + setup.interval + ' · ' + data.seriesSource : '');
  const available = Boolean(test?.bars);
  set('range',available ? dateOnly.format(test.from) + ' – ' + dateOnly.format(test.to) + ' · ' + test.bars + ' intervallen' + (test.open ? ' · één open positie' : '') : 'Historie tijdelijk niet beschikbaar.');
  set('closed',available ? test.closed : '—');
  set('win',test?.closed ? Math.round(100*test.wins/test.closed) + '%' : '—');
  set('net',test?.closed ? value(test.net) : '—');
  if (!$('dashboard').hidden) drawHistory(setup?.chart || []);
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
  document.querySelectorAll('[data-signal-position]').forEach(refreshSignalPosition);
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
  renderBotDashboard();
  renderSimulations();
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
const botStorage = 'xauusd-paper-bots';
const botForm = $('bot-form');
const botProfile = $('bot-profile');
const testResult = $('bot-test-result');
const botStrategies = new Map([...botProfile.options].map(option => [option.value, option.textContent]));
const validDraft = draft => typeof draft?.name === 'string' && draft.name.trim() && botStrategies.has(draft.profile);
let botDrafts = [];
try {
  const saved = JSON.parse(localStorage.getItem(botStorage) ?? 'null');
  if (Array.isArray(saved)) {
    botDrafts = saved.filter(validDraft);
  } else {
    const older = JSON.parse(localStorage.getItem('xauusd-bot-drafts') ?? 'null');
    const legacy = JSON.parse(localStorage.getItem('xauusd-bot-draft') ?? 'null');
    botDrafts = (Array.isArray(older) ? older : [legacy]).filter(validDraft);
    for (const [profile, name] of botStrategies) {
      if (!botDrafts.some(draft => draft.profile === profile)) botDrafts.push({name, profile});
    }
    botDrafts = botDrafts.map(draft => Array.isArray(draft.simulation) ? draft
      : {...draft, simulation:[{start:0}]});
    localStorage.setItem(botStorage, JSON.stringify(botDrafts));
  }
} catch {}

function botNetInEur(test) {
  const rate = data?.eurRate?.usdPerEur;
  if (!test?.closed || !Number.isFinite(test.net) || !Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(test.net / rate * 100) / 100;
}

function simulationTrades(draft) {
  return (data?.paperBots?.[draft.profile]?.trades ?? []).filter(item => (draft.simulation ?? []).some(
    period => item.date >= period.start && (period.end == null || item.date < period.end)
  ));
}

function simulationNet(trades) {
  const closed = trades.filter(item => (item.outcome === 'win' || item.outcome === 'loss') &&
    Number.isFinite(item.exitQuote) && Number.isFinite(item.entry));
  return botNetInEur({closed:closed.length, net:closed.reduce((sum,item) =>
    sum + (item.exitQuote - item.entry) * (item.side === 'BUY' ? 1 : -1) - 0.30, 0)});
}

function isSimulating(draft) {
  const period = draft.simulation?.at(-1);
  return Boolean(period && period.end == null);
}

function renderSimulations() {
  $('bot-list').querySelectorAll('.simulation-trades').forEach((list, index) => {
    const draft = botDrafts[index];
    const trades = simulationTrades(draft);
    const closed = trades.filter(item => ['win','loss'].includes(item.outcome)).length;
    const open = trades.filter(item => item.outcome === 'open').length;
    const unknown = trades.filter(item => item.outcome === 'unknown').length;
    const summary = list.previousElementSibling;
    const status = isSimulating(draft) ? data?.pause || data?.setups?.[draft.profile]?.reason || 'Wacht op marktdata.' : 'Gepauzeerd';
    summary.textContent = status + ' · ' + open + ' open · ' + closed + ' gesloten' +
      (unknown ? ' · ' + unknown + ' onbekend' : '');
    list.replaceChildren(...(trades.length ? trades.slice(0, 20).map(item => {
      const row = document.createElement('li');
      const labels = {win:'Take-profit', loss:'Stop-loss', unknown:'Uitkomst onbekend', open:'Open'};
      const result = simulationNet([item]);
      row.textContent = [date.format(item.date), item.side, labels[item.outcome ?? 'open'],
        'Instap ' + value(item.entry), 'SL ' + value(item.stop), 'TP ' + value(item.target),
        result === null ? '' : euros.format(result) + ' / oz'].filter(Boolean).join(' · ');
      return row;
    }) : [Object.assign(document.createElement('li'), {
      textContent: isSimulating(draft) ? data?.pause || 'Wacht op een nieuw signaal.' : 'Nog geen gesimuleerde posities.'
    })]));
  });
}

function toggleSimulation(index) {
  const draft = botDrafts[index];
  const stop = isSimulating(draft);
  const periods = [...(draft.simulation ?? [])];
  if (stop) periods[periods.length - 1] = {...periods.at(-1), end:Date.now()};
  else periods.push({start:Date.now()});
  const next = [...botDrafts];
  next[index] = {...draft, simulation:periods};
  try {
    localStorage.setItem(botStorage, JSON.stringify(next));
  } catch {
    set('bot-status','Bewaren op dit apparaat lukt niet.');
    return;
  }
  botDrafts = next;
  renderBotDrafts();
  $('bot-list').querySelectorAll('.bot-simulate')[index]?.focus();
  set('bot-status',stop ? 'Gepauzeerd. Open simulatieposities worden verder gevolgd.' : 'Simulatie aan. Wacht op een nieuw signaal tijdens markturen.');
}

function renderBotDashboard() {
  const results = $('bot-dashboard-results');
  results.hidden = !botDrafts.length;
  $('bot-fx').hidden = !botDrafts.length || !data?.eurRate;
  if (data?.eurRate) set('bot-fx', 'Omgerekend met de ECB-referentiekoers van ' + data.eurRate.date + '.');
  results.replaceChildren(...botDrafts.map(draft => {
    const row = document.createElement('li');
    const description = document.createElement('span');
    description.textContent = draft.name;
    const strategy = document.createElement('small');
    const simulated = Boolean(draft.simulation?.length);
    strategy.textContent = botStrategies.get(draft.profile) + (simulated
      ? ' · Simulatie ' + (isSimulating(draft) ? 'aan' : 'gepauzeerd') : ' · Backtest');
    description.append(strategy);
    const amount = document.createElement('strong');
    const test = data?.tests?.[draft.profile];
    const net = simulated ? simulationNet(simulationTrades(draft)) : botNetInEur(test);
    if (net !== null) {
      amount.dataset.tone = net > 0 ? 'profit' : net < 0 ? 'loss' : 'neutral';
      const outcome = net > 0 ? 'Winst ' : net < 0 ? 'Verlies ' : '';
      amount.textContent = outcome + euros.format(Math.abs(net)) + ' / oz';
    } else {
      amount.textContent = simulated ? 'Nog geen euroresultaat' : !test?.bars ? 'Backtest nog niet beschikbaar'
        : test.closed ? 'Euro-omrekening niet beschikbaar' : 'Geen gesloten trades';
    }
    row.append(description, amount);
    return row;
  }));
}

function renderBotSettings(draft, index) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Instellingen';
  const form = document.createElement('form');
  form.className = 'bot-settings';
  const state = document.createElement('label');
  const enabled = document.createElement('input');
  enabled.type = 'checkbox';
  enabled.checked = draft.enabled === true;
  state.append(enabled, ' Bot aan (voorkeur)');
  form.append(state);

  function moneyField(label, saved) {
    const field = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'number';
    input.inputMode = 'decimal';
    input.min = '0.01';
    input.step = '0.01';
    input.required = true;
    if (Number.isFinite(saved) && saved > 0) input.value = String(saved);
    field.append(label, input);
    form.append(field);
    return input;
  }

  const euroSettings = draft.currency === 'EUR';
  if (!euroSettings && (Number.isFinite(draft.maxDailyLoss) || Number.isFinite(draft.budget))) {
    const hint = document.createElement('p');
    const previous = [Number.isFinite(draft.maxDailyLoss) && 'dagverlies ' + value(draft.maxDailyLoss),
      Number.isFinite(draft.budget) && 'inzetbudget ' + value(draft.budget)].filter(Boolean);
    hint.className = 'previous-usd';
    hint.textContent = 'Vorige USD-instellingen: ' + previous.join(', ') + '. Vul je limieten in euro in.';
    form.append(hint);
  }
  const maxDailyLoss = moneyField('Maximaal dagverlies (€)', euroSettings ? draft.maxDailyLoss : undefined);
  const budget = moneyField('Maximaal inzetbudget (€)', euroSettings ? draft.budget : undefined);
  const save = document.createElement('button');
  save.type = 'submit';
  save.textContent = 'Instellingen bewaren';
  const status = document.createElement('p');
  status.setAttribute('role','status');
  form.append(save, status);
  form.onsubmit = event => {
    event.preventDefault();
    const lossAmount = maxDailyLoss.valueAsNumber;
    const budgetAmount = budget.valueAsNumber;
    if (![lossAmount, budgetAmount].every(n => Number.isFinite(n) && n > 0)) {
      status.textContent = 'Vul voor beide bedragen een waarde boven nul in.';
      return;
    }
    const next = [...botDrafts];
    next[index] = {...botDrafts[index], currency:'EUR', enabled:enabled.checked, maxDailyLoss:lossAmount, budget:budgetAmount};
    try {
      localStorage.setItem(botStorage, JSON.stringify(next));
    } catch {
      status.textContent = 'Bewaren op dit apparaat lukt niet.';
      return;
    }
    botDrafts = next;
    renderBotDashboard();
    form.querySelector('.previous-usd')?.remove();
    status.textContent = 'Instellingen bewaard.';
  };
  details.append(summary, form);
  return details;
}

function removeBotDraft(index) {
  const draft = botDrafts[index];
  if (!draft || !window.confirm('Testbot ‘' + draft.name + '’ verwijderen?')) return;
  const next = botDrafts.filter((_, position) => position !== index);
  try {
    localStorage.setItem(botStorage, JSON.stringify(next));
  } catch {
    set('bot-status','Verwijderen op dit apparaat lukt niet.');
    return;
  }
  botDrafts = next;
  renderBotDrafts();
  testResult.hidden = true;
  set('bot-status',draft.name + ' is verwijderd.');
  const remaining = $('bot-list').querySelectorAll('.bot-remove');
  (remaining[Math.min(index, remaining.length - 1)] ?? $('bot-name')).focus();
}

function renderBotDrafts() {
  const rows = botDrafts.map((draft, index) => {
    const row = document.createElement('li');
    const description = document.createElement('span');
    description.textContent = draft.name + ' · ' + botStrategies.get(draft.profile);
    const test = document.createElement('button');
    test.type = 'button';
    test.textContent = 'Bekijk backtest';
    test.setAttribute('aria-label','Bekijk backtest voor ' + draft.name);
    test.onclick = () => showBotTest(draft.profile, draft.name);
    const heading = document.createElement('div');
    heading.className = 'bot-row-heading';
    heading.append(description, test);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'bot-remove';
    remove.textContent = 'Verwijderen';
    remove.setAttribute('aria-label',draft.name + ' verwijderen');
    remove.onclick = () => removeBotDraft(index);
    const simulate = document.createElement('button');
    simulate.type = 'button';
    simulate.className = 'bot-simulate';
    simulate.textContent = isSimulating(draft) ? 'Simulatie pauzeren' : 'Simulatie starten';
    simulate.onclick = () => toggleSimulation(index);
    const trades = document.createElement('ul');
    trades.className = 'simulation-trades';
    trades.setAttribute('aria-label','Simulatieposities voor ' + draft.name);
    const simulationStatus = document.createElement('p');
    row.append(heading, simulate, simulationStatus, trades, renderBotSettings(draft, index), remove);
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('li');
    row.textContent = 'Nog geen testbots opgeslagen.';
    rows.push(row);
  }
  $('bot-list').replaceChildren(...rows);
  set('bot-summary', botDrafts.length
    ? botDrafts.length + (botDrafts.length === 1 ? ' opgeslagen testbot' : ' opgeslagen testbots')
    : 'Nog geen botconcept opgeslagen.');
  renderBotDashboard();
  renderSimulations();
}

botForm.addEventListener('submit', event => {
  event.preventDefault();
  const name = $('bot-name').value.trim();
  if (!name) {
    set('bot-status','Vul een botnaam in.');
    return;
  }
  const next = [...botDrafts, {name, profile:botProfile.value, simulation:[{start:Date.now()}]}];
  try {
    localStorage.setItem(botStorage, JSON.stringify(next));
  } catch {
    set('bot-status','Bewaren op dit apparaat lukt niet.');
    return;
  }
  botDrafts = next;
  renderBotDrafts();
  $('bot-name').value = '';
  testResult.hidden = true;
  set('bot-status',name + ' is bewaard op dit apparaat.');
});
renderBotDrafts();
botForm.addEventListener('input', () => {
  testResult.hidden = true;
  set('bot-status','');
});
function showBotTest(profile, name = '') {
  const test = data?.tests?.[profile];
  if (!test?.bars) {
    testResult.hidden = true;
    set('bot-status','De historische gegevens zijn nog niet beschikbaar.');
    return;
  }
  set('bot-test-title',[name, 'Backtest', botStrategies.get(profile)].filter(Boolean).join(' · '));
  set('bot-test-period',dateOnly.format(test.from) + ' – ' + dateOnly.format(test.to) + ' · ' + test.bars + ' intervallen');
  set('bot-closed',test.closed);
  set('bot-win',test.closed ? Math.round(100 * test.wins / test.closed) + '%' : '—');
  const net = botNetInEur(test);
  set('bot-net',net === null ? (test.closed ? 'Wisselkoers niet beschikbaar' : '—') : euros.format(net));
  set('bot-status','Historische simulatie geladen.');
  testResult.hidden = false;
}
$('bot-test').addEventListener('click', () => showBotTest(botProfile.value));

const externalFilter = $('external-filter');
let externalFeed;
let externalLoading = false;

function sourceLink(text, url) {
  const link = document.createElement('a');
  link.textContent = text;
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

const riskForm = $('risk-form');
const demoForm = $('demo-form');
const demoStorage = 'xauusd-demo-journal';
let demoJournal = [];
let demoSignal;
try {
  const saved = JSON.parse(localStorage.getItem(demoStorage) ?? '[]');
  if (Array.isArray(saved)) demoJournal = saved;
} catch {}

function entryPrices(value) {
  return value.split(/[-–—]/).map(part => Number(part.trim().replace(',', '.')));
}

function refreshSignalPosition(node) {
  const age = Math.max(0, Math.floor((Date.now() - Number(node.dataset.posted)) / 60_000));
  const quote = data?.quote;
  const [first, last = first] = entryPrices(node.dataset.signalPosition);
  const fresh = quote?.fresh && !data.pause && Date.now() - quote.asOf <= 300_000;
  let position = 'Geen actuele koersvergelijking';
  if (fresh && first > 0 && last > 0) {
    position = quote.price < Math.min(first,last) ? quote.source + ' onder instapzone'
      : quote.price > Math.max(first,last) ? quote.source + ' boven instapzone' : quote.source + ' binnen instapzone';
  }
  node.textContent = (age < 60 ? age + ' min oud' : age < 1440
    ? Math.floor(age / 60) + ' uur oud' : Math.floor(age / 1440) + ' dagen oud') + ' · ' + position;
}

function setRiskFromSignal(signal) {
  const prices = entryPrices(signal.entry);
  riskForm.elements.entry.value = signal.direction === 'BUY' ? Math.max(...prices) : Math.min(...prices);
  riskForm.elements.stop.value = Number(signal.stop.replace(',', '.'));
  $('risk-tools').open = true;
  set('risk-result','');
  riskForm.elements.risk.focus();
}

function positionLots(risk, entry, stop, contract, step, usdPerEur) {
  if (![risk, entry, stop, contract, step, usdPerEur].every(n => Number.isFinite(n) && n > 0) || entry === stop) return null;
  return Math.floor(risk * usdPerEur / (Math.abs(entry - stop) * contract * step) + 1e-12) * step;
}
riskForm.onsubmit = event => {
  event.preventDefault();
  const fields = ['risk','entry','stop','contract','step'].map(name => riskForm.elements[name].valueAsNumber);
  const lots = positionLots(...fields,data?.eurRate?.usdPerEur);
  set('risk-result',lots === null ? 'Controleer de prijzen en de beschikbaarheid van de ECB-wisselkoers.'
    : lots === 0 ? 'Dit risico laat geen volledige volumestap toe.'
    : new Intl.NumberFormat('nl-NL',{maximumFractionDigits:8}).format(lots) + ' lot op basis van je stop-loss.');
};

function renderDemoJournal() {
  const totals = new Map();
  for (const item of demoJournal) {
    const row = totals.get(item.source) ?? {closed:0, missed:0, open:0, net:0};
    if (Object.hasOwn(row, item.outcome) && item.outcome !== 'net') row[item.outcome]++;
    if (item.outcome === 'closed' && Number.isFinite(item.net)) row.net += item.net;
    totals.set(item.source,row);
  }
  const rows = [...totals].map(([source,row]) => Object.assign(document.createElement('li'), {
    textContent:source + ' · ' + row.closed + ' gesloten · ' + row.open + ' open · ' + row.missed + ' gemist' +
      (row.closed ? ' · Netto ' + euros.format(row.net) : '')
  }));
  $('demo-summary').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), {
    textContent:'Nog geen demo-uitkomsten vastgelegd.'
  })]));
}
function updateDemoField() {
  const closed = demoForm.elements.outcome.value === 'closed';
  $('demo-amount').hidden = !closed;
  demoForm.elements.net.required = closed;
}
function openDemo(signal) {
  demoSignal = signal;
  const old = demoJournal.find(item => item.url === signal.url);
  set('demo-source',signal.source + ' · ' + signal.direction + ' · ' + date.format(signal.date));
  demoForm.elements.outcome.value = old?.outcome ?? 'open';
  demoForm.elements.net.value = old?.net ?? '';
  set('demo-status','');
  updateDemoField();
  $('demo-dialog').showModal();
}
demoForm.elements.outcome.onchange = updateDemoField;
$('demo-cancel').onclick = () => $('demo-dialog').close();
demoForm.onsubmit = event => {
  event.preventDefault();
  const outcome = demoForm.elements.outcome.value;
  const net = outcome === 'closed' ? demoForm.elements.net.valueAsNumber : null;
  if (outcome === 'closed' && !Number.isFinite(net)) return;
  const next = [{url:demoSignal.url,source:demoSignal.source,outcome,net},
    ...demoJournal.filter(item => item.url !== demoSignal.url)];
  try { localStorage.setItem(demoStorage,JSON.stringify(next)); }
  catch { set('demo-status','Bewaren op dit apparaat lukt niet.'); return; }
  demoJournal = next;
  renderDemoJournal();
  $('demo-dialog').close();
  renderExternal();
};
renderDemoJournal();

function externalCard(signal) {
  const card = document.createElement('article');
  card.className = 'external-signal';
  const top = document.createElement('div');
  top.className = 'heading';
  const name = document.createElement('h2');
  name.textContent = signal.source;
  const direction = document.createElement('span');
  direction.className = 'pill';
  direction.dataset.tone = signal.direction.toLowerCase();
  direction.textContent = signal.direction + (signal.order ? ' ' + signal.order.toUpperCase() : '');
  top.append(name, direction);
  const time = document.createElement('p');
  time.textContent = 'Gepubliceerd ' + date.format(signal.date);
  const levels = document.createElement('dl');
  for (const [label, price] of [['Instap',signal.entry], ['Stop-loss',signal.stop], ['Koersdoelen',signal.targets.join(' · ')]]) {
    const cell = document.createElement('div');
    const key = document.createElement('dt');
    const amount = document.createElement('dd');
    key.textContent = label;
    amount.textContent = price;
    cell.append(key, amount);
    levels.append(cell);
  }
  const position = document.createElement('p');
  position.dataset.signalPosition = signal.entry;
  position.dataset.posted = signal.date;
  refreshSignalPosition(position);
  const actions = document.createElement('div');
  actions.className = 'bot-actions';
  const calculate = document.createElement('button');
  calculate.type = 'button';
  calculate.textContent = 'Bereken risico';
  calculate.onclick = () => setRiskFromSignal(signal);
  const demo = document.createElement('button');
  demo.type = 'button';
  demo.textContent = demoJournal.some(item => item.url === signal.url) ? 'Demo aanpassen' : 'Noteer demo';
  demo.onclick = () => openDemo(signal);
  actions.append(calculate,demo);
  card.append(top, time, position, levels, actions, sourceLink('Open originele Telegram-post', signal.url));
  return card;
}

function renderExternal() {
  if (!externalFeed) return;
  const web = externalFeed.discovery;
  set('external-web-status',web?.checked
    ? (web.available ? 'Gezocht om ' : 'Webzoeken tijdelijk beperkt. Laatste poging ') + date.format(web.checked) + '.'
    : 'Webresultaten ophalen…');
  list('external-web',web?.ideas ?? [],'Geen openbare goudideeën gevonden.');
  const selected = externalFilter.value;
  const sources = externalFeed.sources;
  for (const source of sources) {
    if ([...externalFilter.options].some(option => option.value === source.name)) continue;
    const option = document.createElement('option');
    option.value = source.name;
    option.textContent = source.name;
    externalFilter.append(option);
  }
  const signals = sources.filter(source => !selected || source.name === selected)
    .flatMap(source => source.signals).sort((a,b) => b.date - a.date);
  $('external-cards').replaceChildren(...signals.map(externalCard));
  $('external-sources').replaceChildren(...sources.map(source => {
    const item = document.createElement('li');
    item.append(sourceLink(source.name,source.url), (source.ok ? '' : ' · Feed tijdelijk niet bereikbaar') +
      (source.lastSuccess ? ' · Laatst opgehaald ' + date.format(source.lastSuccess) : ''));
    return item;
  }));
  const total = sources.reduce((sum, source) => sum + source.signals.length, 0);
  set('external-summary',total ? total + ' opgehaalde setups' : 'Openbare signalen van externe bronnen');
  const checked = externalFeed.checked ? 'Gecontroleerd ' + date.format(externalFeed.checked) + '.' : '';
  set('external-status',[signals.length ? '' : 'Geen volledige XAUUSD-setups gevonden.', checked].filter(Boolean).join(' '));
}

async function loadExternal() {
  if (externalLoading) return;
  externalLoading = true;
  $('external-refresh').disabled = true;
  try {
    const response = await fetch('/api/external-signals',{signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('Feed niet beschikbaar');
    externalFeed = await response.json();
    renderExternal();
  } catch {
    set('external-status','Vernieuwen lukt even niet. De app probeert het opnieuw.');
  } finally {
    externalLoading = false;
    $('external-refresh').disabled = false;
  }
}
externalFilter.onchange = renderExternal;
$('external-refresh').onclick = loadExternal;

const menu = $('site-menu');
const links = [...menu.querySelectorAll('a')];
const destinations = new Set(links.map(link => link.hash.slice(1)));
function navigate(moveFocus = false) {
  const requested = location.hash.slice(1);
  const destination = destinations.has(requested) ? requested : 'dashboard';
  const standalonePage = ['results','bots','signalen'].includes(destination);
  $('dashboard').hidden = standalonePage;
  $('results').hidden = destination !== 'results';
  $('bots').hidden = destination !== 'bots';
  $('signalen').hidden = destination !== 'signalen';
  if (destination === 'signalen') loadExternal();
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
async function connect(sub, remove, preferencesOnly = false) {
  const response = await fetch('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({subscription:sub.toJSON(),remove,preferencesOnly,sources:selectedNotificationSources()})});
  if (!response.ok) throw new Error((await response.json()).error);
}
const notifyForm = $('signal-notify');
const notifyChoices = [...notifyForm.querySelectorAll('input[type=checkbox]')];
const selectedNotificationSources = () => notifyChoices.filter(input => input.checked).map(input => input.value);
try {
  const previous = JSON.parse(localStorage.getItem('xauusd-notification-sources') ?? 'null');
  if (Array.isArray(previous)) notifyChoices.forEach(input => { input.checked = previous.includes(input.value); });
} catch {}
notifyForm.onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    localStorage.setItem('xauusd-notification-sources',JSON.stringify(selectedNotificationSources()));
    const reg = await registration;
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await connect(sub,false,true);
    set('signal-notify-status',sub ? 'Bronvoorkeuren bijgewerkt.' : 'Bewaard. Zet Meldingen aan om push te ontvangen.');
  } catch (error) {
    set('signal-notify-status',error.message || 'Voorkeuren bijwerken lukt niet.');
  } finally {
    button.disabled = false;
  }
};
let pushActive = false;
registration.then(async reg => {
  if (!reg?.pushManager || $('push').disabled) return;
  const sub = await reg.pushManager.getSubscription();
  if (!$('push').disabled && sub && Notification.permission === 'granted') {
    pushActive = true;
    set('push','Meldingen uitzetten');
  }
}).catch(() => {});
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
  if (active !== button.dataset.profile) {
    selectedTime = undefined;
    chartOffset = 0;
  }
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

loadExternal();
setInterval(() => { if (!document.hidden) loadExternal(); }, 60_000);
