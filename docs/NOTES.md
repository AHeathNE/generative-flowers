# Generative Flowers

Open http://localhost:8765/ for the versions. `server.py` serves the folder and, for v8,
prints to an Epson TM-T20III over USB. It runs automatically as a systemd user service
(`systemctl --user status generative-flowers`).

## Printing (v8-print)

Paper: 80 mm, 203 dpi => 576 printable dots wide (8 dots/mm). Lengths 80 / 160 / 240 mm
are 640 / 1280 / 1920 rows. Sizes and line weights are constants at the top of
`v8-print/sketch.js` (`MIN_R`, `MAX_R`, `MIN_LINE`, `MARGIN`).

Each job is saved to `print-output/last.pbm` (the 1-bit image) and `last.escpos` (the bytes).

### First-time setup (printer not yet tested)

1. Plug in and switch on the printer. `lsusb` should show `04b8:...  Seiko Epson`.
2. Page header chip should turn to "Printer ready". If it says "no permission":
   the kernel exposes the printer as `/dev/usb/lpN` owned by group `lp`. Give your user
   access (one-time, needs sudo):

       echo 'SUBSYSTEM=="usbmisc", KERNEL=="lp*", ATTRS{idVendor}=="04b8", MODE="0666"' \
         | sudo tee /etc/udev/rules.d/99-epson-pos.rules
       sudo udevadm control --reload && sudo udevadm trigger

   then unplug/replug the printer. (Alternative: `sudo usermod -aG lp $USER`, then log out/in.)
3. If the printer shows up as a CUPS queue instead, `server.py` sends raw jobs to it.
   Force a specific queue with `PRINTER_QUEUE=name`; force a device with `PRINTER_DEVICE=/dev/usb/lp1`.
4. Do a 80 mm test print first.

The server only ever writes to a device whose USB vendor is Epson (04b8). The Brother
on this machine (`/dev/usb/lp0`) is never touched.

## Text printer (text-printer/)

http://localhost:8765/text-printer/ prints text in the printer's built-in font (ESC/POS text
mode, not an image): full continuous, or cut into pages of a chosen length with optional page
numbers and orphan/widow control. `text-printer/layout.js` does the wrapping and pagination
(its font metrics must match `FONTS` in `server.py`); the job is saved to `print-output/last-text.escpos`.

## Book printer (book-printer/)

http://localhost:8765/book-printer/ loads a long .txt (books start at an ALL-CAPS line followed by
`Chapter N` / `Caput N`), lets you pick books, and prints either one job per book or roll-sized parts
(fewest whole-book parts under a paper limit, evened out). Each part is its own print job and cut, so
you can change rolls between parts. It reuses `text-printer/layout.js` and `/api/print-text`.
`book-printer/books.js` holds the splitting logic.

## Redaction printer (redact-printer/)

http://localhost:8765/redact-printer/ is the text printer plus censorship bars and glyph replacement.
Bars are block characters (PC437 `█▓▒░`) printed in place of the word, so the word itself is never in the
print job. Mark text with `[[ ]]`, list words, or bar a seeded random percentage of words. Replace rules
(`a -> @`) apply to everything that isn't barred. `redact-printer/redact.js` holds the transform; it
reuses `text-printer/layout.js` and `/api/print-text`. Bars sit in the 24-dot character cell, so
consecutive lines of bars have a thin gap between them (line pitch is 30 dots).

Redaction printer also bars every verb / proper noun / adjective using `redact-printer/compromise.min.js`
(compromise 14.18.0, MIT, from jsDelivr; guesses word types, so expect misses). The Text and Redaction
printers have a "Load text…" button (or drop a .txt onto the text box).

## Text prep (text-prep/)

http://localhost:8765/text-prep/ cleans text from PDFs, OCR or the web before printing: reads a PDF (server
runs `pdftotext` via `POST /api/pdf-text`), removes page numbers / repeated headers / footnote markers, joins
hard-wrapped lines into paragraphs (keeps ALL-CAPS and centred titles), mends paragraphs split by a page break,
tidies dividers and spacing, optional find & replace (plain or regex), optional printer-safe characters.
Save .txt, copy, or send the result to the Text or Redaction Printer (via their saved settings in localStorage).
The logic is in `text-prep/prep.js`.

Text prep also repairs PDFs that label Mac Roman text as WinAnsi (’ extracted as Õ, — as Ñ, space as Ê, ü as Ÿ):
`macFix` in `text-prep/prep.js` turns each character back into its byte and re-reads it as Mac Roman (automatic
when the telltale characters dominate). It also removes `01/09`-style page markers and treats a repeated
first-line indent as a paragraph start.

## Illustrated printer (illustrated-printer/)

http://localhost:8765/illustrated-printer/ is the text printer with photos. Load a PDF (text via `POST /api/pdf-text`,
photos via `POST /api/pdf-images` -> `pdfimages`), or add photos by hand. A photo is `[[image N]]` on its own line;
the short paragraph after it is its caption and stays with it. `dither.js` scales, adjusts brightness/contrast and
dithers (Floyd-Steinberg, Atkinson, ordered 8x8 Bayer, threshold); each photo becomes a full-width 1-bit strip
(`GS v 0`) inside the same job as the text (`/api/print-text` accepts `{raster, rows}` lines). `layout2.js` paginates.
Text Prep's `prep()` places photo markers next to captions on the photo's page (`images` option).

### Cleanup rules added after testing five PDFs (Barthes, "Poor Image", Steyerl "Spam", Bourdieu, a scan)

- Sentences broken by a page break, a photo, or footnotes at the foot of the page are rejoined (the repair looks past
  footnote paragraphs); a "4. Heading" never gets glued onto the paragraph before it.
- Lone small numbers are footnote numbers unless they sit by a page break AND count up page by page (then they are page
  numbers). Footnotes keep their numbers and each starts its own paragraph.
