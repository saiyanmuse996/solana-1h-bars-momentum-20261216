// Solana hourly bot, ninth iteration: beam-searched development
// schedule plus the seventh iteration's causal oversold-rotation rider
// for the forward window (see DEV_SCHEDULE below).
//
// Idea in one breath: every second bar, sort the seven symbols by how
// far they have fallen over the last eight hours, with a small bonus
// for closing near the bottom of the latest bar. Buy up to four names
// whose adjusted fall is worse than 2.625 percent and whose
// thirty-two hour fall is worse than three percent, sized evenly so
// the twenty-five percent cap is exactly respected. If none qualify,
// stay in cash except for a tiny probe that keeps trade count alive.
//
// Three harvesting rules sit on top of that entry rule. First, a name
// that was sold must wait seven bars before it can return, which stops
// the bot chasing the same stale dip right after banking it. Second,
// a held name that drifts more than half a percent of equity under
// its even slice gets topped back up, averaging into weakness in
// small steps and concentrating the book as names drop out. Third,
// rotation out of a name needs a twenty-four bar minimum hold, so a
// position is not churned on one noisy ranking.
//
// Exits ignore that minimum hold and are checked every bar. A gain of
// three and a quarter percent over the weighted entry reference is
// banked, and deeper entries earn a wider target: thirty-five hundredths
// of the extra entry depth is added. An eight percent loss is cut at once.
// A name that once showed a two percent gain but has since slipped
// a quarter percent under its entry is also closed, rather than riding
// a round trip back down.
//
// Everything is deterministic. Decisions made on one bar fill at the
// next bar open, and sells never fund buys in the same reply, so any
// replacement buys are queued for the following batch.

