# Anketovač — zadání pro agenta

Živá kvízová hra ve stylu Kahootu pro Webotvůrce. Moderátor pustí kvíz na velké obrazovce, lidi se připojí mobilem přes QR kód, odpovídají na čas a po každé otázce vidí skóre. Běží lokálně na síti, bez internetu. **Všechno, co jde udělat v UI, musí jít udělat i přes API / MCP / CLI — aplikaci budou ovládat AI agenti.**

Zadavatel: Tomáš Drdla (Webotvůrci). Jazyk UI i dokumentace: čeština, tykání.

> Body označené **[NÁVRH]** nejsou od zadavatele, navrhl je autor zadání. Implementuj je tak, jak jsou napsané, ale drž je konfigurovatelné (viz kap. 5.5) — zadavatel je může změnit.

---

## 1. Cíl a rozsah

**Co to je:** jedna aplikace (jeden proces, jeden příkaz na spuštění), která umí:

1. spravovat kvízy (sada otázek, typicky 10),
2. spustit hru, do které se hráči připojí z mobilu,
3. bodovat podle správnosti a rychlosti + streak + underdog,
4. po každé otázce ukázat skóre, na konci stupně vítězů,
5. nechat se kompletně řídit agentem (vytvořit kvíz, spustit hru, odmoderovat, vytáhnout výsledky).

**Co to není:** veřejná SaaS služba. Žádné účty, registrace, platby, cloud. Aplikace sama nevolá žádné LLM — obsah kvízů dodávají agenti zvenku přes API/MCP.

**Kde se to použije:** firemní akce, školení AI, stánek na Reshoperu, porady. Cílová velikost hry 5–50 hráčů na jedné Wi-Fi, otestovat na 100.

---

## 2. Role a obrazovky

| Role | Zařízení | URL | Co dělá |
|---|---|---|---|
| **Hráč** (posádka) | mobil | `/` → `/play` | Zadá kód hry, nastaví profil, odpovídá |
| **Plátno** (můstek) | projektor / TV, 16:9 | `/screen/:gameId` | Jen zobrazuje: lobby s QR, otázky, skóre, stupně vítězů. Bez ovládacích prvků |
| **Kapitán** (moderátor) | notebook / mobil | `/captain` | Správa kvízů, spuštění a řízení hry |
| **Agent** | — | REST / MCP / CLI | Všechno, co Kapitán, plus boti a hlášení na plátno |

Plátno a ovládání jsou schválně oddělené: na projektoru nejsou tlačítka a řídit hru může člověk z mobilu i agent bez zásahu do obrazovky. Plátno navíc umí klávesové zkratky (mezerník = další krok, `P` = pauza, `M` = ztlumit, `F` = fullscreen), pokud je v URL admin token.

---

## 3. Průběh hry

Hra je stavový automat řízený **výhradně serverem**. Klienti jen zobrazují stav a posílají akce.

```
lobby → question_intro → answering → reveal → scoreboard ─┐
            ↑                                              │ další otázka
            └──────────────────────────────────────────────┘
                                         po poslední otázce → podium → finished
```

| Stav | Plátno | Mobil hráče | Přechod dál |
|---|---|---|---|
| `lobby` | Logo, QR kód, URL, kód hry, přibývající hráči (avatar + jméno) | Profil, „Jsi na palubě, čekáme na Kapitána“ | Kapitán/agent: `start` |
| `question_intro` | Číslo otázky, text otázky, bez odpovědí (3 s) | „Připrav se…“, případně odznak Underdog ×2 | automaticky |
| `answering` | Otázka, odpovědi, odpočet, počítadlo „odpovědělo 12/20“ | Velká barevná tlačítka odpovědí (symbol + text) | čas vypršel / všichni odpověděli / `skip` |
| `reveal` | Správná odpověď, sloupcový graf rozložení odpovědí | Správně/špatně, získané body, rozpad (rychlost + streak + underdog), aktuální pořadí | Kapitán/agent: `next`, nebo autopilot |
| `scoreboard` | Průběžné pořadí s animací přeskupení, top streaky, underdog úlovky | Moje místo, body, ztráta na hráče přede mnou | `next`, nebo autopilot |
| `podium` | Stupně vítězů 3 → 2 → 1 s napětím, konfety, pak celá tabulka a ocenění | Moje umístění, statistiky, odznaky | `finish` |
| `finished` | Výsledky | Výsledky | — |

