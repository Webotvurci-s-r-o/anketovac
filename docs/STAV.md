# Stav práce

Poslední průchod: závěrečné ověření podle „Hotovo znamená“ (ZADANI.md kap. 10), 9. 12. 2026, Node 26.13. Všechny etapy jsou hotové.
Rozhodnutí 1–127 jsou v `docs/ROZHODNUTI.md` (47–52 ze závěrečného ověření, 53–57 z odebrání ankety a potvrzení otevřených bodů zadavatelem, 109 order, 110–122 dynamika a opravy, 123–127 zjednodušení a předvolby).

## Druhý bezpečnostní audit: veřejné nasazení (10. 12. 2026)

Rozhodnutí 141–155. Veřejný režim (`secure`) = produkce NEBO tunel: silný token, token v logu zkrácený, CORS vlastní origin, strop her, návrat podle jména vypnutý (`REJOIN_BY_NAME`, LAN zapnutý), SSE bez `?token=` (Bearer nebo `POST /games/:id/events/ticket`). Limity: globální na IP před autentizací (`server/ipLimiter.ts`), veřejné čtení podle kódu, Socket.IO (spojení na IP/celkem, zprávy na socket, 64 kB zprávy, throttling opakovaného subscribe, pomalí klienti), SSE (strop streamů, `server/sseWriter.ts`), `/mcp` autorizace v `onRequest`, timeouty. Maskování logů parsováním URL, práva `.env`/DB, retence dokončených her (`FINISHED_GAME_RETENTION_HOURS`), compose s portem na loopback a `TRUST_PROXY` jen na IP cloudflared, připnuté image. Testy `tests/integration/publicExposure.test.ts`, `rejoin.test.ts`, `tests/unit/deploy.test.ts`.

## Zjednodušení: přímočarý kvíz a předvolby (10. 12. 2026)

Rozhodnutí 123–127.
- **Výchozí = Standard:** kvíz + dělové koule + záchrana z prkna. Rozkaz, truhly, Král moří, kolo štěstí, zvraty vypnuté, `teamMode: 'solo'`. Série a underdog (bodování) beze změny.
- **Předvolby:** `GAME_PRESETS` v `src/shared/config.ts` (`classic`, `standard`, `party`). REST `POST /games { preset }`, `GET /presets`; MCP `create_game { preset }`, `list_presets`; CLI `game create --preset`, `game presets`; Kapitán „Styl hry“ v `captain/NewGame.tsx`.
- **Pravidla:** `src/shared/rules.ts`, max. dvě věty na kartu, jen zapnuté mechaniky (Standard 4 karty, Klasika 2).
- **Kapitán:** `MechanicsPanel` seskupený Základ / Zábava navíc (`captain/mechanicList.ts`), bloky vypnutých mechanik skryté.
- **Plátno:** na stupních vítězů žádné hlášky ani výstřely z poslední otázky.
- Testy, které ověřují vypnuté mechaniky, je zapínají předvolbou `party` (`tests/unit/crew.test.ts`, `dynamics.test.ts`, `tests/integration/crew.test.ts`); `tests/helpers.ts` `LEGACY_OFF` zůstává.

## Nasazení: veřejný provoz (Cloudflare tunel, produkce, Docker)

Rozhodnutí „Nasazení: …“ na konci `docs/ROZHODNUTI.md`. Server sám spouští `cloudflared` (`TUNNEL=quick|named|off`, výchozí quick), adresu tunelu dává do QR kódu, stav na `GET /api/v1/system/tunnel` / `anketovac tunnel` / MCP `get_tunnel_status` / u výběru adresy v Kapitánovi. Skutečná IP z `CF-Connecting-IP` jen od důvěryhodné proxy, CSP + HSTS, CORS v produkci jen vlastní origin, `/healthz`, graceful shutdown se snapshotem her, `NODE_ENV=production` (silný token povinný, token v logu zkráceně, JSON logy bez IP), limity `MAX_ACTIVE_GAMES` / `MAX_PLAYERS_PER_GAME`, `GAME_DEFAULTS`, branding `BRAND_*`, `npm run setup`, Dockerfile + docker-compose.yml. Ověřeno reálným quick tunelem (REST, join, Socket.IO websocket, HSTS, oddělený rate limit podle skutečné IP) a `docker build` + běh kontejneru. Testy: `tests/unit/deploy.test.ts`, `tests/integration/deploy.test.ts`.

