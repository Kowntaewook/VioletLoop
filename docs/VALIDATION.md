# Local validation — 2026-12-11

The Ollama measurements below are a historical check of the earlier Blue event-review prototype. They do not measure the separate analytic rule added later on the same date.

VioletLoop was checked on a local ARM Mac with Ollama 0.40.21 and the installed `qwen-uncensored-long:latest` model. All activity used fictional scenario fixtures and the loopback Ollama API.

## End-to-end run and retest

- An Identity run with both Red and Blue set to Ollama completed through the local HTTP API. Seed `2408` produced four detected turns, zero false positives, and one valid model response per decision; the HTTP request took about 36 seconds.
- A Blue baseline retest of that run held the Red plan, events, and observation state exactly fixed and detected two of four turns with zero false positives. It retained the original Red model provenance without calling Red again.
- A Blue Ollama retest on the same fixed inputs completed with four detections and zero false positives; each Blue decision used one valid response. These are individual runs, not evidence of stable repeatability.
- Before the request included `think: false`, one end-to-end attempt hit the 45-second per-call timeout. Model warmup and thinking behavior were not isolated, so this does not establish the cause of that timeout. Ollama's [chat API](https://github.com/ollama/ollama/blob/main/docs/api.md) documents the `think` request field.

## Fixed-input Blue comparison

The [evaluation JSON](evaluation-2026-12-11.json) contains ten cases: five scenarios at seeds `2408` and `8302`. For each case, the AI Blue run replayed the baseline's exact Red actions, events, observation state, and hidden truth. Review cues were empty in both runs. The evaluator rejects any input mismatch.

| Measure | Baseline Blue | Ollama Blue |
| --- | ---: | ---: |
| Completed cases | 10 | 10 |
| Testable turns | 38 | 38 |
| Detected turns | 20 | 37 |
| False positives | 0 | 6 |
| Missing-data turns excluded | 2 | 2 |

The model made 38 Blue calls with no malformed-response retries and about 217 seconds of aggregate model-call time. Its higher detection count came with more false positives. The sample uses two seeds per fictional scenario; it does not measure production coverage, analyst response, or stability across models and repeated trials.

## Interface and code checks

The earlier build passed 12 tests, including fixed-input retest, missing-data scoring, and model provenance checks. The desktop, 390px mobile, and 320px narrow Execution and Graph screens were inspected. Browser checks confirmed graph-node selection updates the evidence inspector, Findings uses content height, and New exercise resets the run view.

## Detection-rule revision

After separating analytic rule matches from Blue event review, `npm test` passes 16 tests. A fixed-input test shows that adding the observed `off hours` cue increases rule alerts from 3/4 to 4/4 without changing Blue decisions or introducing a normal-event match in the Identity fixture at seed `2408`. Adding `new device` instead leaves activity alerts at 3/4 and matches one normal event. The tests also reject a cue absent from recorded telemetry.

A fresh-store browser run checked the English desktop Execution, Graph, and Findings views, then replayed a SaaS brief with the `off hours` cue. The before/after comparison showed the same Red plan and telemetry, rule alerts increasing from 3/4 to 4/4, rule noise staying at zero, and Blue's event review staying at 3/4. No page error was observed. The preview server was stopped after the check.
