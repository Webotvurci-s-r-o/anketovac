// Generuje zvuky a hudbu hry přes ElevenLabs do assets/audio/*.mp3 (rozhodnutí 89).
// Použití: node scripts/generate-audio.ts [--force] [--only id1,id2] [--dry-run]
// Klíč se čte z prostředí (ELEVENLABS_API_KEY, jinak ELEVEN_LABS), nikdy se nevypisuje ani neukládá.
// Existující soubory se přeskočí (--force je přegeneruje). Hotové mp3 jsou součástí repa a buildu,
// za běhu hry není potřeba internet ani klíč.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'audio');
const API = 'https://api.elevenlabs.io/v1';

interface Sfx {
  kind: 'sfx';
  id: string;
  prompt: string;
  /** 0,5–30 s. */
  seconds: number;
  /** Jak moc se držet zadání (0–1). */
  influence?: number;
  loop?: boolean;
}
interface Music {
  kind: 'music';
  id: string;
  prompt: string;
  seconds: number;
}
/** Hlas hlasatele (text-to-speech); `arena` přidá dozvuk velké haly. */
interface Tts {
  kind: 'tts';
  id: string;
  text: string;
  seconds?: undefined;
  prompt?: undefined;
}
type Job = Sfx | Music | Tts;

/** Hlasatel: výrazný hlas „námořník“ z výchozí knihovny ElevenLabs (Fin, premade) + model v3 s audio tagy. */
const ANNOUNCER_VOICE = 'D38z5RcWu1voky8WS1ja';
const ANNOUNCER_MODEL = 'eleven_v3';
const tts = (id: string, text: string): Tts => ({ kind: 'tts', id, text });

const sfx = (id: string, prompt: string, seconds: number, influence = 0.6): Sfx => ({ kind: 'sfx', id, prompt, seconds, influence });

