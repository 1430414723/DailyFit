// Recoverable, copy-only migration of the pre-profile data into the default user's namespace.
(() => {
  const MIGRATION_DATABASE = 'dailyfit.migrations.v1';
  const SNAPSHOTS_STORE = 'snapshots';
  const MARKERS_STORE = 'markers';
  const LEGACY_LOCAL_KEYS = ['dailyfit.checkins.v1', 'dailyfit.motivation.v1', 'dailyfit.motivation.favorites.v1'];
  const DATABASES = Object.freeze([
    { name: 'dailyfit.visuals.v1', stores: [{ name: 'backgrounds', keyPath: null, indexes: [] }] },
    { name: 'dailyfit.training.v1', stores: [{ name: 'sessions', keyPath: 'id', indexes: [['localDate', 'localDate', false], ['updatedAt', 'updatedAt', false], ['startedAt', 'startedAt', false]] }] },
    { name: 'dailyfit.notes.v1', stores: [{ name: 'dailyNotes', keyPath: 'id', indexes: [['localDate', 'localDate', true], ['updatedAt', 'updatedAt', false]] }] },
    { name: 'dailyfit.rest-days.v1', stores: [{ name: 'restDays', keyPath: 'id', indexes: [['localDate', 'localDate', true]] }] },
    { name: 'dailyfit.exercise-library.v1', stores: [
      { name: 'customExercises', keyPath: 'id', indexes: [['name', 'name', false], ['isActive', 'isActive', false]] },
      { name: 'historyMappings', keyPath: 'id', indexes: [['sourceNameSnapshot', 'sourceNameSnapshot', false], ['sourceMode', 'sourceMode', false], ['exerciseDefinitionId', 'exerciseDefinitionId', false]] }
    ] }
  ]);

  function createUserDataMigration(options = {}) {
    const indexedDBObject = options.indexedDB || globalThis.indexedDB;
    const storage = options.storage || globalThis.localStorage;
    const userContext = options.userContext || globalThis.DailyFitUserContext;
    const context = userContext?.context || userContext;
    const adapter = options.adapter || null;
    if (!context || typeof context.getUserDatabaseName !== 'function' || typeof context.getUserStorageKey !== 'function') throw new UserDataMigrationError('本地用户上下文未就绪。');
    if (!storage || (!adapter && (!indexedDBObject || typeof indexedDBObject.open !== 'function'))) throw new UserDataMigrationError('当前环境无法访问 IndexedDB；迁移已暂停，旧数据未改动。');
    let running = null;
    let status = { state: 'pending', domain: null, error: null };

    return Object.freeze({ runLegacyMigration, retry: runLegacyMigration, getStatus: () => ({ ...status }), getLegacySnapshot });

    async function runLegacyMigration() {
      if (running) return running;
      running = performMigration().catch((error) => {
        status = { state: 'error', domain: status.domain, error: error.message || String(error) };
        throw error;
      }).finally(() => { running = null; });
      return running;
    }

    async function performMigration() {
      status = { state: 'checking', domain: null, error: null };
      const marker = await getMarker('legacy-default-v1');
      if (marker?.state === 'complete') {
        status = { state: 'complete', domain: null, error: null };
        return marker;
      }

      const sources = await collectLegacySources();
      const snapshot = await getLegacySnapshot();
      if (!snapshot) await persistLegacySnapshot(sources);

      for (const key of LEGACY_LOCAL_KEYS) {
        status = { state: 'copying', domain: `localStorage/${key}`, error: null };
        const source = sources.localStorage.find((entry) => entry.key === key);
        if (source?.present) {
          const targetKey = context.getUserStorageKey(key, context.LEGACY_DEFAULT_USER_ID || 'default');
          const existing = storage.getItem(targetKey);
          if (existing !== null && existing !== source.raw) throw new UserDataMigrationError(`迁移冲突：${targetKey} 已有不同内容；旧数据和目标数据均已保留。`);
          if (existing === null) storage.setItem(targetKey, source.raw);
          if (storage.getItem(targetKey) !== source.raw) throw new UserDataMigrationError(`迁移校验失败：${targetKey} 内容不一致。`);
        }
        await setMarker(`legacy-default-v1/${key}`, { state: 'complete', count: source?.present ? 1 : 0 });
      }

      for (const definition of DATABASES) {
        status = { state: 'copying', domain: definition.name, error: null };
        const source = sources.databases.find((item) => item.name === definition.name);
        if (!source?.present) {
          await setMarker(`legacy-default-v1/${definition.name}`, { state: 'complete', count: 0, sourcePresent: false });
          continue;
        }
        const targetName = context.getUserDatabaseName(definition.name, context.LEGACY_DEFAULT_USER_ID || 'default');
        await copyAndVerifyDatabase(definition, source, targetName);
        await setMarker(`legacy-default-v1/${definition.name}`, { state: 'complete', count: source.stores.reduce((sum, store) => sum + store.records.length, 0), sourcePresent: true });
      }

      const complete = { state: 'complete', completedAt: new Date().toISOString(), sourceDatabaseCount: sources.databases.filter((item) => item.present).length, copiedCounts: Object.fromEntries(sources.databases.map((db) => [db.name, db.stores.reduce((sum, store) => sum + store.records.length, 0)])) };
      await setMarker('legacy-default-v1', complete);
      status = { state: 'complete', domain: null, error: null };
      return complete;
    }

    async function collectLegacySources() {
      if (adapter?.collectLegacySources) return adapter.collectLegacySources();
      const names = typeof indexedDBObject.databases === 'function' ? new Set((await indexedDBObject.databases()).map((item) => item.name)) : null;
      const localStorage = LEGACY_LOCAL_KEYS.map((key) => {
        const raw = storage.getItem(key);
        return { key, present: raw !== null, raw };
      });
      const databases = [];
      for (const definition of DATABASES) {
        if (names && !names.has(definition.name)) { databases.push({ name: definition.name, present: false, version: null, stores: definition.stores.map((store) => ({ name: store.name, records: [] })) }); continue; }
        const database = names ? await openExisting(indexedDBObject, definition.name) : await openLegacyDatabaseIfPresent(indexedDBObject, definition.name);
        if (!database) { databases.push({ name: definition.name, present: false, version: null, stores: definition.stores.map((store) => ({ name: store.name, records: [] })) }); continue; }
        try {
          const existingStores = definition.stores.filter((store) => database.objectStoreNames.contains(store.name));
          if (existingStores.length !== definition.stores.length) throw new UserDataMigrationError(`旧数据库 ${definition.name} 仓库结构不完整；已停止迁移。`);
          const stores = [];
          for (const storeDefinition of definition.stores) stores.push({ name: storeDefinition.name, records: await readStoreRecords(database, storeDefinition.name) });
          databases.push({ name: definition.name, present: true, version: database.version, stores });
        } finally { database.close(); }
      }
      return { localStorage, databases };
    }

    async function persistLegacySnapshot(sources) {
      if (adapter?.saveSnapshot) return adapter.saveSnapshot(sources);
      const database = await openMetadataDatabase(indexedDBObject);
      try {
        await runTransaction(database, SNAPSHOTS_STORE, 'readwrite', (store) => requestPromise(store.add({ id: 'legacy-default-v1', createdAt: new Date().toISOString(), sources })));
      } catch (error) {
        if (error?.name === 'ConstraintError') return;
        throw new UserDataMigrationError(`无法建立迁移前备份，迁移未开始：${error.message || String(error)}`);
      } finally { database.close(); }
    }

    async function getLegacySnapshot() {
      if (adapter?.getSnapshot) return adapter.getSnapshot();
      const database = await openMetadataDatabase(indexedDBObject);
      try { return await runTransaction(database, SNAPSHOTS_STORE, 'readonly', (store) => requestPromise(store.get('legacy-default-v1'))); }
      finally { database.close(); }
    }

    async function getMarker(id) {
      if (adapter?.getMarker) return adapter.getMarker(id);
      const database = await openMetadataDatabase(indexedDBObject);
      try { return await runTransaction(database, MARKERS_STORE, 'readonly', (store) => requestPromise(store.get(id))); }
      finally { database.close(); }
    }

    async function setMarker(id, value) {
      if (adapter?.setMarker) return adapter.setMarker(id, value);
      const database = await openMetadataDatabase(indexedDBObject);
      try { await runTransaction(database, MARKERS_STORE, 'readwrite', (store) => requestPromise(store.put({ id, ...value, updatedAt: new Date().toISOString() }))); }
      finally { database.close(); }
    }

    async function copyAndVerifyDatabase(definition, source, targetName) {
      if (adapter?.copyAndVerifyDatabase) return adapter.copyAndVerifyDatabase(definition, source, targetName);
      let target = await openTargetDatabase(indexedDBObject, targetName, definition);
      try {
        const targetStores = [];
        for (const storeDefinition of definition.stores) targetStores.push({ name: storeDefinition.name, records: await readStoreRecords(target, storeDefinition.name) });
        for (const sourceStore of source.stores) {
          const targetStore = targetStores.find((item) => item.name === sourceStore.name);
          for (const targetRecord of targetStore.records) {
            if (!sourceStore.records.some((sourceRecord) => keyEqual(sourceRecord.key, targetRecord.key))) throw new UserDataMigrationError(`迁移冲突：${targetName}/${targetStore.name} 有旧数据之外的记录；未覆盖或删除任何内容。`);
          }
        }
        const stores = definition.stores.map((item) => item.name);
        await runMultiStoreTransaction(target, stores, 'readwrite', (objectStores) => {
          for (const sourceStore of source.stores) for (const record of sourceStore.records) objectStores.get(sourceStore.name).put(record.value, ...(definition.stores.find((item) => item.name === sourceStore.name).keyPath ? [] : [record.key]));
        });
      } finally { target.close(); }

      target = await openExisting(indexedDBObject, targetName);
      try {
        for (const sourceStore of source.stores) {
          const copied = await readStoreRecords(target, sourceStore.name);
          if (copied.length !== sourceStore.records.length) throw new UserDataMigrationError(`迁移记录数量校验失败：${targetName}/${sourceStore.name}。`);
          for (const sourceRecord of sourceStore.records) {
            const actual = copied.find((record) => keyEqual(record.key, sourceRecord.key));
            if (!actual || !await valueEqual(sourceRecord.value, actual.value)) throw new UserDataMigrationError(`迁移内容校验失败：${targetName}/${sourceStore.name}。`);
          }
        }
      } finally { target.close(); }
    }
  }

  function openExisting(indexedDBObject, name) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBObject.open(name); } catch (error) { reject(error); return; }
      request.onblocked = () => reject(new UserDataMigrationError(`数据库 ${name} 被其他页面占用，迁移可重试。`));
      request.onerror = () => reject(request.error || new UserDataMigrationError(`无法读取数据库 ${name}。`));
      request.onsuccess = () => { const database = request.result; database.onversionchange = () => database.close(); resolve(database); };
    });
  }

  function openLegacyDatabaseIfPresent(indexedDBObject, name) {
    return new Promise((resolve, reject) => {
      let request;
      let createdDuringProbe = false;
      try { request = indexedDBObject.open(name); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        createdDuringProbe = true;
        try { request.transaction.abort(); } catch (_) {}
      };
      request.onerror = () => {
        if (createdDuringProbe) resolve(null);
        else reject(request.error || new UserDataMigrationError(`无法检查旧数据库 ${name}。`));
      };
      request.onblocked = () => reject(new UserDataMigrationError(`旧数据库 ${name} 被其他页面占用，迁移可重试。`));
      request.onsuccess = () => {
        if (createdDuringProbe) { request.result.close(); resolve(null); return; }
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
    });
  }

  function openTargetDatabase(indexedDBObject, name, definition) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBObject.open(name, 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          for (const storeDefinition of definition.stores) {
            const store = database.objectStoreNames.contains(storeDefinition.name) ? request.transaction.objectStore(storeDefinition.name) : database.createObjectStore(storeDefinition.name, storeDefinition.keyPath ? { keyPath: storeDefinition.keyPath } : undefined);
            for (const [indexName, keyPath, unique] of storeDefinition.indexes) if (!store.indexNames.contains(indexName)) store.createIndex(indexName, keyPath, { unique });
          }
        } catch (error) { try { request.transaction.abort(); } catch (_) {} reject(error); }
      };
      request.onblocked = () => reject(new UserDataMigrationError(`用户数据库 ${name} 被占用，迁移可重试。`));
      request.onerror = () => reject(request.error || new UserDataMigrationError(`无法准备用户数据库 ${name}。`));
      request.onsuccess = () => { const database = request.result; database.onversionchange = () => database.close(); resolve(database); };
    });
  }

  function openMetadataDatabase(indexedDBObject) {
    return new Promise((resolve, reject) => {
      let request;
      try { request = indexedDBObject.open(MIGRATION_DATABASE, 1); } catch (error) { reject(error); return; }
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(SNAPSHOTS_STORE)) database.createObjectStore(SNAPSHOTS_STORE, { keyPath: 'id' });
        if (!database.objectStoreNames.contains(MARKERS_STORE)) database.createObjectStore(MARKERS_STORE, { keyPath: 'id' });
      };
      request.onerror = () => reject(request.error || new UserDataMigrationError('无法打开迁移记录库。'));
      request.onblocked = () => reject(new UserDataMigrationError('迁移记录库被其他页面占用，迁移可重试。'));
      request.onsuccess = () => { const database = request.result; database.onversionchange = () => database.close(); resolve(database); };
    });
  }

  function readStoreRecords(database, storeName) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const keysRequest = store.getAllKeys();
      const valuesRequest = store.getAll();
      let keys, values;
      keysRequest.onsuccess = () => { keys = keysRequest.result; finish(); };
      valuesRequest.onsuccess = () => { values = valuesRequest.result; finish(); };
      keysRequest.onerror = valuesRequest.onerror = () => reject(transaction.error || new Error(`读取 ${storeName} 失败`));
      function finish() { if (keys && values) resolve(keys.map((key, index) => ({ key, value: values[index] }))); }
    });
  }

  function runTransaction(database, storeName, mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 事务失败。'));
      try { Promise.resolve(operation(transaction.objectStore(storeName))).then((value) => { result = value; }, (error) => { try { transaction.abort(); } catch (_) {} reject(error); }); }
      catch (error) { try { transaction.abort(); } catch (_) {} reject(error); }
    });
  }

  function runMultiStoreTransaction(database, names, mode, operation) {
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(names, mode);
      const stores = new Map(names.map((name) => [name, transaction.objectStore(name)]));
      transaction.oncomplete = resolve;
      transaction.onerror = transaction.onabort = () => reject(transaction.error || new Error('IndexedDB 迁移写入失败。'));
      try { operation(stores); } catch (error) { try { transaction.abort(); } catch (_) {} reject(error); }
    });
  }

  function requestPromise(request) { return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error || new Error('IndexedDB 请求失败。')); }); }
  function keyEqual(left, right) { return typeof left === 'number' && typeof right === 'number' ? left === right : String(left) === String(right); }
  async function valueEqual(left, right) {
    if (left instanceof Blob || right instanceof Blob) {
      if (!(left instanceof Blob) || !(right instanceof Blob) || left.size !== right.size || left.type !== right.type) return false;
      const a = new Uint8Array(await left.arrayBuffer()), b = new Uint8Array(await right.arrayBuffer());
      return a.length === b.length && a.every((byte, index) => byte === b[index]);
    }
    if (left instanceof Date || right instanceof Date) return left instanceof Date && right instanceof Date && left.getTime() === right.getTime();
    if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right) && left.length === right.length && (await Promise.all(left.map((value, index) => valueEqual(value, right[index])))).every(Boolean);
    if (left && right && typeof left === 'object' && typeof right === 'object') {
      const leftKeys = Object.keys(left).sort(), rightKeys = Object.keys(right).sort();
      if (leftKeys.join('\0') !== rightKeys.join('\0')) return false;
      for (const key of leftKeys) if (!await valueEqual(left[key], right[key])) return false;
      return true;
    }
    return Object.is(left, right);
  }

  class UserDataMigrationError extends Error { constructor(message) { super(message); this.name = 'UserDataMigrationError'; } }
  const api = Object.freeze({ MIGRATION_DATABASE, LEGACY_LOCAL_KEYS, DATABASES, createUserDataMigration, UserDataMigrationError });
  globalThis.DailyFitUserDataMigration = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document !== 'undefined' && globalThis.DailyFitUserContext?.context) {
    const migration = createUserDataMigration();
    const initialRun = migration.runLegacyMigration();
    globalThis.DailyFitUserDataMigration = Object.freeze({ ...api, migration, retry: migration.retry, getStatus: migration.getStatus });
    globalThis.DailyFitUserContext.setReady(initialRun);
    initialRun.catch(showMigrationFailure);
  }

  function showMigrationFailure(error) {
    const host = document.querySelector('.topbar-tools');
    if (!host) return;
    let banner = document.querySelector('#user-migration-error');
    if (!banner) { banner = document.createElement('div'); banner.id = 'user-migration-error'; banner.className = 'user-migration-error'; host.prepend(banner); }
    banner.replaceChildren();
    const message = document.createElement('span');
    message.textContent = `旧数据迁移未完成：${error.message || String(error)} 旧数据仍保留。`;
    const retry = document.createElement('button');
    retry.type = 'button'; retry.textContent = '重试迁移';
    retry.addEventListener('click', async () => {
      retry.disabled = true;
      try { const promise = globalThis.DailyFitUserDataMigration.retry(); globalThis.DailyFitUserContext.setReady(promise); await promise; globalThis.location.reload(); }
      catch (retryError) { showMigrationFailure(retryError); }
      finally { retry.disabled = false; }
    });
    banner.append(message, retry);
  }
})();
