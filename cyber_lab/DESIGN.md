---
name: CyberLab Control Center
description: Precision single-host security lab workspace built on flat tinted layers, crisp hairlines, and state-first hierarchy across Obsidian Ember, Nordic Teal, and Paper & Ink themes.
colors:
  ember-accent: "#e5852b"
  ember-accent-hover: "#f59e0b"
  ember-accent-text: "#fbbf24"
  running-emerald: "#10b981"
  warning-amber: "#f59e0b"
  danger-crimson: "#dc2626"
  obsidian-canvas: "#0b0d11"
  obsidian-rail: "#11141b"
  obsidian-card: "#161a23"
  obsidian-elevated: "#1c212d"
  obsidian-hover: "#222837"
  ivory-ink: "#f4f3ef"
  warm-ash: "#c9c7bf"
  muted-stone: "#9d9b94"
  hairline-border: "rgba(255, 255, 255, 0.08)"
  strong-border: "rgba(255, 255, 255, 0.14)"
  teal-accent: "#14b8a6"
  paper-canvas: "#f4f3ee"
  paper-accent: "#b45309"
typography:
  display:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  title:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.35
  body:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.4
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.45
rounded:
  badge: "6px"
  control: "10px"
  card: "14px"
  modal: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.ember-accent}"
    textColor: "{colors.obsidian-canvas}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-primary-hover:
    backgroundColor: "{colors.ember-accent-hover}"
  button-ghost:
    backgroundColor: "{colors.obsidian-card}"
    textColor: "{colors.warm-ash}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-danger:
    backgroundColor: "{colors.danger-crimson}"
    textColor: "{colors.ivory-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  card-lab:
    backgroundColor: "{colors.obsidian-card}"
    textColor: "{colors.ivory-ink}"
    rounded: "{rounded.card}"
    padding: "16px"
  input-search:
    backgroundColor: "{colors.obsidian-canvas}"
    textColor: "{colors.ivory-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "8px 96px 8px 40px"
---

# Design System: CyberLab Control Center

## Overview

**Creative North Star: "The Operator Workbench"**

CyberLab treats container orchestration for 800+ vulnerability labs like a precision hardware workbench rather than decorative cybersecurity theater. Every surface recedes into quiet, cool-neutral slate so that active lab state—running containers, open ports, CVE identifiers, and live pull progress—registers immediately at a glance without visual noise.

Density and restraint govern the interface. Stopped catalog entries stay quiet and low-chroma; active targets, shell actions, and error banners earn contrast on purpose. All surfaces respond identically across three switchable palettes (**Obsidian Ember** as canonical default, **Nordic Teal** for ocean dark sessions, and **Paper & Ink** for sunlit high-contrast workspaces) driven strictly through semantic CSS variables.

**Key Characteristics:**
- Flat tonal layering across canvas, rail, card, and elevated dark steps separated by subtle translucent hairlines (`hairline-border`), avoiding fake glow halos or two-axis background grids.
- Strict font separation: `IBM Plex Sans` for navigation, descriptions, and UI controls; `JetBrains Mono` strictly for lab slugs, CVE tags, ports, CLI snippets, and logs.
- Concentric border radii stepping proportionally from dialogs down to micro-badges with tabular numerals (`tabular-nums`) on every count, disk metric, and container stat.
- Zero un-tinted neutral grays or hardcoded color classes in dynamic JS markup—all states route through semantic classes.

## Colors

A restrained dark-first neutral ramp anchored by Obsidian Canvas and topped by a single warm Ember Accent for primary interaction, paired with clear semantic signals for Running, Warning/CVE, and Danger states.

### Primary
- **Ember Accent** (`ember-accent`): Primary interactive anchor used exclusively for active navigation highlights, active view toggles, primary `Shell` / `Start` calls to action, link text accents, text carets, and keyboard focus outlines. Transitions to **Ember Accent Hover** (`ember-accent-hover`) on pointer hover; readable highlights on dark cards use **Ember Accent Text** (`ember-accent-text`).

