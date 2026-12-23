/**
 * Browser-side notes store for the 《大侠》 reference page.
 * Persists in localStorage so edits survive refresh on the same origin.
 */

export const STORAGE_KEY = "daxia-story-notes-v1";

/**
 * @param {unknown} value
 * @returns {value is Record<string, string>}
 */
export function isFieldMap(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return Object.values(value).every((item) => typeof item === "string");
}

/**
 * Merge saved field text onto the seed document. Unknown saved keys are kept
 * so later seed edits do not silently drop user notes.
 *
 * @param {Record<string, string>} seedFields
 * @param {unknown} saved
 * @returns {Record<string, string>}
 */
export function mergeFields(seedFields, saved) {
  const merged = { ...seedFields };
  if (!isFieldMap(saved)) {
    return merged;
  }
  for (const [key, text] of Object.entries(saved)) {
    merged[key] = text;
  }
  return merged;
}

/**
 * @param {Pick<Storage, "getItem" | "setItem" | "removeItem">} storage
 */
export function createNotesStore(storage) {
  return {
    /**
     * @param {Record<string, string>} seedFields
     * @returns {Record<string, string>}
     */
    load(seedFields) {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw === null || raw === "") {
        return { ...seedFields };
      }
      try {
        const parsed = JSON.parse(raw);
        const fields = parsed && typeof parsed === "object" ? parsed.fields : null;
        return mergeFields(seedFields, fields);
      } catch {
        return { ...seedFields };
      }
    },

    /**
     * @param {Record<string, string>} fields
     */
    save(fields) {
      if (!isFieldMap(fields)) {
        throw new Error("fields must be a string map");
      }
      const payload = {
        savedAt: new Date().toISOString(),
        fields,
      };
      storage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return payload;
    },

    clear() {
      storage.removeItem(STORAGE_KEY);
    },
  };
}
