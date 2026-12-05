/**
 * OP.GG's public MCP server (https://mcp-api.op.gg/mcp), spoken with plain fetch:
 * JSON-RPC over "Streamable HTTP" (initialize once, then tools/call; replies come as JSON or
 * as a server-sent event). Used for champion builds in $live → Build.
 *
 * No key, no published rate limit or terms: everything here is best-effort. Results are cached
 * per champion + role for CACHE_MS, failures for FAIL_CACHE_MS, and callers must cope with null.
 *
 * Tool replies are usually OP.GG's compact text format, not JSON:
 *   class Foo: data
 *   class Data: summary,damage_type
 *   Foo(Data(Summary(517,"Sylas"),"AP"))
 * decodeCompact() turns that into { data: { summary: {...}, damage_type: "AP" } }.
 */

const ENDPOINT = 'https://mcp-api.op.gg/mcp';
const PROTOCOL = '2025-03-26';
export const CACHE_MS = 6 * 3_600_000;
const FAIL_CACHE_MS = 10 * 60_000;

/** OP.GG champion key: English name without punctuation, words joined by "_", upper case ("Lee Sin" → LEE_SIN). */
export function opggChampionKey(name: string): string {
  if (/^nunu/i.test(name)) return 'NUNU';
  return name.replace(/['’.]/g, '').replace(/&/g, ' ').trim().replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
}

/** Our live roles → OP.GG positions. */
export const OPGG_POSITION: Record<string, string> = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };

// ---------------- compact format ----------------

export function decodeCompact(text: string): unknown {
  const lines = text.split(/\r?\n/);
  const classes = new Map<string, string[]>();
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = /^class\s+([A-Za-z_]\w*)\s*:\s*(.*)$/.exec(lines[i]!);
    if (m) {
      classes.set(m[1]!, m[2]!.split(',').map((s) => s.trim()).filter(Boolean));
      continue;
    }
    if (!lines[i]!.trim()) continue;
    start = i;
    break;
  }
  if (start < 0) throw new Error('OP.GG reply is empty');
  const src = lines.slice(start).join('\n');
  let pos = 0;
  const ws = () => { while (pos < src.length && /\s/.test(src[pos]!)) pos++; };
  const fail = (what: string): never => { throw new Error(`OP.GG reply: ${what} at ${pos}`); };

  const value = (): unknown => {
    ws();
    const ch = src[pos];
    if (ch === '[') {
      pos++;
      const out: unknown[] = [];
      ws();
      if (src[pos] === ']') { pos++; return out; }
      for (;;) {
        out.push(value());
        ws();
        if (src[pos] === ',') { pos++; continue; }
        if (src[pos] === ']') { pos++; return out; }
        fail('expected , or ]');
      }
    }
    if (ch === '"') {
      // JSON string escapes
      let end = pos + 1;
      while (end < src.length && src[end] !== '"') end += src[end] === '\\' ? 2 : 1;
      const s = JSON.parse(src.slice(pos, end + 1)) as string;
      pos = end + 1;
      return s;
    }
    const num = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    num.lastIndex = pos;
    const n = num.exec(src);
    if (n) { pos += n[0].length; return Number(n[0]); }
    const id = /[A-Za-z_]\w*/y;
    id.lastIndex = pos;
    const w = id.exec(src);
    if (!w) return fail('unexpected character');
    pos += w[0].length;
    if (w[0] === 'null' || w[0] === 'None') return null;
    if (w[0] === 'true' || w[0] === 'True') return true;
    if (w[0] === 'false' || w[0] === 'False') return false;
    ws();
    if (src[pos] !== '(') return w[0];
    pos++;
    const args: unknown[] = [];
    ws();
    if (src[pos] === ')') pos++;
    else for (;;) {
      args.push(value());
      ws();
      if (src[pos] === ',') { pos++; continue; }
      if (src[pos] === ')') { pos++; break; }
      fail('expected , or )');
    }
    const fields = classes.get(w[0]);
    if (!fields) return args;
    const obj: Record<string, unknown> = {};
    fields.forEach((f, i) => { obj[f] = args[i] ?? null; });
    return obj;
  };
  return value();
}