- Web addresses split at a line end (or with a stray space) are joined.
- Option `numberedHeadings` (off by default): "1. Low Resolutions In one of…" -> heading on its own line, only when
  1., 2., 3.… occur in order.
- Photos: `/api/pdf-images` also returns each photo's caption (the block just below it, or a short block beside it) and
  the lines just above it, from `pdftotext -bbox-layout` + `pdftohtml -xml` (run on a temp copy only). `prep()` cuts the
  caption out of the running text, drops the `[[image N]]` marker after the paragraph holding the "above" lines, and puts
  the caption under it; photos on one page go top to bottom.
- Auto levels (Illustrated Printer, on by default): stretch tones, nudge the median to mid-grey, then dither.
- Known limits: when a PDF's text order is scrambled around photos/columns, the two halves of a sentence can be
  paired wrongly; scanned PDFs (no text layer) need OCR, which isn't installed here.

### OCR for scanned PDFs

A PDF with no text layer is read with Tesseract: `POST /api/pdf-ocr` renders each page (`pdftoppm -r 300 -gray`), runs
`tesseract … --psm 3` on up to 4 pages at once, and returns the pages joined by form feeds so the cleanup sees page breaks.
Text Prep and the Illustrated Printer fall back to it automatically (and turn on "rejoin words hyphenated at a line end").
Needs `sudo apt install tesseract-ocr` (English is included); without it the apps show that command. Page pictures of a
scan are never treated as photos.

OCR quality steps (tested on a speckled typewritten scan): each page image is contrast-stretched, blurred, Otsu-thresholded and
median-filtered (7x7) before Tesseract (`clean_page_image` in `server.py`; mean confidence 74 -> 91); Tesseract runs one thread
per page (`OMP_THREAD_LIMIT=1`, 4 pages at once) because letting each use every core made a 9-page run take minutes longer.
`prep()` with `ocr: true` also matches running headers by letter-pair similarity (OCR misreads them differently on every page),
treats numbers at the very top of the text as page numbers, repairs hyphenation junk (`technol-~ ogy`), strips speck punctuation at
paragraph starts, and joins paragraphs OCR split mid-sentence.

Photo presets (Illustrated Printer): Standard, Lighter, Lightest, Crisp (Atkinson), Halftone (ordered), plus a Midtones slider
(gamma lift for thermal dot gain). **Lighter is the default** (Floyd-Steinberg, brightness +10, contrast +10, midtones +15, Auto
levels on). Settings saved before the default changed (no `v: 2` in the saved settings) are ignored once for the photo controls.

**Auto tone** (Illustrated Printer, now the default photo preset): for each photo it finds the midtone gamma that brings the
dithered result to about 34% black dots (error-diffusion prints roughly `1 - mean grey/255` black), so dark photos are
lifted a lot and pale ones barely. The "Ink target" slider changes the 34%; gamma is limited to 0.35-1.25 so a nearly
black picture (e.g. a night map) is lifted as far as is reasonable, not flattened. Choosing Standard / Lighter / Lightest /
Crisp / Halftone turns Auto tone off and re-enables the Midtones slider. Saved photo settings are versioned (`v: 3`); older
saves fall back to the Auto default once.

## Figure printer (figure-printer/)

http://localhost:8765/figure-printer/ builds one long print from a list of entries: image, then title, description and
citation under it. Add images (button, drop, or paste), reorder with the arrows or by dragging the ⠿ grip, and each entry can override its size and
dither. Images are numbered ("Fig. 1", "Plate 1", ...), captions can be left or centred, citations default to the small
Font B, and entries are separated by a line / dots / stars / blank space, or cut apart ("Cut after every entry").
Optional heading and end note. Text-only blocks can be mixed in. Entries (with images shrunk to 1400 px) are kept in
localStorage. **Save…** downloads the whole layout (settings, text, images) as a `.json` file; **Open…** loads one back. **Reset settings to default** restores the caption, image and spacing controls (entries, heading and end note stay). **Undo / Redo** (buttons, or Ctrl+Z / Ctrl+Shift+Z outside a text box) step back through adds, removals, moves, edits, setting changes, Clear all, Reset and Open; typing and slider drags merge into one step, 60 steps are kept, and history ends when the page reloads. **Save PNG…** saves the preview as a picture (2x, pieces separated by a grey gap). It sends one `/api/print-text` job; photos use `illustrated-printer/dither.js`. Text lines may now be objects
`{text, font, size, bold, align}` (server.py `parse_line` / `build_text_job`), which gives per-line font, size, bold and
alignment; plain strings still work for the other tools.

## Card printer (card-printer/)

http://localhost:8765/card-printer/ makes business cards for the Epson. Enter text lines, a QR code (URL/text) and/or a
logo; give each a hierarchy level 1-4 (level 1 = biggest type, placed first; each level steps down by the chosen ratio).
Every print scatters the items over the card with no overlaps; **Randomness** 0 gives a plain top-to-bottom stack, 100% is
fully scattered (random wrap width, alignment, optional sideways small text). Shuffle (or Space) re-rolls; the seed is shown
so a layout can be reproduced, and "Keep this layout" reuses it for every copy. Card size is set in mm (presets or custom,
margin, minimum gap, cut guide). The paper prints 72 mm across, so a card wider than that (e.g. 88.9 mm) is turned 90° and
fed lengthwise. Output is 1-bit and goes through `/api/print`. `card.js` is the layout engine; `qrcode.js` is
qrcode-generator 1.4.4 (MIT, jsDelivr).

## Specimen printer (specimen-printer/)