Další pravidla:

- **Skóre po každé otázce** je povinné (stav `scoreboard`), nejde vypnout.
- **Autopilot** (volitelný, per hra): `reveal` i `scoreboard` se po nastaveném čase (default 6 s a 8 s) samy přepnou dál. Bez autopilota čeká hra na `next`.
- **Pauza** jde z jakéhokoli stavu; v `answering` zastaví odpočet a zamkne odpovědi.
- **Pozdní připojení** je povolené i během hry (hráč začíná s 0 body, pomůže mu underdog). Jde vypnout zamknutím hry.
- **Odpojení / reload:** hráč má token v `localStorage`, po návratu se bez ptaní vrátí do hry se svým skóre. Plátno i Kapitán se po reloadu vrátí do aktuálního stavu.
- **Restart serveru** hru nezabije: stav se po každém přechodu ukládá a po startu se obnoví (rozjetá otázka se pustí znovu od začátku).
- **Správná odpověď se klientům neposílá dřív než ve stavu `reveal`.** Payload otázky pro hráče a plátno ji nesmí obsahovat.
- **Čas měří server.** Doba odpovědi = čas přijetí odpovědi na serveru − čas otevření otázky. Odpověď je jedna a nejde změnit. Odpověď po limitu se nepočítá.

---

## 4. Kvíz a typy otázek

Kvíz = název, popis, výchozí nastavení a seřazený seznam otázek. Uložený v DB, importovatelný/exportovatelný jako JSON (formát viz `docs/priklad-kviz.json` — ten zároveň slouží jako seed a testovací data).

Typy otázek v první verzi:

| Typ | Popis | Body |
|---|---|---|
| `choice` | 2–6 odpovědí, právě jedna správná | ano |
| `truefalse` | Pravda / Nepravda | ano |
| `poll` | Anketa, 2–6 odpovědí, žádná správná. Ukáže rozložení hlasů | ne, streak neruší ani nezvyšuje |

**Typ `poll` (anketa) byl odebrán** (rozhodnutí zadavatele, viz kap. 11 bod 3). Zůstávají `choice` a `truefalse`; datový model zůstává rozšiřitelný o další typy.

Každá otázka má: text (max 200 znaků), volitelný obrázek, odpovědi (max 80 znaků), časový limit (5–120 s, default 20), násobič bodů (`0`, `1`, `2`; default 1) a volitelné vysvětlení zobrazené v `reveal`.

Mimo rozsah první verze (navrhni datový model tak, aby šly přidat): více správných odpovědí, seřazování, textová odpověď, týmový režim.

---

## 5. Bodování

Čísla v této kapitole jsou **[NÁVRH]**; mechaniky (rychlost, streak s bowlingovými názvy, underdog) jsou od zadavatele.

### 5.1 Základ: správnost + rychlost

```
základ = round(1000 × (1 − 0,5 × t / T))      správná odpověď
základ = 0                                     špatná nebo žádná odpověď
```

`t` = doba odpovědi, `T` = časový limit otázky. Okamžitá správná odpověď = 1000, správná v poslední vteřině = 500.

### 5.2 Streak — bowlingová série

Každá správná odpověď je **Strike**. Správné odpovědi v řadě za sebou dávají bonus navíc:

| Správně v řadě | Název | Bonus |
|---|---|---|
| 1 | Strike | 0 |
| 2 | Double | +100 |
| 3 | Turkey | +200 |
| 4 | Hambone | +300 |
| 5 | Five-bagger | +400 |
| 6 a víc | Six-pack | +500 |
| všechny otázky hry | **Perfect Game** | odznak na stupních vítězů + konfety |

Špatná nebo žádná odpověď sérii vynuluje („Žlábek!“). Anketní otázky sérii neovlivňují. Aktuální sérii vidí hráč na mobilu pořád (plamínek s číslem), na plátně se série od Turkey výš vyhlašuje ve `scoreboard`.

### 5.3 Underdog

Aby měli šanci i ti vzadu: kdo je před otázkou na chvostu a odpoví správně, dostane násobek.

