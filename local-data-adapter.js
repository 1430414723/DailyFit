// Local adapter that composes the existing stores without changing their schemas.
(() => {
  const SETTINGS_KEY_PREFIX = 'dailyfit.settings.';
  const BACKGROUND_DATABASE = 'dailyfit.visuals.v1';
  const BACKGROUND_STORE = 'backgrounds';
  const BACKGROUND_KEY = 'user-background';
  const MAX_BACKGROUND_BYTES = 10 * 1024 * 1024;

  function createLocalDataAdapter(options = {}) {
    if (Object.prototype.hasOwnProperty.call(options, 'userId')) throw new TypeError('Local user scope is resolved from the active user context; do not pass userId.');
    const storage = options.storage || globalThis.localStorage;
    const indexedDB = options.indexedDB || globalThis.indexedDB;
    const userContext = options.userContext || globalThis.DailyFitUserContext;
    const trainingRecords = options.trainingRecords || globalThis.DailyFitTrainingRecords;
    const exerciseCatalog = options.exerciseCatalog || globalThis.DailyFitExerciseCatalog;
    const trainingStore = options.trainingStore || createStore(options.trainingStoreApi || globalThis.DailyFitTrainingStore, 'createTrainingStore', { trainingRecords });
    const dailyNotesStore = options.dailyNotesStore || createStore(options.dailyNotesStoreApi || globalThis.DailyFitDailyNotesStore, 'createDailyNotesStore');
    const restDaysStore = options.restDaysStore || createStore(options.restDaysStoreApi || globalThis.DailyFitRestDaysStore, 'createRestDaysStore');
    const exerciseLibraryStore = options.exerciseLibraryStore || createStore(options.exerciseLibraryStoreApi || globalThis.DailyFitExerciseLibraryStore, 'createExerciseLibraryStore', { exerciseCatalog });
    const exerciseDirectory = options.exerciseDirectory || createDirectory(options.exerciseDirectoryApi || globalThis.DailyFitExerciseDirectory, { exerciseCatalog, exerciseLibraryStore });
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function' || typeof storage.removeItem !== 'function') throw new TypeError('Local data adapter requires a Storage-compatible object.');

    return Object.freeze({
      sessions: trainingStore,
      dailyNotes: Object.freeze({
        getByDate: (localDate) => dailyNotesStore.getByDate(localDate),
        save: (localDate, note) => dailyNotesStore.saveNote(localDate, note),
        deleteByDate: (localDate) => dailyNotesStore.deleteByDate(localDate)
      }),
      restDays: restDaysStore,
      exercises: Object.freeze({
        getAllExercises: () => exerciseDirectory.getAllExercises(),
        getActiveExercises: () => exerciseDirectory.getActiveExercises(),
        getExerciseById: (id) => exerciseDirectory.getExerciseById(id),
        searchExercises: (keyword) => exerciseDirectory.searchExercises(keyword),
        createCustomExercise: (input) => exerciseLibraryStore.createCustomExercise(input),
        updateCustomExercise: (id, changes) => exerciseLibraryStore.updateCustomExercise(id, changes),
        deactivateCustomExercise: (id) => exerciseLibraryStore.deactivateCustomExercise(id)
      }),
      historyMappings: Object.freeze({
        getAllHistoryMappings: () => exerciseLibraryStore.getAllHistoryMappings(),
        getHistoryMappingById: (id) => exerciseLibraryStore.getHistoryMappingById(id),
        createHistoryMapping: (input) => exerciseLibraryStore.createHistoryMapping(input),
        updateHistoryMapping: (id, changes) => exerciseLibraryStore.updateHistoryMapping(id, changes),
        confirmHistoryMapping: (id, changes = {}) => exerciseLibraryStore.updateHistoryMapping(id, { ...changes, status: 'confirmed' }),
        excludeHistoryMapping: (id, changes = {}) => exerciseLibraryStore.updateHistoryMapping(id, { ...changes, status: 'excluded' }),
        deleteHistoryMapping: (id) => exerciseLibraryStore.deleteHistoryMapping(id)
      }),
      settings: Object.freeze({
        get: (key) => getSetting(storage, userContext, key),
        save: (key, value) => saveSetting(storage, userContext, key, value),
        remove: (key) => removeSetting(storage, userContext, key)
      }),
      visuals: Object.freeze({
        getBackground: () => readBackground(indexedDB, userContext),
        saveBackground: (blob) => writeBackground(indexedDB, userContext, blob),
        clearBackground: () => deleteBackground(indexedDB, userContext)
      })
    });
  }

  function createStore(api, factory, options = {}) {
    if (!api || typeof api[factory] !== 'function') throw new Error(`Local data adapter requires ${factory}.`);
    return api[factory](options);
  }
  function createDirectory(api, options) {
    if (!api || typeof api.createExerciseDirectory !== 'function') throw new Error('Local data adapter requires an exercise directory.');
    return api.createExerciseDirectory(options);
  }

  function getSetting(storage, userContext, key) {
    const storageKey = scopedSettingKey(userContext, key);
    const raw = storage.getItem(storageKey);
    if (raw === null) return null;
    try { return JSON.parse(raw); }
    catch (error) { throw new LocalDataAdapterError(`Setting ${key} contains invalid JSON.`, error); }
  }
  function saveSetting(storage, userContext, key, value) {
    const storageKey = scopedSettingKey(userContext, key);
    let serialized;
    try { serialized = JSON.stringify(value); }
    catch (error) { throw new LocalDataAdapterError(`Setting ${key} could not be serialized.`, error); }
    if (serialized === undefined) throw new TypeError('Settings values must be JSON-serializable.');
    storage.setItem(storageKey, serialized);
    return value;
  }
  function removeSetting(storage, userContext, key) {
    const storageKey = scopedSettingKey(userContext, key);
    const existed = storage.getItem(storageKey) !== null;
    storage.removeItem(storageKey);
    return existed;
  }
  function scopedSettingKey(userContext, key) {
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Setting key must be a non-empty string.');
    const baseKey = key.startsWith('dailyfit.') ? key : `${SETTINGS_KEY_PREFIX}${key}`;
    return userContext?.getUserStorageKey ? userContext.getUserStorageKey(baseKey) : baseKey;
  }

  function readBackground(indexedDB, userContext) {
    return runBackgroundTransaction(indexedDB, userContext, 'readonly', (store, setResult, fail) => {
      const request = store.get(BACKGROUND_KEY);
      request.onsuccess = () => setResult(request.result instanceof Blob ? request.result : null);
      request.onerror = () => fail(request.error || new Error('Could not read the saved background.'));
    });
  }
  function writeBackground(indexedDB, userContext, blob) {
    if (!(blob instanceof Blob) || blob.size > MAX_BACKGROUND_BYTES) return Promise.reject(new TypeError('Background must be a Blob no larger than 10 MB.'));
    return runBackgroundTransaction(indexedDB, userContext, 'readwrite', (store, setResult, fail) => {
      const request = store.put(blob, BACKGROUND_KEY);
      request.onsuccess = () => setResult(true);
      request.onerror = () => fail(request.error || new Error('Could not save the background.'));
    });
  }
  function deleteBackground(indexedDB, userContext) {
    return runBackgroundTransaction(indexedDB, userContext, 'readwrite', (store, setResult, fail) => {
      const request = store.delete(BACKGROUND_KEY);
      request.onsuccess = () => setResult(true);
      request.onerror = () => fail(request.error || new Error('Could not remove the background.'));
    });
  }
  function runBackgroundTransaction(indexedDB, userContext, mode, operation) {
    if (!indexedDB || typeof indexedDB.open !== 'function') return Promise.reject(new Error('IndexedDB is unavailable.'));
    const databaseName = userContext?.getUserDatabaseName ? userContext.getUserDatabaseName(BACKGROUND_DATABASE) : BACKGROUND_DATABASE;
    return openBackgroundDatabase(indexedDB, databaseName).then((database) => new Promise((resolve, reject) => {
      let transaction;
      let result;
      let operationError = null;
      try {
        transaction = database.transaction(BACKGROUND_STORE, mode);
        operation(transaction.objectStore(BACKGROUND_STORE), (value) => { result = value; }, (error) => {
          operationError = error;
          try { transaction.abort(); } catch (_) { database.close(); reject(error); }
        });
      } catch (error) { database.close(); reject(error); return; }
      transaction.oncomplete = () => { database.close(); resolve(result); };
      transaction.onerror = transaction.onabort = () => { database.close(); reject(operationError || transaction.error || new Error('Background storage transaction failed.')); };
    }));
  }
  function openBackgroundDatabase(indexedDB, databaseName) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDB.open(databaseName, 1); }
      catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(BACKGROUND_STORE)) request.result.createObjectStore(BACKGROUND_STORE);
      };
      request.onerror = () => reject(request.error || new Error('Could not open background storage.'));
      request.onblocked = () => reject(new Error('Background storage upgrade is blocked.'));
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        if (!database.objectStoreNames.contains(BACKGROUND_STORE)) { database.close(); reject(new Error('Background store is missing.')); return; }
        resolve(database);
      };
    });
  }

  class LocalDataAdapterError extends Error {
    constructor(message, cause) { super(message); this.name = 'LocalDataAdapterError'; if (cause !== undefined) this.cause = cause; }
  }
  const api = Object.freeze({ createLocalDataAdapter, LocalDataAdapterError });
  globalThis.DailyFitLocalDataAdapter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