## Dynamika: odpočty, záchrana z prkna, cílení, kolo štěstí, zvraty

Rozhodnutí 110–115 v `docs/ROZHODNUTI.md` (opravy 116–122). Od rozhodnutí 123 jsou kolo štěstí a zvraty ve výchozím stavu vypnuté (předvolba Párty).
- **Odpočty:** `introSec` 5 s s „Čti otázku… N“ (plátno `IntroView`, mobil `IntroCountdown`); trest má fázi `reading` (`punishmentReadSec` 10 s) před hlasováním, Enter/`punishment/start-vote` ji ukončí.
- **Záchrana z prkna:** `punishmentBonus` 1000, +20 úkolů (40 celkem), texty „Záchrana z prkna“.
- **Cílení:** `me.sabotage.targets` (server, bez spoluhráčů), `player/TargetPicker.tsx` (portál, 2/3 ťuknutí), server odmítne spoluhráče `TARGET_TEAMMATE`.
- **Kolo štěstí:** `server/casino.ts`, `shared/dynamics.ts` (`CASINO_WHEEL`, texty), fáze `casino` uvnitř scoreboardu; plátno `screen/Dynamics.tsx` (`CasinoOverlay`, SVG kolo s dojezdem na `segment`), mobil `player/CasinoSpin.tsx`.
- **Zvraty:** `server/twists.ts`, 8 zvratů, `state.twist` (announce → active), plátno `TwistOverlay` + odznak v otázce, Duch lodi filtruje regatu, mobil `TwistBanner`.
- **Parita:** REST `routes/dynamics.ts`, MCP `casino`/`twist`/`start_punishment_vote`, CLI `game casino|twist`, `brief` s `casino`/`twist`, Kapitán (`MechanicsPanel`), události `casino_started`, `casino_spun`, `twist_announced`, `punishment_vote_started`.
- **Hlasy a nálepky:** nová id v `lib/voices.ts` a `lib/funAssets.ts` (append-only bloky pro snadný merge); chybějící soubor = fallback (`funImageOr`, zvukový efekt).
- Ověřeno: `npx tsc --noEmit`, `npx vitest run` (277/277 se sestaveným `dist/web`), `E2E_PORT=3517 npx playwright test` (18/18; test Kapitána má delší smyčku kvůli úvodu 5 s); celá hra z plátna Enterem na portu 3521 se 2 mobily + 3 boty, vynucené zvraty (Zlatý déšť, Láhev) a 2× kolo štěstí, 3× záchrana z prkna; screenshoty `scratchpad/dyn-shots`.
- Testy: `LEGACY_OFF` vypíná zvraty, kasino a čtení úkolu pro starší testy; nové `tests/unit/dynamics.test.ts`, `tests/integration/dynamics.test.ts`.

## v3: posádky, kapitánský rozkaz, Král moří, štít a zrcadlo, nálepky

Rozhodnutí 103–107.
- **Posádky:** hlasování v lobby (`POST /games/:id/team-vote`), režim a počet posádek pro Kapitána/agenta (`POST /games/:id/teams`, MCP `set_teams`, CLI `game teams`), čistá logika `server/teams.ts`, definice `shared/crew.ts`. Plátno `screen/Crew.tsx` (hlasování v lobby, odhalení na kartě pravidel, regata posádek, stupně posádek), mobil `player/CrewUI.tsx` (hlasování, odznak v liště, „Jsi v posádce Krabů 🦀“, pořadí posádky).
- **Kapitánský rozkaz:** výběr lídra ve scoreboardu (`captainOrder.phase`), `server/orders.ts`; REST `/order`, `/orders/offer|choose|cancel`, MCP `captain_order`, CLI `game order`. Mobil: překryv s volbou a odpočtem, banner v úvodu a při odpovídání, mlha a kraken. Plátno: panel výběru, oznámení s nálepkou, odznak v otázce, chip „Rozkaz hned (los)“.
- **Král moří a výnos:** výběr na mobilu v „Tvoje plavba“, uložení `kingDecree`, spotřeba při založení další hry, karta pravidel „Královský výnos“; `GET/DELETE /king-decree`, MCP `king_decree`, CLI `decree`. Spouštěč plátna ukáže čekající výnos.
- **Štít a zrcadlo:** truhla po správné odpovědi, `outcome` výstřelu `hit|blocked|reflected`, `me.sabotage.defended`; admin `POST /games/:id/powerups/grant` (MCP `grant_powerup`, CLI `game powerup`).
- **Nálepky a hlasatel:** `components/FunSticker.tsx` (CSS animace), nové hlášky (`team_mode`, `solo_mode`, `captain_order`, `double_points`, `kraken`, `shield_block`, `mirror_reflect`, `sabotage_hit`, `winner`, `rules_intro`, `punishment_start`, `team_lead`, `close_call`). Vysvětlivky napoprvé `MechanicExplainer`.
- **Kapitán:** přepínače rozkazů, power-upů a výnosu, blok posádek, rozkazu a krále, dát power-up; posádka a power-up u hráčů.
- Ověřeno: `npx tsc --noEmit`, `npx vitest run` (255/255), `E2E_PORT=3467 npx playwright test` (15/15); celé hry na vlastním serveru (port 3491) z plátna Enterem se 2 mobily a 5 boty v režimu posádek i každý sám (včetně výnosu z minulé hry, zrcadla, štítu, mlhy a krakena), obrazovky prohlédnuté na 1920×1080 a 390×844.
- Testy: staré testy vypínají nové mechaniky přes `LEGACY_OFF` v `tests/helpers.ts` (rozkaz přidává krok Enteru a mění body); nové `tests/unit/crew.test.ts` a `tests/integration/crew.test.ts`.

