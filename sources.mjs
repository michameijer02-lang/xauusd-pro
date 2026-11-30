import { barsFromSamples, profiles } from './strategy.mjs';

export async function get(url, json = true) {
  const res = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'XAUUSD-PRO/1.0' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return json ? res.json() : res.text();
}

const xaus = 'https://xaus.com/api/v1';
const cache = new Map();
async function cached(key, ttl, load) {
  const saved = cache.get(key);
  if (saved && Date.now() - saved.at < ttl) return saved.value;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function datedBars(rows) {
  return rows.map(row => ({ t: Date.parse(row.d), o: Number(row.o || 0), c: Number(row.c),
    h: Number(row.h), l: Number(row.l) })).filter(row =>
    Number.isFinite(row.t) && row.t + 86400000 <= Date.now() && row.h >= row.c && row.l <= row.c && row.l > 0)
    .sort((a, b) => a.t - b.t);
}

function marketDate(value) {
  return Date.parse(value.replace(' ', 'T').replace(/$/, 'Z'));
}

async function professional(profile) {
  const interval = { 15: '15min', 60: '1h', 1440: '1day' }[profile.minutes];
  return cached(interval, 240_000, async () => {
    const url = new URL('https://api.twelvedata.com/time_series');
    url.search = new URLSearchParams({ symbol: 'XAU/USD', interval, timezone: 'UTC',
      outputsize: '300', apikey: process.env.TWELVE_DATA_KEY });
    const { values } = await get(url);
    if (!Array.isArray(values)) throw new Error('Koerscandles ontbreken');
    return values.map(row => ({ t: marketDate(row.datetime), o: +row.open, h: +row.high, l: +row.low, c: +row.close }))
      .filter(bar => bar.t + profile.minutes * 60_000 <= Date.now()
        && bar.l > 0 && bar.h >= Math.max(bar.o, bar.c) && bar.l <= Math.min(bar.o, bar.c))
      .sort((a, b) => a.t - b.t);
  });
}

function spotQuote(price, timestamp, source, usable = true) {
  const asOf = Date.parse(timestamp ?? '');
  if (!Number.isFinite(asOf) || !Number.isFinite(price) || price <= 0) return null;
  const age = Date.now() - asOf;
  return {price, asOf, source, fresh:usable && age >= -30_000 && age <= 300_000};
}

export async function market() {
  const results = await Promise.allSettled([
    get('https://api.gold-api.com/price/XAU'),
    get(xaus + '/spot?compact=1'),
    process.env.TWELVE_DATA_KEY ? Promise.all(Object.values(profiles).map(professional))
      : Promise.all([
        cached('intraday', 240_000, () => get(xaus + '/intraday?hours=48')),
        cached('history', 3600_000, () => get(xaus + '/history'))
      ])
  ]);
  const live = results[0].value;
  const primary = live?.symbol === 'XAU' && live.currency === 'USD'
    ? spotQuote(live.price, live.updatedAt, 'Gold API') : null;
  const raw = results[1].value;
  const fallback = spotQuote(raw?.spot_usd_oz, raw?.data_state?.as_of ?? raw?.price_as_of, 'XAUS',
    raw?.data_state?.status === 'fresh' && raw?.stale !== true);
  const quote = primary?.fresh ? primary : fallback?.fresh ? fallback : primary ?? fallback;
  const series = results[2].value;
  let sets = {};
  if (series && process.env.TWELVE_DATA_KEY) {
    sets = Object.fromEntries(Object.keys(profiles).map((key, i) => [key, series[i]]));
  } else if (series) {
    const points = series[0].points ?? [];
    sets = { scalp: barsFromSamples(points, 15), day: barsFromSamples(points, 60),
      swing: datedBars(series[1].points ?? []) };
  }
  return { quote, sets, seriesSource: process.env.TWELVE_DATA_KEY ? 'Twelve Data OHLC' : 'XAUS koerssamples (intraday) en daghistorie' };
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function clean(value = '') {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (_, code) => {
      if (code[0] !== '#') return entities[code] || '';
      const numeric = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return numeric >= 0 && numeric <= 0x10ffff ? String.fromCodePoint(numeric) : '';
    }).replace(/\s+/g, ' ').trim();
}
const tag = (xml, name) => xml.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>','i'))?.[1];

async function rssFeed(url, publisher, allowed) {
  const xml = await get(url, false);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(([, item]) => {
    const link = clean(tag(item, 'link'));
    let safe = false;
    try {
      const location = new URL(link);
      safe = location.protocol === 'https:' && location.hostname === allowed;
    } catch {}
    return { title: clean(tag(item, 'title')), url: link, safe,
      date: Date.parse(clean(tag(item, 'pubDate'))), source: publisher ?? (clean(tag(item, 'source')) || 'Nieuws') };
  }).filter(row => row.title && row.safe && Number.isFinite(row.date));
}

function rss(query, edition) {
  const params = new URLSearchParams({ q: query + ' when:3d', hl: 'en-' + edition, gl: edition, ceid: edition + ':en' });
  return rssFeed('https://news.google.com/rss/search?' + params, null, 'news.google.com');
}

async function telegram(channel) {
  const html = await get('https://t.me/s/' + channel, false);
  return html.split(/data-post="[^"]+"/).slice(1).map(part => {
    const text = part.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];
    const path = part.match(/href="https:\/\/t\.me\/([\w]+\/\d+)"/)?.[1];
    const date = Date.parse(part.match(/datetime="([^"]+)"/)?.[1]);
    return { title: clean(text).slice(0, 350), url: 'https://t.me/' + path, date, source: '@' + channel, valid: Boolean(path) };
  }).filter(row => row.title && row.valid && Number.isFinite(row.date)).slice(-8);
}

