---
name: HypoExplorer
description: A restrained, data-forward explorer for hypothalamic differential expression, where color almost always encodes a result.
colors:
  signal-orange: "#F28E2B"
  data-up: "#E45756"
  data-down: "#4C78A8"
  db-gobp: "#4C78A8"
  db-hallmark: "#B07AA1"
  db-kegg: "#59A14F"
  db-reactome: "#E45756"
  taxonomy-brown: "#9C755F"
  app-bg: "#faf8f5"
  panel: "#ffffff"
  text-primary: "#27251e"
  text-mono: "#3d3a34"
  text-muted: "#65625c"
  border: "#e7e3de"
  border-dark: "#d4cfc8"
  row-hover: "#f4f1ed"
  row-selected: "#ede8e2"
  chip-bg: "#FFF8F0"
  warning: "#D97706"
  warning-bg: "#FEF3C7"
typography:
  display:
    fontFamily: "Geist Mono, IBM Plex Mono, ui-monospace, monospace"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Hanken Grotesk, Source Sans 3, -apple-system, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Hanken Grotesk, Source Sans 3, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "Hanken Grotesk, Source Sans 3, -apple-system, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Hanken Grotesk, Source Sans 3, -apple-system, sans-serif"
    fontSize: "10px"
    fontWeight: 700
    letterSpacing: "0.12em"
  mono:
    fontFamily: "Geist Mono, IBM Plex Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 500
rounded:
  sm: "3px"
  md: "4px"
  lg: "6px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "24px"
  "6": "32px"
components:
  button-primary:
    backgroundColor: "{colors.signal-orange}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  button-primary-hover:
    backgroundColor: "#e07a1e"
  button-default:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "8px 12px"
  card:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.lg}"
    padding: "16px"
  tab-active:
    textColor: "{colors.text-primary}"
    padding: "8px 16px"
  chip:
    backgroundColor: "{colors.row-selected}"
    textColor: "{colors.db-gobp}"
    rounded: "{rounded.md}"
    padding: "3px 9px"
---

# Design System: HypoExplorer

This file states the design rules. The token values themselves live in the `:root` block and utility classes of `index.html`, in `public/fonts/typography.css` and in `src/styles/constants.ts`; the values quoted here are a snapshot, and where they disagree the code wins.

## 1. Overview

**Creative North Star: "The Lab Notebook"**

HypoExplorer reads like ink on paper. Near-white surfaces (`#faf8f5` page, `#ffffff` panels), warm hairline rules, and prose set in Hanken Grotesk. The data is the ink: every number, gene id, count, and p-value is set in Geist Mono so figures line up in columns and never hide inside running text. Color is rationed. It stays out of the chrome and appears only when it carries a result, a red point is up-regulated, a blue point is down-regulated, a single orange element is the thing you have selected right now.

