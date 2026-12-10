# Anketovač

Živá kvízová hra ve stylu Kahootu pro Webotvůrce. Moderátor pustí kvíz na velké obrazovce, hráči se připojí mobilem přes QR kód, odpovídají na čas a po každé otázce vidí skóre. Běží lokálně na síti a po instalaci nepotřebuje internet: fonty, ikony, zvuky i generátor QR kódů jsou součástí buildu.

Hru ovládají lidé i AI agenti. Všechno, co umí Kapitán v UI, jde i přes REST API, MCP a CLI. Server je jediný zdroj pravdy: stav hry, čas i bodování řeší on a správná odpověď se klientům neposílá dřív než ve stavu `reveal`.

## Požadavky

- Node.js 24 nebo novější (vyvíjeno na 26). Server, CLI i MCP spouští TypeScript přímo, bez build kroku.
- Při instalaci závislostí internet potřebuješ, za běhu už ne (jen pro volitelný veřejný přístup přes Cloudflare tunel; aplikace sama z internetu nic nenačítá).
- Pro veřejný přístup `cloudflared` (viz Rychlý start), nebo Docker.

## Rychlý start

### Lokálně (místní síť i veřejně přes Cloudflare)

```bash
npm ci            # závislosti (jednou)
npm run setup     # vytvoří .env, vygeneruje admin token, zeptá se na tunel a název akce
npm run build     # sestaví frontend (po každé aktualizaci)
npm start         # spustí server
```

`npm run setup -- --yes` se nic neptá a vezme hodnoty z env proměnných (jinak výchozí). Bez `setup` to funguje taky: při prvním `npm start` se `.env` vytvoří ze šablony a admin token se vygeneruje sám.

Při startu server vypíše veřejnou adresu, adresy v síti, admin token a odkaz na Kapitána:

```
  Veřejná adresa (Cloudflare tunel quick):
    https://nahodna-slova.trycloudflare.com   ← sem se připojí kdokoli
  Adresy v síti:
    http://192.168.1.20:3000   (en0)
  Admin token:
    …
  Kapitán:
    https://nahodna-slova.trycloudflare.com/captain#token=…
```

Když běží tunel (výchozí `quick`) nebo `NODE_ENV=production`, server vypíše výrazné upozornění, že je hra veřejná, token ukáže jen zkráceně (Kapitán se přihlásí tokenem z `.env`) a platí bezpečné výchozí hodnoty (viz Bezpečnost). Ukázka výše s celým tokenem platí jen pro `TUNNEL=off`.

Vývoj (server se sleduje a restartuje, k tomu Vite dev server): `npm run dev`. Ve vývoji je tunel vypnutý, zapneš ho `TUNNEL=quick npm run dev`.

### Veřejně přes Cloudflare tunel

Výchozí `TUNNEL=quick` udělá všechno sám: server po startu spustí `cloudflared tunnel --url http://127.0.0.1:$PORT`, z jeho výstupu přečte veřejnou adresu `https://….trycloudflare.com` a použije ji v QR kódu i v odkazech. Nepotřebuješ účet ani nastavení routeru. Hráči se připojí odkudkoli; hra (Kapitán, plátno, mobily) jede přes WebSocket (Socket.IO), který quick tunel podporuje (ověřeno).

- **Instalace cloudflared:** macOS `brew install cloudflared`, Debian/Ubuntu `sudo apt install cloudflared` (repozitář pkg.cloudflare.com), Windows `winget install --id Cloudflare.cloudflared`. Když chybí, server to napíše a běží dál jen v místní síti.
- **Quick tunel = rychlé vyzkoušení a menší akce.** Cloudflare u něj uvádí: bez záruky dostupnosti, limit 200 souběžně rozpracovaných požadavků, **bez podpory SSE** a při každém startu jiná adresa (bývá dosažitelná až po desítkách sekund až 2 minutách, do té doby Cloudflare vrací 530). Hře to nevadí (WebSocket), SSE stream pro agenty (`/games/:id/events`) přes quick tunel nepoužívej — agenti mají long-poll `/games/:id/wait` nebo MCP.
- **Produkce a větší akce = pojmenovaný tunel** (`TUNNEL=named`, níže): stálá doména, podpora SSE, bez limitu quick tunelu.
- **Vlastní doména (`TUNNEL=named`):** v Cloudflare Zero Trust → Networks → Tunnels založ tunel, u *Public hostname* nastav službu `http://localhost:3000` a token dej do `.env`:

  ```
  TUNNEL=named
  CLOUDFLARE_TUNNEL_TOKEN=eyJ…
  PUBLIC_URL=https://kviz.example.cz
  ```

- **Jen místní síť:** `TUNNEL=off`.
- Stav tunelu: `anketovac tunnel`, `GET /api/v1/system/tunnel` (admin), MCP `get_tunnel_status`, v Kapitánovi u výběru adresy pro QR kód. Token tunelu se nikde nevrací ani nevypisuje.
- Proces `cloudflared` server hlídá: když spadne, restartuje ho (čekání 1 s, 2 s, 4 s … až 60 s) a při vypnutí serveru ho ukončí.

### Docker

```bash
cp .env.example .env            # volitelně uprav (BRAND_NAME, PUBLIC_URL, …)
docker compose up -d --build    # aplikace na http://127.0.0.1:3000 (jen tento stroj)
docker compose exec app cat /app/data/admin-token   # admin token (když jsi nenastavil ADMIN_TOKEN)
```

S vlastní doménou přes pojmenovaný tunel (služba `cloudflared` vedle aplikace; v Cloudflare nastav *Public hostname* → `http://app:3000`):

```bash
# v .env: CLOUDFLARE_TUNNEL_TOKEN=… a PUBLIC_URL=https://kviz.example.cz
docker compose --profile tunnel up -d --build
```

Port se ve výchozím stavu publikuje **jen na loopback** (`127.0.0.1`) — veřejný přístup jde přes tunel a origin nemá být dostupný mimo něj. Pro hru v místní síti bez tunelu dej do `.env` `HOST_BIND=0.0.0.0`. Aplikace věří hlavičce `CF-Connecting-IP` jen od kontejneru `cloudflared` s pevnou adresou v izolované síti `tunnel` (`TRUST_PROXY=172.31.250.2`, podsíť `TUNNEL_SUBNET=172.31.250.0/29`; když koliduje s tvou sítí, změň `TUNNEL_SUBNET`, `CLOUDFLARED_IP` a `TRUST_PROXY` spolu).

**Vlastní kvízy** do image nepatří (soukromé `quizzes/private/` a `*.xlsx` jsou v `.dockerignore`); připoj je jako volume — v `docker-compose.yml` odkomentuj `- ./quizzes:/app/quizzes:ro` (nebo jinou složku).

