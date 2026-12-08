// Combines immutable preset definitions with user-owned exercises without merging by name.
(() => {
  const api = Object.freeze({ createExerciseDirectory });
  globalThis.DailyFitExerciseDirectory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createExerciseDirectory(options = {}) {
    const catalog = options.exerciseCatalog || globalThis.DailyFitExerciseCatalog;
    const store = options.exerciseLibraryStore;
    if (!catalog || typeof catalog.getAllExercises !== 'function' || !store || typeof store.getAllCustomExercises !== 'function') {
      throw new Error('Exercise catalog and library store are required.');
    }
    return Object.freeze({ getAllExercises, getActiveExercises, getExerciseById, searchExercises });

    async function getAllExercises() {
      const presets = catalog.getAllExercises().map((exercise) => ({ ...clone(exercise), sourceType: 'preset' }));
      const custom = (await store.getAllCustomExercises()).map((exercise) => ({ ...clone(exercise), sourceType: 'custom' }));
      return [...presets, ...custom].map(clone);
    }
    async function getActiveExercises() { return (await getAllExercises()).filter((exercise) => exercise.isActive !== false); }
    async function getExerciseById(id) {
      const preset = catalog.getExerciseById(id);
      if (preset) return { ...clone(preset), sourceType: 'preset' };
      const custom = await store.getCustomExerciseById(id);
      return custom ? { ...clone(custom), sourceType: 'custom' } : null;
    }
    async function searchExercises(keyword) {
      const needle = normalize(keyword);
      if (!needle) return getActiveExercises();
      return (await getActiveExercises()).filter((exercise) => [exercise.name, ...(exercise.aliases || [])].some((value) => normalize(value).includes(needle)));
    }
  }

  function normalize(value) { return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase(); }
  function clone(value) { return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)); }
})();
