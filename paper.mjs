import { trackOutcome } from './outcomes.mjs';

export function updatePaperBot(previous, { setup, profile, quote, now }) {
  const state = previous ?? { trades: [], lastSignal: null };
  const [latest, ...older] = state.trades;
  if (latest?.outcome === 'open') {
    return { ...state, trades: [trackOutcome(latest, quote, now), ...older] };
  }
  if (!quote?.fresh || !['BUY', 'SELL'].includes(setup.side) ||
      !Number.isFinite(setup.t) || setup.t === state.lastSignal ||
      ![setup.entry, setup.stop, setup.target].every(price => Number.isFinite(price) && price > 0)) {
    return state;
  }

  const trade = {
    id: profile + ':' + setup.t,
    profile,
    side: setup.side,
    entry: setup.entry,
    stop: setup.stop,
    target: setup.target,
    date: now,
    lastObserved: quote.asOf,
    outcome: 'open'
  };
  return { lastSignal: setup.t, trades: [trade, ...state.trades].slice(0, 250) };
}