Image je `node:26.15.0-slim` a `cloudflare/cloudflared:2026.11.1` (připnuté verze, aktualizuj řízeně), běží pod neprivilegovaným uživatelem `node`, data (SQLite a vygenerovaný token) jsou ve volume `anketovac-data` (`/app/data`). Healthcheck volá `/healthz`. V Dockeru nastav `PUBLIC_URL` (jinak by QR kód vedl na vnitřní adresu kontejneru). Quick tunel v Dockeru: `docker run --rm --network host cloudflare/cloudflared tunnel --url http://localhost:3000` a vypsanou adresu dej do `PUBLIC_URL`, nebo použij `npm start` mimo Docker.

## Konfigurace (`.env`)

Šablona s komentáři je v `.env.example`. Soubor `.env` se načítá při startu (proměnné prostředí mají přednost).

| Proměnná | Výchozí | K čemu |
|---|---|---|
| `PORT` | `3000` | Port serveru |
| `HOST` | `0.0.0.0` | Na jakém rozhraní server poslouchá |
| `NODE_ENV` | — | `production` = veřejné nasazení (viz Bezpečnost) |
| `ADMIN_TOKEN` | vygeneruje se | Token pro Kapitána, API, MCP a CLI. Při prvním startu se vytvoří a zapíše do `.env` |
| `ADMIN_TOKEN_FILE` | — | Kam vygenerovaný token uložit místo `.env` (Docker: `/app/data/admin-token`) |
| `DB_PATH` | `data/anketovac.db` | Soubor SQLite databáze |
| `LOG_LEVEL` | `warn` (produkce `info`) | Úroveň logování (`?token=` v adrese požadavku se v logu maskuje) |
| `LOG_REQUESTS` | mimo produkci ano | `1` = logovat každý HTTP požadavek i v produkci |
| `TUNNEL` | `quick` | `quick` (trycloudflare.com), `named` (vlastní doména), `off` (jen LAN) |
| `CLOUDFLARE_TUNNEL_TOKEN` | — | Token pojmenovaného tunelu (jen `TUNNEL=named`) |
| `CLOUDFLARED_BIN` | `cloudflared` | Cesta k binárce cloudflared |
| `PUBLIC_URL` | adresa tunelu / první LAN adresa | Adresa v QR kódu; u `named` tvoje doména |
| `TRUST_PROXY` | s tunelem `loopback`, jinak nic (Docker: IP `cloudflared`) | Komu věřit `X-Forwarded-*` a `CF-Connecting-IP` (`loopback`, `private`, `all`, IP, CIDR). Věř co nejužšímu rozsahu. |
| `CORS_ORIGINS` | LAN `*`, s tunelem / v produkci jen vlastní origin | Cizí weby, které smí volat API z prohlížeče |
| `REJOIN_BY_NAME` | LAN zapnuto, s tunelem / v produkci vypnuto | Návrat odpojeného hráče jen podle jména (viz Návrat do hry) |
| `FINISHED_GAME_RETENTION_HOURS` | `72` | Dokončené hry starší než tolik hodin se nedrží v paměti (data zůstávají v DB); `0` = bez limitu |
| `JOIN_RATE_LIMIT` | `10` (s tunelem `120`) | Pokusů o vstup do hry (`POST /join`) za minutu na IP |
| `MAX_PLAYERS_PER_IP` | `4` (s tunelem `200`, celá kancelář sdílí jednu IP) | Nejvíc lidských hráčů z jedné IP v jedné hře (`0` = bez stropu) |
| `RATE_LIMIT_ALLOW_LOOPBACK` | vypnuto | `1` = localhost se nelimituje (zátěžový test, E2E, vývoj) |
| `MAX_ACTIVE_GAMES` | LAN bez stropu, s tunelem / v produkci `20` | Nejvíc rozehraných her naráz |
| `HTTP_RATE_LIMIT` | `3000` | Požadavků na `/api` a `/mcp` z jedné IP za minutu, počítá se před ověřením tokenu (admin token výjimka; `0` = vypnuto) |
| `PUBLIC_READ_RATE_LIMIT` | `120` | Veřejné čtení hry podle kódu (stav, pořadí, join-info) z jedné IP za minutu |
| `SOCKET_MAX_PER_IP` / `SOCKET_MAX_TOTAL` | `300` / `2000` | Strop Socket.IO spojení z jedné IP / celkem (`0` = bez stropu) |
| `SOCKET_MSG_RATE_LIMIT` / `SOCKET_MAX_BUFFER_KB` | `30` / `8192` | Zpráv od klienta na socket za 10 s; nevyřízená data pomalého klienta (víc = odpojení) |
| `SSE_MAX_STREAMS` / `SSE_MAX_BUFFER_KB` | `50` / `2048` | Strop souběžných SSE streamů; buffer pomalého odběratele (víc = odpojení) |
| `HTTP_REQUEST_TIMEOUT_MS` / `HTTP_CONNECTION_TIMEOUT_MS` | `30000` / `180000` | Timeout příjmu požadavku (proti slowloris) a nečinného spojení |
| `MAX_PLAYERS_PER_GAME` | podle hry (200) | Tvrdý strop hráčů ve hře, přebije nastavení kvízu i hry |
| `BRAND_NAME` | `Anketovač · Webotvůrci` | Název akce v titulku stránky |
| `BRAND_LOGO_URL` / `BRAND_LOGO_FILE` | logo Webotvůrců | Vlastní logo (URL, nebo soubor servírovaný na `/branding/logo`) |
| `BRAND_ACCENT_COLOR` / `BRAND_BACKGROUND_COLOR` | barvy Webotvůrců | Akcent a pozadí, `#rrggbb` |
| `GAME_DEFAULTS` | — | JSON s výchozím nastavením nových her, např. `{"autopilot":true}` (pod nastavením kvízu) |

Admin token najdeš ve výpisu při startu a v `.env` (`ADMIN_TOKEN=…`). Adresu v QR kódu jde změnit i za běhu: `anketovac public-url <ip|url>` nebo `PUT /api/v1/system/public-url`. Pořadí priorit: přepis za běhu, běžící tunel, `PUBLIC_URL`, první LAN adresa. Vzhled jde přečíst přes `GET /api/v1/branding`.

Nikomu nedávej admin token. Hráči ho nepotřebují, dostanou vlastní token při vstupu do hry.

## Bezpečnost