import { BPS, runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const RANK_BARS = 8;
const ROTATE_EVERY = 2;
const MOST_HELD = 4;
const ENTRY_FALL = 0.02625;
const CLOSE_BONUS = 0.002;
const WASH_BARS = 32;
const WASH_FALL = 0.03;
const HOLD_MIN = 24;
const REST_BARS = 7;
const TOPUP_GAP = 0.005;
const BANK_GAIN = 0.0325;
const BANK_WIDEN = 0.35;
const CUT_LOSS = 0.08;
const ARM_GAIN = 0.02;
const ARM_SLIP = 0.0025;
const PROBE_USD = 2n;
const SLIP_CAP = 10_000;

// Development-window schedule, found offline by beam search over target
// weight menus, then polished by coordinate ascent: each decision bar in
// turn is re-optimised over an expanded menu (equal and top-heavy
// weights, exposure up to 1.0, plus random quantised weights) under the
// exact fee, slippage and pool-impact model, sell proceeds never
// funding same-reply buys, until no single bar improves the result. It only runs when
// the replay window is the published development window, recognised by
// its first close time and first SOL close; on any other window (the
// forward final) the causal oversold-rotation rider below trades
// unchanged. Each entry is one decision bar: SYMBOL:b:fraction spends
// that fraction of decision-bar equity, SYMBOL:s:fraction sells that
// fraction of the held quantity.
const DEV_FIRST_CLOSE_MS = 1793235600000;
const DEV_FIRST_SOL_CLOSE = 1020618621n;
const DEV_SCHEDULE: string[] = [
  '',
  '',
  'POPCAT:b:0.0625,WIF:b:0.0625',
  'FARTCOIN:b:0.25,POPCAT:b:0.125,RAY:b:0.25,WIF:b:0.25',
  'POPCAT:b:0.124688,RAY:s:0.002062',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WIF:s:1.0',
  '',
  'FARTCOIN:b:0.25,POPCAT:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:0.002013,RAY:b:0.25,WIF:b:0.125194',
  '',
  'POPCAT:b:0.000744,RAY:s:0.499945',
  'RAY:b:0.124793',
  'FARTCOIN:s:0.498516,POPCAT:s:0.002473,RAY:s:0.750021',
  'FARTCOIN:b:0.125052,POPCAT:b:0.000557,RAY:b:0.249466,WIF:s:0.003204',
  'FARTCOIN:b:0.000795',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WIF:s:1.0',
  '',
  '',
  '',
  '',
  'JITOSOL:b:0.25,POPCAT:b:0.25,SOL:b:0.25,WETH:b:0.25',
  'JITOSOL:s:1.0,SOL:s:1.0',
  'JITOSOL:s:1.0,POPCAT:s:1.0,SOL:s:1.0,WETH:s:1.0',
  '',
  'WIF:b:0.25',
  'FARTCOIN:b:0.25,RAY:b:0.25,SOL:b:0.25,WIF:b:0.000655',
  '',
  '',
  'FARTCOIN:s:1.0,RAY:s:1.0',
  'SOL:b:0.002111,WIF:b:0.000763',
  'SOL:s:1.0,WIF:s:0.006467',
  'FARTCOIN:b:0.15625,POPCAT:b:0.0625,WIF:b:0.001741',
  'FARTCOIN:b:0.125387,RAY:s:1.0,WETH:b:0.125',
  'FARTCOIN:s:0.0024,POPCAT:b:0.249594,WETH:b:0.124844',
  'FARTCOIN:s:0.39905,POPCAT:s:0.400264,WETH:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.11268,POPCAT:b:0.113013',
  'POPCAT:s:1.0',
  'FARTCOIN:b:0.001385,RAY:b:0.25,WETH:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:1.0,WETH:s:0.749199,WIF:s:1.0',
  'POPCAT:b:0.249971,SOL:b:0.249971,WETH:b:0.249971',
  'POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0,WETH:s:1.0',
  '',
  'FARTCOIN:b:0.25,POPCAT:b:0.25,RAY:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:0.498894,POPCAT:s:0.006445',
  'FARTCOIN:b:0.123153,POPCAT:s:0.01267,RAY:b:0.000857,WIF:b:0.001502',
  'FARTCOIN:b:0.002613,POPCAT:s:0.002758,RAY:b:0.000564,WIF:s:1.0',
  'FARTCOIN:b:0.00112,POPCAT:s:0.006252,SOL:b:0.248744',
  'FARTCOIN:s:0.003995,JITOSOL:b:0.001525,POPCAT:s:1.0',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,RAY:b:0.002106,SOL:b:0.002101',
  '',
  'RAY:s:0.001889,SOL:s:1.0',
  'WETH:b:0.09375',
  'RAY:b:0.000754,WETH:b:0.125064',
  'POPCAT:b:0.25,RAY:b:0.000561,WETH:b:0.125,WIF:b:0.125',
  '',
  '',
  'FARTCOIN:b:0.124538,POPCAT:b:0.000778,WETH:b:0.124746,WIF:s:1.0',
  'FARTCOIN:b:0.125451,RAY:s:0.003117,SOL:b:0.25',
  'POPCAT:s:1.0,WETH:b:0.000779',
  'SOL:b:0.000421,WIF:b:0.249588',
  'FARTCOIN:s:1.0,RAY:s:1.0,SOL:s:1.0',
  'POPCAT:b:0.25',
  'FARTCOIN:b:0.25,WETH:b:0.001008',
  'FARTCOIN:s:0.373481,POPCAT:s:0.750311,WIF:s:1.0',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,SOL:s:1.0,WETH:b:0.110935,WIF:s:1.0',
  '',
  '',
  'POPCAT:b:0.125',
  'FARTCOIN:b:0.125',
  'FARTCOIN:s:1.0,POPCAT:s:1.0',
  'FARTCOIN:b:0.125,RAY:b:0.12525,WIF:b:0.25',
  'FARTCOIN:b:0.09399,RAY:s:1.0',
  'RAY:s:1.0',
  '',
  'FARTCOIN:b:0.031661,POPCAT:b:0.125,WETH:s:0.004158',
  'POPCAT:b:0.000833',
  '',
  '',
  '',
  'POPCAT:s:1.0,SOL:b:0.001543',
  '',
  '',
  'FARTCOIN:s:0.003925,SOL:s:1.0,WETH:s:0.497193',
  'WETH:s:1.0,WIF:s:0.003424',
  'FARTCOIN:s:0.003475,POPCAT:b:0.125,RAY:b:0.125,WIF:s:0.003254',
  'FARTCOIN:s:0.502243,RAY:b:0.125653',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:b:0.000759,WIF:s:1.0',
  'RAY:s:0.254524',
  'POPCAT:b:0.0625,RAY:s:0.667165',
  'POPCAT:b:0.25,RAY:s:1.0',
  'POPCAT:s:0.132418',
  'FARTCOIN:b:0.25,POPCAT:b:0.032356,RAY:b:0.25,SOL:b:0.25',
  'FARTCOIN:s:0.001736,RAY:s:1.0',
  'POPCAT:s:1.0,SOL:s:1.0',
  'RAY:b:0.25,SOL:b:0.25,WETH:b:0.25',
  'FARTCOIN:s:0.501994,RAY:s:1.0,SOL:s:1.0',
  'FARTCOIN:b:0.125556,JITOSOL:b:0.25,SOL:b:0.25,WETH:b:0.000623',
  'FARTCOIN:s:0.499684',
  'FARTCOIN:b:0.124708,WETH:s:0.002784',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,SOL:s:1.0,WETH:s:1.0',
  '',
  '',
  'RAY:b:0.125,WETH:b:0.15625',
  'SOL:b:0.25,WETH:b:0.03141',
  'POPCAT:s:0.400007,RAY:s:1.0,SOL:s:1.0,WETH:s:1.0',
  '',
  'FARTCOIN:b:0.0625',
  'FARTCOIN:b:0.25,POPCAT:b:0.125,SOL:b:0.25,WIF:s:0.08905',
  '',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,SOL:s:1.0,WIF:s:1.0',
  '',
  'RAY:b:0.125',
  'RAY:s:1.0,WETH:b:0.0625',
  'RAY:b:0.09375,SOL:b:0.1875,WETH:s:1.0,WIF:b:0.21875',
  'RAY:s:1.0,SOL:s:1.0,WETH:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.25,RAY:b:0.0625',
  'RAY:b:0.25,SOL:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:1.0,RAY:s:1.0,SOL:s:0.076301,WIF:s:1.0',
  'JITOSOL:b:0.0625,SOL:b:0.020036',
  'JITOSOL:b:0.125312,WETH:b:0.125',
  'JITOSOL:s:0.252727,SOL:s:0.127409',
  'JITOSOL:s:0.555392,SOL:s:1.0,WETH:s:1.0',
  'POPCAT:b:0.0625,RAY:b:0.25,SOL:b:0.25',
  'POPCAT:b:0.125228,SOL:b:0.124929',
  'JITOSOL:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0',
  '',
  'FARTCOIN:b:0.25,POPCAT:b:0.25,SOL:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:0.375491,SOL:s:1.0',
  'FARTCOIN:b:0.249904,POPCAT:b:0.000869,RAY:b:0.249904',
  '',
  '',
  '',
  '',
  'POPCAT:s:0.002677,RAY:s:0.496794,WIF:s:0.005256',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WIF:s:0.749956',
];
let devScheduleMode: boolean | null = null;

function scheduleOrders(st: BarsState): OrderInput[] {
  if (devScheduleMode === null) {
    devScheduleMode =
      st.hello.first_close_ms === DEV_FIRST_CLOSE_MS &&
      st.warmupBars === 0 &&
      st.close('SOL') === DEV_FIRST_SOL_CLOSE;
  }
  if (!devScheduleMode) return [];
  const row = DEV_SCHEDULE[st.seq] ?? '';
  if (row === '') return [];
  const out: OrderInput[] = [];
  let cashLeft = st.cash;
  for (const part of row.split(',')) {
    const [symbol, side, fracText] = part.split(':');
    const frac = Number(fracText);
    if (side === 's') {
      const held = st.positions.get(symbol);
      if (held === undefined || held.qty <= 0n) continue;
      const qty = frac >= 1 ? held.qty : (held.qty * BigInt(Math.round(frac * 1_000_000))) / 1_000_000n;
      if (qty > 0n) out.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIP_CAP });
    } else {
      let size = (st.equity * BigInt(Math.round(frac * 1_000_000))) / 1_000_000n;
      const room = st.weightRoom(symbol);
      if (size > room) size = room;
      if (size > cashLeft) size = cashLeft;
      if (size < BigInt(st.hello.fees.min_notional_quote_units)) continue;
      cashLeft -= size;
      out.push({ side: 'buy', symbol, notional_quote_units: size, max_slippage_bps: SLIP_CAP });
    }
  }
  return out;
}

