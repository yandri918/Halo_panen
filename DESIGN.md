# DESIGN.md: Halo Panen Buyer Purchasing Desk

## Design Read

Reading this as: Agricultural buyer purchasing desk (operational dashboard) for Indonesian commodity collectors (pengepul) and hackathon evaluators, in a warm market-ledger editorial style, dial ENERGY 2 / RHYTHM 2 / MOTION 1.

## Dials

- **ENERGY: 2 (Balanced)**
  Clear hierarchy and warm agricultural personality without loud marketing theatrics. An operator scanning chili offers at 05:30 needs immediate legibility, not animation fireworks.
- **RHYTHM: 2 (Consistent with purposeful breaks)**
  The primary purchasing ledger band anchors the top of the Summary screen with a full-width allocation bar, followed by an asymmetric two-column workspace (offer decision queue on the left, live policy & market context rail on the right) rather than four equal stat cards.
- **MOTION: 1 (Hover, focus, and state transitions only)**
  Fast, functional transitions (120ms to 160ms) for tabs, drawers, theme switches, and decision feedback. Zero endless pulses, zero floating elements, zero scroll choreography. Respects `prefers-reduced-motion`.

## Identity & Character

- **Visual metaphor:** Indonesian wholesale market weighing book (*buku catatan timbangan pengepul*). Warm rice-paper ground, crisp ink rules, disciplined tabular figures for kilograms and Indonesian Rupiah.
- **Identity motif:** A 3px top ink rule on primary decision surfaces combined with strictly aligned tabular numbers (`font-variant-numeric: tabular-nums`) for every weight (kg) and currency (Rp) figure.
- **One deliberate accent:** Chili Vermilion (`#A8241A` light / `#FCA5A5` dark) reserved strictly for chili exception alerts (`EXCEPTION_REQUESTED`), reject actions, and policy ceiling warnings. Never sprayed across buttons, badges, or nav items.

## Color System (2 Core + 1 Accent + Neutrals, WCAG AA/AAA Verified)

### Light Theme (Default, for bright daytime market & warehouse use)
- `--bg-canvas`: `#F7F4EE` (warm rice-paper ground, reduces glare vs stark `#FFFFFF`)
- `--bg-surface`: `#FFFFFF` (ledger sheet surface for tables, forms, and offer rows)
- `--bg-subtle`: `#EFEAE0` (secondary grouping and table headers)
- `--ink-primary`: `#1A241E` (14.55:1 on canvas, 15.97:1 on surface)
- `--ink-muted`: `#45544B` (7.29:1 on canvas, 8.01:1 on surface)
- `--border-subtle`: `#D6CEC0`
- `--border-strong`: `#78857C` (non-text boundary >= 3:1)
- `--core-pine`: `#194D33` (Harvest Pine, primary actions & active navigation; `#FFFFFF` text = 9.76:1)
- `--core-ochre-bg`: `#FEF3C7` / `--core-ochre-ink`: `#7C4200` (7.15:1; DEMO provenance & pending approval state)
- `--accent-chili`: `#A8241A` (Chili Vermilion; `#FFFFFF` text = 7.16:1; exception alerts & reject actions only)

### Dark Theme (Working Toggle, for pre-dawn or low-light operator checks)
- `--bg-canvas`: `#121815`
- `--bg-surface`: `#1A231E`
- `--bg-subtle`: `#222E27`
- `--ink-primary`: `#F2F0EA` (15.79:1 on canvas, 14.14:1 on surface)
- `--ink-muted`: `#B0BCB4` (8.21:1 on surface)
- `--border-subtle`: `#33423A`
- `--border-strong`: `#6D7F75`
- `--core-pine`: `#6EE7A8` (`#0E1511` ink = 12.04:1)
- `--core-ochre-bg`: `#3B2706` / `--core-ochre-ink`: `#FDE68A` (11.40:1)
- `--accent-chili`: `#FCA5A5` on `#3F1515` (8.32:1)

## Typography

- **Display / Wordmark & Screen Headings:** `Fraunces` (Georgia fallback). Chosen because its warm optical serif gives the ledger an editorial, trade-book authority distinct from generic tech SaaS sans-serifs.
- **UI Body & Numerals:** `Plus Jakarta Sans` (system-ui fallback) with `font-variant-numeric: tabular-nums`. Chosen for native Indonesian readability and crisp vertical alignment of Rupiah and kilogram columns.
- **Scale:** Fluid headings via `clamp()`, body `1rem` (16px) minimum for readability at 200% zoom, zero large monospace headings, zero wide-tracked uppercase headers.

## Radius, Elevation & Affordance

- **Radii:** Deliberate two-step scale: `6px` for inputs, badges, and ledger surfaces; `10px` for primary action buttons and dialogs. No uniform pill-shaped UI.
- **Elevation:** Flat ground plane by default using 1px borders; shadow used only on the mobile navigation drawer and decision confirmation dialog to separate overlays from the ledger.
- **Tap Targets & Keyboard:** Every button, tab, and nav item has `min-height: 44px`, `cursor: pointer` when enabled, `cursor: not-allowed` when disabled, and a 3px solid `:focus-visible` outline using `--core-pine` (>= 8.8:1 contrast).

## Copywriting Rules

- Plain, operational Indonesian matching PRD terminology (*pengepul*, *penawaran*, *harga acuan*, *kebijakan pembelian*).
- Zero em dashes (`—`), zero decorative emoji, zero AI buzzwords (*AI Powered*, *Seamless*, *Revolutionary*).
- Every demo figure is explicitly marked `DEMO` with its real provenance date; no fabricated trends or fake deltas.