- **Admin jen s tokenem:** všechny ovládací endpointy, SSE `/api/v1/games/:id/events`, MCP `/mcp` i Socket.IO role `captain` chtějí `ADMIN_TOKEN` (test `tests/integration/deploy.test.ts` projde všechny cesty z OpenAPI). Bez tokenu jde jen hráčská část (vstup do hry, odpovědi s tokenem hráče) a veřejný pohled plátna bez správných odpovědí.
- **Veřejný režim = `NODE_ENV=production` NEBO běžící tunel (`quick`/`named`):** slabý `ADMIN_TOKEN` (méně než 24 znaků, „changeme…“) zastaví start; token se v logu ukáže jen zkráceně; CORS jen vlastní origin; nejvýš 20 rozehraných her; návrat hráče jen podle jména vypnutý; admin token v `?token=` u SSE neprojde. Server při startu jasně vypíše, že je hra veřejná. `NODE_ENV=production` navíc přepne logy na JSON bez IP adres hráčů.
- **Limity před autentizací:** globální strop požadavků na skutečnou IP (`HTTP_RATE_LIMIT`, štědrý kvůli firemní NAT), limity odpovědí a reakcí se klíčují až ověřeným tokenem hráče (vymyšlené tokeny jdou na IP), veřejné čtení hry podle kódu má vlastní limit, `/mcp` ověří admin token ještě před načtením těla, timeouty příjmu požadavku.
- **Socket.IO:** strop spojení na IP i celkem, limit zpráv na socket, zprávy max. 64 kB, opakovaný `subscribe` téže hry dostane snapshot nejvýš jednou za sekundu a historii jen jednou, pomalí klienti se odpojí.
- **SSE pro agenty:** preferuj `Authorization: Bearer`; pro EventSource si vyžádej krátký ticket (`POST /api/v1/games/:id/events/ticket`, MCP `create_events_ticket`, CLI `game events-ticket`) a použij `?ticket=` — platí 60 s a jen pro stream té hry. Strop souběžných streamů, pomalý odběratel se odpojí.
- **Logy:** citlivé query parametry (`token`, `ticket`, `r` z odkazu pro návrat …, i URL-enkódované) se v záznamu požadavku nahradí `***`.
- **Soubory:** `.env` a soubor s tokenem se při startu zpřísní na `0600`, nový datový adresář je `0700`, databáze `0600` (kde to OS dovolí).
- **Hlavičky:** Content-Security-Policy (jen vlastní skripty, `frame-ancestors 'none'`), `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy`, za HTTPS (tunel) i HSTS.
- **Za tunelem:** skutečná IP hráče se bere z `CF-Connecting-IP`, ale jen od důvěryhodné proxy (`TRUST_PROXY`); rate limit joinů a strop hráčů na IP tak platí pro každého hráče zvlášť a hlavičku nejde podvrhnout z místní sítě.
- **Limity:** těla požadavků 64 kB (kvízy a MCP 8 MB), rate limit joinů, odpovědí a reakcí, strop hráčů na IP i na hru, strop rozehraných her.
- Token hráče i admina jde v hlavičce `Authorization: Bearer …` (žádné cookies). Admin token v adrese Kapitána (`#token=`) je ve fragmentu, takže se neposílá na server ani do logů a Kapitán ho z adresního řádku hned smaže.
- `/healthz` (bez autorizace) vrací jen `{ "ok": true }`.

## Zálohy dat

**Retence:** dokončené hry starší než `FINISHED_GAME_RETENTION_HOURS` (výchozí 72 h) server nedrží v paměti — při startu je nenačte a za běhu je uvolní. Data (hráči, odpovědi, výsledky) **zůstávají v databázi**; hra se znovu načte při přístupu podle ID (`GET /api/v1/games/<id>/results`), jen v seznamu her na Kapitánském můstku už není. Mazat staré hry jde ručně (`DELETE /api/v1/games/<id>`, CLI `game delete`).

Všechno (kvízy z API, hry, hráči, odpovědi, nastavení) je v jednom souboru SQLite `DB_PATH` (výchozí `data/anketovac.db`). Kvízy ze složky `quizzes/` jsou soubory v repu.

```bash
# za běhu, konzistentně (SQLite online backup)
sqlite3 data/anketovac.db ".backup 'zaloha-$(date +%F).db'"
# Docker
docker compose exec app node -e "new (require('node:sqlite').DatabaseSync)('/app/data/anketovac.db').exec(\"VACUUM INTO '/app/data/zaloha.db'\")"
docker compose cp app:/app/data/zaloha.db .
```

Obnova: zastav server, nahraď soubor databáze zálohou (a smaž `*.db-wal`, `*.db-shm`), spusť server. Kvízy jde zálohovat i jednotlivě: `anketovac quiz export <id> --out kviz.json`.

## Aktualizace

```bash
git pull
npm ci
npm run build
# restartuj server (Ctrl+C a npm start; hry se při vypnutí uloží a po startu obnoví)
```

Docker: `git pull && docker compose up -d --build`. Data ve volume zůstanou. Při vypnutí (SIGTERM) server ukončí tunel, zavře spojení a uloží snapshot všech her do SQLite.

Licence: repozitář zatím nemá soubor LICENSE — o licenci před zveřejněním rozhodne vlastník.

## Jak pustit hru za 2 minuty

1. Spusť server (`npm start`) a otevři odkaz na Kapitána z výpisu: `http://<adresa>:3000/captain#token=<ADMIN_TOKEN>`. Token se z adresního řádku sám uklidí.
2. Na přehledu klikni u kvízu na **Spustit hru** (hned po prvním startu tam je ukázková Námořnická zkouška). Otevře se formulář **Nová hra**: zapni nebo vypni autopilot (a nastav jeho časy), případně streak a underdog, a v sekci **Připojení posádky** vyber síťové rozhraní, jehož adresa půjde do QR kódu. Volba platí pro celý server a pamatuje se i pro příští hru.
3. Klikni na **Založit hru**. Dostaneš 6místný kód a obrazovku řízení hry.
4. V horní liště řízení klikni na **Otevřít plátno**. Plátno se otevře v nové záložce (`/screen/<id hry>`, s tokenem v `#token=`, takže fungují klávesové zkratky), přetáhni ji na projektor. Odkaz na plátno i na vstup hráčů vypíše i `anketovac game join-info <id>` (pole `screenUrl` a `url`).
5. Hráči naskenují QR kód z plátna. Vede na `http://<adresa>:3000/?k=<kód>` a kód hry je předvyplněný. Stačí zvolit jméno (nebo nechat náhodné) a klepnout na **Nastoupit na palubu**.
6. Když jsou všichni na palubě, klikni v Kapitánovi na **Vyplout!** (tlačítko je neaktivní, dokud není na palubě aspoň jeden hráč nebo bot). Se zapnutým autopilotem pak hra jede sama, jinak postupuješ tlačítkem **Další**.

Bez publika to jde i bez mobilů: přidej boty v Kapitánovi na záložce **Boti**, nebo příkazem `anketovac game bots <id> --count 20`.

## Role a obrazovky

