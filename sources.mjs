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

export async function market() {
  const results = await Promise.allSettled([
    get(xaus + '/spot?compact=1'),
    process.env.TWELVE_DATA_KEY ? Promise.all(Object.values(profiles).map(professional))
      : Promise.all([
        cached('intraday', 240_000, () => get(xaus + '/intraday?hours=48')),
        cached('history', 3600_000, () => get(xaus + '/history'))
      ])
  ]);
  const raw = results[0].value;
  const price = raw?.spot_usd_oz;
  const asOf = Date.parse(raw?.data_state?.as_of ?? raw?.price_as_of ?? '');
  const age = Date.now() - asOf;
  const valid = Number.isFinite(asOf) && Number.isFinite(price) && price > 0;
  const quote = valid ? { price, asOf, source: 'XAUS', fresh: raw.data_state?.status === 'fresh'
    && raw.stale !== true && age >= -30_000 && age <= 300_000 } : null;
  const series = results[1].value;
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

async function rss(query, edition) {
  const params = new URLSearchParams({ q: query + ' when:3d', hl: 'en-' + edition, gl: edition, ceid: edition + ':en' });
  const xml = await get('https://news.google.com/rss/search?' + params, false);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 8).map(([, item]) => ({
    title: clean(tag(item, 'title')), url: clean(tag(item, 'link')),
    date: Date.parse(clean(tag(item, 'pubDate'))), source: clean(tag(item, 'source')) || edition
  })).filter(row => row.title && row.url.startsWith('https://news.google.com/') && Number.isFinite(row.date));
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

export async function research() {
  const channels = (process.env.TELEGRAM_CHANNELS || 'financialjuice').split(',')
    .map(x => x.trim()).filter(x => /^[\w]{5,32}$/.test(x)).slice(0, 8);
  const result = await Promise.allSettled([
    rss('gold price OR XAUUSD OR Federal Reserve dollar', 'US'),
    rss('gold price OR central banks OR ECB rates', 'GB'),
    rss('gold price OR China gold OR India gold', 'IN'),
    ...channels.map(telegram)
  ]);
  const sort = (group, max) => [...new Map(group.flatMap(x => x.value ?? []).map(x => [x.title, x])).values()]
    .sort((a,b) => b.date-a.date).slice(0,max);
  return { news: sort(result.slice(0,3), 14), telegram: sort(result.slice(3), 10), checked: Date.now() };
}