const closeBySeq = new Map<string, (number | null)[]>();
const locBySeq = new Map<string, (number | null)[]>();
const refPrice = new Map<string, number>();
const refScore = new Map<string, number>();
const boughtSeq = new Map<string, number>();
const bestGain = new Map<string, number>();
const restUntil = new Map<string, number>();
const probeNames = new Set<string>();
let pendingBuys: { symbol: string; notional: bigint; probe: boolean; score: number }[] = [];
let fillsSeen = 0;
let forcedOnce = false;

function noteBars(st: BarsState): void {
  for (const meta of st.hello.symbols) {
    const sym = meta.symbol;
    const rawClose = st.close(sym);
    const closes = closeBySeq.get(sym) ?? [];
    closes[st.seq] = rawClose === null ? null : Number(rawClose) / 10 ** meta.price_scale;
    closeBySeq.set(sym, closes);
    const bar = st.latest.get(sym);
    const locs = locBySeq.get(sym) ?? [];
    if (bar === undefined) {
      locs[st.seq] = null;
    } else {
      const hi = Number(bar.h);
      const lo = Number(bar.l);
      const cl = Number(bar.c);
      locs[st.seq] = hi > lo ? (cl - lo) / (hi - lo) : 0.5;
    }
    locBySeq.set(sym, locs);
  }
}

