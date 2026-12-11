# VioletLoop interface

## Direction

A compact, dark exercise workbench. [ARTEX's public screenshots](https://github.com/BaaRai/ARTEX/blob/main/README.md#screenshots) inform the separation between global navigation and task views, compact tables, restrained dividers, and status pills. The reference screenshots use a light theme; VioletLoop uses its own black and purple palette, markup, styles, and interwoven V mark. Purple identifies the brand, primary action, and selected state. The graph connects synthetic Red actions to Blue decisions with circular nodes and a selected-turn evidence inspector.

The rail offers New exercise, example briefs, and recent runs; the top tabs switch between Execution, Graph, Findings, and Runs. Execution begins with editable objective and environment fields and separate Red and Blue controls, then visibility, rule alerts, open gaps, the event stream, and a graph dock. Example briefs fill the form rather than choosing a fixed scenario. Decision reasons stay in expandable records. The graph inspector shows source, observation count, flagged event IDs, and judgment for the selected turn. Findings separates source, analytic, and Blue review gaps. Its active row fills the table width while text aligns with the header; a side panel exposes the evidence, observed-cue rule edit, and fixed-input retest comparison. Evidence rows name their synthetic source; missing telemetry uses an amber status and is never shown as a Blue miss. There is no marketing hero or explanatory copy beneath form controls and headings.

## Tokens

| Role | Value |
| --- | --- |
| Canvas | `#101115` |
| Rail | `#14151a` |
| Panel | `#1a1b21` |
| Graph | `#1c1d26` |
| Border | `#32323b` |
| Text | `#e8e7ed` |
| Purple action | `#9464ec` |
| Red evidence | `#f47c9b` |
| Blue evidence | `#8db6fb` |

Panels have a 3px radius with thin dividers. Inputs and buttons have small radii. Red and Blue identify evidence roles. Purple is reserved for actions and selection. The graph uses linked circular nodes and outside labels instead of repeated cards.

## Responsive behavior

At narrower widths the setup form wraps into two columns, the execution columns stack, and the graph scrolls horizontally. A model field spans the mobile form; at 320px, event rows place activity beneath the time and status. The New exercise action and run tabs remain visible. Focus styles and reduced-motion preferences remain supported.
