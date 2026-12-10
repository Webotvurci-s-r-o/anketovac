// Generuje vtipné „sticker“ ilustrace přes OpenAI Images API do assets/fun/*.webp.
// Použití: node --env-file=cesta/k/.env scripts/generate-images.ts [--force] [--only id1,id2] [--dry-run] [--quiz (ilustrace otázek do quizzes/images)] [--model=gpt-image-2.5-flare] [--quality=medium]
// Klíč se čte z prostředí (OPENAI_API_KEY), nikdy se nevypisuje ani neukládá. Existující soubory se přeskočí.
// Průhledné pozadí umí jen některé modely (gpt-image-2 ne, gpt-image-2.5-flare ano). PNG z API se přes
// ImageMagick (`magick`) zmenší na 512 px a převede na WebP (cíl ≤ 80 kB). Hotové soubory jsou součást repa a buildu.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'fun');
const MAX_BYTES = 80 * 1024;
const SIZE = 512;

export interface ImageJob {
  id: string;
  /** Popis motivu (anglicky); styl se přidává automaticky. */
  prompt: string;
}

export const STYLE =
  'Funny cartoon sticker illustration, thick clean outlines, bold saturated flat colors with soft cel shading, a thick white die-cut sticker outline around the whole subject, ' +
  'centered single subject with generous margin, transparent background. Pirate / nautical theme. Palette: deep navy blue (#0B2A4A), aqua / turquoise (#14C8C0), warm gold (#FFC53D), coral red, white. ' +
  'Expressive, humorous, kid-friendly. Absolutely no text, no letters, no numbers, no logos, no watermarks, no existing characters or brands. Subject: ';

const j = (id: string, prompt: string): ImageJob => ({ id, prompt });