## v2 podle reálného hraní: pravidla plavby, konec hry, ocenění posádky

Rozhodnutí 96–102.
- **Pravidla plavby:** nový stav `rules` a akce `rules` (REST/MCP/CLI `game rules <id>`), datově řízené karty `src/shared/rules.ts` (rychlost, série, dělové koule, trest + „Vyplouváme!“), plátno `screen/Rules.tsx` s ilustracemi, mobil `player/RulesCard.tsx`. Enter = další karta, `S` = přeskočit, auto po `rulesCardSec`.
- **Konec hry:** `finalSkipScoreboard` (poslední reveal → stupně), podstavy `podium.stage` `stands` → `table` → `awards` → `finished`; plátno `Podium.tsx` (velká tabulka) a `Awards.tsx` (odhalování po jednom), chip „Enter ▸“ podle `nextStep.ts`.
- **Ocenění posádky:** Comeback roku, Kanonýr, Terč, Smolař (+ Ostrostřelec jako nový název nejdelší série) v `scoring.ts`; nové statistiky hráče; `me.voyage` a mobil `player/Voyage.tsx` („Tvoje plavba“), reakce na konci (`ReactionBar`).
- **Dělová koule:** `reveal.chargeGains`, hláška `cannon_ready` (zvuková záloha `CALLOUT_FALLBACK` bez nového samplu), mobil `CannonExplainer.tsx`, pulzující tlačítko Pal s cílem.
- Ověřeno: `npx tsc --noEmit`, `npx vitest run` (219/219), `E2E_PORT=3457 npx playwright test` (15/15); celé hry s 6 boty a jedním mobilním hráčem odehrané z plátna Enterem, obrazovky prohlédnuté na 1920×1080 a 390×844.
- Pozor: běžící server ze stejného checkoutu (`dist/web` se přestavěl) servíruje nový frontend se starým backendem, dokud se nerestartuje; frontend je zpětně kompatibilní (chybějící `rules`, `podium.stage`, `voyage`).

## Nové mechaniky: sabotáže a trest pro posledního

Rozhodnutí 91 (sabotáže, „dělové koule“) a 92 (trest pro posledního, nový stav `punishment`).
- Server: pravidla v `src/server/sabotage.ts` a `src/server/punishment.ts`, engine `game.ts`, REST `routes/mechanics.ts` (+ OpenAPI), MCP `fire_sabotage`, `grant_sabotage`, `set_features`, `start_punishment`, `reroll_punishment`, `skip_punishment`, `end_punishment_vote`, CLI `game sabotage|grant|features|punish`, události `sabotage_fired`, `punishment_started`, `punishment_vote`, `punishment_ended`.
- Veřejný stav: `sabotage` (poslední výstřel s `kind`), `sabotageShots`, `punishment` (s `votes`, `verdict` pro zvuky), `punishmentDue`; hráč `me.sabotage`, `me.punishment`.
- UI: plátno `SabotageFx.tsx`, `Punishment.tsx`; mobil `SabotageButton.tsx`, `SabotageEffects.tsx`, `PunishmentVote.tsx`; Kapitán `MechanicsPanel.tsx`. CSS ve vlastních `mechanics.css`.
- Ověřeno: `npx tsc --noEmit`, `npx vitest run` (214/214), `E2E_PORT=3427 npx playwright test` (15/15), obrazovky prohlédnuté na 390×844 a 1920×1080.