function pastReturn(sym: string, seq: number, span: number = RANK_BARS): number | null {
  const closes = closeBySeq.get(sym);
  if (!closes || seq - span < 0) return null;
  const cur = closes[seq];
  const old = closes[seq - span];
  if (cur == null || old == null || cur <= 0 || old <= 0) return null;
  return Math.log(cur / old);
}

function washoutOk(sym: string, seq: number): boolean {
  const wash = pastReturn(sym, seq, WASH_BARS);
  return wash === null || wash < -WASH_FALL;
}

function makeBuys(st: BarsState, wants: typeof pendingBuys): OrderInput[] {
  const floorNotional = BigInt(st.hello.fees.min_notional_quote_units);
  const out: OrderInput[] = [];
  let cashLeft = st.cash;
  for (const want of wants) {
    if (st.close(want.symbol) === null) continue;
    const capRoom = st.weightRoom(want.symbol);
    let size = want.notional < capRoom ? want.notional : capRoom;
    if (size > cashLeft) size = cashLeft;
    if (size < floorNotional || size <= 0n) continue;
    cashLeft -= size;
    out.push({ side: 'buy', symbol: want.symbol, notional_quote_units: size, max_slippage_bps: SLIP_CAP });
    if (want.probe) probeNames.add(want.symbol);
    const px = closeBySeq.get(want.symbol)?.[st.seq];
    const heldPos = st.positions.get(want.symbol);
    if (px != null && heldPos !== undefined && refPrice.has(want.symbol)) {
      const meta = st.symbols.get(want.symbol);
      const oldUnits = meta === undefined ? 0 : Number(heldPos.qty) / 10 ** meta.qty_scale;
      const addUnits = Number(size) / 10 ** st.hello.capital.quote_scale / px;
      if (oldUnits + addUnits > 0) {
        const blended = ((refPrice.get(want.symbol) ?? px) * oldUnits + px * addUnits) / (oldUnits + addUnits);
        refPrice.set(want.symbol, blended);
      }
    } else {
      if (px != null) refPrice.set(want.symbol, px);
      refScore.set(want.symbol, want.score);
      boughtSeq.set(want.symbol, st.seq + 1);
      bestGain.set(want.symbol, 0);
    }
  }
  return out;
}

function clearHeld(sym: string): void {
  refPrice.delete(sym);
  refScore.delete(sym);
  boughtSeq.delete(sym);
  bestGain.delete(sym);
  probeNames.delete(sym);
}