http://localhost:8765/specimen-printer/ prints a type-specimen slip for a font from github.com/AHeathNE/TippityType: foundry name,
the font's title set in the font, a big "Aa Gg Rr" line, an alphabet, 1-4 random Moby-Dick phrases (first is biggest; edit the list in
the page), and a QR code with the link. Pick a font with the menu, arrows or Random; Space (or Shuffle) re-rolls the phrases and "Keep
these phrases" holds them across fonts and copies. The QR link defaults to the repo; `{file}` / `{name}` in it are replaced per font.
Fonts live in `specimen-printer/fonts/` and are listed in `fonts.json` (the four 13-23 MB bitmap fonts are left out; add a file and a
`fonts.json` entry to include more). `specimen.js` is the layout engine, `qrcode.js` a copy of the card printer's. Output is 1-bit via `/api/print`, which now also takes an optional `speed` (0-17, same GS ( K command as the text tools); the page has the shared
Print darkness control (`shared/darkness.js`, same saved setting as the other apps) and shows the time estimate. Bold is hidden there since the slip is an image.

## Poster maker (poster-maker/)

http://localhost:8765/poster-maker/ lays out text on a photo (or a blank page): drag, resize and rotate text layers in six
styles (black, white, each with or without a highlight box, and inverted tone with or without a box). Prints to the Epson
through `/api/print` (scaled to 576 dots wide, dithered with `illustrated-printer/dither.js`, with Preview), or exports a PNG.
**Save…** (Ctrl+S) writes a `.json` project holding the photo, layers and print settings; **Open…** (or dropping the file on
the page) loads it back. **Orientation** in the Print panel can turn the poster a quarter turn so its width runs along the roll (good for landscape posters). **Undo** / **Redo** (Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y) step through the last 100 layout changes.

## Layout designer (layout-designer/)

http://localhost:8765/layout-designer/ is a free-form page for the roll, built from the poster maker. The canvas is always 576 dots
(72 mm) wide and any length from 10 mm to 1750 mm (14000 rows, the server's strip limit); coordinates are printer dots, so what
you see is what prints. **Text** layers take line breaks (Enter, or the Line break / Blank line buttons), optional wrap-at-a-share-of-the-page,
the poster maker's six styles (black, white, invert, each with or without a box), size, spacing, leading, padding, rotation and
alignment. **Images** (Add image, drop, or paste) can be dragged, resized from the corner dot (proportions kept), rotated, and given
brightness, contrast and invert. Dragging snaps to the page centre (hold Alt to turn that off), and the page grows automatically
when something is dragged past its end (switch off in Page). **Length** is typed in mm, grown with +50 / +100 mm (also under the
canvas), or cut with Trim to content. **Fonts** are a filterable list where each name is set in its own font: the poster maker's
fonts, the Tippity Type set loaded from `specimen-printer/fonts/` via `fonts.json`, Google web fonts (need internet), installed fonts that
the browser can see, any name you type, and, in Chrome, every installed font through "List all installed fonts…". Print uses
`/api/print` with `long: true` above 2400 rows (confirm above 600 mm), dithered with `illustrated-printer/dither.js`; **Lighten**
is the poster maker's manual midtone lift. **Preview shows** can show the dithered dots on the main canvas. Save… (Ctrl+S) writes a
`.json` with the images inside; Open… or a drop loads it. Undo / Redo keep 100 steps.

**Pages and cuts** (Pages and cuts panel): tick *Split into pages* and pick a page length (80-240 mm or custom). The page length then snaps
to whole pages (+ Add a page adds one), cut lines show on the design, and each page prints as its own `/api/print` job with its own cut,
or print just one page from the *Print* menu. Optional page numbers (`1 / 3`, `Page 1 of 3`, `- 1 -`, as in the text printer) are drawn at the
bottom centre of every page in a font and size you pick; the pale line marks the space they use, so keep content above it. Settings are saved in the project file.

## Video printer (video-printer/)

http://localhost:8765/video-printer/ takes a video and prints its frames in order down the roll. Frames are pulled in the
browser (a hidden `<video>` is seeked to each time and drawn to a canvas), so no ffmpeg or server support is needed; the
video must be one the browser can play (mp4/H.264, webm). **Frames per second**, start/end times and a *Most frames* cap
choose what is pulled (press *Pull frames* after changing them; it also runs on load). Frames are kept as JPEGs, so the
look controls (width, crop, auto levels over the whole video or per frame, brightness/contrast/midtones, dither from
`illustrated-printer/dither.js`) re-render live. Layout: gap, separator (none / line / dashed / film strip with sprocket
holes), captions (time and/or frame number), optional title and end note (text, size, font, alignment, rule, and a line
with the video name/length/frames). The strip goes out as `/api/print` jobs of up to 13 900 rows (1.7 m); *Cut into parts
every N mm* splits between frames, one job and cut per part. Uses the shared print-darkness setting.
**Print in full: no cuts** sends the strip as back-to-back `/api/print` jobs of up to 13 900 rows with `"cut": false` (the
server then omits the feed and cut, see `build_job`), and only the last job feeds and cuts, so any length is one piece of paper.
**Save…** writes `<name>.videoprint.json` (settings plus every frame as the 1-bit bitmap that prints); **Open saved…** (or drop the
file on the page) reloads it without the video so it can be printed or downloaded again. After opening, the picture and layout
controls are locked (the frames are already rendered); title, end note, order and cuts can still change.
**Download PNG** saves the same 576-dot-wide 1-bit strip as a PNG (one file per part when split).
**Download frames (zip)** saves each frame as its own PNG (as laid out, with its gap, caption and film border, but without the title or end note), numbered by frame and time.

## Video printer v2 (video-printer-v2/)

http://localhost:8765/video-printer-v2/ is the video printer (above) with two additions; v1 is unchanged. **Preview frame**: click any
frame in the strip (it gets an orange outline) and it is shown in a sticky panel at the top of the controls, with prev/next buttons; **Minimize** shrinks it to a one-line bar (the choice is remembered).
With *Edit this frame only* on, picture and layout changes redraw just that frame (fast); the other frames dim until you press
**Apply to all frames**, which re-renders everything. Print, save and the PNG/zip downloads apply any pending changes first, so a
half-updated strip never goes out. **Remove frame** takes the previewed frame out of the strip (**Restore removed** puts the last one back in its place); **Nudge** re-grabs it from a moment *N* seconds earlier or later in the video and redraws it (needs the video loaded, so not available on files opened from a save). **Recipe**: *Save recipe…* writes `<name>.videorecipe.json` (well under 1 MB): all settings, the time of every kept frame (nudges included), removed frames and captions, plus a fingerprint of the video (size, length, dimensions). *Open saved…* accepts a recipe or a print-only save; for a recipe it asks for the video, checks the fingerprint (and asks before using a different file), pulls exactly those frames and restores everything, so every control stays editable. **Browser cache**: pulled frames (JPEGs plus a small brightness histogram) are kept in IndexedDB (`video-printer-cache`) keyed by video fingerprint and moment, so reopening a recipe, re-pulling the same times or restoring a nudge is instant instead of seeking through the video again. The *Recipe & browser cache* section lists each cached video with its frame count and size and a *Remove* button, plus *Remove all cached frames*; the tick box turns caching off. Removing only deletes cache entries, never videos or save files. **Remembered settings**: the page keeps every control in the browser's local storage (`video-printer-v2-settings`) and restores it next visit, except the From / to times, the title text and the captions, which belong to one video. *Reset all settings* clears it. **Set up first**: every control, including From / to (a blank *to* means the end of the video), frames per second, *Most frames* and *Fit to length*, can be set before a video is loaded and is kept when one loads (a *Fit to length* set earlier is recalculated from the new video's shape and length). *Pull frames as soon as a video loads* can be unticked to wait for the button. **Fit to length**: type a paper length in metres and press *Set fps to fit*; it works out how many frames of the current layout (picture width, crop, gap, labels, title and end note) fit, and sets *Frames per second* and *Most frames* to spread them evenly over the chosen range (a 77-minute video at 40 m is about 0.16 fps). **Frame captions**: type a caption for the selected frame in the preview panel, or fill many
at once from a list (one line per frame in order; a single line goes on every frame). `{n}` and `{time}` become the frame number
and time. Font, size, bold and alignment are shared; the caption sits under the frame (under the film strip when that separator
is on) next to the existing time / number label. Captions are lost if you pull frames again; the save file keeps them baked into
the frames (opened files are locked, as in v1).