### Secondary & Alternate Palettes
- **Nordic Teal Accent** (`teal-accent`): Alternate dark-theme accent paired with deep blue-teal neutrals (`#081014` canvas → `#1d3440` hover) for operators preferring cool instrumentation tones.
- **Paper & Ink Light Accent** (`paper-accent`): Accessible deep burnt amber paired with **Paper Canvas** (`paper-canvas`) and pure card surfaces (`#ffffff`) while holding >= 4.5:1 text contrast on white buttons.
- **Semantic State Signals**: **Running Emerald** (`running-emerald`) marks active Docker containers, running pills, and running card tints; **Warning Amber** (`warning-amber`) marks busy Compose pull/start states and CVE tags; **Danger Crimson** (`danger-crimson`) marks destructive `Stop` / `Stop All` actions and API disconnect alerts.

### Neutral
- **Obsidian Canvas** (`obsidian-canvas`): Base application canvas, input wells, terminal container background, and drawer headers.
- **Obsidian Rail** (`obsidian-rail`): Secondary structural layer for the fixed left directory sidebar, header bar, telemetry modals, and Inspector Drawer body.
- **Obsidian Card** (`obsidian-card`): Default catalog card, ghost button, and domain Bento container background.
- **Obsidian Elevated** (`obsidian-elevated`) & **Obsidian Hover** (`obsidian-hover`): Interactive hover states, stopped badges, and nested info rows.
- **Ivory Ink** (`ivory-ink`), **Warm Ash** (`warm-ash`), and **Muted Stone** (`muted-stone`): Three-tier text hierarchy ensuring WCAG AA (>= 4.5:1) legibility across every tinted background.

### Named Rules
**The Quiet Catalog Rule.** Stopped labs render with subdued borders and muted ghost actions so the eye snaps straight to running labs (`running-emerald`), busy tasks (`warning-amber`), and active CTAs (`ember-accent`).

**The Token-Only Surface Rule.** Every component and JS template references semantic CSS classes and variables—never raw Tailwind palette utilities (`slate-*`, `sky-*`, `emerald-*`)—so switching between Ember, Teal, and Light transforms the entire workspace cleanly without contrast failures.

## Typography

**Display & Body Font:** `IBM Plex Sans` (weights `400`, `500`, `600`, `700`) with system geometric sans fallbacks.
**Technical / Code Font:** `JetBrains Mono` (weights `400`, `500`, `600`) with monospace fallbacks.

**Character:** `IBM Plex Sans` brings neutral technical clarity with tight negative tracking on headings, while `JetBrains Mono` ensures vulnerability slugs, port mappings, CVE IDs, and Docker metrics align cleanly in dense grids and tables.

### Hierarchy
- **Display / App Title** (`h1`, `600` semi-bold, `22px`, line-height `1.2`, tracking `-0.02em`): Top bar brand title (`CyberLab`).
- **Headline / Section Header** (`h2`, `600` semi-bold, `17px`, line-height `1.3`, tracking `-0.015em`): Catalog overview and documentation headings inside README prose.
- **Title / Modal & Card Heading** (`h3`, `600` semi-bold, `15px`, line-height `1.35`): Modal headers, drawer titles, and lab card titles (`14px` monospace when rendering repo slugs).
- **Body** (`400` regular, `14px`, line-height `1.5`, max prose measure `72ch`): Descriptions, confirmation prompts, and Markdown README prose.
- **Label / Micro UI** (`500`–`600`, `11px`–`12px`, tracking `0.05em` when uppercase): Sidebar `QUICK VIEWS` / `DIRECTORY TREE` labels, status badges, and compact action buttons.

### Named Rules
**The Earned Monospace Rule.** Reserve `JetBrains Mono` for data that operators copy, scan vertically, or compare numerically (`slugs`, `CVE-YYYY-NNNN`, port numbers, CLI commands, container IDs, and terminal/log output); keep button verbs, descriptions, and navigation labels in `IBM Plex Sans`.

**The Tabular Figures Rule.** Apply `tabular-nums` to every counter, range readout, container count, disk capacity, download speed, and `docker stats` cell so live 5-second polling never causes layout jitter.

