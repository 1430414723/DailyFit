// IndexedDB persistence for user exercises and reviewed legacy-name mappings.
// Preset exercises remain owned by exercise-catalog.js and are never copied here.
(() => {
  const DATABASE_NAME = 'dailyfit.exercise-library.v1';
  const DATABASE_VERSION = 1;
  const CUSTOM_EXERCISES_STORE = 'customExercises';
  const HISTORY_MAPPINGS_STORE = 'historyMappings';
  const CUSTOM_INDEXES = Object.freeze([
    { name: 'name', keyPath: 'name', options: { unique: false } },
    { name: 'isActive', keyPath: 'isActive', options: { unique: false } }
  ]);
  const MAPPING_INDEXES = Object.freeze([
    { name: 'sourceNameSnapshot', keyPath: 'sourceNameSnapshot', options: { unique: false } },
    { name: 'sourceMode', keyPath: 'sourceMode', options: { unique: false } },
    { name: 'exerciseDefinitionId', keyPath: 'exerciseDefinitionId', options: { unique: false } }
  ]);
  const EXERCISE_FIELDS = Object.freeze([
    'id', 'name', 'aliases', 'primaryMuscles', 'secondaryMuscles', 'movementPattern', 'supportedModes',
    'equipment', 'isCustom', 'isActive', 'createdAt', 'updatedAt', 'mappingStatus', 'mappingNotes'
  ]);

  const api = Object.freeze({
    DATABASE_NAME,
    DATABASE_VERSION,
    CUSTOM_EXERCISES_STORE,
    HISTORY_MAPPINGS_STORE,
    CUSTOM_INDEXES,
    MAPPING_INDEXES,
    createExerciseLibraryStore,
    validateCustomExercise,
    validateHistoryMapping,
    mappingSourceKey
  });
  globalThis.DailyFitExerciseLibraryStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createExerciseLibraryStore(options = {}) {
    const indexedDBObject = options.indexedDB || globalThis.indexedDB;
    const cryptoObject = options.crypto || globalThis.crypto;
    const catalog = options.exerciseCatalog || globalThis.DailyFitExerciseCatalog;
    const userId = options.userId || globalThis.DailyFitUserContext?.getCurrentUserId?.() || null;
    const databaseName = scopedDatabaseName(DATABASE_NAME, userId);
    const clock = typeof options.clock === 'function' ? options.clock : () => new Date();
    const idFactory = options.idFactory || (() => {
      if (!cryptoObject || typeof cryptoObject.randomUUID !== 'function') throw new ExerciseLibraryStoreError('无法生成安全的动作资料 ID。');
      return cryptoObject.randomUUID();
    });
    if (!catalog || typeof catalog.getExerciseById !== 'function' || typeof catalog.validateExerciseDefinition !== 'function') {
      throw new ExerciseLibraryStoreError('缺少 DailyFitExerciseCatalog 模型模块。');
    }

    return Object.freeze({
      getAllCustomExercises,
      getCustomExerciseById,
      createCustomExercise,
      updateCustomExercise,
      deactivateCustomExercise,
      getAllHistoryMappings,
      getHistoryMappingById,
      createHistoryMapping,
      updateHistoryMapping,
      deleteHistoryMapping
    });

    async function getAllCustomExercises() {
      return withTransaction(CUSTOM_EXERCISES_STORE, 'readonly', (store, setResult, fail) => {
        const request = store.getAll();
        request.onsuccess = () => setResult((request.result || []).map(clone).sort(compareNames));
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取自定义动作失败。'));
      });
    }

    async function getCustomExerciseById(id) {
      requireId(id);
      return withTransaction(CUSTOM_EXERCISES_STORE, 'readonly', (store, setResult, fail) => {
        const request = store.get(id);
        request.onsuccess = () => setResult(request.result === undefined ? null : clone(request.result));
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取自定义动作失败。'));
      });
    }

    async function createCustomExercise(input) {
      const now = normalizeTimestamp(clock());
      const requestedId = input && input.id !== undefined ? input.id : null;
      const id = requestedId || `custom-${createId(idFactory)}`;
      if (catalog.getExerciseById(id)) throw new ExerciseLibraryStoreError(`动作 ID 已属于预置动作：${id}`);
      const candidate = selectExerciseFields({ ...(input || {}), id, isCustom: true, isActive: input?.isActive ?? true, createdAt: now, updatedAt: now });
      assertValidCustom(candidate);
      return withTransaction(CUSTOM_EXERCISES_STORE, 'readwrite', (store, setResult, fail) => {
        const request = store.add(candidate);
        request.onsuccess = () => setResult(clone(candidate));
        request.onerror = () => fail(storeConstraintError(request.error, '自定义动作 ID 已存在。'));
      });
    }

    async function updateCustomExercise(id, changes) {
      requireId(id);
      assertChanges(changes, ['id', 'createdAt']);
      return withTransaction(CUSTOM_EXERCISES_STORE, 'readwrite', (store, setResult, fail) => {
        const request = store.get(id);
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取待更新动作失败。'));
        request.onsuccess = () => {
          if (request.result === undefined) { setResult(null); return; }
          try {
            if (Object.prototype.hasOwnProperty.call(changes, 'id') && changes.id !== id) throw new ExerciseLibraryStoreError('动作 ID 创建后不可更改。');
            if (Object.prototype.hasOwnProperty.call(changes, 'createdAt') && changes.createdAt !== request.result.createdAt) throw new ExerciseLibraryStoreError('动作 createdAt 创建后不可更改。');
            const updated = selectExerciseFields({ ...request.result, ...changes, id, isCustom: true, createdAt: request.result.createdAt, updatedAt: normalizeTimestamp(clock()) });
            assertValidCustom(updated);
            const put = store.put(updated);
            put.onsuccess = () => setResult(clone(updated));
            put.onerror = () => fail(put.error || new ExerciseLibraryStoreError('更新自定义动作失败。'));
          } catch (error) { fail(error); }
        };
      });
    }

    async function deactivateCustomExercise(id) {
      return updateCustomExercise(id, { isActive: false });
    }

    async function getAllHistoryMappings() {
      return withTransaction(HISTORY_MAPPINGS_STORE, 'readonly', (store, setResult, fail) => {
        const request = store.getAll();
        request.onsuccess = () => setResult((request.result || []).map(clone).sort(compareMappings));
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取历史动作映射失败。'));
      });
    }

    async function getHistoryMappingById(id) {
      requireId(id);
      return withTransaction(HISTORY_MAPPINGS_STORE, 'readonly', (store, setResult, fail) => {
        const request = store.get(id);
        request.onsuccess = () => setResult(request.result === undefined ? null : clone(request.result));
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取历史动作映射失败。'));
      });
    }

    async function createHistoryMapping(input) {
      const now = normalizeTimestamp(clock());
      const id = input && input.id !== undefined ? input.id : `mapping-${createId(idFactory)}`;
      const candidate = selectMappingFields({ ...(input || {}), id, status: input?.status ?? 'pending', reviewNote: input?.reviewNote ?? '', createdAt: now, updatedAt: now });
      assertValidMapping(candidate);
      return withTransaction([HISTORY_MAPPINGS_STORE, CUSTOM_EXERCISES_STORE], 'readwrite', (stores, setResult, fail) => {
        const mappingsRequest = stores[HISTORY_MAPPINGS_STORE].getAll();
        mappingsRequest.onerror = () => fail(mappingsRequest.error || new ExerciseLibraryStoreError('检查历史动作映射失败。'));
        mappingsRequest.onsuccess = () => {
          try {
            assertNoConfirmedSourceConflict(candidate, mappingsRequest.result || []);
            verifyTargetExists(candidate, stores[CUSTOM_EXERCISES_STORE], fail, () => {
              const add = stores[HISTORY_MAPPINGS_STORE].add(candidate);
              add.onsuccess = () => setResult(clone(candidate));
              add.onerror = () => fail(storeConstraintError(add.error, '历史映射 ID 已存在。'));
            });
          } catch (error) { fail(error); }
        };
      });
    }

    async function updateHistoryMapping(id, changes) {
      requireId(id);
      assertChanges(changes, ['id', 'createdAt']);
      return withTransaction([HISTORY_MAPPINGS_STORE, CUSTOM_EXERCISES_STORE], 'readwrite', (stores, setResult, fail) => {
        const mappingStore = stores[HISTORY_MAPPINGS_STORE];
        const request = mappingStore.get(id);
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取待更新映射失败。'));
        request.onsuccess = () => {
          if (request.result === undefined) { setResult(null); return; }
          const current = request.result;
          try {
            if (Object.prototype.hasOwnProperty.call(changes, 'id') && changes.id !== id) throw new ExerciseLibraryStoreError('历史映射 ID 创建后不可更改。');
            if (Object.prototype.hasOwnProperty.call(changes, 'createdAt') && changes.createdAt !== current.createdAt) throw new ExerciseLibraryStoreError('历史映射 createdAt 创建后不可更改。');
            const updated = selectMappingFields({ ...current, ...changes, id, createdAt: current.createdAt, updatedAt: normalizeTimestamp(clock()) });
            assertValidMapping(updated);
            const allRequest = mappingStore.getAll();
            allRequest.onerror = () => fail(allRequest.error || new ExerciseLibraryStoreError('检查历史动作映射失败。'));
            allRequest.onsuccess = () => {
              try {
                assertNoConfirmedSourceConflict(updated, allRequest.result || [], id);
                verifyTargetExists(updated, stores[CUSTOM_EXERCISES_STORE], fail, () => {
                  const put = mappingStore.put(updated);
                  put.onsuccess = () => setResult(clone(updated));
                  put.onerror = () => fail(put.error || new ExerciseLibraryStoreError('更新历史动作映射失败。'));
                });
              } catch (error) { fail(error); }
            };
          } catch (error) { fail(error); }
        };
      });
    }

    async function deleteHistoryMapping(id) {
      requireId(id);
      return withTransaction(HISTORY_MAPPINGS_STORE, 'readwrite', (store, setResult, fail) => {
        const request = store.get(id);
        request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('读取待撤销映射失败。'));
        request.onsuccess = () => {
          if (request.result === undefined) { setResult(false); return; }
          const remove = store.delete(id);
          remove.onsuccess = () => setResult(true);
          remove.onerror = () => fail(remove.error || new ExerciseLibraryStoreError('撤销历史动作映射失败。'));
        };
      });
    }

    function verifyTargetExists(mapping, customStore, fail, onValid) {
      if (!mapping.exerciseDefinitionId || mapping.status !== 'confirmed') { onValid(); return; }
      if (catalog.getExerciseById(mapping.exerciseDefinitionId)) { onValid(); return; }
      const request = customStore.get(mapping.exerciseDefinitionId);
      request.onerror = () => fail(request.error || new ExerciseLibraryStoreError('检查映射目标动作失败。'));
      request.onsuccess = () => {
        if (!request.result || request.result.isCustom !== true) { fail(new ExerciseLibraryStoreError(`已确认映射引用了不存在的动作：${mapping.exerciseDefinitionId}`)); return; }
        onValid();
      };
    }

    function assertNoConfirmedSourceConflict(candidate, mappings, ignoredId) {
      if (candidate.status !== 'confirmed') return;
      const key = mappingSourceKey(candidate);
      const conflict = mappings.find((item) => item.id !== ignoredId && item.status === 'confirmed' && mappingSourceKey(item) === key);
      if (conflict) throw new ExerciseLibraryStoreError(`同一历史动作来源已有已确认映射：${conflict.id}`);
    }

    function assertValidCustom(exercise) {
      const result = validateCustomExercise(exercise, catalog);
      if (!result.valid) throw new ExerciseLibraryStoreError(result.errors.join(' '));
    }
    function assertValidMapping(mapping) {
      const result = validateHistoryMapping(mapping, catalog);
      if (!result.valid) throw new ExerciseLibraryStoreError(result.errors.join(' '));
    }

    async function withTransaction(storeNames, mode, operation) {
      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
      const database = await openDatabase(indexedDBObject, databaseName);
      return new Promise((resolve, reject) => {
        let transaction;
        let result;
        let operationError = null;
        let settled = false;
        const close = () => { try { database.close(); } catch (_) {} };
        const rejectOnce = (error) => { if (settled) return; settled = true; close(); reject(error); };
        const fail = (error) => {
          operationError = error instanceof Error ? error : new ExerciseLibraryStoreError(String(error));
          try { transaction.abort(); } catch (_) { rejectOnce(operationError); }
        };
        try {
          transaction = database.transaction(names, mode);
          transaction.oncomplete = () => {
            if (operationError) rejectOnce(operationError);
            else if (!settled) { settled = true; close(); resolve(result); }
          };
          transaction.onerror = () => { operationError = operationError || transaction.error || new ExerciseLibraryStoreError('动作资料库事务失败。'); };
          transaction.onabort = () => rejectOnce(operationError || transaction.error || new ExerciseLibraryStoreError('动作资料库事务已中止。'));
          const stores = Object.fromEntries(names.map((name) => [name, transaction.objectStore(name)]));
          operation(names.length === 1 ? stores[names[0]] : stores, (value) => { result = value; }, fail);
        } catch (error) {
          operationError = error;
          if (transaction) { try { transaction.abort(); } catch (_) { rejectOnce(error); } }
          else rejectOnce(error);
        }
      });
    }
  }

  function openDatabase(indexedDBObject, databaseName = DATABASE_NAME) {
    if (!indexedDBObject || typeof indexedDBObject.open !== 'function') return Promise.reject(new ExerciseLibraryStoreError('当前环境无法访问 IndexedDB。'));
    return new Promise((resolve, reject) => {
      let request;
      let settled = false;
      let database = null;
      const rejectOnce = (error) => { if (settled) return; settled = true; reject(error); };
      try { request = indexedDBObject.open(databaseName, DATABASE_VERSION); }
      catch (error) { rejectOnce(new ExerciseLibraryStoreError(`无法打开动作资料库：${safeErrorMessage(error)}`)); return; }
      request.onupgradeneeded = (event) => {
        try {
          database = request.result;
          const upgradeTransaction = request.transaction;
          const customStore = database.objectStoreNames.contains(CUSTOM_EXERCISES_STORE)
            ? upgradeTransaction.objectStore(CUSTOM_EXERCISES_STORE)
            : database.createObjectStore(CUSTOM_EXERCISES_STORE, { keyPath: 'id' });
          const mappingStore = database.objectStoreNames.contains(HISTORY_MAPPINGS_STORE)
            ? upgradeTransaction.objectStore(HISTORY_MAPPINGS_STORE)
            : database.createObjectStore(HISTORY_MAPPINGS_STORE, { keyPath: 'id' });
          for (const index of CUSTOM_INDEXES) if (!customStore.indexNames.contains(index.name)) customStore.createIndex(index.name, index.keyPath, index.options);
          for (const index of MAPPING_INDEXES) if (!mappingStore.indexNames.contains(index.name)) mappingStore.createIndex(index.name, index.keyPath, index.options);
        } catch (error) {
          rejectOnce(new ExerciseLibraryStoreError(`动作资料库升级失败：${safeErrorMessage(error)}`));
          try { request.transaction.abort(); } catch (_) {}
        }
      };
      request.onsuccess = () => {
        database = request.result;
        if (settled) { database.close(); return; }
        settled = true;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => rejectOnce(new ExerciseLibraryStoreError(`无法打开动作资料库：${safeErrorMessage(request.error)}`));
      request.onblocked = () => rejectOnce(new ExerciseLibraryStoreError('动作资料库升级被其他页面阻塞。'));
    });
  }

  function validateCustomExercise(exercise, catalog = globalThis.DailyFitExerciseCatalog) {
    if (!catalog || typeof catalog.validateExerciseDefinition !== 'function') return { valid: false, errors: ['缺少动作资料模型。'] };
    if (!exercise || exercise.isCustom !== true) return { valid: false, errors: ['自定义动作必须设置 isCustom=true。'] };
    const result = catalog.validateExerciseDefinition(exercise);
    return result.valid ? result : { valid: false, errors: [...result.errors] };
  }

  function validateHistoryMapping(mapping, catalog = globalThis.DailyFitExerciseCatalog) {
    const errors = [];
    if (!isObject(mapping)) return { valid: false, errors: ['历史动作映射必须是对象。'] };
    if (!isNonEmptyString(mapping.id)) errors.push('id 必须是非空字符串。');
    if (!isNonEmptyString(mapping.sourceNameSnapshot)) errors.push('sourceNameSnapshot 必须是非空字符串。');
    if (!catalog || !Array.isArray(catalog.TRAINING_MODES) || !catalog.TRAINING_MODES.includes(mapping.sourceMode)) errors.push('sourceMode 无效。');
    if (mapping.sourceBodyPart !== null && mapping.sourceBodyPart !== undefined && !isNonEmptyString(mapping.sourceBodyPart)) errors.push('sourceBodyPart 必须是非空字符串或 null。');
    if (!['pending', 'confirmed', 'excluded'].includes(mapping.status)) errors.push('status 必须是 pending、confirmed 或 excluded。');
    if (mapping.status === 'confirmed' && !isNonEmptyString(mapping.exerciseDefinitionId)) errors.push('已确认映射必须包含 exerciseDefinitionId。');
    if (mapping.exerciseDefinitionId !== null && mapping.exerciseDefinitionId !== undefined && !isNonEmptyString(mapping.exerciseDefinitionId)) errors.push('exerciseDefinitionId 必须是非空字符串或 null。');
    if (typeof mapping.reviewNote !== 'string') errors.push('reviewNote 必须是字符串。');
    if (!isValidTimestamp(mapping.createdAt)) errors.push('createdAt 必须是带时区的 ISO 8601 时间。');
    if (!isValidTimestamp(mapping.updatedAt)) errors.push('updatedAt 必须是带时区的 ISO 8601 时间。');
    if (isValidTimestamp(mapping.createdAt) && isValidTimestamp(mapping.updatedAt) && Date.parse(mapping.updatedAt) < Date.parse(mapping.createdAt)) errors.push('updatedAt 不能早于 createdAt。');
    return { valid: errors.length === 0, errors };
  }

  function mappingSourceKey(mapping) {
    return JSON.stringify([
      normalizeIdentity(mapping?.sourceNameSnapshot),
      normalizeIdentity(mapping?.sourceMode),
      mapping?.sourceBodyPart === null || mapping?.sourceBodyPart === undefined ? null : normalizeIdentity(mapping.sourceBodyPart)
    ]);
  }

  function selectExerciseFields(value) { return Object.fromEntries(EXERCISE_FIELDS.filter((key) => Object.prototype.hasOwnProperty.call(value, key)).map((key) => [key, value[key]])); }
  function selectMappingFields(value) { const fields = ['id', 'sourceNameSnapshot', 'sourceMode', 'sourceBodyPart', 'exerciseDefinitionId', 'status', 'reviewNote', 'createdAt', 'updatedAt']; return Object.fromEntries(fields.filter((key) => Object.prototype.hasOwnProperty.call(value, key)).map((key) => [key, value[key]])); }
  function assertChanges(changes, immutableFields) {
    if (!isObject(changes)) throw new ExerciseLibraryStoreError('更新内容必须是对象。');
    for (const field of immutableFields) if (Object.prototype.hasOwnProperty.call(changes, field) && typeof changes[field] !== 'string') throw new ExerciseLibraryStoreError(`${field} 更新值无效。`);
  }
  function createId(factory) { const id = factory(); if (!isNonEmptyString(id)) throw new ExerciseLibraryStoreError('ID 工厂必须返回非空字符串。'); return id; }
  function requireId(id) { if (!isNonEmptyString(id)) throw new ExerciseLibraryStoreError('ID 必须是非空字符串。'); }
  function normalizeTimestamp(value) { const timestamp = value instanceof Date ? value.toISOString() : value; if (!isValidTimestamp(timestamp)) throw new ExerciseLibraryStoreError('时钟必须返回有效的带时区 ISO 8601 时间。'); return timestamp; }
  function isValidTimestamp(value) { if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false; const ms = Date.parse(value); return Number.isFinite(ms); }
  function normalizeIdentity(value) { return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase(); }
  function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
  function isNonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
  function clone(value) { return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)); }
  function compareNames(a, b) { return String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)); }
  function compareMappings(a, b) { return mappingSourceKey(a).localeCompare(mappingSourceKey(b)) || String(a.id).localeCompare(String(b.id)); }
  function storeConstraintError(error, fallback) { return error && error.name === 'ConstraintError' ? new ExerciseLibraryStoreError(fallback) : error || new ExerciseLibraryStoreError(fallback); }
  function safeErrorMessage(error) { return error instanceof Error && error.message ? error.message : String(error || '未知错误'); }

  function scopedDatabaseName(baseName, userId) {
    if (!userId) return baseName;
    const context = globalThis.DailyFitUserContext;
    if (context?.getUserDatabaseName) return context.getUserDatabaseName(baseName, userId);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) throw new Error('本地用户 ID 无效。');
    return `${baseName}.user.${userId}`;
  }

  class ExerciseLibraryStoreError extends Error {
    constructor(message) { super(message); this.name = 'ExerciseLibraryStoreError'; }
  }
})();