| Role | Zařízení | URL | Co dělá |
|---|---|---|---|
| Hráč (posádka) | mobil | `/` (kód v `?k=`), `/play` | Zadá kód, nastaví profil (jméno, ikonka, barva), odpovídá |
| Plátno (můstek) | projektor / TV, 16:9 | `/screen/:gameId` | Jen zobrazuje: lobby s QR, otázky, skóre, stupně vítězů. Bez ovládacích prvků |
| Kapitán (moderátor) | notebook / mobil | `/captain` | Správa kvízů, spuštění a řízení hry |
| Agent | – | REST, MCP, CLI | Všechno jako Kapitán, navíc boti a hlášení na plátno |

Plátno je schválně bez tlačítek. Když je v URL admin token (`/screen/<id>#token=…`, což dělá tlačítko **Otevřít plátno**), fungují klávesové zkratky:

| Klávesa | Akce |
|---|---|
| Enter, mezerník, `→`, klik na plátno | další krok: v lobby nejdřív „Pravidla plavby“ (`rules`), pak `start`, jinak `next`, jinak `skip` (podle toho, co hra zrovna povolí); ve stavu `finished` Enter vrátí na spouštěč (nová hra) |
| `S` | jen v pravidlech plavby: přeskočit zbylé karty a hned vyplout |
| `P` | pauza / pokračování |
| `M` | ztlumit / zapnout zvuk |
| `F` | celá obrazovka |

`M` a `F` fungují i bez tokenu, Enter, mezerník, šipka, klik a `P` ne. Token plátno vezme z `#token=`, a když v hashi není, z uložení Kapitána v prohlížeči. Když token neplatí, plátno to ukáže v rohu a ovládací klávesy vypne.

### Hra z jedné obrazovky

Stačí jedna záložka na počítači s projektorem, Kapitán není potřeba:

1. Otevři `http://<adresa>:<port>/screen#token=…` (řádek „Plátno“ ve výpisu serveru po startu, nebo tlačítko **Hrát z plátna** na přehledu Kapitána).
2. Spouštěč nabídne rozehrané hry a kvízy. `↑` `↓` vybírají, `Enter` (nebo klik) založí hru a otevře plátno s QR kódem.
3. Hráči se připojí QR kódem. `Enter` pak posouvá hru: spustit, ukončit odpovídání, výsledky, další otázka… Nápověda „Enter ▸ …“ v pravém dolním rohu říká, co se stane. Po konci hry `Enter` vrátí na spouštěč.

Průběh hry: `lobby` → `rules` → `question_intro` → `answering` → `reveal` → `scoreboard` → (další otázka, nebo) `podium` → `finished`. Po poslední otázce jde reveal rovnou na stupně vítězů (`finalSkipScoreboard`, výchozí zapnuto) a celková tabulka přijde až po nich. Akce pro řízení hry: `start`, `rules`, `next`, `skip`, `pause`, `resume`, `lock`, `unlock`, `finish`, `restart`. `GET /games/:id` vrací vždy i `allowedActions`, takže se stavový automat nemusíš učit nazpaměť.

### Pravidla plavby a konec hry

Po prvním Enteru v lobby plátno (a stejně i mobily) ukáže **Pravidla plavby**: karty Rychlost = body, Série, Dělové koule (jen když jsou sabotáže zapnuté) a Trest pro posledního (jen když je zapnutý a kvíz je dost dlouhý), pak „Vyplouváme!“. Karty se posouvají Enterem nebo samy po `rulesCardSec` (7 s; na poslední kartě pravidel se bez autopilota čeká na Enter), `S` je přeskočí. Vypnout: `rulesEnabled: false` (pak Enter v lobby rovnou spustí hru). Karty jsou datově v `src/shared/rules.ts`, nová mechanika = nová položka v `RULE_CARDS`.

Konec hry: poslední reveal → **stupně vítězů** → Enter **celková tabulka** → Enter **ocenění posádky** (odhalují se po jednom) → Enter konec (shrnutí: stupně, ocenění, tabulka). Hráč na mobilu uvidí kartu **Tvoje plavba** (místo, body, správně, nejlepší série, nejrychlejší odpověď, výstřely a zásahy, nejhorší místo a svá ocenění).

### Styl hry: Klasika, Standard, Párty

Výchozí hra (**Standard**) je přímočarý kvíz s dělovými koulemi a záchranou z prkna. **Klasika** je jen kvíz, **Párty** zapne i všechno níže (posádky, rozkaz, Král moří, truhly, kolo štěstí, zvraty). Předvolba jen nastaví přepínače, jednotlivě jdou dál měnit. Kapitán: „Styl hry“ při zakládání hry; API `POST /games { "preset": "classic" | "standard" | "party" }` a `GET /presets`; MCP `create_game` (`preset`) a `list_presets`; CLI `game create --preset party`, `game presets`.

### Posádky, kapitánský rozkaz, Král moří, štít a zrcadlo (Párty)

- **Posádky:** v lobby hráči na mobilu hlasují „⚓ V posádkách“ / „🦜 Každý sám“ (remíza = posádky, pod 4 hráči vždy každý sám). Při pravidlech se náhodně a vyváženě rozdělí do 2–4 posádek (Krabi 🦀, Žraloci 🦈, Chobotnice 🐙, Papoušci 🦜), skóre posádky je **průměr** bodů členů. Plátno ukáže regatu posádek a stupně posádek, nejlepší jednotlivec je Král moří. Kapitán (nebo agent) může režim vynutit: `config.teamMode` `vote` | `teams` | `solo`, `POST /games/:id/teams`.
- **Kapitánský rozkaz:** po každé 2. otázce vybere lídr na mobilu za 8 s rozkaz na příští otázku (jinak los): 💰 dvojnásobné body, 🐙 kraken (ostatním −5 s na odpověď, body se nemění), 🌫️ mlha (ostatním zakryje odpovědi na 3 s), 🏆 bonanza (+500 nejrychlejší správné odpovědi), 🛡️ štít pro kapitána. Enter během výběru rozkaz vylosuje hned.
- **Král moří:** vítěz hry vydá na mobilu královský výnos, který platí jako rozkaz na 1. otázku **příští** hry.
- **Štít a zrcadlo:** po správné odpovědi se může objevit truhla (častěji pro outsidery). Štít rozbije příští dělovou kouli, zrcadlo ji vrátí střelci. Spouští se samy a ostatní o nich nevědí.
- Všechno jde zapnout / vypnout v Kapitánovi (panel mechanik, „Zábava navíc“) nebo `PATCH /games/:id/features` (`ordersEnabled`, `powerupsEnabled`, `kingDecreeEnabled`), číselné parametry jsou v `src/shared/config.ts`.

### Dynamika: odpočty, záchrana z prkna, cílení, kolo štěstí, zvraty