## Layout

- **Application Shell**: Full-bleed edge-to-edge two-column shell (`w-full`) anchoring the explorer rail flush against the left viewport edge across standard and ultrawide screens.
- **Top Header**: Single-row `56px` (`3.5rem`) sticky bar (`z-40`) with translucent backdrop blur (`backdrop-filter: blur(12px)`). Never wraps onto two rows on mobile (`390px+`); hides secondary counters and relocates the theme switcher into the mobile drawer below `640px`.
- **Left Explorer Sidebar**: Fixed `256px`–`272px` sticky rail (`lg:sticky top-14 h-[calc(100vh-3.5rem)]`) housing Quick Views and a recursive collapsible Directory Tree; slides over from `-translate-x-full` on `< 1024px`.
- **Main Workspace**: Responsive spacing on a `4px`/`8px` rhythm (`px-3 sm:px-5 lg:px-6 py-5`, `space-y-4`), containing conditional folder breadcrumbs (hidden at root), Domain Bento cards (`grid-cols-1 md:grid-cols-3 gap-3`), Quick Launch strip, sticky search/filter toolbar, top & bottom pagination (`48` labs per page), and either the responsive card grid (`1 / 2 / 3` columns at `base / md / xl`) or sticky-header dense data table.

## Elevation & Depth

CyberLab relies on **flat tonal layering** rather than ambient drop shadows. Step contrast between `obsidian-canvas`, `obsidian-rail`, `obsidian-card`, and `obsidian-elevated` establishes spatial hierarchy at zero visual cost, bounded by crisp `1px` `hairline-border` outlines.

Shadows appear **only** when a transient surface physically floats above the workspace:
- **Inspector Drawer Depth** (`box-shadow: -12px 0 32px rgba(0, 0, 0, 0.48)`): Separates the right slide-over drawer (`z-50`) from the dimmed blurred canvas backdrop (`backdrop-filter: blur(6px)`).
- **Modal & Toast Depth** (`box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25)`): Grounds the Command Palette, Terminal modal, Logs modal, Bulk Operations modal, Telemetry modal, and toast stack.

### Named Rules
**The Flat-By-Default Rule.** Grid cards, sidebar rows, Bento blocks, and toolbars remain flat at rest (`box-shadow: none`); state transitions use subtle surface lightening (`obsidian-elevated`) and border strengthening (`strong-border`).

## Shapes

Form geometry follows a strict **concentric border-radius scale** so nested containers feel mechanically fitted:
- **Dialogs & Drawers** (`16px` / `rounded-xl`–`rounded-2xl`): Modals and inspector containers.
- **Cards & Bento Containers** (`14px` via `.lab-card`, `.domain-bento-card`): Catalog cards and root track summaries.
- **Controls & Inputs** (`10px` / `rounded-lg`): Primary/ghost buttons, search bar, select boxes, toolbar toggle segments, and subfolder chips.
- **Micro Badges & Tags** (`6px` / `rounded-md` or full pills `9999px` for status dots): CVE tags, port links, and status indicators (`Running`, `Stopped`, `Busy`).

No one-sided accent border bars (`border-l-4`) or decorative sharp clip-paths are used; active states signal via full container tinting and crisp leading status dots.

## Components

Every interactive primitive exposes explicit default, hover, active press (`scale(0.97)` in `120ms`, disabled under `prefers-reduced-motion`), disabled, and `:focus-visible` (`2px solid var(--accent)`, `2px` offset) states.

### Buttons
- **Shape**: Gently rounded control corners (`10px` / `rounded-lg`) with `1px` structural borders on secondary controls.
- **Primary (`.btn-accent`)**: Solid **Ember Accent** fill paired with dark **Obsidian Canvas** ink (`#ffffff` in Light mode), font weight `600`, reserved for high-intent actions (`Shell`, active view toggle, Inspector quick launch, `Execute Bulk Action`).
- **Hover / Focus**: Transitions smoothly (`150ms`) to **Ember Accent Hover** (`#f59e0b`); subtle `0.97` active press scale; high-visibility `2px` accent focus ring.
- **Ghost & Destructive (`.btn-ghost`, `.danger-badge`, `.btn-danger`)**: Ghost buttons rest on **Obsidian Card** with `hairline-border` and lift to **Obsidian Hover** with `strong-border`. Destructive controls tint softly in `.danger-badge` (`rgba(239,68,68,0.12)`) until final modal confirmation (`.btn-danger`).

