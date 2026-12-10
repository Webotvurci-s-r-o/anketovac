// CLI `anketovac` nad REST API (stejný klient jako MCP). Lidský výstup česky, `--json` strojový.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import QRCode from 'qrcode';
import { AnketovacApiError, AnketovacClient } from '../mcp/client.ts';
import { resolveConnection } from '../mcp/connection.ts';
import { CASINO_OUTCOMES, GAME_ACTIONS, GAME_PRESET_IDS, ORDER_TYPES, TWIST_TYPES } from '../shared/schemas.ts';
import type { CasinoOutcome, GamePresetId, TwistType } from '../shared/schemas.ts';
import { PRESET_KEYS } from '../shared/config.ts';
import type { GameAction, OrderType } from '../shared/schemas.ts';
import { ORDER_DEFS } from '../shared/crew.ts';
import type { AdminGameState, GameStatus, PodiumStage } from '../shared/types.ts';

const HELP = `Anketovač — ovládání z příkazové řádky

Použití: anketovac <příkaz> [volby]

  serve                                   spustí server (jako npm start)
  info                                    adresy, verze, běžící hry
  public-url [<url|ip>|--clear]           adresa v QR kódu (bez argumentu: vypíše aktuální)
  tunnel                                  stav Cloudflare tunelu (veřejná adresa, spojení, restarty)

  quiz list                               seznam kvízů
  quiz show <id>                          detail kvízu
  quiz import <soubor.json> [--on-conflict rename|replace|error]
  quiz create <soubor.json>               vytvoří nový kvíz
  quiz update <id> <soubor.json>          přepíše existující kvíz
  quiz export <id> [--out soubor.json]
  quiz validate <soubor.json>             návratový kód 1 při chybách
  quiz delete <id>
  quiz duplicate <id> [--title "Název"]
  quiz question add <quizId> <otazka.json> [--position N]
  quiz question update <quizId> <questionId> <otazka.json>
  quiz question delete <quizId> <questionId>
  quiz question reorder <quizId> <id1,id2,…>

  game list                               seznam her
  game presets                            předvolby mechanik (classic, standard, party)
  game create --quiz <id> [--preset classic|standard|party] [--autopilot] [--config '{"introSec":0}']
                                          výchozí předvolba standard = kvíz + dělové koule + záchrana z prkna
  game state <id>                         stav hry
  game start|next|skip|pause|resume|lock|unlock|finish|restart <id>
  game wait <id> [--status reveal,podium] [--since N] [--min-players N] [--timeout 25]
  game players <id>
  game kick <id> <playerId> [<playerId> …]  vyhodí hráče (nevratné; víc id = hromadně)
  game rename <id> <playerId> [--name N] [--emoji E] [--color #RRGGBB]
  game leaderboard <id>
  game results <id> [--csv] [--out soubor]
  game bots <id> --count N [--accuracy 0.7] [--reaction-min 1500] [--reaction-max 12000]
  game remove-bots <id> [--count N]
  game join-info <id> [--no-qr]
  game rejoin-link <id> <playerId> [--no-qr]  jednorázový odkaz/QR pro návrat hráče (body zůstanou)
  game events-ticket <id>                 krátkodobý ticket pro SSE stream (?ticket=…, bez admin tokenu v URL)
  game delete <id>
  game sabotage <id> <střelec> [--target <playerId>] [--effect fog|shuffle|ink]
                                          vystřelí dělovou kouli za hráče / bota (musí mít náboj)
  game grant <id> <playerId> [--count N]  přidá hráči náboj na sabotáž
  game features <id> [--sabotage on|off] [--punishment on|off] [--orders on|off] [--powerups on|off] [--decree on|off]
                [--casino on|off] [--twists on|off]
                                          zapne / vypne mechaniky za běhu (sabotáže, trest, rozkaz, power-upy, výnos, kolo štěstí, zvraty)
  game casino <id> start|spin|cancel [--player <playerId>] [--outcome jackpot|coins|double_next|cannonball|shield|shark]
                                          kolo štěstí: spustit (ve scoreboardu), roztočit za hráče, zrušit
  game twist <id> trigger|cancel [--type gold_rain|reverse_helm|bottle|mutiny|treasure_map|lightning|fog_all|ghost]
                                          zvrat „Bouře na obzoru!“ na příští otázku: vyvolat (bez --type los), zrušit
  game teams <id> [--mode vote|teams|solo] [--teams 0-4] [--reshuffle]
                                          posádky: režim, počet (0 = auto), znovu rozdělit (jen lobby / pravidla)
  game order <id> offer|choose|cancel [--order double_points|kraken|fog|bonanza|shield]
                                          kapitánský rozkaz: nabídnout lídrovi, vybrat za něj (bez --order los), zrušit
  game powerup <id> <playerId> shield|mirror
                                          dá hráči power-up (štít / zrcadlo)
  game punish <id> start|start-vote|reroll|skip|end-vote
                                          trest pro posledního: spustit, přelosovat úkol, přeskočit, ukončit hlasování
  announce <id> "text" [--duration 6] [--target screen|players|all] [--style info|hype]
  announce-clear <id>                     vyprázdní frontu hlášení (i to zobrazené)
  decree [--clear]                        výnos Krále moří čekající na příští hru (--clear ho zahodí)

Globální volby: --json (strojový výstup), --url <adresa>, --token <admin token>, --help
Adresa a token: --url/--token, env ANKETOVAC_URL / ANKETOVAC_TOKEN, jinak .env v repu a http://localhost:3000.
<id> hry může být ID (g_…) i 6místný kód; <id> kvízu ID i slug.`;

