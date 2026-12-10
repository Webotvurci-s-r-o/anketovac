# Zvuky a hudba

Všechny soubory vznikly přes ElevenLabs (efekty: Sound Effects `eleven_text_to_sound_v2`, hudba: Music API `music_v1` s `force_instrumental`) skriptem `scripts/generate-audio.ts` (`npm run audio:generate`; `--force` přegeneruje vše, `--only id1,id2` jen vybrané). Prompty a délky jsou v poli `JOBS` ve skriptu. Skript je idempotentní (existující soubory přeskočí), klíč čte z prostředí (`ELEVENLABS_API_KEY` nebo `ELEVEN_LABS`) a nikam ho neukládá.

Licence: výstupy generované na placeném/komerčním tarifu ElevenLabs lze podle jejich podmínek (https://elevenlabs.io/terms-of-use) používat komerčně; na bezplatném tarifu je vyžadována atribuce a komerční užití není povoleno. Soubory byly vygenerované na placeném tarifu (potvrdil zadavatel 9. 12. 2026), komerční užití je tedy v pořádku.

Po generování se soubory normalizují přes ffmpeg (mono, 128 kbps, efekty −18 LUFS, hudba −23 LUFS). Do buildu je Vite přibalí samy, za běhu se nic nestahuje z internetu.

## Hlasatel a další zvuky (rozhodnutí 90)

- **Hlas hlasatele** (`voice_<CalloutId>_<n>.mp3`, 26 souborů, 1–2 varianty na hlášku): ElevenLabs text-to-speech, model `eleven_v3` (audio tagy `[shouting]`, `[laughs]`…), hlas „Fin“ (námořník, `D38z5RcWu1voky8WS1ja`) z výchozí knihovny hlasů. Texty jsou v poli `JOBS` ve skriptu (typ jobu `tts`). Po generování ffmpeg ořízne ticho, přidá kompresor a dozvuk velké haly (`aecho`) a normalizuje na −14 LUFS (hlas je nejhlasitější vrstva).
- **Hlášky verze 2** (`voice_<id>_<n>.mp3`, 21 souborů, id v `src/web/lib/voices.ts`: `charge_earned`, `sabotage_hit`, `shield_block`, `mirror_reflect`, `team_mode`, `solo_mode`, `team_lead`, `captain_order`, `double_points`, `kraken`, `winner`, `rules_intro`, `punishment_start`, `close_call`): stejný hlas a řetězec; v kódu `sound.voice('charge_earned')`.
- **Efekty** (`cannon`, `fog_horn`, `ink`, `dun_dun`, `vote_blip`, `cheer`, `boo`, `sad_trombone`, `final_tick_1..2`, `me_correct`, `me_wrong`, `leader_fanfare`, `ship_bell`, `coins`): Sound Effects, normalizace −18 LUFS.
- **Hudba** (`music_regata`, `music_punishment`, 30 s smyčky bez zpěvu): Music API, −23 LUFS.
- Klíč pro generování musí mít oprávnění text-to-speech, sound generation a music (seznam hlasů `voices_read` nepotřebuje, ID hlasu je ve skriptu napevno).
- Licence stejná jako výše: placený tarif ElevenLabs, komerční užití v pořádku. Hlas je syntetický (AI), v UI to není třeba zvlášť označovat; kdyby se hra šířila veřejně, zkontrolujte aktuální podmínky ElevenLabs pro použití hlasů z knihovny.
