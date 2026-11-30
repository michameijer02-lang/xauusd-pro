import http from 'node:http';
import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import webPush from 'web-push';
import { trackOutcome } from './outcomes.mjs';
import { updatePaperBot } from './paper.mjs';
import { market, research, externalGold, discoverGoldIdeas } from './sources.mjs';
import { backtest, profiles, signal } from './strategy.mjs';

const dir = resolve(process.env.DATA_DIR || '/tmp/xauusd-pro');
await mkdir(dir, { recursive: true, mode: 0o700 });
const stateFile = resolve(dir, 'app-state.json');
let stored = { history: [], subscriptions: [], direction: {} };
try { stored = JSON.parse(await readFile(stateFile, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }
stored.paperBots ??= {};
let writes = Promise.resolve();
function save() {
  const snapshot = JSON.stringify(stored);
  writes = writes.catch(() => {}).then(async () => {
    await writeFile(stateFile + '.tmp', snapshot, { mode: 0o600 });
    await rename(stateFile + '.tmp', stateFile);
  });
  return writes;
}

const publicKey = process.env.VAPID_PUBLIC_KEY || '';
const privateKey = process.env.VAPID_PRIVATE_KEY || '';
const pushEnabled = Boolean(publicKey && privateKey && process.env.RENDER_EXTERNAL_URL);
if (pushEnabled) webPush.setVapidDetails(process.env.RENDER_EXTERNAL_URL, publicKey, privateKey);
const hours = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23'
});
function marketWindow(now) {
  const parts = Object.fromEntries(hours.formatToParts(now).map(x => [x.type,x.value]));
  const hour = Number(parts.hour);
  if (parts.weekday === 'Sat' || (parts.weekday === 'Fri' && hour >= 17)
    || (parts.weekday === 'Sun' && hour < 18)) return 'Weekendpauze';
  return hour === 17 ? 'Dagelijkse marktpauze' : '';
}

async function sendPush(message, select = () => true) {
  if (!pushEnabled || !stored.subscriptions.length) return;
  const payload = JSON.stringify(message);
  await Promise.all(stored.subscriptions.filter(select).map(async sub => {
    try { await webPush.sendNotification(sub, payload, { TTL: 120, timeout: 6000 }); }
    catch (error) {
      if ([404,410].includes(error.statusCode)) stored.subscriptions =
        stored.subscriptions.filter(x => x.endpoint !== sub.endpoint);
    }
  }));
}

function notify(setups) {
  if (!setups.length) return;
  return sendPush({ title: 'XAUUSD PRO', body: setups.map(item =>
    item.label + ' ' + item.side + ' · Entry ' + item.entry + ' · SL ' + item.stop + ' · TP ' + item.target
  ).join('\n') }, sub => !sub.sources || sub.sources.includes('Modelsignaal'));
}

function collectNewExternal(sources, seen, now) {
  const fresh = [];
  const next = {...seen};
  for (const source of sources) {
    if (!source.ok) continue;
    const previous = seen[source.name];
    const known = new Set(previous ?? []);
    for (const signal of source.signals) {
      if (previous && !known.has(signal.url) && signal.date >= now - 15 * 60_000 && signal.date <= now) {
        fresh.push(signal);
      }
      known.add(signal.url);
    }
    next[source.name] = [...known].slice(-150);
  }
  return {fresh, next};
}