export const JOBS: ImageJob[] = [
  // Reakce na výsledek
  j('parrot_laugh', 'a colorful parrot laughing hysterically, beak wide open, tears of joy, wearing a tiny pirate bandana'),
  j('parrot_shock', 'a colorful parrot in total shock, eyes huge, feathers sticking out, beak dropped open, a tiny pirate hat flying off'),
  j('pirate_cry', 'a chubby pirate with an eyepatch crying a stream of tears into a big white handkerchief'),
  j('ship_sinking', 'a small cartoon pirate ship sinking bow-first into the sea, bubbles rising, the little crew waving up in panic, a rubber duck floating nearby'),
  j('octopus_clap', 'a happy purple octopus applauding with all eight tentacles, sparkles of joy, big smile'),
  j('seagull_fries', 'a cheeky seagull running away with a french fry in its beak, mischievous eyes, one wing raised'),
  j('shark_cool', 'a cool grey shark wearing dark sunglasses and a gold chain, confident smirk, thumbs-up fin'),
  j('kraken_hug', 'a friendly giant kraken tenderly hugging a small pirate ship with its tentacles, hearts floating, ship looks surprised but fine'),
  // Mechaniky
  j('cannonball', 'a black cannonball with a lit sparking fuse, angry cartoon eyes, little motion lines'),
  j('fog_eyes', 'a puffy grey sea-fog cloud with two creepy but comical glowing eyes peeking out'),
  j('ink_blot', 'a black ink splat blot with octopus-style cute eyes and little ink droplets flying'),
  j('shield', 'a round wooden pirate shield with a ship wheel emblem and metal rim, a few cannonball dents, a sparkle of protection'),
  j('mirror', 'an ornate gold-framed hand mirror reflecting a bright aqua beam of light, sparkles'),
  j('bomb', 'a classic round black pirate bomb with a short burning fuse and a worried cartoon face'),
  j('treasure_chest', 'an open wooden treasure chest overflowing with gold coins, jewels and glowing sparkles'),
  j('captain_crown', 'a golden crown with red and aqua jewels, slightly tilted, shiny sparkles, with a little anchor on top'),
  j('captain_hat', 'a navy-blue captain tricorn hat with gold trim and a white feather, a golden anchor badge'),
  j('spyglass', 'a brass pirate spyglass telescope extended, with a glint of light on the lens, little sparkles'),
  // Týmy
  j('team_red', 'a red pirate flag on a wooden mast pole and a tiny pirate ship with red sails, with a cheeky crab mascot wearing a bandana holding the flag'),
  j('team_gold', 'a golden-yellow pirate flag on a wooden mast pole and a tiny pirate ship with golden sails, with a proud shark mascot holding the flag'),
  j('team_aqua', 'an aqua turquoise pirate flag on a wooden mast pole and a tiny pirate ship with turquoise sails, with a smiling bright aqua-teal colored octopus mascot (its skin is turquoise, not red) holding the flag'),
  j('team_purple', 'a purple pirate flag on a wooden mast pole and a tiny pirate ship with purple sails, with a flamboyant parrot mascot holding the flag'),
  // Vítěz
  j('winner_pirate', 'a triumphant pirate captain standing on top of an open treasure chest full of gold, holding a big golden trophy cup overhead, victory pose'),
  j('fireworks_ship', 'a pirate ship sailing on waves with colorful fireworks exploding in the sky above it in gold, aqua and coral'),
  // Verze 3: kasino a zvraty (tagy casino, twist)
  j('casino_wheel', 'a colorful wheel of fortune made from a ship steering wheel, segments in gold, aqua, coral and navy, a little pointer flag on top, sparkles'),
  j('slot_machine', 'a cartoon slot machine styled as a pirate treasure cabinet with a lever, three reels showing a gold coin, an anchor and a skull, coins spilling out'),
  j('storm_cloud', 'an angry dark storm cloud with a comical grumpy face, lightning bolts, rain drops and a tiny pirate ship below tossed by waves'),
  j('gold_rain', 'a cheerful cloud raining shiny gold coins, a small pirate catching coins in an upturned hat, sparkles'),
  j('treasure_map', 'an old parchment treasure map with a dotted path, a big red X, a palm tree island and a compass rose, curled edges'),
  j('mutiny_flag', 'a black pirate flag with a skull and crossed swords flying wildly on a mast, with a shaking angry fist raised next to it, mutiny'),
  j('message_bottle', 'a glass message in a bottle with a rolled scroll inside and a cork, floating on a small wave, sparkle'),
  j('ghost_ship', 'a spooky translucent ghost pirate ship with tattered glowing sails and a funny ghost captain, eerie aqua glow but cute'),
  j('lightning_bolt', 'a big golden-yellow lightning bolt with a cheeky cartoon face and speed lines, electric sparks'),
  j('whirlpool', 'a swirling blue-aqua whirlpool sucking a rubber duck and a small barrel in, dizzy spiral'),
  j('reverse_helm', 'a wooden ship steering wheel with two big curved arrows making it spin backwards, comical dizzy stars'),
  // Reakce navíc
  j('pirate_party', 'a pirate in a tricorn hat dancing wildly with confetti and streamers, big grin, party mood'),
  j('ship_wave', 'a small cheerful pirate ship surfing on a huge curling wave, spray, tiny crew cheering with raised arms'),
  j('parrot_coconut', 'a relaxed parrot in sunglasses sipping from a coconut with a straw and a tiny umbrella, chill pose'),
  j('crab_dance', 'a red crab dancing with claws up wearing a tiny bandana, musical notes around it, happy'),
  j('dolphin_highfive', 'a smiling dolphin jumping out of the water giving a high five with its flipper, splash, sparkles'),
  j('pirate_facepalm', 'a pirate captain doing a big facepalm, eyepatch slipping, a single sweat drop, comical embarrassment'),
];

/** Ilustrace do otázek kvízů (quizzes/images/*.webp): ne sticker, ale plná barevná scéna bez textu. */
export const QUIZ_STYLE =
  'Colorful friendly flat vector-style illustration with clean outlines and soft shading, a single clear recognizable subject centered on a simple pleasant background, ' +
  'quiz picture round. Absolutely no text, no letters, no numbers, no logos, no watermarks, no existing characters or brands. Subject: ';
