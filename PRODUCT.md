# VioletLoop product truth

VioletLoop is a local, synthetic Red/Blue exercise workspace. The user writes an objective and describes a fictional environment. The app selects a bounded exercise action pool from its local library and saves that definition with the run. A Red agent chooses abstract actions from the pool. A Blue agent sees only generated events and selects investigation targets. An independent judge compares the selections against hidden truth. A retest fixes the exercise definition, Red plan, exact events, and observation state while giving Blue review cues from prior misses.

The default Red and Blue modes are deterministic baseline demos. Optional Ollama modes use a locally running model with constrained and validated decisions. Four example briefs populate the form; briefs outside the supported Identity, Endpoint, Cloud, and SaaS library receive an explicit error. Five fixed fixtures remain available through the API for repeatable evaluation, including a deliberate synthetic telemetry gap. The app does not connect to a host, SIEM, or external target and does not execute a real security operation.

The main user task is to define a local exercise, configure Red and Blue independently, inspect turn by turn evidence, find misses and false positives, and compare a retest. Results are exercise measurements, not claims about production detection coverage. Missing data in a fixture is excluded from the testable denominator; untested means no run occurred.

The interface is a working security product: clear navigation, readable evidence, a visible node map of Red decisions and Blue judgments, and purple as the primary brand color. References supplied by the user include ARTEX, Obsidian Labs, REQON, and NukeRat.