- poslední místo: **×2**
- zbytek spodní čtvrtiny pořadí: **×1,5**
- platí od 3. otázky a jen když hraje aspoň 4 hráči
- při shodě bodů na posledním místě jsou underdogy všichni se shodným skóre
- hráč se o tom dozví **před** otázkou (odznak „Underdog ×2 — teď, nebo nikdy“), na plátně se úspěšný underdog vyhlásí v `reveal`

### 5.4 Výsledný vzorec a pořadí

```
body za otázku = round(základ × násobič otázky × underdog) + streak bonus
```

Streak bonus se nenásobí. Pořadí: celkové body → počet správných odpovědí → nižší součet časů odpovědí.

Bodování je čistá funkce v samostatném modulu, pokrytá unit testy (hraniční časy, série přes ankety — anketa byla odebrána, viz kap. 4, shody na posledním místě, pozdní příchod).

### 5.5 Konfigurace

Všechny konstanty (1000, 0,5, tabulka streaků, násobky a hranice underdogu, od které otázky platí, časy autopilota, délka intro) jsou v jednom konfiguračním objektu s rozumnými defaulty. Jdou přepsat per kvíz i per hru přes API. Streak i underdog jdou per hra vypnout.

### 5.6 Ocenění na konci **[NÁVRH]**

Na stupních vítězů kromě top 3: Nejrychlejší prst (nejnižší průměrný čas správných odpovědí), Nejdelší série, Skokan (největší posun pořadím nahoru mezi dvěma otázkami), Underdog večera (nejvíc bodů z underdog násobků), Perfect Game.

---

## 6. Profil hráče

Hráč si při vstupu nastaví a v lobby může měnit:

- **Jméno:** 2–16 znaků, v rámci hry unikátní (při kolizi nabídni variantu), ořez mezer, escapování HTML.
- **Ikonku:** výběr ze sady cca 40 emoji, těžiště v moři a lodích (🐙 🦈 🐳 🦜 🦀 🐡 🦑 🐬 🐢 ⚓ 🧭 🏴‍☠️ 🦞 🪼 🧜 🐧 …) + pár univerzálních. Tlačítko „náhodně“.
- **Barvu:** výběr z 12 barev palety hráčů (viz `docs/brand/BRAND.md`).

Avatar = emoji v barevném kruhu. Používá se všude: lobby, skóre, stupně vítězů. Výchozí profil se vygeneruje náhodně, aby šlo vstoupit na dvě klepnutí. Profil se pamatuje v `localStorage` i pro příští hru.

Kapitán/agent může hráče přejmenovat nebo vyhodit.

---

## 7. Ovládání agenty

**Pravidlo parity:** UI Kapitána nesmí umět nic, co neumí veřejné API. UI je jen klient nad stejným REST API a stejnými websocket událostmi, které mají k dispozici agenti. Nová funkce = nejdřív endpoint, pak tlačítko.

### 7.1 REST API

- Prefix `/api/v1`, JSON, chyby jednotně `{ "error": { "code", "message" } }`.
- Admin operace chrání `Authorization: Bearer <ADMIN_TOKEN>` (token v `.env`, při prvním startu se vygeneruje a vypíše do konzole). Hráčské operace používají token hráče vydaný při `join`.
- OpenAPI specifikace generovaná z kódu na `/api/v1/openapi.json`, čitelná dokumentace na `/api/docs`.

Minimální sada:

| Oblast | Endpointy |
|---|---|
| Kvízy | `GET/POST /quizzes`, `GET/PUT/DELETE /quizzes/:id`, `POST /quizzes/import`, `GET /quizzes/:id/export`, `POST /quizzes/:id/duplicate`, `POST /quizzes/validate` |
| Otázky | `POST /quizzes/:id/questions`, `PUT/DELETE /quizzes/:id/questions/:qid`, `POST /quizzes/:id/questions/reorder` |
| Hry | `POST /games` (z kvízu + nastavení), `GET /games`, `GET /games/:id` (kompletní stav), `DELETE /games/:id` |
| Řízení hry | `POST /games/:id/actions` s `{ "action": "start" \| "next" \| "skip" \| "pause" \| "resume" \| "lock" \| "unlock" \| "finish" \| "restart" }` |
| Hráči | `GET /games/:id/players`, `PATCH/DELETE /games/:id/players/:pid` |
| Výsledky | `GET /games/:id/leaderboard`, `GET /games/:id/results` (JSON), `GET /games/:id/results.csv` |
| Plátno | `POST /games/:id/announce` — hlášení na plátno (viz 7.4) |
| Boti | `POST /games/:id/bots` — přidá N simulovaných hráčů (viz 7.5) |
| Hráčské | `POST /join` (kód hry + profil → token), `PATCH /me`, `POST /games/:id/answers` |
| Systém | `GET /health`, `GET /info` (LAN adresy, verze, běžící hry) |

