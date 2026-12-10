# Brand Webotvůrci — podklady pro Anketovač

Zdroj: `brandkit_webotvurci.pdf` (náhled `brandkit-nahled.png`) a web https://www.webotvurci.cz/. Hodnoty označené **brandkit** jsou změřené z PDF, ostatní jsou návrh rozšíření pro hru.

## Barvy

### Základ (brandkit)

| Token | Hex | Použití |
|---|---|---|
| `--aquamarine` | `#6AEACA` | Hlavní akcent, tlačítka, zvýraznění, úspěch |
| `--oxford-blue` | `#000B22` | Pozadí, text na světlém |
| `--white` | `#FFFFFF` | Text na tmavém, karty |
| `--mist` | `#CED5E4` | Vlnky, tlumený text na tmavém |
| `--fog` | `#F3F3F3` | Světlé plochy |

### Rozšíření pro hru (návrh)

| Token | Hex | Použití |
|---|---|---|
| `--deep` | `#0F234D` | Vyvýšené plochy na Oxford Blue (karty, panely); barva `theme-color` webu |
| `--line` | `#1C3263` | Linky a obrysy na tmavém |
| `--error` | `#FF5C6C` | Špatná odpověď, chyby |

### Odpovědi (návrh)

Text a symbol na tlačítku odpovědi vždy v Oxford Blue. Kontrast všech šesti vůči Oxford Blue je 7,7 : 1 a víc.

| # | Barva | Hex | Symbol |
|---|---|---|---|
| 1 | Aquamarine | `#6AEACA` | kormidlo |
| 2 | Korál | `#FF7A6B` | kompas |
| 3 | Slunce | `#FFD166` | kotva |
| 4 | Fialka | `#A99BFF` | plachetnice |
| 5 | Nebe | `#6CC4FF` | maják |
| 6 | Růžová | `#FF9ED8` | palma |

Pravda / Nepravda: Aquamarine + kormidlo / Korál + kompas.

### Paleta hráčů (návrh)

12 barev pro avatary, všechny čitelné na Oxford Blue (kontrast 7,4 : 1 a víc):

`#6AEACA` `#FF7A6B` `#FFD166` `#A99BFF` `#6CC4FF` `#FF9ED8` `#B8F26B` `#FFA94D` `#4FD1E8` `#F472B6` `#C4B5FD` `#FFFFFF`

## Typografie (brandkit)

- **Plus Jakarta Sans** (OFL, hostovat lokálně). Nadpisy ExtraBold; brandkit uvádí 68 px a 40 px pro hlavní nadpisy.
- Nadpisy sekcí a tlačítka ve verzálkách s mírně staženým prokladem (viz `prvky-infobox-tlacitka.png`).
- Čísla (body, odpočet, pořadí) ExtraBold, tabulkové číslice (`font-variant-numeric: tabular-nums`), ať při naskakování neposkakují.
- Pro hru používej Plus Jakarta Sans i na běžný text; patkové písmo z brandkitu se na plátno ani mobil nehodí.

## Tvary a prvky (brandkit)

- Zaoblení **16 px** (velké boxy) a **8 px** (menší boxy, tlačítka).
- Info box: plná plocha Aquamarine s tmavým textem, nebo plná plocha Oxford Blue se světlým textem.
- Tlačítka: verzálky, vpravo šipka v kroužku. Tři varianty — plné Aquamarine, obrys Oxford Blue, obrys Aquamarine.
- **Vlnky** jako oddělovač sekcí (`vlnky.png`) — řada půlkruhových vln. Udělej jako SVG pattern, hodí se animovat (pomalý posun).
- **Kocábka** (`kocabka.png`) — plachetnice s W na plachtě. Maskot hry: lobby, načítání, stupně vítězů.
- Doplňkové motivy (`doplnkove-prvky-majak.png`): maják, palmy, rackové, přerušovaná trasa s křížkem — dobré pro pozadí lobby a trasu regaty.
- **Ikony** (`ikony-styl.png`): outline, jednobarevné, stejná tloušťka tahu. Symboly odpovědí drž v tomhle stylu.

## Logo

- Výřezy: `logo-na-oxford-blue.png`, `logo-na-aquamarine.png`, `logo-na-bile.png`.
- Na tmavém: W Aquamarine + bílý text. Na Aquamarine: celé v Oxford Blue. Na bílém: W Aquamarine + text Oxford Blue.
- Logo nedeformovat, nepřebarvovat, nechat kolem volný prostor.
- Vektor zatím chybí — až bude dodán do `assets/brand/`, nahraď jím PNG.

## Tón textů

- Tykání, krátké věty, lehký humor.
- Námořní slovník z webu: „S klienty na jedné lodi“, „Vyplout na web“, „Zavolej Kapitánovi“, posádka, paluba.
- Ve hře: „Všichni na palubě?“, „Vyplouváme!“, „Žlábek!“ (špatná odpověď), „Strike!“ (správná).

## CSS tokeny

```css
:root {
  --aquamarine: #6AEACA;
  --oxford-blue: #000B22;
  --white: #FFFFFF;
  --mist: #CED5E4;
  --fog: #F3F3F3;
  --deep: #0F234D;
  --line: #1C3263;
  --error: #FF5C6C;

  --answer-1: #6AEACA;
  --answer-2: #FF7A6B;
  --answer-3: #FFD166;
  --answer-4: #A99BFF;
  --answer-5: #6CC4FF;
  --answer-6: #FF9ED8;

  --radius-lg: 16px;
  --radius-sm: 8px;
  --font: "Plus Jakarta Sans", system-ui, sans-serif;
}
```
