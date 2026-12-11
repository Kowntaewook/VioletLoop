import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class RunStore {
  constructor(directory) {
    this.directory = directory;
  }

  async save(run) {
    await mkdir(this.directory, { recursive: true });
    await writeFile(join(this.directory, `${run.id}.json`), JSON.stringify(run, null, 2), { flag: 'wx' });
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

  async list() {
    await mkdir(this.directory, { recursive: true });
    const files = (await readdir(this.directory)).filter((name) => /^[0-9a-f-]{36}\.json$/.test(name));
    const runs = await Promise.all(files.map(async (name) => JSON.parse(await readFile(join(this.directory, name), 'utf8'))));
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(({ id, createdAt, scenarioId, scenarioName, seed, redMode, blueMode, retestOf, score }) =>
      ({ id, createdAt, scenarioId, scenarioName, seed, redMode, blueMode, retestOf, score }));
  }
}