let headlines = { news: [], telegram: [], checked: null };
let newsTask;
function refreshNews() {
  return newsTask ??= research().then(value => { headlines = value; }).finally(() => { newsTask = undefined; });
}
const externalRefreshMs = 60_000;
let external = {checked:null, sources:[]};
let discovery = {ideas:[], checked:null, available:false};
let discoveryTask;
function refreshDiscovery() {
  return discoveryTask ??= discoverGoldIdeas().then(result => {
    discovery = result.available ? result : {...result, ideas:discovery.ideas};
  }).finally(() => { discoveryTask = undefined; });
}
let externalTask;
function refreshExternal() {
  return externalTask ??= externalGold().then(async sources => {
    const previous = new Map(external.sources.map(source => [source.name, source]));
    external = {checked:Date.now(), sources:sources.map(source => {
      const saved = previous.get(source.name);
      const signals = [...new Map([...(saved?.signals ?? []), ...source.signals]
        .map(signal => [signal.url, signal])).values()].sort((a,b) => b.date-a.date).slice(0,25);
      return {...source, signals, lastSuccess:source.ok ? Date.now() : saved?.lastSuccess ?? null};
    })};
    const {fresh, next} = collectNewExternal(sources, stored.seenExternal ?? {}, external.checked);
    if (JSON.stringify(next) === JSON.stringify(stored.seenExternal)) return;
    stored.seenExternal = next;
    await save();
    if (fresh.length) {
      const bySource = new Map();
      for (const signal of fresh) {
        if (!bySource.has(signal.source) || bySource.get(signal.source).date < signal.date) {
          bySource.set(signal.source, signal);
        }
      }
      await Promise.all([...bySource.values()].map(signal => sendPush({
        title:'Nieuw XAUUSD-signaal · ' + signal.source,
        body:signal.direction + ' · Instap ' + signal.entry + ' · SL ' + signal.stop + ' · TP ' + signal.targets[0],
        destination:'signalen'
      }, sub => !sub.sources || sub.sources.includes(signal.source))));
      await save();
    }
  }).finally(() => { externalTask = undefined; });
}
let eurRate = null;
async function refreshEurRate() {
  const response = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml', {
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('ECB-wisselkoers tijdelijk niet beschikbaar');
  const xml = await response.text();
  const date = xml.match(/\btime=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
  const usdPerEur = Number(xml.match(/\bcurrency=['"]USD['"]\s+rate=['"]([\d.]+)['"]/)?.[1]);
  if (!date || !Number.isFinite(usdPerEur) || usdPerEur <= 0) throw new Error('Ongeldige ECB-wisselkoers');
  eurRate = {date, usdPerEur};
}
let snapshot;
let task;
function refresh() {
  return task ??= update().finally(() => { task = undefined; });
}
async function update() {
  const data = await market();
  const now = Date.now();
  const pause = marketWindow(now);
  const setups = {};
  const tests = {};
  const newSignals = [];
  stored.history = stored.history.map(item => trackOutcome(item, pause ? null : data.quote, now));
  for (const [key, profile] of Object.entries(profiles)) {
    const bars = data.sets[key] ?? [];
    const age = now - (bars.at(-1)?.t ?? 0);
    const allowedAge = key === 'swing' ? 96 * 3600_000 : 3 * profile.minutes * 60_000;
    const reason = pause || (!data.quote?.fresh ? 'Geen recente spotkoers.' : '')
      || (age > allowedAge ? 'Recente intervallen ontbreken.' : '');
    const setup = reason ? { side: 'NO TRADE', reason } : signal(bars, profile, data.quote.price);
    setups[key] = { ...profile, ...setup, chart: bars.slice(-300).map(({t,c}) => [t,c]) };
    tests[key] = backtest(bars, profile);
    stored.paperBots[key] = updatePaperBot(stored.paperBots[key], {
      setup, profile:key, quote:pause ? null : data.quote, now
    });
    if (setup.side !== 'NO TRADE' && stored.direction[key] !== setup.side) {
      const item = { ...setup, id: key + ':' + setup.t + ':' + setup.side, profile: key, label: profile.label, date: now,
        outcome: 'open', lastObserved: data.quote.asOf };
      if (!stored.history.some(x => x.id === item.id)) {
        stored.history.unshift(item);
        newSignals.push(item);
      }
    }
    stored.direction[key] = setup.side;
  }
  stored.history = stored.history.slice(0, 250);
  snapshot = { quote: data.quote, pause, setups, tests, seriesSource: data.seriesSource, checked: now };
  await save();
  await notify(newSignals);
  await save();
}

function safeSubscription(sub) {
  try {
    const url = new URL(sub.endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash
      && (url.hostname === 'web.push.apple.com' || url.hostname.endsWith('.push.apple.com'))
      && sub.endpoint.length < 1200 && /^[\w-]{87}$/.test(sub.keys?.p256dh ?? '')
      && /^[\w-]{22}$/.test(sub.keys?.auth ?? '');
  } catch { return false; }
}
async function body(req) {
  let value = '';
  for await (const chunk of req) {
    value += chunk;
    if (value.length > 4096) return null;
  }
  try { return JSON.parse(value); } catch { return null; }
}
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'], '/app.css': ['app.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'], '/sw.js': ['sw.js', 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png']
};
const staticFiles = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([path,[name,type]]) =>
  [path, [await readFile(new URL('./public/' + name, import.meta.url)), type]])));