## Tile printer (tile-printer/)

http://localhost:8765/tile-printer/ splits one image over a grid of sheets (columns x rows). Each sheet is a full 576-dot
(72 mm) strip of a chosen length, sent as its own `/api/print` job and cut, so the sheets can be laid together into a large
picture. Neighbouring sheets can overlap by a set distance (for gluing); each sheet can carry a label strip (row, column,
n / total) and corner marks. The layout view numbers the sheets; click one to select it, then **Preview sheet** (the exact
dithered bits) or **Print this sheet**, or **Print all sheets** (one job per sheet, with a confirm and a Stop button).
Dithering and tone controls match the poster maker and reuse `illustrated-printer/dither.js`.

Tile printer options: **Layout** can be *Across only* (one row of sheets, each as long as the picture needs at that width, up to
about 285 mm) instead of a columns x rows grid. **Paper margins**: *Ignore* assumes you trim the blank paper (about 4 mm each
side and the feed before the cut) off each sheet; *Account for them* lays the sheets out as if butted edge to edge, so the
picture skips the strip that falls under each margin (side and bottom sizes are adjustable; the bottom value is also sent as the
cut margin). **Marks**: title strip, corner marks and dashed **trim lines** (on every edge that meets another sheet) can each be
turned off, or all at once with *Plain sheets*.

Tile printer tone: **Auto levels** and **Auto tone** use the same method as the Text tool's photos
(`illustrated-printer/dither.js`): stretch the tones, then lift the middle greys of the *whole* picture until about the
target share of dots (default 34%) print black. Every sheet uses one curve so the joins match. **Printer calibration**:
*Vertical* (101.9%) stretches rows to cancel the printer's 1.9% shorter row pitch; *Cut feed* is the paper fed after the last
row. **Cut at the joins** prints all sheets as one strip and fires the cutter in the middle (`cuts` in the `/api/print`
request: GS V 1 after each listed row). The strip is sent with blank margins (default 4 mm above and below every cut, measured
from the cut to the picture: the title text sits inside the top margin, which grows to about 4.5 mm if set smaller) between
sheets, one cut at the very start (trims the printer's ~10 mm blank leading strip, so the first sheet gets a clean edge and its
own top margin) and one in the middle of each blank gap, each fired the head-to-cutter distance (10.4 mm, measured) after the
spot it targets. A scan of a stitched test showed the cuts landing within about a millimetre of the target.

Tile printer **Orientation**: *Landscape* turns the picture a quarter turn on the paper (top of the picture to the left or
to the right), so a wide picture runs along the roll instead of across its 72 mm width. Everything else (sheets, margins, cuts,
calibration, tone) works in paper terms and is unchanged; only the picture is drawn turned, via `place()` / `drawPlaced()`.
A 3:2 photo then prints 108 mm long as one piece (one sheet across, Across-only layout), and a panorama is one sheet across
and several down, cut at the joins like any other tall picture.

Tile printer **Longest sheet** (Printer calibration, default 288 mm): the cap on one sheet's length for *Sheet length* and
*Across only*. 288 mm is the old safety cap on a single print job (2400 rows); raise it up to 1700 mm for a panorama or a long
strip. The server accepts a job over 2400 rows when the request sets `"long": true` (or carries `cuts`), up to 14000 rows
(about 1.7 m). The page shows the paper a job will use (in metres above 1 m) and asks before printing anything over 600 mm.

Tile printer **Preview shows** (above the main view): *The picture* (default), *Print tone (grey)* (the picture through the same
Auto levels / Auto tone / contrast curve the sheets use), or *Print dots (dithered)* (the whole assembled picture dithered at the
printer's real resolution; it appears about a quarter of a second after you stop changing settings, is cached while you click
sheets, and falls back to the tone view above 6 million dots). **Preview sheet** still shows one exact sheet with its title and marks.

