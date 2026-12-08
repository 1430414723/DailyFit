// IndexedDB repository for training sessions. It never touches check-in or visual storage.
(() => {
  const DATABASE_NAME = 'dailyfit.training.v1';
  const DATABASE_VERSION = 1;
  const SESSION_STORE = 'sessions';
  const INDEXES = Object.freeze([
    { name: 'localDate', keyPath: 'localDate', options: { unique: false } },
    { name: 'updatedAt', keyPath: 'updatedAt', options: { unique: false } },
    { name: 'startedAt', keyPath: 'startedAt', options: { unique: false } }
  ]);

  const api = Object.freeze({
    DATABASE_NAME,
    DATABASE_VERSION,
    SESSION_STORE,
    INDEXES,
    createTrainingStore
  });

  globalThis.DailyFitTrainingStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createTrainingStore(options = {}) {
    const indexedDBObject = options.indexedDB || globalThis.indexedDB;
    const records = options.trainingRecords || globalThis.DailyFitTrainingRecords;
    const clock = typeof options.clock === 'function' ? options.clock : () => new Date().toISOString();
    const idFactory = options.idFactory;
    const userId = options.userId || globalThis.DailyFitUserContext?.getCurrentUserId?.() || null;
    const databaseName = scopedDatabaseName(DATABASE_NAME, userId);
    if (!records || typeof records.createSession !== 'function' || typeof records.assertValidSession !== 'function') {
      throw new TrainingStoreError('缺少 DailyFitTrainingRecords 模型模块。');
    }

    return Object.freeze({
      createSession,
      getSession,
      getAllSessions,
      getSessionsByDate,
      updateSession,
      deleteSession
    });

    async function createSession(input) {
      const session = records.createSession(input, { now: clock(), idFactory });
      return runTransaction('readwrite', (store, setResult, fail) => {
        const request = store.add(session);
        request.onsuccess = () => setResult(records.cloneSession(session));
        request.onerror = () => fail(request.error || new Error('新增训练记录失败。'));
      });
    }

    async function getSession(id) {
      requireId(id);
      return runTransaction('readonly', (store, setResult, fail) => {
        const request = store.get(id);
        request.onsuccess = () => setResult(request.result === undefined ? null : records.cloneSession(request.result));
        request.onerror = () => fail(request.error || new Error('读取训练记录失败。'));
      });
    }

    async function getAllSessions() {
      return runTransaction('readonly', (store, setResult, fail) => {
        const request = store.getAll();
        request.onsuccess = () => setResult(sortSessions(request.result || []).map(records.cloneSession));
        request.onerror = () => fail(request.error || new Error('读取训练记录列表失败。'));
      });
    }

    async function getSessionsByDate(localDate) {
      if (!records.isValidLocalDate(localDate)) throw new TrainingStoreError('查询日期必须是有效的 YYYY-MM-DD 日历日期。');
      return runTransaction('readonly', (store, setResult, fail) => {
        let index;
        try { index = store.index('localDate'); }
        catch (error) { fail(new TrainingStoreError(`训练数据库缺少 localDate 查询索引：${safeErrorMessage(error)}`)); return; }
        const request = index.getAll(localDate);
        request.onsuccess = () => setResult(sortSessions(request.result || []).map(records.cloneSession));
        request.onerror = () => fail(request.error || new Error('按日期读取训练记录失败。'));
      });
    }

    async function updateSession(id, changes) {
      requireId(id);
      if (!isObject(changes)) throw new TrainingStoreError('更新内容必须是对象。');
      if (Object.prototype.hasOwnProperty.call(changes, 'id') && changes.id !== id) throw new TrainingStoreError('训练记录 ID 不可在更新时更改。');
      return runTransaction('readwrite', (store, setResult, fail) => {
        const request = store.get(id);
        request.onerror = () => fail(request.error || new Error('读取待更新训练记录失败。'));
        request.onsuccess = () => {
          if (request.result === undefined) { setResult(null); return; }
          try {
            const current = request.result;
            const updatedAt = clock();
            const updated = records.createSession({ ...current, ...changes, id, createdAt: current.createdAt, updatedAt }, { now: updatedAt, idFactory });
            const putRequest = store.put(updated);
            putRequest.onsuccess = () => setResult(records.cloneSession(updated));
            putRequest.onerror = () => fail(putRequest.error || new Error('保存训练记录更新失败。'));
          } catch (error) { fail(error); }
        };
      });
    }

    async function deleteSession(id) {
      requireId(id);
      return runTransaction('readwrite', (store, setResult, fail) => {
        const request = store.get(id);
        request.onerror = () => fail(request.error || new Error('读取待删除训练记录失败。'));
        request.onsuccess = () => {
          if (request.result === undefined) { setResult(false); return; }
          const deleteRequest = store.delete(id);
          deleteRequest.onsuccess = () => setResult(true);
          deleteRequest.onerror = () => fail(deleteRequest.error || new Error('删除训练记录失败。'));
        };
      });
    }

    async function runTransaction(mode, operation) {
      const database = await openDatabase(indexedDBObject, databaseName);
      return new Promise((resolve, reject) => {
        let transaction;
        let result;
        let operationError = null;
        let settled = false;
        const close = () => { try { database.close(); } catch (_) {} };
        const rejectOnce = (error) => {
          if (settled) return;
          settled = true;
          close();
          reject(error);
        };
        const fail = (error) => {
          operationError = error instanceof Error ? error : new Error(String(error));
          try { transaction.abort(); } catch (_) { rejectOnce(operationError); }
        };
        try {
          transaction = database.transaction(SESSION_STORE, mode);
          transaction.oncomplete = () => {
            if (operationError) rejectOnce(operationError);
            else if (!settled) { settled = true; close(); resolve(result); }
          };
          transaction.onerror = () => {
            operationError = operationError || transaction.error || new TrainingStoreError('训练数据库事务失败。');
          };
          transaction.onabort = () => rejectOnce(operationError || transaction.error || new TrainingStoreError('训练数据库事务已中止。'));
          operation(transaction.objectStore(SESSION_STORE), (value) => { result = value; }, fail);
        } catch (error) {
          operationError = error;
          if (transaction) {
            try { transaction.abort(); } catch (_) { rejectOnce(error); }
          } else rejectOnce(error);
        }
      });
    }
  }

  function openDatabase(indexedDBObject, databaseName = DATABASE_NAME) {
    if (!indexedDBObject || typeof indexedDBObject.open !== 'function') return Promise.reject(new TrainingStoreError('当前环境无法访问 IndexedDB。'));
    return new Promise((resolve, reject) => {
      let request;
      let settled = false;
      let openError = null;
      const rejectOnce = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      try { request = indexedDBObject.open(databaseName, DATABASE_VERSION); }
      catch (error) { rejectOnce(new TrainingStoreError(`无法打开训练数据库：${safeErrorMessage(error)}`)); return; }

      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          const upgradeTransaction = request.transaction;
          const store = database.objectStoreNames.contains(SESSION_STORE)
            ? upgradeTransaction.objectStore(SESSION_STORE)
            : database.createObjectStore(SESSION_STORE, { keyPath: 'id' });
          for (const index of INDEXES) {
            if (!store.indexNames.contains(index.name)) store.createIndex(index.name, index.keyPath, index.options);
          }
        } catch (error) {
          openError = new TrainingStoreError(`训练数据库升级失败：${safeErrorMessage(error)}`);
          try { request.transaction.abort(); } catch (_) { rejectOnce(openError); }
        }
      };
      request.onblocked = () => rejectOnce(new TrainingStoreError('训练数据库升级被其他页面阻塞。请关闭旧版 DailyFit 页面后重试。'));
      request.onerror = () => rejectOnce(openError || new TrainingStoreError(`无法打开训练数据库：${safeErrorMessage(request.error || '未知错误')}`));
      request.onsuccess = () => {
        const database = request.result;
        if (settled) { try { database.close(); } catch (_) {} return; }
        database.onversionchange = () => {
          try { database.close(); } catch (_) {}
        };
        settled = true;
        resolve(database);
      };
    });
  }

  function sortSessions(sessions) {
    return [...sessions].sort((left, right) => {
      const dateOrder = right.localDate.localeCompare(left.localDate);
      if (dateOrder) return dateOrder;
      const leftTime = left.startedAt || left.createdAt;
      const rightTime = right.startedAt || right.createdAt;
      return leftTime.localeCompare(rightTime) || left.id.localeCompare(right.id);
    });
  }

  function requireId(id) {
    if (typeof id !== 'string' || !id.trim()) throw new TrainingStoreError('训练记录 ID 必须是非空字符串。');
  }

  function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function safeErrorMessage(error) {
    return error && typeof error.message === 'string' ? error.message : String(error);
  }

  function scopedDatabaseName(baseName, userId) {
    if (!userId) return baseName;
    const context = globalThis.DailyFitUserContext;
    if (context?.getUserDatabaseName) return context.getUserDatabaseName(baseName, userId);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) throw new Error('本地用户 ID 无效。');
    return `${baseName}.user.${userId}`;
  }

  class TrainingStoreError extends Error {
    constructor(message) {
      super(message);
      this.name = 'TrainingStoreError';
    }
  }
})();
