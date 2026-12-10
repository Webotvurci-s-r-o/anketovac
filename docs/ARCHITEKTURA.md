# Architektura — smlouva mezi moduly

Závazné pro všechny, kdo píšou kód. Zadání je `ZADANI.md`; tady je jen *jak* to stavíme.

## Běh

- **Node 26, TypeScript bez buildu na serveru.** Server, CLI i MCP běží přímo `node soubor.ts` (nativní type stripping).
  Proto: žádné `enum`, `namespace`, parameter properties ani jiná ne-mazatelná syntaxe (`erasableSyntaxOnly`).
  Importy **vždy s příponou `.ts`** (`import { x } from './scoring.ts'`), typové importy přes `import type`.
- Frontend: Vite 8 + React 19, root `src/web`, build do `dist/web`, servíruje ho Fastify (`@fastify/static`) se SPA fallbackem.
- Typecheck: `npm run typecheck` (tsc 7, `noEmit`). Testy: Vitest 4 (`tests/unit`, `tests/integration`), Playwright (`tests/e2e`).
- DB: vestavěný `node:sqlite` (`DatabaseSync`), soubor z `DB_PATH` (default `data/anketovac.db`).

## Adresáře

```
src/shared/      sdílené typy a zod schémata (server i web i MCP) — nic node-specifického
  config.ts      DEFAULT_GAME_CONFIG (všechny konstanty bodování, autopilot, intro…) + mergeConfig()
  schemas.ts     zod 4 schémata: QuizInput, Question, GameSettings, Profile, Announce, Bots…
  types.ts       veřejné typy stavu: GameStatus, PublicGameState, PlayerView, LeaderboardEntry, GameEvent…
  avatars.ts     sada emoji (~40), 12 barev hráčů, generátor náhodného profilu
src/server/
  index.ts       vstup: načte .env (vygeneruje ADMIN_TOKEN), postaví app, vypíše LAN adresy/token/odkaz na Kapitána
  app.ts         buildApp({ dbPath, adminToken, quizzesDir?, … }) → Fastify instance (testovatelné přes inject)
  db.ts          schéma SQLite + repozitáře (quizzes, games snapshot, players, answers)
  scoring.ts     ČISTÉ funkce bodování (kap. 5) — žádné I/O, konfigurace parametrem
  engine/        GameEngine: stavový automat, časovače, autopilot, pauza, boti; emituje události
  realtime.ts    Socket.IO + SSE nad událostmi enginu
  routes/        REST /api/v1/* (zod schémata → OpenAPI přes fastify-type-provider-zod)
  bots.ts        simulovaní hráči
  quizFiles.ts   import/sledování složky quizzes/
  mcpHttp.ts     MCP Streamable HTTP na /mcp (používá src/mcp/tools.ts)
src/mcp/
  client.ts      tenký REST klient (baseUrl + admin token) — sdílí ho MCP i CLI
  tools.ts       registrace MCP nástrojů nad client.ts
  stdio.ts       `npm run mcp`
src/cli/index.ts `anketovac …` nad client.ts (bin/anketovac.js je jen wrapper)
src/web/         SPA: / a /play (hráč), /screen/:gameId (plátno), /captain (Kapitán)
```

## Stav hry

`GameStatus = 'lobby' | 'rules' | 'question_intro' | 'answering' | 'reveal' | 'scoreboard' | 'punishment' | 'podium' | 'finished'`

- Jediný zdroj pravdy je `GameEngine` na serveru. Živý stav v paměti, **snapshot do SQLite při každém přechodu**.
  Po startu serveru se rozjeté hry obnoví; `question_intro`/`answering` se pustí znovu od začátku otázky
  (odpovědi k té otázce se smažou).