const PARSE_OPTIONS = {
  allowPositionals: true,
  options: {
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
    url: { type: 'string' },
    token: { type: 'string' },
    quiz: { type: 'string' },
    autopilot: { type: 'boolean' },
    config: { type: 'string' },
    count: { type: 'string' },
    accuracy: { type: 'string' },
    'reaction-min': { type: 'string' },
    'reaction-max': { type: 'string' },
    csv: { type: 'boolean' },
    out: { type: 'string' },
    title: { type: 'string' },
    name: { type: 'string' },
    emoji: { type: 'string' },
    color: { type: 'string' },
    status: { type: 'string' },
    since: { type: 'string' },
    timeout: { type: 'string' },
    duration: { type: 'string' },
    target: { type: 'string' },
    style: { type: 'string' },
    'on-conflict': { type: 'string' },
    position: { type: 'string' },
    'no-qr': { type: 'boolean' },
    clear: { type: 'boolean' },
    'min-players': { type: 'string' },
    effect: { type: 'string' },
    sabotage: { type: 'string' },
    punishment: { type: 'string' },
    orders: { type: 'string' },
    powerups: { type: 'string' },
    decree: { type: 'string' },
    mode: { type: 'string' },
    teams: { type: 'string' },
    reshuffle: { type: 'boolean' },
    order: { type: 'string' },
    casino: { type: 'string' },
    twists: { type: 'string' },
    outcome: { type: 'string' },
    type: { type: 'string' },
    player: { type: 'string' },
    preset: { type: 'string' },
  },
} as const;


/** `parseArgs` mimo hlavní try/catch: neznámá volba nebo chybějící hodnota končí kódem 64 s českou hláškou. */
function parseCommandLine(): ReturnType<typeof parseArgs<typeof PARSE_OPTIONS>> {
  try {
    return parseArgs({ ...PARSE_OPTIONS, args: process.argv.slice(2) });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    const quoted = /'([^']+)'/.exec(e.message ?? '')?.[1];
    let message: string;
    if (e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') message = `Neznámá volba ${quoted ? `„${quoted}“` : ''}.`;
    else if (e.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') message = `Volba ${quoted ? `„${quoted}“` : ''} potřebuje hodnotu (nebo je zadaná špatně).`;
    else message = `Špatné volby příkazu: ${e.message ?? String(err)}`;
    console.error(`${message.replace(/\s+\./, '.')} Nápověda: anketovac --help`);
    process.exit(64);
  }
}

const { values, positionals } = parseCommandLine();

class UsageError extends Error {}

const json = values.json === true;
const out = (data: unknown, human: () => string): void => {
  console.log(json ? JSON.stringify(data, null, 2) : human());
};
const num = (v: string | undefined, label: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new UsageError(`Volba ${label} musí být číslo.`);
  return n;
};
const need = (v: string | undefined, what: string): string => {
  if (!v) throw new UsageError(`Chybí ${what}. Nápověda: anketovac --help`);
  return v;
};
const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new UsageError(`Soubor ${file} se nepodařilo přečíst jako JSON: ${(err as Error).message}`);
  }
};

function table(rows: string[][], header: string[]): string {
  const all = [header, ...rows];
  const widths = header.map((_, i) => Math.max(...all.map((r) => [...(r[i] ?? '')].length)));
  return all.map((r) => r.map((c, i) => c + ' '.repeat(widths[i]! - [...c].length)).join('  ').trimEnd()).join('\n');
}

const STATUS_CS: Record<GameStatus, string> = {
  lobby: 'lobby',
  rules: 'pravidla plavby',
  question_intro: 'úvod otázky',
  answering: 'odpovídání',
  reveal: 'vyhodnocení',
  scoreboard: 'skóre',
  punishment: 'trest pro posledního',
  podium: 'stupně vítězů',
  finished: 'konec',
};

const PODIUM_STAGE_CS: Record<PodiumStage, string> = { stands: 'stupně vítězů', table: 'celková tabulka', awards: 'ocenění posádky', final: 'konec' };

