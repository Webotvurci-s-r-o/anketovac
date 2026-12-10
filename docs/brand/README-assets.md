# Vektorové podklady Webotvůrců

Hotové soubory jsou v `assets/brand/`. Všechny mají průhledné pozadí a vlastní `viewBox`; neobsahují rastry, fonty, skripty ani externí závislosti. Text loga je převedený na cesty již ve zdrojovém PDF.

## Soubory a původ

| Soubor v `assets/brand/` | Původ | Barvy a použití |
|---|---|---|
| [logo-dark-bg.svg](../../assets/brand/logo-dark-bg.svg) | Původní vektorové cesty z PDF | W `#6AEACA`, text `#FFFFFF`; na tmavé pozadí. |
| [logo-light-bg.svg](../../assets/brand/logo-light-bg.svg) | Stejné původní cesty z PDF | W `#6AEACA`, text `#000B22`; na bílé a světlé pozadí. |
| [logo-mono-dark.svg](../../assets/brand/logo-mono-dark.svg) | Stejné původní cesty z PDF | Celé `#000B22`; zejména na Aquamarine a světlé plochy. |
| [kocabka.svg](../../assets/brand/kocabka.svg) | Původní vektorové cesty z PDF, sekce „Naše kocábka“ | Silueta s `fill="currentColor"`; W a okénka jsou průhledné výřezy. Samostatná loď bez okolního pásu moře. |
| [vlnka.svg](../../assets/brand/vlnka.svg) | Jedna původní vektorová perioda vlnkového oddělovače z PDF | `fill="currentColor"`; dlaždice pro vodorovné opakování. |
| [icons/helm.svg](../../assets/brand/icons/helm.svg) | Ručně nakreslená ikona podle stylu PNG | Kormidlo, symbol odpovědi 1. |
| [icons/compass.svg](../../assets/brand/icons/compass.svg) | Ručně nakreslená ikona podle stylu PNG | Kompas, symbol odpovědi 2. |
| [icons/anchor.svg](../../assets/brand/icons/anchor.svg) | Ručně nakreslená ikona podle stylu PNG | Kotva, symbol odpovědi 3. |
| [icons/sailboat.svg](../../assets/brand/icons/sailboat.svg) | Ručně nakreslená ikona podle stylu PNG | Plachetnice, symbol odpovědi 4. |
| [icons/lighthouse.svg](../../assets/brand/icons/lighthouse.svg) | Ručně nakreslená ikona podle stylu PNG | Maják, symbol odpovědi 5. |
| [icons/palm.svg](../../assets/brand/icons/palm.svg) | Ručně nakreslená ikona podle stylu PNG | Palma, symbol odpovědi 6. |

Zdroj je [brandkit_webotvurci.pdf](brandkit_webotvurci.pdf), jeho jediná stránka o velikosti 1920 × 6442 bodů. Export vznikl příkazem:

```sh
pdftocairo -f 1 -l 1 -svg docs/brand/brandkit_webotvurci.pdf /tmp/brandkit.svg
```

Logo pochází z levé horní varianty (přibližně x 185–774, y 432–546), kocábka z oblasti x 157–553, y 4523–4772 a vlnka z oddělovače pod infoboxy (y 4317–4367). Souřadnice se počítají od levého horního rohu stránky.

Vybrané Bézierovy cesty jsou přesunuté k počátku a těsně oříznuté. Vektorové operace CoreGraphics sloučily překrývající se části a převedly barevné překryvy na skutečné výřezy, včetně středů motýlků v logu. Výsledky tvoří pouze samostatné cesty, bez masek a ořezových skupin. Barvy variant loga jsou sjednocené na požadované hex hodnoty. **Vektorizace PNG nebyla potřeba.**

Šest ikon je nová ruční kresba inspirovaná [ikony-styl.png](ikony-styl.png). Nejde o výřezy ani automatické trasování obrázku. Všechny mají `viewBox="0 0 48 48"`, `stroke="currentColor"`, `fill="none"`, `stroke-width="2.5"`, kulaté konce a spoje. Tahy mají kolem sebe rezervu a nekončí na hraně plátna.

## Použití

- Loga mají společný rozměr `589.215 × 113.754`. Zachovej poměr stran a přidej ochranný prostor v okolním layoutu; soubory samy nemají prázdný rámeček.
- Kocábka má rozměr `395.711 × 249`. Na Oxford Blue nastav například `color: #F3F3F3`; na světlém pozadí `color: #000B22`. Průhledné W a okénka vždy ukážou skutečné pozadí.
- Vlnka má rozměr `71.411 × 49.875`, včetně mezery mezi sousedními motivy. Opakuj celou šířku dlaždice; mezeru neodřezávej. Pro brandovou variantu použij `#CED5E4`.
- `currentColor` přebírá CSS vlastnost `color`, pokud je SVG vložené přímo do DOM. Ikony mají standardně škálovaný tah, takže při 48 px odpovídá 2,5 px.
- SVG načtené přes `<img>` nebo CSS `background-image` nepřebírá `color` okolního HTML. Pro externí jednobarevný soubor použij CSS masku a barvu plochy; pro inline SVG stačí `color` na prvku nebo jeho rodiči.
- Pro logo v `<img>` nastav `alt="Webotvůrci"`. U dekorací a ikon vedle textu použij prázdný `alt`, případně `aria-hidden="true"` na inline SVG.

Příklad opakované vlnky jako CSS masky (URL předpokládá servírování souborů pod `/assets/brand/`; přizpůsob ji buildu aplikace):

```css
.vlnky {
  height: 49.875px;
  color: #CED5E4;
  background-color: currentColor;
  mask-image: url("/assets/brand/vlnka.svg");
  mask-size: 71.411px 49.875px;
  mask-position: left top;
  mask-repeat: repeat-x;
}
```

## Ověření

Všech 11 SVG bylo vyrenderováno do PNG pomocí ImageMagicku a vizuálně zkontrolováno. Kontrola zahrnovala všechny varianty loga, světlou kocábku na tmavém pozadí, průhledné výřezy, řadu čtyř opakovaných vlnek a všech šest ikon včetně velikosti 48 px. Žádný soubor není prázdný a tahy ikon nejsou oříznuté. Tvary loga a kocábky byly navíc porovnány s renderem původních cest z PDF.

Místní nativní čtečka SVG v ImageMagicku 7.1.2-35 vykresluje `currentColor` průhledně. Proto renderování proběhlo přes dočasné SVG z `rsvg-convert`, které rozřeší barvu a zachová vektorové cesty, a poté přes `magick` do PNG. Finální soubory si ponechávají `currentColor`. Stejnou kontrolu lze zopakovat například takto:

```sh
rsvg-convert -f svg -o /tmp/kocabka-resolved.svg assets/brand/kocabka.svg
magick -background none -density 192 /tmp/kocabka-resolved.svg /tmp/kocabka.png
```

Pro kontrolu konkrétního CSS odstínu nastav `color` na kořeni dočasné kopie SVG před spuštěním `rsvg-convert`. Pracovní export celé stránky a kontrolní PNG nejsou součástí sady assetů.
