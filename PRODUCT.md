# VioletLoop product truth

VioletLoop is a local, synthetic Red/Blue exercise workspace. A Red agent chooses from a fixed set of abstract scenario actions. A Blue agent sees only the generated events and selects investigation targets. An independent judge compares the selections against hidden truth. A retest fixes the Red plan, exact events, and observation state while giving Blue review cues from prior misses.

The default Red and Blue modes are deterministic baselines. Optional Ollama modes use a locally running model with constrained and validated decisions. Five scenarios cover Identity, Endpoint, Cloud, SaaS, and a deliberate synthetic telemetry gap. The app does not connect to a host, SIEM, or external target and does not execute a real security operation.

The main user task is to run a scenario, inspect turn by turn evidence, find misses, false positives, and missing source data, and compare a retest. Results are exercise measurements, not claims about production detection coverage. Missing data is excluded from the testable denominator; untested means no run occurred.

The interface is a working security product: clear navigation, readable evidence, a visible node map of Red decisions and Blue judgments, and purple as the primary brand color. References supplied by the user include ARTEX, Obsidian Labs, REQON, and NukeRat.