function describeGame(s: AdminGameState): string {
  const lines = [
    `Hra ${s.code} (${s.id}) — kvíz „${s.quiz.title}“`,
    `Stav: ${STATUS_CS[s.status]}${s.paused ? ' (POZASTAVENO)' : ''}${s.locked ? ', zamčeno' : ''}${s.autopilot ? ', autopilot' : ''}`,
    `Otázka: ${s.questionIndex >= 0 ? `${s.questionIndex + 1}/${s.questionCount}` : `— (celkem ${s.questionCount})`}${s.question ? ` — ${s.question.text}` : ''}`,
    `Hráčů: ${s.playerCount}${s.status === 'answering' ? `, odpovědělo ${s.answeredCount}` : ''}`,
    `Povolené akce: ${s.allowedActions.join(', ') || '—'}`,
  ];
  if (s.punishmentDue) lines.push('Další krok: trest pro posledního');
  if (s.rules) {
    const card = s.rules.cards[s.rules.index];
    if (card) lines.push(`Pravidla ${s.rules.index + 1}/${s.rules.cards.length}: ${card.icon} ${card.title} — ${card.lead}`);
  }
  if (s.podium) {
    lines.push(`Konec hry, fáze: ${PODIUM_STAGE_CS[s.podium.stage]}`);
    for (const a of s.podium.awards) lines.push(`  🏅 ${a.title}: ${a.emoji} ${a.playerName}`);
  }
  if (s.punishment) {
    const p = s.punishment;
    lines.push(`Trest: ${p.player.emoji} ${p.player.name} — „${p.task}“`);
    lines.push(p.phase === 'reading' ? '  Čte se úkol (pak hlasování)' : p.phase === 'voting' ? `  Hlasuje se: ✅ ${p.yes} / ❌ ${p.no} z ${p.voterCount}` : `  Výsledek: ${p.passed ? `splnil, +${p.bonus} b.` : 'nesplnil'}`);
  }
  if (s.casino) lines.push(`🎡 Kolo štěstí: ${s.casino.player.emoji} ${s.casino.player.name} — ${s.casino.phase === 'result' ? s.casino.text : 'čeká na roztočení'}`);
  if (s.twist) lines.push(`🌩️ Zvrat ${s.twist.icon} ${s.twist.title} (otázka ${s.twist.forQuestionIndex + 1}): ${s.twist.text}`);
  for (const shot of s.sabotageShots) lines.push(`💣 ${shot.shooter.name} → ${shot.target.name} (${shot.effect}${shot.outcome !== 'hit' ? `, ${shot.outcome === 'blocked' ? 'štít' : 'zrcadlo'}` : ''})`);
  const t = s.teams;
  if (t.resolved === null && t.mode === 'vote' && s.status === 'lobby') lines.push(`Hlasování o posádkách: ⚓ ${t.vote.teams} : ${t.vote.solo} 🦜 (hlasovalo ${t.vote.teams + t.vote.solo} z ${t.vote.voters})`);
  if (t.resolved === 'teams') {
    lines.push('Posádky:');
    for (const team of t.standings) lines.push(`  ${team.rank}. ${team.emoji} ${team.name} — ${team.points} b. (průměr, ${team.memberCount} členů: ${team.members.map((m) => m.name).join(', ')})`);
  } else if (t.resolved === 'solo') lines.push(`Režim: každý sám${t.note ? ` (${t.note})` : ''}`);
  const o = s.captainOrder;
  if (o) {
    lines.push(
      o.phase === 'choosing'
        ? `👑 Kapitánský rozkaz: vybírá ${o.chooser.name} z ${o.options.map((x) => ORDER_DEFS[x].title).join(' / ')}`
        : `👑 ${o.source === 'king' ? 'Královský výnos' : 'Kapitánský rozkaz'} na otázku ${o.forQuestionIndex + 1}: ${o.choice ? ORDER_DEFS[o.choice].title : '—'} (${o.chooser.name})`,
    );
  }
  if (s.king) lines.push(`🏴‍☠️ Král moří: ${s.king.emoji} ${s.king.name}${s.king.decree ? ` — výnos pro příští hru: ${ORDER_DEFS[s.king.decree].title}` : ''}`);
  const armed = s.players.filter((p) => p.powerup);
  if (armed.length) lines.push(`Power-upy: ${armed.map((p) => `${p.name} ${p.powerup === 'shield' ? '🛡️' : '🪞'}`).join(', ')}`);
  if (s.leaderboard?.length) {
    lines.push('', 'Pořadí:');
    for (const e of s.leaderboard.slice(0, 5)) lines.push(`  ${e.rank}. ${e.emoji} ${e.name} — ${e.points} b.`);
  }
  return lines.join('\n');
}

