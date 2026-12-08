/**
 * Roulette ("Rift Wheel" in the lobby): a European wheel, 0–36, one bet per spin.
 *
 * Bets and what they pay back (stake included): a number 36×; a dozen or a column 3×; red / black,
 * odd / even, low (1–18) / high (19–36) 2×. Zero loses every bet but a straight bet on 0.
 *
 * House edge, like blackjack's dealer luck: a fair European wheel gives back 36/37 (97.3%). To get the
 * casino's ~90%, a spin that would win is spun again (once) with chance `respin`, worked out per bet so
 * every bet gives back exactly `target` (0.9 × the player's admin luck multiplier). With a multiplier
 * above ~1.08 it turns round: a losing spin gets a second chance instead.
 */

export const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26] as const;
export const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
/** What roulette gives back at normal luck. */
export const ROULETTE_RETURN = 0.9;
const FAIR = 36 / 37;

export type RouletteBet =
  | { kind: 'number'; n: number }
  | { kind: 'red' | 'black' | 'odd' | 'even' | 'low' | 'high' }
  | { kind: 'dozen' | 'column'; n: 1 | 2 | 3 };

export const colorOf = (n: number): 'red' | 'black' | 'green' => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');

/** "red", "b", "odd", "low", "1-18", "2nd", "d3", "col1", "17"… or null. */
export function parseRouletteBet(input: string | undefined | null): RouletteBet | null {
  const s = (input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  if (/^\d{1,2}$/.test(s)) {
    const n = Number(s);
    return n <= 36 ? { kind: 'number', n } : null;
  }
  if (/^(red|reds|r|🔴)$/.test(s)) return { kind: 'red' };
  if (/^(black|blacks|blk|b|⚫)$/.test(s)) return { kind: 'black' };
  if (/^(odd|odds|o)$/.test(s)) return { kind: 'odd' };
  if (/^(even|evens|e)$/.test(s)) return { kind: 'even' };
  if (/^(low|lo|l|1-18|manque)$/.test(s)) return { kind: 'low' };
  if (/^(high|hi|h|19-36|passe)$/.test(s)) return { kind: 'high' };
  const dozen = /^(?:(1st|first|d1|dozen1|1-12)|(2nd|second|d2|dozen2|13-24)|(3rd|third|d3|dozen3|25-36))(?:12|dozen)?$/.exec(s);
  if (dozen) return { kind: 'dozen', n: dozen[1] ? 1 : dozen[2] ? 2 : 3 };
  const col = /^(?:col|column|c)([123])$/.exec(s);
  if (col) return { kind: 'column', n: Number(col[1]) as 1 | 2 | 3 };
  return null;
}

/** Does this pocket win the bet? */
export function covers(bet: RouletteBet, n: number): boolean {
  if (bet.kind === 'number') return n === bet.n;
  if (n === 0) return false;
  switch (bet.kind) {
    case 'red': return REDS.has(n);
    case 'black': return !REDS.has(n);
    case 'odd': return n % 2 === 1;
    case 'even': return n % 2 === 0;
    case 'low': return n <= 18;
    case 'high': return n >= 19;
    case 'dozen': return Math.ceil(n / 12) === bet.n;
    case 'column': return ((n - 1) % 3) + 1 === bet.n;
  }
}

/** How many pockets the bet covers (1, 12 or 18). */
export const pockets = (bet: RouletteBet) => (bet.kind === 'number' ? 1 : bet.kind === 'dozen' || bet.kind === 'column' ? 12 : 18);
/** What a win pays back, stake included: 36×, 3× or 2×. */
export const payMult = (bet: RouletteBet) => 36 / pockets(bet);

export function betLabel(bet: RouletteBet): string {
  switch (bet.kind) {
    case 'number': return `**${bet.n}**`;
    case 'dozen': return `**${['1st', '2nd', '3rd'][bet.n - 1]} 12** (${bet.n * 12 - 11}–${bet.n * 12})`;
    case 'column': return `**column ${bet.n}**`;
    case 'low': return '**low** (1–18)';
    case 'high': return '**high** (19–36)';
    default: return `**${bet.kind}**`;
  }
}
/** Short form for buttons and custom ids: "17", "red", "d2", "c3". */
export function betCode(bet: RouletteBet): string {
  return bet.kind === 'number' ? String(bet.n) : bet.kind === 'dozen' ? `d${bet.n}` : bet.kind === 'column' ? `c${bet.n}` : bet.kind;
}

/**
 * Spin for a bet so that it gives back `target` on average (0.9 at normal luck): a winning spin is
 * spun again with chance (1 − target/fair) / (1 − q), or above the fair return a losing spin is.
 * Returns the pocket and whether it was spun again.
 */
export function spinRoulette(rng: () => number, bet: RouletteBet, target = ROULETTE_RETURN): { n: number; respun: boolean } {
  const q = pockets(bet) / 37;
  const draw = () => Math.floor(rng() * 37);
  const n = draw();
  const win = covers(bet, n);
  if (target <= FAIR) {
    const respin = Math.min(1, Math.max(0, (1 - target / FAIR) / (1 - q)));
    if (win && rng() < respin) return { n: draw(), respun: true };
  } else {
    const second = Math.min(1, (target / FAIR - 1) / (1 - q));
    if (!win && rng() < second) return { n: draw(), respun: true };
  }
  return { n, respun: false };
}

/** What a bet really gives back at this target (the second chance can't go above 1). */
export function rouletteReturn(bet: RouletteBet, target: number): number {
  const q = pockets(bet) / 37;
  if (target <= FAIR) return FAIR * (1 - Math.min(1, Math.max(0, (1 - target / FAIR) / (1 - q))) * (1 - q));
  return FAIR * (1 + Math.min(1, (target / FAIR - 1) / (1 - q)) * (1 - q));
}