export const QUIZ_JOBS: ImageJob[] = [
  j('pirati-a-pixely-1', 'the Leaning Tower of Pisa, white marble medieval bell tower visibly leaning, on a green lawn, blue sky with a few clouds'),
  j('pirati-a-pixely-2', 'a platypus swimming in a river, duck-like bill, flat tail, brown fur, seen from the side, friendly look'),
  j('pirati-a-pixely-3', 'a plate of Czech svickova: slices of roast beef with creamy orange vegetable sauce, bread dumplings slices, a dollop of whipped cream and cranberry sauce with a lemon slice, on a rustic wooden table'),
  j('pirati-a-pixely-4', 'the national flag of Nepal flying on a pole: two stacked triangular pennants (non-rectangular shape), crimson red with a deep blue border, a white moon symbol on the upper triangle and a white sun symbol on the lower triangle, Himalayan mountains behind'),
  j('pirati-a-pixely-5', 'green and purple northern lights (aurora) shimmering over a snowy mountain landscape and a frozen lake with a few pine trees, starry night sky'),
];

const QUIZ_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'quizzes', 'images');
const QUIZ_MAX_BYTES = 110 * 1024;

function apiKey(): string {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error('Chybí OPENAI_API_KEY v prostředí (node --env-file=cesta/.env ...).');
  return key;
}

async function render(job: ImageJob, model: string, quality: string, quiz = false, attempt = 0): Promise<Buffer> {
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model, prompt: (quiz ? QUIZ_STYLE : STYLE) + job.prompt, size: '1024x1024', background: quiz ? 'opaque' : 'transparent', output_format: 'png', quality, n: 1 }),
  });
  if ((res.status === 429 || res.status >= 500) && attempt < 6) {
    await new Promise((r) => setTimeout(r, 4000 + attempt * 4000));
    return render(job, model, quality, quiz, attempt + 1);
  }
  if (!res.ok) throw new Error(`OpenAI Images → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = (await res.json()) as { data?: { b64_json?: string }[] };
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI Images: odpověď bez obrázku.');
  return Buffer.from(b64, 'base64');
}

/** PNG → 512px WebP s alfa kanálem; kvalita se snižuje, dokud soubor nemá ≤ 80 kB. */
function toWebp(png: string, out: string, quiz = false): void {
  for (const q of [88, 80, 72, 64, 56, 48, 40, 32]) {
    execFileSync('magick', [png, '-resize', quiz ? '800x800' : `${SIZE}x${SIZE}`, '-define', 'webp:alpha-quality=90', '-define', 'webp:method=6', '-quality', String(q), out]);
    if (statSync(out).size <= (quiz ? QUIZ_MAX_BYTES : MAX_BYTES)) return;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const dry = args.includes('--dry-run');
  const opt = (name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const onlyArg = opt('only') ?? (args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined);
  const only = onlyArg ? new Set(onlyArg.split(',')) : null;
  const model = opt('model') ?? process.env.OPENAI_IMAGE_MODEL ?? 'gpt-image-2.5-flare';
  const quality = opt('quality') ?? 'medium';
  const quiz = args.includes('--quiz');
  const outDir = quiz ? QUIZ_DIR : OUT_DIR;
  mkdirSync(outDir, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'anketovac-img-'));
  const todo = (quiz ? QUIZ_JOBS : JOBS).filter((job) => {
    if (only && !only.has(job.id)) return false;
    if (existsSync(join(outDir, `${job.id}.webp`)) && !force) {
      console.log(`= ${job.id} (existuje)`);
      return false;
    }
    return true;
  });
  let made = 0;
  try {
    if (dry) {
      for (const job of todo) console.log(`? ${job.id}: ${job.prompt}`);
      return;
    }
    // Po třech paralelně, ať to netrvá věčnost a nenarazíme na limity.
    for (let i = 0; i < todo.length; i += 3) {
      await Promise.all(
        todo.slice(i, i + 3).map(async (job) => {
          try {
            const png = join(tmp, `${job.id}.png`);
            writeFileSync(png, await render(job, model, quality, quiz));
            const out = join(outDir, `${job.id}.webp`);
            toWebp(png, out, quiz);
            made++;
            console.log(`+ ${job.id} (${Math.round(statSync(out).size / 1024)} kB)`);
          } catch (e) {
            console.error(`! ${job.id}: ${(e as Error).message}`);
          }
        }),
      );
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Hotovo, vygenerováno ${made} obrázků.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error((e as Error).message);
    process.exit(1);
  });
}