`GET /games/:id` vrací vždy i `allowedActions` — seznam akcí, které jsou v aktuálním stavu povolené. Agent se tak nemusí učit stavový automat nazpaměť.

### 7.2 Události v reálném čase

Websocket pro hráče, plátno i Kapitána. Agenti navíc dostanou **SSE stream** `GET /api/v1/games/:id/events` (admin token) se stejnými událostmi: `player_joined`, `player_left`, `state_changed`, `answer_received` (bez obsahu odpovědi pro ne-adminy), `question_closed`, `leaderboard_updated`, `game_finished`. Každá událost nese pořadové číslo; po výpadku jde navázat přes `Last-Event-ID`.

### 7.3 MCP server

Součást repa, tenká vrstva nad REST API. Dva transporty: stdio (`npm run mcp`) a HTTP na `/mcp` běžící aplikace. Názvy a popisy nástrojů anglicky, obsah česky.

Nástroje: `list_quizzes`, `get_quiz`, `create_quiz` (celý kvíz jedním voláním), `update_quiz`, `add_question`, `update_question`, `delete_question`, `validate_quiz`, `delete_quiz`, `create_game`, `get_game_state`, `control_game` (akce z 7.1), `wait_for_state` (zablokuje do změny stavu nebo timeoutu — aby agent nemusel pollovat), `list_players`, `kick_player`, `rename_player`, `get_leaderboard`, `get_results`, `announce`, `add_bots`, `get_join_info` (URL, kód, QR jako PNG/data URL).

Cílový scénář, který musí projít end-to-end jen přes MCP: *„Udělej kvíz o 10 otázkách na téma X, spusť hru, počkej, až se připojí lidi, odmoderuj ji a pošli mi výsledky.“*

### 7.4 Hlášení z můstku

`announce` zobrazí na plátně (volitelně i na mobilech) krátkou zprávu jako výrazný banner: `{ text, durationSec, target: "screen" | "players" | "all", style: "info" | "hype" }`. Agent díky tomu může hru živě komentovat („Pavel má Turkey a nikdo ho nestíhá!“). Max 140 znaků, fronta zpráv, nepřekrývá odpovědi.

### 7.5 Boti

Simulovaní hráči běžící na serveru: náhodné jméno/ikonka/barva, nastavitelná úspěšnost (0–1) a rozsah reakční doby. Slouží agentům k testování a k předvedení bez publika. Na plátně jsou nenápadně označení. Jdou hromadně odebrat.

### 7.6 CLI

`anketovac` (bin v `package.json`) nad REST API, výstup čitelný pro lidi, s `--json` strojový:

```
anketovac serve
anketovac quiz list | show <id> | import <soubor.json> | export <id> | validate <soubor.json>
anketovac game create --quiz <id> [--autopilot] | state <id> | start|next|skip|pause|resume|finish <id>
anketovac game players <id> | results <id> [--csv] | bots <id> --count 20
anketovac announce <id> "text"
```

### 7.7 Kvízy jako soubory

Složka `quizzes/` v repu: každý `*.json` se při startu (a při změně souboru) naimportuje. Agent tak může kvíz jen zapsat na disk. Kolize řeš přes `slug`; soubor je zdroj pravdy pro kvízy, které z něj vznikly.

---

## 8. Design

Detailní tokeny, paleta a obrazové podklady: **`docs/brand/BRAND.md`** a `docs/brand/*.png`. Než začneš psát UI, přečti si je a prohlédni obrázky.