async function gameCommand(c: AnketovacClient, sub: string, args: string[]): Promise<number> {
  const id = args[0];
  if ((GAME_ACTIONS as readonly string[]).includes(sub)) {
    const s = await c.act(need(id, 'id nebo kód hry'), sub as GameAction);
    out(s, () => `Akce „${sub}“ provedena${s.transition ? ` (${s.transition.from} → ${s.transition.to})` : ''}.\n${describeGame(s)}`);
    return 0;
  }
  switch (sub) {
    case 'list': {
      const { games } = await c.listGames();
      out(games, () => (games.length ? table(games.map((g) => [g.code, g.id, STATUS_CS[g.status], String(g.playerCount), `${Math.max(g.questionIndex + 1, 0)}/${g.questionCount}`, g.quizTitle]), ['KÓD', 'ID', 'STAV', 'HRÁČŮ', 'OTÁZKA', 'KVÍZ']) : 'Žádné hry.'));
      return 0;
    }
    case 'presets': {
      const r = await c.listPresets();
      out(r, () =>
        r.presets
          .map((p) => {
            const on = PRESET_KEYS.filter((k) => k !== 'teamMode' && p.config[k] === true);
            return `${p.label} (${p.id})${p.id === r.default ? ' — výchozí' : ''}\n  ${p.description}\n  zapnuto: ${on.length ? on.join(', ') : 'nic navíc'}; posádky: ${p.config.teamMode}`;
          })
          .join('\n'),
      );
      return 0;
    }
    case 'create': {
      const quiz = need(values.quiz, '--quiz <id|slug>');
      let config: Record<string, unknown> | undefined;
      try {
        config = values.config ? (JSON.parse(values.config) as Record<string, unknown>) : undefined;
      } catch (err) {
        throw new UsageError(`Volba --config musí být platný JSON, např. '{"introSec":0}': ${(err as Error).message}`);
      }
      const preset = values.preset;
      if (preset !== undefined && !(GAME_PRESET_IDS as readonly string[]).includes(preset)) throw new UsageError(`Volba --preset musí být jedna z: ${GAME_PRESET_IDS.join(', ')}.`);
      const s = await c.createGame({
        quizId: quiz,
        ...(values.autopilot ? { autopilot: true } : {}),
        ...(preset ? { preset: preset as GamePresetId } : {}),
        ...(config ? { config } : {}),
      });
      out(s, () => `Hra založena. Kód pro připojení: ${s.code}\nID: ${s.id}\n${describeGame(s)}`);
      return 0;
    }
    case 'state': {
      const s = await c.getGame(need(id, 'id nebo kód hry'));
      out(s, () => describeGame(s));
      return 0;
    }
    case 'wait': {
      const status = values.status ? (values.status.split(',').map((x) => x.trim()) as GameStatus[]) : undefined;
      const r = await c.wait(need(id, 'id nebo kód hry'), {
        ...(status ? { status } : {}),
        ...(values.since !== undefined ? { sinceSeq: num(values.since, '--since')! } : {}),
        ...(values['min-players'] !== undefined ? { minPlayers: num(values['min-players'], '--min-players')! } : {}),
        timeoutSec: num(values.timeout, '--timeout') ?? 25,
      });
      out(r, () => `${r.timedOut ? 'Vypršel čas čekání.' : 'Podmínka splněna.'}\n${describeGame(r.state)}`);
      return r.timedOut ? 2 : 0;
    }
    case 'players': {
      const { players } = await c.listPlayers(need(id, 'id nebo kód hry'));
      out(players, () =>
        players.length
          ? table(players.map((p) => [String(p.rank), `${p.emoji} ${p.name}`, String(p.points), String(p.streak), p.isBot ? 'bot' : p.connected ? 'online' : 'offline', p.id]), ['#', 'HRÁČ', 'BODY', 'SÉRIE', 'TYP', 'ID'])
          : 'Ve hře nejsou žádní hráči.',
      );
      return 0;
    }
    case 'kick': {
      const gid = need(id, 'id nebo kód hry');
      const pids = args.slice(1);
      if (pids.length === 0) throw new UsageError('Chybí id hráče. Použití: anketovac game kick <id> <playerId> [<playerId> …]');
      if (pids.length === 1) {
        const r = await c.kickPlayer(gid, pids[0] as string);
        out(r, () => `Hráč vyhozen, zbývá ${r.playerCount}.`);
      } else {
        const r = await c.kickPlayers(gid, pids);
        out(r, () => `Vyhozeno hráčů: ${r.removed}, zbývá ${r.playerCount}.`);
      }
      return 0;
    }
    case 'rename': {
      const p = await c.updatePlayer(need(id, 'id nebo kód hry'), need(args[1], 'id hráče'), {
        ...(values.name ? { name: values.name } : {}),
        ...(values.emoji ? { emoji: values.emoji } : {}),
        ...(values.color ? { color: values.color } : {}),
      });
      out(p, () => `Hráč je teď ${p.emoji} ${p.name}.`);
      return 0;
    }
    case 'leaderboard': {
      const r = await c.leaderboard(need(id, 'id nebo kód hry'));
      out(r, () => (r.leaderboard.length ? table(r.leaderboard.map((e) => [String(e.rank), `${e.emoji} ${e.name}`, String(e.points), String(e.correctCount), e.rankChange > 0 ? `+${e.rankChange}` : String(e.rankChange)]), ['#', 'HRÁČ', 'BODY', 'SPRÁVNĚ', 'POSUN']) : 'Pořadí je zatím prázdné.'));
      return 0;
    }
    case 'results': {
      const gid = need(id, 'id nebo kód hry');
      if (values.csv) {
        const csv = await c.resultsCsv(gid);
        if (values.out) {
          writeFileSync(values.out, csv);
          console.error(`CSV uloženo do ${values.out}`);
        } else process.stdout.write(csv);
        return 0;
      }
      const r = (await c.results(gid)) as { leaderboard?: Array<{ rank: number; emoji: string; name: string; points: number; correctCount: number }>; awards?: Array<{ title?: string; type?: string; playerName?: string; name?: string }> };
      if (values.out) writeFileSync(values.out, JSON.stringify(r, null, 2));
      out(r, () => {
        const lb = r.leaderboard ?? [];
        const parts = [lb.length ? table(lb.map((e) => [String(e.rank), `${e.emoji} ${e.name}`, String(e.points), String(e.correctCount)]), ['#', 'HRÁČ', 'BODY', 'SPRÁVNĚ']) : 'Zatím žádné výsledky.'];
        if (r.awards?.length) parts.push('', 'Ocenění:', ...r.awards.map((a) => `  ${a.title ?? a.type}: ${a.playerName ?? a.name ?? ''}`));
        return parts.join('\n');
      });
      return 0;
    }
    case 'bots': {
      const r = await c.addBots(need(id, 'id nebo kód hry'), {
        count: num(need(values.count, '--count N'), '--count')!,
        ...(values.accuracy !== undefined ? { accuracy: num(values.accuracy, '--accuracy')! } : {}),
        ...(values['reaction-min'] !== undefined ? { reactionMinMs: num(values['reaction-min'], '--reaction-min')! } : {}),
        ...(values['reaction-max'] !== undefined ? { reactionMaxMs: num(values['reaction-max'], '--reaction-max')! } : {}),
      });
      out(r, () => `Přidáno ${r.added.length} botů, ve hře je ${r.playerCount} hráčů.`);
      return 0;
    }
    case 'remove-bots': {
      const r = await c.removeBots(need(id, 'id nebo kód hry'), num(values.count, '--count'));
      out(r, () => `Odebráno botů: ${r.removed}, zbývá ${r.playerCount} hráčů.`);
      return 0;
    }
    case 'events-ticket': {
      const t = await c.eventsTicket(need(id, 'id nebo kód hry'));
      out(t, () => `SSE: ${t.url}\nPlatí do: ${new Date(t.expiresAt).toLocaleTimeString('cs-CZ')}`);
      return 0;
    }
    case 'rejoin-link': {
      const link = await c.rejoinLink(need(id, 'id nebo kód hry'), need(args[1], 'id hráče'));
      const qr = json || values['no-qr'] ? '' : await QRCode.toString(link.url, { type: 'terminal', small: true });
      const { qrSvg: _s, qrPng: _p, ...rest } = link;
      out(json ? link : rest, () => `${qr}\nOdkaz pro návrat (${link.name}): ${link.url}\nPlatí do:   ${new Date(link.expiresAt).toLocaleTimeString('cs-CZ')} (jen jednou)`);
      return 0;
    }
    case 'join-info': {
      const j = await c.joinInfo(need(id, 'id nebo kód hry'));
      const qr = json || values['no-qr'] ? '' : await QRCode.toString(j.url, { type: 'terminal', small: true });
      const { qrSvg: _s, qrPng: _p, ...rest } = j;
      out(json ? j : rest, () => `${qr}\nOdkaz pro hráče: ${j.url}\nKód hry:        ${j.code}\nPlátno:         ${j.screenUrl}`);
      return 0;
    }
    case 'sabotage': {
      const effect = values.effect;
      if (effect !== undefined && !['fog', 'shuffle', 'ink'].includes(effect)) throw new UsageError('Volba --effect musí být fog, shuffle nebo ink.');
      const r = await c.fireSabotageAs(need(id, 'id nebo kód hry'), {
        shooterId: need(args[1], 'id střelce'),
        ...(values.target ? { targetId: values.target } : {}),
        ...(effect ? { effect: effect as 'fog' | 'shuffle' | 'ink' } : {}),
      });
      out(r, () => `💣 ${r.shot.shooter.name} pálí na ${r.shot.target.name} (${r.shot.effect}), zasáhne otázku ${r.shot.questionIndex + 1}. Zbývá nábojů: ${r.chargesLeft}.`);
      return 0;
    }
    case 'grant': {
      const r = await c.grantSabotage(need(id, 'id nebo kód hry'), need(args[1], 'id hráče'), num(values.count, '--count'));
      out(r, () => `Hráč ${r.playerId} má nábojů: ${r.charges}.`);
      return 0;
    }
    case 'features': {
      const onOff = (v: string | undefined, label: string): boolean | undefined => {
        if (v === undefined) return undefined;
        if (v === 'on') return true;
        if (v === 'off') return false;
        throw new UsageError(`Volba ${label} je on nebo off.`);
      };
      const flags = {
        sabotageEnabled: onOff(values.sabotage, '--sabotage'),
        punishmentEnabled: onOff(values.punishment, '--punishment'),
        ordersEnabled: onOff(values.orders, '--orders'),
        powerupsEnabled: onOff(values.powerups, '--powerups'),
        kingDecreeEnabled: onOff(values.decree, '--decree'),
        casinoEnabled: onOff(values.casino, '--casino'),
        twistsEnabled: onOff(values.twists, '--twists'),
      };
      const r = await c.setFeatures(need(id, 'id nebo kód hry'), Object.fromEntries(Object.entries(flags).filter(([, v]) => v !== undefined)));
      const yn = (v: boolean): string => (v ? 'zapnuto' : 'vypnuto');
      out(r, () => `Sabotáže: ${yn(r.sabotageEnabled)}, trest: ${yn(r.punishmentEnabled)}, kapitánský rozkaz: ${yn(r.ordersEnabled)}, power-upy: ${yn(r.powerupsEnabled)}, královský výnos: ${yn(r.kingDecreeEnabled)}, kolo štěstí: ${yn(r.casinoEnabled)}, zvraty: ${yn(r.twistsEnabled)}.`);
      return 0;
    }
    case 'teams': {
      const mode = values.mode;
      if (mode !== undefined && mode !== 'vote' && mode !== 'teams' && mode !== 'solo') throw new UsageError('Volba --mode je vote, teams nebo solo.');
      const teamCount = num(values.teams, '--teams');
      const r = await c.setTeams(need(id, 'id nebo kód hry'), {
        ...(mode ? { mode } : {}),
        ...(teamCount !== undefined ? { teamCount } : {}),
        ...(values.reshuffle ? { reshuffle: true } : {}),
      });
      out(r, () => {
        const t = r.teams;
        const head = `Režim: ${r.config.teamMode}, posádek: ${r.config.teamCount === 0 ? 'automaticky' : r.config.teamCount}. Rozhodnuto: ${t.resolved ?? 'ještě ne (při startu)'}.`;
        return [head, ...t.standings.map((team) => `  ${team.emoji} ${team.name}: ${team.members.map((m) => m.name).join(', ')}`)].join('\n');
      });
      return 0;
    }
    case 'order': {
      const command = args[1];
      if (command !== 'offer' && command !== 'choose' && command !== 'cancel') throw new UsageError('Použití: anketovac game order <id> offer|choose|cancel [--order kraken]');
      const order = values.order;
      if (order !== undefined && !(ORDER_TYPES as readonly string[]).includes(order)) throw new UsageError(`Volba --order je jedno z: ${ORDER_TYPES.join(', ')}.`);
      const s = await c.orderCommand(need(id, 'id nebo kód hry'), command, order as OrderType | undefined);
      out(s, () => describeGame(s));
      return 0;
    }
    case 'casino': {
      const command = args[1];
      if (command !== 'start' && command !== 'spin' && command !== 'cancel') throw new UsageError('Použití: anketovac game casino <id> start|spin|cancel [--player id] [--outcome jackpot]');
      const outcome = values.outcome;
      if (outcome !== undefined && !(CASINO_OUTCOMES as readonly string[]).includes(outcome)) throw new UsageError(`Volba --outcome je jedno z: ${CASINO_OUTCOMES.join(', ')}.`);
      const s = await c.casinoCommand(need(id, 'id nebo kód hry'), command, { ...(values.player ? { playerId: values.player } : {}), ...(outcome ? { outcome: outcome as CasinoOutcome } : {}) });
      out(s, () => describeGame(s));
      return 0;
    }
    case 'twist': {
      const command = args[1];
      if (command !== 'trigger' && command !== 'cancel') throw new UsageError('Použití: anketovac game twist <id> trigger|cancel [--type gold_rain]');
      const type = values.type;
      if (type !== undefined && !(TWIST_TYPES as readonly string[]).includes(type)) throw new UsageError(`Volba --type je jedno z: ${TWIST_TYPES.join(', ')}.`);
      const s = await c.twistCommand(need(id, 'id nebo kód hry'), command, type as TwistType | undefined);
      out(s, () => describeGame(s));
      return 0;
    }
    case 'powerup': {
      const type = args[2];
      if (type !== 'shield' && type !== 'mirror') throw new UsageError('Použití: anketovac game powerup <id> <playerId> shield|mirror');
      const r = await c.grantPowerup(need(id, 'id nebo kód hry'), need(args[1], 'id hráče'), type);
      out(r, () => `Hráč ${r.playerId} má ${r.powerup === 'shield' ? 'štít 🛡️' : 'zrcadlo 🪞'}.`);
      return 0;
    }
    case 'punish': {
      const command = args[1];
      if (command !== 'start' && command !== 'start-vote' && command !== 'reroll' && command !== 'skip' && command !== 'end-vote') {
        throw new UsageError('Použití: anketovac game punish <id> start|start-vote|reroll|skip|end-vote');

      }
      const s = await c.punishment(need(id, 'id nebo kód hry'), command);
      out(s, () => describeGame(s));
      return 0;
    }
    case 'delete': {
      const r = await c.deleteGame(need(id, 'id nebo kód hry'));
      out(r, () => `Hra ${r.id} smazána.`);
      return 0;
    }
    default:
      throw new UsageError(`Neznámý příkaz „game ${sub}“. Nápověda: anketovac --help`);
  }
}

