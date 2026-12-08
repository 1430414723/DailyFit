// DailyFit V2 backup, full restore, and merge restore for all local data domains.
(() => {
  const APP_NAME = 'DailyFit';
  const APP_VERSION = '0.5.0';
  const BACKUP_FORMAT_VERSION = 4;
  const EXERCISE_CATALOG = globalThis.DailyFitExerciseCatalog || (typeof require === 'function' ? require('./exercise-catalog.js') : null);
  const CHECKIN_KEY = 'dailyfit.checkins.v1';
  const MOTIVATION_KEY = 'dailyfit.motivation.v1';
  const FAVORITES_KEY = 'dailyfit.motivation.favorites.v1';
  const BACKGROUND_DB = 'dailyfit.visuals.v1';
  const BACKGROUND_STORE = 'backgrounds';
  const TRAINING_DB = 'dailyfit.training.v1';
  const TRAINING_STORE = 'sessions';
  const NOTES_DB = 'dailyfit.notes.v1';
  const NOTES_STORE = 'dailyNotes';
  const REST_DAYS_DB = 'dailyfit.rest-days.v1';
  const REST_DAYS_STORE = 'restDays';
  const EXERCISE_LIBRARY_DB = 'dailyfit.exercise-library.v1';
  const EXERCISE_LIBRARY_STORES = Object.freeze(['customExercises', 'historyMappings']);
  const EXERCISE_LIBRARY_DEFINITION = Object.freeze({ database: EXERCISE_LIBRARY_DB, objectStores: EXERCISE_LIBRARY_STORES });
  const ADDITIONAL_DATABASES = Object.freeze([{ database: TRAINING_DB, objectStore: TRAINING_STORE }, { database: NOTES_DB, objectStore: NOTES_STORE }, { database: REST_DAYS_DB, objectStore: REST_DAYS_STORE }]);
  const LOCAL_STORAGE_KEYS = [CHECKIN_KEY, MOTIVATION_KEY, FAVORITES_KEY];
  const STORAGE_DISPLAY_NAMES = Object.freeze({
    [CHECKIN_KEY]: '每日训练打卡 · V1',
    [MOTIVATION_KEY]: '每日激励状态 · V1',
    [FAVORITES_KEY]: '激励语收藏 · V1',
    [BACKGROUND_DB]: '视觉资源数据库 · V1',
    [BACKGROUND_STORE]: '背景图片',
    [REST_DAYS_DB]: '休息日数据库 · V1',
    [REST_DAYS_STORE]: '休息日标记',
    'user-background': '自定义背景图片'
  });

  function currentUserScope() {
    const context = globalThis.DailyFitUserContext;
    const user = context?.getCurrentUser?.();
    return user ? { id: user.id, name: user.name } : { id: 'default', name: '默认用户' };
  }

  function currentUserId() { return currentUserScope().id; }

  function scopedDatabaseName(baseName) {
    const context = globalThis.DailyFitUserContext;
    return context?.getUserDatabaseName ? context.getUserDatabaseName(baseName) : baseName;
  }

  function scopedStorageKey(baseKey) {
    const context = globalThis.DailyFitUserContext;
    return context?.getUserStorageKey ? context.getUserStorageKey(baseKey) : baseKey;
  }

  function assertBackupUserScope(backup) {
    if (backup.formatVersion >= 4 && backup.userScope.id !== currentUserId()) {
      throw new Error(`此备份属于用户「${backup.userScope.name}」，当前选择的是「${currentUserScope().name}」。请切换到备份所属用户后恢复。`);
    }
  }

  async function waitForUserScope() {
    const context = globalThis.DailyFitUserContext;
    if (typeof document === 'undefined' && context?.context === null) return;
    if (context?.getReady) await context.getReady();
  }

  const api = { collectBackupSnapshot, describeBackgroundStore, describeDatabase, describeLocalEntry, displayStorageName, displayStorageReference, formatDatabaseKey, downloadBackup, fileNameForDate, serializeBlob, parseAndValidateRestore, inspectBackupFile, restoreBackup, readMergeCurrentSnapshot, buildMergePlan, applyMergePlan };
  globalThis.DailyFitDataManager = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document !== 'undefined' && typeof document.querySelector === 'function') initializeBackupUI(document);

  async function collectBackupSnapshot(options = {}) {
    await waitForUserScope();
    let storage = options.storage;
    let storageAccessError = null;
    try {
      if (!storage) storage = globalThis.localStorage;
    } catch (error) {
      storageAccessError = error;
    }
    let idb = options.indexedDB;
    let indexedDBAccessError = null;
    try {
      if (!idb) idb = globalThis.indexedDB;
    } catch (error) {
      indexedDBAccessError = error;
    }
    const now = options.now instanceof Date ? options.now : new Date();
    const localStorageEntries = [];
    const failures = [];
    const warnings = [];

    for (const key of LOCAL_STORAGE_KEYS) {
      let entry;
      try {
        if (storageAccessError) throw storageAccessError;
        if (!storage) throw new Error('当前环境无法访问 localStorage。');
        const rawValue = storage.getItem(scopedStorageKey(key));
        entry = inspectLocalStorageEntry(key, rawValue);
        if (entry.status === 'missing') warnings.push({ key, message: '该键当前不存在；备份会明确记录为空缺。' });
        if (entry.status === 'invalid-json') warnings.push({ key, message: 'JSON 无法解析；原始字符串已保留在备份中。' });
        if (entry.status === 'unexpected-shape') warnings.push({ key, message: 'JSON 可解析，但根数据结构与当前应用预期不符；原始字符串已保留。' });
      } catch (error) {
        entry = { key, present: null, originalRawValue: null, status: 'read-error', recordCount: null, details: { message: safeErrorMessage(error) } };
        failures.push({ source: 'localStorage', key, message: safeErrorMessage(error) });
      }
      localStorageEntries.push(entry);
    }

    let indexedDBSnapshot;
    try {
      if (indexedDBAccessError) throw indexedDBAccessError;
      indexedDBSnapshot = await readBackgroundDatabase(idb);
      if (!indexedDBSnapshot.present) warnings.push({ key: `${BACKGROUND_DB}/${BACKGROUND_STORE}`, message: '指定数据库尚未创建；备份已记录当前不存在状态。' });
      if (indexedDBSnapshot.present && indexedDBSnapshot.records.length === 0) warnings.push({ key: `${BACKGROUND_DB}/${BACKGROUND_STORE}`, message: '对象仓库中当前没有记录。' });
    } catch (error) {
      indexedDBSnapshot = { database: BACKGROUND_DB, present: null, version: null, objectStore: BACKGROUND_STORE, records: [], status: 'read-error' };
      failures.push({ source: 'IndexedDB', key: `${BACKGROUND_DB}/${BACKGROUND_STORE}`, message: safeErrorMessage(error) });
    }

    const additionalSnapshots = [];
    for (const definition of ADDITIONAL_DATABASES) {
      try {
        if (indexedDBAccessError) throw indexedDBAccessError;
        const snapshot = await readDatabaseSnapshot(idb, definition.database, definition.objectStore);
        additionalSnapshots.push(snapshot);
        if (!snapshot.present) warnings.push({ key: `${definition.database}/${definition.objectStore}`, message: '该数据库当前不存在；备份明确记录为缺失。' });
      } catch (error) {
        additionalSnapshots.push({ ...definition, present: null, version: null, records: [], status: 'read-error' });
        failures.push({ source: 'IndexedDB', key: `${definition.database}/${definition.objectStore}`, message: safeErrorMessage(error) });
      }
    }

    let exerciseLibrarySnapshot;
    try {
      if (indexedDBAccessError) throw indexedDBAccessError;
      exerciseLibrarySnapshot = await readMultiStoreDatabaseSnapshot(idb, EXERCISE_LIBRARY_DB, EXERCISE_LIBRARY_STORES);
      if (!exerciseLibrarySnapshot.present) warnings.push({ key: EXERCISE_LIBRARY_DB, message: '动作资料库当前不存在；V3 备份明确记录为空库状态。' });
    } catch (error) {
      exerciseLibrarySnapshot = { database: EXERCISE_LIBRARY_DB, present: null, version: null, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: [] })), status: 'read-error' };
      failures.push({ source: 'IndexedDB', key: EXERCISE_LIBRARY_DB, message: safeErrorMessage(error) });
    }

    const complete = failures.length === 0 && additionalSnapshots.length === ADDITIONAL_DATABASES.length;
    const backupTime = now.toISOString();
    const backup = complete ? {
      application: APP_NAME,
      formatVersion: BACKUP_FORMAT_VERSION,
      userScope: currentUserScope(),
      backupTime,
      appVersion: APP_VERSION,
      complete: true,
      dataManifest: {
        localStorage: localStorageEntries.map(({ key, present, status, recordCount, details }) => ({
          key, present, status, recordCount, details
        })),
        indexedDB: {
          database: indexedDBSnapshot.database,
          present: indexedDBSnapshot.present,
          version: indexedDBSnapshot.version,
          objectStore: indexedDBSnapshot.objectStore,
          recordCount: indexedDBSnapshot.records.length,
          records: indexedDBSnapshot.records.map(({ key, value }) => ({ key, type: value.type, fileName: value.fileName, mimeType: value.mimeType, size: value.size }))
        },
        additionalIndexedDB: additionalSnapshots.map((snapshot) => ({
          database: snapshot.database, present: snapshot.present, version: snapshot.version, objectStore: snapshot.objectStore,
          recordCount: snapshot.records.length, records: snapshot.records.map(({ key, value }) => ({ key, valueType: value && value.__dailyfitSerializedType || typeof value }))
        })).concat([{ database: exerciseLibrarySnapshot.database, present: exerciseLibrarySnapshot.present, version: exerciseLibrarySnapshot.version,
          objectStores: exerciseLibrarySnapshot.objectStores.map((store) => ({ name: store.name, recordCount: store.records.length, records: store.records.map(({ key, value }) => ({ key, valueType: value && value.__dailyfitSerializedType || typeof value })) })) }]),
        warnings
      },
      data: {
        localStorage: localStorageEntries.map(({ key, present, originalRawValue }) => ({ key, present, originalRawValue })),
        indexedDB: {
          database: indexedDBSnapshot.database,
          version: indexedDBSnapshot.version,
          objectStores: [{ name: indexedDBSnapshot.objectStore, records: indexedDBSnapshot.records }]
        },
        additionalIndexedDB: additionalSnapshots.map(({ database, version, objectStore, present, records }) => ({
          database, version, present, objectStores: [{ name: objectStore, records }]
        })).concat([{ database: exerciseLibrarySnapshot.database, version: exerciseLibrarySnapshot.version, present: exerciseLibrarySnapshot.present, objectStores: exerciseLibrarySnapshot.objectStores }])
      }
    } : null;

    return { complete, backup, backupTime, localStorageEntries, indexedDBSnapshot, additionalSnapshots, exerciseLibrarySnapshot, failures, warnings };
  }

  async function readMultiStoreDatabaseSnapshot(idb, databaseName, storeNames) {
    if (!idb || typeof idb.databases !== 'function') throw new Error('IndexedDB database inventory is unavailable');
    const physicalName = scopedDatabaseName(databaseName);
    const known = (await idb.databases()).find((database) => database.name === physicalName);
    if (!known) return { database: databaseName, present: false, version: null, objectStores: storeNames.map((name) => ({ name, records: [] })), status: 'missing' };
    const database = await openExistingDatabase(idb, databaseName);
    try {
      const objectStores = [];
      for (const name of storeNames) {
        if (!database.objectStoreNames.contains(name)) throw new Error(`${databaseName} missing ${name}`);
        const stored = await readAllStoreRecords(database, name);
        const records = await Promise.all(stored.keys.map(async (key, index) => ({ key: serializeDatabaseKey(key), value: await serializeStructuredValue(stored.values[index]) })));
        objectStores.push({ name, records });
      }
      return { database: databaseName, present: true, version: database.version, objectStores, status: 'read' };
    } finally { database.close(); }
  }

  async function readDatabaseSnapshot(idb, databaseName, objectStoreName) {
    if (!idb || typeof idb.databases !== 'function') throw new Error('IndexedDB 不支持读取数据库清单');
    const physicalName = scopedDatabaseName(databaseName);
    const known = (await idb.databases()).find((database) => database.name === physicalName);
    if (!known) return { database: databaseName, present: false, version: null, objectStore: objectStoreName, records: [], status: 'missing' };
    const database = await openExistingDatabase(idb, databaseName);
    try {
      if (!database.objectStoreNames.contains(objectStoreName)) throw new Error(`${databaseName} 缺少 ${objectStoreName} 仓库`);
      const stored = await readAllStoreRecords(database, objectStoreName);
      const records = await Promise.all(stored.keys.map(async (key, index) => ({
        key: serializeDatabaseKey(key), value: await serializeStructuredValue(stored.values[index])
      })));
      return { database: databaseName, present: true, version: database.version, objectStore: objectStoreName, records, status: 'read' };
    } finally { database.close(); }
  }

  function inspectLocalStorageEntry(key, rawValue) {
    if (rawValue === null) {
      return { key, present: false, originalRawValue: null, status: 'missing', recordCount: 0, details: null };
    }

    try {
      const parsed = JSON.parse(rawValue);
      if (key === CHECKIN_KEY && Array.isArray(parsed)) {
        const validRecordCount = parsed.filter((record) => record && typeof record.date === 'string'
          && ['completed', 'rest'].includes(record.status) && typeof record.note === 'string').length;
        const invalidRecordCount = parsed.length - validRecordCount;
        return { key, present: true, originalRawValue: rawValue, status: invalidRecordCount ? 'unexpected-shape' : 'valid', recordCount: parsed.length, details: { shape: 'array', invalidRecordCount } };
      }
      if (key === MOTIVATION_KEY && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return {
          key, present: true, originalRawValue: rawValue, status: 'valid', recordCount: 1,
          details: { shape: 'object', date: typeof parsed.date === 'string' ? parsed.date : null, switchCount: Number.isFinite(parsed.switchCount) ? parsed.switchCount : null, recentQuoteCount: Array.isArray(parsed.recentIds) ? parsed.recentIds.length : null }
        };
      }
      if (key === FAVORITES_KEY && Array.isArray(parsed)) {
        const invalidIdCount = parsed.filter((id) => typeof id !== 'string').length;
        return { key, present: true, originalRawValue: rawValue, status: invalidIdCount ? 'unexpected-shape' : 'valid', recordCount: parsed.length, details: { shape: 'array', invalidIdCount } };
      }
      return { key, present: true, originalRawValue: rawValue, status: 'unexpected-shape', recordCount: null, details: { parsedType: Array.isArray(parsed) ? 'array' : parsed === null ? 'null' : typeof parsed } };
    } catch (error) {
      return { key, present: true, originalRawValue: rawValue, status: 'invalid-json', recordCount: null, details: { parseError: safeErrorMessage(error) } };
    }
  }

  async function readBackgroundDatabase(idb) {
    if (!idb || typeof idb.databases !== 'function') {
      throw new Error('浏览器不支持只读检查 IndexedDB 数据库清单；为避免创建或改动数据库，已停止备份。');
    }

    const databases = await idb.databases();
    const knownDatabase = databases.find((database) => database.name === BACKGROUND_DB);
    if (!knownDatabase) {
      return { database: BACKGROUND_DB, present: false, version: null, objectStore: BACKGROUND_STORE, records: [], status: 'missing' };
    }

    const database = await openExistingDatabase(idb);
    try {
      if (!database.objectStoreNames.contains(BACKGROUND_STORE)) {
        throw new Error('数据库中找不到「背景图片」对象仓库。');
      }
      const records = await readAllStoreRecords(database, BACKGROUND_STORE);
      const serializedRecords = await Promise.all(records.keys.map(async (key, index) => ({
        key: serializeDatabaseKey(key),
        value: await serializeBlob(records.values[index])
      })));
      return { database: BACKGROUND_DB, present: true, version: database.version, objectStore: BACKGROUND_STORE, records: serializedRecords, status: 'read' };
    } finally {
      database.close();
    }
  }

  function openExistingDatabase(idb, databaseName = BACKGROUND_DB) {
    return new Promise((resolve, reject) => {
      let upgradeAbort = false;
      let request;
      try {
        request = idb.open(scopedDatabaseName(databaseName));
      } catch (error) {
        reject(error);
        return;
      }
      request.onupgradeneeded = () => {
        upgradeAbort = true;
        try { request.transaction.abort(); } catch (error) { reject(error); }
        reject(new Error('数据库在扫描期间消失；已中止可能创建数据库的升级事务。'));
      };
      request.onsuccess = () => {
        if (upgradeAbort) {
          request.result.close();
          return;
        }
        resolve(request.result);
      };
      request.onerror = () => reject(request.error || new Error('无法打开指定数据库。'));
      request.onblocked = () => reject(new Error('数据库被其他页面锁定，无法安全读取。'));
    });
  }

  function readAllStoreRecords(database, storeName) {
    return new Promise((resolve, reject) => {
      let transaction;
      let keyRequest;
      let valueRequest;
      try {
        transaction = database.transaction(storeName, 'readonly');
        const store = transaction.objectStore(storeName);
        keyRequest = store.getAllKeys();
        valueRequest = store.getAll();
      } catch (error) {
        reject(error);
        return;
      }
      keyRequest.onerror = () => reject(keyRequest.error || new Error('读取对象仓库键失败。'));
      valueRequest.onerror = () => reject(valueRequest.error || new Error('读取对象仓库记录失败。'));
      transaction.oncomplete = () => resolve({ keys: keyRequest.result, values: valueRequest.result });
      transaction.onerror = () => reject(transaction.error || new Error('读取对象仓库事务失败。'));
      transaction.onabort = () => reject(transaction.error || new Error('读取对象仓库事务已中止。'));
    });
  }

  async function serializeBlob(value) {
    if (typeof Blob === 'undefined' || !(value instanceof Blob)) {
      throw new Error('背景图片仓库包含非 Blob/File 值；当前备份格式无法安全序列化该记录。');
    }
    const bytes = new Uint8Array(await value.arrayBuffer());
    const fileLike = typeof File !== 'undefined' && value instanceof File;
    return {
      type: fileLike ? 'File' : 'Blob',
      mimeType: value.type || '',
      fileName: fileLike ? value.name : null,
      lastModified: fileLike ? value.lastModified : null,
      size: value.size,
      encoding: 'base64',
      contentBase64: bytesToBase64(bytes)
    };
  }

  async function serializeStructuredValue(value) {
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
      return { __dailyfitSerializedType: 'blob', value: await serializeBlob(value) };
    }
    if (value instanceof Date) return { __dailyfitSerializedType: 'date', value: value.toISOString() };
    if (value === undefined) return { __dailyfitSerializedType: 'undefined' };
    if (typeof value === 'bigint') return { __dailyfitSerializedType: 'bigint', value: value.toString() };
    if (value instanceof ArrayBuffer) return { __dailyfitSerializedType: 'array-buffer', valueBase64: bytesToBase64(new Uint8Array(value)) };
    if (value instanceof DataView) return { __dailyfitSerializedType: 'data-view', valueBase64: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
    if (ArrayBuffer.isView(value)) {
      return {
        __dailyfitSerializedType: 'typed-array', constructor: value.constructor.name,
        valueBase64: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      };
    }
    if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error('IndexedDB 记录中存在无法写入 JSON 的非有限数字');
      return value;
    }
    if (Array.isArray(value)) return Promise.all(value.map(serializeStructuredValue));
    if (value && typeof value === 'object') {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) throw new Error('IndexedDB 记录含不支持的对象类型：' + (value.constructor?.name || 'unknown'));
      const entries = await Promise.all(Object.entries(value).map(async ([key, child]) => [key, await serializeStructuredValue(child)]));
      return Object.fromEntries(entries);
    }
    throw new Error(`IndexedDB 记录包含无法序列化的 ${typeof value} 值`);
  }

  function validateStructuredValue(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error('IndexedDB 记录包含无效数字');
      return;
    }
    if (Array.isArray(value)) { value.forEach(validateStructuredValue); return; }
    if (!value || typeof value !== 'object') throw new Error('IndexedDB 记录 JSON 值无效');
    const tag = value.__dailyfitSerializedType;
    if (tag === 'blob') { validateSerializedBlob(value.value); return; }
    if (tag === 'undefined') return;
    if (tag === 'bigint') { if (typeof value.value !== 'string' || !/^-?\d+$/.test(value.value)) throw new Error('训练数据 BigInt 值无效'); return; }
    if (tag === 'date') {
      if (typeof value.value !== 'string' || !Number.isFinite(Date.parse(value.value))) throw new Error('训练数据日期序列化值无效');
      return;
    }
    if (tag === 'array-buffer' || tag === 'typed-array' || tag === 'data-view') {
      if (tag === 'typed-array' && typeof value.constructor !== 'string') throw new Error('训练数据 TypedArray 类型缺失');
      if (typeof value.valueBase64 !== 'string') throw new Error('训练数据二进制值缺失');
      decodeBase64(value.valueBase64, '训练数据二进制值');
      return;
    }
    for (const child of Object.values(value)) validateStructuredValue(child);
  }

  function deserializeStructuredValue(value) {
    if (Array.isArray(value)) return value.map(deserializeStructuredValue);
    if (!value || typeof value !== 'object') return value;
    const tag = value.__dailyfitSerializedType;
    if (tag === 'blob') return deserializeBlob(value.value);
    if (tag === 'undefined') return undefined;
    if (tag === 'bigint') return BigInt(value.value);
    if (tag === 'date') return new Date(value.value);
    if (tag === 'array-buffer') return decodeBase64(value.valueBase64, '训练数据二进制值').buffer;
    if (tag === 'data-view') { const bytes = decodeBase64(value.valueBase64, '训练数据二进制值'); return new DataView(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); }
    if (tag === 'typed-array') {
      const bytes = decodeBase64(value.valueBase64, '训练数据二进制值');
      const constructors = { Uint8Array, Uint8ClampedArray, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, ...(typeof BigInt64Array === 'undefined' ? {} : { BigInt64Array }), ...(typeof BigUint64Array === 'undefined' ? {} : { BigUint64Array }) };
      const Constructor = constructors[value.constructor];
      if (!Constructor) throw new Error(`不支持恢复 TypedArray：${value.constructor}`);
      if (bytes.byteLength % Constructor.BYTES_PER_ELEMENT !== 0) throw new Error("训练数据 TypedArray 字节长度无效");
      return new Constructor(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, deserializeStructuredValue(child)]));
  }

  function bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length));
      binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
  }

  function serializeDatabaseKey(key) {
    if (typeof key === 'string') return { type: 'string', value: key };
    if (typeof key === 'number' && Number.isFinite(key)) return { type: 'number', value: key };
    if (key instanceof Date) return { type: 'date', value: key.toISOString() };
    if (Array.isArray(key)) return { type: 'array', value: key.map(serializeDatabaseKey) };
    if (key instanceof ArrayBuffer) return { type: 'binary', valueBase64: bytesToBase64(new Uint8Array(key)) };
    if (ArrayBuffer.isView(key)) return { type: 'binary', valueBase64: bytesToBase64(new Uint8Array(key.buffer, key.byteOffset, key.byteLength)) };
    throw new Error('遇到无法安全序列化的 IndexedDB 主键类型。');
  }

  function downloadBackup(backup, documentObject = document, urlObject = URL) {
    const text = JSON.stringify(backup, null, 2);
    const file = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = urlObject.createObjectURL(file);
    const anchor = documentObject.createElement('a');
    anchor.href = url;
    anchor.download = `DailyFit_Backup_${localDateStamp(new Date(backup.backupTime))}.json`;
    anchor.style.display = 'none';
    documentObject.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => urlObject.revokeObjectURL(url), 1000);
  }

  function fileNameForDate(date = new Date()) {
    return `DailyFit_Backup_${localDateStamp(date)}.json`;
  }

  function parseAndValidateRestore(input) {
    let backup;
    try {
      backup = typeof input === 'string' ? JSON.parse(input) : input;
    } catch (error) {
      throw new Error(`JSON 文件无法解析：${safeErrorMessage(error)}`);
    }
    validateRestoreBackup(backup);
    assertBackupUserScope(backup);
    const localEntries = backup.data.localStorage;
    const checkins = localEntries.find((entry) => entry.key === CHECKIN_KEY);
    const motivation = localEntries.find((entry) => entry.key === MOTIVATION_KEY);
    const favorites = localEntries.find((entry) => entry.key === FAVORITES_KEY);
    const parsedMotivation = motivation.present ? JSON.parse(motivation.originalRawValue) : null;
    const parsedFavorites = favorites.present ? JSON.parse(favorites.originalRawValue) : [];
    const parsedCheckins = checkins.present ? JSON.parse(checkins.originalRawValue) : [];
    const dbManifest = backup.dataManifest.indexedDB;
    const store = backup.data.indexedDB.objectStores[0];
    const additionalEntries = backup.formatVersion >= 2 ? backup.data.additionalIndexedDB : [];
    const additionalManifest = backup.formatVersion >= 2 ? backup.dataManifest.additionalIndexedDB : [];
    const warnings = [...(backup.dataManifest.warnings || [])];
    if (backup.formatVersion === 2) warnings.push({ key: 'compatibility', message: 'V2 备份没有动作资料库，恢复时将保留当前自定义动作和历史映射。' });
    if (backup.formatVersion === 1) warnings.push({ key: 'compatibility', message: '旧版 V1 备份没有训练记录、每日备注和休息日标记；完整恢复会保留当前这三项数据。' });
    else if (!additionalEntries.some((entry) => entry.database === REST_DAYS_DB)) warnings.push({ key: 'compatibility', message: '此 V2 备份早于休息日功能，未包含休息日标记；完整恢复会保留当前休息日数据。' });
    for (const entry of localEntries) {
      if (!entry.present && !warnings.some((warning) => warning && warning.key === entry.key)) warnings.push({ key: entry.key, message: '此项在备份中缺失，完整恢复时会从当前浏览器移除。' });
    }
    if (!dbManifest.present && !warnings.some((warning) => warning && warning.key === `${BACKGROUND_DB}/${BACKGROUND_STORE}`)) warnings.push({ key: `${BACKGROUND_DB}/${BACKGROUND_STORE}`, message: '背景数据库在备份时不存在，完整恢复会清空当前背景仓库中的记录。' });
    if (backup.appVersion !== APP_VERSION) warnings.push({ key: 'appVersion', message: `备份应用版本 ${backup.appVersion} 与当前版本 ${APP_VERSION} 不同。` });
    return {
      backup,
      preview: {
        backupTime: backup.backupTime,
        appVersion: backup.appVersion,
        checkinCount: parsedCheckins.length,
        motivationPresent: motivation.present,
        motivationDate: parsedMotivation?.date || null,
        motivationQuoteId: parsedMotivation?.quoteId || null,
        motivationSwitchCount: parsedMotivation?.switchCount ?? null,
        favoriteCount: parsedFavorites.length,
        backgroundPresent: dbManifest.present,
        backgrounds: store.records.map(({ value }) => ({ fileName: value.fileName, mimeType: value.mimeType, size: value.size })),
        formatVersion: backup.formatVersion,
        userScope: backup.userScope || null,
        trainingRecordCount: additionalEntries.find((entry) => entry.database === TRAINING_DB)?.objectStores[0]?.records.length ?? null,
        dailyNoteCount: additionalEntries.find((entry) => entry.database === NOTES_DB)?.objectStores[0]?.records.length ?? null,
        trainingDatabasePresent: additionalManifest.find((entry) => entry.database === TRAINING_DB)?.present ?? null,
        notesDatabasePresent: additionalManifest.find((entry) => entry.database === NOTES_DB)?.present ?? null,
        restDayCount: additionalEntries.find((entry) => entry.database === REST_DAYS_DB)?.objectStores[0]?.records.length ?? null,
        restDaysDatabasePresent: additionalManifest.find((entry) => entry.database === REST_DAYS_DB)?.present ?? null,
        customExerciseCount: additionalEntries.find((entry) => entry.database === EXERCISE_LIBRARY_DB)?.objectStores.find((store) => store.name === 'customExercises')?.records.length ?? null,
        historyMappingCount: additionalEntries.find((entry) => entry.database === EXERCISE_LIBRARY_DB)?.objectStores.find((store) => store.name === 'historyMappings')?.records.length ?? null,
        exerciseLibraryDatabasePresent: additionalManifest.find((entry) => entry.database === EXERCISE_LIBRARY_DB)?.present ?? null,
        unresolvedExerciseMappings: countUnresolvedExerciseMappings(additionalEntries.find((entry) => entry.database === EXERCISE_LIBRARY_DB)),
        warnings
      }
    };
  }

  function inspectBackupFile(input) {
    let backup;
    try { backup = typeof input === 'string' ? JSON.parse(input) : input; }
    catch (error) {
      return finishBackupInspection({ application: null, formatVersion: null, backupTime: null, userScope: null, complete: null, domains: [], issues: [`JSON 格式错误：${safeErrorMessage(error)}`], invalidRecordCount: 0, status: 'failed', result: 'JSON 格式错误' });
    }
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
      return finishBackupInspection({ application: null, formatVersion: null, backupTime: null, userScope: null, complete: null, domains: [], issues: ['文件内容必须是 JSON 对象。'], invalidRecordCount: 0, status: 'failed', result: '备份结构无效' });
    }
    const report = {
      application: typeof backup.application === 'string' ? backup.application : null,
      formatVersion: Number.isInteger(backup.formatVersion) ? backup.formatVersion : null,
      backupTime: typeof backup.backupTime === 'string' ? backup.backupTime : null,
      userScope: backup.userScope && typeof backup.userScope === 'object' ? backup.userScope : null,
      complete: backup.complete === true,
      domains: [], issues: [], invalidRecordCount: 0, status: 'passed', result: '检查通过'
    };
    if (backup.application !== APP_NAME) {
      report.status = 'failed'; report.result = '不是 DailyFit 备份文件';
      report.issues.push(`应用标识不匹配：${String(backup.application ?? '缺失')}`);
      return finishBackupInspection(report);
    }
    if (![1, 2, 3, 4].includes(backup.formatVersion)) {
      report.status = 'failed'; report.result = '不支持的备份版本';
      report.issues.push(`不支持备份格式版本：${String(backup.formatVersion ?? '缺失')}`);
      return finishBackupInspection(report);
    }
    if (backup.complete !== true) {
      report.status = 'failed'; report.result = '备份未标记为完整';
      report.issues.push('complete 字段不是 true。');
    }
    try { validateRestoreBackup(backup); }
    catch (error) { report.issues.push(`整体结构校验失败：${safeErrorMessage(error)}`); }

    report.domains = buildBackupInspectionDomains(backup);
    report.invalidRecordCount = report.domains.reduce((total, domain) => total + (domain.invalidRecordCount || 0), 0);
    if (report.domains.some((domain) => domain.status === 'failed') && report.status !== 'failed') {
      report.status = 'failed'; report.result = '存在校验失败的数据域';
    }
    if (report.issues.some((issue) => issue.startsWith('整体结构校验失败')) && report.status !== 'failed') {
      report.status = 'failed'; report.result = '备份结构校验失败';
    }
    if (report.status !== 'failed' && report.domains.some((domain) => domain.status === 'warning' || domain.status === 'not-included')) {
      report.status = 'warning'; report.result = '备份可读取，但存在缺失或兼容性提示';
    }
    if (report.status !== 'failed' && Array.isArray(backup.dataManifest?.warnings) && backup.dataManifest.warnings.length) {
      report.status = 'warning'; report.result = '备份可读取，但清单包含警告';
      report.issues.push(...backup.dataManifest.warnings.map((warning) => warning?.message || String(warning)));
    }
    return finishBackupInspection(report);
  }

  function buildBackupInspectionDomains(backup) {
    const domains = [];
    for (const [key, name] of [[CHECKIN_KEY, '每日训练打卡'], [MOTIVATION_KEY, '每日激励状态'], [FAVORITES_KEY, '激励语收藏']]) {
      domains.push(inspectLocalBackupDomain(backup, key, name));
    }
    domains.push(inspectBackgroundBackupDomain(backup));
    for (const definition of ADDITIONAL_DATABASES) {
      const included = backup.formatVersion >= 2;
      domains.push(included
        ? inspectAdditionalBackupDomain(backup, definition)
        : { id: definition.database, name: inspectionNameForDatabase(definition.database), included: false, present: null, recordCount: null, invalidRecordCount: 0, status: 'not-included', details: ['该备份版本尚未包含此数据域。'] });
    }
    if (backup.formatVersion >= 3) {
      domains.push(inspectExerciseLibraryBackupDomain(backup, 'customExercises', '自定义动作'));
      domains.push(inspectExerciseLibraryBackupDomain(backup, 'historyMappings', '历史动作映射'));
    } else {
      domains.push({ id: `${EXERCISE_LIBRARY_DB}/customExercises`, name: '自定义动作', included: false, present: null, recordCount: null, invalidRecordCount: 0, status: 'not-included', details: ['V1/V2 备份格式不包含动作资料库。'] });
      domains.push({ id: `${EXERCISE_LIBRARY_DB}/historyMappings`, name: '历史动作映射', included: false, present: null, recordCount: null, invalidRecordCount: 0, status: 'not-included', details: ['V1/V2 备份格式不包含动作资料库。'] });
    }
    return domains;
  }

  function inspectLocalBackupDomain(backup, key, name) {
    const row = { id: key, name, included: true, present: null, recordCount: null, invalidRecordCount: 0, status: 'valid', details: [] };
    const dataItems = backup.data?.localStorage;
    const manifestItems = backup.dataManifest?.localStorage;
    const entries = Array.isArray(dataItems) ? dataItems.filter((item) => item?.key === key) : [];
    const manifests = Array.isArray(manifestItems) ? manifestItems.filter((item) => item?.key === key) : [];
    if (entries.length !== 1 || manifests.length !== 1) {
      row.status = 'failed'; row.details.push(entries.length === 0 ? '数据域缺失。' : '数据域存在重复条目或清单条目。');
      return row;
    }
    const entry = entries[0], manifest = manifests[0];
    row.present = entry.present === true;
    if (typeof entry.present !== 'boolean' || manifest.present !== entry.present) {
      row.status = 'failed'; row.details.push('数据与清单的存在状态不一致。'); return row;
    }
    if (!entry.present) {
      row.recordCount = 0; row.status = 'warning'; row.details.push('备份中明确记录此数据域缺失。'); return row;
    }
    if (typeof entry.originalRawValue !== 'string') {
      row.status = 'failed'; row.invalidRecordCount = 1; row.details.push('原始数据不是字符串。'); return row;
    }
    let value;
    try { value = JSON.parse(entry.originalRawValue); }
    catch (error) { row.status = 'failed'; row.invalidRecordCount = 1; row.details.push(`JSON 内容损坏：${safeErrorMessage(error)}`); return row; }
    row.recordCount = key === MOTIVATION_KEY ? 1 : Array.isArray(value) ? value.length : null;
    try { validateLocalPayload(key, value); }
    catch (error) {
      row.status = 'failed'; row.details.push(safeErrorMessage(error));
      if (Array.isArray(value)) {
        row.invalidRecordCount = value.filter((record) => { try { validateLocalPayload(key, [record]); return false; } catch (_) { return true; } }).length;
      } else row.invalidRecordCount = 1;
    }
    if (Number.isInteger(manifest.recordCount) && row.recordCount !== null && manifest.recordCount !== row.recordCount) {
      row.status = 'failed'; row.details.push('记录数量与数据清单不一致。');
    }
    return row;
  }

  function inspectBackgroundBackupDomain(backup) {
    const row = { id: `${BACKGROUND_DB}/${BACKGROUND_STORE}`, name: '背景图片', included: true, present: null, recordCount: null, invalidRecordCount: 0, status: 'valid', details: [] };
    const data = backup.data?.indexedDB;
    const manifest = backup.dataManifest?.indexedDB;
    const store = data?.objectStores?.find((item) => item?.name === BACKGROUND_STORE);
    if (!data || !manifest || !store || !Array.isArray(store.records)) {
      row.status = 'failed'; row.details.push('背景数据域或清单缺失。'); return row;
    }
    row.present = manifest.present === true;
    row.recordCount = store.records.length;
    if (data.database !== BACKGROUND_DB || manifest.database !== BACKGROUND_DB || typeof manifest.present !== 'boolean') {
      row.status = 'failed'; row.details.push('数据库名称或存在标记无效。');
    }
    if ((manifest.present && (!Number.isInteger(data.version) || data.version < 1 || !Number.isInteger(manifest.version) || manifest.version < 1))
      || (!manifest.present && (data.version !== null || manifest.version !== null))) {
      row.status = 'failed'; row.details.push('数据库版本信息无效。');
    }
    if (manifest.recordCount !== row.recordCount || !Array.isArray(manifest.records) || manifest.records.length !== row.recordCount) {
      row.status = 'failed'; row.details.push('记录数量与清单不一致。');
    }
    const seen = new Set();
    for (let index = 0; index < store.records.length; index += 1) {
      const record = store.records[index];
      try {
        validateSerializedKey(record?.key);
        const signature = JSON.stringify(record.key);
        if (seen.has(signature)) throw new Error('包含重复主键。');
        seen.add(signature);
        validateSerializedBlob(record?.value);
        const item = manifest.records?.[index];
        if (!item || item.type !== record.value.type || item.fileName !== record.value.fileName || item.mimeType !== record.value.mimeType || item.size !== record.value.size) throw new Error('记录与数据清单不一致。');
      } catch (error) { row.invalidRecordCount += 1; row.status = 'failed'; row.details.push(`第 ${index + 1} 条：${safeErrorMessage(error)}`); }
    }
    if (!row.present && row.recordCount) { row.status = 'failed'; row.details.push('标记为缺失但仍包含记录。'); }
    else if (!row.present && row.status === 'valid') { row.status = 'warning'; row.details.push('备份中未包含背景数据库。'); }
    return row;
  }

  function inspectAdditionalBackupDomain(backup, definition) {
    const row = { id: definition.database, name: inspectionNameForDatabase(definition.database), included: true, present: null, recordCount: null, invalidRecordCount: 0, status: 'valid', details: [] };
    const dataEntries = backup.data?.additionalIndexedDB;
    const manifestEntries = backup.dataManifest?.additionalIndexedDB;
    const entries = Array.isArray(dataEntries) ? dataEntries.filter((entry) => entry?.database === definition.database) : [];
    const manifests = Array.isArray(manifestEntries) ? manifestEntries.filter((entry) => entry?.database === definition.database) : [];
    if (!entries.length && !manifests.length && definition.database === REST_DAYS_DB && backup.formatVersion === 2) {
      row.present = false; row.recordCount = 0; row.status = 'warning'; row.details.push('此早期 V2 备份未包含休息日数据域。'); return row;
    }
    if (entries.length !== 1 || manifests.length !== 1) {
      row.status = 'failed'; row.details.push(entries.length === 0 || manifests.length === 0 ? '数据域或清单缺失。' : '数据域或清单重复。'); return row;
    }
    const entry = entries[0], manifest = manifests[0];
    const store = entry.objectStores?.find((item) => item?.name === definition.objectStore);
    const storeManifest = manifest.objectStore === definition.objectStore ? manifest : null;
    if (!store || !Array.isArray(store.records) || !storeManifest) {
      row.status = 'failed'; row.details.push('对象仓库结构或清单无效。'); return row;
    }
    row.present = entry.present === true;
    row.recordCount = store.records.length;
    if (typeof entry.present !== 'boolean' || manifest.present !== entry.present) { row.status = 'failed'; row.details.push('数据与清单的存在状态不一致。'); }
    if ((entry.present && (!Number.isInteger(entry.version) || entry.version < 1 || !Number.isInteger(manifest.version) || manifest.version < 1))
      || (!entry.present && (entry.version !== null || manifest.version !== null))) { row.status = 'failed'; row.details.push('数据库版本信息无效。'); }
    if (manifest.recordCount !== row.recordCount || !Array.isArray(manifest.records) || manifest.records.length !== row.recordCount) { row.status = 'failed'; row.details.push('记录数量与清单不一致。'); }
    const fullError = validateAdditionalDomainProbe(backup, definition, store.records, manifest.records);
    if (fullError) {
      row.status = 'failed'; row.details.push(safeErrorMessage(fullError));
      for (let index = 0; index < store.records.length; index += 1) {
        const error = validateAdditionalDomainProbe(backup, definition, [store.records[index]], manifest.records?.[index] ? [manifest.records[index]] : []);
        if (error) { row.invalidRecordCount += 1; row.details.push(`第 ${index + 1} 条：${safeErrorMessage(error)}`); }
      }
      if (!row.invalidRecordCount && /duplicate|重复|冲突/i.test(safeErrorMessage(fullError))) row.invalidRecordCount = 1;
    }
    if (!row.present && row.recordCount) { row.status = 'failed'; row.details.push('标记为缺失但仍包含记录。'); }
    else if (!row.present && row.status === 'valid') { row.status = 'warning'; row.details.push('备份中未包含此数据库。'); }
    return row;
  }

  function validateAdditionalDomainProbe(source, definition, records, manifestRecords) {
    try {
      const entries = [];
      const manifests = [];
      for (const item of ADDITIONAL_DATABASES) {
        const target = item.database === definition.database;
        const targetRecords = target ? records : [];
        const targetManifestRecords = target ? manifestRecords : [];
        entries.push({ database: item.database, present: true, version: 1, objectStores: [{ name: item.objectStore, records: targetRecords }] });
        manifests.push({ database: item.database, present: true, version: 1, objectStore: item.objectStore, recordCount: targetRecords.length, records: targetManifestRecords });
      }
      if (source.formatVersion >= 3) {
        entries.push({ database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: [] })) });
        manifests.push({ database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, recordCount: 0, records: [] })) });
      }
      const probe = createBackupValidationProbe(source);
      probe.data.additionalIndexedDB = entries;
      probe.dataManifest.additionalIndexedDB = manifests;
      validateRestoreBackup(probe);
      return null;
    } catch (error) { return error; }
  }

  function inspectExerciseLibraryBackupDomain(backup, storeName, displayName) {
    const row = { id: `${EXERCISE_LIBRARY_DB}/${storeName}`, name: displayName, included: true, present: null, recordCount: null, invalidRecordCount: 0, status: 'valid', details: [] };
    const dataEntries = backup.data?.additionalIndexedDB;
    const manifestEntries = backup.dataManifest?.additionalIndexedDB;
    const entries = Array.isArray(dataEntries) ? dataEntries.filter((entry) => entry?.database === EXERCISE_LIBRARY_DB) : [];
    const manifests = Array.isArray(manifestEntries) ? manifestEntries.filter((entry) => entry?.database === EXERCISE_LIBRARY_DB) : [];
    if (entries.length !== 1 || manifests.length !== 1) { row.status = 'failed'; row.details.push('动作资料库或清单缺失、重复。'); return row; }
    const entry = entries[0], manifest = manifests[0];
    const store = entry.objectStores?.find((item) => item?.name === storeName);
    const storeManifest = manifest.objectStores?.find((item) => item?.name === storeName);
    if (!store || !Array.isArray(store.records) || !storeManifest) { row.status = 'failed'; row.details.push('对象仓库结构或清单无效。'); return row; }
    row.present = entry.present === true;
    row.recordCount = store.records.length;
    if (typeof entry.present !== 'boolean' || manifest.present !== entry.present
      || (entry.present && (!Number.isInteger(entry.version) || entry.version < 1 || !Number.isInteger(manifest.version) || manifest.version < 1))
      || (!entry.present && (entry.version !== null || manifest.version !== null))
      || entry.objectStores.length !== EXERCISE_LIBRARY_STORES.length || manifest.objectStores.length !== EXERCISE_LIBRARY_STORES.length) {
      row.status = 'failed'; row.details.push('动作资料库存在状态、版本或仓库清单无效。');
    }
    if (storeManifest.recordCount !== row.recordCount || !Array.isArray(storeManifest.records) || storeManifest.records.length !== row.recordCount) { row.status = 'failed'; row.details.push('记录数量与清单不一致。'); }
    const fullError = validateExerciseStoreProbe(backup, storeName, store.records, storeManifest.records);
    if (fullError) {
      row.status = 'failed'; row.details.push(safeErrorMessage(fullError));
      for (let index = 0; index < store.records.length; index += 1) {
        const error = validateExerciseStoreProbe(backup, storeName, [store.records[index]], storeManifest.records?.[index] ? [storeManifest.records[index]] : []);
        if (error) { row.invalidRecordCount += 1; row.details.push(`第 ${index + 1} 条：${safeErrorMessage(error)}`); }
      }
      if (!row.invalidRecordCount && /duplicate|重复|conflict|冲突/i.test(safeErrorMessage(fullError))) row.invalidRecordCount = 1;
    }
    if (!entry.present && row.recordCount) { row.status = 'failed'; row.details.push('标记为缺失但仍包含记录。'); }
    else if (!entry.present && row.status === 'valid') { row.status = 'warning'; row.details.push('备份中未包含动作资料库。'); }
    return row;
  }

  function validateExerciseStoreProbe(source, storeName, records, manifestRecords) {
    try {
      const probe = createBackupValidationProbe(source);
      const exerciseEntry = { database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: name === storeName ? records : [] })) };
      const exerciseManifest = { database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, recordCount: name === storeName ? records.length : 0, records: name === storeName ? manifestRecords : [] })) };
      const additional = probe.data.additionalIndexedDB;
      const additionalManifest = probe.dataManifest.additionalIndexedDB;
      const entryIndex = additional.findIndex((item) => item.database === EXERCISE_LIBRARY_DB);
      if (entryIndex < 0) { additional.push(exerciseEntry); additionalManifest.push(exerciseManifest); }
      else { additional[entryIndex] = exerciseEntry; additionalManifest[entryIndex] = exerciseManifest; }
      validateRestoreBackup(probe);
      return null;
    } catch (error) { return error; }
  }

  function createBackupValidationProbe(source) {
    const localValues = {
      [CHECKIN_KEY]: '[]',
      [MOTIVATION_KEY]: JSON.stringify({ date: '', quoteId: '', switchCount: 0, recentIds: [] }),
      [FAVORITES_KEY]: '[]'
    };
    const localStorage = LOCAL_STORAGE_KEYS.map((key) => ({ key, present: true, originalRawValue: localValues[key] }));
    const localManifest = LOCAL_STORAGE_KEYS.map((key) => ({ key, present: true, recordCount: key === MOTIVATION_KEY ? 1 : 0, status: 'valid', details: null }));
    const scope = source.formatVersion === 4 ? (source.userScope && typeof source.userScope === 'object' ? source.userScope : { id: 'inspection', name: '检查用占位用户' }) : source.userScope;
    const additionalIndexedDB = source.formatVersion >= 2 ? ADDITIONAL_DATABASES.map((definition) => ({
      database: definition.database, present: true, version: 1, objectStores: [{ name: definition.objectStore, records: [] }]
    })) : [];
    const additionalManifest = source.formatVersion >= 2 ? ADDITIONAL_DATABASES.map((definition) => ({
      database: definition.database, present: true, version: 1, objectStore: definition.objectStore, recordCount: 0, records: []
    })) : [];
    if (source.formatVersion >= 3) {
      additionalIndexedDB.push({ database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: [] })) });
      additionalManifest.push({ database: EXERCISE_LIBRARY_DB, present: true, version: 1, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, recordCount: 0, records: [] })) });
    }
    return {
      application: APP_NAME,
      formatVersion: source.formatVersion,
      userScope: scope,
      backupTime: typeof source.backupTime === 'string' && Number.isFinite(Date.parse(source.backupTime)) ? source.backupTime : '2000-01-01T00:00:00.000Z',
      appVersion: typeof source.appVersion === 'string' && source.appVersion.trim() ? source.appVersion : APP_VERSION,
      complete: true,
      dataManifest: {
        localStorage: localManifest,
        indexedDB: { database: BACKGROUND_DB, present: true, version: 1, objectStore: BACKGROUND_STORE, recordCount: 0, records: [] },
        additionalIndexedDB: additionalManifest, warnings: []
      },
      data: {
        localStorage,
        indexedDB: { database: BACKGROUND_DB, version: 1, objectStores: [{ name: BACKGROUND_STORE, records: [] }] },
        additionalIndexedDB
      }
    };
  }

  function inspectionNameForDatabase(database) {
    if (database === TRAINING_DB) return '训练记录';
    if (database === NOTES_DB) return '每日备注';
    if (database === REST_DAYS_DB) return '休息日';
    return database;
  }

  function finishBackupInspection(report) {
    report.invalidRecordCount = Number.isInteger(report.invalidRecordCount) ? report.invalidRecordCount : 0;
    return report;
  }

  function validateRestoreBackup(backup) {
    if (!backup || typeof backup !== 'object' || Array.isArray(backup)) throw new Error('备份顶层必须是 JSON 对象。');
    if (backup.application !== APP_NAME) throw new Error(`应用标识不匹配：应为 ${APP_NAME}。`);
    if (![1, 2, 3, 4].includes(backup.formatVersion)) throw new Error(`不支持的备份格式版本：${String(backup.formatVersion)}。`);
    if (backup.formatVersion === 4 && (!backup.userScope || typeof backup.userScope.id !== 'string' || !backup.userScope.id.trim() || typeof backup.userScope.name !== 'string' || !backup.userScope.name.trim())) throw new Error('V4 备份缺少有效的用户范围。');
    if (backup.complete !== true) throw new Error('备份未标记为完整，禁止恢复。');
    if (typeof backup.backupTime !== 'string' || !Number.isFinite(Date.parse(backup.backupTime))) throw new Error('备份时间缺失或无效。');
    if (typeof backup.appVersion !== 'string' || !backup.appVersion.trim()) throw new Error('应用版本缺失或无效。');
    if (!backup.dataManifest || typeof backup.dataManifest !== 'object') throw new Error('缺少 dataManifest 数据清单。');
    if (!backup.data || typeof backup.data !== 'object') throw new Error('缺少 data 数据内容。');
    if (!Array.isArray(backup.data.localStorage)) throw new Error('data.localStorage 必须是数组。');
    const localItems = backup.data.localStorage;
    if (localItems.length !== LOCAL_STORAGE_KEYS.length) throw new Error('本地存储清单不完整，必须包含三个 DailyFit 存储键。');
    const manifestItems = backup.dataManifest.localStorage;
    if (!Array.isArray(manifestItems) || manifestItems.length !== LOCAL_STORAGE_KEYS.length) throw new Error('dataManifest.localStorage 清单不完整。');
    for (const key of LOCAL_STORAGE_KEYS) {
      const matches = localItems.filter((item) => item && item.key === key);
      const manifestMatches = manifestItems.filter((item) => item && item.key === key);
      if (matches.length !== 1 || manifestMatches.length !== 1) throw new Error(`本地存储清单缺少或重复：${key}。`);
      const entry = matches[0];
      if (typeof entry.present !== 'boolean') throw new Error(`${key} 的 present 标记无效。`);
      if (!entry.present) {
        if (entry.originalRawValue !== null) throw new Error(`${key} 缺失时 originalRawValue 必须为 null。`);
      } else {
        if (typeof entry.originalRawValue !== 'string') throw new Error(`${key} 的原始值必须是字符串。`);
        let parsed;
        try { parsed = JSON.parse(entry.originalRawValue); } catch (error) { throw new Error(`${key} JSON 损坏：${safeErrorMessage(error)}`); }
        validateLocalPayload(key, parsed);
      }
      if (manifestMatches[0].present !== entry.present) throw new Error(`${key} 的数据清单与数据内容不一致。`);
    }
    const idb = backup.data.indexedDB;
    const idbManifest = backup.dataManifest.indexedDB;
    if (!idb || typeof idb !== 'object' || idb.database !== BACKGROUND_DB || !Array.isArray(idb.objectStores)) throw new Error('IndexedDB 备份结构无效或数据库名称不匹配。');
    if (!idbManifest || idbManifest.database !== BACKGROUND_DB || typeof idbManifest.present !== 'boolean' || idbManifest.objectStore !== BACKGROUND_STORE) throw new Error('IndexedDB 数据清单无效。');
    if (idb.version !== null && (!Number.isInteger(idb.version) || idb.version < 1)) throw new Error('IndexedDB 版本字段无效。');
    if (idb.objectStores.length !== 1 || idb.objectStores[0]?.name !== BACKGROUND_STORE || !Array.isArray(idb.objectStores[0].records)) throw new Error('背景图片仓库结构无效。');
    const records = idb.objectStores[0].records;
    if (!idbManifest.present && records.length) throw new Error('备份标记背景数据库不存在，但仍包含图片记录。');
    if (idbManifest.recordCount !== records.length || !Array.isArray(idbManifest.records) || idbManifest.records.length !== records.length) throw new Error('背景图片数据清单数量与实际记录不一致。');
    const seenKeys = new Set();
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      validateSerializedKey(record?.key);
      const keySignature = JSON.stringify(record.key);
      if (seenKeys.has(keySignature)) throw new Error('背景图片备份包含重复主键。');
      seenKeys.add(keySignature);
      validateSerializedBlob(record?.value);
      const manifestRecord = idbManifest.records[index];
      if (!manifestRecord || manifestRecord.type !== record.value.type || manifestRecord.fileName !== record.value.fileName || manifestRecord.mimeType !== record.value.mimeType || manifestRecord.size !== record.value.size) throw new Error(`背景图片第 ${index + 1} 条记录与数据清单不一致。`);
    }
    if (backup.formatVersion === 2) validateAdditionalIndexedDB(backup, false);
    if (backup.formatVersion >= 3) { validateAdditionalIndexedDB(backup, true); validateExerciseLibraryBackup(backup); }
  }

  function validateAdditionalIndexedDB(backup, v3 = false) {
    const dataEntries = backup.data.additionalIndexedDB;
    const manifestEntries = backup.dataManifest.additionalIndexedDB;
    const maxEntries = ADDITIONAL_DATABASES.length + (v3 ? 1 : 0);
    if (Array.isArray(dataEntries) && Array.isArray(manifestEntries) && (dataEntries.length < 2 || dataEntries.length > maxEntries || manifestEntries.length !== dataEntries.length)) throw new Error("backup contains unknown or duplicate database entries");
    if (!Array.isArray(dataEntries) || !Array.isArray(manifestEntries)) throw new Error("V2 备份缺少训练或每日备注数据库清单");
    for (const definition of ADDITIONAL_DATABASES) {
      const entries = dataEntries.filter((entry) => entry && entry.database === definition.database);
      const manifests = manifestEntries.filter((entry) => entry && entry.database === definition.database);
      if (definition.database === REST_DAYS_DB && entries.length === 0 && manifests.length === 0) continue;
      if (entries.length !== 1 || manifests.length !== 1) throw new Error("V2 备份缺少或重复数据库：" + definition.database);
      const entry = entries[0], manifest = manifests[0];
      if (typeof entry.present !== "boolean" || manifest.present !== entry.present || manifest.objectStore !== definition.objectStore) throw new Error(definition.database + " 清单不一致");
      if ((entry.present && (!Number.isInteger(entry.version) || entry.version < 1)) || (!entry.present && entry.version !== null)) throw new Error(definition.database + " 版本无效");
      if (!Array.isArray(entry.objectStores) || entry.objectStores.length !== 1 || entry.objectStores[0].name !== definition.objectStore || !Array.isArray(entry.objectStores[0].records)) throw new Error(definition.database + "/" + definition.objectStore + " 仓库结构无效");
      const records = entry.objectStores[0].records;
      if (!entry.present && records.length) throw new Error(definition.database + " 标记缺失但仍包含记录");
      if (manifest.recordCount !== records.length || !Array.isArray(manifest.records) || manifest.records.length !== records.length) throw new Error(definition.database + " 清单数量与数据不一致");
      const keys = new Set();
      const restDates = new Set();
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index];
        validateSerializedKey(record && record.key);
        const signature = JSON.stringify(record.key);
        if (keys.has(signature)) throw new Error(definition.database + " 包含重复主键");
        keys.add(signature);
        validateStructuredValue(record.value);
        const decoded = deserializeStructuredValue(record.value);
        if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error(definition.database + " 记录必须是对象");
        if (definition.database === TRAINING_DB) {
          const timestampsValid = validISODateTime(decoded.createdAt) && validISODateTime(decoded.updatedAt);
          if (typeof decoded.id !== "string" || !decoded.id.trim() || decoded.id !== deserializeDatabaseKey(record.key) || !isValidLocalDateString(decoded.localDate) || typeof decoded.name !== "string" || !timestampsValid || (decoded.note !== undefined && typeof decoded.note !== "string") || !Array.isArray(decoded.exercises)) throw new Error("训练记录结构无效");
          const model = globalThis.DailyFitTrainingRecords;
          if (model && typeof model.validateSession === "function") { const result = model.validateSession(decoded); if (!result.valid) throw new Error("训练记录模型校验失败：" + result.errors.join("；")); }
        } else if (definition.database === NOTES_DB) {
          if (typeof decoded.id !== "string" || !decoded.id.trim() || decoded.id !== deserializeDatabaseKey(record.key) || !isValidLocalDateString(decoded.localDate) || typeof decoded.note !== "string" || !decoded.note.trim() || !validISODateTime(decoded.createdAt) || !validISODateTime(decoded.updatedAt)) throw new Error("每日备注结构无效");
        } else {
          if (typeof decoded.id !== "string" || !decoded.id.trim() || decoded.id !== deserializeDatabaseKey(record.key) || !isValidLocalDateString(decoded.localDate) || !validISODateTime(decoded.createdAt)) throw new Error("休息日标记结构无效");
          if (restDates.has(decoded.localDate)) throw new Error("休息日备份包含重复日期");
          restDates.add(decoded.localDate);
        }
        const manifestRecord = manifest.records[index];
        if (!manifestRecord || (manifestRecord.key && JSON.stringify(manifestRecord.key) !== signature)) throw new Error(definition.database + " 记录清单键不匹配");
      }
    }
  }

  function validateExerciseLibraryBackup(backup) {
    const dataEntries = backup.data.additionalIndexedDB.filter((entry) => entry?.database === EXERCISE_LIBRARY_DB);
    const manifests = backup.dataManifest.additionalIndexedDB.filter((entry) => entry?.database === EXERCISE_LIBRARY_DB);
    if (dataEntries.length !== 1 || manifests.length !== 1) throw new Error('V3 backup must include the exercise library database');
    const entry = dataEntries[0], manifest = manifests[0];
    if (typeof entry.present !== 'boolean' || entry.present !== manifest.present || (entry.present ? !Number.isInteger(entry.version) || entry.version < 1 : entry.version !== null)) throw new Error('exercise library database presence/version mismatch');
    if (!Array.isArray(entry.objectStores) || entry.objectStores.length !== 2 || !Array.isArray(manifest.objectStores) || manifest.objectStores.length !== 2) throw new Error('exercise library must contain both stores');
    const confirmedSources = new Map();
    const customIds = new Set();
    for (const name of EXERCISE_LIBRARY_STORES) {
      const stores = entry.objectStores.filter((store) => store?.name === name), storeManifests = manifest.objectStores.filter((store) => store?.name === name);
      if (stores.length !== 1 || storeManifests.length !== 1 || !Array.isArray(stores[0].records) || !Array.isArray(storeManifests[0].records)) throw new Error(`invalid exercise library store: ${name}`);
      const records = stores[0].records, storeManifest = storeManifests[0];
      if (!entry.present && records.length) throw new Error('missing exercise library database cannot contain records');
      if (storeManifest.recordCount !== records.length || storeManifest.records.length !== records.length) throw new Error(`${name} manifest count mismatch`);
      const seen = new Set();
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index]; validateSerializedKey(record?.key); validateStructuredValue(record?.value);
        const key = deserializeDatabaseKey(record.key), signature = JSON.stringify(record.key);
        if (seen.has(signature)) throw new Error(`${name} contains duplicate keys`); seen.add(signature);
        const value = deserializeStructuredValue(record.value);
        if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.id !== 'string' || value.id !== key) throw new Error(`${name} record id must match its key`);
        if (name === 'customExercises') {
          const catalog = EXERCISE_CATALOG || globalThis.DailyFitExerciseCatalog;
          if (value.isCustom !== true || !catalog || typeof catalog.validateExerciseDefinition !== 'function') throw new Error('invalid custom exercise or missing catalog validator');
          if (catalog.getExerciseById(value.id)) throw new Error('custom exercise ID collides with preset catalog');
          const validation = catalog.validateExerciseDefinition(value);
          if (!validation.valid) throw new Error('invalid custom exercise: ' + validation.errors.join('; '));
          customIds.add(value.id);
        } else {
          validateHistoryMappingBackup(value);
          if (value.status === 'confirmed') {
            const signature = JSON.stringify([value.sourceNameSnapshot.trim().normalize('NFKC').toLocaleLowerCase(), value.sourceMode, value.sourceBodyPart]);
            if (confirmedSources.has(signature) && confirmedSources.get(signature) !== value.exerciseDefinitionId) throw new Error('conflicting confirmed history mappings');
            confirmedSources.set(signature, value.exerciseDefinitionId);
          }
        }
        const manifestRecord = storeManifest.records[index];
        if (!manifestRecord || (manifestRecord.key && JSON.stringify(manifestRecord.key) !== signature)) throw new Error(`${name} manifest key mismatch`);
      }
    }
    // References are intentionally allowed to dangle after restore and are reported in preview.
  }

  function validateHistoryMappingBackup(value) {
    if (typeof value.sourceNameSnapshot !== 'string' || !value.sourceNameSnapshot.trim() || !['bodyweight', 'weighted', 'assisted'].includes(value.sourceMode) || (value.sourceBodyPart !== null && value.sourceBodyPart !== undefined && typeof value.sourceBodyPart !== 'string') || !['pending', 'confirmed', 'excluded'].includes(value.status) || (value.exerciseDefinitionId !== null && value.exerciseDefinitionId !== undefined && typeof value.exerciseDefinitionId !== 'string') || typeof value.reviewNote !== 'string' || !validISODateTime(value.createdAt) || !validISODateTime(value.updatedAt) || Date.parse(value.updatedAt) < Date.parse(value.createdAt)) throw new Error('invalid history mapping record');
    if (value.status === 'confirmed' && !value.exerciseDefinitionId) throw new Error('confirmed mapping needs an exercise ID');
  }

  function countUnresolvedExerciseMappings(entry) {
    if (!entry) return null;
    const customIds = new Set((entry.objectStores.find((store) => store.name === 'customExercises')?.records || []).map((record) => record.value?.id));
    const catalog = EXERCISE_CATALOG || globalThis.DailyFitExerciseCatalog;
    return (entry.objectStores.find((store) => store.name === 'historyMappings')?.records || []).filter((record) => {
      const mapping = record.value;
      if (mapping?.status !== 'confirmed' || !mapping.exerciseDefinitionId) return false;
      return !customIds.has(mapping.exerciseDefinitionId) && !(catalog && catalog.getExerciseById(mapping.exerciseDefinitionId));
    }).length;
  }

  function countUnresolvedExerciseTargets(mappings, customExercises) {
    const customIds = new Set(customExercises.map((exercise) => exercise.id));
    const catalog = EXERCISE_CATALOG || globalThis.DailyFitExerciseCatalog;
    return mappings.filter((mapping) => mapping?.status === 'confirmed' && mapping.exerciseDefinitionId
      && !customIds.has(mapping.exerciseDefinitionId) && !(catalog && catalog.getExerciseById(mapping.exerciseDefinitionId))).length;
  }

  function isValidLocalDateString(value) {
    if (typeof value !== "string") return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value); if (!match) return false;
    const year=Number(match[1]), month=Number(match[2]), day=Number(match[3]);
    const leap=year%4===0&&(year%100!==0||year%400===0);
    const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
    return month>=1&&month<=12&&day>=1&&day<=days[month-1];
  }
  function validISODateTime(value) { return typeof value === "string" && Number.isFinite(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value); }
  function validateLocalPayload(key, value) {
    if (key === CHECKIN_KEY) {
      if (!Array.isArray(value)) throw new Error(`${key} 必须是打卡记录数组。`);
      for (let index = 0; index < value.length; index += 1) {
        const item = value[index];
        if (!item || typeof item.date !== 'string' || !['completed', 'rest'].includes(item.status) || typeof item.note !== 'string') throw new Error(`${key} 第 ${index + 1} 条记录字段无效。`);
      }
      return;
    }
    if (key === MOTIVATION_KEY) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.date !== 'string' || typeof value.quoteId !== 'string' || !Number.isInteger(value.switchCount) || value.switchCount < 0 || value.switchCount > 3 || !Array.isArray(value.recentIds) || value.recentIds.some((id) => typeof id !== 'string')) throw new Error(`${key} 激励状态结构无效。`);
      return;
    }
    if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) throw new Error(`${key} 必须是激励语 ID 数组。`);
  }

  function validateSerializedKey(key) {
    if (!key || typeof key !== 'object') throw new Error('背景图片记录缺少可恢复的主键。');
    if (key.type === 'string' && typeof key.value === 'string') return;
    if (key.type === 'number' && Number.isFinite(key.value)) return;
    if (key.type === 'date' && typeof key.value === 'string' && Number.isFinite(Date.parse(key.value))) return;
    if (key.type === 'array' && Array.isArray(key.value)) { key.value.forEach(validateSerializedKey); return; }
    if (key.type === 'binary' && typeof key.valueBase64 === 'string') { decodeBase64(key.valueBase64, 'IndexedDB 主键'); return; }
    throw new Error('背景图片记录包含不支持或损坏的主键格式。');
  }

  function validateSerializedBlob(value) {
    if (!value || !['Blob', 'File'].includes(value.type) || typeof value.mimeType !== 'string' || !Number.isInteger(value.size) || value.size < 0 || value.encoding !== 'base64' || typeof value.contentBase64 !== 'string') throw new Error('背景图片记录的 Blob/File 元信息无效。');
    if (value.type === 'File' && (typeof value.fileName !== 'string' || !Number.isFinite(value.lastModified) || value.lastModified < 0)) throw new Error('背景图片 File 缺少有效文件名或修改时间。');
    if (value.type === 'Blob' && (value.fileName !== null || value.lastModified !== null)) throw new Error('Blob 记录不应包含 File 专属元信息。');
    const bytes = decodeBase64(value.contentBase64, '背景图片');
    if (bytes.byteLength !== value.size) throw new Error(`背景图片字节数不匹配：清单为 ${value.size}，解码后为 ${bytes.byteLength}。`);
  }

  function decodeBase64(value, label) {
    if (value.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error(`${label} Base64 格式无效。`);
    try {
      const binary = atob(value);
      return Uint8Array.from(binary, (character) => character.charCodeAt(0));
    } catch (error) {
      throw new Error(`${label} Base64 无法解码：${safeErrorMessage(error)}`);
    }
  }

  async function restoreBackup(backupOrText, options = {}) {
    await waitForUserScope();
    const parsed = parseAndValidateRestore(backupOrText);
    const backup = parsed.backup;
    assertBackupUserScope(backup);
    const storage = options.storage || globalThis.localStorage;
    const idb = options.indexedDB || globalThis.indexedDB;
    if (!storage || !idb) throw new Error("恢复前无法访问 DailyFit 本地存储");
    const beforeLocal = new Map();
    for (const key of LOCAL_STORAGE_KEYS) {
      try { beforeLocal.set(key, storage.getItem(scopedStorageKey(key))); }
      catch (error) { throw new Error("恢复前快照读取失败（" + key + "）：" + safeErrorMessage(error) + "；未写入数据"); }
    }
    let beforeDatabases;
    try { beforeDatabases = await readAllRawDatabases(idb); }
    catch (error) { throw new Error("恢复前数据库快照读取失败：" + safeErrorMessage(error) + "；未写入数据"); }
    const targetDatabases = [{ definition: { database: BACKGROUND_DB, objectStore: BACKGROUND_STORE }, present: backup.dataManifest.indexedDB.present, records: backup.data.indexedDB.objectStores[0].records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeBlob(record.value) })) }];
    if (backup.formatVersion >= 2) {
      for (const definition of ADDITIONAL_DATABASES) {
        const entry = backup.data.additionalIndexedDB.find((item) => item.database === definition.database);
        if (!entry) continue; // Existing V2 files predate rest-day markers; preserve the current domain.
        targetDatabases.push({ definition, present: entry.present, records: entry.objectStores[0].records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value) })) });
      }
    }
    if (backup.formatVersion >= 3) {
      const entry = backup.data.additionalIndexedDB.find((item) => item.database === EXERCISE_LIBRARY_DB);
      targetDatabases.push({ definition: EXERCISE_LIBRARY_DEFINITION, present: entry.present, objectStores: entry.objectStores.map((store) => ({ name: store.name, records: store.records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value) })) })) });
    }
    const currentByName = new Map(beforeDatabases.map((item) => [item.definition.database, item.snapshot]));
    const writtenDatabases = [];
    const touchedLocal = [];
    try {
      for (const target of targetDatabases) {
        const current = currentByName.get(target.definition.database);
        if (target.present && !current.present) {
          await ensureDatabaseForRestore(idb, target.definition.database);
          writtenDatabases.push(target.definition);
        }
        if (target.definition.database === EXERCISE_LIBRARY_DB) {
          if (!current.present && !target.present) continue;
          await replaceDatabaseObjectStores(idb, EXERCISE_LIBRARY_DB, target.present ? target.objectStores : EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: [] })));
        } else if (!current.present && !target.present) continue;
        if (target.definition.database !== EXERCISE_LIBRARY_DB) await replaceDatabaseRecords(idb, target.definition.database, target.definition.objectStore, target.present ? target.records : []);
        if (!writtenDatabases.includes(target.definition)) writtenDatabases.push(target.definition);
      }
      for (const key of LOCAL_STORAGE_KEYS) {
        const item = backup.data.localStorage.find((entry) => entry.key === key);
        touchedLocal.push(key);
        if (item.present) storage.setItem(scopedStorageKey(key), item.originalRawValue); else storage.removeItem(scopedStorageKey(key));
      }
      return { success: true, rollbackComplete: null, restored: {
        checkinCount: parsed.preview.checkinCount, motivationPresent: parsed.preview.motivationPresent, favoriteCount: parsed.preview.favoriteCount,
        backgroundCount: parsed.preview.backgrounds.length, backgroundDatabasePresent: parsed.preview.backgroundPresent,
        trainingRecordCount: parsed.preview.trainingRecordCount, dailyNoteCount: parsed.preview.dailyNoteCount, restDayCount: parsed.preview.restDayCount, customExerciseCount: parsed.preview.customExerciseCount, historyMappingCount: parsed.preview.historyMappingCount, unresolvedExerciseMappings: parsed.preview.unresolvedExerciseMappings, formatVersion: backup.formatVersion
      } };
    } catch (error) {
      const rollbackErrors = [];
      for (const key of touchedLocal.reverse()) {
        try { const raw = beforeLocal.get(key); if (raw === null) storage.removeItem(scopedStorageKey(key)); else storage.setItem(scopedStorageKey(key), raw); }
        catch (rollbackError) { rollbackErrors.push("localStorage " + key + ": " + safeErrorMessage(rollbackError)); }
      }
      for (const definition of writtenDatabases.reverse()) {
        try {
          const previous = currentByName.get(definition.database);
          if (!previous.present) await deleteDatabase(idb, definition.database);
          else if (definition.database === EXERCISE_LIBRARY_DB) await replaceDatabaseObjectStores(idb, definition.database, previous.objectStores);
          else await replaceDatabaseRecords(idb, definition.database, definition.objectStore, previous.records);
        }
        catch (rollbackError) { rollbackErrors.push("IndexedDB " + definition.database + "/" + definition.objectStore + ": " + safeErrorMessage(rollbackError)); }
      }
      return { success: false, rollbackComplete: rollbackErrors.length === 0, error: safeErrorMessage(error), rollbackErrors };
    }
  }
  async function readRawBackgroundDatabase(idb) { return readRawDatabase(idb, BACKGROUND_DB, BACKGROUND_STORE); }

  async function readRawMultiStoreDatabase(idb, databaseName, storeNames) {
    if (!idb || typeof idb.databases !== "function") throw new Error("IndexedDB database inventory unavailable");
    const known = (await idb.databases()).find((item) => item.name === scopedDatabaseName(databaseName));
    if (!known) return { database: databaseName, present: false, version: null, objectStores: storeNames.map((name) => ({ name, records: [] })), records: [] };
    const database = await openExistingDatabase(idb, databaseName);
    try {
      const objectStores = [];
      for (const name of storeNames) {
        if (!database.objectStoreNames.contains(name)) throw new Error(databaseName + " missing " + name);
        const result = await readAllStoreRecords(database, name);
        objectStores.push({ name, records: result.keys.map((key, index) => ({ key, value: result.values[index] })) });
      }
      return { database: databaseName, present: true, version: database.version, objectStores, records: objectStores.flatMap((store) => store.records) };
    } finally { database.close(); }
  }

  async function readRawDatabase(idb, databaseName, objectStoreName) {
    if (!idb || typeof idb.databases !== "function") throw new Error("IndexedDB 数据库清单不可用");
    const known = (await idb.databases()).find((database) => database.name === scopedDatabaseName(databaseName));
    if (!known) return { database: databaseName, objectStore: objectStoreName, present: false, version: null, records: [] };
    const database = await openExistingDatabase(idb, databaseName);
    try {
      if (!database.objectStoreNames.contains(objectStoreName)) throw new Error(databaseName + " 缺少仓库 " + objectStoreName);
      const result = await readAllStoreRecords(database, objectStoreName);
      return { database: databaseName, objectStore: objectStoreName, present: true, version: database.version, records: result.keys.map((key, index) => ({ key, value: result.values[index] })) };
    } finally { database.close(); }
  }

  function ensureRestDaysDatabase(idb) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = idb.open(scopedDatabaseName(REST_DAYS_DB), 1); }
      catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          const store = database.objectStoreNames.contains(REST_DAYS_STORE)
            ? request.transaction.objectStore(REST_DAYS_STORE)
            : database.createObjectStore(REST_DAYS_STORE, { keyPath: 'id' });
          if (!store.indexNames.contains('localDate')) store.createIndex('localDate', 'localDate', { unique: true });
        } catch (error) { try { request.transaction.abort(); } catch (_) {} reject(error); }
      };
      request.onerror = () => reject(request.error || new Error('无法创建休息日数据库。'));
      request.onblocked = () => reject(new Error('创建休息日数据库被其他页面阻塞。'));
      request.onsuccess = () => {
        const database = request.result;
        const valid = database.objectStoreNames.contains(REST_DAYS_STORE);
        database.close();
        if (!valid) reject(new Error('休息日数据库缺少 restDays 仓库。'));
        else resolve();
      };
    });
  }

  function deleteDatabase(idb, databaseName) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = idb.deleteDatabase(scopedDatabaseName(databaseName)); }
      catch (error) { reject(error); return; }
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error || new Error('无法回滚刚创建的休息日数据库。'));
      request.onblocked = () => reject(new Error('回滚休息日数据库时被其他页面阻塞。'));
    });
  }

  function ensureDatabaseForRestore(idb, databaseName) {
    const schema = {
      [BACKGROUND_DB]: [{ name: BACKGROUND_STORE, keyPath: null, indexes: [] }],
      [TRAINING_DB]: [{ name: TRAINING_STORE, keyPath: 'id', indexes: [['localDate', 'localDate', false], ['updatedAt', 'updatedAt', false], ['startedAt', 'startedAt', false]] }],
      [NOTES_DB]: [{ name: NOTES_STORE, keyPath: 'id', indexes: [['localDate', 'localDate', true], ['updatedAt', 'updatedAt', false]] }],
      [REST_DAYS_DB]: [{ name: REST_DAYS_STORE, keyPath: 'id', indexes: [['localDate', 'localDate', true]] }],
      [EXERCISE_LIBRARY_DB]: [
        { name: 'customExercises', keyPath: 'id', indexes: [['name', 'name', false], ['isActive', 'isActive', false]] },
        { name: 'historyMappings', keyPath: 'id', indexes: [['sourceNameSnapshot', 'sourceNameSnapshot', false], ['sourceMode', 'sourceMode', false], ['exerciseDefinitionId', 'exerciseDefinitionId', false]] }
      ]
    }[databaseName];
    if (!schema) return Promise.reject(new Error(`不支持创建用户数据库：${databaseName}`));
    return new Promise((resolve, reject) => {
      let request;
      try { request = idb.open(scopedDatabaseName(databaseName), 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          for (const definition of schema) {
            const store = database.objectStoreNames.contains(definition.name) ? request.transaction.objectStore(definition.name) : database.createObjectStore(definition.name, definition.keyPath ? { keyPath: definition.keyPath } : undefined);
            for (const [name, field, unique] of definition.indexes) if (!store.indexNames.contains(name)) store.createIndex(name, field, { unique });
          }
        } catch (error) { try { request.transaction.abort(); } catch (_) {} reject(error); }
      };
      request.onerror = () => reject(request.error || new Error(`无法创建用户数据库：${databaseName}`));
      request.onblocked = () => reject(new Error(`创建用户数据库被阻塞：${databaseName}`));
      request.onsuccess = () => { const database = request.result; database.close(); resolve(); };
    });
  }

  async function readAllRawDatabases(idb) {
    const output = [{ definition: { database: BACKGROUND_DB, objectStore: BACKGROUND_STORE }, snapshot: await readRawDatabase(idb, BACKGROUND_DB, BACKGROUND_STORE) }];
    for (const definition of ADDITIONAL_DATABASES) output.push({ definition, snapshot: await readRawDatabase(idb, definition.database, definition.objectStore) });
    output.push({ definition: EXERCISE_LIBRARY_DEFINITION, snapshot: await readRawMultiStoreDatabase(idb, EXERCISE_LIBRARY_DB, EXERCISE_LIBRARY_STORES) });
    return output;
  }

  function ensureExerciseLibraryDatabase(idb) {
    return new Promise((resolve, reject) => {
      let request; try { request = idb.open(scopedDatabaseName(EXERCISE_LIBRARY_DB), 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        try {
          const db = request.result;
          const custom = db.objectStoreNames.contains('customExercises') ? request.transaction.objectStore('customExercises') : db.createObjectStore('customExercises', { keyPath: 'id' });
          const mappings = db.objectStoreNames.contains('historyMappings') ? request.transaction.objectStore('historyMappings') : db.createObjectStore('historyMappings', { keyPath: 'id' });
          for (const [name, field] of [['name', 'name'], ['isActive', 'isActive']]) if (!custom.indexNames.contains(name)) custom.createIndex(name, field, { unique: false });
          for (const [name, field] of [['sourceNameSnapshot', 'sourceNameSnapshot'], ['sourceMode', 'sourceMode'], ['exerciseDefinitionId', 'exerciseDefinitionId']]) if (!mappings.indexNames.contains(name)) mappings.createIndex(name, field, { unique: false });
        }
        catch (error) { try { request.transaction.abort(); } catch (_) {} reject(error); }
      };
      request.onerror = () => reject(request.error || new Error('Unable to create exercise library database'));
      request.onblocked = () => reject(new Error('Exercise library database creation is blocked'));
      request.onsuccess = () => { const db = request.result; const ok = EXERCISE_LIBRARY_STORES.every((name) => db.objectStoreNames.contains(name)); db.close(); ok ? resolve() : reject(new Error('Exercise library stores missing')); };
    });
  }

  async function replaceDatabaseObjectStores(idb, databaseName, stores) {
    return new Promise((resolve, reject) => {
      let request, opening = true; try { request = idb.open(scopedDatabaseName(databaseName)); } catch (error) { reject(error); return; }
      request.onerror = () => { if (opening) { opening = false; reject(request.error || new Error('Database open failed: ' + databaseName)); } };
      request.onblocked = () => { if (opening) { opening = false; reject(new Error('Database open was blocked: ' + databaseName)); } };
      request.onupgradeneeded = () => { opening = false; try { request.transaction.abort(); } catch (_) {} reject(new Error('Restore cannot upgrade database: ' + databaseName)); };
      request.onsuccess = () => {
        if (!opening) { request.result.close(); return; } opening = false; const db = request.result; let tx;
        try {
          const names = stores.map((store) => store.name);
          if (names.some((name) => !db.objectStoreNames.contains(name))) throw new Error('Missing object store in ' + databaseName);
          tx = db.transaction(names, 'readwrite');
          for (const item of stores) { const store = tx.objectStore(item.name); store.clear(); for (const record of item.records) store.put(record.value); }
        } catch (error) { try { tx?.abort(); } catch (_) {} db.close(); reject(error); return; }
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = tx.onabort = () => { const error = tx.error || new Error('Restore transaction failed: ' + databaseName); db.close(); reject(error); };
      };
    });
  }

  async function replaceDatabaseRecords(idb, databaseName, objectStoreName, records) {
    return new Promise((resolve, reject) => {
      let request;
      let opening = true;
      try { request = idb.open(scopedDatabaseName(databaseName)); } catch (error) { reject(error); return; }
      request.onerror = () => { if (!opening) return; opening = false; reject(request.error || new Error("Database open failed: " + databaseName)); };
      request.onblocked = () => { if (!opening) return; opening = false; reject(new Error("Database open was blocked: " + databaseName)); };
      request.onupgradeneeded = () => { opening = false; try { request.transaction.abort(); } catch (_) {} reject(new Error("Restore cannot create or upgrade database: " + databaseName)); };
      request.onsuccess = () => { if (!opening) { request.result.close(); return; } opening = false;
        const database = request.result;
        let transaction;
        try {
          if (!database.objectStoreNames.contains(objectStoreName)) throw new Error(databaseName + " 缺少仓库 " + objectStoreName);
          transaction = database.transaction(objectStoreName, "readwrite");
          const store = transaction.objectStore(objectStoreName);
          store.clear();
          for (const record of records) {
            const value = record.value;
            if (store.keyPath !== null && store.keyPath !== undefined) store.put(value);
            else store.put(value, record.key);
          }
        } catch (error) { try { transaction?.abort(); } catch (_) {} database.close(); reject(error); return; }
        transaction.oncomplete = () => { database.close(); resolve(); };
        transaction.onerror = () => { database.close(); reject(transaction.error || new Error("数据库写入失败：" + databaseName)); };
        transaction.onabort = () => { database.close(); reject(transaction.error || new Error("数据库事务已回滚：" + databaseName)); };
      };
    });
  }
  async function readMergeCurrentSnapshot(options = {}) {
    await waitForUserScope();
    const storage = options.storage || globalThis.localStorage;
    const idb = options.indexedDB || globalThis.indexedDB;
    if (!storage || !idb) throw new Error("无法读取 DailyFit 当前存储，合并预览已停止");
    const local = {};
    for (const key of LOCAL_STORAGE_KEYS) {
      let raw;
      try { raw = storage.getItem(scopedStorageKey(key)); } catch (error) { throw new Error("读取当前数据失败（" + key + "）：" + safeErrorMessage(error)); }
      if (raw === null) { local[key] = { present: false, raw: null, value: key === CHECKIN_KEY || key === FAVORITES_KEY ? [] : null }; continue; }
      let value;
      try { value = JSON.parse(raw); } catch (error) { throw new Error("当前 JSON 损坏（" + key + "），停止合并以保护原数据：" + safeErrorMessage(error)); }
      try { validateLocalPayload(key, value); } catch (error) { throw new Error("当前数据结构异常（" + key + "），停止合并以保护原数据：" + safeErrorMessage(error)); }
      local[key] = { present: true, raw, value };
    }
    const allDatabases = await readAllRawDatabases(idb);
    const currentRestDays = allDatabases.find((item) => item.definition.database === REST_DAYS_DB)?.snapshot;
    if (currentRestDays?.present) validateCurrentRestDays(currentRestDays.records);
    const database = allDatabases[0].snapshot;
    const additionalDatabases = allDatabases.slice(1).map((entry) => ({ definition: entry.definition, snapshot: entry.snapshot }));
    const signature = await mergeSnapshotSignature(local, allDatabases);
    return { local, database, additionalDatabases, allDatabases, signature };
  }

  function validateCurrentRestDays(records) {
    const dates = new Set();
    for (const { key, value } of records) {
      if (!value || typeof value.id !== 'string' || !value.id.trim() || value.id !== key || !isValidLocalDateString(value.localDate) || !validISODateTime(value.createdAt)) {
        throw new Error('当前休息日数据结构无效，已停止合并以保护现有数据。');
      }
      if (dates.has(value.localDate)) throw new Error('当前休息日数据包含重复日期，已停止合并以避免静默覆盖。');
      dates.add(value.localDate);
    }
  }

  async function mergeSnapshotSignature(local, databases) {
    const localPart = LOCAL_STORAGE_KEYS.map((key) => [key, local[key].present, local[key].raw]);
    const databasePart = [];
    for (const item of databases) {
      const snapshot = item.snapshot;
      const records = [];
      for (const record of snapshot.records) {
        record.serializedValue = await serializeStructuredValue(record.value);
        records.push([serializeDatabaseKey(record.key), record.serializedValue]);
      }
      databasePart.push([item.definition.database, snapshot.present, records]);
    }
    return JSON.stringify({ local: localPart, databases: databasePart });
  }
  function buildMergePlan(current, backupOrText, conflictChoices = {}, options = {}) {
    const validated = parseAndValidateRestore(backupOrText);
    const backup = validated.backup;
    const quoteIds = new Set(options.quoteIds || globalThis.DailyFitMotivationCatalog?.ids || []);
    if (!quoteIds.size) throw new Error("无法读取当前激励语目录，无法校验收藏 ID");
    const backupLocal = Object.fromEntries(backup.data.localStorage.map((entry) => [entry.key, entry]));
    const currentCheckins = current.local[CHECKIN_KEY].value;
    const importedCheckins = backupLocal[CHECKIN_KEY].present ? JSON.parse(backupLocal[CHECKIN_KEY].originalRawValue) : [];
    const checkinMerge = mergeCheckinRecords(currentCheckins, importedCheckins, conflictChoices);
    const currentFavorites = current.local[FAVORITES_KEY].value;
    const importedFavorites = backupLocal[FAVORITES_KEY].present ? JSON.parse(backupLocal[FAVORITES_KEY].originalRawValue) : [];
    const knownBackupFavorites = importedFavorites.filter((id) => quoteIds.has(id));
    const unknownBackupFavoriteIds = [...new Set(importedFavorites.filter((id) => !quoteIds.has(id)))];
    const mergedFavorites = [...new Set([...currentFavorites, ...knownBackupFavorites])];
    const currentMotivation = current.local[MOTIVATION_KEY], backupMotivation = backupLocal[MOTIVATION_KEY];
    const motivationRaw = currentMotivation.present ? currentMotivation.raw : backupMotivation.present ? backupMotivation.originalRawValue : null;
    const motivationDecision = currentMotivation.present ? "kept-current" : backupMotivation.present ? "imported-backup" : "missing-both";
    const backgroundStore = backup.data.indexedDB.objectStores[0];
    const backupBackgrounds = backgroundStore.records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeBlob(record.value), serializedKey: record.key, metadata: record.value }));
    const currentBackgroundKeys = new Map(current.database.records.map((record) => [JSON.stringify(serializeDatabaseKey(record.key)), record]));
    const backupUserBackground = backupBackgrounds.find((record) => record.key === "user-background");
    const currentHasUserBackground = current.database.records.some((record) => record.key === "user-background");
    const useBackupBackground = options.useBackupBackground === true;
    const mergedBackgroundMap = new Map(currentBackgroundKeys); let importedBackgroundCount = 0;
    for (const record of backupBackgrounds) {
      const signature = JSON.stringify(serializeDatabaseKey(record.key)); const existing = mergedBackgroundMap.get(signature);
      const replace = Boolean(existing && record.key === "user-background" && useBackupBackground);
      if (!existing || replace) { if (existing) mergedBackgroundMap.delete(signature); mergedBackgroundMap.set(signature, { key: record.key, value: record.value }); importedBackgroundCount += 1; }
    }
    if (!current.database.present && backupBackgrounds.length) throw new Error("当前视觉数据库不存在，不能自动创建数据库");
    const backgroundRecords = [...mergedBackgroundMap.values()].map((record) => ({ key: record.key, value: record.value }));
    const backgroundChanged = importedBackgroundCount > 0;
    const currentExtra = new Map((current.additionalDatabases || []).map((item) => [item.definition.database, item.snapshot]));
    const databaseChanges = []; const trainingConflicts = []; const dailyNoteConflicts = [];
    const trainingDefinition = ADDITIONAL_DATABASES[0], notesDefinition = ADDITIONAL_DATABASES[1], restDaysDefinition = ADDITIONAL_DATABASES[2];
    const currentTraining = currentExtra.get(TRAINING_DB) || { present: false, records: [] };
    const currentNotes = currentExtra.get(NOTES_DB) || { present: false, records: [] };
    const currentRestDays = currentExtra.get(REST_DAYS_DB) || { present: false, records: [] };
    let mergedTraining = currentTraining.records.map((record) => ({ key: record.key, value: record.value, serializedValue: record.serializedValue }));
    let mergedDailyNotes = currentNotes.records.map((record) => ({ key: record.key, value: record.value, serializedValue: record.serializedValue }));
    let mergedRestDays = currentRestDays.records.map((record) => ({ key: record.key, value: record.value, serializedValue: record.serializedValue }));
    let backupTraining = [], backupDailyNotes = [], backupRestDays = [];
    const currentLibrary = currentExtra.get(EXERCISE_LIBRARY_DB) || { present: false, objectStores: EXERCISE_LIBRARY_STORES.map((name) => ({ name, records: [] })), records: [] };
    let mergedCustomExercises = currentLibrary.objectStores.find((store) => store.name === 'customExercises').records.map((record) => ({ key: record.key, value: record.value }));
    let mergedHistoryMappings = currentLibrary.objectStores.find((store) => store.name === 'historyMappings').records.map((record) => ({ key: record.key, value: record.value }));
    let backupCustomExercises = [], backupHistoryMappings = [];
    const customExerciseConflicts = [], historyMappingConflicts = [];
    let restDayConflicts = [];
    if (backup.formatVersion >= 2) {
      const trainEntry = backup.data.additionalIndexedDB.find((entry) => entry.database === TRAINING_DB);
      const notesEntry = backup.data.additionalIndexedDB.find((entry) => entry.database === NOTES_DB);
      backupTraining = trainEntry.objectStores[0].records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value), serializedValue: record.value }));
      backupDailyNotes = notesEntry.objectStores[0].records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value), serializedValue: record.value }));
      const trainingMerge = mergeRecordsByIdentity(mergedTraining, backupTraining, (record) => record.value.id, (left, right) => deepValueEqual(left.serializedValue, right.serializedValue), conflictChoices, "training");
      const notesMerge = mergeRecordsByIdentity(mergedDailyNotes, backupDailyNotes, (record) => record.value.localDate, (left, right) => left.value.note === right.value.note, conflictChoices, "dailyNote");
      mergedTraining = trainingMerge.records; mergedDailyNotes = notesMerge.records;
      trainingConflicts.push(...trainingMerge.conflicts); dailyNoteConflicts.push(...notesMerge.conflicts);
      if (backupTraining.length && !currentTraining.present) throw new Error("当前训练数据库不存在，不能自动创建数据库");
      if (backupDailyNotes.length && !currentNotes.present) throw new Error("当前每日备注数据库不存在，不能自动创建数据库");
      if (trainingMerge.changed) databaseChanges.push({ definition: trainingDefinition, records: mergedTraining });
      if (notesMerge.changed) databaseChanges.push({ definition: notesDefinition, records: mergedDailyNotes });
      const restEntry = backup.data.additionalIndexedDB.find((entry) => entry.database === REST_DAYS_DB);
      if (restEntry) {
        backupRestDays = restEntry.objectStores[0].records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value), serializedValue: record.value }));
        const restMerge = mergeRecordsByIdentity(mergedRestDays, backupRestDays,
          (record) => record.value.localDate,
          (left, right) => left.value.localDate === right.value.localDate && left.value.createdAt === right.value.createdAt,
          conflictChoices, 'restDay');
        mergedRestDays = restMerge.records;
        restDayConflicts = restMerge.conflicts;
        if (restMerge.changed) databaseChanges.push({ definition: restDaysDefinition, records: mergedRestDays });
      }
    }
    if (backup.formatVersion >= 3) {
      const libraryEntry = backup.data.additionalIndexedDB.find((entry) => entry.database === EXERCISE_LIBRARY_DB);
      const currentCustom = currentLibrary.objectStores.find((store) => store.name === 'customExercises').records.map((record) => ({ key: record.key, value: record.value }));
      const currentMappings = currentLibrary.objectStores.find((store) => store.name === 'historyMappings').records.map((record) => ({ key: record.key, value: record.value }));
      backupCustomExercises = libraryEntry.objectStores.find((store) => store.name === 'customExercises').records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value), serializedValue: record.value }));
      backupHistoryMappings = libraryEntry.objectStores.find((store) => store.name === 'historyMappings').records.map((record) => ({ key: deserializeDatabaseKey(record.key), value: deserializeStructuredValue(record.value), serializedValue: record.value }));
      const customMerge = mergeRecordsByIdentity(currentCustom, backupCustomExercises, (record) => record.value.id, (left, right) => deepValueEqual(left.value, right.value), conflictChoices, 'customExercise');
      const mappingMerge = mergeRecordsByIdentity(currentMappings, backupHistoryMappings, (record) => record.value.id, (left, right) => deepValueEqual(left.value, right.value), conflictChoices, 'historyMapping');
      mergedCustomExercises = customMerge.records; mergedHistoryMappings = mappingMerge.records;
      customExerciseConflicts.push(...customMerge.conflicts); historyMappingConflicts.push(...mappingMerge.conflicts);
      if (customMerge.changed || mappingMerge.changed) databaseChanges.push({ definition: EXERCISE_LIBRARY_DEFINITION, objectStores: [
        { name: 'customExercises', records: mergedCustomExercises }, { name: 'historyMappings', records: mergedHistoryMappings }
      ] });
    }
    const currentCheckinRaw = current.local[CHECKIN_KEY].raw, mergedCheckinRaw = JSON.stringify(checkinMerge.records);
    const mergedFavoritesRaw = JSON.stringify(mergedFavorites); const localWrites = {};
    if ((currentCheckinRaw === null && backupLocal[CHECKIN_KEY].present) || (currentCheckinRaw !== null && JSON.stringify(currentCheckins) !== mergedCheckinRaw)) localWrites[CHECKIN_KEY] = mergedCheckinRaw;
    if (current.local[FAVORITES_KEY].raw === null && (backupLocal[FAVORITES_KEY].present || mergedFavorites.length)) localWrites[FAVORITES_KEY] = mergedFavoritesRaw;
    else if (current.local[FAVORITES_KEY].raw !== null && JSON.stringify(currentFavorites) !== mergedFavoritesRaw) localWrites[FAVORITES_KEY] = mergedFavoritesRaw;
    if (!currentMotivation.present && motivationRaw !== null) localWrites[MOTIVATION_KEY] = motivationRaw;
    const unresolvedCheckins = checkinMerge.conflicts.filter((conflict) => !["current", "backup", "both"].includes(conflictChoices[conflict.date]));
    const unresolvedTraining = trainingConflicts.filter((conflict) => !["current", "backup"].includes(conflictChoices[conflict.choiceKey]));
    const unresolvedNotes = dailyNoteConflicts.filter((conflict) => !["current", "backup"].includes(conflictChoices[conflict.choiceKey]));
    const unresolvedRestDays = restDayConflicts.filter((conflict) => !["current", "backup"].includes(conflictChoices[conflict.choiceKey]));
    const unresolvedCustomExercises = customExerciseConflicts.filter((conflict) => !["current", "backup"].includes(conflictChoices[conflict.choiceKey]));
    const unresolvedHistoryMappings = historyMappingConflicts.filter((conflict) => !["current", "backup"].includes(conflictChoices[conflict.choiceKey]));
    const mergedUnresolvedExerciseMappings = countUnresolvedExerciseTargets(mergedHistoryMappings.map((record) => record.value), mergedCustomExercises.map((record) => record.value));
    const currentMotivationInfo = currentMotivation.present ? JSON.parse(currentMotivation.raw) : null;
    const backupMotivationInfo = backupMotivation.present ? JSON.parse(backupMotivation.originalRawValue) : null;
    return { backup, currentSignature: current.signature, localWrites, backgroundRecords, backgroundChanged, databaseChanges, conflictChoices: { ...conflictChoices },
      conflicts: checkinMerge.conflicts.map((conflict) => ({ ...conflict, choice: conflictChoices[conflict.date] || "" })), trainingConflicts, dailyNoteConflicts, restDayConflicts, customExerciseConflicts, historyMappingConflicts,
      unresolvedCount: unresolvedCheckins.length + unresolvedTraining.length + unresolvedNotes.length + unresolvedRestDays.length + unresolvedCustomExercises.length + unresolvedHistoryMappings.length,
      currentCounts: { checkins: currentCheckins.length, favorites: currentFavorites.length, backgrounds: current.database.records.length, trainingRecords: currentTraining.records.length, dailyNotes: currentNotes.records.length, restDays: currentRestDays.records.length, customExercises: currentLibrary.objectStores.find((store) => store.name === 'customExercises').records.length, historyMappings: currentLibrary.objectStores.find((store) => store.name === 'historyMappings').records.length },
      backupCounts: { checkins: importedCheckins.length, favorites: importedFavorites.length, backgrounds: backupBackgrounds.length, trainingRecords: backupTraining.length, dailyNotes: backupDailyNotes.length, restDays: backupRestDays.length, customExercises: backupCustomExercises.length, historyMappings: backupHistoryMappings.length },
      resultCounts: { checkins: unresolvedCheckins.length ? null : checkinMerge.records.length, favorites: mergedFavorites.length, backgrounds: backgroundRecords.length, trainingRecords: unresolvedTraining.length ? null : mergedTraining.length, dailyNotes: unresolvedNotes.length ? null : mergedDailyNotes.length, restDays: unresolvedRestDays.length ? null : mergedRestDays.length, customExercises: unresolvedCustomExercises.length ? null : mergedCustomExercises.length, historyMappings: unresolvedHistoryMappings.length ? null : mergedHistoryMappings.length },
      unresolvedExerciseTargets: mergedUnresolvedExerciseMappings,
      mergedCheckins: checkinMerge.records, mergedFavorites, mergedTraining, mergedDailyNotes, mergedRestDays, mergedCustomExercises, mergedHistoryMappings, unknownBackupFavoriteIds, motivationDecision,
      motivationInfo: { current: currentMotivationInfo ? { date: currentMotivationInfo.date, quoteId: currentMotivationInfo.quoteId, switchCount: currentMotivationInfo.switchCount } : null, backup: backupMotivationInfo ? { date: backupMotivationInfo.date, quoteId: backupMotivationInfo.quoteId, switchCount: backupMotivationInfo.switchCount } : null },
      backgroundDecision: currentHasUserBackground ? useBackupBackground && backupUserBackground ? "backup-selected" : "kept-current" : backupUserBackground ? "backup-auto-selected" : "no-custom-background",
      backgroundFiles: { current: current.database.records.map(({ key, value }) => ({ key: formatDatabaseKey(serializeDatabaseKey(key)), fileName: value.name || null, mimeType: value.type || "", size: value.size })), backup: backupBackgrounds.map(({ serializedKey, metadata }) => ({ key: formatDatabaseKey(serializedKey), fileName: metadata.fileName, mimeType: metadata.mimeType, size: metadata.size })) }, importedBackgroundCount };
  }

  function mergeRecordsByIdentity(current, backup, identity, equalContent, choices, prefix) {
    const map = new Map(current.map((record) => [String(identity(record)), record])); const conflicts = []; let changed = false;
    for (const backupRecord of backup) {
      const id = String(identity(backupRecord)); const currentRecord = map.get(id);
      if (!currentRecord) { map.set(id, backupRecord); changed = true; continue; }
      if (equalContent(currentRecord, backupRecord)) continue;
      const choiceKey = prefix + ":" + id; const choice = choices[choiceKey] || "";
      conflicts.push({ id, localDate: backupRecord.value.localDate, currentRecord: currentRecord.value, backupRecord: backupRecord.value, choice, choiceKey });
      if (choice === "backup") { map.set(id, backupRecord); changed = true; }
    }
    return { records: [...map.values()], conflicts, changed };
  }

  function deepValueEqual(left, right) {
    if (left === right) return true;
    if (left instanceof Date && right instanceof Date) return left.getTime() === right.getTime();
    if (typeof Blob !== "undefined" && (left instanceof Blob || right instanceof Blob)) return false;
    if (left instanceof ArrayBuffer || right instanceof ArrayBuffer) return left instanceof ArrayBuffer && right instanceof ArrayBuffer && bytesEqual(new Uint8Array(left), new Uint8Array(right));
    if (ArrayBuffer.isView(left) || ArrayBuffer.isView(right)) return ArrayBuffer.isView(left) && ArrayBuffer.isView(right) && left.constructor === right.constructor && bytesEqual(new Uint8Array(left.buffer, left.byteOffset, left.byteLength), new Uint8Array(right.buffer, right.byteOffset, right.byteLength));
    if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    const a = Object.keys(left).sort(), b = Object.keys(right).sort();
    if (a.length !== b.length || a.some((key, index) => key !== b[index])) return false;
    return a.every((key) => deepValueEqual(left[key], right[key]));
  }

  function bytesEqual(left, right) { return left.length === right.length && left.every((value, index) => value === right[index]); }
  function mergeCheckinRecords(currentRecords, backupRecords, choices) {
    const currentGroups = groupCheckins(currentRecords, true);
    const backupGroups = groupCheckins(backupRecords, true);
    const dates = [...new Set([...currentGroups.keys(), ...backupGroups.keys()])].sort();
    const output = [];
    const conflicts = [];
    for (const date of dates) {
      const currentGroup = currentGroups.get(date) || [];
      const backupGroup = backupGroups.get(date) || [];
      const unmatchedCurrent = [...currentGroup];
      const unmatchedBackup = [];
      const common = [];
      for (const backupRecord of backupGroup) {
        const index = unmatchedCurrent.findIndex((record) => checkinContentKey(record) === checkinContentKey(backupRecord));
        if (index >= 0) common.push(unmatchedCurrent.splice(index, 1)[0]);
        else unmatchedBackup.push(backupRecord);
      }
      const hasConflict = currentGroup.length > 0 && backupGroup.length > 0 && (unmatchedCurrent.length > 0 || unmatchedBackup.length > 0);
      if (!hasConflict) {
        output.push(...currentGroup, ...unmatchedBackup);
        continue;
      }
      const conflict = { date, currentRecords: currentGroup, backupRecords: backupGroup };
      conflicts.push(conflict);
      const choice = choices[date];
      if (choice === 'backup') output.push(...common, ...unmatchedBackup);
      else if (choice === 'both') output.push(...currentGroup, ...unmatchedBackup);
      else output.push(...currentGroup);
    }
    return { records: output, conflicts };
  }

  function groupCheckins(records, dedupe) {
    const groups = new Map();
    for (const record of records) {
      if (!groups.has(record.date)) groups.set(record.date, []);
      const group = groups.get(record.date);
      if (!dedupe || !group.some((item) => checkinContentKey(item) === checkinContentKey(record))) group.push(record);
    }
    return groups;
  }

  function checkinContentKey(record) {
    return JSON.stringify([record.date, record.status, record.note]);
  }

  async function applyMergePlan(plan, options = {}) {
    if (plan.unresolvedCount) throw new Error("仍有数据冲突未选择处理方式，不能写入");
    const storage = options.storage || globalThis.localStorage, idb = options.indexedDB || globalThis.indexedDB;
    const before = await readMergeCurrentSnapshot({ storage, indexedDB: idb });
    if (before.signature !== plan.currentSignature) throw new Error("预览后当前数据发生变化，未写入；请重新生成预览");
    const written = [];
    const touchedLocal = [];
    try {
      if (plan.backgroundChanged) {
        const currentBackground = before.allDatabases[0].snapshot;
        if (!currentBackground.present) { await ensureDatabaseForRestore(idb, BACKGROUND_DB); written.push({ database: BACKGROUND_DB, objectStore: BACKGROUND_STORE }); }
        await replaceDatabaseRecords(idb, BACKGROUND_DB, BACKGROUND_STORE, plan.backgroundRecords);
        if (!written.some((item) => item.database === BACKGROUND_DB)) written.push({ database: BACKGROUND_DB, objectStore: BACKGROUND_STORE });
      }
      for (const change of plan.databaseChanges || []) {
        const currentDomain = before.allDatabases.find((item) => item.definition.database === change.definition.database)?.snapshot;
        if (!currentDomain?.present) { await ensureDatabaseForRestore(idb, change.definition.database); written.push(change.definition); }
        if (change.definition.database === EXERCISE_LIBRARY_DB) {
          await replaceDatabaseObjectStores(idb, EXERCISE_LIBRARY_DB, change.objectStores.map((store) => ({ name: store.name, records: store.records })));
          if (!written.includes(change.definition)) written.push(change.definition);
          continue;
        }
        await replaceDatabaseRecords(idb, change.definition.database, change.definition.objectStore, change.records);
        if (!written.includes(change.definition)) written.push(change.definition);
      }
      for (const key of LOCAL_STORAGE_KEYS) if (Object.prototype.hasOwnProperty.call(plan.localWrites, key)) { touchedLocal.push(key); storage.setItem(scopedStorageKey(key), plan.localWrites[key]); }
      return { success: true, rollbackComplete: null, resultCounts: plan.resultCounts };
    } catch (error) {
      const rollbackErrors = [];
      for (const key of touchedLocal.reverse()) {
        try { const raw = before.local[key].raw; if (raw === null) storage.removeItem(scopedStorageKey(key)); else storage.setItem(scopedStorageKey(key), raw); }
        catch (rollbackError) { rollbackErrors.push("localStorage " + key + ": " + safeErrorMessage(rollbackError)); }
      }
      for (const definition of written.reverse()) {
        const old = before.allDatabases.find((item) => item.definition.database === definition.database).snapshot;
        try {
          if (!old.present) await deleteDatabase(idb, definition.database);
          else if (definition.database === EXERCISE_LIBRARY_DB) await replaceDatabaseObjectStores(idb, definition.database, old.objectStores);
          else await replaceDatabaseRecords(idb, definition.database, definition.objectStore, old.records);
        }
        catch (rollbackError) { rollbackErrors.push("IndexedDB " + definition.database + "/" + definition.objectStore + ": " + safeErrorMessage(rollbackError)); }
      }
      return { success: false, rollbackComplete: rollbackErrors.length === 0, error: safeErrorMessage(error), rollbackErrors };
    }
  }
  function replaceBackgroundRecords(idb, records) {
    return new Promise((resolve, reject) => {
      let database;
      try {
        database = idb.open(scopedDatabaseName(BACKGROUND_DB));
      } catch (error) { reject(error); return; }
      database.onerror = () => reject(database.error || new Error('无法打开背景数据库进行写入。'));
      database.onupgradeneeded = () => { try { database.transaction.abort(); } catch (_) {} reject(new Error('恢复过程禁止创建或升级背景数据库。')); };
      database.onsuccess = () => {
        const db = database.result;
        let transaction;
        try {
          if (!db.objectStoreNames.contains(BACKGROUND_STORE)) throw new Error('背景数据库缺少 backgrounds 仓库。');
          transaction = db.transaction(BACKGROUND_STORE, 'readwrite');
          const store = transaction.objectStore(BACKGROUND_STORE);
          store.clear();
          for (const record of records) store.put(record.value, record.key);
        } catch (error) { db.close(); reject(error); return; }
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error || new Error('背景图片写入事务失败。')); };
        transaction.onabort = () => { db.close(); reject(transaction.error || new Error('背景图片写入事务已回滚。')); };
      };
    });
  }

  function deserializeDatabaseKey(key) {
    if (key.type === 'string' || key.type === 'number') return key.value;
    if (key.type === 'date') return new Date(key.value);
    if (key.type === 'array') return key.value.map(deserializeDatabaseKey);
    if (key.type === 'binary') return decodeBase64(key.valueBase64, 'IndexedDB 主键').buffer;
    throw new Error('无法重建 IndexedDB 主键。');
  }

  function deserializeBlob(value) {
    const bytes = decodeBase64(value.contentBase64, '背景图片');
    if (value.type === 'File' && typeof File !== 'undefined') return new File([bytes], value.fileName, { type: value.mimeType, lastModified: value.lastModified });
    if (value.type === 'File' && typeof File === 'undefined') throw new Error('当前浏览器不支持 File，无法保留图片文件名和修改时间。');
    return new Blob([bytes], { type: value.mimeType });
  }

  function localDateStamp(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function initializeBackupUI(documentObject) {
    const openButton = documentObject.querySelector('#backup-open');
    const immediateBackupButton = documentObject.querySelector('#backup-now');
    const dialog = documentObject.querySelector('#backup-dialog');
    const closeButton = documentObject.querySelector('#backup-close');
    const refreshButton = documentObject.querySelector('#backup-refresh');
    const exportButton = documentObject.querySelector('#backup-export');
    const status = documentObject.querySelector('#backup-status');
    const inventory = documentObject.querySelector('#backup-inventory');
    const localItems = documentObject.querySelector('#backup-local-items');
    const databaseItems = documentObject.querySelector('#backup-database-items');
    const warnings = documentObject.querySelector('#backup-warnings');
    const restoreFile = documentObject.querySelector('#restore-file');
    const restorePreview = documentObject.querySelector('#restore-preview');
    const restoreStatus = documentObject.querySelector('#restore-status');
    const restoreButton = documentObject.querySelector('#restore-confirm');
    const mergeFile = documentObject.querySelector('#merge-file');
    const mergePreview = documentObject.querySelector('#merge-preview');
    const mergeStatus = documentObject.querySelector('#merge-status');
    const mergeButton = documentObject.querySelector('#merge-confirm');
    const reminderBanner = documentObject.querySelector('#backup-reminder');
    const reminderMessage = documentObject.querySelector('#backup-reminder-message');
    const reminderNowButton = documentObject.querySelector('#backup-reminder-now');
    const reminderSnoozeButton = documentObject.querySelector('#backup-reminder-snooze');
    const reminderDisableButton = documentObject.querySelector('#backup-reminder-disable');
    const reminderEnabledInput = documentObject.querySelector('#backup-reminder-enabled');
    const lastBackupTime = documentObject.querySelector('#backup-last-generated');
    const nextReminderTime = documentObject.querySelector('#backup-next-reminder');
    const reminderSettingsStatus = documentObject.querySelector('#backup-reminder-settings-status');
    const inspectionSelectButton = documentObject.querySelector('#backup-inspection-select');
    const inspectionFileInput = documentObject.querySelector('#backup-inspection-file');
    const inspectionReport = documentObject.querySelector('#backup-inspection-report');
    const inspectionRecheckButton = documentObject.querySelector('#backup-inspection-recheck');
    const inspectionCloseButton = documentObject.querySelector('#backup-inspection-close');
    let reminderController = null;
    let selectedInspectionFile = null;
    if (!openButton || !dialog || !closeButton || !refreshButton || !exportButton || !status || !inventory || !localItems || !databaseItems || !warnings) return;

    openButton.addEventListener('click', () => {
      dialog.showModal();
      scan();
      void refreshReminderUI();
    });
    immediateBackupButton?.addEventListener('click', startImmediateBackup);
    reminderNowButton?.addEventListener('click', startImmediateBackup);
    reminderSnoozeButton?.addEventListener('click', async () => {
      try {
        const controller = await getReminderController();
        await controller.snoozeForSevenDays();
        await refreshReminderUI('已延后提醒；最近备份时间未更改。');
      } catch (error) { showReminderSettingsError(error); }
    });
    reminderDisableButton?.addEventListener('click', async () => {
      try {
        const controller = await getReminderController();
        await controller.setEnabled(false);
        await refreshReminderUI('定期备份提醒已关闭。');
      } catch (error) { showReminderSettingsError(error); }
    });
    reminderEnabledInput?.addEventListener('change', async () => {
      reminderEnabledInput.disabled = true;
      try {
        const controller = await getReminderController();
        await controller.setEnabled(reminderEnabledInput.checked);
        await refreshReminderUI(reminderEnabledInput.checked ? '定期备份提醒已开启，日期已重新计算。' : '定期备份提醒已关闭。');
      } catch (error) {
        reminderEnabledInput.checked = false;
        showReminderSettingsError(error);
      } finally { reminderEnabledInput.disabled = false; }
    });
    documentObject.addEventListener('visibilitychange', () => {
      if (!documentObject.hidden) void refreshReminderUI();
    });
    globalThis.addEventListener?.('pageshow', () => { void refreshReminderUI(); });
    void refreshReminderUI();
    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    refreshButton.addEventListener('click', scan);
    exportButton.addEventListener('click', () => { void exportFreshSnapshot(); });
    documentObject.querySelector('#backup-settings-now')?.addEventListener('click', startImmediateBackup);
    inspectionSelectButton?.addEventListener('click', () => inspectionFileInput?.click());
    inspectionFileInput?.addEventListener('change', async () => {
      selectedInspectionFile = inspectionFileInput.files?.[0] || null;
      inspectionFileInput.value = '';
      if (selectedInspectionFile) await inspectSelectedBackupFile();
    });
    inspectionRecheckButton?.addEventListener('click', () => { void inspectSelectedBackupFile(); });
    inspectionCloseButton?.addEventListener('click', () => {
      if (inspectionReport) inspectionReport.hidden = true;
      if (inspectionCloseButton) inspectionCloseButton.hidden = true;
    });
    if (restoreFile && restorePreview && restoreStatus && restoreButton) {
      let selectedRestore = null;
      restoreFile.addEventListener('change', async () => {
        selectedRestore = null;
        restoreButton.disabled = true;
        restorePreview.replaceChildren();
        restorePreview.hidden = true;
        restoreStatus.classList.remove('is-error', 'is-warning');
        const file = restoreFile.files && restoreFile.files[0];
        if (!file) { restoreStatus.textContent = '尚未选择恢复文件。'; return; }
        if (!file.name.toLowerCase().endsWith('.json')) { restoreStatus.textContent = '请选择 .json 格式的 DailyFit 备份文件。'; restoreStatus.classList.add('is-error'); return; }
        restoreStatus.textContent = '正在读取并检查备份文件，尚未写入任何数据…';
        try {
          selectedRestore = parseAndValidateRestore(await file.text());
          renderRestorePreview(restorePreview, selectedRestore.preview);
          restorePreview.hidden = false;
          restoreStatus.textContent = selectedRestore.preview.warnings.length ? `文件结构有效；发现 ${selectedRestore.preview.warnings.length} 项兼容性或缺失数据提示。` : '文件检查通过；尚未写入任何数据。';
          if (selectedRestore.preview.warnings.length) restoreStatus.classList.add('is-warning');
          restoreButton.disabled = false;
        } catch (error) {
          restoreStatus.textContent = `无法恢复此文件：${safeErrorMessage(error)}`;
          restoreStatus.classList.add('is-error');
        }
      });
      restoreButton.addEventListener('click', async () => {
        if (!selectedRestore) return;
        const isLegacyBackup = selectedRestore.preview.formatVersion === 1;
        const confirmed = window.confirm(isLegacyBackup ? 'V1 完整恢复只覆盖旧版包含的数据，训练记录和每日备注会保留当前内容。继续吗？' : 'V2 完整恢复会覆盖全部六个数据域。操作前会建立快照，失败时尝试回滚。继续吗？');
        if (!confirmed) return;
        restoreButton.disabled = true;
        restoreFile.disabled = true;
        restoreStatus.classList.remove('is-error', 'is-warning');
        restoreStatus.textContent = '正在建立当前数据快照并执行恢复…';
        try {
          const result = await restoreBackup(selectedRestore.backup);
          if (!result.success) {
            const rollbackText = result.rollbackComplete
              ? '已自动回滚至操作前状态。'
              : `自动回滚未能完整完成：${result.rollbackErrors.join('；')}`;
            restoreStatus.textContent = `恢复失败：${result.error} ${rollbackText}`;
            restoreStatus.classList.add('is-error');
            return;
          }
          const restored = result.restored;
          restoreStatus.textContent = `恢复成功：打卡 ${restored.checkinCount} 条，激励状态 ${restored.motivationPresent ? '已恢复' : '按备份移除'}，收藏 ${restored.favoriteCount} 条，背景 ${restored.backgroundCount} 张，训练 ${restored.trainingRecordCount === null ? '旧版未包含，已保留当前' : restored.trainingRecordCount + ' 条'}，每日备注 ${restored.dailyNoteCount === null ? '旧版未包含，已保留当前' : restored.dailyNoteCount + ' 条'}，休息日 ${restored.restDayCount === null ? '旧备份未包含，已保留当前' : restored.restDayCount + ' 天'}。请刷新页面。`;
        } catch (error) {
          restoreStatus.textContent = `恢复未执行：${safeErrorMessage(error)}`;
          restoreStatus.classList.add('is-error');
        } finally {
          restoreButton.disabled = !selectedRestore;
          restoreFile.disabled = false;
        }
      });
    }
    if (mergeFile && mergePreview && mergeStatus && mergeButton) {
      let mergeBackup = null;
      let mergeCurrent = null;
      let mergeChoices = {};
      let useBackupBackground = false;
      let mergePlan = null;

      mergeFile.addEventListener('change', async () => {
        mergeBackup = null;
        mergeCurrent = null;
        mergeChoices = {};
        useBackupBackground = false;
        mergePlan = null;
        mergeButton.disabled = true;
        mergePreview.replaceChildren();
        mergePreview.hidden = true;
        mergeStatus.classList.remove('is-error', 'is-warning');
        const file = mergeFile.files && mergeFile.files[0];
        if (!file) { mergeStatus.textContent = '尚未选择合并文件。'; return; }
        if (!file.name.toLowerCase().endsWith('.json')) { mergeStatus.textContent = '请选择 .json 格式的 DailyFit 备份文件。'; mergeStatus.classList.add('is-error'); return; }
        mergeStatus.textContent = '正在校验备份并读取当前 DailyFit 数据…';
        try {
          mergeBackup = parseAndValidateRestore(await file.text()).backup;
          mergeCurrent = await readMergeCurrentSnapshot();
          refreshMergePlan();
          mergePreview.hidden = false;
          mergeStatus.textContent = mergePlan.unknownBackupFavoriteIds.length ? `预览已生成；${mergePlan.unknownBackupFavoriteIds.length} 个未知收藏 ID 不会导入，另有 ${mergePlan.unresolvedCount} 项冲突待处理。` : `预览已生成；${mergePlan.unresolvedCount} 项数据冲突待选择。`;
          if (mergePlan.unknownBackupFavoriteIds.length) mergeStatus.classList.add('is-warning');
        } catch (error) {
          mergeStatus.textContent = `无法生成合并预览：${safeErrorMessage(error)}`;
          mergeStatus.classList.add('is-error');
        }
      });

      mergePreview.addEventListener('change', (event) => {
        const choice = event.target.closest('[data-merge-choice]');
        if (choice) mergeChoices[choice.dataset.mergeKey || choice.dataset.date] = choice.value;
        if (event.target.matches('[data-use-backup-background]')) useBackupBackground = event.target.checked;
        if (mergeBackup && mergeCurrent) refreshMergePlan();
      });

      mergeButton.addEventListener('click', async () => {
        if (!mergePlan || mergePlan.unresolvedCount) return;
        if (!window.confirm('合并会将备份中的新增数据写入当前 DailyFit。请检查预览和每项冲突选择。确定继续吗？')) return;
        mergeButton.disabled = true;
        mergeFile.disabled = true;
        mergeStatus.classList.remove('is-error', 'is-warning');
        mergeStatus.textContent = '正在核对快照并写入合并结果…';
        try {
          const result = await applyMergePlan(mergePlan);
          if (!result.success) {
            const rollbackText = result.rollbackComplete ? '已回滚到合并前状态。' : `回滚未完整完成：${result.rollbackErrors.join('；')}`;
            mergeStatus.textContent = `合并失败：${result.error} ${rollbackText}`;
            mergeStatus.classList.add('is-error');
            if (!result.rollbackComplete) mergePlan = null;
            return;
          }
          mergeStatus.textContent = `合并成功：打卡 ${result.resultCounts.checkins} 条、训练 ${result.resultCounts.trainingRecords ?? 0} 条、每日备注 ${result.resultCounts.dailyNotes ?? 0} 条、休息日 ${result.resultCounts.restDays ?? 0} 天、收藏 ${result.resultCounts.favorites} 条、背景 ${result.resultCounts.backgrounds} 项。请刷新页面。`;
          mergePlan = null;
        } catch (error) {
          mergeStatus.textContent = `合并未执行：${safeErrorMessage(error)}`;
          mergeStatus.classList.add('is-error');
          mergePlan = null;
        } finally {
          mergeButton.disabled = !mergePlan || mergePlan.unresolvedCount > 0;
          mergeFile.disabled = false;
        }
      });

      function refreshMergePlan() {
        mergePlan = buildMergePlan(mergeCurrent, mergeBackup, mergeChoices, { useBackupBackground });
        renderMergePreview(mergePreview, mergePlan, mergeBackup);
        mergeButton.disabled = mergePlan.unresolvedCount > 0;
        mergeStatus.textContent = mergePlan.unresolvedCount ? `预览已更新；仍有 ${mergePlan.unresolvedCount} 项数据冲突待选择。` : '预览已更新；全部冲突均已处理，可以确认合并。';
      }
    }

    async function inspectSelectedBackupFile() {
      if (!selectedInspectionFile || !inspectionReport) return;
      inspectionReport.hidden = false;
      inspectionReport.replaceChildren();
      const progress = documentObject.createElement('p');
      progress.className = 'backup-reminder-settings-status';
      progress.textContent = '正在本地读取并检查文件…';
      inspectionReport.append(progress);
      if (inspectionRecheckButton) inspectionRecheckButton.hidden = false;
      if (inspectionCloseButton) inspectionCloseButton.hidden = false;
      let report;
      if (!selectedInspectionFile.name.toLowerCase().endsWith('.json')) {
        report = { application: null, formatVersion: null, backupTime: null, userScope: null, complete: null, domains: [], invalidRecordCount: 0, issues: ['请选择扩展名为 .json 的备份文件。'], status: 'failed', result: '文件类型不受支持' };
      } else {
        try {
          const text = await selectedInspectionFile.text();
          report = globalThis.DailyFitDataManager.inspectBackupFile(text);
        } catch (error) {
          report = { application: null, formatVersion: null, backupTime: null, userScope: null, complete: null, domains: [], invalidRecordCount: 0, issues: [`文件检查失败：${safeErrorMessage(error)}`], status: 'failed', result: '检查失败' };
        }
      }
      renderBackupInspection(inspectionReport, report, selectedInspectionFile.name, documentObject);
    }

    async function getReminderController() {
      if (reminderController) return reminderController;
      const reminderApi = globalThis.DailyFitBackupReminder;
      if (!reminderApi?.createBackupReminderController) throw new Error('每周备份提醒模块未加载。');
      await globalThis.DailyFitUserContext?.getReady();
      let dataClient = globalThis.DailyFitAppDataClient;
      if (!dataClient?.settings) {
        dataClient = globalThis.DailyFitDataClient.createDataClient(
          globalThis.DailyFitLocalDataAdapter.createLocalDataAdapter({
            trainingRecords: globalThis.DailyFitTrainingRecords,
            exerciseCatalog: globalThis.DailyFitExerciseCatalog
          })
        );
      }
      const controller = reminderApi.createBackupReminderController(dataClient.settings);
      await controller.initialize();
      reminderController = controller;
      return reminderController;
    }

    async function refreshReminderUI(message = '') {
      try {
        const controller = await getReminderController();
        const state = controller.getState();
        const reminderStatus = controller.getStatus();
        if (reminderEnabledInput) reminderEnabledInput.checked = state.backupReminderEnabled;
        if (lastBackupTime) lastBackupTime.textContent = formatReminderDate(state.lastBackupGeneratedAt) || '尚未生成';
        if (nextReminderTime) nextReminderTime.textContent = !state.backupReminderEnabled
          ? '已关闭'
          : formatReminderDate(reminderStatus.nextBackupReminderAt) || (reminderStatus.firstBackup ? '现在（首次备份）' : '待计算');
        if (reminderSettingsStatus) {
          reminderSettingsStatus.textContent = message || (state.backupReminderEnabled
            ? '每 7 天在打开应用或返回前台时检查一次。'
            : '提醒已关闭；已有备份文件和记录不会删除。');
          reminderSettingsStatus.classList.remove('is-error');
        }
        if (reminderBanner) reminderBanner.hidden = !reminderStatus.shouldRemind;
        if (reminderMessage && reminderStatus.shouldRemind) {
          if (reminderStatus.firstBackup) reminderMessage.textContent = '还没有生成过备份，建议现在备份训练记录。';
          else {
            const elapsedDays = Math.max(7, Math.floor((Date.now() - Date.parse(state.lastBackupGeneratedAt)) / (24 * 60 * 60 * 1000)));
            reminderMessage.textContent = `距离上次备份已经 ${elapsedDays} 天，建议备份训练记录。`;
          }
        }
        return reminderStatus;
      } catch (error) {
        if (reminderBanner) reminderBanner.hidden = true;
        showReminderSettingsError(error);
        return null;
      }
    }

    function showReminderSettingsError(error) {
      if (!reminderSettingsStatus) return;
      reminderSettingsStatus.textContent = `提醒设置无法读取或保存：${safeErrorMessage(error)}`;
      reminderSettingsStatus.classList.add('is-error');
    }

    async function startImmediateBackup() {
      if (!dialog.open) dialog.showModal();
      await exportFreshSnapshot();
    }

    function formatReminderDate(value) {
      if (!value || !Number.isFinite(Date.parse(value))) return '';
      return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
    }

    async function scan() {
      status.textContent = '正在只读检查 DailyFit 数据…';
      status.classList.remove('is-error', 'is-warning');
      exportButton.disabled = true;
      const result = await collectBackupSnapshot();
      renderInventory(localItems, databaseItems, inventory, warnings, result);
      if (!result.complete) {
        status.textContent = `检查未完成：${result.failures.map((failure) => `${displayStorageReference(failure.key)}：${failure.message}`).join('；')}`;
        status.classList.add('is-error');
        return;
      }
      if (result.warnings.length) {
        status.textContent = `已读取所有应用数据；有 ${result.warnings.length} 项缺失或数据格式警告。原始值会按清单保留。`;
        status.classList.add('is-warning');
      } else {
        status.textContent = '检查完成：所有数据均可读取，可以导出。';
      }
      exportButton.disabled = false;
    }

    async function exportFreshSnapshot() {
      exportButton.disabled = true;
      status.textContent = '正在重新检查并准备备份…';
      status.classList.remove('is-error', 'is-warning');
      try {
        const result = await collectBackupSnapshot();
        renderInventory(localItems, databaseItems, inventory, warnings, result);
        if (!result.complete || !result.backup) {
          status.textContent = `备份不完整，未生成文件：${(result.failures || []).map((failure) => `${displayStorageReference(failure.key)}：${failure.message}`).join('；')}`;
          status.classList.add('is-error');
          return false;
        }
        downloadBackup(result.backup, documentObject, URL);
        let reminderSaveWarning = '';
        try {
          const controller = await getReminderController();
          await controller.recordSuccessfulBackup(result.backupTime);
          await refreshReminderUI('备份文件已生成；下一次提醒已设为 7 天后。');
        } catch (error) {
          reminderSaveWarning = `；提醒日期未能保存：${safeErrorMessage(error)}`;
          showReminderSettingsError(error);
        }
        status.textContent = `备份已生成：${fileNameForDate(new Date(result.backupTime))}${reminderSaveWarning}${result.warnings.length ? '（请查看上方警告，原始内容已保留）' : ''}`;
        if (reminderSaveWarning || result.warnings.length) status.classList.add('is-warning');
        exportButton.disabled = false;
        return true;
      } catch (error) {
        status.textContent = `备份失败，未生成文件：${safeErrorMessage(error)}`;
        status.classList.add('is-error');
        return false;
      }
    }
  }

  function renderBackupInspection(container, report, fileName, documentObject) {
    container.replaceChildren();
    container.hidden = false;
    const statusClass = report.status === 'passed' ? 'is-success' : report.status === 'warning' ? 'is-warning' : 'is-error';
    const summary = documentObject.createElement('section');
    summary.className = `backup-report-summary ${statusClass}`;
    const heading = documentObject.createElement('strong');
    heading.textContent = report.result || '检查完成';
    summary.append(heading);

    const metadata = documentObject.createElement('dl');
    metadata.className = 'backup-report-meta';
    const userLabel = report.userScope
      ? `${report.userScope.name || '未命名用户'}${report.userScope.id ? ` (${report.userScope.id})` : ''}`
      : '此版本未记录';
    const rows = [
      ['文件', fileName || '—'],
      ['应用名称', report.application || '无法读取'],
      ['备份格式', report.formatVersion ? `V${report.formatVersion}` : '无法读取'],
      ['生成时间', formatInspectionDate(report.backupTime) || report.backupTime || '无法读取'],
      ['所属用户', userLabel],
      ['完整标记', report.complete === true ? '是' : report.complete === false ? '否' : '无法读取'],
      ['无效记录总数', String(report.invalidRecordCount ?? 0)]
    ];
    for (const [label, value] of rows) {
      const term = documentObject.createElement('dt'); term.textContent = label;
      const description = documentObject.createElement('dd'); description.textContent = value;
      metadata.append(term, description);
    }
    summary.append(metadata);
    if (report.issues?.length) {
      const issueList = documentObject.createElement('ul');
      issueList.className = 'backup-report-issues';
      for (const issue of report.issues) { const item = documentObject.createElement('li'); item.textContent = issue; issueList.append(item); }
      summary.append(issueList);
    }
    container.append(summary);

    if (report.domains?.length) {
      const wrap = documentObject.createElement('div'); wrap.className = 'backup-report-domains-wrap';
      const table = documentObject.createElement('table'); table.className = 'backup-report-domains';
      const head = documentObject.createElement('thead'); const headRow = documentObject.createElement('tr');
      for (const title of ['数据域', '存在', '记录数', '无效记录', '校验状态', '缺失或异常说明']) {
        const cell = documentObject.createElement('th'); cell.scope = 'col'; cell.textContent = title; headRow.append(cell);
      }
      head.append(headRow); table.append(head);
      const body = documentObject.createElement('tbody');
      for (const domain of report.domains) {
        const row = documentObject.createElement('tr');
        const statusLabel = domain.status === 'valid' ? '通过' : domain.status === 'warning' ? '警告' : domain.status === 'not-included' ? '版本未包含' : '失败';
        const values = [
          domain.name,
          domain.included === false ? '—' : domain.present === true ? '是' : domain.present === false ? '否' : '未知',
          domain.recordCount === null || domain.recordCount === undefined ? '—' : String(domain.recordCount),
          String(domain.invalidRecordCount || 0), statusLabel,
          (domain.details || []).join('；') || '—'
        ];
        for (let index = 0; index < values.length; index += 1) {
          const cell = documentObject.createElement('td'); cell.textContent = values[index];
          if (index === 4) cell.className = domain.status === 'valid' ? 'report-status-valid' : domain.status === 'failed' ? 'report-status-failed' : 'report-status-warning';
          if (index === 5) cell.className = 'backup-report-domain-details';
          row.append(cell);
        }
        body.append(row);
      }
      table.append(body); wrap.append(table); container.append(wrap);
    }
  }

  function formatInspectionDate(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return '';
    return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  }

  function renderMergePreview(container, plan, backup) {
    container.replaceChildren();
    const summary = document.createElement("dl"); summary.className = "restore-preview-list";
    const additionalMissing = backup.formatVersion === 1;
    const rows = [
      ["每日训练打卡", "当前 " + plan.currentCounts.checkins + " · 备份 " + plan.backupCounts.checkins + " · 合并后 " + (plan.resultCounts.checkins ?? "待处理冲突")],
      ["每日激励状态", plan.motivationDecision === "kept-current" ? "保留当前状态" : plan.motivationDecision === "imported-backup" ? "当前缺失，将导入备份状态" : "双方均缺失"],
      ["激励语收藏", "当前 " + plan.currentCounts.favorites + " · 备份 " + plan.backupCounts.favorites + " · 合并后 " + plan.resultCounts.favorites],
      ["背景图片", "当前 " + plan.currentCounts.backgrounds + " · 备份 " + plan.backupCounts.backgrounds + " · 合并后 " + plan.resultCounts.backgrounds],
      ["训练记录", additionalMissing ? "V1 备份未包含，保留当前 " + plan.currentCounts.trainingRecords + " 条" : "当前 " + plan.currentCounts.trainingRecords + " · 备份 " + plan.backupCounts.trainingRecords + " · 合并后 " + (plan.resultCounts.trainingRecords ?? "待处理冲突")],
      ["每日备注", additionalMissing ? "V1 备份未包含，保留当前 " + plan.currentCounts.dailyNotes + " 条" : "当前 " + plan.currentCounts.dailyNotes + " · 备份 " + plan.backupCounts.dailyNotes + " · 合并后 " + (plan.resultCounts.dailyNotes ?? "待处理冲突")],
      ["休息日", backup.formatVersion === 1 || !backup.data.additionalIndexedDB.some((entry) => entry.database === REST_DAYS_DB) ? "此旧备份未包含，保留当前 " + plan.currentCounts.restDays + " 天" : "当前 " + plan.currentCounts.restDays + " · 备份 " + plan.backupCounts.restDays + " · 合并后 " + (plan.resultCounts.restDays ?? "待处理冲突")],
      ["自定义动作", backup.formatVersion < 3 ? "V1/V2 未包含动作库，保留当前 " + plan.currentCounts.customExercises + " 条" : "当前 " + plan.currentCounts.customExercises + " · 备份 " + plan.backupCounts.customExercises + " · 合并后 " + (plan.resultCounts.customExercises ?? "待处理冲突")],
      ["历史动作映射", backup.formatVersion < 3 ? "V1/V2 未包含动作库，保留当前 " + plan.currentCounts.historyMappings + " 条" : "当前 " + plan.currentCounts.historyMappings + " · 备份 " + plan.backupCounts.historyMappings + " · 合并后 " + (plan.resultCounts.historyMappings ?? "待处理冲突")]
    ];
    for (const [label, value] of rows) { const row=document.createElement("div");row.className="restore-preview-row";const dt=document.createElement("dt");dt.textContent=label;const dd=document.createElement("dd");dd.textContent=value;row.append(dt,dd);summary.append(row); }
    const title=document.createElement("strong");title.className="restore-preview-files-title";title.textContent="备份时间 " + backup.backupTime + " · 应用版本 " + backup.appVersion + " · 格式 V" + backup.formatVersion;
    container.append(title,summary);
    const motivation=document.createElement("p");motivation.className="merge-note";motivation.textContent=plan.motivationDecision === "kept-current" ? "每日激励状态：保留当前状态，不拼接近期展示记录。" : plan.motivationDecision === "imported-backup" ? "每日激励状态：当前缺失，将导入备份状态。" : "每日激励状态：当前与备份均缺失。";container.append(motivation);
    for (const [label,files] of [["当前背景",plan.backgroundFiles.current],["备份背景",plan.backgroundFiles.backup]]) { const p=document.createElement("p");p.className="merge-note";p.textContent=label+"："+(files.length?files.map((f)=>(f.fileName||f.key)+" · "+(f.mimeType||"未知格式")+" · "+formatBytes(f.size)).join("；"):"无图片记录");container.append(p); }
    function addChoiceCard(titleText, key, sides, options) {
      const card=document.createElement("fieldset");card.className="merge-conflict-card";const legend=document.createElement("legend");legend.textContent=titleText;card.append(legend);
      for (const side of sides) { const p=document.createElement("p");p.className="merge-record-side";p.textContent=side;card.append(p); }
      for (const [value,label] of options) { const labelNode=document.createElement("label");labelNode.className="merge-choice";const input=document.createElement("input");input.type="radio";input.name="merge-"+key;input.value=value;input.dataset.mergeChoice="";input.dataset.mergeKey=key;input.checked=plan.conflictChoices[key]===value;labelNode.append(input,document.createTextNode(label));card.append(labelNode); }
      return card;
    }
    const conflictCards=[];
    for(const c of plan.conflicts){ conflictCards.push(addChoiceCard("打卡 · "+c.date,""+c.date,[describeCheckinSide("当前记录",c.currentRecords).textContent,describeCheckinSide("备份记录",c.backupRecords).textContent],[["current","保留当前"],["backup","使用备份"],["both","保留双方"]])); }
    for(const c of plan.trainingConflicts){ conflictCards.push(addChoiceCard("训练记录 · "+c.id,"training:"+c.id,["当前："+c.currentRecord.name+" · "+(c.currentRecord.note||"无备注"),"备份："+c.backupRecord.name+" · "+(c.backupRecord.note||"无备注")],[["current","保留当前"],["backup","使用备份"]])); }
    for(const c of plan.dailyNoteConflicts){ conflictCards.push(addChoiceCard("每日备注 · "+c.localDate,"dailyNote:"+c.localDate,["当前："+c.currentRecord.note,"备份："+c.backupRecord.note],[["current","保留当前"],["backup","使用备份"]])); }
    for(const c of plan.restDayConflicts){ conflictCards.push(addChoiceCard("休息日标记 · "+c.localDate,"restDay:"+c.localDate,["当前创建于："+c.currentRecord.createdAt,"备份创建于："+c.backupRecord.createdAt],[["current","保留当前"],["backup","使用备份"]])); }
    for(const c of plan.customExerciseConflicts){ conflictCards.push(addChoiceCard("自定义动作 · "+c.id,"customExercise:"+c.id,["当前："+JSON.stringify(c.currentRecord),"备份："+JSON.stringify(c.backupRecord)],[["current","保留当前"],["backup","使用备份"]])); }
    for(const c of plan.historyMappingConflicts){ conflictCards.push(addChoiceCard("历史动作映射 · "+c.id,"historyMapping:"+c.id,["当前："+JSON.stringify(c.currentRecord),"备份："+JSON.stringify(c.backupRecord)],[["current","保留当前"],["backup","使用备份"]])); }
    if(conflictCards.length){const h=document.createElement("h4");h.className="merge-conflict-title";h.textContent="需要明确处理的冲突："+conflictCards.length;const list=document.createElement("div");list.className="merge-conflict-list";list.append(...conflictCards);container.append(h,list);}
    if(plan.unknownBackupFavoriteIds.length){const p=document.createElement("p");p.className="merge-warning";p.textContent="未知收藏 ID（不会导入）："+plan.unknownBackupFavoriteIds.join("、");container.append(p);}
    const backgrounds=backup.data.indexedDB.objectStores[0].records.some((r)=>r.key?.type==="string"&&r.key.value==="user-background");
    if(backgrounds&&plan.currentCounts.backgrounds>0&&plan.backgroundDecision!=="backup-auto-selected"){const label=document.createElement("label");label.className="merge-background-choice";const checkbox=document.createElement("input");checkbox.type="checkbox";checkbox.dataset.useBackupBackground="";checkbox.checked=plan.backgroundDecision==="backup-selected";label.append(checkbox,document.createTextNode("使用备份中的自定义背景替换当前背景"));container.append(label);}
    if(additionalMissing){const p=document.createElement("p");p.className="merge-warning";p.textContent="V1 备份未包含训练记录、每日备注和休息日标记；合并会完整保留当前数据。";container.append(p);}
    else if(!backup.data.additionalIndexedDB.some((entry)=>entry.database===REST_DAYS_DB)){const p=document.createElement("p");p.className="merge-warning";p.textContent="此早期 V2 备份未包含休息日标记；合并会保留当前休息日数据。";container.append(p);}
    if(plan.unresolvedExerciseTargets){const p=document.createElement("p");p.className="merge-warning";p.textContent="合并后有 "+plan.unresolvedExerciseTargets+" 条已确认映射引用未解析动作 ID；映射会保留。";container.append(p);}
    if(plan.unresolvedCount){const p=document.createElement("p");p.className="merge-warning";p.textContent="请先为全部 "+plan.unresolvedCount+" 项冲突选择处理方式，再确认合并。";container.append(p);}
  }
  function describeCheckinSide(label, records) {
    const paragraph = document.createElement('p'); paragraph.className = 'merge-record-side';
    paragraph.textContent = `${label}：${records.map((record) => `${record.status === 'rest' ? '休息日' : '完成训练'} · ${record.note || '无备注'}`).join('；')}`;
    return paragraph;
  }

  function renderRestorePreview(container, preview) {
    container.replaceChildren();
    const list=document.createElement("dl");list.className="restore-preview-list";
    const countText=(count,present,label)=>count===null?"旧版备份未包含；恢复会保留当前" : present?count+" 条" : "备份标记缺失；完整恢复会清空当前"+label+"数据";
    const items=[["备份格式","V"+preview.formatVersion],["备份时间",preview.backupTime],["应用版本",preview.appVersion],["每日训练打卡",preview.checkinCount+" 条"],["每日激励状态",preview.motivationPresent?"日期 "+(preview.motivationDate||"未知")+" · 语录 "+(preview.motivationQuoteId||"未知")+" · 已切换 "+(preview.motivationSwitchCount??"未知")+" 次":"备份标记缺失；完整恢复会移除此项"],["激励语收藏",preview.favoriteCount+" 条"],["背景图片",preview.backgroundPresent?preview.backgrounds.length+" 张":"备份标记缺失；完整恢复会清空当前背景记录"],["训练记录",countText(preview.trainingRecordCount,preview.trainingDatabasePresent,"训练记录")],["每日备注",countText(preview.dailyNoteCount,preview.notesDatabasePresent,"每日备注")],["休息日",countText(preview.restDayCount,preview.restDaysDatabasePresent,"休息日")]];
    items.splice(1, 0, ["用户范围", preview.userScope?.name ? `${preview.userScope.name} (${preview.userScope.id})` : "旧版备份 · 导入当前用户"]);
    items.push(["自定义动作", preview.formatVersion < 3 ? "V1/V2 未包含；恢复时保留当前动作" : countText(preview.customExerciseCount, preview.exerciseLibraryDatabasePresent, "自定义动作")]);
    items.push(["历史动作映射", preview.formatVersion < 3 ? "V1/V2 未包含；恢复时保留当前映射" : countText(preview.historyMappingCount, preview.exerciseLibraryDatabasePresent, "历史动作映射")]);
    if (preview.formatVersion >= 3 && preview.unresolvedExerciseMappings) items.push(["未解析动作关联", preview.unresolvedExerciseMappings + " 条映射引用了当前目录中不存在的动作 ID，将随恢复保留"]);
    for(const [label,value] of items){const row=document.createElement("div");row.className="restore-preview-row";const dt=document.createElement("dt");dt.textContent=label;const dd=document.createElement("dd");dd.textContent=value;row.append(dt,dd);list.append(row);}
    container.append(list);
    if(preview.backgrounds.length){const h=document.createElement("strong");h.className="restore-preview-files-title";h.textContent="背景文件信息";const files=document.createElement("ul");files.className="backup-file-list";for(const file of preview.backgrounds){const li=document.createElement("li");li.textContent=(file.fileName||"Blob 图片")+" · "+(file.mimeType||"未知 MIME 类型")+" · "+formatBytes(file.size);files.append(li);}container.append(h,files);}
    if(preview.warnings.length){const warnings=document.createElement("ul");warnings.className="backup-warning-list";for(const warning of preview.warnings){const li=document.createElement("li");li.textContent=(warning.key||"备份")+"："+(warning.message||"存在兼容性提示");warnings.append(li);}container.append(warnings);}
  }
  function renderInventory(localContainer, databaseContainer, inventory, warningsContainer, result) {
    localContainer.replaceChildren();
    for(const entry of result.localStorageEntries){const row=document.createElement("article");row.className="backup-inventory-item"+(entry.status==="invalid-json"||entry.status==="unexpected-shape"||entry.status==="read-error"?" has-warning":"");const heading=document.createElement("strong");heading.textContent=displayStorageName(entry.key);const detail=document.createElement("p");detail.textContent=describeLocalEntry(entry);row.append(heading,detail);localContainer.append(row);}
    databaseContainer.replaceChildren();
    const snapshots=[result.indexedDBSnapshot,...(result.additionalSnapshots||[])];
    if (result.exerciseLibrarySnapshot) snapshots.push({ ...result.exerciseLibrarySnapshot, objectStore: 'customExercises + historyMappings', records: result.exerciseLibrarySnapshot.objectStores.flatMap((store) => store.records) });
    for(const db of snapshots){
      const card=document.createElement("article");card.className="backup-database-item"+(db.status==="read-error"?" has-warning":"");
      const heading=document.createElement("strong");heading.className="backup-database-name";heading.textContent=displayStorageName(db.database);
      const detail=document.createElement("p");detail.className="backup-database-status";detail.textContent=db.status==="read-error"?"读取失败 · "+(db.error||"无法访问"):!db.present?"尚未创建 · 记录数 0":"读取成功 · 数据库版本 V"+db.version+" · 仓库 "+displayStorageName(db.objectStore)+" · 记录数 "+db.records.length;
      const inner=document.createElement("div");inner.className="backup-object-store";const storeHeading=document.createElement("strong");storeHeading.textContent=displayStorageName(db.objectStore);const storeDetail=document.createElement("p");storeDetail.textContent=db.status==="read-error"?"读取失败":"记录数量："+db.records.length;inner.append(storeHeading,storeDetail);
      if(db.database===BACKGROUND_DB&&db.present&&db.records.length){const files=document.createElement("ul");files.className="backup-file-list";for(const {key,value} of db.records){const li=document.createElement("li");const modified=value.lastModified?" · 修改于 "+new Date(value.lastModified).toLocaleString():"";li.textContent=formatDatabaseKey(key)+"："+(value.fileName||"Blob 图片")+" · "+(value.mimeType||"无 MIME 类型")+" · "+formatBytes(value.size)+modified;files.append(li);}inner.append(files);}
      card.append(heading,detail,inner);databaseContainer.append(card);
    }
    warningsContainer.replaceChildren();warningsContainer.hidden=result.warnings.length===0;
    for(const warning of result.warnings){const li=document.createElement("li");li.textContent=displayStorageReference(warning.key)+"："+warning.message;warningsContainer.append(li);}
  }
  function describeLocalEntry(entry) {
    if (entry.status === 'read-error') return `读取失败 · 数据量未知 · ${entry.details?.message || '访问被拒绝'}`;
    if (entry.status === 'missing') return '尚未创建 · 数据量 0 · 备份会明确记录缺失状态';
    if (entry.status === 'invalid-json') return '原始值已读取 · JSON 损坏 · 条数无法统计 · 原文仍会保留在备份中';
    if (entry.status === 'unexpected-shape') {
      const issueCount = entry.details?.invalidRecordCount ?? entry.details?.invalidIdCount;
      const issue = Number.isInteger(issueCount) ? `${issueCount} 项格式异常` : `${entry.details?.parsedType || '未知类型'}`;
      return `读取成功 · 数据量 ${entry.recordCount ?? '未知'} · 数据结构异常（${issue}）· 原始字符串仍会保留`;
    }
    if (entry.key === MOTIVATION_KEY) {
      return `读取成功 · 状态 1 项 · 日期 ${entry.details.date || '未知'} · 已切换 ${entry.details.switchCount ?? '未知'} 次 · 最近展示 ${entry.details.recentQuoteCount ?? '未知'} 条`;
    }
    if (entry.key === CHECKIN_KEY) return `读取成功 · ${entry.recordCount} 条训练打卡`;
    if (entry.key === FAVORITES_KEY) return `读取成功 · ${entry.recordCount} 条收藏`;
    return `读取成功 · ${entry.recordCount} 项`;
  }

  function describeDatabase(database) {
    if (database.status === 'read-error') return '读取失败 · 数据库或对象仓库无法读取';
    if (!database.present) return '尚未创建 · 数据库记录数 0';
    return `读取成功 · 数据库版本 V${database.version} · 对象仓库 1 个`;
  }

  function describeBackgroundStore(database) {
    if (database.status === 'read-error') return '读取失败 · 无法统计图片数量';
    if (!database.present) return '尚未创建 · 图片数量 0';
    return `读取成功 · 图片数量 ${database.records.length}`;
  }

  function formatDatabaseKey(key) {
    if (key && key.type === 'string') return displayStorageName(key.value);
    return JSON.stringify(key);
  }

  function displayStorageName(name) {
    if (name === TRAINING_DB) return '训练记录数据库 · V1';
    if (name === TRAINING_STORE) return '训练记录';
    if (name === NOTES_DB) return '每日备注数据库 · V1';
    if (name === NOTES_STORE) return '每日备注';
    return STORAGE_DISPLAY_NAMES[name] || name;
  }

  function displayStorageReference(reference) {
    const separator = reference.indexOf('/');
    if (separator < 0) return displayStorageName(reference);
    const database = reference.slice(0, separator);
    const objectStore = reference.slice(separator + 1);
    return `${displayStorageName(database)} / ${displayStorageName(objectStore)}`;
  }

  function formatBytes(size) {
    return size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(2)} MB`;
  }

  function safeErrorMessage(error) {
    return error && typeof error.message === 'string' ? error.message : String(error || '未知错误');
  }
})();