**Směr:** noční moře. Tmavý základ Oxford Blue, zářivý Aquamarine jako hlavní akcent, vlnky jako oddělovače, kocábka Webotvůrců jako maskot. Hravé, sebevědomé, žádný generický „dashboard“. Na akci to má vypadat jako hotová herní show, ne jako interní nástroj.

**Povinné prvky:**

- Font Plus Jakarta Sans (ExtraBold pro nadpisy a čísla), hostovaný lokálně — žádné CDN, žádný Google Fonts request.
- Zaoblení 16 px (karty) a 8 px (menší prvky), tlačítka ve stylu brandkitu (verzálky, šipka v kroužku).
- Odpovědi mají barvu **a** symbol (kormidlo, kompas, kotva, plachetnice; pro 5.–6. odpověď maják a palma) — rozlišení nesmí stát jen na barvě. Symboly v outline stylu podle `ikony-styl.png`.
- Námořní slovník v textech: paluba, posádka, Kapitán, „Vyplout“, „Všichni na palubě?“. S mírou — vtip ano, šaráda ne.
- Logo Webotvůrců v lobby a na stupních vítězů.

**Hravost a wow:**

- Skóre po otázce jako **regata**: avatary plují na vlnách, při změně pořadí se lodě předjíždějí (animované přeskupení, ne střih). Top 5 velké, zbytek kompaktně, vždy vidět kdo poskočil a o kolik.
- Odpočet, který ke konci zrychluje a mění barvu; počítadlo odpovědí naskakující v reálném čase.
- `reveal`: správná odpověď se rozsvítí, špatné potemní, sloupce grafu vyrostou.
- Mobil po odpovědi: správně = zelená vlna + body naskakující po složkách (rychlost → streak → underdog); špatně = krátké zatřesení a „Žlábek!“. Vibrace přes Vibration API, kde je.
- Streaky: plamínek u avataru rostoucí se sérií; Turkey a výš dostane vlastní hlášku na plátně.
- Stupně vítězů: postupné odhalení 3 → 2 → 1, konfety, kocábka připlouvá s vítězem.
- Zvuky na plátně (tikání, gong konce času, fanfára): vlastní nebo CC0, uložené lokálně, jdou ztlumit, default zapnuto. Mobily jsou potichu.
- Lobby: hráči můžou posílat emoji reakce, které vylétnou na plátně.

**Použitelnost:**

- Mobil: ovládání jedním palcem, tlačítka odpovědí přes celou šířku, min. 64 px vysoká, funguje od šířky 320 px, žádné scrollování během odpovídání.
- Plátno: čitelné z 10 metrů na 1080p projektoru — otázka min. 56 px, odpovědi min. 36 px, vysoký kontrast.
- Respektuj `prefers-reduced-motion`. Kontrast textu min. WCAG AA.
- Uspávání displeje: Screen Wake Lock API na mobilu i plátně.

---

## 9. Technické řešení

**[NÁVRH]** stacku — pokud máš pádný důvod pro jiný, napiš ho do `docs/ROZHODNUTI.md` a pokračuj; neptej se.

- **Jeden Node.js proces** (aktuální LTS), TypeScript všude, sdílené typy mezi serverem a klientem.
- Server: Fastify + websockety s automatickým reconnectem (Socket.IO nebo ekvivalent).
- Data: SQLite v souboru `data/anketovac.db` (kvízy, hry, hráči, odpovědi, výsledky). Živý stav hry v paměti, snapshot do DB při každém přechodu stavu.
- Frontend: React + Vite, jedna SPA se třemi vstupy (`/play`, `/screen`, `/captain`), build servírovaný stejným serverem. Animace Motion / CSS.
- MCP: oficiální TypeScript SDK.
- Verze knihoven si ověř v aktuální dokumentaci, nepiš je z hlavy.

**Provoz v lokální síti:**

- Server poslouchá na `0.0.0.0`, port z `.env` (default 3000).
- Při startu vypíše do konzole všechny LAN adresy, admin token a odkaz na Kapitána.
- QR kód v lobby vede na `http://<LAN-IP>:<port>/?k=<kód>` — kód hry se předvyplní. Když má stroj víc síťových rozhraní, Kapitán vybere, které se použije; jde přepsat proměnnou `PUBLIC_URL`.
- Kód hry: 6 číslic.
- **Nulová závislost na internetu za běhu:** fonty, ikony, zvuky i QR generátor jsou součást buildu.
- Spuštění: `npm install && npm run build && npm start`. Vývoj: `npm run dev`.
- HTTP stačí (žádné HTTPS). Wake Lock a vibrace na ne-HTTPS adresách v některých prohlížečích nefungují — ošetři to tiše, bez chybových hlášek.

