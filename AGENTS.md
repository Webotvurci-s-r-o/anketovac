# Anketovač — pokyny pro agenty

Živá kvízová hra (styl Kahoot) pro Webotvůrce. Běží lokálně na síti, ovládají ji lidé i AI agenti.

## Než začneš

1. Přečti `ZADANI.md` — celé. Je to závazné zadání.
2. Před prací na UI přečti `docs/brand/BRAND.md` a prohlédni obrázky v `docs/brand/`.
3. Podívej se do `docs/STAV.md` (pokud existuje), kde práce skončila.

## Pravidla

- **API-first a parita:** každá funkce má nejdřív REST endpoint, pak MCP nástroj a CLI příkaz, až potom tlačítko v UI. UI nesmí umět nic, co neumí API.
- **Server je zdroj pravdy:** stav hry, čas i bodování řeší jen server. Správná odpověď nesmí ke klientům před stavem `reveal`.
- **Žádný internet za běhu:** žádné CDN, externí fonty ani API. Vše je součást buildu. Jediná výjimka je volitelný Cloudflare tunel (`TUNNEL`) pro veřejný přístup.
- **Bodování** je čistá funkce v samostatném modulu s unit testy. Konstanty jen v konfiguraci, nikdy natvrdo v kódu.
- Body označené v zadání **[NÁVRH]** implementuj, jak jsou, a drž je konfigurovatelné.
- Neptej se na věci, které jdou rozhodnout. Rozhodni, zapiš do `docs/ROZHODNUTI.md` (co, proč, jaká byla alternativa) a pokračuj.
- Verze knihoven a jejich API ověř v aktuální dokumentaci.
- Jazyk: UI, dokumentace a commit zprávy česky; kód, identifikátory a názvy MCP nástrojů anglicky.

## Postup

- Pracuj po etapách z kap. 10 zadání. Po každé etapě: testy zelené, commit, aktualizace `docs/STAV.md`.
- Než označíš etapu za hotovou, odehraj celou hru s boty (`docs/priklad-kviz.json`) a u UI etap si obrazovky skutečně prohlédni v prohlížeči (mobilní viewport 390×844 a plátno 1920×1080).
- Hotovo = splněný seznam „Hotovo znamená“ v zadání, ne „kód je napsaný“.

## Struktura podkladů

```
ZADANI.md                  závazné zadání
AGENTS.md / CLAUDE.md      tyto pokyny
docs/priklad-kviz.json     ukázkový kvíz = seed a testovací data
docs/brand/BRAND.md        barvy, typografie, tvary, tón
docs/brand/*.png, *.pdf    brandkit a výřezy (logo, kocábka, ikony, vlnky)
```
