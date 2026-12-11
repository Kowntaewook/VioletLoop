import { isDeepStrictEqual } from 'node:util';
import { runEpisode } from '../src/arena.js';
import { publicScenarios } from '../src/scenarios.js';

const model = process.argv[2];
if (!model) {
  console.error('Usage: npm run evaluate -- <installed-ollama-model>');
  process.exit(1);
}

const seeds = [2408, 8302];
const cases = [];
for (const scenario of publicScenarios()) {
  for (const seed of seeds) {
    console.error(`Evaluating ${scenario.id} / seed ${seed}`);
    try {
      const baseline = await runEpisode({ scenarioId: scenario.id, seed });
      // Replay the control's exact Red plan and evidence, without retest review cues.
      const ai = await runEpisode({ scenarioId: scenario.id, seed, blueMode: 'ollama', model,
        previousRun: { ...baseline, findings: [] } });
      const fixedInputs = isDeepStrictEqual(
        baseline.turns.map(({ red, events, observation, truth }) => ({ actionId: red.actionId, events, observation, truth })),
        ai.turns.map(({ red, events, observation, truth }) => ({ actionId: red.actionId, events, observation, truth }))
      );
      if (!fixedInputs) throw new Error('Baseline and AI inputs differ.');
      const blueCalls = ai.turns.filter((turn) => turn.blue.meta.mode === 'ollama');
      cases.push({ scenario: scenario.id, seed, fixedInputs,
        testable: ai.score.testable, missingData: ai.score.missingData,
        baseline: { hits: baseline.score.hits, misses: baseline.score.misses, falsePositives: baseline.score.falsePositives },
        ai: { hits: ai.score.hits, misses: ai.score.misses, falsePositives: ai.score.falsePositives },
        modelCalls: blueCalls.length,
        retries: blueCalls.reduce((total, turn) => total + turn.blue.meta.attempts - 1, 0),
        durationMs: blueCalls.reduce((total, turn) => total + turn.blue.meta.durationMs, 0)
      });
    } catch (error) {
      cases.push({ scenario: scenario.id, seed, error: error.message });
    }
  }
}

const completed = cases.filter((item) => !item.error);
const total = (path) => completed.reduce((sum, item) => sum + path(item), 0);
console.log(JSON.stringify({ model, seeds, scope: 'local synthetic fixtures', cases,
  summary: { completed: completed.length, failed: cases.length - completed.length,
    testable: total((item) => item.testable), missingData: total((item) => item.missingData),
    baselineHits: total((item) => item.baseline.hits), baselineFalsePositives: total((item) => item.baseline.falsePositives),
    aiHits: total((item) => item.ai.hits), aiFalsePositives: total((item) => item.ai.falsePositives),
    modelCalls: total((item) => item.modelCalls), retries: total((item) => item.retries), durationMs: total((item) => item.durationMs)
  }
}, null, 2));
if (cases.some((item) => item.error)) process.exitCode = 1;