Kolo štěstí a zvraty jsou ve výchozím Standardu vypnuté (zapne je Párty nebo přepínač).

- **Odpočty:** úvod otázky trvá 5 s (`introSec`) s velkým „Čti otázku… 5“ na plátně i mobilu. Trest má před hlasováním fázi **čtení úkolu** (`punishmentReadSec` 10 s, velký odpočet), Enter ji přeskočí („Hlasovat hned“).
- **Záchrana z prkna:** splněný úkol posledního je **+1000 bodů** (`punishmentBonus`), úkolů je 40 (kancelář, piráti, web).
- **Cílení dělové koule:** „Pal!“ otevře seznam hráčů nad i pod tebou s body (v posádkách jen soupeři); výchozí cíl (hráč přímo před tebou) je předvybraný → 2 ťuknutí, jiný cíl 3. Limit 1 zásahu na cíl a otázku, štít a zrcadlo platí dál.
- **Kolo štěstí:** série 5 (10, 15… — `casinoEveryStreak`) = roztočení. Ve scoreboardu Enter ukáže na plátně velké kolo se jménem hráče, ten ho roztočí ťuknutím (jinak samo po 8 s nebo dalším Enterem). Výsledek losuje server podle `casinoWeights`: 💎 Jackpot +1000, 🪙 +500, ✨ příští otázka ×2, 💣 dělová koule, 🛡️ štít, 🦈 žralok −300 (nikdy pod 0).
- **Zvraty „Bouře na obzoru!“:** ve scoreboardu může (šance `twistChance` 0,35, odstup `twistEvery` 3, nikdy před první a poslední otázkou) udeřit zvrat na příští otázku: Zlatý déšť (spodní polovina ×2), Otočené kormidlo (plné body bez ohledu na rychlost), Láhev se vzkazem (3 hráči dostanou kouli), Vzpoura na palubě (bez bonusu za sérii a rozkazů), Mapa pokladu (+300 za správnou), Bleskové kolo (10 s, body ×1,5), Mlha nad celým mořem (odpovědi všem zakryté 2 s), Duch lodi (hráč zmizí z tabulky na plátně).
- Kapitán: přepínače „Kolo štěstí“ a „Zvraty“, ve scoreboardu „Kolo štěstí teď“, „Roztočit za hráče“, „Zvrat teď“. API: `POST /games/:id/casino/spin` (hráč), `/casino/start|admin-spin|cancel`, `/twist`, `/twist/cancel`, `/punishment/start-vote`; MCP `casino`, `twist`, `start_punishment_vote`; CLI `game casino`, `game twist`, `game punish … start-vote`; `PATCH /features` (`casinoEnabled`, `twistsEnabled`).

Reload mobilu, plátna i restart serveru hru nerozbijí: hráč má token v prohlížeči a stav hry se ukládá při každém přechodu.

### Návrat do hry (odpojený hráč)

Hráč se vždycky vrátí ke **svému** hráči, body i série zůstanou:

| Co se stalo | Co hráč udělá | Co se stane |
|---|---|---|
| Zhasnutý / uspaný mobil, přepnutí aplikace, výpadek Wi-Fi | nic | Nahoře svítí „Připojuju zpět…“; po návratu do aplikace nebo sítě se spojení samo obnoví a dorazí aktuální stav. |
| Reload, zavřený prohlížeč a znovu naskenovaný QR ve **stejném** prohlížeči | naskenuje QR | Rovnou zpět do hry, bez formuláře. |
| QR otevřený v jiném prohlížeči (in-app prohlížeč fotoaparátu), anonymní okno, smazaná data | zadá **stejné jméno** | **Jen v LAN režimu** (`REJOIN_BY_NAME`, výchozí zapnuto bez tunelu a mimo produkci): nabídka „Jsi to ty? **Vrátit se jako Jára**“ → klepnutí ho vrátí. Jde to jen u člověka (ne bota), který je aspoň 5 s bez spojení. Starý prohlížeč se pak dozví, že hraje jinde. **Veřejně (tunel / produkce)** je to vypnuté — jméno není důkaz identity; hráč uvidí „Požádej Kapitána o odkaz pro návrat“. |
| Pořád „online“ na jiném zařízení / nic z toho nejde | požádá Kapitána | Kapitán v panelu **Hráči** klikne u hráče na 🔗 a ukáže QR (jednorázový odkaz, platí 15 min). |
| Restart serveru | nic | Mobily se připojí samy, tokeny platí dál. |
| Vyhozený Kapitánem | – | Zpátky jako původní hráč se nedostane (může se připojit jako nový, pokud hra není zamčená). |

Návrat se nepočítá do stropu hráčů z jedné IP a projde i zamčenou hrou (nikoho nového nepřidává). Na odpojené hráče (déle než 15 s bez spojení) se při „všichni odpověděli“ nečeká; hráči a agenti jen přes REST bez socketu se za odpojené nepovažují. Kapitán vidí u odpojených štítek **offline** (s počtem minut) a nad seznamem počet hráčů bez spojení i to, jestli se mohou vrátit podle jména, nebo potřebují jeho odkaz (`rejoinByName` ve stavu hry).

API: `POST /join` s `Authorization: Bearer <token>` (návrat s tokenem); bez tokenu vrátí kolize jména `409 NAME_TAKEN` s `reclaim: { available, byName, name, emoji, color }` a `{ code, name, reclaim: true }` hráče převezme (při vypnutém návratu podle jména `403 REJOIN_BY_NAME_DISABLED`) (nový token, starý vrací `401 PLAYER_REPLACED`; online hráč → `409 PLAYER_ONLINE`). Odkaz od Kapitána: `POST /games/:id/players/:pid/rejoin-link` → `{ url, ticket, expiresAt, qrSvg, qrPng }`, hráč pak `POST /join { code, rejoinTicket }` (použitý/prošlý → `410 REJOIN_LINK_INVALID`). MCP `create_rejoin_link`, CLI `game rejoin-link <id> <playerId>`. Konstanty jsou v `PRESENCE` (`src/shared/config.ts`).

## Kvízy

Kvíz je JSON: název, popis, výchozí nastavení a seznam otázek. Kompletní ukázka je v [`docs/priklad-kviz.json`](docs/priklad-kviz.json) (slouží i jako seed a testovací data).

```json
{
  "slug": "namornicka-zkouska",
  "title": "Námořnická zkouška",
  "description": "Ukázkový kvíz.",
  "defaults": { "timeLimitSec": 20, "pointsMultiplier": 1 },
  "questions": [
    {
      "type": "choice",
      "text": "Jak se jmenuje přední část lodi?",
      "answers": [{ "text": "Příď", "correct": true }, { "text": "Záď" }, { "text": "Kýl" }, { "text": "Stěžeň" }],
      "explanation": "Příď je vpředu, záď vzadu."
    },
    { "type": "truefalse", "text": "Mrtvé moře je ve skutečnosti jezero.", "timeLimitSec": 10, "correct": true }
  ]
}
```