export const JOBS: Job[] = [
  // Příchod hráče a reakce (varianty, ať to není monotónní).
  sfx('join_1', 'Single cartoon bubble blop pop, short, funny, underwater cork pop', 0.8),
  sfx('join_2', 'Short cheerful rubber duck squeak with a tiny splash, cartoon', 0.8),
  sfx('join_3', 'A single seagull squawk, short and comical, one cry only', 1),
  sfx('reaction_1', 'Tiny cute bubble pop, soft and quick, cartoon water drop plop', 0.6),
  sfx('reaction_2', 'Short playful wooden boing, cartoon spring, light and funny', 0.7),
  // Odpočet.
  sfx('tick_1', 'Single dry wooden clock tick, one hit, short, no reverb', 0.5, 0.8),
  sfx('tick_2', 'Single dry wooden tock, one hit, slightly lower pitch, short, no reverb', 0.5, 0.8),
  sfx('tick_urgent_1', 'Single sharp high pitched ship bell ting, urgent, very short, one hit', 0.5, 0.8),
  sfx('tick_urgent_2', 'Single sharp metallic clock tick, high pitched, urgent, very short, one hit', 0.5, 0.8),
  // Odhalení, správně, přechody.
  sfx('bell_reveal', 'Large ship bell ringing two deep strokes, ding dong, resonant, nautical', 3.5, 0.7),
  sfx('correct', 'Short cheerful triumphant brass fanfare sting with a sparkle, game show correct answer', 1.6),
  sfx('whoosh', 'Ocean wave whoosh swoosh, a quick sea water sweep with foam, transition sound', 1.3),
  sfx('drumroll', 'Snare drum roll building up in tension, crescendo, ends with a cymbal hit', 3),
  sfx('fanfare', 'Triumphant pirate victory fanfare, trumpets and cheering crowd, celebratory, short', 4.5),
  sfx('strike', 'Bowling strike, ball hitting pins with a loud crash, then a pirate saying arrr', 2.5),
  sfx('start_horn', 'Deep ship horn blast, foghorn, departing a harbor, one long note', 2.5, 0.7),

  // Hlasatel (hlášky z lib/callouts.ts): česká pirátská hláška, klíčové slovo (DOUBLE, TURKEY…) anglicky. Varianty se losují.
  tts('voice_game_start_1', '[shouting] Zvedněte kotvy! Vyplouváme, ať žije chaos!'),
  tts('voice_game_start_2', '[excited] Všichni na palubu! Bitva o mořské zlato právě začíná!'),
  tts('voice_last_question_1', '[whispering] Poslední otázka... [shouting] Ať to stojí za to!'),
  tts('voice_last_question_2', '[shouting] Poslední kolo, námořníci! Všechno, nebo nic!'),
  tts('voice_first_blood_1', '[shouting] První úlovek! Kapitán si mne ruce!'),
  tts('voice_first_blood_2', '[excited] A je to tu! První zásah dnešní plavby!'),
  tts('voice_streak_2_1', '[shouting] DOUBLE! Dvě ryby na jeden háček!'),
  tts('voice_streak_2_2', '[excited] Double! Dvakrát za sebou, kdo to kdy viděl!'),
  tts('voice_streak_3_1', '[shouting] TURKEY! Třikrát v řadě! Kuchaři, nahoďte pánev!'),
  tts('voice_streak_3_2', '[excited] Turkey! Tři zásahy, jako když kanón zaplaví palubu!'),
  tts('voice_streak_4_1', '[shouting] HAMBONE! Čtyři v řadě! Cítím kouř z kuchyně!'),
  tts('voice_streak_5_1', '[screaming] FIVE-BAGGER! Pět v řadě! Tohle se bude vyprávět v každém přístavu!'),
  tts('voice_streak_6_1', '[screaming] NEZASTAVITELNÝ! Moře se třese a krakeni utíkají domů!'),
  tts('voice_streak_6_2', '[screaming] NEZASTAVITELNÝ! Tenhle pirát nemá brzdy, jen kormidlo!'),
  tts('voice_lightning_1', '[shouting] Blesk! Rychlejší než šplouchnutí delfína!'),
  tts('voice_lightning_2', '[excited] Cože?! To byla rána, ani jsem nestihl mrknout!'),
  tts('voice_flawless_1', '[shouting] Celá posádka! Nikdo nepotopen, všichni správně!'),
  tts('voice_flawless_2', '[excited] Všichni trefili! To je loď snů, žádná díra v trupu!'),
  tts('voice_wipeout_1', '[sad] Všichni pod vodou... [laughs] Glug, glug, glug!'),
  tts('voice_wipeout_2', '[laughs] Hahaha! Celá posádka na dně, ryby mají radost!'),
  tts('voice_comeback_1', '[shouting] COMEBACK! Ze dna rovnou na palubu!'),
  tts('voice_comeback_2', '[excited] Ten vstal z mrtvých! Kapitáne, pozor na záda!'),
  tts('voice_new_leader_1', '[shouting] Nový kapitán! Vlajka patří jemu!'),
  tts('voice_new_leader_2', '[excited] Převrat na palubě! Máme nového velitele!'),
  tts('voice_underdog_1', '[excited] Underdog útočí! Malá rybka, velké zuby!'),
  tts('voice_underdog_2', '[shouting] Z posledního místa do bitvy! Tomu se říká odvaha!'),
  // Verze 2: sabotáže, týmy, pravidla, trest (id viz src/web/lib/voices.ts).
  tts('voice_charge_earned_1', '[shouting] Má dělovou kouli! Schovejte se!'),
  tts('voice_charge_earned_2', '[excited] Někdo si právě nabil kanón! Pozor na hlavy!'),
  tts('voice_sabotage_hit_1', '[shouting] Přímý zásah!'),
  tts('voice_sabotage_hit_2', '[laughs] Hahaha! Přímý zásah, to bude bolet!'),
  tts('voice_shield_block_1', '[shouting] Odraženo! Štít drží!'),
  tts('voice_mirror_reflect_1', '[shouting] Zrcadlo! Koule letí zpátky!'),
  tts('voice_mirror_reflect_2', '[laughs] Ha! Zrcadlo! Kdo střílí, tomu se vrací!'),
  tts('voice_team_mode_1', '[shouting] Hrajeme v posádkách!'),
  tts('voice_solo_mode_1', '[shouting] Každý sám za sebe!'),
  tts('voice_team_lead_1', '[excited] Posádka se ujímá vedení!'),
  tts('voice_captain_order_1', '[shouting] Kapitán vydal rozkaz!'),
  tts('voice_double_points_1', '[screaming] Dvojnásobné body! Zlato teče proudem!'),
  tts('voice_double_points_2', '[shouting] Dvojitá výplata! Naplňte truhly!'),
  tts('voice_kraken_1', '[whispering] Něco se hýbe pod hladinou... [screaming] Kraken se probudil!'),
  tts('voice_winner_1', '[screaming] Máme nového krále moří!'),
  tts('voice_winner_2', '[shouting] Hurá! Nový král moří! Ať žije kapitán!'),
  tts('voice_rules_intro_1', '[shouting] Poslouchejte, suchozemské krysy! [excited] Tohle jsou pravidla plavby.'),
  tts('voice_punishment_start_1', '[shouting] Na prkno s ním!'),
  tts('voice_punishment_start_2', '[laughs] Hahaha! Na prkno s ním! Ryby už čekají!'),
  tts('voice_close_call_1', '[excited] To bylo o fous!'),
  tts('voice_close_call_2', '[shouting] Uf! O chlup! Skoro by to bylo na dně!'),
  // Verze 3: kasino, zvraty, úkoly, záchrana, cílení, řazení (id viz src/web/lib/voices.ts).
  tts('voice_casino_spin_1', '[shouting] Roztočte kolo štěstí!'),
  tts('voice_casino_spin_2', '[excited] Kolo se točí! Komu se usměje štěstěna?'),
  tts('voice_casino_jackpot_1', '[screaming] Jackpot! Truhla přetéká!'),
  tts('voice_casino_jackpot_2', '[screaming] Jackpot! Zlato se sype ze všech stran!'),
  tts('voice_casino_bust_1', '[laughs] Žralok ukousl kus kořisti!'),
  tts('voice_casino_bust_2', '[sad] Auvajs... [laughs] Žralok měl hlad a ukousl si pořádný kus!'),
  tts('voice_twist_announce_1', '[whispering] Cítím to v kostech... [shouting] Bouře na obzoru! Něco se mění!'),
  tts('voice_twist_announce_2', '[shouting] Bouře na obzoru! Držte se lan!'),
  tts('voice_twist_gold_rain_1', '[screaming] Zlatý déšť! Nastavte klobouky!'),
  tts('voice_twist_reverse_helm_1', '[shouting] Otočené kormidlo! Teď jede všechno pozpátku!'),
  tts('voice_twist_reverse_helm_2', '[laughs] Kormidlo se otočilo! Kdo je teď vpředu?'),
  tts('voice_twist_bottle_1', '[excited] Láhev se vzkazem! Kdo ji otevře, ten se zasměje!'),
  tts('voice_twist_mutiny_1', '[screaming] Vzpoura na palubě! Poslední je první!'),
  tts('voice_twist_mutiny_2', '[shouting] Vzpoura! Kdo je dole, ten teď vládne!'),
  tts('voice_twist_treasure_map_1', '[excited] Mapa pokladu! Křížek značí místo!'),
  tts('voice_twist_lightning_1', '[shouting] Bleskové kolo! Rychle, rychleji, nejrychleji!'),
  tts('voice_twist_lightning_2', '[screaming] Blesk! Žádný čas na přemýšlení!'),
  tts('voice_twist_fog_1', '[whispering] Mlha se zvedá z moře... [shouting] Nic nevidíte, že?'),
  tts('voice_twist_ghost_1', '[whispering] Duch lodi se vrátil... [screaming] Buuu!'),
  tts('voice_twist_ghost_2', '[laughs] Hahaha! Duch lodi straší na palubě!'),
  tts('voice_task_read_1', '[shouting] Čtěte pozorně, suchozemské krysy!'),
  tts('voice_task_read_2', '[excited] Úkol je na světě! Čtěte pozorně, ať vás nechytí kraken!'),
  tts('voice_rescue_success_1', '[screaming] Záchrana z prkna! Tisíc bodů!'),
  tts('voice_rescue_success_2', '[shouting] Zachráněn! Z prkna zpátky na palubu, tisíc bodů!'),
  tts('voice_target_pick_1', '[shouting] Vyber si cíl, kanonýre!'),
  tts('voice_target_pick_2', '[excited] Kanonýre, zamiř! Komu to pošleš?'),
  tts('voice_order_question_1', '[shouting] Seřaďte to, námořníci!'),
  tts('voice_order_question_2', '[excited] Pěkně do řady, námořníci! Co přijde první?'),
  // Sabotáž, trest a verdikty.
  sfx('cannon', 'Single heavy pirate ship cannon shot with deep boom, then a big water splash and wood creak', 3, 0.7),
  sfx('fog_horn', 'Low mournful foghorn blast in thick sea fog, two long notes, ominous', 3.5, 0.7),
  sfx('ink', 'Cartoon octopus squirting ink, wet bubbly blub blub blub, squishy and funny', 1.8, 0.7),
  sfx('dun_dun', 'Dramatic orchestral stinger, dun dun duuun, three ominous hits with timpani and low brass, big reverb', 3, 0.7),
  sfx('vote_blip', 'Short soft digital blip, friendly UI vote confirmation, one tiny bleep', 0.5, 0.8),
  sfx('cheer', 'Big crowd cheering and applauding with whistles, joyful verdict, celebration', 3, 0.7),
  sfx('boo', 'Large crowd booing disapprovingly, long buuuu, stadium', 3, 0.7),
  sfx('sad_trombone', 'Sad trombone wah wah wah wahhh, comedic failure sound, four descending notes', 3, 0.8),
  sfx('final_tick_1', 'Single deep tense heartbeat thump with a short high riser tick, suspense countdown, one hit', 0.7, 0.8),
  sfx('final_tick_2', 'Single low timpani thump with sharp metallic click, suspense, countdown last seconds, one hit', 0.7, 0.8),
  sfx('me_correct', 'Very soft gentle pleasant two-note chime, subtle mobile phone success notification, quiet', 0.9, 0.7),
  sfx('me_wrong', 'Very soft low muted wooden thud boop, subtle mobile phone wrong answer notification, quiet', 0.8, 0.7),
  sfx('leader_fanfare', 'Short regal trumpet fanfare, new king crowned, bright brass flourish with a crown shimmer', 2.5, 0.7),
  sfx('ship_bell', 'Ship bell struck three times, clear metallic ding ding ding, harbor, start of round', 2.5, 0.7),
  sfx('coins', 'Gold coins clinking and cascading into a treasure chest, shiny jingle, pirate loot', 2.5, 0.7),

  // Hudba (smyčky bez zpěvu).
  {
    kind: 'music',
    id: 'music_lobby',
    prompt: 'Relaxed cheerful instrumental sea shanty, accordion, tin whistle, acoustic guitar and light percussion, steady mid tempo, friendly pirate tavern mood, seamless loop, no vocals',
    seconds: 45,
  },
  {
    kind: 'music',
    id: 'music_tension',
    prompt: 'Instrumental tension music for a quiz question countdown, driving pizzicato strings, low drum pulse and ticking percussion, nautical adventure mood, quiet and unobtrusive, seamless loop, no vocals',
    seconds: 40,
  },
  {
    kind: 'music',
    id: 'music_finale',
    prompt: 'Triumphant instrumental pirate celebration, accordion, fiddle, brass and stomping drums, upbeat victory party sea shanty, seamless loop, no vocals',
    seconds: 45,
  },
  {
    kind: 'music',
    id: 'music_regata',
    prompt: 'Fast cheerful instrumental sea shanty for a race scoreboard, driving fiddle and accordion, stomping drums, bouncy and energetic, fun party mood, seamless loop, no vocals',
    seconds: 30,
  },
  {
    kind: 'music',
    id: 'music_punishment',
    prompt: 'Tense mischievous circus music, creepy calliope organ, pizzicato strings, bassoon and tuba, suspenseful comedic villain mood, seamless loop, no vocals',
    seconds: 30,
  },
];

