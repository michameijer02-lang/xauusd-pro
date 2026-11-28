export const profiles = {
  scalp: { label: 'Scalping', interval: '15 min', fast: 5, slow: 13, minutes: 15, reward: 1.5 },
  day: { label: 'Daytrading', interval: '1 uur', fast: 4, slow: 10, minutes: 60, reward: 2 },
  swing: { label: 'Swingtrading', interval: '1 dag', fast: 8, slow: 21, minutes: 1440, reward: 2.5 }
};
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const round = n => Number(n.toFixed(2));

export function barsFromSamples(points, minutes, now = Date.now()) {
  const bars = new Map();
  const step = minutes * 60_000;
  for (const { t, p } of [...points].sort((a, b) => a.t - b.t)) {
    const timestamp = t * 1000;
    if (!Number.isFinite(timestamp) || !Number.isFinite(p) || p <= 0 || timestamp > now) continue;
    const start = Math.floor(timestamp / step) * step;
    if (!bars.has(start)) bars.set(start, []);
    bars.get(start).push(p);
  }
  return [...bars].filter(([start, prices]) => start + step <= now && prices.length >= Math.ceil(minutes / 10))
    .map(([t, prices]) => ({ t, o: prices[0], c: prices.at(-1), h: Math.max(...prices), l: Math.min(...prices) }));
}

export function signal(bars, profile, reference = bars.at(-1)?.c) {
  const needed = Math.max(15, profile.slow + 1);
  if (bars.length < needed) return { side: 'NO TRADE', reason: 'Te weinig afgesloten intervallen.' };
  const last = bars.at(-1);
  const recent = bars.slice(-15);
  const volatility = mean(recent.slice(1).map((bar, i) =>
    Math.max(bar.h - bar.l, Math.abs(bar.h - recent[i].c), Math.abs(bar.l - recent[i].c))));
  const closes = bars.map(bar => bar.c);
  const fast = mean(closes.slice(-profile.fast));
  const slow = mean(closes.slice(-profile.slow));
  const previous = mean(closes.slice(-profile.fast - 1, -1));
  const side = fast > slow && fast > previous && last.c > fast ? 'BUY'
    : fast < slow && fast < previous && last.c < fast ? 'SELL' : 'NO TRADE';
  if (side === 'NO TRADE' || volatility <= 0) return { side: 'NO TRADE', reason: 'Geen consistente trend.' };
  const risk = Math.max(volatility * 1.5, 0.1);
  if (Math.abs(reference - last.c) > risk) return { side: 'NO TRADE', reason: 'Koers wijkt te ver af van het laatste interval.' };
  const direction = side === 'BUY' ? 1 : -1;
  return { side, entry: round(reference), stop: round(reference - direction * risk),
    target: round(reference + direction * risk * profile.reward), t: last.t,
    reason: 'Trend, momentum en volatiliteit op afgesloten intervallen.' };
}

export function backtest(bars, profile) {
  const trades = [];
  let open;
  for (let i = 15; i < bars.length; i++) {
    const bar = bars[i];
    if (open) {
      const buy = open.side === 'BUY';
      const stop = buy ? bar.l <= open.stop : bar.h >= open.stop;
      const target = buy ? bar.h >= open.target : bar.l <= open.target;
      if (stop || target) {
        const crossedAtOpen = buy ? bar.o <= open.stop : bar.o >= open.stop;
        const exit = stop ? (crossedAtOpen ? bar.o : open.stop) : open.target;
        trades.push((exit - open.entry) * (buy ? 1 : -1) - 0.30);
        open = undefined;
      }
      continue;
    }
    const openingPrice = bar.o > 0 ? bar.o : bar.c;
    const setup = signal(bars.slice(0, i), profile, openingPrice);
    if (setup.side !== 'NO TRADE') {
      open = setup;
      if (bar.o > 0) i--;
    }
  }
  return { closed: trades.length, wins: trades.filter(n => n > 0).length,
    net: round(trades.reduce((total, n) => total + n, 0)), open: Boolean(open),
    bars: bars.length, from: bars[0]?.t, to: bars.at(-1)?.t };
}
