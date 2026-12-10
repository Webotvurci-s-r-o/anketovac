# Vtipné ilustrace (verze 2)

41 „sticker“ ilustrací (512 px, WebP s průhledností, každá ≤ 80 kB) pro reakce na výsledek, mechaniky, týmy a vítěze. Seznam, alt texty a tagy jsou v `src/web/lib/funAssets.ts` (`pickFun('lose')`).

## Zdroj

Vygenerováno přes OpenAI Images API (`POST /v1/images/generations`) skriptem `scripts/generate-images.ts`:

```
node --env-file=cesta/k/.env scripts/generate-images.ts            # jen chybějící
node --env-file=cesta/k/.env scripts/generate-images.ts --force    # vše znovu
node --env-file=cesta/k/.env scripts/generate-images.ts --only parrot_laugh,bomb
```

- Model `gpt-image-2.5-flare` (přepíše `--model=` nebo `OPENAI_IMAGE_MODEL`). Pozor: `gpt-image-2` průhledné pozadí nepodporuje, proto ne on.
- Parametry: `size 1024x1024`, `background: transparent`, `output_format: png`, `quality: medium`.
- PNG se přes ImageMagick zmenší na 512 px a převede na WebP (kvalita se snižuje, dokud soubor nemá ≤ 80 kB).
- Klíč (`OPENAI_API_KEY`) se čte jen z prostředí, v repu není.
- Skript je idempotentní: existující soubory přeskočí.

## Prompty

Každý prompt = společný styl (`STYLE` ve skriptu: kreslený sticker s tlustým obrysem, bílý „die-cut“ okraj, sytě barevné, paleta brandu tmavě modrá / akvamarín / zlatá / korál, bez textu, log a existujících postav) + motiv. Motivy (anglicky) jsou v poli `JOBS` ve skriptu.

| id | motiv |
|---|---|
| parrot_laugh, parrot_shock, pirate_cry, ship_sinking, octopus_clap, seagull_fries, shark_cool, kraken_hug | reakce na výsledek |
| cannonball, fog_eyes, ink_blot, shield, mirror, bomb, treasure_chest, captain_crown, captain_hat, spyglass | mechaniky |
| team_red (krab), team_gold (žralok), team_aqua (chobotnice), team_purple (papoušek) | vlajky a lodě týmů |
| winner_pirate, fireworks_ship | vítěz |

## Licence

Podle podmínek OpenAI patří výstupy Images API uživateli API (zadavateli), včetně komerčního užití. Obrázky neobsahují text, loga ani existující postavy či značky. Jde o AI generovaná díla: nemusí mít autorskoprávní ochranu a nelze zaručit, že se výjimečně nepodobají existujícímu dílu, proto je při veřejném šíření stojí za to prohlédnout.

## Verze 3: kasino, zvraty a reakce navíc

Přibylo 17 stickerů: `casino_wheel`, `slot_machine` (tag `casino`), `storm_cloud`, `gold_rain`, `treasure_map`, `mutiny_flag`, `message_bottle`, `ghost_ship`, `lightning_bolt`, `whirlpool`, `reverse_helm` (tag `twist`) a reakce `pirate_party`, `ship_wave`, `parrot_coconut`, `crab_dance`, `dolphin_highfive`, `pirate_facepalm`. Stejný skript a styl.

Ilustrace do otázek kvízů (plná scéna, ne sticker, 800 px, ≤ 110 kB) generuje `node --env-file=… scripts/generate-images.ts --quiz` do `quizzes/images/`. Kvízy je mají vložené jako `data:image/webp;base64,…` (schéma `image` to umí a funguje to offline, bez zásahu do enginu).
