/**
 * $live → Build: a champion's usual build (OP.GG) plus swaps against the enemy team in this game.
 *
 * The enemy team is read from Data Dragon classes plus a few hand-kept champion lists (AP
 * champions outside the Mage class, healers, shields, hard CC, suppression). Each rule names
 * the champions it fired on, so the advice says why. Item names are plain text, so a patch that
 * renames an item only makes a hint read oddly; nothing breaks.
 */

/** Data Dragon ids of champions that deal magic damage but aren't tagged Mage first. */
const AP = new Set(['Akali', 'Ekko', 'Evelynn', 'Fizz', 'Diana', 'Kassadin', 'Katarina', 'Leblanc', 'Elise', 'Nidalee', 'Gwen', 'Sylas', 'Mordekaiser', 'Lillia', 'Rumble', 'Kennen', 'Teemo', 'Vladimir', 'Kayle', 'Gragas', 'Amumu', 'Zac', 'Maokai', 'Sejuani', 'Singed', 'Nunu', 'Volibear', 'Fiddlesticks', 'Shaco', 'Nautilus', 'Galio', 'Rammus', 'Malphite', 'Cho\'Gath', 'Chogath', 'Ornn', 'Skarner']);
/** Physical damage dealers even though the main tag says otherwise. */
const AD = new Set(['Jayce', 'Varus', 'Ezreal', 'Corki', 'Kalista', 'Pantheon', 'Senna']);
const HEAL = new Set(['Soraka', 'Aatrox', 'Vladimir', 'Sylas', 'DrMundo', 'Warwick', 'Yuumi', 'Sona', 'Nami', 'Fiddlesticks', 'Swain', 'Briar', 'Olaf', 'Illaoi', 'Volibear', 'Samira', 'Zac', 'Nidalee', 'Gwen', 'Trundle', 'Udyr', 'Fiora', 'Milio', 'Senna', 'Irelia', 'Kayn', 'Maokai', 'Sett', 'Renekton', 'Darius']);
const SHIELD = new Set(['Lulu', 'Janna', 'Karma', 'Seraphine', 'Yuumi', 'Milio', 'Orianna', 'Rakan', 'Ivern', 'Lux', 'Sett', 'Shen', 'Renata']);
const HARD_CC = new Set(['Leona', 'Nautilus', 'Amumu', 'Sejuani', 'Rell', 'Lissandra', 'Morgana', 'Ashe', 'TwistedFate', 'Lux', 'Maokai', 'Alistar', 'Thresh', 'Blitzcrank', 'Annie', 'Vi', 'Zyra', 'Rakan', 'Galio', 'Malphite', 'Ornn', 'Zac', 'JarvanIV', 'Nunu', 'Taric', 'Rammus', 'Cassiopeia', 'Veigar', 'Neeko', 'Poppy', 'Pyke']);
const SUPPRESS = new Set(['Malzahar', 'Skarner', 'Warwick', 'Urgot', 'Mordekaiser']);

export type Kind = 'ap' | 'ad' | 'tank' | 'enchanter';
export interface BuildChamp { id: string; name: string; tags: string[] }

export const damageOf = (c: BuildChamp): 'AD' | 'AP' | null => {
  if (AD.has(c.id)) return 'AD';
  if (AP.has(c.id)) return 'AP';
  const t = c.tags[0];
  if (t === 'Mage') return 'AP';
  if (t === 'Support') return c.tags.includes('Mage') ? 'AP' : null;
  if (t === 'Marksman' || t === 'Fighter' || t === 'Assassin') return 'AD';
  return null; // tanks: little damage either way
};

/** What you're building: from OP.GG's damage type when known, else your champion's class. */
export function kindOf(c: BuildChamp, opggDamage: 'AD' | 'AP' | 'BOTH' | null): Kind {
  const t = c.tags[0];
  if (t === 'Tank') return 'tank';
  if (t === 'Support' && !c.tags.includes('Marksman') && damageOf(c) !== 'AD') return HARD_CC.has(c.id) && !c.tags.includes('Mage') ? 'tank' : 'enchanter';
  const d = opggDamage === 'AD' || opggDamage === 'AP' ? opggDamage : damageOf(c);
  return d === 'AP' ? 'ap' : 'ad';
}

export interface EnemyProfile {
  ad: BuildChamp[];
  ap: BuildChamp[];
  tanks: BuildChamp[];
  assassins: BuildChamp[];
  marksmen: BuildChamp[];
  healers: BuildChamp[];
  shields: BuildChamp[];
  hardCc: BuildChamp[];
  suppress: BuildChamp[];
}