The system is dense without being loud. It frames live scientific output (volcano plots, enrichment tables, QC panels) in the quietest possible chrome: a 44px topbar, a 232px navigator, a 4px accent strip (the active population's color in the explorer, the brand gradient on full-page views), and 1px borders doing the structural work that shadows would do in a flashier product. Nothing competes with the plot. The interface is a notebook margin, not a poster.

It explicitly rejects the dashboard-SaaS reflexes that scientific tools tend to drift into: gradient hero metrics, purple-to-blue washes, glassmorphism, identical icon-and-heading card grids, and color used for decoration. If an element is colored here, a reader should be able to say what that color means.

**Key Characteristics:**
- Ink-on-paper restraint: tinted near-whites, never `#000` or `#fff` for text.
- Color earns its place by encoding meaning (direction, group, pathway source, selection).
- Mono for every figure; Sans for every sentence.
- Flat at rest; depth appears only on hover, selection, and overlays.
- One accent (orange) per view, marking the single active thing.

## 2. Colors: The Result-Bearing Palette

A restrained neutral field carrying a small set of meaning-bearing accents. There are only a handful of hues, and each one says something.

### Primary
- **Signal Orange** (`#F28E2B`): The one voice. Marks the single active or selected element in any view, the chosen population, the active tab underline, the primary action button, the input focus ring. It never decorates and never appears twice as a selection in the same frame.

### Secondary (the direction pair)
- **Up Red** (`#E45756`): Up-regulated genes and positive logFC and NES. Appears on volcano points, and as text in summary tables and pathway NES cells where the result passes FDR (`src/statistics/direction.ts`); a value that does not is neutral. Its CSS token is still named `--color-obese`, from when every study was obese versus normal.
- **Down Blue** (`#4C78A8`): Down-regulated genes (token `--color-normal`) as a mark. The same blue doubles as the GO:BP pathway-database hue. Links and control text use the darker `--accent` (`#3e6592`), which keeps 4.5:1 on the page as well as on a panel.

### Tertiary (the categorical and pathway palette)
- **Hallmark Purple** (`#B07AA1`), **KEGG Green** (`#59A14F`): Pathway-database identity colors, alongside GO:BP blue (`#4C78A8`) and Reactome red (`#E45756`). This four-color set tags where an enrichment result came from.
- **Taxonomy Brown** (`#9C755F`): The fifth voice, used for non-neuronal and cross-model contexts and as the closing stop of the brand ribbon.
- **The Population Palette**: Cell-population dots use a generated per-dataset palette (a curated head plus HSL-spaced remainder), roughly 60 hues. These are categorical identity, not semantic, and are generated at preprocess time, not hand-authored here. They are for marks: a name is ink beside a dot in its colour (`IdentityLabel` in `src/common/IdentityLabel.tsx`; `DbPill` and `DbBadge` do the same for a pathway database), because most of these hues fall well under 4.5:1 as text.

### Neutral
- **Ink** (`#27251e`, text-primary): Primary text. The darkest value in the system; the system never reaches pure black.
- **Graphite** (`#3d3a34`, text-mono): Secondary text and mono figures at rest.
- **Stone** (`#65625c`, text-muted): Labels, captions, secondary metadata, the quiet voice.
- **Page** (`#faf8f5`) and **Panel** (`#ffffff`): The two-tone surface system. Page is the canvas; panels and the sidebar sit a half-step lighter or framed against it.
- **Hairline** (`#e7e3de`, border) and **Edge** (`#d4cfc8`, border-dark): 1px structural rules and control outlines.
- **Row Hover** (`#f4f1ed`) and **Row Selected** (`#ede8e2`): Navigator and table row states, warm neutral tints that stay clear of the up-red and down-blue result colours.

### Utility
- **Warning Amber** (`#D97706` on `#FEF3C7`): The single caution slot, reserved for under-powered QC designs (a group with n below 3). Used as a small triangle, never as a fill.
- **Chip Cream** (`#FFF8F0`): A barely-there warm tint for selected-gene chips, the only place the orange family touches a surface.

### Named Rules
**The One Voice Rule.** Signal Orange marks at most one active element per view. Its rarity is the signal; a second orange selection in frame means the design is lying about what is active.

**The Meaning-Only Color Rule.** Red is up. Blue is down. These bindings are absolute: the tokens live in `src/styles/constants.ts` (`DIRECTION_UP_COLOR`/`DIRECTION_DOWN_COLOR` and their hex twins), and which tier earns a text colour is decided in `src/statistics/direction.ts` (the darker text tokens for text, the chart fills for marks only). Contrast arms are named per study (each contrast's own baseline and case titles) and drawn in their group colors, not in a fixed Obese/Normal pair. Color is never chosen for looks; if you cannot name what a color encodes, it should be a neutral.

## 3. Typography

**Heading Font:** Hanken Grotesk, weight 600, tracking -0.01em
**Body / Control Font:** Hanken Grotesk (with Source Sans 3, `-apple-system`, `BlinkMacSystemFont`, sans-serif fallback)
**Figure / Mono Font:** Geist Mono (with IBM Plex Mono, `ui-monospace`, monospace fallback)

**Character:** One grotesk carries headings, prose, navigation, controls and compact table labels, so the interface reads as a quiet instrument rather than a publication; headings separate by weight and size, not by a second family. Hanken Grotesk was chosen as the closest open-licence match to the calm grotesk used by search tools such as Perplexity. It has no Greek or Cyrillic and lacks a few symbols such as some arrows, so Source Sans 3 follows it in the stack and supplies those characters, such as the α in TNF-α. Geist Mono, the monospace companion to that grotesk, keeps gene symbols and numerical readouts legible and aligned; IBM Plex Mono stays second in its stack for any glyph it lacks. Shared CSS stacks live in `public/fonts/typography.css`; inline React styles use `FONT_HEADING`, `FONT_SANS` and `FONT_MONO` from `src/styles/constants.ts`. Body text sits at 13px, smaller than consumer defaults, because the reader is scanning tables and plots, not reading paragraphs.

### Hierarchy
- **Display** (Mono, 700, tracking -0.02em): The hero readout. 28px for the gene name on a gene page and the headline figures on the QC tab; 20px for the active population id in the explorer hero, which shares its line with the arm pills and contrast selector. The one place a number gets large.
- **Headline** (Sans, weight 600, tracking -0.01em): Page and prose section headings, using each view's existing size and spacing. The approved logo remains raster artwork.
- **Title** (Sans, 13px, 600): Tab labels, compact card labels, table headers and active navigator rows. Prose headings and study-card titles use the heading stack; gene and accession headings retain Mono where already explicit.
- **Body** (Sans, 13px, 400, line-height 1.5): Default running text and descriptions. Cap measure at 65 to 75ch for any long-form prose (methodology, acknowledgements).
- **Label** (Sans, 10px, 700, tracking 0.12em, UPPERCASE): Section eyebrows in the navigator and panels. The quietest, most-tracked type in the system.
- **Mono** (Mono, 12px, 400 to 500): Every gene id, count, p-value, logFC, breadcrumb, and dataset slug.

### Named Rules
**The Numbers Are Mono Rule.** If it is a figure (id, count, statistic, coordinate), it is Geist Mono. Numbers never sit in Sans, so columns of data always align.

**The Quiet Label Rule.** Section labels are 10px, 700 weight, 0.12em tracked, uppercase, and muted slate. They orient without shouting. A label that competes with its content is too loud.

## 4. Elevation

The system is flat by default. Surfaces are defined by 1px borders and the two-tone page/panel relationship, not by drop shadows. Depth is a response to state, not a resting decoration: a card lifts when you hover it, an overlay floats above the work. Three shadow steps exist, and they escalate with intent.

### Shadow Vocabulary
- **Resting lift** (`box-shadow: 0 1px 4px rgba(0, 0, 0, 0.10)`): The hairline shadow under cards and panels. Barely there; it separates a surface from the page without announcing itself.
- **Hover / active lift** (`box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12)`): The response when a tile or card is hovered or becomes active. The surface deepens in place; nothing moves under the pointer (§7).
- **Overlay** (`box-shadow: 0 12px 48px rgba(0, 0, 0, 0.25)`): Modals and the update prompt only. The one place the system goes genuinely dark and deep, because it is taking over the screen.
- **Accent glow** (`box-shadow: 0 2px 6px rgba(242, 142, 43, 0.3)`): The soft orange halo under the primary action button, the single shadow that carries color.

### Named Rules
**The Flat-By-Default Rule.** Surfaces are flat at rest with a hairline border and at most the resting lift. Shadows deepen only in response to hover, selection, or an overlay taking the screen. If a static surface needs a heavy shadow to read, the border or the spacing is wrong.

**The Thick Edge Means State Rule.** The only edges thicker than 1px encode state, never decoration: the 4px top accent strip carries the active population's color (or, on full-page views, the brand gradient), and the 3px left border on the active navigator row carries the selection. There are no decorative side stripes anywhere else. One known exception breaks this rule: the Methodology page's `Callout` (`src/methodology/MethodologyView.tsx`) uses a 3px left border; treat it as design debt, not precedent.

## 5. Components

Quiet chrome around live data. Controls are small, bordered, and rectangular with gently rounded corners; states are conveyed by tint and a single accent rather than by heavy fills.

### Buttons
- **Shape:** Gently rounded (`4px`, `--r-md`) for both. `.btn--primary` extends `.btn` in `index.html`, so it differs only in fill, border and glow.
- **Primary:** Signal Orange fill (`#F28E2B`), white text, `4px 12px` padding, with the orange accent glow. Used once per view for the dominant action (Compare, Retry). The prerendered public pages use ink text on the same orange, which also survives printing without the fill.
- **Default / Ghost:** White or transparent fill, `#27251e` text, 1px `#d4cfc8` edge, `4px 12px` padding. The everyday control (Changelog, table toggles).
- **Hover / Focus:** Default buttons warm to Row Hover (`#f4f1ed`); primary darkens to `#e07a1e`. Focus is always a 2px Signal Orange outline at `-2px`/`1px` offset, never removed. The first Tab stop of every view is a skip link to its main content (`src/common/SkipLink.tsx`). That holds after a move inside the app too: focus that fell to the page moves, unseen, to a marker just before the link that names the new view. In a forced-colours mode (Windows High Contrast) one shared sheet, `src/styles/forcedColors.css`, says what is chosen and what has focus in the system's own colours; a new kind of selected state is added there. Paper has one shared sheet too, `src/styles/print.css`: a stylesheet that caps a table's frame to the window adds that frame to its list, so that every row prints.

### Chips
- **Gene chip:** Row Selected background (`#ede8e2`), down-blue text, `4px` radius, `3px 9px` padding, mono. Selected genes carry the warm Chip Cream (`#FFF8F0`) variant.
- **Group / contrast pill:** A small dot in the arm's group color plus a mono count and the group's name, in a faint tinted pill with a 12px radius (`ArmPills` in `src/common/StudyMetadata.tsx`). The hero's arm readout, labelled with the active contrast's own arm names, the case group first, as every comparison is titled ("HFD vs Chow"). When a name starts with a digit, the count is written "n=4 · 125 days old". Library cards and the record's fact strip show the same two arms on one plain line (`ArmLine`), never as bare numbers.

### Cards / Containers
- **Corner Style:** `6px` (`--r-lg`) for cards. There is no larger radius token; the few 12px radii (arm pills, the confirm dialog) are set inline.
- **Background:** Panel white (`#ffffff`) on the page (`#faf8f5`).
- **Shadow Strategy:** Resting lift at rest, hover lift on interactive cards, with no travel (see Elevation).
- **Border:** 1px Hairline (`#e7e3de`), darkening to Edge (`#d4cfc8`) on hover.
- **Internal Padding:** `16px` (spacing 4) standard; `24px` (spacing 5) for generous panels.

### Inputs / Fields
- **Style:** Panel-white fill, 1px Hairline or Edge border, `6px` radius, mono or sans depending on content.
- **Focus:** Border shifts to Signal Orange with a soft orange ring (`box-shadow: 0 0 0 3px rgba(242, 142, 43, 0.15)`). No glow on blur.
- **Search variants:** A leading magnifier glyph and an optional trailing clear control; the navigator filter and gene search share this pattern.

### Navigation
- **Topbar:** At least 44px tall, panel-white, 1px bottom hairline. Logo left, utilities right. Full-page views add a mono breadcrumb after the logo; the explorer has none, because the study line below names the dataset (its name opens the library), the hero names the population and the active tab names the view. The utilities share one treatment: 28px tall, 1px Edge border, `4px` radius, 12px Sans, with Mono only for figures (the compare-set count, the version).
- **Tabs:** Underline tabs. Inactive is muted slate; active is ink text at 600 weight over a 2px Signal Orange underline, which is one mark that slides between tabs (§7), not a border on each. Hover warms the label and adds a 2% wash.
- **Sidebar navigator:** A scrollable list of population rows, each a colored dot, a mono id, and a truncated marker label. The active row carries Row Selected fill and a 3px Signal Orange left border.

### Signature: The Accent Strip
A 4px horizontal bar. In the explorer it sits at the top of the main column and takes on the active population's color; Compare mode has no single population, so it has no strip (`src/App.tsx`). Full-page views built on `src/common/PageShell.tsx` render a five-stop brand gradient (blue, green, red, purple, brown: `PAGE_ACCENT_GRADIENT` in `src/styles/constants.ts`) above their header; the hub draws the same gradient through its own CSS (`.hub-ribbon` in `index.html`), the prerendered public pages draw it above their header (`scripts/lib/seoPages.mts`), and the tracker has no strip. It is the app's one piece of pure color-as-identity and its strongest brand signal.

## 6. Do's and Don'ts

### Do:
- **Do** bind color to meaning: Up Red (`#E45756`) for up-regulated, Down Blue (`#4C78A8`) for down-regulated, the four database hues for pathway source.
- **Do** reserve Signal Orange (`#F28E2B`) for exactly one active or selected element per view.
- **Do** set every number, id, and statistic in Geist Mono so figures align in columns.
- **Do** define surfaces with 1px hairline borders and keep them flat at rest; let shadows deepen only on hover, selection, and overlays.
- **Do** let the 4px accent strip carry the active population's color as the primary brand moment.
- **Do** tint neutrals toward the warm off-white family (after Perplexity's surfaces); the darkest text is Ink (`#27251e`), never black.

### Don't:
- **Don't** use `#000` or `#fff` for text or chrome. The system bottoms out at `#27251e` on `#faf8f5` / `#ffffff`.
- **Don't** introduce a second saturated accent or use color decoratively. If you cannot name what a color encodes, make it a neutral.
- **Don't** use `border-left` or `border-right` greater than 1px as a decorative stripe on cards or callouts. The only thick edges in the system encode state (the 4px top strip, the 3px active-row border).
- **Don't** reach for gradient hero metrics, purple-to-blue washes, glassmorphism, or identical icon-and-heading card grids. These are the dashboard-SaaS reflexes this tool exists to avoid.
- **Don't** animate layout properties or add bounce. Motion follows §7.
- **Don't** let chrome compete with the plot. When in doubt, remove a border, mute a label, or drop a color before adding one.

## 7. Motion

Motion explains a change: where a surface came from, where it went, what it belongs to. It is never decoration, and it is quiet: a reader working through tables should feel that the interface is steady and answers at once, not that it performs. The tokens are in the `:root` block of `index.html`; the shared primitives are in `src/styles/motion.css`, with `usePresence`, `useExitThen` and `restartAnimation` in `src/common/motion.ts`.

### Durations and curves
- **Press** (70ms): the scale-down (`--press-scale`, 0.97) that answers a pointer going down on a button. No delay, ever.
- **Fast** (130ms): hover and selection colour, chevrons turning, chips arriving, a label swapping in place.
- **Pop** (160ms): popovers and menus, and a selection indicator sliding to its new option.
- **Base** (200ms): content replacing a placeholder, a tab body, a disclosure opening, a notice arriving.
- **Slow** (260ms): dialogs and sheets, which take over the screen.
- **Exit** (140ms): anything leaving is shorter than its entrance.
- **Bump** (480ms): the one soft highlight on a value the reader just changed.
- **Wait delay** (280ms): a loading veil or spinner appears only if the wait outlasts it, so cached loads never flash.
- Enter decelerates (`--ease-out`), exit accelerates (`--ease-exit`), and state changes in place ease both ends (`--ease-standard`).

### Rules
- **Explain, don't decorate.** A popover drops 4px out of its trigger; a dialog settles 8px from below; a sheet rises from the edge it is anchored to; a disclosure body drops in under its toggle; content that replaced a placeholder only fades, because nothing travelled.
- **One language.** The same kind of change uses the same primitive everywhere: `.motion-pop` for popovers, `.motion-fade` for swaps, `.motion-reveal` for disclosures, `.motion-chevron` for every caret (one glyph that turns, never a swapped ▸/▾), `.motion-notice` for a confirmation, `.motion-bump` for a count the reader just changed, `UndoNotice` for the take-back.
- **A selection that moves, travels.** Tab bars and segmented controls draw one mark (`.motion-indicator`, placed by `useSelectionIndicator` in `src/common/selectionIndicator.ts`) that slides from the old option to the new one; the options draw no underline or fill of their own. Only a change of selection animates: the first placement, a resize or a font swap snaps, so the mark follows a window being dragged instead of trailing it. A label that turns bold when selected sits in `.bold-stable`, which reserves the bold width, so selecting never nudges the neighbours.
- **A label that changes keeps its place.** A control whose words change (Download CSV → Preparing… → ✓ Downloaded, Share analysis → ✓ Link copied, Show volcano ↔ Hide volcano) stacks every label in one cell (`.motion-swap`; `SwapLabel` in `src/common/SwapLabel.tsx` for a two-state toggle): the control keeps its width and the labels cross-fade. A sortable header's arrow has a slot that is always there, before the label where the column is right-aligned so that the label ends where its figures do, and a count inside a control reserves its figures, so neither changes a width. Every confirmation stays for the same beat (`CONFIRM_DWELL_MS`).
- **Every × answers the same way.** A button that closes, removes or clears is `.icon-x`: a wash on hover, the press scale, the orange focus ring. A quiet text button is `.text-action`. No clickable element answers with the cursor alone.
- **Leaving is animated however it happens.** A top-layer menu the browser light-dismisses plays the same exit as one closed by Escape (`.motion-pop[popover]`); a control inside a dialog that closes it uses `useModalClose`, so the dialog's exit plays.
- **A new view starts at its top.** Moving to another view resets the window's scroll; Back and Forward, and Go back from a refused link, return to where that view was left (`src/common/viewScroll.ts`), including a pane the view scrolls itself (`data-view-scroller`) and the lists and folds the reader opened on the gene, pathway and search pages (`src/common/entryMemory.ts`). A tab or a filter inside a view keeps its scroll. While a view's code loads, its header and breadcrumb are already there; only the body waits.
- **A jump inside a page glides** (`scrollToSection`), and is instant under reduced motion; the contents rail marks the section being read.
- **Transitions for state, so it can be interrupted.** Popovers and dialogs enter through `@starting-style` and leave through `[data-closing]`; pressing again while one is moving turns it round from where it is.
- **Restraint.** Frequent actions get less motion, not more: autocomplete lists, menu items under the arrow keys, volcano redraws, a new track in the explorer, scientific plots (bar charts draw at once, with no grow-from-zero) and counts do not animate.
- **Nothing moves under the pointer.** Space that content will need is held for it: the Gene Explorer's selection strip keeps its height whether it holds no gene or forty, a pager keeps its place when there is one page, a busy label shares its cell with the idle one, and a placeholder has the size of what replaces it (gene-page tiles, search-row summaries, library counts and the Visium dialog's status row are all sized before their data arrives). A control that lengthens a list sits above what it changes or keeps its place when pressed; an Undo offer or a notice takes a fixed slot, never a row that collapses on a timer; a dialog sized to its content is anchored toward the top, so growing content never re-centres it; a menu's anchor does not move while the menu is open. Results being recomputed stay on screen, dimmed only if the wait outlasts the first beat (`.stale-dim`). Removing a chip is instant, and so is hover on rows of a long table or list (`.hover-row` has no transition): scrolling under a still pointer changes the hovered row every frame, and a fade on each costs frames (measured on the library).
- **Only compositor properties.** Opacity, translate, scale and rotate, plus colour on small controls. Never width, height, margin or position. Progress fills use `scale`, not `width`.
- **Reduced motion.** Under `prefers-reduced-motion: reduce` the distance and scale tokens become 0 and 1, so every primitive becomes a short cross-fade; spinners and skeleton pulses stop (the progress sweep becomes a static half bar).
- **Destructive one-click actions act at once and offer Undo** (`src/common/UndoNotice.tsx`) where the content was, instead of asking first. When the action removed the control that had keyboard focus, focus moves to Undo, and Undo hands it back to the restored control, or to the place where it stood when that control does not come back.
- **A failed load says so one way:** "Could not load … [Try again]" (`src/common/LoadFailed.tsx`), with Try again only where a retry can help; absent data is not a failure and says what is absent instead. A failed export says so beside its button, never in a browser alert; internal error text stays in the console. A link that leads nowhere says so at the foot of the window (`src/common/MissingLinkNotice.tsx`) and leaves the page as it was.
- **Touch is a pointer, not a width.** Touch-target sizes apply to any coarse pointer; layout follows width. A sheet sits on the bottom edge it rises from. A dialog ignores pointer presses until its entrance has played, so a double tap cannot land on what just appeared, and on a coarse pointer nothing focuses a text field on opening. A row that scrolls sideways fades its trailing edge (`.scroll-fade`).
- **The control answers first.** A press on a control that drives a long list (the library, Compare's chart grid) paints the control's own state at once; the list follows.