const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  if (process.env.RENDER) res.setHeader('Strict-Transport-Security','max-age=31536000');
  const send = (status, data) => {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
    res.end(JSON.stringify(data));
  };
  const path = req.url.split('?')[0];
  try {
    if (req.method === 'GET' && path === '/health') return send(200,{ok:true});
    if (req.method === 'GET' && path === '/api/external-signals') {
      const telegramTask = !external.checked || Date.now() - external.checked >= externalRefreshMs ? refreshExternal() : null;
      if (!discovery.checked) await Promise.all([telegramTask, refreshDiscovery()]);
      else if (Date.now() - discovery.checked >= 300_000) refreshDiscovery().catch(() => {});
      await telegramTask;
      return send(200, {...external, discovery});
    }
    if (req.method === 'GET' && path === '/api/dashboard') {
      if (!snapshot) await refresh();
      if (!headlines.checked) refreshNews().catch(() => {});
      return send(200, { ...snapshot, ...headlines, eurRate, history: stored.history, paperBots: stored.paperBots, pushKey: pushEnabled ? publicKey : null });
    }
    if (req.method === 'POST' && path === '/api/push') {
      if (!pushEnabled || req.headers.origin !== process.env.RENDER_EXTERNAL_URL
        || req.headers['content-type'] !== 'application/json') return send(403, { error: 'Push niet beschikbaar.' });
      const data = await body(req);
      if (!data || !safeSubscription(data.subscription)) return send(400, { error: 'Alleen Apple Web Push wordt ondersteund.' });
      const sub = data.subscription;
      const sameEndpoint = x => x.endpoint === sub.endpoint;
      const existing = stored.subscriptions.find(sameEndpoint);
      if (data.preferencesOnly && !existing) return send(409, {error:'Zet eerst Meldingen aan.'});
      const allowedSources = ['Modelsignaal', 'Forex GDP', 'NuggetCalls', 'GOLDX', 'XAU Empire', 'FXScalpers'];
      const sources = Array.isArray(data.sources)
        ? allowedSources.filter(source => data.sources.includes(source)) : existing?.sources;
      if (!data.remove && !stored.subscriptions.some(sameEndpoint) && stored.subscriptions.length >= 100)
        return send(429, { error: 'Limiet bereikt.' });
      stored.subscriptions = stored.subscriptions.filter(x => !sameEndpoint(x));
      if (!data.remove) stored.subscriptions.push({ endpoint: sub.endpoint, keys: sub.keys, sources });
      await save();
      if (!data.remove && !data.preferencesOnly) {
        try {
          await webPush.sendNotification(sub, JSON.stringify({ title: 'XAUUSD PRO', body: 'Pushmeldingen zijn ingeschakeld.' }), { TTL: 60, timeout: 6000 });
        } catch {
          stored.subscriptions = stored.subscriptions.filter(x => !sameEndpoint(x));
          await save();
          return send(502, { error: 'Apple kon de testmelding niet aannemen.' });
        }
      }
      return send(200, { ok: true });
    }
    if (req.method === 'GET' && Object.hasOwn(staticFiles,path)) {
      const [data,type] = staticFiles[path];
      res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-cache'});
      return res.end(data);
    }
    send(404, { error: 'Pagina niet gevonden.' });
  } catch {
    if (!res.headersSent) send(503, { error: 'Tijdelijk niet beschikbaar.' });
    else res.end();
  }
});
server.listen(Number(process.env.PORT || 8080), '0.0.0.0');
const safely = fn => fn().catch(error => console.error('Achtergrondtaak mislukt:', error.message));
setInterval(() => safely(refresh), 60_000);
setInterval(() => safely(refreshNews), 300_000);
safely(refresh);
safely(refreshNews);
setInterval(() => safely(refreshEurRate), 60 * 60_000);
safely(refreshEurRate);
setInterval(() => safely(refreshExternal), externalRefreshMs);
safely(refreshExternal);
setInterval(() => safely(refreshDiscovery), 300_000);
safely(refreshDiscovery);
