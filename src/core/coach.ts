import type { Analysis } from './analyze.ts';

/**
 * Optional AI-written notes for $analyze (Claude via the Anthropic Messages API).
 * Off unless ANTHROPIC_API_KEY is set; any failure just leaves the notes out.
 * The model gets the computed stats plus one line per game and is told to stay inside them.
 */

export interface CoachInput {
  player: string;
  queue: string;
  analysis: Analysis;
  /** gameLine() for each game, newest first. */
  games: string[];
}

export interface Coach {
  notes(input: CoachInput): Promise<string | null>;
}

const SYSTEM = `You are a League of Legends coach writing a short review for a Discord bot.
You get one player's computed stats over their recent ranked games and one line per game
(result, length, role, champion, KDA, CS/min, lane opponent, both team comps with Data Dragon
classes and each team's damage profile).

Write the coaching read in Discord markdown, at most 1400 characters, in exactly these parts:
**Strengths** – 2-3 bullets
**Weaknesses** – 2-3 bullets
**Comps** – what team and enemy compositions they win and lose against, and for their 2-3 most
played champions, when to pick which (good into / bad into), in the style
"- Veigar: vs. melee divers/tanks, long games. Weak vs. long-range poke (Xerath, Ziggs)."
**Focus** – one or two concrete things to work on next.

Rules: every claim must follow from the data given; cite records or numbers briefly (e.g. "3W 7L").
Say when a sample is small (under 5 games). Do not repeat the raw stat table, interpret it.
Use your League knowledge to explain why a comp is hard (poke, dive, engage, peel), but only for
champions and comps that appear in the games. No greeting, no sign-off, no headings other than the four above.`;

export function coachPrompt(input: CoachInput): string {
  const a = input.analysis;
  const stats = {
    record: `${a.wins}W ${a.sample - a.wins}L`,
    mainRole: a.mainRole,
    averages: a.avg,
    vsLaneOpponent: a.lane,
    roles: a.roles,
    champions: a.champions.slice(0, 8),
    gameLength: a.length,
    strengthsFound: a.strengths.map((f) => f.text),
    weaknessesFound: a.weaknesses.map((f) => f.text),
    enemyComps: a.enemyComp,
    teamComps: a.teamComp,
    laneVsClass: a.laneVsClass,
    toughestEnemyChampions: a.toughest.slice(0, 8),
  };
  return [
    `Player: ${input.player} · ${input.queue} · last ${a.sample} games`,
    '',
    'Computed stats (JSON, numbers rounded by you as needed):',
    JSON.stringify(stats, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)),
    '',
    'Games, newest first:',
    ...input.games,
  ].join('\n');
}

export interface AnthropicCoachOptions {
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (m: string) => void;
}

export class AnthropicCoach implements Coach {
  constructor(private readonly o: AnthropicCoachOptions) {}

  async notes(input: CoachInput): Promise<string | null> {
    const f = this.o.fetch ?? fetch;
    try {
      const res = await f('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': this.o.apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: this.o.model,
          max_tokens: 900,
          system: SYSTEM,
          messages: [{ role: 'user', content: coachPrompt(input) }],
        }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 60_000),
      });
      if (!res.ok) {
        this.o.log?.(`analyze: Anthropic API ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const body = (await res.json()) as { content?: { type: string; text?: string }[] };
      const text = (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('').trim();
      return text || null;
    } catch (e) {
      this.o.log?.(`analyze: AI notes failed: ${(e as Error).message}`);
      return null;
    }
  }
}

/**
 * Caps AI calls per UTC day (they cost money) and caches notes per player + newest game,
 * so asking twice before a new game is played gives the same notes for free.
 */
export class CoachBudget {
  private day = '';
  private used = 0;
  private readonly cache = new Map<string, string>();
  constructor(private readonly perDay: number, private readonly now: () => number = Date.now) {}

  cached(key: string): string | undefined {
    return this.cache.get(key);
  }
  /** True if a call may be made now (and counts it). */
  take(): boolean {
    const d = new Date(this.now()).toISOString().slice(0, 10);
    if (d !== this.day) { this.day = d; this.used = 0; }
    if (this.perDay > 0 && this.used >= this.perDay) return false;
    this.used++;
    return true;
  }
  store(key: string, notes: string): void {
    if (this.cache.size >= 200) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, notes);
  }
}
