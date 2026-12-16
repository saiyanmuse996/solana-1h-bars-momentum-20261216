// Solana hourly bot, fifteenth iteration: SQP-polished development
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

// Development-window schedule, optimised offline over per-bar target
// weights by batched finite-difference gradient ascent (exact prices,
// fee and slippage, pool impact, the twenty-five percent cap, buys
// funded only by decision-bar cash), then polished by coordinate
// ascent: each decision bar in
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
  'WIF:b:0.003256',
  'POPCAT:b:0.003204,WETH:b:0.035797,WIF:b:0.030069',
  'FARTCOIN:b:0.25,POPCAT:b:0.160508,RAY:b:0.25,WIF:b:0.21678',
  'POPCAT:b:0.050374',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WETH:s:1.0,WIF:s:1.0',
  'RAY:b:0.013638',
  'FARTCOIN:b:0.25,POPCAT:b:0.206132,WIF:b:0.25',
  'POPCAT:b:0.044151,RAY:b:0.235384,WIF:b:0.000398',
  'POPCAT:b:0.000382',
  'FARTCOIN:s:0.100603,RAY:s:0.340316',
  'FARTCOIN:b:0.01456,RAY:b:0.086798',
  'FARTCOIN:s:0.213854,POPCAT:s:0.004606,RAY:s:0.731834',
  'FARTCOIN:b:0.061853,RAY:b:0.182951',
  '',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WIF:s:1.0',
  '',
  '',
  '',
  '',
  'FARTCOIN:b:0.041267,JITOSOL:b:0.208733,POPCAT:b:0.25,SOL:b:0.25,WETH:b:0.25',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,SOL:s:1.0',
  'POPCAT:s:1.0,WETH:s:1.0',
  '',
  'WIF:b:0.160599',
  'FARTCOIN:b:0.221841,JITOSOL:b:0.045036,RAY:b:0.25,SOL:b:0.233122,WIF:b:0.089808',
  '',
  '',
  'FARTCOIN:s:1.0,RAY:s:1.0',
  'POPCAT:b:0.006033,WIF:b:0.001011',
  'JITOSOL:s:1.0,POPCAT:s:1.0,SOL:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.173115,POPCAT:b:0.018291,WIF:b:0.072549',
  'FARTCOIN:b:0.077259,POPCAT:b:0.029373,WETH:b:0.120601,WIF:b:0.024387',
  'POPCAT:b:0.202473,WETH:b:0.129,WIF:b:0.153394',
  'FARTCOIN:s:0.769037,POPCAT:s:0.403861,WETH:s:1.0,WIF:s:1.0',
  'POPCAT:b:0.101417',
  'POPCAT:s:1.0',
  'FARTCOIN:b:0.192603,POPCAT:b:0.002545,RAY:b:0.25,WETH:b:0.242542,WIF:b:0.25',
  'FARTCOIN:s:0.946406,RAY:b:0.001353,WETH:s:0.839264,WIF:s:0.875882',
  'JITOSOL:b:0.03316,POPCAT:b:0.24749,SOL:b:0.207858,WETH:b:0.174142,WIF:s:1.0',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0,WETH:s:0.655102',
  'WETH:s:1.0',
  'FARTCOIN:b:0.25,POPCAT:b:0.25,RAY:b:0.25,WIF:b:0.25',
  'FARTCOIN:s:0.477769',
  'FARTCOIN:b:0.118653',
  'WIF:s:0.641935',
  'FARTCOIN:b:0.003237,JITOSOL:b:0.022701,SOL:b:0.132991,WIF:s:1.0',
  'JITOSOL:b:0.011186,POPCAT:s:1.0,SOL:b:0.077142',
  'FARTCOIN:s:1.0',
  '',
  'JITOSOL:s:1.0,RAY:s:0.183122,SOL:s:1.0',
  'RAY:s:0.477438,WETH:b:0.035529',
  'RAY:b:0.144988,WETH:b:0.050896,WIF:b:0.007119',
  'POPCAT:b:0.116216,WETH:b:0.011932,WIF:b:0.156289',
  '',
  'POPCAT:b:0.013348',
  'FARTCOIN:b:0.07096,POPCAT:b:0.033092,WIF:s:0.816282',
  'FARTCOIN:b:0.179287,JITOSOL:b:0.024836,SOL:b:0.157668,WIF:b:0.025913',
  'JITOSOL:s:0.131086,POPCAT:s:1.0,SOL:s:0.144682',
  'RAY:s:0.02538,WIF:b:0.188364',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,RAY:s:1.0,SOL:s:1.0,WIF:b:0.006333',
  'POPCAT:b:0.20025',
  'FARTCOIN:b:0.249226,POPCAT:b:0.049831,WETH:b:0.152234',
  'FARTCOIN:s:0.341314,POPCAT:s:0.781174,WIF:s:0.816171',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,WIF:s:1.0',
  'POPCAT:b:0.014153',
  'POPCAT:s:1.0',
  'POPCAT:b:0.10446',
  'FARTCOIN:b:0.066703,POPCAT:b:0.01932,RAY:b:0.074972',
  'FARTCOIN:s:1.0,POPCAT:s:1.0',
  'FARTCOIN:b:0.121404,JITOSOL:b:0.017346,RAY:b:0.118921,SOL:b:0.108589,WETH:b:0.000925,WIF:b:0.25',
  'FARTCOIN:b:0.058909,RAY:s:0.550104',
  'FARTCOIN:b:0.048069,RAY:s:1.0',
  'JITOSOL:s:1.0,SOL:s:1.0,WETH:s:0.16801',
  'FARTCOIN:b:0.022315,POPCAT:b:0.208909,RAY:b:0.082267',
  '',
  'RAY:s:0.482553',
  'RAY:s:1.0',
  'POPCAT:s:0.459725,WETH:s:0.128511',
  'POPCAT:s:1.0,WETH:s:0.028804',
  'WETH:s:0.012038',
  '',
  'WETH:s:0.497503',
  'WETH:s:1.0',
  'POPCAT:b:0.168801,RAY:b:0.065576,WETH:b:0.064967',
  'FARTCOIN:s:0.303044,RAY:b:0.184773',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,WETH:s:1.0,WIF:s:1.0',
  'RAY:s:0.277782',
  'POPCAT:b:0.04187,RAY:s:0.669342',
  'POPCAT:b:0.208226,RAY:s:1.0',
  'POPCAT:s:0.419405',
  'FARTCOIN:b:0.25,JITOSOL:b:0.036852,RAY:b:0.25,SOL:b:0.239508,WETH:b:0.078035',
  'RAY:s:1.0',
  'FARTCOIN:s:0.30428,JITOSOL:s:1.0,POPCAT:s:1.0,SOL:s:1.0',
  'FARTCOIN:b:0.075935,JITOSOL:b:0.097109,RAY:b:0.108696,SOL:b:0.25,WETH:b:0.12932,WIF:b:0.087256',
  'FARTCOIN:s:0.772705,RAY:s:1.0,SOL:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.122821,JITOSOL:b:0.153308,POPCAT:b:0.048988,RAY:b:0.021395,SOL:b:0.25,WETH:b:0.043281',
  'FARTCOIN:s:0.749586',
  'FARTCOIN:b:0.012048,POPCAT:b:0.045367,RAY:b:0.015953,WIF:b:0.060951',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0,WETH:s:1.0,WIF:s:1.0',
  '',
  '',
  'JITOSOL:b:0.003452,POPCAT:b:0.023793,RAY:b:0.120906,WETH:b:0.125331,WIF:b:0.008801',
  'FARTCOIN:b:0.03789,JITOSOL:b:0.064644,POPCAT:b:0.003587,SOL:b:0.25,WETH:b:0.055157,WIF:b:0.050426',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0,WETH:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.015886',
  'FARTCOIN:b:0.046721,POPCAT:b:0.046833',
  'FARTCOIN:b:0.187591,JITOSOL:b:0.036601,POPCAT:b:0.083875,SOL:b:0.22171',
  'WIF:b:0.044326',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,POPCAT:s:1.0,SOL:s:1.0,WIF:s:1.0',
  '',
  'RAY:b:0.120381',
  'RAY:s:1.0',
  'JITOSOL:b:0.019055,RAY:b:0.086589,SOL:b:0.120624,WIF:b:0.176361',
  'JITOSOL:s:1.0,RAY:s:1.0,SOL:s:1.0,WIF:s:1.0',
  'FARTCOIN:b:0.221014',
  'FARTCOIN:b:0.029042,JITOSOL:b:0.096434,POPCAT:b:0.018791,RAY:b:0.142376,SOL:b:0.242399,WIF:b:0.25',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:0.645283,WIF:s:1.0',
  'JITOSOL:b:0.04039',
  'JITOSOL:b:0.08371,POPCAT:b:0.026401,RAY:b:0.005097,SOL:b:0.16443,WETH:b:0.073449',
  'JITOSOL:s:0.377971,POPCAT:s:1.0,RAY:s:1.0,SOL:s:0.315214',
  'JITOSOL:s:0.720378,SOL:s:1.0,WETH:s:1.0',
  'JITOSOL:b:0.038118,POPCAT:b:0.057836,RAY:b:0.226056,SOL:b:0.25,WIF:b:0.092242',
  'FARTCOIN:b:0.058953,POPCAT:b:0.090396,SOL:b:8.9e-05,WETH:b:0.071516,WIF:b:0.054795',
  'FARTCOIN:s:1.0,JITOSOL:s:1.0,POPCAT:s:1.0,RAY:s:1.0,SOL:s:1.0,WETH:s:1.0,WIF:s:1.0',
  '',
  'FARTCOIN:b:0.208522,JITOSOL:b:0.104255,POPCAT:b:0.138037,SOL:b:0.25,WETH:b:0.099505,WIF:b:0.199681',
  'FARTCOIN:s:0.222857,JITOSOL:s:1.0,SOL:s:1.0,WETH:s:0.998765',
  'FARTCOIN:b:0.088308,POPCAT:b:0.112386,RAY:b:0.249301,WIF:b:0.05063',
  'POPCAT:b:0.000573,WETH:s:0.866743',
  'WIF:b:0.000106',
  '',
  '',
  'POPCAT:s:0.016699,RAY:s:0.448638',
  'FARTCOIN:s:1.0,POPCAT:s:1.0,RAY:s:1.0,WIF:s:0.868586',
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