## Změna po ověření: typ `poll` odebrán

Zadavatel rozhodl o otevřených bodech z kap. 11: underdog (poslední ×2, spodní čtvrtina ×1,5), bowlingové názvy sérií a stack zůstávají, **anketa se odebírá** (rozhodnutí 53–57).
- Typy otázek jsou jen `choice` a `truefalse` (diskriminovaná unie zůstala rozšiřitelná). Pryč jsou schéma, bodovací větev, `scored`/`isPoll`, UI (editor, plátno, hráč), popisy MCP a README.
- Import kvízu s `type: "poll"` vrací česky „Typ otázky „poll“ (anketa) už není podporovaný…“ (API 400, validate, CLI, MCP, soubor ve `quizzes/` skončí v `quizFileErrors`).
- Starý kvíz s anketou v DB server nesvede: při načtení se otázky odebraného typu přeskočí (rozhodnutí 55).
- Ukázkový kvíz má 10. otázku `choice` o vlajce Jolly Roger; všech 10 otázek je bodovaných, takže v testech má Anna 14159 bodů a nejdelší sérii 10.
- Ověřeno: `npm run typecheck`, `npm test` (124/124), `npm run build`, `E2E_PORT=3717 npx playwright test` (10/10).

## Přehled etap

| Etapa | Obsah | Stav |
|---|---|---|
| 0 | Kostra: zadání, brand, architektura, závislosti | ✅ |
| 1 | Jádro: bodování, stavový automat, SQLite, REST + OpenAPI, SSE, Socket.IO, boti | ✅ |
| 2 | Realtime a UI hráče / plátna / Kapitána (QR, reconnect) | ✅ |
| 3 | Agentní vrstva: MCP (stdio + `/mcp`), CLI `anketovac`, `announce`, `wait_for_state`, složka `quizzes/` | ✅ |
| 4 | Design a zábava: brand, regata, zvuky, stupně vítězů, ocenění | ✅ |
| 5 | Kapitán: správa a editor kvízů, nová hra, řízení hry, exporty, README, zátěžový test | ✅ |

## Checklist „Hotovo znamená“

| # | Bod | Výsledek | Důkaz |
|---|---|---|---|
| 1 | `npm start` na čistém stroji, hra s `priklad-kviz.json` od QR po stupně vítězů | ✅ | Čistý `git clone` → `npm install` (277 balíčků) → `npm run build` → `PORT=3400 npm start`: server vypsal LAN adresy, admin token i odkaz na Kapitána, seedl Námořnickou zkoušku. Celá hra (10 otázek, 3 prohlížeče jako mobily + plátno + Kapitán + 6 botů) odehrána v prohlížeči až po stupně vítězů a ocenění. |
| 1b | Za běhu žádný požadavek mimo localhost/LAN | ✅ | 303 požadavků za celou hru (dokumenty, skripty, CSS, 78× font, fetch/XHR), všechny na `http://localhost:3400`. Fonty, ikony, QR i zvuky jsou součást buildu (zvuky se syntetizují Web Audio). |
| 2 | 3 mobily + plátno: vstup, profil (jméno, ikonka, barva), odpovědi, skóre po každé otázce | ✅ | Profil změněn přes UI (jméno, 🐙, barva 2), `?k=` z QR předvyplnil kód, po každé otázce reveal + regata. Screenshoty: `scratchpad/shots/final-*.png`. **Fyzické mobily na Wi-Fi jsem neověřil**: jen emulace 390×844 a 320×568 v Playwrightu. |
| 3 | Bodování podle kap. 5, streak a underdog vidět hráči i na plátně | ✅ | Strike → Double → Turkey (+200) viditelné na mobilu po složkách (rychlost / série / underdog ×1,5 = +490) i na plátně (plamínek, hlášky „má Turkey!“, „Underdog úlovek“). Unit testy bodování zelené. |
| 4 | Agent přes MCP zvládne scénář 7.3 bez UI | ✅ | `tests/integration/mcp.test.ts` (10 otázek → hra → boti → `wait_for_state` → výsledky přes `/mcp`) projde; ručně `tools/list` na běžícím serveru vrací 30 nástrojů. |
| 5 | Každá akce UI Kapitána má protějšek v REST, MCP i CLI | ✅ | UI je klient nad `/api/v1`; CLI `--help` i MCP `tools/list` pokrývají hry, hráče, boty, hlášení, kvízy, import/export, veřejnou adresu. |
| 6 | Reload mobilu, plátna i Kapitána a restart serveru uprostřed hry | ⚠️→✅ | Reload všech tří: návrat do stejného stavu, hráč se svými body. **Nalezena a opravena chyba:** po řádném vypnutí serveru (SIGTERM) se klienti sami nepřipojili (rozhodnutí 47). Po opravě: restart v `answering` → otázka běží znovu od začátku (odpovědi smazané, hráč může odpovědět znovu), všech 39 klientů se připojilo bez reloadu, body zůstaly. |
| 7 | Správná odpověď není v síťové komunikaci před `reveal` | ✅ | 460 websocket `state` rámců hráčů a plátna prohledáno: 0× `correctIndexes`/`correct`/`adminQuestion`/`explanation` mimo `reveal`+; REST (anon i hráčský token) `/games/:id`, `/leaderboard`, `/join-info`, `/me`, `/wait` bez úniku, `/players` a SSE chtějí admin token (401). E2E `secrecy.spec.ts` zelený. |
| 8 | Vizuál drží brand, plátno čitelné z dálky, mobil jedním palcem | ✅ | Prohlédnuto na 1920×1080, 1440×900, 390×844, 320×568. Odpovědi na 320 px: bez scrollu (`scrollHeight == innerHeight`), tlačítka 91–96 px. Opravené vady viz níže. |
| 9 | Testy z kap. 9 | ✅ | `npm run typecheck` čistý; `npm test` 124/124 (10 souborů); `npm run test:e2e` 10/10 (mobile, captain, screen); `npm run load` viz níže. |