**Bezpečnost (úměrně lokální síti):** admin token, hráčské tokeny, validace všech vstupů (schémata sdílená s OpenAPI), rate limit na `join` a `answers`, escapování jmen, jedna odpověď na hráče a otázku vynucená serverem.

**Kvalita:**

- Unit testy: bodování, stavový automat, validace kvízu.
- Integrační test: celá hra přes REST s boty (10 otázek, 30 botů) — ověří pořadí, streaky, underdog, export.
- E2E (Playwright): hráč na mobilním viewportu projde vstup → odpověď → výsledek; plátno projde všechny stavy.
- Zátěžový skript: 100 botů, žádná ztracená odpověď, přechod stavu u všech klientů do 300 ms.
- `README.md` (česky): spuštění, jak pustit hru za 2 minuty, jak připojit MCP do Claude Code / Claude Desktop, příklady volání API.

---

## 10. Postup práce

Pracuj po etapách, po každé commit a krátký zápis do `docs/STAV.md` (co je hotové, co ne, jak to vyzkoušet). API-first: UI vzniká až nad hotovým API.

1. **Jádro** — datový model, import/validace kvízu, stavový automat, bodování + testy, REST API, OpenAPI, boti. Hra jde celá odehrát jen přes `curl`.
2. **Realtime + funkční UI** — websockety, SSE, hráč / plátno / Kapitán bez ozdob, QR, reconnect.
3. **Agentní vrstva** — MCP server, CLI, `announce`, `wait_for_state`, sledování složky `quizzes/`. Scénář z 7.3 projde.
4. **Design a zábava** — brand, regata, animace, zvuky, stupně vítězů, ocenění. Před touto etapou si znovu projdi kap. 8 a `docs/brand/`.
5. **Editor kvízů v UI, exporty, README, zátěžový test.**

### Hotovo znamená

- [ ] `npm start` na čistém stroji bez internetu → hra s `docs/priklad-kviz.json` jde odehrát od QR po stupně vítězů.
- [ ] 3 mobily + plátno na jedné Wi-Fi: vstup, profil (jméno, ikonka, barva), odpovědi, skóre po každé otázce.
- [ ] Bodování odpovídá kap. 5; streak i underdog jsou vidět hráči i na plátně.
- [ ] Agent přes MCP zvládne scénář z 7.3 bez sáhnutí do UI.
- [ ] Každá akce z UI Kapitána má protějšek v REST, MCP i CLI.
- [ ] Reload mobilu, plátna i restart serveru uprostřed hry hru nerozbije.
- [ ] Správná odpověď není v síťové komunikaci klienta před `reveal`.
- [ ] Vizuál drží `docs/brand/BRAND.md`, plátno je čitelné z dálky, mobil ovladatelný jedním palcem.
- [ ] Testy z kap. 9 procházejí.

---

## 11. Otevřené body na zadavatele

Neblokují práci — jeď podle návrhu, zadavatel potvrdí nebo změní:

1. Čísla bodování (5.1–5.3), hlavně výklad underdogu: poslední ×2, spodní čtvrtina ×1,5. → rozhodnuto: ponecháno beze změny (poslední ×2, spodní čtvrtina ×1,5).
2. Bowlingové názvy sérií (Double, Turkey, Hambone…) vs. vlastní námořní. → rozhodnuto: bowlingové názvy ponechány.
3. Typ otázky „anketa bez správné odpovědi“ — nechat, nebo jen kvíz? → rozhodnuto: anketa se odebírá, zůstávají jen `choice` a `truefalse`.
4. Stack (Node + TypeScript + React + SQLite). → rozhodnuto: stack ponechán.
5. Logo ve vektoru: v `docs/brand/` jsou jen PNG výřezy z brandkitu. Do `assets/brand/` je potřeba dodat SVG loga a kocábky; do té doby použij PNG.
