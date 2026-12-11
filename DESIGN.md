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

<!-- impeccable:design-map -->
Name: VioletLoop
Colors: primary: purple-action #9464ec; red evidence: red-evidence #f47c9b; blue evidence: blue-evidence #8db6fb
Fonts: -apple-system (title, body, label)
Type sizes: title 18px, body 12px, label 11px
Spacing: tight 4px, row 8px, panel 15px, page 24px
Radius: panel 3px, control 4px
North Star: "The Exercise Workbench"
Don't:
- Don't present synthetic rule matches as delivered alerts or production coverage.
- Don't add explanatory filler beneath every heading or field.
- Don't replace connected graph nodes with a row of generic rectangular cards.
Do:
- Do use the nearly black canvas and quiet dividers to keep evidence readable.
- Do reserve purple for primary action and selected state, and Red and Blue colors for their exercise roles.
- Do align table headers, rows, evidence details, and responsive variants to the same content edges.
Components (11): Primary button, Navigation tabs, Brief fields, Evidence rows, Finding rows, Graph nodes, Selected navigation tab, Brief input, Evidence row, Finding row, Graph node
Map: public/styles.css
Full: .impeccable/design-full.md (read a section when you need its detail)
