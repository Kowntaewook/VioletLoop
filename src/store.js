import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export class RunStore {
  constructor(directory) {
    this.directory = directory;
  }

  async save(run) {
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, `${run.id}.json`), JSON.stringify(run, null, 2), { flag: 'wx' });
    return run;
  }

  async update(run) {
    if (!/^[0-9a-f-]{36}$/.test(run?.id ?? '')) throw new Error('Invalid run ID.');
    await mkdir(this.directory, { recursive: true });
    const destination = join(this.directory, `${run.id}.json`);
    const temporary = join(this.directory, `.${run.id}.${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(run, null, 2), { flag: 'wx', mode: 0o600 });
    await rename(temporary, destination);
    return run;
  }

  async get(id) {
    if (!/^[0-9a-f-]{36}$/.test(id)) return null;
    try {
      return JSON.parse(await readFile(join(this.directory, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async findByPlanId(planId) {
    if (typeof planId !== 'string') return null;
    await mkdir(this.directory, { recursive: true });
    const files = (await readdir(this.directory)).filter((name) => /^[0-9a-f-]{36}\.json$/.test(name));
    for (const name of files) {
      const run = JSON.parse(await readFile(join(this.directory, name), 'utf8'));
      if (run?.plan?.id === planId) return run;
    }
    return null;
  }

  async list() {
    await mkdir(this.directory, { recursive: true });
    const files = (await readdir(this.directory)).filter((name) => /^[0-9a-f-]{36}\.json$/.test(name));
    const runs = await Promise.all(files.map(async (name) => JSON.parse(await readFile(join(this.directory, name), 'utf8'))));
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ id, kind, status, createdAt, scenarioId, scenarioName, seed, redMode, blueMode, retestOf, score }) =>
      ({ id, kind: kind ?? 'synthetic', status: status ?? 'complete', createdAt, scenarioId, scenarioName, seed, redMode, blueMode, retestOf, score }));
  }
}

const PLAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class PlanStore {
  constructor(directory) {
    this.directory = directory;
  }

  async save(plan) {
    if (!PLAN_ID.test(plan?.id)) throw new Error('Invalid plan ID.');
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, `${plan.id}.json`), JSON.stringify(plan, null, 2), { flag: 'wx' });
    return plan;
  }

  async get(id) {
    if (typeof id !== 'string' || !PLAN_ID.test(id)) return null;
    try {
      return JSON.parse(await readFile(join(this.directory, `${id}.json`), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
}