### Zátěžový test (`npm run load`, 100 hráčů, 5 otázek, jeden stroj)
- Čistý klon: odesláno 500, přijato 500, zapsáno 500, zamítnuto 0; 21 přechodů × 100 klientů = 2100 měření, latence p50 6 ms, p95 21, p99 25, **p100 29 ms** (limit 300), sloučených 0, nedoručených 0.
- Opravená verze: totéž, p50 6, p95 18, p99 22, **p100 27 ms**.
- Po změně backendu (přechody stavu bez throttlu) je latence řádově nižší než dřív (p100 106 → 29 ms) a už se nic neslučuje.

## Co jsem při ověření opravil

- `src/web/lib/game.ts`: ruční znovupřipojení po `io server disconnect` (viz 6, rozhodnutí 47).
- `src/web/screen/screen.css`, `Lobby.tsx`: kocábka v lobby se kolébá na místě, už není útržek v rohu (b, rozhodnutí 48). Seznam posádky má tři hustoty, takže při 39 hráčích je vidět všech 39, ne 15 (rozhodnutí 51).
- `src/web/screen/Regata.tsx`, `screen.css`: max. 3 hlášky v pravém sloupci (čtvrtá sjížděla pod okraj), kompaktní tabulka s pevnou kapacitou a „+N dalších“ místo přeříznuté řady, `white-space: nowrap` u bodů (a, rozhodnutí 49).
- `src/web/screen/Podium.tsx`, `screen.css`: vlnky přes celou šířku i v závěrečné fázi (končily uprostřed obrazovky), závěrečná tabulka přizpůsobená výšce (u 39 hráčů mizely řádky 13–15 a 28–39), spodní odsazení kvůli vlnkám (rozhodnutí 50).
- `src/web/player/PlayerGame.tsx`: text po přerušené sérii „Série se přetrhla“ (dřív „Série je v tahu“, což značilo opak).

## Známé nedostatky