/** Text of a tools/call result, as JSON if it parses, else decoded from the compact format. */
export function toolPayload(result: unknown): unknown {
  const content = (result as { content?: { type?: string; text?: string }[] } | null)?.content;
  const text = Array.isArray(content) ? content.map((c) => c.text ?? '').join('') : '';
  if (!text) throw new Error('OP.GG reply has no text');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return decodeCompact(text);
  }
}

// ---------------- builds out of a champion analysis ----------------

export interface OpggBuild {
  damageType: 'AD' | 'AP' | 'BOTH' | null;
  starter: number[];
  boots: number[];
  core: number[];
  /** Late / situational items OP.GG lists after the core, if any. */
  extra: number[];
  skills: string[];
  /** Win rate (0-1) and games of this champion against the lane opponent, if OP.GG has it. */
  vs: { winRate: number; games: number } | null;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const numArr = (x: unknown): number[] | null => (Array.isArray(x) && x.length && x.every((v) => typeof v === 'number') ? (x as number[]) : null);
const games = (o: Obj) => Number(o.play ?? o.games ?? o.pick ?? 0) || 0;

/** Item ids of the most played entry in a list like [{ ids: [..], play, win }, …] (or a plain id list). */
function bestIds(x: unknown): number[] {
  const plain = numArr(x);
  if (plain) return plain;
  const list = Array.isArray(x) ? x : isObj(x) ? [x] : [];
  let best: number[] = [], most = -1;
  for (const e of list) {
    if (!isObj(e)) continue;
    const ids = numArr(e.ids) ?? numArr(e.item_ids) ?? numArr(e.items) ?? (typeof e.id === 'number' ? [e.id] : null);
    if (ids && games(e) > most) { best = ids; most = games(e); }
  }
  return best;
}

/** Every (key, value) pair in the tree, depth first. */
function* walk(x: unknown, key = ''): Generator<[string, unknown]> {
  yield [key, x];
  if (Array.isArray(x)) for (const v of x) yield* walk(v, key);
  else if (isObj(x)) for (const [k, v] of Object.entries(x)) yield* walk(v, k);
}

/**
 * Pulls the build out of lol_get_champion_analysis. Field names aren't documented, so this
 * looks for them by name (core_items, boots, starter_items, …) wherever they are.
 */
export function parseBuild(payload: unknown, laneOpponentId: number | null): OpggBuild {
  const root = isObj(payload) && isObj(payload.data) ? payload.data : payload;
  const find = (re: RegExp) => {
    for (const [k, v] of walk(root)) if (re.test(k)) { const ids = bestIds(v); if (ids.length) return ids; }
    return [];
  };
  let skills: string[] = [];
  for (const [k, v] of walk(root)) {
    if (!/skill/i.test(k)) continue;
    const cand = Array.isArray(v) ? v : isObj(v) ? (v.order ?? v.ids ?? v.skill_masteries) : null;
    if (Array.isArray(cand) && cand.length >= 3 && cand.every((s) => typeof s === 'string' && /^[QWER]$/.test(s))) { skills = cand as string[]; break; }
  }
  let vs: OpggBuild['vs'] = null;
  if (laneOpponentId !== null) {
    for (const [k, v] of walk(root)) {
      if (!/counter/i.test(k) || !isObj(v) || v.champion_id !== laneOpponentId) continue;
      let wr = Number(v.my_win_rate ?? v.win_rate ?? (games(v) ? Number(v.win ?? 0) / games(v) : NaN));
      if (wr > 1) wr /= 100;
      if (Number.isFinite(wr)) { vs = { winRate: wr, games: games(v) }; break; }
    }
  }
  const dt = isObj(root) ? String(root.damage_type ?? '').toUpperCase() : '';
  return {
    damageType: dt === 'AD' || dt === 'AP' || dt === 'BOTH' ? dt : null,
    starter: find(/start/i),
    boots: find(/boot/i),
    core: find(/core/i),
    extra: find(/(fourth|fifth|sixth|last|situational)_?items?/i),
    skills,
    vs,
  };
}

// ---------------- client ----------------

export interface OpggSource {
  /** null when OP.GG is unreachable or doesn't know the champion / role. */
  build(championName: string, position: string, laneOpponentId: number | null): Promise<OpggBuild | null>;
}

export class OpggClient implements OpggSource {
  private session: string | null = null;
  private nextId = 1;
  private readonly cache = new Map<string, { at: number; payload: unknown | null }>();
  /** OP.GG rank bracket: gold_plus, emerald_plus, diamond_plus or all. */
  tier = 'emerald_plus';