Typy otázek:

| Typ | Popis | Body |
|---|---|---|
| `choice` | 2–6 odpovědí, právě jedna s `correct: true` | ano |
| `truefalse` | Pravda / Nepravda, pole `correct: true/false` | ano |
| `order` | Seřaď odpovědi: `items` (3–6 položek po max 75 znacích) uvedené ve **správném** pořadí, volitelně `orderLabels: {"first": "Nejstarší", "last": "Nejmladší"}` (max 30 znaků). Hráči vidí položky zamíchané (stejně pro všechny, nikdy ne správně) a ťukají je v pořadí. Výchozí čas `config.orderDefaultTimeSec` = 30 s | ano, částečné za správná místa |

```json
{ "type": "order", "text": "Seřaď od nejstaršího po nejmladší", "items": [{ "text": "A" }, { "text": "B" }, { "text": "C" }, { "text": "D" }],
  "orderLabels": { "first": "Nejstarší", "last": "Nejmladší" }, "explanation": "…", "timeLimitSec": 30 }
```

Limity: text otázky max 200 znaků, odpověď max 80, časový limit 5–120 s (výchozí 20), `pointsMultiplier` je `0`, `1` nebo `2`, volitelné `image` a `explanation` (zobrazí se ve `reveal`). Typ `poll` (anketa) byl odebrán: import takového kvízu skončí chybou „Typ otázky „poll“ (anketa) už není podporovaný“. Kvíz jde zkontrolovat příkazem `anketovac quiz validate soubor.json`.

### Složka `quizzes/`

Každý `*.json` ve složce [`quizzes/`](quizzes/) se naimportuje při startu i při každé změně souboru. Agent tak může kvíz prostě zapsat na disk. Soubor je zdroj pravdy: kvíz ze souboru je přes API jen pro čtení (`409 QUIZ_READONLY`), úpravy uděláš v souboru, nebo si přes `anketovac quiz duplicate <id>` vyrobíš kopii. Kolize slugu se řeší příponou `-2`, `-3`.

## Bodování v kostce

```
základ        = round(1000 × (1 − 0,5 × t / T))    správná odpověď, t = čas odpovědi, T = limit
body za otázku = round(základ × násobič otázky × underdog) + bonus za sérii
```

- **Rychlost:** okamžitá správná odpověď = 1000 bodů, správná v poslední vteřině = 500. Špatná nebo žádná = 0. Čas měří server.
- **Série** (bowlingová, za správné odpovědi v řadě): Strike 0, Double +100, Turkey +200, Hambone +300, Five-bagger +400, Six-pack +500. Špatná odpověď sérii vynuluje. Bonus za sérii se nenásobí. Kdo odpoví správně na všechno, dostane Perfect Game.
- **Underdog:** kdo je před otázkou poslední, dostane ×2, zbytek spodní čtvrtiny ×1,5. Platí od 3. otázky a když hrají aspoň 4 hráči. Hráč se to dozví před otázkou.
- **Seřaď odpovědi (`order`):** přesné pořadí = správná odpověď (rychlost, série, underdog jako u výběru). Jinak s `orderPartial` (výchozí zapnuto) částečné body bez rychlosti: `round(1000 × orderPartialShare × správně umístěné / počet položek)`, `orderPartialShare` = 0,5 → 2 ze 4 = 250 bodů. Částečné body sérii nulují a nepočítají se jako správná odpověď.
- **Pořadí:** celkové body, pak počet správných odpovědí, pak nižší součet časů správných odpovědí. Při úplné shodě sdílí hráči místo.
- **Ocenění posádky** na konci: Nejrychlejší prst, Ostrostřelec (nejdelší série), Skokan, Comeback roku (z nejhoršího průběžného místa nahoru aspoň o 2), Underdog večera, Kanonýr (nejvíc výstřelů), Terč (nejvíc schytaných zásahů), Smolař (nejdelší řada špatných odpovědí, aspoň 2), Perfect Game. Počítá je server (`podium.awards`, `get_results`, `GET /games/:id/results`).

Všechny konstanty (1000, 0,5, tabulka sérií, násobky a hranice underdogu, časy autopilota, délka intra, maximum hráčů) jsou v [`src/shared/config.ts`](src/shared/config.ts). Jdou přepsat per kvíz (pole `config` v kvízu) i per hra (`config` při zakládání hry), streak i underdog jdou vypnout (`streakEnabled`, `underdogEnabled`). Čistá funkce bodování je v `src/server/scoring.ts` s unit testy.

## MCP: ovládání z Claude Code a Claude Desktop

MCP server je tenká vrstva nad REST API s 32 nástroji. Má dva transporty: stdio (`npm run mcp`) a HTTP na `/mcp` běžícího serveru. Token a adresu bere z argumentů, proměnných `ANKETOVAC_URL` a `ANKETOVAC_TOKEN`, nebo z `.env` v repu.

### Claude Code

Stdio (Claude Code spouští proces sám, `node` musí být 24+):

```bash
claude mcp add anketovac -e ANKETOVAC_URL=http://localhost:3000 -e ANKETOVAC_TOKEN=<ADMIN_TOKEN> -- node /cesta/k/anketovac/src/mcp/stdio.ts
```

HTTP (server musí běžet):

```bash
claude mcp add --transport http anketovac http://localhost:3000/mcp --header "Authorization: Bearer <ADMIN_TOKEN>"
```

Kontrola: `claude mcp list`.

### Claude Desktop

Do `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "anketovac": {
      "command": "node",
      "args": ["/cesta/k/anketovac/src/mcp/stdio.ts"],
      "env": { "ANKETOVAC_URL": "http://localhost:3000", "ANKETOVAC_TOKEN": "<ADMIN_TOKEN>" }
    }
  }
}
```

### Nástroje

| Oblast | Nástroje |
|---|---|
| Systém | `get_info`, `set_public_url` |
| Kvízy | `list_quizzes`, `get_quiz`, `create_quiz`, `update_quiz`, `delete_quiz`, `duplicate_quiz`, `validate_quiz`, `import_quiz`, `export_quiz` |
| Otázky | `add_question`, `update_question`, `delete_question`, `reorder_questions` |
| Hry | `list_games`, `create_game`, `get_game_state`, `control_game`, `wait_for_state`, `delete_game` |
| Hráči | `list_players`, `kick_player`, `kick_players` (hromadně), `rename_player`, `create_rejoin_link` (odkaz/QR pro návrat), `add_bots`, `remove_bots` |
| Výsledky a plátno | `get_leaderboard`, `get_results`, `announce`, `clear_announcements`, `get_join_info` (QR jako PNG) |
| Mechaniky | `set_features`, `grant_sabotage`, `fire_sabotage`, `start_punishment`, `skip_punishment`, `end_punishment_vote`, `set_teams`, `captain_order`, `grant_powerup`, `king_decree`, `casino`, `twist`, `start_punishment_vote` |