const externalSources = [
  { name: 'Forex GDP', channel: 'forexgdpfree' },
  { name: 'NuggetCalls', channel: 'nuggetcalls' },
  { name: 'GOLDX', channel: 'goldxfxpro' },
  { name: 'XAU Empire', channel: 'xauempirefx' },
  { name: 'FXScalpers', channel: 'fxscalpersnet' }
];

export function parseGoldSignals(html, {name, channel}) {
  const signals = [];
  for (const [, postId, post] of html.matchAll(/data-post="([\w]+\/\d+)"([\s\S]*?)(?=data-post="|$)/g)) {
    if (postId.split('/')[0].toLowerCase() !== channel.toLowerCase()) continue;
    const body = post.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)?.[1];
    if (!body) continue;
    const lines = body.replace(/<br\s*\/?\s*>/gi, '\n').split('\n').map(line => clean(line)
      .replace(/\b(\d{1,2})[ ,](\d{3})(?=\.\d+\b|\s|$)/g, '$1$2'));
    if (lines.some(line => /\b(?:recap|vip result|tp\s*\d*\s*(?:hit|reached|paid)|stop[- ]?loss (?:hit|reached)|example signal)\b/i.test(line))) continue;
    const headline = lines.find(line => /^.{0,12}(?:buy|sell)(?: (?:limit|stop))? (?:xau[ /-]?usd|gold)\b/i.test(line)
      || /^.{0,12}(?:xau[ /-]?usd|gold)[^a-z0-9]{0,6}(?:buy|sell)\b/i.test(line));
    if (!headline) continue;
    const direction = headline.match(/\b(buy|sell)\b/i)[1].toUpperCase();
    const entry = (lines.find(line => /^.{0,4}(?:entry|instap)\b/i.test(line)) ?? headline)
      .match(/\b\d{4,5}(?:[.,]\d{1,3})?(?:\s*[-–—]\s*\d{4,5}(?:[.,]\d{1,3})?)?\b/)?.[0];
    const level = line => line?.match(/\b\d{4,5}(?:[.,]\d{1,3})?\b/)?.[0];
    const stop = level(lines.find(line => /^.{0,4}(?:sl|stop[ -]?loss)\b/i.test(line)));
    const targets = lines.filter(line => /^.{0,4}(?:tp|take[ -]?profit|target)\s*\d*/i.test(line))
      .map(level).filter(Boolean).slice(0, 5);
    const date = Date.parse(post.match(/datetime="([^"]+)"/)?.[1]);
    if (!entry || !stop || !targets.length || !Number.isFinite(date)) continue;
    signals.push({ url:'https://t.me/' + postId, source:name, direction, entry, stop, targets, date,
      order:headline.match(/\b(?:buy|sell)\s+(limit|stop)\b/i)?.[1]?.toLowerCase() ?? null });
  }
  return signals;
}

async function fxstreetGoldIdeas() {
  const html = await get('https://www.fxstreet.com/rates-charts/xauusd', false);
  return [...html.matchAll(/<a\b[^>]*href="(https:\/\/www\.fxstreet\.com\/(?:analysis|news)\/([a-z0-9-]+)-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2}))"[^>]*>([\s\S]*?)<\/a>/gi)]
    .map(([,url,slug,year,month,day,hour,minute,label]) => ({
      title:clean(label) || slug.replace(/-/g, ' '), url,
      date:Date.parse(year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':00Z'),
      source:'FXStreet'
    })).filter(item => Number.isFinite(item.date) && /gold|xauusd/i.test(item.url));
}

export async function discoverGoldIdeas() {
  const queries = [
    ['"XAUUSD" (signal OR setup OR forecast)', 'US'],
    ['"XAU/USD" (signal OR forecast OR "technical analysis")', 'GB'],
    ['"gold" ("forex signal" OR "trade idea" OR "gold forecast")', 'US']
  ];
  const feeds = await Promise.allSettled([...queries.map(([query, edition]) => rss(query, edition)), fxstreetGoldIdeas()]);
  const seen = new Set();
  const ideas = feeds.flatMap(feed => feed.value ?? []).sort((a,b) => b.date - a.date).filter(item => {
    if (item.source !== 'FXStreet' && (!/xau[ /-]?usd|\bgold\b/i.test(item.title) ||
        !/signal|forecast|setup|technical|trade idea|price outlook/i.test(item.title))) return false;
    const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 15);
  return { ideas, available:feeds.some(feed => feed.status === 'fulfilled'), checked:Date.now() };
}

export async function externalGold() {
  return Promise.all(externalSources.map(async source => {
    const url = 'https://t.me/s/' + source.channel;
    try {
      const html = await get(url, false);
      if (!html.includes('tgme_channel_info')) throw new Error('Openbaar kanaal niet beschikbaar');
      return { name:source.name, url, ok:true, signals:parseGoldSignals(html, source) };
    } catch {
      return { name:source.name, url, ok:false, signals:[] };
    }
  }));
}

export async function research() {
  const channels = (process.env.TELEGRAM_CHANNELS || 'financialjuice').split(',')
    .map(x => x.trim()).filter(x => /^[\w]{5,32}$/.test(x)).slice(0, 8);
  const newsTasks = [
    rss('gold price OR XAUUSD OR Federal Reserve dollar', 'US'),
    rss('gold price OR central banks OR ECB rates', 'GB'),
    rss('gold price OR China gold OR India gold', 'IN'),
    rssFeed('https://www.federalreserve.gov/feeds/press_monetary.xml', 'Federal Reserve', 'www.federalreserve.gov'),
    rssFeed('https://www.ecb.europa.eu/rss/press.html', 'ECB', 'www.ecb.europa.eu'),
    rssFeed('https://www.boj.or.jp/en/rss/whatsnew.xml', 'Bank of Japan', 'www.boj.or.jp')
  ];
  const result = await Promise.allSettled([...newsTasks, ...channels.map(telegram)]);
  const sort = (group, max) => [...new Map(group.flatMap(x => x.value ?? []).map(x => [x.title, x])).values()]
    .sort((a,b) => b.date-a.date).slice(0,max);
  return { news: sort(result.slice(0, newsTasks.length), 14), telegram: sort(result.slice(newsTasks.length), 10), checked: Date.now() };
}
