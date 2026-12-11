---
name: VioletLoop
description: Compact dark exercise workbench
colors:
  canvas: "#101115"
  rail: "#14151a"
  panel: "#1a1b21"
  graph: "#1c1d26"
  border: "#32323b"
  text: "#e8e7ed"
  muted: "#aaa8b3"
  purple-action: "#9464ec"
  purple-button: "#7644cf"
  red-evidence: "#f47c9b"
  blue-evidence: "#8db6fb"
typography:
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.2
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    fontSize: "11px"
    fontWeight: 700
rounded:
  panel: "3px"
  control: "4px"
spacing:
  tight: "4px"
  row: "8px"
  panel: "15px"
  page: "24px"
components:
  button-primary:
    backgroundColor: "{colors.purple-button}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    height: "34px"
    padding: "0 10px"
  surface-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
  navigation-tab:
    backgroundColor: "#23212a"
    textColor: "#f0eafa"
    padding: "0 13px"
  brief-input:
    backgroundColor: "#24252c"
    textColor: "#eceaf0"
    rounded: "3px"
    height: "34px"
  evidence-row:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.text}"
    padding: "9px 15px"
  finding-row:
    backgroundColor: "#282331"
    textColor: "#ead7ff"
    padding: "9px 15px"
  graph-node:
    backgroundColor: "#292532"
    textColor: "#e9ddf6"
    rounded: "50%"
    height: "44px"
    width: "44px"
---

# Design System: VioletLoop

## Overview

**Creative North Star: "The Exercise Workbench"**

A compact, dark workspace for inspecting synthetic security evidence. [ARTEX's public screenshots](https://github.com/BaaRai/ARTEX/blob/main/README.md#screenshots) inform the separation between global navigation and task views, compact tables, restrained dividers, and status pills. VioletLoop uses its own black and purple palette, markup, styles, and interwoven V mark. Purple identifies the brand, primary action, and selected state. Red and Blue identify evidence roles.

The rail offers New exercise, example briefs, and recent runs; the top tabs switch between Execution, Graph, Findings, and Runs. There is no marketing hero or explanatory copy beneath form controls and headings.

**Key Characteristics:** dense evidence rows; quiet surfaces and dividers; purple selected states; distinct Red and Blue roles; connected circular graph nodes.

## Colors

The palette keeps the canvas nearly black and uses purple for actions and selection.

### Primary

- **Purple action** (`#9464ec`): brand and focus accent.
- **Purple button** (`#7644cf`): filled primary action in the dark UI.
- **Red evidence** (`#f47c9b`) and **Blue evidence** (`#8db6fb`): role distinction in the exercise and graph.

### Neutral

- **Canvas** (`#101115`), **rail** (`#14151a`), **panel** (`#1a1b21`), and **graph** (`#1c1d26`): adjacent task surfaces.
- **Border** (`#32323b`): quiet separation.
- **Text** (`#e8e7ed`) and **muted** (`#aaa8b3`): primary and secondary reading levels.

## Typography

The interface uses the system sans stack declared in `public/styles.css`. Its small scale supports a dense operating workspace.

### Hierarchy

- **Page title**: 18px, bold, 1.2 line height.
- **Panel title**: 13px, semibold.
- **Body and evidence values**: usually 11–12px; dense rows use stronger weight for the activity and lighter text for source and cues.
- **Functional labels**: target 11px, often uppercase with restrained tracking; a few existing graph and source labels are smaller.

## Layout

The desktop shell uses a 208px navigation rail and a fluid content column. The main workspace has 24px side padding. Execution starts with editable objective and environment fields, separate Red and Blue controls, visibility and alert summaries, an event stream, and a graph dock. The event stream reserves a 276px role column. Findings uses a fluid evidence table and a 290px retest column; its active row fills the table width while text aligns with the header.

At narrower widths the setup form wraps into two columns, execution columns stack, and the graph scrolls horizontally. At 320px, event rows place activity beneath time and status. New exercise and the run tabs remain available. Focus styles and reduced-motion preferences are supported.

## Elevation & Depth

Panels are primarily separated by tonal surfaces and thin dividers. The current CSS adds a subtle inset highlight and a soft offset shadow to major surfaces. Selected graph nodes have a deliberate purple ring; the graph's circular nodes and connecting edges carry the topology without repeated rectangular cards.

## Shapes

Panels use a 3px radius with thin borders. Inputs and buttons use small 3–4px radii. Graph nodes are circular with labels outside the node. Status indicators remain compact and do not dominate evidence rows.

## Components

- **Primary button:** 34px high, filled purple (`#7644cf`), white label, 4px corner radius; hover shifts to `#8752e0` and disabled state remains visible.
- **Navigation tabs:** compact text on a dark bar. The selected tab uses a tonal fill and a 2px purple underline. The rail highlights the current action separately from task tabs.
- **Brief fields:** dark inputs (`#24252c`) with visible border (`#41414c`), purple hover and focus states. Optional model settings appear only when a model agent is selected.
- **Evidence rows:** time and subject, activity and cues, then classification; a flagged row receives a cooler surface. Rule matches and Blue selections are separate labels.
- **Finding rows:** full-width selectable rows, aligned to a shared column grid with the header. The selected row receives a purple-tinted surface; detail evidence and retest controls follow in the adjacent column.
- **Graph nodes:** circular Red, Blue, brief, and review nodes connected in sequence. A selected turn opens a source and judgment inspector in Graph view.

## Do's and Don'ts

### Do:

- **Do** use the nearly black canvas and quiet dividers to keep evidence readable.
- **Do** reserve purple for primary action and selected state, and Red and Blue colors for their exercise roles.
- **Do** align table headers, rows, evidence details, and responsive variants to the same content edges.

### Don't:

- **Don't** present synthetic rule matches as delivered alerts or production coverage.
- **Don't** add explanatory filler beneath every heading or field.
- **Don't** replace connected graph nodes with a row of generic rectangular cards.