export function enemyProfile(enemies: BuildChamp[]): EnemyProfile {
  return {
    ad: enemies.filter((c) => damageOf(c) === 'AD'),
    ap: enemies.filter((c) => damageOf(c) === 'AP'),
    tanks: enemies.filter((c) => c.tags[0] === 'Tank'),
    assassins: enemies.filter((c) => c.tags[0] === 'Assassin'),
    marksmen: enemies.filter((c) => c.tags[0] === 'Marksman'),
    healers: enemies.filter((c) => HEAL.has(c.id)),
    shields: enemies.filter((c) => SHIELD.has(c.id)),
    hardCc: enemies.filter((c) => HARD_CC.has(c.id)),
    suppress: enemies.filter((c) => SUPPRESS.has(c.id)),
  };
}

export interface Swap { why: string; items: string }

const names = (cs: BuildChamp[]) => cs.map((c) => c.name).join(', ');

/**
 * Adjustments for this game, most important first. `adc` = you're the bot laner (some AD
 * items differ for marksmen and bruisers).
 */
export function swaps(kind: Kind, e: EnemyProfile, adc: boolean): Swap[] {
  const out: (Swap & { w: number })[] = [];
  const add = (w: number, why: string, items: string) => out.push({ w, why, items });

  if (e.healers.length >= 2 || (e.healers.length === 1 && ['Soraka', 'Aatrox', 'Vladimir', 'DrMundo', 'Yuumi', 'Warwick', 'Sylas'].includes(e.healers[0]!.id))) {
    const it = { ap: "Morellonomicon (Oblivion Orb early)", ad: adc ? "Mortal Reminder (Executioner's Calling early)" : "Chempunk Chainsword (Executioner's Calling early)", tank: 'Thornmail (Bramble Vest early)', enchanter: 'Oblivion Orb into Morellonomicon if you have gold to spare' }[kind];
    add(10 + e.healers.length, `Healing: ${names(e.healers)}`, `${it}`);
  }
  if (e.ad.length >= 3 && e.ad.length > e.ap.length) {
    const it = { ap: "Zhonya's Hourglass (Seeker's Armguard early)", ad: adc ? 'Guardian Angel or Randuin\'s Omen late' : "Death's Dance", tank: "Thornmail, Randuin's Omen, Frozen Heart", enchanter: "Knight's Vow on your carry" }[kind];
    add(8 + e.ad.length, `${e.ad.length} AD threats: ${names(e.ad)}`, `Plated Steelcaps · ${it}`);
  }
  if (e.ap.length >= 3 && e.ap.length > e.ad.length) {
    const it = { ap: "Banshee's Veil", ad: adc ? 'Wit\'s End or Maw of Malmortius' : 'Maw of Malmortius or Wit\'s End', tank: 'Force of Nature, Kaenic Rookern, Spirit Visage', enchanter: 'Locket of the Iron Solari' }[kind];
    add(8 + e.ap.length, `${e.ap.length} AP threats: ${names(e.ap)}`, `Mercury's Treads · ${it}`);
  }
  if (e.assassins.length >= 2 && kind !== 'tank') {
    const it = { ap: "Zhonya's Hourglass or Banshee's Veil as your 2nd item", ad: adc ? 'Guardian Angel 3rd, Shieldbow if it fits' : 'Edge of Night or Guardian Angel', enchanter: 'Locket of the Iron Solari, stay next to your carry', tank: '' }[kind];
    add(9, `Assassins: ${names(e.assassins)}`, it);
  }
  if (e.tanks.length >= 2 && (kind === 'ap' || kind === 'ad')) {
    const it = kind === 'ap' ? "Void Staff, Liandry's Torment" : adc ? "Lord Dominik's Regards, Blade of the Ruined King" : "Black Cleaver, Serylda's Grudge";
    add(8, `Tanks: ${names(e.tanks)}`, it);
  }
  if (e.suppress.length) {
    const it = { ap: "Banshee's Veil (QSS if they focus you)", ad: adc ? 'Mercurial Scimitar' : 'Quicksilver Sash', tank: "Mercury's Treads", enchanter: "Mikael's Blessing" }[kind];
    add(7, `Suppression: ${names(e.suppress)}`, it);
  } else if (e.hardCc.length >= 3) {
    const it = kind === 'enchanter' ? "Mikael's Blessing" : "Mercury's Treads";
    add(6, `Lots of hard CC: ${names(e.hardCc)}`, it);
  }
  if (e.shields.length >= 2 && kind === 'ad') add(5, `Shields: ${names(e.shields)}`, "Serpent's Fang");
  if (e.marksmen.length >= 2 && kind === 'tank') add(5, `Marksmen: ${names(e.marksmen)}`, "Randuin's Omen, Frozen Heart");

  return out.sort((a, b) => b.w - a.w).map(({ why, items }) => ({ why, items }));
}
