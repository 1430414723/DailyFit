// Date-scoped rest-day markers stored independently from check-ins, notes, and sessions.
(() => {
  const DATABASE_NAME = 'dailyfit.rest-days.v1';
  const DATABASE_VERSION = 1;
  const OBJECT_STORE = 'restDays';
  const LOCAL_DATE_INDEX = 'localDate';
  const api = Object.freeze({ DATABASE_NAME, DATABASE_VERSION, OBJECT_STORE, LOCAL_DATE_INDEX, createRestDaysStore });
  globalThis.DailyFitRestDaysStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createRestDaysStore(options = {}) {
    const indexedDBObject = options.indexedDB || globalThis.indexedDB;
    const cryptoObject = options.crypto || globalThis.crypto;
    const now = typeof options.now === 'function' ? options.now : () => new Date();
    const userId = options.userId || globalThis.DailyFitUserContext?.getCurrentUserId?.() || null;
    const databaseName = scopedDatabaseName(DATABASE_NAME, userId);
    const open = () => openDatabase(indexedDBObject, databaseName);
    return Object.freeze({ getByDate, getAll, markRestDay, deleteByDate });

    async function getByDate(localDate) {
      assertLocalDate(localDate);
      const database = await open();
      try {
        return await runTransaction(database, 'readonly', (store, setResult, fail) => {
          const request = store.index(LOCAL_DATE_INDEX).get(localDate);
          request.onsuccess = () => setResult(request.result ? cloneRecord(request.result) : null);
          request.onerror = () => fail(request.error || new RestDaysStoreError('读取休息日标记失败。'));
        });
      } finally { database.close(); }
    }

    async function getAll() {
      const database = await open();
      try {
        return await runTransaction(database, 'readonly', (store, setResult, fail) => {
          const request = store.getAll();
          request.onsuccess = () => {
            try { setResult(request.result.map(cloneRecord)); }
            catch (error) { fail(error); }
          };
          request.onerror = () => fail(request.error || new RestDaysStoreError('读取休息日列表失败。'));
        });
      } finally { database.close(); }
    }

    async function markRestDay(localDate) {
      assertLocalDate(localDate);
      const database = await open();
      try {
        return await runTransaction(database, 'readwrite', (store, setResult, fail) => {
          const lookup = store.index(LOCAL_DATE_INDEX).get(localDate);
          lookup.onerror = () => fail(lookup.error || new RestDaysStoreError('检查休息日唯一性失败。'));
          lookup.onsuccess = () => {
            try {
              if (lookup.result) { setResult(cloneRecord(lookup.result)); return; }
              const timestamp = now();
              const createdAt = timestamp instanceof Date ? timestamp.toISOString() : new Date(timestamp).toISOString();
              const record = { id: createId(cryptoObject), localDate, createdAt };
              const write = store.add(record);
              write.onsuccess = () => setResult(cloneRecord(record));
              write.onerror = () => fail(write.error || new RestDaysStoreError('保存休息日标记失败。'));
            } catch (error) { fail(error); }
          };
        });
      } finally { database.close(); }
    }

    async function deleteByDate(localDate) {
      assertLocalDate(localDate);
      const database = await open();
      try {
        return await runTransaction(database, 'readwrite', (store, setResult, fail) => {
          const lookup = store.index(LOCAL_DATE_INDEX).get(localDate);
          lookup.onerror = () => fail(lookup.error || new RestDaysStoreError('查找待删除休息日标记失败。'));
          lookup.onsuccess = () => {
            if (!lookup.result) { setResult(false); return; }
            const request = store.delete(lookup.result.id);
            request.onsuccess = () => setResult(true);
            request.onerror = () => fail(request.error || new RestDaysStoreError('删除休息日标记失败。'));
          };
        });
      } finally { database.close(); }
    }
  }

  function openDatabase(indexedDBObject, databaseName = DATABASE_NAME) {
    return new Promise((resolve, reject) => {
      if (!indexedDBObject || typeof indexedDBObject.open !== 'function') {
        reject(new RestDaysStoreError('当前环境无法访问 IndexedDB。'));
        return;
      }
      let request;
      let settled = false;
      const fail = (error) => { if (settled) return; settled = true; reject(error); };
      try { request = indexedDBObject.open(databaseName, DATABASE_VERSION); }
      catch (error) { fail(new RestDaysStoreError(`无法打开休息日数据库：${safeErrorMessage(error)}`)); return; }
      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          const store = database.objectStoreNames.contains(OBJECT_STORE)
            ? request.transaction.objectStore(OBJECT_STORE)
            : database.createObjectStore(OBJECT_STORE, { keyPath: 'id' });
          if (!store.indexNames.contains(LOCAL_DATE_INDEX)) store.createIndex(LOCAL_DATE_INDEX, 'localDate', { unique: true });
        } catch (error) {
          try { request.transaction.abort(); } catch (_) {}
          fail(new RestDaysStoreError(`休息日数据库升级失败：${safeErrorMessage(error)}`));
        }
      };
      request.onblocked = () => fail(new RestDaysStoreError('休息日数据库升级被其他页面阻塞。请关闭旧版 DailyFit 页面后重试。'));
      request.onerror = () => fail(new RestDaysStoreError(`无法打开休息日数据库：${safeErrorMessage(request.error || '未知错误')}`));
      request.onsuccess = () => {
        if (settled) { request.result.close(); return; }
        settled = true;
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
    });
  }

  function runTransaction(database, mode, operation) {
    return new Promise((resolve, reject) => {
      let transaction;
      let result;
      let operationError = null;
      let settled = false;
      const fail = (error) => {
        operationError = operationError || error;
        try { transaction?.abort(); } catch (_) {}
      };
      const setResult = (value) => { result = value; };
      const rejectOnce = (error) => { if (settled) return; settled = true; reject(error); };
      try {
        transaction = database.transaction(OBJECT_STORE, mode);
        const store = transaction.objectStore(OBJECT_STORE);
        operation(store, setResult, fail);
      } catch (error) { rejectOnce(new RestDaysStoreError(`休息日数据库事务失败：${safeErrorMessage(error)}`)); return; }
      transaction.oncomplete = () => {
        if (operationError) { rejectOnce(operationError); return; }
        if (settled) return;
        settled = true;
        resolve(result);
      };
      transaction.onerror = () => fail(transaction.error || new RestDaysStoreError('休息日数据库事务失败。'));
      transaction.onabort = () => rejectOnce(operationError || transaction.error || new RestDaysStoreError('休息日数据库事务已中止。'));
    });
  }

  function assertLocalDate(localDate) {
    if (typeof localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new RestDaysStoreError('休息日日期必须是 YYYY-MM-DD。');
    const [year, month, day] = localDate.split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) throw new RestDaysStoreError('休息日日期不是有效的 YYYY-MM-DD 日历日期。');
  }

  function createId(cryptoObject) {
    if (!cryptoObject || typeof cryptoObject.randomUUID !== 'function') throw new RestDaysStoreError('当前浏览器无法生成安全的休息日 ID。');
    return cryptoObject.randomUUID();
  }

  function cloneRecord(record) {
    if (!record || typeof record.id !== 'string' || !record.id || typeof record.localDate !== 'string' || typeof record.createdAt !== 'string') {
      throw new RestDaysStoreError('休息日数据库中存在无效记录。');
    }
    return { id: record.id, localDate: record.localDate, createdAt: record.createdAt };
  }

  function safeErrorMessage(error) { return error && error.message ? error.message : String(error); }
  function scopedDatabaseName(baseName, userId) {
    if (!userId) return baseName;
    const context = globalThis.DailyFitUserContext;
    if (context?.getUserDatabaseName) return context.getUserDatabaseName(baseName, userId);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(userId)) throw new Error('本地用户 ID 无效。');
    return `${baseName}.user.${userId}`;
  }
  class RestDaysStoreError extends Error { constructor(message) { super(message); this.name = 'RestDaysStoreError'; } }
})();