async function quizCommand(c: AnketovacClient, sub: string, args: string[]): Promise<number> {
  const id = args[0];
  switch (sub) {
    case 'list': {
      const { quizzes } = await c.listQuizzes();
      out(quizzes, () => (quizzes.length ? table(quizzes.map((q) => [q.slug, q.id, String(q.questionCount), q.source === 'file' ? 'soubor' : 'API', q.title]), ['SLUG', 'ID', 'OTÁZEK', 'ZDROJ', 'NÁZEV']) : 'Žádné kvízy.'));
      return 0;
    }
    case 'show': {
      const q = await c.getQuiz(need(id, 'id nebo slug kvízu'));
      out(q, () => {
        const lines = [`${q.title} (${q.slug}, ${q.id}) — ${q.questions.length} otázek, zdroj: ${q.source === 'file' ? `soubor ${q.fileName}` : 'API'}`];
        if (q.description) lines.push(q.description);
        q.questions.forEach((qu, i) => {
          lines.push('', `${i + 1}. [${qu.type}] ${qu.text}  (${qu.id})`);
          if (qu.type === 'truefalse') lines.push(`   správně: ${qu.correct ? 'Pravda' : 'Nepravda'}`);
          else if (qu.type === 'order') {
            if (qu.orderLabels) lines.push(`   osa: ${qu.orderLabels.first} → ${qu.orderLabels.last}`);
            qu.items.forEach((it, j) => lines.push(`   ${j + 1}. ${it.text}`));
          } else qu.answers.forEach((a, j) => lines.push(`   ${String.fromCharCode(65 + j)}) ${a.text}${'correct' in a && a.correct ? '  ✓' : ''}`));
        });
        return lines.join('\n');
      });
      return 0;
    }
    case 'import': {
      const r = await c.importQuiz(readJson(need(id, 'soubor.json')), values['on-conflict'] as 'rename' | 'replace' | 'error' | undefined);
      out(r, () => `Kvíz „${r.quiz.title}“ ${r.replaced ? 'přepsán' : 'naimportován'} (id ${r.quiz.id}, slug ${r.quiz.slug}), otázek ${r.quiz.questions.length}.`);
      return 0;
    }
    case 'create': {
      const q = await c.createQuiz(readJson(need(id, 'soubor.json')) as never);
      out(q, () => `Kvíz „${q.title}“ vytvořen (id ${q.id}, slug ${q.slug}), otázek ${q.questions.length}.`);
      return 0;
    }
    case 'update': {
      const q = await c.replaceQuiz(need(id, 'id kvízu'), readJson(need(args[1], 'soubor.json')) as never);
      out(q, () => `Kvíz „${q.title}“ přepsán (id ${q.id}, slug ${q.slug}), otázek ${q.questions.length}.`);
      return 0;
    }
    case 'export': {
      const data = await c.exportQuiz(need(id, 'id nebo slug kvízu'));
      const text = JSON.stringify(data, null, 2);
      if (values.out) {
        writeFileSync(values.out, `${text}\n`);
        console.error(`Kvíz uložen do ${values.out}`);
      } else console.log(text);
      return 0;
    }
    case 'validate': {
      const r = await c.validateQuiz(readJson(need(id, 'soubor.json')));
      out(r, () => {
        const lines = [r.valid ? 'Kvíz je v pořádku.' : `Kvíz je neplatný (chyb: ${r.errors.length}).`];
        for (const e of r.errors) lines.push(`  chyba    ${e.path}: ${e.message}`);
        for (const w of r.warnings) lines.push(`  varování ${w.path}: ${w.message}`);
        return lines.join('\n');
      });
      return r.valid ? 0 : 1;
    }
    case 'delete': {
      const r = await c.deleteQuiz(need(id, 'id nebo slug kvízu'));
      out(r, () => `Kvíz ${r.id} smazán.`);
      return 0;
    }
    case 'duplicate': {
      const q = await c.duplicateQuiz(need(id, 'id nebo slug kvízu'), values.title);
      out(q, () => `Kopie vytvořena: „${q.title}“ (id ${q.id}, slug ${q.slug}).`);
      return 0;
    }
    case 'question':
      return questionCommand(c, args);
    default:
      throw new UsageError(`Neznámý příkaz „quiz ${sub}“. Nápověda: anketovac --help`);
  }
}