- Čas: `Date.now()` na serveru. Klient dostane `phaseEndsAt` (epoch ms) a `serverNow`, odpočet si dopočítá s offsetem.
- Akce (`POST /games/:id/actions`): `start | rules | next | skip | pause | resume | lock | unlock | finish | restart`.
  `GET /games/:id` vrací `allowedActions`.
  - `rules` (lobby, když `rulesEnabled`): lobby→`rules` („Pravidla plavby“, karty z `src/shared/rules.ts`, veřejné `rules: { index, cards, autoAdvance }`); `next` = další karta, na poslední kartě (Vyplouváme!) start hry; `skip` = start hned (rozhodnutí 96).
  - `next` po poslední otázce: reveal→podium rovnou, když `finalSkipScoreboard` (výchozí). V podium `next` prochází podstavy `podium.stage`: `stands` → `table` → `awards` (jen když jsou ocenění) → finished (rozhodnutí 97).
  - `next`: reveal→scoreboard, scoreboard→další question_intro nebo podium (po každé `punishmentEvery`-té otázce nejdřív `punishment`: fáze voting → result → další otázka, rozhodnutí 92), podium→finished. Sabotáže viz rozhodnutí 91 (`src/server/sabotage.ts`, trest `src/server/punishment.ts`, REST `routes/mechanics.ts`).
  - `skip`: answering→reveal hned (ukončí odpovídání); question_intro→answering. Odpověď akce nese `transition: { action, from, to }`.
  - `finish`: kdykoli → podium (z podium → finished).
  - `restart`: hra zpět do lobby, body a odpovědi smazat, hráči zůstanou.
- Pauza je příznak `paused` (stav se nemění); zmrazí zbývající čas fáze, v `answering` zamyká odpovědi.

## Payloady a utajení správné odpovědi

- `PublicQuestion` (pro hráče a plátno) **nikdy** neobsahuje `correct`. Správné odpovědi jsou jen v `reveal` objektu,
  který existuje až ve stavech `reveal` a dál (u aktuální otázky).
- Admin (`GET /games/:id` s admin tokenem) smí vidět i správnou odpověď v `adminQuestion` — jen admin.

## Realtime

- Socket.IO, cesta `/socket.io`. Klient po připojení emitne `subscribe` `{ gameId, role: 'player'|'screen'|'captain', token? }`
  (`captain` a plátno s klávesovými zkratkami vyžadují admin token, `player` hráčský token).
- Server posílá:
  - `state` — kompletní snapshot uzpůsobený roli (`PublicGameState`, pro hráče navíc `me: PlayerView`). Posílá se po každé změně
    a hned po `subscribe` → reconnect/reload je zadarmo.
  - `event` — `{ seq, type, data, at }` se stejnými typy jako SSE (`player_joined`, `player_left`, `state_changed`,
    `answer_received`, `question_closed`, `leaderboard_updated`, `game_finished`, `announcement`, `reaction`).
  - `kicked` — jen hráči, kterého Kapitán vyhodil (`{ reason: 'kicked' }`); pak server jeho sockety odpojí. `GET /me` s tokenem vyhozeného vrací 401 `PLAYER_KICKED`.
  - `replaced` — hráč se vrátil na jiném zařízení (převzetí jménem / odkaz od Kapitána, událost `player_rejoined`); starý token vrací 401 `PLAYER_REPLACED`, sockety se odpojí. Klient při `visibilitychange` pošle `subscribe` znovu s ackem a mrtvé spojení naváže nově (rozhodnutí „Znovupřipojení“).
- SSE: `GET /api/v1/games/:id/events` (admin), `id:` = seq, podporuje `Last-Event-ID` (engine drží ring buffer událostí).
- Hráčské akce jdou přes REST (`POST /games/:id/answers`, `PATCH /me`, `POST /games/:id/reactions`), ne přes socket — parita s agenty.

## Autentizace

- Admin: `Authorization: Bearer <ADMIN_TOKEN>`. Hráč: `Authorization: Bearer <playerToken>` (z `POST /join`).
- Chyby vždy `{ "error": { "code": "SNAKE_CASE", "message": "česky" } }`.

## Konvence

- Kód, identifikátory, MCP nástroje anglicky; UI texty, chybové zprávy, docs a commity česky.
- Konstanty bodování/časování jen v `src/shared/config.ts`, nikdy natvrdo.
- Rozhodnutí zapisuj do `docs/ROZHODNUTI.md`.
- Agent ve worktree / sdíleném checkoutu: **necommituj** (commituje orchestrátor), jeden jednoduchý příkaz na Bash volání.
