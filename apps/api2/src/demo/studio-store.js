import fs from "node:fs/promises";
import path from "node:path";

const MAX_JOBS = 100;

function isoNow() {
  return new Date().toISOString();
}

/**
 * File-backed job list. One JSON document plus artifact files.
 * Writes are serialized so two completions cannot clobber each other.
 */
export function createStudioStore(dir) {
  const jobsFile = path.join(dir, "jobs.json");
  const filesDir = path.join(dir, "files");
  let chain = Promise.resolve();

  function lock(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async function readAll() {
    try {
      const raw = await fs.readFile(jobsFile, "utf8");
      if (!raw.trim()) return [];
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) throw new Error("studio jobs store is corrupt");
      return data;
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  }

  async function writeAll(jobs) {
    await fs.mkdir(dir, { recursive: true });
    const tmp = `${jobsFile}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(jobs));
    await fs.rename(tmp, jobsFile);
  }

  async function deleteFiles(job) {
    for (const file of job?.files || []) {
      const abs = absPath(file.filename);
      if (!abs) continue;
      await fs.rm(abs, { force: true });
    }
  }

  function absPath(filename) {
    if (typeof filename !== "string" || !filename) return null;
    const base = path.basename(filename);
    if (base !== filename) return null;
    return path.join(filesDir, base);
  }

  async function prune(jobs) {
    while (jobs.length >= MAX_JOBS) {
      let idx = -1;
      for (let i = jobs.length - 1; i >= 0; i -= 1) {
        if (jobs[i].status === "succeeded" || jobs[i].status === "failed") {
          idx = i;
          break;
        }
      }
      if (idx < 0) break;
      const [removed] = jobs.splice(idx, 1);
      await deleteFiles(removed);
    }
  }

  return {
    dir,
    filesDir,

    create(record) {
      return lock(async () => {
        const jobs = await readAll();
        await prune(jobs);
        jobs.unshift(record);
        await writeAll(jobs);
        return record;
      });
    },

    list() {
      return lock(() => readAll());
    },

    get(id) {
      return lock(async () => {
        const jobs = await readAll();
        return jobs.find((job) => job.id === id) || null;
      });
    },

    /**
     * Apply `patch` only when `predicate` matches the current record.
     * Returns the updated job, or null if the claim was lost.
     */
    claim(id, predicate, patch) {
      return lock(async () => {
        const jobs = await readAll();
        const job = jobs.find((item) => item.id === id);
        if (!job || !predicate(job)) return null;
        Object.assign(job, patch, { updatedAt: isoNow() });
        await writeAll(jobs);
        return job;
      });
    },

    update(id, patch) {
      return lock(async () => {
        const jobs = await readAll();
        const job = jobs.find((item) => item.id === id);
        if (!job) return null;
        Object.assign(job, patch, { updatedAt: isoNow() });
        await writeAll(jobs);
        return job;
      });
    },

    remove(id) {
      return lock(async () => {
        const jobs = await readAll();
        const idx = jobs.findIndex((job) => job.id === id);
        if (idx < 0) return false;
        const [removed] = jobs.splice(idx, 1);
        await writeAll(jobs);
        await deleteFiles(removed);
        return true;
      });
    },

    async saveFile(jobId, index, buffer, ext, mime) {
      await fs.mkdir(filesDir, { recursive: true });
      const filename = `${jobId}-${index}.${ext}`;
      await fs.writeFile(path.join(filesDir, filename), buffer);
      return { filename, mime, bytes: buffer.length };
    },

    async readFile(filename) {
      const abs = absPath(filename);
      if (!abs) return null;
      try {
        return await fs.readFile(abs);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },

    /** A crashed submit should be picked up again. */
    recover() {
      return lock(async () => {
        const jobs = await readAll();
        const cutoff = Date.now() - 3 * 60_000;
        let changed = false;
        for (const job of jobs) {
          const stuckSubmit = job.status === "running" && job.phase === "submit";
          if (stuckSubmit && Date.parse(job.updatedAt) < cutoff) {
            job.status = "queued";
            job.phase = "queue";
            job.updatedAt = isoNow();
            changed = true;
          }
        }
        if (changed) await writeAll(jobs);
      });
    },
  };
}