`wait_for_state` zablokuje do změny stavu nebo do timeoutu, takže agent nemusí pollovat. V lobby umí počkat na příchod hráčů: `minPlayers: 20`. Když se MCP klient odpojí, čekání se zruší.

`get_game_state`, `wait_for_state` a `control_game` vrací výchozí **stručný** výstup (`brief: true`): stav, pozastavení, otázka (index, text, odpovědi), počet odpovědí, `allowedActions`, `phaseEndsAt` a `remainingMs` a top 3. Celý stav (hráči, konfigurace, správná odpověď, top 10) vrátí `brief: false`. `remainingMs` je dopočítaný vždy, `null` jen u fází bez časového limitu.

**Doporučený postup moderování** jedné otázky: `control_game start` → `wait_for_state` se `status: ["reveal"]` (otázka se uzavře sama, když odpoví všichni nebo vyprší čas) → `announce` → `control_game next` (reveal → scoreboard) → `control_game next` (scoreboard → další otázka). Odpovědi hráčů ani časy nepřebíjej.

**`skip` v praxi:** v `question_intro` zkrátí úvod a otevře odpovídání. V `answering` okamžitě **ukončí odpovídání** (kdo neodpověděl, má 0 bodů) a skočí do `reveal`. S `introSec: 0` trvá úvod 0 ms a hra přejde do `answering` sama, takže `skip` hned po `start` už ukončí otázku. Výsledek akce proto vždy říká, co se stalo (`transition: { action, from, to }`, v MCP i CLI třeba „answering → reveal“). Pozor, `skip`, `finish`, `restart`, `kick_*` a `delete_*` jsou nevratné (MCP je označuje `destructiveHint`).

**`announce`** vrací, jestli se hlášení zobrazí hned (`shownNow`), nebo až později (`willShow`: `after_question` čeká na konec otázky, `after_previous` na hlášení před ním) a na které pozici fronty stojí. `clear_announcements` frontu i zobrazený banner zruší.

**Pořadí při shodě bodů:** body, pak počet správných odpovědí, pak nižší součet časů správných odpovědí. Kdo má všechno stejné, sdílí místo (1, 1, 3). Konfigurace hry jde měnit jen před startem (`create_game`).

### Příkladový prompt

> Udělej kvíz o 10 otázkách na téma X, spusť hru, počkej, až se připojí lidi, odmoderuj ji a pošli mi výsledky.

Tenhle scénář prochází end-to-end jen přes MCP (test `tests/integration/mcp.test.ts`).

## CLI

Příkaz `anketovac` je `bin/anketovac.js` (`npm run cli -- …` nebo `node bin/anketovac.js …`). Výstup je česky, s `--json` strojový. Adresa a token: `--url` / `--token`, env `ANKETOVAC_URL` / `ANKETOVAC_TOKEN`, jinak `.env` v repu a `http://localhost:3000`. `<id>` hry může být i 6místný kód, `<id>` kvízu i slug.

```bash
node bin/anketovac.js serve                                   # spustí server (jako npm start)
node bin/anketovac.js info                                    # adresy, verze, běžící hry
node bin/anketovac.js quiz list
node bin/anketovac.js quiz validate moje-kviz.json
node bin/anketovac.js quiz import moje-kviz.json --on-conflict rename
node bin/anketovac.js quiz create moje-kviz.json              # vytvoří nový kvíz
node bin/anketovac.js quiz update <id> moje-kviz.json         # přepíše existující kvíz
node bin/anketovac.js game create --quiz namornicka-zkouska --autopilot
node bin/anketovac.js game join-info <id>                     # QR v terminálu, odkaz pro hráče i plátno
node bin/anketovac.js game bots <id> --count 20 --accuracy 0.7
node bin/anketovac.js game start <id>
node bin/anketovac.js game wait <id> --min-players 20 --timeout 60   # počká v lobby na 20 hráčů
node bin/anketovac.js game wait <id> --status podium --timeout 25
node bin/anketovac.js game kick <id> <playerId> [<playerId> …]       # nevratné; víc id = hromadně
node bin/anketovac.js game rejoin-link <id> <playerId>           # jednorázový odkaz/QR pro návrat hráče (body zůstanou)
node bin/anketovac.js announce <id> "Pavel má Turkey!" --style hype
node bin/anketovac.js announce-clear <id>                     # vyprázdní frontu hlášení
node bin/anketovac.js game results <id>
node bin/anketovac.js game results <id> --csv --out vysledky.csv
```

Úplný seznam příkazů vypíše `node bin/anketovac.js --help`. Návratové kódy: 0 v pořádku, 1 chyba API nebo neplatný kvíz, 2 `game wait` vypršel, 64 špatné použití (včetně neznámé volby).

## REST API

Prefix `/api/v1`, JSON, chyby vždy ve tvaru `{ "error": { "code": "…", "message": "…" } }`. Admin operace chce `Authorization: Bearer <ADMIN_TOKEN>`, hráčské operace token hráče z `POST /join`.

- Čitelná dokumentace: `http://localhost:3000/api/docs`
- OpenAPI specifikace: `http://localhost:3000/api/v1/openapi.json`
- Události v reálném čase: Socket.IO (`/socket.io`) pro UI a SSE `GET /games/:id/events` pro agenty (podporuje `Last-Event-ID`). Pro agenty je pohodlnější long-poll `GET /games/:id/wait`.

Celá hra jen přes curl:

