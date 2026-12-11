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

## Disposable container lab

The disposable Docker target was rebuilt and exercised on Docker Desktop (`linux/arm64`). `docker compose ... config` accepts the project. The adapter verified the actual target container ID, Compose project and image, internal network, read-only root, no host mounts, no published ports, dropped capabilities, and `no-new-privileges` through Docker metadata before it invoked the app.

The production adapter then completed three real lab runs using a test-injected agent: (1) Red read the restricted canary file and the adapter collected the actual target JSON lines with `docker logs`; (2) a local rule update was followed by a fresh Red file read, new log snapshot, one local alert, and a new Blue review; (3) Purple-approved containment disabled only the seeded lab principal, Red retried the read, and the new stdout showed a denied outcome. The run artifacts retained raw matching log lines and hashes. Reset restored the seeded principal and rotated the target instance ID.

`npm test` passes 58 tests. Coverage includes shared Blue/Purple review notes reaching the retest Blue, unverified analytic candidates remaining inactive after Red or Blue failure or missing evidence, resource-specific rule matching, and response-event cue accuracy. A fresh Docker Desktop smoke on the current code completed an actual seeded-file read, collected two new container stdout events, then repeated the Red read and Blue review with a distinct evidence hash; the rule activated only after that retest passed. The smoke used an injected test agent. **A live Ollama/OpenAI decision was not run:** Ollama was not listening locally and no OpenAI API key was configured. Tests and smoke validate the orchestration, failure handling, and Docker transport, not live model reasoning quality or stability.

## Caldera and external telemetry connector

The optional MITRE Caldera v2 plus Elastic/Splunk path is implemented but **not live-validated**. No Caldera server, agent, Elastic cluster, or Splunk instance was connected in this iteration. The integration has not been shown to execute an operation or retrieve real telemetry in an external environment.

The current implementation reviews complete ordered profiles of up to eight distinct abilities, requires run/action marker placeholders in every eligible command, creates a temporary Caldera fact source, and binds the submitted operation to the selected agent's dedicated group. Event attribution requires the exact run UUID and per-action UUID in configured source fields, an exact host match, and a successful Caldera ability link. Blue receives a scrubbed event view without those marker values; Purple and the evidence record retain the join. Retests generate fresh action UUIDs, share prior Blue/Purple findings, and compare per-action source events, Blue reviews, and linked alerts. The external improvement flow is limited to a detection-rule change that the operator applies and records; VioletLoop does not publish or independently verify the external change, manage cases, or execute response actions.

New mocked tests cover ordered Caldera sequence execution, per-action source facts, rejection of markerless actions, exact marker and host filtering, causal link attribution, marker hiding from Blue, and before/after improvement comparisons through the retest API. `node --check` passes for the modified JavaScript files, `npm test` passes all 58 tests, and `git diff --check` passes. **The Caldera, Elastic, and Splunk connectors have not been exercised against live services.** Caldera group exclusivity still depends on the operator: this integration cannot atomically bind an operation to a PAW. Missing source markers or ingestion cannot be interpreted as a Red failure or a detection miss.

`node --check` passed for `src/caldera.js`, `src/caldera-arena.js`, `src/telemetry.js`, `src/server.js`, and `public/app.js`; `git diff --check` passed. The test suite was not run for these changes. Syntax checks do not validate API compatibility, provider-specific query behavior, operation execution, or detection quality.
