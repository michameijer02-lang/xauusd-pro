const MAX_GAP = 3 * 60_000;

export function trackOutcome(item, quote, now) {
  if (item.outcome && item.outcome !== 'open') return item;
  if (!Number.isFinite(item.lastObserved)) return { ...item, outcome: 'unknown' };
  const observedAt = quote?.fresh && quote.asOf > item.lastObserved ? quote.asOf : now;
  if (observedAt - item.lastObserved > MAX_GAP) {
    return { ...item, outcome: 'unknown', closedAt: now };
  }
  if (!quote?.fresh || quote.asOf <= item.lastObserved) return item;
  const buy = item.side === 'BUY';
  const won = buy ? quote.price >= item.target : quote.price <= item.target;
  const lost = buy ? quote.price <= item.stop : quote.price >= item.stop;
  const latest = { ...item, lastObserved: quote.asOf };
  if (!won && !lost) return latest;
  return { ...latest, outcome: won ? 'win' : 'loss', closedAt: quote.asOf, exitQuote: quote.price };
}