function apiKey(): string {
  const key = process.env.ELEVENLABS_API_KEY ?? process.env.ELEVEN_LABS;
  if (!key) throw new Error('Chybí ELEVENLABS_API_KEY (nebo ELEVEN_LABS) v prostředí.');
  return key;
}

async function post(path: string, body: unknown, attempt = 0): Promise<Buffer> {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey(), 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify(body),
  });
  if (res.status === 429 && attempt < 20) {
    await new Promise((r) => setTimeout(r, 3000 + attempt * 1500));
    return post(path, body, attempt + 1);
  }
  if (!res.ok) throw new Error(`ElevenLabs ${path} → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return Buffer.from(await res.arrayBuffer());
}

async function generate(job: Job): Promise<Buffer> {
  if (job.kind === 'tts') {
    return post(`/text-to-speech/${ANNOUNCER_VOICE}?output_format=mp3_44100_128`, {
      text: job.text,
      model_id: ANNOUNCER_MODEL,
      voice_settings: { stability: 0.0, similarity_boost: 0.8, style: 0.8, use_speaker_boost: true },
    });
  }
  if (job.kind === 'sfx') {
    return post('/sound-generation?output_format=mp3_44100_128', {
      text: job.prompt,
      duration_seconds: job.seconds,
      prompt_influence: job.influence ?? 0.6,
      model_id: 'eleven_text_to_sound_v2',
      ...(job.loop ? { loop: true } : {}),
    });
  }
  try {
    return await post('/music?output_format=mp3_44100_128', {
      prompt: job.prompt,
      music_length_ms: job.seconds * 1000,
      model_id: 'music_v1',
      force_instrumental: true,
    });
  } catch (e) {
    // Hudební API nemusí být na účtu dostupné: záloha je smyčka ze sound-generation (max 30 s).
    console.warn(`  music API nešlo (${(e as Error).message.slice(0, 120)}), zkouším sound-generation loop`);
    return post('/sound-generation?output_format=mp3_44100_128', {
      text: job.prompt,
      duration_seconds: Math.min(30, job.seconds),
      prompt_influence: 0.5,
      model_id: 'eleven_text_to_sound_v2',
      loop: true,
    });
  }
}

/** Vyrovná hlasitost přes ffmpeg (když je nainstalovaný): hudba -23 LUFS, efekty podle délky. */
function normalize(raw: string, out: string, job: Job): void {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    renameSync(raw, out);
    return;
  }
  // Hlas: ořez ticha, kompresor a dozvuk velké haly („aréna“), hlasitěji než efekty.
  const voice = 'silenceremove=start_periods=1:start_threshold=-45dB,acompressor=threshold=-20dB:ratio=3:attack=5:release=80,aecho=0.85:0.55:60|130|230:0.35|0.22|0.12,loudnorm=I=-14:TP=-1.5:LRA=7';
  const filter =
    job.kind === 'tts'
      ? voice
      : job.kind === 'music' || job.seconds >= 3
      ? `loudnorm=I=${job.kind === 'music' ? -23 : -18}:TP=-2:LRA=11`
      : 'silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-18:TP=-2:LRA=11';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-af', filter, '-ar', '44100', '-ac', '1', '-codec:a', 'libmp3lame', '-b:a', '128k', out]);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const dry = args.includes('--dry-run');
  const onlyArg = args.find((a) => a.startsWith('--only='))?.slice(7) ?? (args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined);
  const only = onlyArg ? new Set(onlyArg.split(',')) : null;
  mkdirSync(OUT_DIR, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'anketovac-audio-'));
  let made = 0;
  try {
    for (const job of JOBS) {
      if (only && !only.has(job.id)) continue;
      const out = join(OUT_DIR, `${job.id}.mp3`);
      if (existsSync(out) && !force) {
        console.log(`= ${job.id} (existuje)`);
        continue;
      }
      if (dry) {
        console.log(`? ${job.id} ${job.seconds ?? ''}s: ${job.kind === 'tts' ? job.text : job.prompt}`);
        continue;
      }
      console.log(`+ ${job.id} (${job.kind === 'tts' ? 'hlas' : `${job.seconds}s`})`);
      const raw = join(tmp, `${job.id}.raw.mp3`);
      writeFileSync(raw, await generate(job));
      normalize(raw, out, job);
      made++;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Hotovo, vygenerováno ${made} souborů.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