Poster maker **Preview shows** (above the canvas): *The poster* (default), *Print tone (grey)* (the poster through the print's
contrast / brightness / lighten curve) or *Print dots (dithered)* (the exact dithered print, turned back the right way up when the
print is sideways, built about a quarter of a second after you stop editing and kept until something changes). You can still drag,
resize and edit text in every mode, and Export PNG always saves the plain poster. **Preview print** still opens the exact strip.

Poster maker **Auto levels / Auto tone** (Print box, both on by default): the same method as the Tile printer and the Text tool.
The tone is worked out from the photo behind the text (so the black and white text is not changed and a blank page is left
alone): auto levels stretch it, then auto tone lifts its middle greys until about the target share of dots (default 34%) print
black. Lighten is the manual gamma and is used only when Auto tone is off. The settings are saved in project files; projects
saved before they existed open with them off so they print as before. The grey / dots preview and the print use the same curve.

## Calendar printer (calendar-printer/)

http://localhost:8765/calendar-printer/ prints a month calendar: a banner of the v8 blossoms, then the days in the printer's own
text mode (no server change: one `/api/print-text` job, a raster strip followed by styled lines, one cut). Days use Font A at the
default size in 7 cells of 6 characters (42 of the 48 columns, 504 dots, centred); the day names use Font B in 7 cells of 8
characters (also 504 dots), so the two rows line up. Numbers are right-aligned within their cell. Options: month and year, week
starting Sunday or Monday, blank lines between weeks (0-2), an optional "MONTH YYYY" line (off, as in the mockup), and the banner
(height 20-50 mm, biggest flower, flowers running off the edges, **New flowers**). Each print gets a new seed; the same seed gives
the same banner. **Print all 12 months** sends 12 pages in one job, each cut apart, each with its own flowers. Print darkness comes
from `shared/darkness.js`. **Blank paper above each cut** (default 9 mm, the blank strip the printer leaves above every print) is sent as
`cutMarginMm` on `/api/print-text` (new: `GS V 66 n` with n = dots, replacing the 2 mm page pad) or on `/api/print`. **Cut between months**
off prints all 12 on one strip, the months separated by that much blank paper (text mode: one page with blank raster strips between
months). **Border lines** (off by default, upright only) print full-width lines of the printer's own characters above and below the flower banner and above and below the calendar; *Connected* makes the line under the banner and the line over the calendar one shared line. Thickness: thin `─` (PC437 0xC4), double `═` (0xCD), thick `▄` half block (0xDC, 12 dots), heavy `█` full block (0xDB, 24 dots). **Lines down both sides** (upright only; heavy `█`, double `║` or thin `│`) put a character at each edge of every line and draw the same bars into the banner picture, so one bar runs top to bottom. Lines are given a pitch of 24 dots (`pitch` on a styled line in `/api/print-text`, new) so the blocks touch; the day names switch to Font A so every line has the same edge, and the size-2 month name uses `▌` `▐` to keep the heavy bar 12 dots wide. **Horizontal** draws the whole calendar as a picture (flowers, names, numbers; `drawLandscape`), turns it a quarter turn
(`turned`, top to the left or right) and sends it through `/api/print` (so it uses neither the printer's font nor the darkness setting);
Shape is *Custom length* (40-300 mm along the roll), *5 wide x 4 tall* (90 mm) or *4 wide x 5 tall* (57.6 mm); the picture is always as tall as the paper is wide (72 mm). A horizontal year with no cuts goes out as one strip, or as several if it would
pass the 14000-row limit. `flowers.js` is the blossom generator rewritten without p5 (seeded RNG, thresholded to 1 bit).

## Checklist printer (checklist-printer/)

http://localhost:8765/checklist-printer/ makes a to-do list: optional title (bold, 1-3x size), optional date and rule, then
items with boxes `[ ]` or bullets (`*`, `o`, `-` by depth), up to two levels of sub-items (Tab / Shift+Tab, or the arrow buttons).
Items are printed in the printer's default Font A at normal size (48 characters a line); long items wrap under their text.
Optional blank line between top-level items. One continuous print with a single cut via `/api/print-text`; the list is kept in
localStorage.

## Checklist designer (checklist-designer/)

http://localhost:8765/checklist-designer/ is the checklist printer drawn as a picture (canvas -> 1-bit -> `/api/print`, one strip,
`long: true` above 2400 rows, up to 14000). Same list editor (Tab for sub-items, two levels) plus per-item "done". Title and item
fonts (installed fonts that the browser can see, plus Google web fonts like Caveat, Special Elite, Anton), size, bold and a
"Thicken" stroke for thermal paper; title decoration (underline, double, wavy, black bar, box); item dividers; boxes
(square, rounded, circle, diamond, double, hand-drawn, brackets, shadow) or bullets (dot, ring, square, diamond, dash, star, arrow,
flower, heart) with their own look/size for sub-items; done marks (tick, cross, fill, scribble) and strike-through; borders (solid,
double, thick+thin, dashed, dotted, scalloped, ticket zigzag, top/bottom rules) with weight, corner radius, margin and padding.
Six style presets (they keep the title and list). The preview is the exact thresholded print. Settings and the list are kept in
localStorage. Installed-font names are tested with a canvas width check, so fonts the browser can't see are not offered.

## Repeat printer (repeat-printer/)

