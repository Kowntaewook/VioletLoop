# Project Memory

## Hot Memory

- [decision][refs:2][last_referenced:2026-12-11][last_verified:2026-12-11] A retest replays Red without initializing or calling its agent. Record Red and Blue model provenance separately in `agentModels`; per-turn metadata identifies the model that produced each decision. The legacy top-level `model` is null when the two models differ. Evidence: `src/arena.js`, `src/server.js`, and `test/arena.test.js`.
- [decision][refs:1][last_referenced:2026-12-11][last_verified:2026-12-11] Compare Blue agents only after fixing the exact Red plan, events, observation state, and hidden truth; clear review cues for a first-pass comparison. Same seed alone is insufficient because Red baseline adapts to Blue's prior decisions. Evidence: `scripts/evaluate.mjs` and `docs/VALIDATION.md`.
- [constraint][refs:2][last_referenced:2026-12-11][last_verified:2026-12-11] Keep the product UI English-only, black with restrained purple, and free of small explanatory helper prose. The rail is for New exercise, example briefs, and recent runs; top tabs switch run views. Selected graph nodes expose evidence in an inspector. Evidence: `public/index.html`, `public/app.js`, `public/styles.css`, and `DESIGN.md`.
- [decision][refs:1][last_referenced:2026-12-11][last_verified:2026-12-11] The primary exercise starts from a user-authored objective and fictional environment. Red and Blue modes are configured separately. A bounded local action library supplies the synthetic exercise; the complete definition is saved with the run and reused on retest. Fixed fixtures remain for repeatable evaluation, not the main UI flow. Evidence: `src/brief.js`, `src/arena.js`, `public/index.html`, `PRODUCT.md`, and `test/arena.test.js`.

## Warm Memory

## Cold Memory

## Archived Decisions