  constructor(private readonly o: { fetch?: typeof fetch; log?: (m: string) => void; now?: () => number } = {}) {}

  private get f() { return this.o.fetch ?? fetch; }
  private get now() { return (this.o.now ?? Date.now)(); }

  private async post(body: object): Promise<{ res: Response; json: unknown }> {
    const res = await this.f(ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...(this.session ? { 'mcp-session-id': this.session } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    if (res.status === 202 || !('id' in body)) return { res, json: null };
    const text = await res.text();
    const type = res.headers.get('content-type') ?? '';
    let json: unknown = null;
    if (type.includes('text/event-stream')) {
      // the answer is the data: line carrying our request id
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        try {
          const m = JSON.parse(line.slice(5).trim()) as { id?: unknown };
          if (m.id === (body as { id: number }).id) { json = m; break; }
        } catch { /* keep looking */ }
      }
    } else if (text) json = JSON.parse(text) as unknown;
    return { res, json };
  }

  private async rpc(method: string, params: object): Promise<unknown> {
    const { res, json } = await this.post({ jsonrpc: '2.0', id: this.nextId++, method, params });
    if (!res.ok) throw new Error(`OP.GG ${method}: HTTP ${res.status}`);
    const m = json as { result?: unknown; error?: { message?: string } } | null;
    if (!m) throw new Error(`OP.GG ${method}: no reply`);
    if (m.error) throw new Error(`OP.GG ${method}: ${m.error.message ?? 'error'}`);
    return m.result;
  }

  private async connect(): Promise<void> {
    if (this.session) return;
    await this.rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'zeke', version: '1.0' } });
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  private async call(name: string, args: object): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.connect();
        const r = await this.rpc('tools/call', { name, arguments: args }) as { isError?: boolean };
        if (r?.isError) throw new Error(`OP.GG ${name} failed: ${JSON.stringify(r).slice(0, 200)}`);
        return toolPayload(r);
      } catch (e) {
        // sessions expire: start a new one once
        if (attempt === 0 && this.session) { this.session = null; continue; }
        throw e;
      }
    }
  }

  /** Raw champion analysis (cached). */
  async analysis(championName: string, position: string): Promise<unknown | null> {
    const key = `${opggChampionKey(championName)}:${position}:${this.tier}`;
    const hit = this.cache.get(key);
    if (hit && this.now - hit.at < (hit.payload ? CACHE_MS : FAIL_CACHE_MS)) return hit.payload;
    let payload: unknown | null = null;
    try {
      payload = await this.call('lol_get_champion_analysis', {
        game_mode: 'ranked',
        champion: opggChampionKey(championName),
        position,
        tier: this.tier,
        lang: 'en_US',
        // empty = the whole analysis; field filters don't reach the nested build lists
        desired_output_fields: [],
      });
    } catch (e) {
      this.o.log?.(`opgg: ${championName} ${position}: ${(e as Error).message}`);
    }
    if (this.cache.size > 300) this.cache.clear();
    this.cache.set(key, { at: this.now, payload });
    return payload;
  }

  async build(championName: string, position: string, laneOpponentId: number | null): Promise<OpggBuild | null> {
    const payload = await this.analysis(championName, position);
    if (!payload) return null;
    const b = parseBuild(payload, laneOpponentId);
    if (!b.core.length && !b.boots.length) {
      // shape changed or unknown: log what we got once so it can be fixed
      const keys = [...new Set([...walk(payload)].map(([k]) => k).filter(Boolean))].slice(0, 60).join(',');
      this.o.log?.(`opgg: no build found for ${championName} ${position}; fields: ${keys}`);
    }
    return b;
  }
}