http://localhost:8765/repeat-printer/ repeats a pattern down the roll for a set length. The pattern is a list of **items** that
cycle in order (1, 2, 3, 1, 2, 3, ...); with one item it simply repeats. Each item is a word or phrase (any installed or Google
font, bold, optional second line), an icon (a Unicode symbol or emoji picked by hand in the `GLYPHS` array and drawn with the
installed fonts DejaVu Sans / Noto Sans Symbols 2 / Noto Color Emoji; solid black silhouette by default) or an image (Floyd-Steinberg,
Atkinson or threshold, with brightness / contrast), and has its own size. Add, remove and reorder items with the buttons above the editor.
**Length** is either a number of mm (40-1700) or a number of rows. **Layout** (shared by all items) sets gap, margin, how many sit
side by side (items keep cycling along each row), a quarter turn (so text reads along the roll), an alternate row that is upside
down or mirrored, a brick offset, a line / dots / dashes divider between rows, thicken and invert. A row is as tall as its tallest
item and items are centred in it. With *Stretch gaps* on, as many whole rows as fit are spread evenly so the first and last sit at
the margins; *Shrink to fit* scales an item that is wider than its column. Photos are dithered after scaling and turning, so flipped
rows copy the dots exactly. The preview is the exact 1-bit print, sent as one `/api/print` job (`long: true` above 2400 rows, up to
14000). Settings and images are kept in localStorage (`repeat-printer-v2`; the single-item version's settings are converted).

## Playing cards (playing-cards/)

http://localhost:8765/playing-cards/ draws a 52-card deck (plus 0-2 jokers) in which every card is laid out at random from a
seed. Each card has as many icons as its rank (A = 1 ... 10; J / Q / K = 11 / 12 / 13, or one big icon). Icons are placed one by
one so they never overlap each other, the name, or the card edge; best-candidate sampling (**Evenness**) spreads them, and if a
card is too crowded the icons shrink until they fit. Rotation can be any angle, upright-or-upside-down, or all upright; red suits
are outline, hatched or solid (black suits are solid; suits are drawn as paths, so they print the same on any machine). The name
(rank over a small suit, optionally repeated upside down in the opposite corner) is placed at random inside the top-left cell of a
4 x 4 grid; **Corner movement** 0% is the classic spot, 100% anywhere in the cell (the grid can be shown in the preview).

Card size: the printer prints 72 mm across, so the card's **short side is at most 72 mm** and its long side runs along the roll.
The default is the largest card at poker proportions, 72 x 100.8 mm (presets: Poker 63.5 x 88.9, Bridge 57 x 89, Tarot 70 x 120, or
custom). **Landscape** draws the card wide and prints it turned a quarter turn (choose which way it is turned). The printer has
no card or page-size setting of its own, so everything is drawn as a 1-bit picture and sent through `/api/print`, as in the other tools.

Printing reuses the Tile printer's stitching: a cut at the start (trims the blank leading strip), blank margins above and below
each card, a cut fired `Head to cutter` (10.4 mm) after each gap, `Vertical` 101.9% to cancel the shorter row pitch, and a cut feed
after the last card. **Print this card** sends one card; **Print deck** sends the cards chosen by the suit / rank buttons as the
fewest even strips under the 14000-row limit (52 poker-size cards: 4 strips, about 5.6 m), with a confirm and a Stop button.
The same seed always gives the same deck; **New deck** re-deals everything, **Re-roll this card** (or Space) changes one card.
Settings are kept in localStorage; **Save PNG** saves the selected card as it prints.

## Repeat printer, printer's own font (repeat-text-printer/)

http://localhost:8765/repeat-text-printer/ is the repeat printer in the Epson's built-in text mode instead of a picture. It sends styled
text lines to `/api/print-text` (`{text, font, size, bold, align}` per line, `rows: null`, one continuous strip, one cut). Items cycle as
in the picture version, but each is text only: Font A (48 characters a line) or B (64), size 1-8x, bold, left / centre / right, several lines
per item. **Each repeat** is *Once per line* (long text is word-wrapped to the line width so the line pitch stays predictable) or *Fill
the line* (the item repeated across, with a separator; *Whole repeats only* centres a whole number of them). **Blank lines** go between
repeats. **Length** is in mm or a number of repeats; lines are added while they fit (line pitch is 30 dots for Font A, 22 for B, times
the size) and the rest is padded with 22-dot blank lines, so the real length is within about 3 mm of what you set (the page shows it).
There are no pictures in the printer's character set. The palette offers the PC437 characters the server can send (blocks and shades
`█▓▒░`, box lines, `° · √ ∞ ≈ ± « » ½ ¼` and so on) plus ASCII bits like `<3` and `~*~`. The smiley, heart and card-suit
characters are in PC437's control-code range, which `encode_text` in `server.py` cannot send (it would print `?`), so they are not
offered. Anything else is reduced to plain ASCII or `?`, and the preview shows what will print. The preview is a layout guide at real size;
the printer draws its own letter shapes.

Playing cards **Icon font**: suits are drawn as the real characters (U+2660 ♠, U+2665 ♥, U+2666 ♦, U+2663 ♣) from an installed font, scaled so
each ink shape is the chosen height and centred. Default Times New Roman (also Arial, Liberation, DejaVu, Segoe UI Symbol, Book Antiqua,
Century Schoolbook, Garamond, Tahoma, Impact and others; found with `fc-list ':charset=2660 2663 2665 2666'`). Red suits are outline / hatched
by stroking the glyph, so fonts without hollow ♡ ♢ still work. "Drawn shapes" switches back to the path-drawn suits; jokers always use a drawn star.
The name font defaults to Times New Roman bold, and the upside-down name in the opposite corner is on by default.

Playing cards **On its side** (Card box): the card's long edge lies across the paper (default 72 mm, adjustable down) and its short edge runs
along the roll, keeping the proportion of the chosen size. Poker gives a 51.4 x 72 mm card, so more cards fit per metre (52 cards: 2 strips,
about 3.1 m). Portrait view prints turned a quarter turn (the *Turn when printed* choice sets which way); Landscape view with this option
reads upright on the strip. Icons shrink automatically to fit the smaller card; the name size is unchanged.

## Degrade printer (degrade-printer/)