async function questionCommand(c: AnketovacClient, args: string[]): Promise<number> {
  const [sub, quizId, a, b] = args;
  const qz = need(quizId, 'id nebo slug kvízu');
  switch (sub) {
    case 'add': {
      const r = await c.addQuestion(qz, readJson(need(a, 'otazka.json')) as never, num(values.position, '--position'));
      out(r, () => `Otázka přidána (id ${r.question.id}), kvíz má ${r.questionCount} otázek.`);
      return 0;
    }
    case 'update': {
      const r = await c.updateQuestion(qz, need(a, 'id otázky'), readJson(need(b, 'otazka.json')) as never);
      out(r, () => `Otázka ${r.question.id} přepsána.`);
      return 0;
    }
    case 'delete': {
      const r = await c.deleteQuestion(qz, need(a, 'id otázky'));
      out(r, () => `Otázka smazána, zbývá ${r.questionCount}.`);
      return 0;
    }
    case 'reorder': {
      const q = await c.reorderQuestions(qz, need(a, 'seznam id oddělený čárkami').split(',').map((x) => x.trim()));
      out(q, () => q.questions.map((qu, i) => `${i + 1}. ${qu.text} (${qu.id})`).join('\n'));
      return 0;
    }
    default:
      throw new UsageError(`Neznámý příkaz „quiz question ${sub ?? ''}“. Nápověda: anketovac --help`);
  }
}