- **(a) Uřezané body v kompaktní tabulce („3 47“) se mi nepodařilo vyvolat.** Změřil jsem třetí sloupec staticky (i s vloženými šestimístnými čísly), během přeskupení lodí i při 39 hráčích: body vždy vyšly celé. Vyřešil jsem jen podezřelé okolí (přeříznutá poslední řada, kapacita, `nowrap`). Pokud se to ukáže znovu, posílej screenshot s rozlišením okna.
- **Fyzická zařízení.** Wi-Fi, skutečné mobily (vibrace, Wake Lock na HTTP, zvuk po prvním dotyku) a projektor jsem neověřil, jen Chromium/Playwright na jednom stroji.
- **Restart serveru** nemá automatický E2E test (Playwright neumí restartovat vlastní `webServer`); ověřeno ručně a opravená větev je pokrytá jen tím.
- **Čitelnost seznamu posádky při 31+ hráčích** je záměrně menší (19 px); jména jsou pořád vidět, ale z 10 m jen přibližně.
- Hráč, který při restartu serveru právě odpověděl, o odpověď přijde (otázka se pouští znovu od začátku, jak žádá zadání). V UI se to pozná tak, že se mu znovu objeví tlačítka odpovědí.
- Prohlížeč Playwright MCP sdílený s jinými relacemi: ověřoval jsem v samostatných kontextech, cizí karty jsem nechal být.

## Jak vše vyzkoušet

```bash
npm install && npm run build && npm start            # PORT=3400 npm start pro jiný port
# Kapitán:   http://<LAN-IP>:3000/captain#token=<ADMIN_TOKEN>   (token z výpisu / .env)
# Plátno:    tlačítko „Otevřít plátno“ v Kapitánovi, nebo /screen/<id hry>#token=<ADMIN_TOKEN>
# Mobil:     QR z plátna → /?k=<kód>
npm run typecheck && npm test                          # unit + integrace (122 testů)
E2E_PORT=3417 npm run test:e2e                         # Playwright: mobile, captain, screen, secrecy
npm run load -- --url http://localhost:3000            # 100 botů, žádná ztracená odpověď, přechody do 300 ms
npm run dev                                            # vývoj: server s --watch + Vite (HMR) na :5173
```

### Celá hra jen přes curl
```bash
B=http://localhost:3000/api/v1; A="Authorization: Bearer $ADMIN_TOKEN"; J="Content-Type: application/json"
GAME=$(curl -s -X POST $B/games -H "$A" -H "$J" -d '{"quizId":"namornicka-zkouska","autopilot":true}')
GID=$(echo $GAME | jq -r .id); CODE=$(echo $GAME | jq -r .code)
PT=$(curl -s -X POST $B/join -H "$J" -d "{\"code\":\"$CODE\",\"name\":\"Tomáš\"}" | jq -r .token)
curl -s -X POST $B/games/$GID/bots -H "$A" -H "$J" -d '{"count":20,"accuracy":0.7}'
curl -s -X POST $B/games/$GID/actions -H "$A" -H "$J" -d '{"action":"start"}' | jq .allowedActions
curl -s "$B/games/$GID/wait?status=answering&timeoutSec=30" -H "$A" | jq .state.question
curl -s -X POST $B/games/$GID/answers -H "Authorization: Bearer $PT" -H "$J" -d '{"answerIndex":0,"questionIndex":0}'
curl -s "$B/games/$GID/wait?status=reveal&timeoutSec=30" -H "$A" | jq .state.reveal
curl -s $B/games/$GID/results -H "$A" | jq .awards
curl -N $B/games/$GID/events -H "$A"                   # SSE pro agenty
```
`questionIndex` v `POST /games/:id/answers` je povinný (rozhodnutí 31).

### Připojení MCP
Admin token je v `.env` (`ADMIN_TOKEN`) nebo ve výpisu při startu serveru.
```bash
# stdio (Claude Code spouští proces sám)
claude mcp add anketovac -e ANKETOVAC_URL=http://localhost:3000 -e ANKETOVAC_TOKEN=<ADMIN_TOKEN> -- node /cesta/k/anketovac/src/mcp/stdio.ts
# HTTP (server musí běžet)
claude mcp add --transport http anketovac http://localhost:3000/mcp --header "Authorization: Bearer <ADMIN_TOKEN>"
```
Claude Desktop (`claude_desktop_config.json`):
```json
{ "mcpServers": { "anketovac": { "command": "node", "args": ["/cesta/k/anketovac/src/mcp/stdio.ts"],
  "env": { "ANKETOVAC_URL": "http://localhost:3000", "ANKETOVAC_TOKEN": "<ADMIN_TOKEN>" } } } }
```
`node` musí být verze 24+ (spouští TypeScript přímo).

### CLI v kostce
```bash
node bin/anketovac.js quiz list
node bin/anketovac.js game create --quiz namornicka-zkouska --autopilot
node bin/anketovac.js game bots <id> --count 20 && node bin/anketovac.js game start <id>
node bin/anketovac.js game wait <id> --status podium && node bin/anketovac.js game results <id>
```