http://localhost:8765/degrade-printer/ loops print -> scan -> crop -> print so an image wears away a little each time. **1. Start**
(optional) prints an image or text; or print the first copy from any other tool. **2. Scan** calls `POST /api/scan` (`server.py`
runs `scanimage` on the Brother's eSCL/airscan device, flatbed, gray, 200 / 300 / 600 dpi, optionally only a top-left box; saves
`print-output/last-scan.png`; override the device with `SCANNER_DEVICE`). **Scan & reprint** scans, crops, shows the exact 1-bit
result, and prints it; tick *Print as soon as the scan is ready* to make it one click per generation (otherwise press Print after
checking the crop). **3. Crop**: *Find the paper* (Otsu threshold, largest bright blob, then the rotation that fits it in the smallest
rectangle; needs a darker backing behind the paper, like the cardboard in the earlier test scans), *My box* (drag on the scan;
remembered between scans) or *Whole scan*; Straighten, Turn (auto makes the long side run along the roll), and Trim sides / top /
bottom in mm (4 mm off each side turns the 80 mm paper into the 72 mm print so size doesn't drift). *Cut off blank paper at both
ends* stops the strip growing by the cut margin each pass. **4. Reprint look**: Scale (fit to width or actual size), Vertical 101.9%
(cancels the printer's shorter row pitch), dither, auto levels, contrast, brightness, midtones, threshold, plus optional Blur and
Extra grit. Every printed generation is kept in memory (click to open, **Save contact sheet** lays them side by side as one PNG);
settings and the manual box are in localStorage (`degrade-printer-v1`), the generations are not. Scan from a file with **Open scan...**

## Haiku printer (haiku-printer/)

http://localhost:8765/haiku-printer/ prints a 5-7-5 haiku from *Moby-Dick* over a public-domain whale picture. **Found in the book**
(default) scans the novel for three runs of consecutive words that land exactly on 5, 7 and 5 syllables, preferring ones that start
after a sentence end, break at punctuation, avoid ending on a weak word (the, of, and...), avoid ALL-CAPS stage directions, and (option)
contain whale / sea words. The words are Melville's, unchanged and in order, and the credit line names the chapter. **Remix** trains a
RiTa Markov chain (order 3) on the book and builds each line from a generated sentence's opening words, seeding lines 2 and 3 with the
last two words of the line before. The same seed gives the same haiku. The text box can be edited by hand (syllable counts are shown).

`haiku.js` is the engine (`HaikuEngine.found / remix / count`); `rita.min.js` is RiTa 3.2.16 (GPL-3.0, from jsDelivr); `moby.txt` is
Project Gutenberg #2701 (the book is parsed from the second "CHAPTER 1. Loomings." to the licence footer; the first is the contents).
Syllables come from `RiTa.syllables` (about 17,000 distinct words, counted once at page load, roughly 2 s; the Markov model trains the
first time Remix is used).

Pictures: `whales/` holds 31 small (about 500-900 px wide) public-domain images, listed in `whales.json` with title, source and link:
11 from the Public Domain Image Archive (pdimagearchive.org, tag "whales") and 20 from Wikimedia Commons (licence checked as "Public
domain" in the API). Add more by dropping a file in `whales/` and adding a line to `whales.json`, or use "Use my own image...". Print:
the picture is dithered with `illustrated-printer/dither.js` (Auto tone, as in the other tools); a picture wider than tall is turned a
quarter turn by default so it runs along the roll and fills the 72 mm width (haiku text turns with it). Text styles: black or white
strips behind each line, one block, or an outlined line, in four web fonts. An optional credit line sits under the picture (always upright).
**Print** sends one `/api/print` job (`long: true` above 2400 rows); **Print batch** prints N haiku, each with a new seed and a random whale.


## Scanner generator (scanner-generator/)

http://localhost:8765/scanner-generator/ turns what a barcode / QR scanner reads into a texture, or prints a business card when a
button is pressed. One page, no build step. Five generators (flow field, Truchet tiles, interference rings, contour map, cellular
automaton) are seeded from the scanned text, so the same code always gives the same image; sliders change scale, density,
complexity, line weight, contrast and threshold, and the 1-bit result uses Floyd-Steinberg, Atkinson, Bayer or a hard threshold.
Prints go through `/api/print` (the page packs the 1-bit image into a 576-dot raster; narrower paper settings are centred).

- **Scan mode:** a USB scanner types the code like a keyboard and presses Enter; the page generates and (optionally) prints.
  "Camera scan" is for testing without a scanner (QR only on Linux Chrome; needs `lib/jsQR.js`, not bundled, or internet).
- **Card mode:** name, title, two contact lines, optional QR (`lib/qrcode.min.js`, qrcode-generator 1.4.4, MIT) and optional PNG
  logo, laid out as a side band or framed panel; or **Card source: My own full design** prints just an uploaded image. Text size
  sliders for name and details; long lines wrap (after spaces, `@` and `/`). Card is landscape (full 72 mm width, 1.75:1) or
  portrait (trim the sides). "New texture on every press" rerolls the seed each time.
- **Kiosk mode:** hides the interface; the chosen "Button key" (default Enter, set it with the Button key control) or a click on the
  preview prints a card, debounced 1.5 s. Esc leaves. Open `scanner-generator/#kiosk` (or run `scanner-generator/kiosk.sh`) to start
  straight in kiosk mode. Settings, logo and design are kept in the browser's localStorage (per browser profile).
- The page shows "Epson (/dev/usb/lpN)" once `/api/printer` finds the printer; the server always cuts, so the "Feed & cut" box only
  applies to the WebUSB / Serial fallbacks (those fail on Linux while the kernel's usblp driver owns the printer).

**Print darkness = print speed.** The density command (`GS ( K 2 0 49 m`) had NO measurable effect on the new phenol-free paper (an early strip that
seemed to show a gain was just the cold print head). Print SPEED (`GS ( K 2 0 50 m`, 1 = slowest, 0 = printer default) does: a scanned strip
that alternated default speed with slow levels gave dark text pixels of 7.9% at the default vs 9.4% at level 2 (+18%), 11.1% at level 4 (+40%),
12.7% at level 1 (+60%). Solid black fills did not change, and the dot-pattern patches were noisy, so slower printing makes TEXT/line work
heavier, not blacks blacker (photo effect untested). `/api/print-text` takes `speed` (0-17, validated), plus the older `density` and `emphasis`
(bold, about 2x dark pixels, too heavy for body text).

**Print darkness is in every printer app** (Book, Text, Redaction, Illustrated) through `shared/darkness.js`: one control and one
saved setting (`printer-darkness-v2` in the browser), so it is made once for the paper and used everywhere. Menu: Normal (speed 0) / A bit darker (2) / Darker (4, default) / Darkest (1, slowest); bold off.
Each app sends `speed` and `emphasis` with its print job.

**Book Printer part heading:** "PART 1 OF 3 / book names" is now an option (off by default) so a part starts with its book's own title. The option is
labelled "Print a part heading"; with it on, roll parts are labelled again.

### Print speed measurements and time estimates (TM-T20III, new phenol-free paper)

Measured by timing the USB writes while printing long runs of lines (`GS ( K 2 0 50 m` sets the speed level; 1 is the slowest, 0 the printer default).
The printer has a small input buffer (about 100 lines of text, ~6 KB; measured as the lines the host can write before the first stall on an idle printer)
that accepts data much faster than it prints, so a block needs about 100 lines to fill it and only the lines after that count (short blocks over-read the speed).
A block of ~250 lines (100 to fill the buffer, 150 to measure) is enough; the 750-line blocks used so far were more than needed. Speed was flat within 1.5% over minutes. Settled speeds, mm of paper per second
(a paper change mid-test showed up as a 123 s pause; speeds use the median over 40-line windows, so a pause cannot skew them):

| level | text | photos | dark text vs default | in the menu as |
|---|---|---|---|---|
| 0 | 229.6 | 71.3 | 1.0x | Normal |
| 1 | 22.5 | 22.5 | +35% | Darkest |
| 2 | 36.1 | 45.8 | +18% | |
| 3 | 55.6 | (min of text, 73) | +14% | |
| 4 | 68.8 | 72.8 | +20% | |
| 5 | 81.2 | (min of text, 73) | +21% | |
| 6 | 101.2 | 73.3 | +20% | **Darker (default)** |
| 7 | 127.8 | (73) | not tested | |
| 8 | 153.1 | 73.2 | +7% | A bit darker |

Images cap at about 73 mm/s whatever the level. Check: the whole English New Testament at Small (16,008 lines, 44 m) at level 1 took 33.4 min; the model predicts
33.6 (a 3% allowance covers the printer pausing to cool during very long prints). `shared/darkness.js` holds the table (`PRINT_SPEEDS`), `estimateSeconds()` and
`describeJob()`; every app shows "about N min to print" for the chosen darkness (Book Printer per part and in total). Menu rule: darkness stops improving below
level 6 (levels 2-6 all measure about +20%), so each menu step uses the fastest level that gives that darkness. Saved settings that named a removed level (2 or 4)
fall back to the default. Paper-saving for future speed tests: use ~250-line blocks (or pad lines with NUL bytes to fill the 6 KB buffer in fewer lines).

### Repeat darkness test (24 blocks, 8 speed levels x 3, random order; scans/darkness-repeat/)

> Note (2026-12-14): `scans/` was archived to the My Passport drive (`Archived Projects/Generative Flowers - scans.tar`) and removed from this folder; restore with `~/Desktop/Organization/undo-generative-flowers-scans.sh`.

Each speed level was printed 3 times in random order (plus 2 warm-up blocks), cut into 3 pieces, scanned (pieces in 3 orientations, dark backing) and
measured by `scans/darkness-repeat/analyze2.py` (OCR of each block's label confirms its level). Dark share of the text, mean (sd), vs the default speed:

| level | n | dark text px % | vs default |
|---|---|---|---|
| 0 default | 3 | 10.9 (0.8) | |
| 1 slowest | 3 | 14.6 (0.5) | +35% |
| 2 | 3 | 12.8 (0.6) | +18% |
| 3 | 3 | 12.4 (1.1) | +14% |
| 4 | 3 | 13.1 (0.3) | +20% |
| 5 | 3 | 13.2 (0.3) | +21% |
| 6 | 2 | 13.1 | +20% |
| 8 | 2 | 11.6 | +7% |

Findings: the earlier single-sample oddity (level 2 lighter than 4) was noise. Levels 2-6 are equally dark (~+20%), only level 1 goes further (+35%),
and level 8 is barely darker than the default. So the sensible choices are the default, the FASTEST of levels 2-6 (6, or 7 untested), and level 1.
Level 2 (36 mm/s) gives nothing level 6 does not. Caveats: B07 (piece 2) was cut off and B06 (level 8) mis-segmented, so levels 6 and 8 have n=2; later blocks
read slightly lighter (position correlation -0.4), so the absolute percentages vary a little by position.

**Book Printer heading:** a Heading section sets a Title and a Subtitle (for example "Old Testament" and "Douay-Rheims, translated by Richard Challoner"), printed at the top of every
part. When the text is split into several parts the title gets a part number ("Old Testament Pt 1", "Part 1", "Part 1 of 3" or none); a single part gets no number.
Optional: list the books in each part ("Genesis to Judges"), centre the heading. Empty title and subtitle = no heading. Remembered between visits (`book-printer-heading-v1`).
`partHeading()` in `book-printer/books.js` builds it.

**Book Printer paper preview:** a preview card (sticky beside the parts list, above it on narrow screens) draws the first 300 mm of the chosen part on a 576-dot-wide
canvas, using the same layout the print job uses, so line breaks, centring and the heading are exact (the lettering is a monospace stand-in for the printer's Font B).
It redraws as you type a title, change the size or the split; "Show in preview" on a part card, or the Part menu, chooses which part it shows.
