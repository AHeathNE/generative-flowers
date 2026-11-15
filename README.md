# Generative Flowers

A collection of small browser tools and generative sketches, built around a **receipt printer**. Most of it began as
hand-drawn flowers, packed tight on the page without touching, then grew into a set of tools for printing text,
photos, cards, calendars and patterns on an Epson TM-T20III (80 mm paper, 576 dots across, 1-bit output).

**[Open the live gallery](https://aheathne.github.io/generative-flowers/)** · [Detailed notes](docs/NOTES.md)

[<img src="docs/images/home.png" alt="Gallery home page" width="720">](https://aheathne.github.io/generative-flowers/)

> **About the live links.** The links below are hosted on GitHub Pages, so every tool opens and runs in your browser:
> previews, layouts, dithering and the generative sketches all work. **Printing** needs the local server
> (`server.py`) and an Epson printer, so the Print buttons only work when you run the project yourself. A few tools
> (PDF reading, OCR) also use server endpoints. The sketches in the second half run entirely in the browser.

## Run it locally

```bash
python3 server.py        # serves the folder on http://localhost:8765/
```

`server.py` serves the folder and sends 1-bit jobs to an Epson (USB vendor `04b8`) as ESC/POS. It never touches
other printers. PDF text and photos use `pdftotext` / `pdfimages` (poppler); scanned PDFs use `tesseract`.
See [docs/NOTES.md](docs/NOTES.md) for printer setup, paper maths and notes on every tool.

## Printing tools

### Text & documents

| | |
|---|---|
| [<img src="docs/images/text-printer.png" width="260" alt="Text printer">](https://aheathne.github.io/generative-flowers/text-printer/) | **[Text printer](https://aheathne.github.io/generative-flowers/text-printer/)** <br> Print any text on the Epson TM-T20III in the printer's own font: full continuous, or cut into pages with page numbers and orphan/widow control. Live preview, page count, adjustable size. |
| [<img src="docs/images/book-printer.png" width="260" alt="Book printer">](https://aheathne.github.io/generative-flowers/book-printer/) | **[Book printer](https://aheathne.github.io/generative-flowers/book-printer/)** <br> Print a long text a book at a time, or split into roll-sized parts that each fit one paper roll. Load a .txt file, pick books, print each part separately. |
| [<img src="docs/images/text-prep.png" width="260" alt="Text prep">](https://aheathne.github.io/generative-flowers/text-prep/) | **[Text prep](https://aheathne.github.io/generative-flowers/text-prep/)** <br> Clean up text before printing: read a PDF or .txt, remove page numbers, join hard-wrapped lines into paragraphs, mend page-break splits, find and replace OCR errors, then save a .txt or send it to a printer. |
| [<img src="docs/images/redact-printer.png" width="260" alt="Redaction printer">](https://aheathne.github.io/generative-flowers/redact-printer/) | **[Redaction printer](https://aheathne.github.io/generative-flowers/redact-printer/)** <br> The text printer with censorship bars (mark words, list them, or bar random ones) and glyph replacement using the printer's own character set. Barred words are never sent to the printer. |
| [<img src="docs/images/checklist-printer.png" width="260" alt="Checklist printer">](https://aheathne.github.io/generative-flowers/checklist-printer/) | **[Checklist printer](https://aheathne.github.io/generative-flowers/checklist-printer/)** <br> Make a to-do list with a title, then print it with boxes or bullets in the printer's own default font. Items can have sub-items (Tab to indent). |
| [<img src="docs/images/calendar-printer.png" width="260" alt="Calendar printer">](https://aheathne.github.io/generative-flowers/calendar-printer/) | **[Calendar printer](https://aheathne.github.io/generative-flowers/calendar-printer/)** <br> A month calendar in the printer's own font under a banner of hand-drawn flowers. Pick the month and year, Sunday or Monday start, and print one month or all twelve (one cut each). |
| [<img src="docs/images/checklist-designer.png" width="260" alt="Checklist designer">](https://aheathne.github.io/generative-flowers/checklist-designer/) | **[Checklist designer](https://aheathne.github.io/generative-flowers/checklist-designer/)** <br> The checklist printer as a picture: choose fonts for the title and items, a border (double, scalloped, ticket zigzag…), and the look of the checkboxes or bullets (hand-drawn, flowers, stars…). Items can be marked done. |
| [<img src="docs/images/illustrated-printer.png" width="260" alt="Illustrated printer">](https://aheathne.github.io/generative-flowers/illustrated-printer/) | **[Illustrated printer](https://aheathne.github.io/generative-flowers/illustrated-printer/)** <br> Text with photos. Loads a PDF's text and photos, keeps each photo with its caption, and prints the photos dithered to black and white (Floyd–Steinberg, Atkinson, ordered halftone or threshold) at the size you choose. |
| [<img src="docs/images/haiku-printer.png" width="260" alt="Haiku printer">](https://aheathne.github.io/generative-flowers/haiku-printer/) | **[Haiku printer](https://aheathne.github.io/generative-flowers/haiku-printer/)** <br> A 5-7-5 haiku from Moby-Dick, printed over a public-domain picture of a whale. Either found word for word in the book, or remixed from a Markov chain trained on it (RiTa.js). Pick or shuffle the whale, restyle the text, print one or a batch. |

### Images & layout

| | |
|---|---|
| [<img src="docs/images/poster-maker.png" width="260" alt="Poster maker">](https://aheathne.github.io/generative-flowers/poster-maker/) | **[Poster maker](https://aheathne.github.io/generative-flowers/poster-maker/)** <br> Lay out a poster on an image or blank page: add text and drag it around as black, white, or inverted-tone text, with or without a highlight box. Print it dithered on the receipt printer or export a PNG. |
| [<img src="docs/images/poster-maker.png" width="260" alt="Poster maker pro">](poster-maker-pro/) | **[Poster maker pro](poster-maker-pro/)** <br> The poster maker with layers, for the Epson roll or 4 in Zebra labels: any number of images, text and shapes, each moved, scaled (smaller or larger than the page), rotated, cropped and dithered on its own, so photos are toned separately and text stays sharp. Uses the fonts installed on your computer (served by its own `server.py`), writes vertically or along a curve, draws by hand (pen, eraser, pen pressure), adds QR codes and Code 128 barcodes, can invert any layer or flip whatever is beneath it, selects several layers at once to group them (still editable), merge them into one image, or restyle all their text together, lets images be squished and stretched, spins letters (all together or each at random), splits text into single-letter layers or rasterizes it, opens files saved by the old Poster Maker apps (Epson and label versions) and converts them to layers, has a Zebra-friendly fill that textures big solid black areas, and has Crunch filter layers (pixelate, grain, glitch, thicken, thin, scan lines) that act on the dots of everything below them. Any ratio or label size, printed upright or sideways (a wide poster lies along the roll so its height gets all 576 dots). Packs small Zebra designs (4 × 2, 2 × 2…) several to a 4 × 6 label, as copies or consecutive CSV rows. Splits big posters into strips or labels, fills `{{column}}` placeholders from a CSV to print one poster per row, shows an adjustable layout grid (columns, rows, margin, gutter) to snap to, autosaves, and has a dark mode. Run `poster-maker-pro/run.sh` (port 8772); it opens as its own window and prints to either printer. |
| [<img src="docs/images/figure-printer.png" width="260" alt="Figure printer">](https://aheathne.github.io/generative-flowers/figure-printer/) | **[Figure printer](https://aheathne.github.io/generative-flowers/figure-printer/)** <br> A long strip of images with captions. Add images in order, give each a title, description and citation, and print them as one continuous roll (or cut after each). |
| [<img src="docs/images/censor-printer.png" width="260" alt="Censor printer">](https://aheathne.github.io/generative-flowers/censor-printer/) | **[Censor printer](https://aheathne.github.io/generative-flowers/censor-printer/)** <br> Prints a photo as a 1-bit image with censoring: blocky blackout or blur brushes, boxes, full-width bands, and automatic text detection. |
| [<img src="docs/images/tile-printer.png" width="260" alt="Tile printer">](https://aheathne.github.io/generative-flowers/tile-printer/) | **[Tile printer](https://aheathne.github.io/generative-flowers/tile-printer/)** <br> Splits one image into a grid of sheets and prints each as its own strip on the receipt printer, with optional overlap, row/column labels and corner marks, so the pieces can be assembled into a big picture. |
| [<img src="docs/images/repeat-printer.png" width="260" alt="Repeat printer">](https://aheathne.github.io/generative-flowers/repeat-printer/) | **[Repeat printer](https://aheathne.github.io/generative-flowers/repeat-printer/)** <br> Repeats a word, phrase, icon or image down the roll for a set length (in mm, or a number of repeats). Choose size, gap, columns across, rotation, brick offset and dividers; whole repeats are spaced to fill the length exactly. |
| [<img src="docs/images/repeat-text-printer.png" width="260" alt="Repeat printer · printer's font">](https://aheathne.github.io/generative-flowers/repeat-text-printer/) | **[Repeat printer · printer's font](https://aheathne.github.io/generative-flowers/repeat-text-printer/)** <br> The repeat printer in the Epson's own built-in text (ESC/POS), not a picture: cycle words, phrases and block or box characters down the roll for a set length, once per line or filling the line. Fast, crisp, and uses very little data. |

### Cards & scanning

| | |
|---|---|
| [<img src="docs/images/card-printer.png" width="260" alt="Card printer">](https://aheathne.github.io/generative-flowers/card-printer/) | **[Card printer](https://aheathne.github.io/generative-flowers/card-printer/)** <br> Business cards with a new random layout every print. Set the card size, give each line a hierarchy level, add a QR code or logo, and print one or many. |
| [<img src="docs/images/specimen-printer.png" width="260" alt="Specimen printer">](https://aheathne.github.io/generative-flowers/specimen-printer/) | **[Specimen printer](https://aheathne.github.io/generative-flowers/specimen-printer/)** <br> A type-specimen slip for a Tippity Type font: foundry, font name set in the font, an alphabet, Moby-Dick phrases, and a QR code to download it. |
| [<img src="docs/images/scanner-generator.png" width="260" alt="Scanner generator">](https://aheathne.github.io/generative-flowers/scanner-generator/) | **[Scanner generator](https://aheathne.github.io/generative-flowers/scanner-generator/)** <br> Scan a barcode or QR code and get a texture unique to it, or press a button for a business card with a fresh texture each time. Kiosk mode hides the interface so a USB scanner or button does everything; also takes a full card design as a PNG. |
| [<img src="docs/images/playing-cards.png" width="260" alt="Playing cards">](https://aheathne.github.io/generative-flowers/playing-cards/) | **[Playing cards](https://aheathne.github.io/generative-flowers/playing-cards/)** <br> A standard 52-card deck where every card's icons are scattered at random without overlapping, and each card's name wanders inside its top-left corner cell. As large as the paper allows (72 mm across), portrait or landscape; the whole deck prints as a few strips cut between cards. |
| [<img src="docs/images/degrade-printer.png" width="260" alt="Degrade printer">](https://aheathne.github.io/generative-flowers/degrade-printer/) | **[Degrade printer](https://aheathne.github.io/generative-flowers/degrade-printer/)** <br> Print, scan the paper, crop the scan, print it again, and repeat. Finds the paper on the scanner glass, remembers the crop, keeps every generation, and saves them side by side as a contact sheet to show the image wearing away. |

## Generative sketches

### Flowers · v1–v7

| | |
|---|---|
| [<img src="docs/images/v7-packed.png" width="260" alt="v7 · Packed, wide size range">](https://aheathne.github.io/generative-flowers/v7-packed/) | **[v7 · Packed, wide size range](https://aheathne.github.io/generative-flowers/v7-packed/)** <br> Black five-petal flowers from tiny to large, packed tight using their real outlines so they never touch. Stops when full; r clears. |
| [<img src="docs/images/v6-black.png" width="260" alt="v6 · Black ink, fills the page">](https://aheathne.github.io/generative-flowers/v6-black/) | **[v6 · Black ink, fills the page](https://aheathne.github.io/generative-flowers/v6-black/)** <br> Five-petal flowers in black only, drawn fast. It stops when the page is full and only clears when you press r. |
| [<img src="docs/images/v5-handdrawn.png" width="260" alt="v5 · Always five petals">](https://aheathne.github.io/generative-flowers/v5-handdrawn/) | **[v5 · Always five petals](https://aheathne.github.io/generative-flowers/v5-handdrawn/)** <br> Same as v4, but every flower has exactly five petals. Size, petal shape and centre still vary. |
| [<img src="docs/images/v4-handdrawn.png" width="260" alt="v4 · Hand-drawn U petals">](https://aheathne.github.io/generative-flowers/v4-handdrawn/) | **[v4 · Hand-drawn U petals](https://aheathne.github.io/generative-flowers/v4-handdrawn/)** <br> Closed centre loop with open U-shaped petals that start and end on it. Petals touch, flowers don't. Colour shifts pink ↔ red along the line as it's drawn. |
| [<img src="docs/images/v3-handdrawn.png" width="260" alt="v3 · Hand-drawn, no overlap">](https://aheathne.github.io/generative-flowers/v3-handdrawn/) | **[v3 · Hand-drawn, no overlap](https://aheathne.github.io/generative-flowers/v3-handdrawn/)** <br> Each petal is its own closed loop around the centre, with no overlap. Same pink ↔ red colour shift along the line. |
| [<img src="docs/images/v2-handdrawn.png" width="260" alt="v2 · Hand-drawn, first pass">](https://aheathne.github.io/generative-flowers/v2-handdrawn/) | **[v2 · Hand-drawn, first pass](https://aheathne.github.io/generative-flowers/v2-handdrawn/)** <br> The first version drawn stroke by stroke from the reference sketch: wobbly marker petals, overlapping loops, colour drifting per flower. |
| [<img src="docs/images/v1-blossoms.png" width="260" alt="v1 · Cherry blossoms">](https://aheathne.github.io/generative-flowers/v1-blossoms/) | **[v1 · Cherry blossoms](https://aheathne.github.io/generative-flowers/v1-blossoms/)** <br> Filled, notched cherry petals with veins and stamens that bloom in across the page and fade between pink, red and black. |

### Patterns for the receipt printer · v8–v14

| | |
|---|---|
| [<img src="docs/images/v14-letters-fonts.png" width="260" alt="v14 · Letters, choose your font">](https://aheathne.github.io/generative-flowers/v14-letters-fonts/) | **[v14 · Letters, choose your font](https://aheathne.github.io/generative-flowers/v14-letters-fonts/)** <br> The letter pattern with a font picker: 47 Google Fonts (needs internet), any Google Fonts name you type, or a font installed here. Choose characters, tilt and sizes. |
| [<img src="docs/images/v13-plaid-sliders.png" width="260" alt="v13 · Plaid designer">](https://aheathne.github.io/generative-flowers/v13-plaid-sliders/) | **[v13 · Plaid designer](https://aheathne.github.io/generative-flowers/v13-plaid-sliders/)** <br> The woven plaid with sliders instead of randomness: thread size, stripes, widths, darkness, fine lines, weave and more. Same settings always give the same plaid. |
| [<img src="docs/images/v12-plaid.png" width="260" alt="v12 · Woven plaid">](https://aheathne.github.io/generative-flowers/v12-plaid/) | **[v12 · Woven plaid](https://aheathne.github.io/generative-flowers/v12-plaid/)** <br> A tartan-style plaid woven from black, white and heather threads in a twill or plain weave. Every dot is already 1-bit. Each new drawing is a new plaid. |
| [<img src="docs/images/v11-cardboard.png" width="260" alt="v11 · Cardboard letters">](https://aheathne.github.io/generative-flowers/v11-cardboard/) | **[v11 · Cardboard letters](https://aheathne.github.io/generative-flowers/v11-cardboard/)** <br> The v10 letter pattern in CardboardFont, the cut-out font installed on this machine. Same receipt-printer setup. |
| [<img src="docs/images/v10-letters.png" width="260" alt="v10 · Comic Relief letters">](https://aheathne.github.io/generative-flowers/v10-letters/) | **[v10 · Comic Relief letters](https://aheathne.github.io/generative-flowers/v10-letters/)** <br> A–Z in Comic Relief (Google Fonts), tilted and packed tight by their real letter shapes without touching. Same receipt-printer setup as v8/v9. |
| [<img src="docs/images/v9-wireframe.png" width="260" alt="v9 · 3D wireframes">](https://aheathne.github.io/generative-flowers/v9-wireframe/) | **[v9 · 3D wireframes](https://aheathne.github.io/generative-flowers/v9-wireframe/)** <br> Spheres, cubes and pyramids as see-through wireframes at random 3D angles, packed tight without touching. Same receipt-printer setup as v8. |
| [<img src="docs/images/v8-print.png" width="260" alt="v8 · Receipt printer">](https://aheathne.github.io/generative-flowers/v8-print/) | **[v8 · Receipt printer](https://aheathne.github.io/generative-flowers/v8-print/)** <br> The v7 drawing at exact paper size for an Epson TM-T20III (80 mm wide; 80, 160 or 240 mm long). New drawing, Print button, 1-bit output. |

### Lines & tubes · v15–v22

| | |
|---|---|
| [<img src="docs/images/v22-wandering-fill.png" width="260" alt="v22 · Wandering fill">](https://aheathne.github.io/generative-flowers/v22-wandering-fill/) | **[v22 · Wandering fill](https://aheathne.github.io/generative-flowers/v22-wandering-fill/)** <br> One line starts in a corner but wanders across the page in smooth loops and S-curves, instead of following the border. A slider blends from wandering to following. Gaps it leaves are filled by new lines. Printable on the receipt printer. |
| [<img src="docs/images/v21-organic-fill.png" width="260" alt="v21 · Organic fill">](https://aheathne.github.io/generative-flowers/v21-organic-fill/) | **[v21 · Organic fill](https://aheathne.github.io/generative-flowers/v21-organic-fill/)** <br> One free-moving line starts in a corner and winds inward to fill the strip: no grid, just a steady gap from the edge and its own earlier passes, with organic drift. New lines fill the gaps it leaves. Printable on the receipt printer. |
| [<img src="docs/images/v20-snake-print.png" width="260" alt="v20 · Snake strip">](https://aheathne.github.io/generative-flowers/v20-snake-print/) | **[v20 · Snake strip](https://aheathne.github.io/generative-flowers/v20-snake-print/)** <br> The snake fill as a printable strip for the receipt printer (80, 160 or 240 mm). A black hollow tube or solid line inside an optional frame, animated on screen and finished instantly when you print. A new snake each print. |
| [<img src="docs/images/v19-3d-tubes-even.png" width="260" alt="v19 · 3D tubes, evenly spread">](https://aheathne.github.io/generative-flowers/v19-3d-tubes-even/) | **[v19 · 3D tubes, evenly spread](https://aheathne.github.io/generative-flowers/v19-3d-tubes-even/)** <br> v18's tubes with the left-drift bug fixed and start points spread evenly over the page, so they no longer pile up against one edge. Optional wall steering. Density scales with strip length. |
| [<img src="docs/images/v19-snake.png" width="260" alt="v19 · Snake fill">](https://aheathne.github.io/generative-flowers/v19-snake/) | **[v19 · Snake fill](https://aheathne.github.io/generative-flowers/v19-snake/)** <br> A snake like the one in the game Snake slithers around the window, always growing and never crossing itself, until the screen is full. Hand-drawn hollow tube, pink ↔ red or black. Screen only; sliders for speed, thickness and squiggliness. |
| [<img src="docs/images/v18-3d-tubes-in-frame.png" width="260" alt="v18 · 3D tubes in a frame">](https://aheathne.github.io/generative-flowers/v18-3d-tubes-in-frame/) | **[v18 · 3D tubes in a frame](https://aheathne.github.io/generative-flowers/v18-3d-tubes-in-frame/)** <br> True-perspective wireframe tubes that wander toward and away from you but never leave a border, with rounded ends and hidden lines removed. Tube density scales with the strip length. Sliders for density, thickness, length and depth. |
| [<img src="docs/images/v17-3d-tube-fill.png" width="260" alt="v17 · 3D tube fill">](https://aheathne.github.io/generative-flowers/v17-3d-tube-fill/) | **[v17 · 3D tube fill](https://aheathne.github.io/generative-flowers/v17-3d-tube-fill/)** <br> The squiggle fill with every line drawn as a 3D tube: it swells and thins as if coming toward and away from you, with rings and a highlight. Nothing touches or crosses the border. |
| [<img src="docs/images/v16-squiggle-fill.png" width="260" alt="v16 · Squiggle fill">](https://aheathne.github.io/generative-flowers/v16-squiggle-fill/) | **[v16 · Squiggle fill](https://aheathne.github.io/generative-flowers/v16-squiggle-fill/)** <br> Wavy lines that fill the whole page and stop short of a border: no line crosses another or the frame. Optional ribbon (tube) outlines, with sliders for spacing, squiggliness and direction. |
| [<img src="docs/images/v15-3d-squiggles.png" width="260" alt="v15 · 3D squiggles">](https://aheathne.github.io/generative-flowers/v15-3d-squiggles/) | **[v15 · 3D squiggles](https://aheathne.github.io/generative-flowers/v15-3d-squiggles/)** <br> Wireframe tubes that wander toward and away from you in true perspective, running down the strip, across it, or both, at any angle. Sliders for lines, thickness, squiggliness and depth. |

### Hearts · v23

| | |
|---|---|
| [<img src="docs/images/v23-hearts.png" width="260" alt="v23 · Hand-drawn hearts">](https://aheathne.github.io/generative-flowers/v23-hearts/) | **[v23 · Hand-drawn hearts](https://aheathne.github.io/generative-flowers/v23-hearts/)** <br> The generative flowers, with hearts drawn from a sketch: one thick wobbly marker stroke per heart that starts at the bottom point, climbs one side, dips at the notch and comes back to finish exactly where it began. Every heart is different; packed tight without touching. Printable on the receipt printer (80, 160 or 240 mm). |

## Notes

- Screenshots are of the live pages; the generative sketches are animated and draw themselves.
- Credits: p5.js, qrcode-generator (MIT), compromise (MIT), RiTa.js, MediaPipe (Apache 2.0) are bundled or loaded from CDNs.
  Whale pictures in the Haiku printer are public-domain images from Wikimedia Commons; the text is *Moby-Dick*.