### Chips
- **Style**: Compact `11px` tokens with `6px` corners (`.accent-badge`, `.running-badge`, `.warning-badge`, `.port-badge`) using translucent status fill (~`12%–14%`) + matching border (~`28%–34%`).
- **State**: Unselected filter chips stay muted in `.btn-ghost`; active CVE filters and removable filter bar chips switch to `.accent-badge`; live exposed `.port-badge` links invert to solid accent fill on hover to signal outbound navigation.

### Cards / Containers
- **Corner Style**: `14px` border radius (`.lab-card`, `.domain-bento-card`).
- **Background**: **Obsidian Card** at rest; shifts to subtle `12%` emerald soft wash (`.is-running`) when containers are active or amber soft wash (`.is-busy`) while streaming Docker Compose events.
- **Shadow Strategy**: Zero resting shadow; depth via surface step + `1px` border (`strong-border` or `running-border` on hover).
- **Internal Padding**: `16px` (`p-4`) breathing room between header, track link, 2-line description clamp, inline CVE/port metadata row, and footer action strip.

### Inputs / Fields
- **Style**: Recessed **Obsidian Canvas** fill (`theme-input`) with `1px` `hairline-border`, `10px` radius, muted placeholder ink (`muted-stone`), and matching theme caret color (`--accent`).
- **Focus**: Removes default outline on mouse focus and highlights `1px` border in `var(--accent)`, preserving crisp `2px` `:focus-visible` ring for keyboard navigation.

### Navigation
- **Style**: Compact `13px` sidebar rows (`.sidebar-nav-item`, `.tree-node-row`) with `10px` radius, leading `14px` Lucide/SVG folder icons, active running dot counters in **Running Emerald**, and right-aligned `tabular-nums` lab counts.
- **Active / Mobile**: Active row receives soft accent wash + `ember-accent-text`; mobile `<1024px` transforms sidebar into an off-canvas slide-over drawer with a dedicated mobile theme switcher row.

### Inspector Drawer
- **Signature Component**: Full-height right slide-over panel (`max-w-2xl`, `z-50`) replacing blocking centered dialogs. Houses 3 crisp bottom-bordered tabs (**Overview & Notes**, **README**, **Compose**), quick Start/Stop/Shell controls, CLI copy pills, direct per-container `Shell` launch rows, and an auto-saving per-lab scratchpad (`localStorage`).

## Do's and Don'ts

### Do:
- **Do** enforce **The Token-Only Surface Rule**: use CSS custom properties (`--bg-card`, `--text-primary`, `--accent`, `--running`) and semantic helper classes so all 3 themes maintain >= 4.5:1 body contrast.
- **Do** preserve `tabular-nums` on every count badge, range indicator, disk stat, and resource telemetry column.
- **Do** keep one-row header integrity on both desktop (`1440px`) and mobile (`390px`) without truncating the `CyberLab` title or wrapping action buttons.
- **Do** use native browser controls, `:focus-visible` rings, and `prefers-reduced-motion` guards on all spinners and status pulses.

### Don't:
- **Don't** hardcode Tailwind palette utilities (`bg-slate-*`, `text-sky-*`, `bg-[#090d16]`) inside JS string templates or HTML partials.
- **Don't** add decorative HUD background grids, neon outer glow box-shadows (`0 0 12px`), or one-sided colored border bars (`border-l-4`).
- **Don't** display redundant navigation clutter at the root catalog (no root `All Labs` breadcrumb bar, no duplicate header Command Palette button, no static auto-refresh text).
- **Don't** use `JetBrains Mono` for prose paragraphs or non-technical button labels; keep monospace grounded in technical telemetry and code.
