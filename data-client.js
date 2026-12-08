// Stable, storage-neutral business data interface. Adapters own persistence details.
(() => {
  const ERROR_CODES = Object.freeze({
    NOT_FOUND: 'NOT_FOUND',
    PERMISSION_DENIED: 'PERMISSION_DENIED',
    VALIDATION: 'VALIDATION',
    STORAGE: 'STORAGE',
    ADAPTER: 'ADAPTER'
  });

  function createDataClient(adapter) {
    assertAdapter(adapter);
    const call = (domain, method) => (...args) => Promise.resolve().then(() => {
      const target = adapter[domain];
      const operation = target && target[method];
      if (typeof operation !== 'function') throw new DataClientError(ERROR_CODES.ADAPTER, `Data adapter does not implement ${domain}.${method}.`, { domain, method });
      return operation.apply(target, args);
    }).catch((error) => { throw normalizeError(error, domain, method); });

    const sessions = Object.freeze({
      create: call('sessions', 'createSession'),
      get: call('sessions', 'getSession'),
      list: call('sessions', 'getAllSessions'),
      listByDate: call('sessions', 'getSessionsByDate'),
      update: call('sessions', 'updateSession'),
      delete: call('sessions', 'deleteSession'),
      createSession: call('sessions', 'createSession'),
      getSession: call('sessions', 'getSession'),
      getAllSessions: call('sessions', 'getAllSessions'),
      getSessionsByDate: call('sessions', 'getSessionsByDate'),
      updateSession: call('sessions', 'updateSession'),
      deleteSession: call('sessions', 'deleteSession')
    });

    const dailyNotes = Object.freeze({
      get: call('dailyNotes', 'getByDate'),
      getByDate: call('dailyNotes', 'getByDate'),
      create: call('dailyNotes', 'save'),
      update: call('dailyNotes', 'save'),
      save: call('dailyNotes', 'save'),
      upsert: call('dailyNotes', 'save'),
      delete: call('dailyNotes', 'deleteByDate'),
      deleteByDate: call('dailyNotes', 'deleteByDate')
    });

    const restDays = Object.freeze({
      get: call('restDays', 'getByDate'),
      getByDate: call('restDays', 'getByDate'),
      list: call('restDays', 'getAll'),
      getAll: call('restDays', 'getAll'),
      mark: call('restDays', 'markRestDay'),
      markRestDay: call('restDays', 'markRestDay'),
      unmark: call('restDays', 'deleteByDate'),
      deleteByDate: call('restDays', 'deleteByDate')
    });

    const exercises = Object.freeze({
      list: call('exercises', 'getAllExercises'),
      getAllExercises: call('exercises', 'getAllExercises'),
      getActive: call('exercises', 'getActiveExercises'),
      getActiveExercises: call('exercises', 'getActiveExercises'),
      get: call('exercises', 'getExerciseById'),
      getExerciseById: call('exercises', 'getExerciseById'),
      search: call('exercises', 'searchExercises'),
      searchExercises: call('exercises', 'searchExercises'),
      createCustom: call('exercises', 'createCustomExercise'),
      createCustomExercise: call('exercises', 'createCustomExercise'),
      updateCustom: call('exercises', 'updateCustomExercise'),
      updateCustomExercise: call('exercises', 'updateCustomExercise'),
      deactivateCustom: call('exercises', 'deactivateCustomExercise'),
      deactivateCustomExercise: call('exercises', 'deactivateCustomExercise')
    });

    const historyMappings = Object.freeze({
      list: call('historyMappings', 'getAllHistoryMappings'),
      getAll: call('historyMappings', 'getAllHistoryMappings'),
      get: call('historyMappings', 'getHistoryMappingById'),
      getById: call('historyMappings', 'getHistoryMappingById'),
      create: call('historyMappings', 'createHistoryMapping'),
      confirm: call('historyMappings', 'confirmHistoryMapping'),
      exclude: call('historyMappings', 'excludeHistoryMapping'),
      update: call('historyMappings', 'updateHistoryMapping'),
      revoke: call('historyMappings', 'deleteHistoryMapping'),
      delete: call('historyMappings', 'deleteHistoryMapping')
    });

    const settings = Object.freeze({
      get: call('settings', 'get'),
      save: call('settings', 'save'),
      remove: call('settings', 'remove')
    });

    const visuals = Object.freeze({
      getBackground: call('visuals', 'getBackground'),
      saveBackground: call('visuals', 'saveBackground'),
      clearBackground: call('visuals', 'clearBackground')
    });

    return Object.freeze({ sessions, dailyNotes, restDays, exercises, historyMappings, settings, visuals });
  }

  function assertAdapter(adapter) {
    if (!adapter || typeof adapter !== 'object') throw new DataClientError(ERROR_CODES.ADAPTER, 'A data adapter is required.');
    const required = {
      sessions: ['createSession', 'getSession', 'getAllSessions', 'getSessionsByDate', 'updateSession', 'deleteSession'],
      dailyNotes: ['getByDate', 'save', 'deleteByDate'],
      restDays: ['getByDate', 'getAll', 'markRestDay', 'deleteByDate'],
      exercises: ['getAllExercises', 'getActiveExercises', 'getExerciseById', 'searchExercises', 'createCustomExercise', 'updateCustomExercise', 'deactivateCustomExercise'],
      historyMappings: ['getAllHistoryMappings', 'getHistoryMappingById', 'createHistoryMapping', 'confirmHistoryMapping', 'excludeHistoryMapping', 'updateHistoryMapping', 'deleteHistoryMapping'],
      settings: ['get', 'save', 'remove'],
      visuals: ['getBackground', 'saveBackground', 'clearBackground']
    };
    for (const [domain, methods] of Object.entries(required)) {
      for (const method of methods) {
        if (typeof adapter[domain]?.[method] !== 'function') throw new DataClientError(ERROR_CODES.ADAPTER, `Data adapter is missing ${domain}.${method}.`, { domain, method });
      }
    }
  }

  function normalizeError(error, domain, method) {
    if (error instanceof DataClientError) return error;
    const status = Number(error?.status ?? error?.statusCode);
    const name = String(error?.name || '');
    const code = status === 401 || status === 403 || name === 'SecurityError'
      ? ERROR_CODES.PERMISSION_DENIED
      : status === 404 || name === 'NotFoundError'
        ? ERROR_CODES.NOT_FOUND
        : error instanceof TypeError || name === 'TrainingValidationError' || name.endsWith('ValidationError') || status === 400 || status === 422
          ? ERROR_CODES.VALIDATION
          : ERROR_CODES.STORAGE;
    return new DataClientError(code, error?.message || String(error), { domain, method, status: Number.isFinite(status) ? status : null, cause: error });
  }

  class DataClientError extends Error {
    constructor(code, message, details = {}) {
      super(message);
      this.name = 'DataClientError';
      this.code = code;
      this.domain = details.domain || null;
      this.method = details.method || null;
      this.status = details.status ?? null;
      if (details.cause !== undefined) this.cause = details.cause;
    }
  }

  const api = Object.freeze({ ERROR_CODES, DataClientError, createDataClient });
  globalThis.DailyFitDataClient = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