```bash
B=http://localhost:3000/api/v1
A="Authorization: Bearer $ADMIN_TOKEN"
J="Content-Type: application/json"

# založ hru z kvízu (slug nebo id) s autopilotem
GAME=$(curl -s -X POST $B/games -H "$A" -H "$J" -d '{"quizId":"namornicka-zkouska","autopilot":true}')
GID=$(echo $GAME | jq -r .id); CODE=$(echo $GAME | jq -r .code)

# hráč se připojí (uloží si token), přidej 20 botů, vezmi odkaz z QR kódu
PT=$(curl -s -X POST $B/join -H "$J" -d "{\"code\":\"$CODE\",\"name\":\"Tomáš\"}" | jq -r .token)
curl -s -X POST $B/games/$GID/bots -H "$A" -H "$J" -d '{"count":20,"accuracy":0.7}'
curl -s $B/games/$GID/join-info | jq -r .url

# start a stav (allowedActions říká, co jde udělat dál)
curl -s -X POST $B/games/$GID/actions -H "$A" -H "$J" -d '{"action":"start"}' | jq .allowedActions
curl -s $B/games/$GID -H "$A" | jq '{status, questionIndex, allowedActions}'

# počkej na otázku, odpověz (questionIndex je povinný), počkej na vyhodnocení
curl -s "$B/games/$GID/wait?status=answering&timeoutSec=30" -H "$A" | jq .state.question
curl -s -X POST $B/games/$GID/answers -H "Authorization: Bearer $PT" -H "$J" -d '{"questionIndex":0,"answerIndex":0}'
curl -s "$B/games/$GID/wait?status=reveal&timeoutSec=30" -H "$A" | jq .state.reveal

# výsledky
curl -s $B/games/$GID/leaderboard | jq '.leaderboard[0:3]'
curl -s $B/games/$GID/results -H "$A" | jq .awards
curl -s $B/games/$GID/results.csv -H "$A" > vysledky.csv

# hlášení na plátno
curl -s -X POST $B/games/$GID/announce -H "$A" -H "$J" -d '{"text":"Pavel má Turkey!","style":"hype"}'
```

Bez autopilota se hra posouvá akcí `{"action":"next"}` po `reveal` i po `scoreboard`.

Pozor na `POST /games/:id/answers`: tělo musí obsahovat `answerIndex` i `questionIndex` (index otázky, na kterou odpovídáš, chrání před zpožděnou odpovědí). U `truefalse` je `0` Pravda a `1` Nepravda. U `order` se místo `answerIndex` posílá `order` = indexy zobrazených (už zamíchaných) položek `question.answers[].index` v pořadí, jak je hráč seřadil (permutace všech; jinak `400 INVALID_ORDER`). Správné pořadí přijde až v `reveal.correctOrder` spolu s `reveal.orderStats` (přesně seřadilo, průměr správných míst). Odpověď je jedna a nejde změnit.

Limity: `join` 10/min na IP (`429 RATE_LIMITED`) a nejvíc 4 lidští hráči z jedné IP v jedné hře (`429 TOO_MANY_PLAYERS_FROM_IP`), `answers` 60/10 s na token, `reactions` 30/10 s na token a 150/10 s na hru (reakce jsou jen z pevné sady `REACTION_EMOJIS`). Hodnoty jdou přepsat proměnnými prostředí (tabulka výše) nebo `buildApp({ rateLimit })`. Tělo požadavku má limit 64 kB, jen `/api/v1/quizzes*` a `/mcp` smějí až 8 MB.

Zaplavení hry falešnými hráči řeš hromadným vyhozením: `DELETE /games/:id/players` s tělem `{ "playerIds": ["p_…", …] }` → `{ "removed": N }` (CLI `game kick`, MCP `kick_players`). Vyhozený hráč dostane socketovou událost `kicked` (`{ reason: "kicked" }`) a pak se odpojí; jeho token vrací `401 PLAYER_KICKED`. Hlášení jde vyprázdnit `DELETE /games/:id/announce`; `GET /games/:id/wait` umí `minPlayers`.

Všechny odpovědi mají hlavičky `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff` a `Referrer-Policy: no-referrer` (HSTS ne, server běží na LAN po HTTP).

## Testy

Testy se pouštějí jen lokálně, žádné CI.

```bash
npm test                  # unit + integrační testy (Vitest)
npm run test:unit
npm run test:integration
npm run typecheck         # tsc --noEmit
npm run test:e2e          # Playwright (build + vlastní server); poprvé: npx playwright install chromium
npm run load              # zátěžový test proti běžícímu serveru
```

E2E testy (`tests/e2e`) si samy postaví frontend a spustí vlastní server na portu `3217` s čerstvou databází a pevným admin tokenem, takže nekolidují s běžící hrou. Port jde změnit proměnnou `E2E_PORT` (např. `E2E_PORT=3300 npm run test:e2e`). Běží po jednom workeru ve třech projektech: `mobile` (hráč, 390×844), `captain` (Kapitán, 1440×900) a `screen` (plátno a utajení správné odpovědi, 1920×1080).

Integrační testy hrají celé hry přes REST, MCP a CLI na hodinách, které jdou posunout ručně, takže nečekají na čas. Zátěžový test (`npm run load -- --url http://localhost:3200 [--players 100] [--questions 5] [--limit-ms 300]`) vytvoří hru, připojí 100 hráčů a ověří, že se neztratila žádná odpověď a že přechod stavu dorazí ke všem klientům do 300 ms. Skončí kódem 1, když limit nesplní. Zátěžový test jde z localhostu, takže server spusť s `RATE_LIMIT_ALLOW_LOOPBACK=1` (jinak zasáhne limit joinů a strop hráčů na IP). Naměřeno na MacBooku (server i klienti na jednom stroji, `PORT=4100`): 500 z 500 odpovědí přijato, latence přechodu stavu p100 19 ms.

## Struktura repa

```
ZADANI.md                  závazné zadání
AGENTS.md / CLAUDE.md      pokyny pro agenty
bin/anketovac.js           CLI (wrapper na src/cli)
quizzes/                   kvízy ze souborů (sledují se)
scripts/                   dev.ts (npm run dev), load.ts (zátěžový test)
src/shared/                sdílené typy, zod schémata, config.ts s konstantami
src/server/                Fastify server, stavový automat (engine/), bodování, SQLite, boti, MCP HTTP
src/mcp/                   MCP nástroje, REST klient, stdio vstup
src/cli/                   CLI
src/web/                   SPA: hráč, plátno, Kapitán (React + Vite)
tests/                     unit, integration, e2e
data/                      SQLite databáze (mimo git)
docs/                      dokumentace a brand
```

Dokumentace:

- [`ZADANI.md`](ZADANI.md): závazné zadání, včetně kapitoly o bodování a ovládání agenty
- [`docs/ARCHITEKTURA.md`](docs/ARCHITEKTURA.md): architektura a smlouvy mezi moduly
- [`docs/ROZHODNUTI.md`](docs/ROZHODNUTI.md): rozhodnutí, která se při práci udělala, a proč
- [`docs/STAV.md`](docs/STAV.md): stav projektu, checklist „Hotovo znamená“ a jak to vyzkoušet
- [`docs/brand/BRAND.md`](docs/brand/BRAND.md): barvy, typografie, tvary, tón
- [`docs/priklad-kviz.json`](docs/priklad-kviz.json): ukázkový kvíz

## Licence

Kód je pod licencí MIT (`LICENSE`). Logo a brand Webotvůrců licenci kódu nepodléhají, podrobnosti a původ zvuků a obrázků jsou v `THIRD_PARTY.md`.