async function main(): Promise<number> {
  const [cmd, ...rest] = positionals;
  if (values.help || !cmd || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  if (cmd === 'serve') {
    await import('../server/index.ts');
    return -1; // server běží, proces nekončí
  }
  const conn = resolveConnection({ url: values.url, token: values.token });
  const client = new AnketovacClient(conn);
  const [sub = '', ...args] = rest;
  switch (cmd) {
    case 'quiz':
      return quizCommand(client, sub, args);
    case 'game':
      return gameCommand(client, sub, args);
    case 'announce': {
      const text = need(args[0], 'text hlášení');
      const gid = need(sub, 'id nebo kód hry');
      const r = await client.announce(gid, {
        text,
        ...(values.duration !== undefined ? { durationSec: num(values.duration, '--duration')! } : {}),
        ...(values.target ? { target: values.target as 'screen' | 'players' | 'all' } : {}),
        ...(values.style ? { style: values.style as 'info' | 'hype' } : {}),
      });
      out(r, () => {
        const when = r.shownNow ? 'zobrazuje se hned' : r.willShow === 'after_question' ? 'zobrazí se až po skončení otázky' : 'zobrazí se po hlášeních před ním';
        return `Hlášení zařazeno (pozice ${r.position}, ve frontě ${r.queueLength}): ${when}.`;
      });
      return 0;
    }
    case 'decree': {
      if (values.clear) {
        const r = await client.clearKingDecree();
        out(r, () => (r.cleared ? 'Výnos zahozen, příští hra začne bez něj.' : 'Žádný výnos nečekal.'));
        return 0;
      }
      const r = await client.kingDecree();
      out(r, () =>
        r.pending
          ? `📜 Král moří ${r.pending.emoji} ${r.pending.kingName} nařídil pro příští hru: ${ORDER_DEFS[r.pending.decree].title} (platí na 1. otázku).`
          : 'Žádný královský výnos nečeká.',
      );
      return 0;
    }
    case 'announce-clear': {
      const r = await client.clearAnnouncements(need(sub, 'id nebo kód hry'));
      out(r, () => `Zrušeno hlášení: ${r.cleared}.`);
      return 0;
    }
    case 'info': {
      const i = await client.info();
      out(i, () =>
        [
          `Anketovač ${i.version} (Node ${i.node}), běží ${i.uptimeSec} s na portu ${i.port}`,
          `Veřejná adresa pro QR: ${i.publicUrl} (${i.publicUrlSource})`,
          'Adresy v síti:',
          ...(i.addresses as Array<{ url: string; name: string }>).map((a) => `  ${a.url} (${a.name})`),
          `Kvízů: ${i.quizCount}, běžících her: ${(i.games as unknown[]).length}`,
        ].join('\n'),
      );
      return 0;
    }
    case 'tunnel': {
      const t = await client.tunnelStatus();
      const STATE_CS: Record<string, string> = {
        off: 'vypnutý',
        starting: 'startuje',
        connected: 'připojený',
        restarting: 'restartuje se',
        unavailable: 'nedostupný',
        stopped: 'zastavený',
      };
      out(t, () =>
        [
          `Tunel: ${t.mode} — ${STATE_CS[t.state] ?? t.state}`,
          ...(t.url ? [`Veřejná adresa: ${t.url}`] : []),
          ...(t.mode !== 'off' ? [`Spojení s Cloudflare: ${t.connections}, restartů: ${t.restarts}`] : []),
          ...(t.message ? [t.message] : []),
        ].join('\n'),
      );
      return 0;
    }
    case 'public-url': {
      const target = sub || undefined;
      const i = target || values.clear ? await client.setPublicUrl(values.clear ? null : /^https?:\/\//.test(target!) ? { url: target! } : { address: target! }) : await client.info();
      out({ publicUrl: i.publicUrl, source: i.publicUrlSource }, () => `Veřejná adresa pro QR: ${i.publicUrl} (${i.publicUrlSource})`);
      return 0;
    }
    default:
      throw new UsageError(`Neznámý příkaz „${cmd}“. Nápověda: anketovac --help`);
  }
}

try {
  const code = await main();
  if (code >= 0) process.exitCode = code;
} catch (err) {
  if (err instanceof UsageError) {
    console.error(err.message);
    process.exitCode = 64;
  } else if (err instanceof AnketovacApiError) {
    if (json) console.error(JSON.stringify({ error: { code: err.code, message: err.message } }));
    else console.error(`Chyba ${err.code}: ${err.message}`);
    process.exitCode = 1;
  } else {
    console.error(`Chyba: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
