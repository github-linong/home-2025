/**
 * File-backed comic project store. Assets are append-only; files are never
 * deleted by reject/regenerate paths.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  createProjectRecord,
  emptyBriefDoc,
  emptyCastDoc,
  emptyScriptDoc,
  emptyShotsDoc,
  emptyTimelineDoc,
  isoNow,
} from "./schema.js";
import { emptyThread } from "./refine.js";

function projectDir(root, projectId) {
  return path.join(root, projectId);
}

export function createComicStore(rootDir) {
  const projectsFile = path.join(rootDir, "projects.json");
  let chain = Promise.resolve();

  function lock(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  async function readJson(file, fallback) {
    try {
      const raw = await fs.readFile(file, "utf8");
      if (!raw.trim()) return fallback;
      return JSON.parse(raw);
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw error;
    }
  }

  async function writeJson(file, data) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, file);
  }

  async function readIndex() {
    const data = await readJson(projectsFile, []);
    if (!Array.isArray(data)) throw new Error("comic projects index is corrupt");
    return data;
  }

  async function writeIndex(list) {
    await writeJson(projectsFile, list);
  }

  function pathsFor(projectId) {
    const dir = projectDir(rootDir, projectId);
    return {
      dir,
      project: path.join(dir, "project.json"),
      brief: path.join(dir, "brief.json"),
      script: path.join(dir, "script.json"),
      cast: path.join(dir, "cast.json"),
      shots: path.join(dir, "shots.json"),
      assets: path.join(dir, "assets.json"),
      timeline: path.join(dir, "timeline.json"),
      threads: path.join(dir, "threads"),
      files: path.join(dir, "files"),
    };
  }

  function threadPath(projectId, stage) {
    return path.join(pathsFor(projectId).threads, `${stage}.json`);
  }

  async function loadBundle(projectId) {
    const p = pathsFor(projectId);
    const project = await readJson(p.project, null);
    if (!project) return null;
    const [brief, script, cast, shots, assets, timeline] = await Promise.all([
      readJson(p.brief, emptyBriefDoc()),
      readJson(p.script, emptyScriptDoc()),
      readJson(p.cast, emptyCastDoc()),
      readJson(p.shots, emptyShotsDoc()),
      readJson(p.assets, []),
      readJson(p.timeline, emptyTimelineDoc()),
    ]);
    return { project, brief, script, cast, shots, assets, timeline, paths: p };
  }

  async function saveProjectMeta(project) {
    const p = pathsFor(project.id);
    await writeJson(p.project, project);
    const index = await readIndex();
    const entry = {
      id: project.id,
      title: project.title,
      updatedAt: project.updatedAt,
      createdAt: project.createdAt,
      stages: Object.fromEntries(
        Object.entries(project.stages || {}).map(([k, v]) => [k, v.status]),
      ),
    };
    const idx = index.findIndex((item) => item.id === project.id);
    if (idx >= 0) index[idx] = entry;
    else index.unshift(entry);
    await writeIndex(index);
  }

  return {
    rootDir,

    listProjects() {
      return lock(() => readIndex());
    },

    getProject(projectId) {
      return lock(() => loadBundle(projectId));
    },

    createProject(input) {
      return lock(async () => {
        const id = randomUUID();
        const created = createProjectRecord({ ...input, id });
        if (created.error) return created;
        const { project } = created;
        const p = pathsFor(id);
        await fs.mkdir(p.files, { recursive: true });
        await writeJson(p.project, project);
        await writeJson(p.brief, emptyBriefDoc());
        await writeJson(p.script, emptyScriptDoc());
        await writeJson(p.cast, emptyCastDoc());
        await writeJson(p.shots, emptyShotsDoc());
        await writeJson(p.assets, []);
        await writeJson(p.timeline, emptyTimelineDoc());
        await fs.mkdir(p.threads, { recursive: true });
        await saveProjectMeta(project);
        return {
          project,
          brief: emptyBriefDoc(),
          script: emptyScriptDoc(),
          cast: emptyCastDoc(),
          shots: emptyShotsDoc(),
          assets: [],
          timeline: emptyTimelineDoc(),
          paths: p,
        };
      });
    },

    updateProject(projectId, patch) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        const next = {
          ...bundle.project,
          ...patch,
          id: bundle.project.id,
          createdAt: bundle.project.createdAt,
          updatedAt: isoNow(),
        };
        if (patch.stages) next.stages = patch.stages;
        await saveProjectMeta(next);
        return { ...bundle, project: next };
      });
    },

    saveBrief(projectId, brief) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        await writeJson(bundle.paths.brief, brief);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, brief };
      });
    },

    saveScript(projectId, script) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        await writeJson(bundle.paths.script, script);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, script };
      });
    },

    getThread(projectId, stage) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        const thread = await readJson(threadPath(projectId, stage), emptyThread(stage));
        return { bundle, thread };
      });
    },

    saveThread(projectId, stage, thread) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        const next = { ...thread, stage };
        await writeJson(threadPath(projectId, stage), next);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, thread: next };
      });
    },

    saveCast(projectId, cast) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        await writeJson(bundle.paths.cast, cast);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, cast };
      });
    },

    saveShots(projectId, shots) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        await writeJson(bundle.paths.shots, shots);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, shots };
      });
    },

    saveTimeline(projectId, timeline) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        const next = { ...timeline, updatedAt: isoNow() };
        await writeJson(bundle.paths.timeline, next);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, timeline: next };
      });
    },

    /** Append an asset record. Never overwrites existing assets. */
    appendAsset(projectId, asset) {
      return lock(async () => {
        const bundle = await loadBundle(projectId);
        if (!bundle) return null;
        const record = {
          hidden: false,
          ...asset,
          id: asset.id || randomUUID(),
          createdAt: asset.createdAt || isoNow(),
        };
        const assets = [...bundle.assets, record];
        await writeJson(bundle.paths.assets, assets);
        const project = { ...bundle.project, updatedAt: isoNow() };
        await saveProjectMeta(project);
        return { ...bundle, project, assets, asset: record };
      });
    },

    async writeFile(projectId, filename, buffer) {
      const base = path.basename(filename);
      if (base !== filename || !base) throw new Error("invalid filename");
      const p = pathsFor(projectId);
      await fs.mkdir(p.files, { recursive: true });
      const abs = path.join(p.files, base);
      await fs.writeFile(abs, buffer);
      return { filename: base, bytes: buffer.length, abs };
    },

    async readFile(projectId, filename) {
      const base = path.basename(filename);
      if (base !== filename || !base) return null;
      const abs = path.join(pathsFor(projectId).files, base);
      try {
        return await fs.readFile(abs);
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },

    async copyJobFileIntoProject(projectId, sourceAbs, filename) {
      const buffer = await fs.readFile(sourceAbs);
      return this.writeFile(projectId, filename, buffer);
    },
  };
}