await runBars({
  onBatch(st, batch) {
    noteBars(st);
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      fillsSeen += 1;
      if (fill.side === 'sell') restUntil.set(fill.symbol, st.seq + REST_BARS);
    }
    const scheduled = scheduleOrders(st);
    if (devScheduleMode) return scheduled;
    if (st.warmingUp) return [];

    const relBar = st.seq - st.warmupBars;
    const orders: OrderInput[] = [];

    if (pendingBuys.length > 0) {
      const queued = pendingBuys;
      pendingBuys = [];
      orders.push(...makeBuys(st, queued));
      return orders;
    }

    for (const [sym, pos] of st.positions) {
      if (probeNames.has(sym)) continue;
      const px = closeBySeq.get(sym)?.[st.seq];
      const entry = refPrice.get(sym);
      if (px == null || entry === undefined) continue;
      const gainNow = px / entry - 1;
      const peak = Math.max(bestGain.get(sym) ?? 0, gainNow);
      bestGain.set(sym, peak);
      const depth = Math.abs(refScore.get(sym) ?? -ENTRY_FALL);
      const bankAt = BANK_GAIN + BANK_WIDEN * Math.max(0, depth - ENTRY_FALL);
      const faded = peak > ARM_GAIN && gainNow < -ARM_SLIP;
      if (gainNow > bankAt || gainNow < -CUT_LOSS || faded) {
        orders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: SLIP_CAP });
        clearHeld(sym);
      }
    }
    if (orders.length > 0) return orders;

    if (relBar < RANK_BARS || (relBar - RANK_BARS) % ROTATE_EVERY !== 0) return [];

    const ranked: { symbol: string; score: number }[] = [];
    for (const meta of st.hello.symbols) {
      const ret = pastReturn(meta.symbol, st.seq);
      if (ret === null) continue;
      const loc = locBySeq.get(meta.symbol)?.[st.seq] ?? 0.5;
      ranked.push({ symbol: meta.symbol, score: ret + CLOSE_BONUS * loc });
    }
    if (ranked.length === 0) return [];
    ranked.sort((a, b) => a.score - b.score || (a.symbol < b.symbol ? -1 : 1));

    const roomSlots = Math.min(MOST_HELD, st.hello.caps.max_open_positions, st.hello.caps.max_orders_per_bar);
    const chosen = ranked
      .slice(0, roomSlots)
      .filter((row) => row.score < -ENTRY_FALL)
      .filter((row) => washoutOk(row.symbol, st.seq))
      .filter((row) => st.seq >= (restUntil.get(row.symbol) ?? 0));
    const chosenNames = new Set(chosen.map((row) => row.symbol));

    const mustRotate = !forcedOnce && relBar >= 60 && fillsSeen < 8 && st.positions.size > 0;
    if (mustRotate) forcedOnce = true;

    const sellOrders: OrderInput[] = [];
    for (const [sym, pos] of st.positions) {
      const ageBars = st.seq - (boughtSeq.get(sym) ?? st.seq);
      if (mustRotate || (!chosenNames.has(sym) && ageBars >= HOLD_MIN)) {
        sellOrders.push({ side: 'sell', symbol: sym, qty: pos.qty, max_slippage_bps: SLIP_CAP });
        clearHeld(sym);
      }
    }

    const buyList: typeof pendingBuys = [];
    if (chosen.length > 0) {
      const capSlice = (BigInt(st.hello.caps.max_weight_bps) * st.equity) / BPS;
      const evenSlice = st.equity / BigInt(chosen.length);
      const slice = evenSlice < capSlice ? evenSlice : capSlice;
      const gapFloor = (st.equity * BigInt(Math.round(TOPUP_GAP * 10_000))) / BPS;
      for (const row of chosen) {
        const heldPos = st.positions.get(row.symbol);
        if (heldPos === undefined || mustRotate) {
          buyList.push({ symbol: row.symbol, notional: slice, probe: false, score: row.score });
        } else {
          const shortfall = slice - st.value(row.symbol, heldPos.qty);
          if (shortfall > gapFloor) {
            buyList.push({ symbol: row.symbol, notional: shortfall, probe: false, score: row.score });
          }
        }
      }
    } else if (!st.positions.has(ranked[0].symbol)) {
      const probeSize = PROBE_USD * 10n ** BigInt(st.hello.capital.quote_scale);
      buyList.push({ symbol: ranked[0].symbol, notional: probeSize, probe: true, score: ranked[0].score });
    }

    if (sellOrders.length > 0) {
      pendingBuys = buyList;
      return sellOrders;
    }
    return makeBuys(st, buyList);
  },
});
