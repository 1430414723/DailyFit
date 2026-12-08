// Independent local-day note storage. This module never reads check-ins or training sessions.
(() => {
  const DATABASE_NAME = 'dailyfit.notes.v1';
  const DATABASE_VERSION = 1;
  const OBJECT_STORE = 'dailyNotes';
  const INDEXES = Object.freeze([
    { name: 'localDate', keyPath: 'localDate', options: { unique: true } },
    { name: 'updatedAt', keyPath: 'updatedAt', options: { unique: false } }
  ]);

  const api = Object.freeze({ DATABASE_NAME, DATABASE_VERSION, OBJECT_STORE, INDEXES, createDailyNotesStore });
  globalThis.DailyFitDailyNotesStore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createDailyNotesStore(options = {}) {
    const indexedDBObject = options.indexedDB || globalThis.indexedDB;
    const clock = typeof options.clock === 'function' ? options.clock : () => new Date().toISOString();
    const idFactory = typeof options.idFactory === 'function' ? options.idFactory : createStableId;
    const userId = options.userId || globalThis.DailyFitUserContext?.getCurrentUserId?.() || null;
    const databaseName = scopedDatabaseName(DATABASE_NAME, userId);

    // Keep the original method names for compatibility, with concise aliases for UI modules.
    return Object.freeze({
      getNoteByDate,
      saveNote,
      deleteNote,
      getByDate: getNoteByDate,
      upsert: saveNote,
      deleteByDate: deleteNote
    });

    async function getNoteByDate(localDate) {
      assertLocalDate(localDate);
      return runTransaction('readonly', (store, setResult, fail) => {
        let index;
        try { index = store.index('localDate'); }
        catch (error) { fail(new DailyNotesStoreError(`每日备注数据库缺少 localDate 查询索引：${safeErrorMessage(error)}`)); return; }
        const request = index.get(localDate);
        request.onerror = () => fail(request.error || new DailyNotesStoreError('读取每日备注失败。'));
        request.onsuccess = () => setResult(request.result === undefined ? null : cloneDailyNote(request.result));
      });
    }

    async function saveNote(localDate, note) {
      assertLocalDate(localDate);
      if (typeof note !== 'string') throw new DailyNotesStoreError('每日备注必须是字符串。');
      const normalizedNote = note.trim();
      return runTransaction('readwrite', (store, setResult, fail) => {
        let index;
        try { index = store.index('localDate'); }
        catch (error) { fail(new DailyNotesStoreError(`每日备注数据库缺少 localDate 查询索引：${safeErrorMessage(error)}`)); return; }
        const findRequest = index.get(localDate);
        findRequest.onerror = () => fail(findRequest.error || new DailyNotesStoreError('读取待更新每日备注失败。'));
        findRequest.onsuccess = () => {
          const current = findRequest.result;
          if (!normalizedNote) {
            if (!current) { setResult(null); return; }
            const deleteRequest = store.delete(current.id);
            deleteRequest.onsuccess = () => setResult(null);
            deleteRequest.onerror = () => fail(deleteRequest.error || new DailyNotesStoreError('清空每日备注失败。'));
            return;
          }

          try {
            const timestamp = normalizeTimestamp(clock());
            const record = current
              ? { id: current.id, localDate, note: normalizedNote, createdAt: current.createdAt, updatedAt: timestamp }
              : { id: createId(idFactory), localDate, note: normalizedNote, createdAt: timestamp, updatedAt: timestamp };
            assertValidDailyNote(record);
            const writeRequest = current ? store.put(record) : store.add(record);
            writeRequest.onsuccess = () => setResult(cloneDailyNote(record));
            writeRequest.onerror = () => fail(writeRequest.error || new DailyNotesStoreError('保存每日备注失败。'));
          } catch (error) { fail(error); }
        };
      });
    }

    async function deleteNote(localDate) {
      assertLocalDate(localDate);
      return runTransaction('readwrite', (store, setResult, fail) => {
        let index;
        try { index = store.index('localDate'); }
        catch (error) { fail(new DailyNotesStoreError(`每日备注数据库缺少 localDate 查询索引：${safeErrorMessage(error)}`)); return; }
        const findRequest = index.get(localDate);
        findRequest.onerror = () => fail(findRequest.error || new DailyNotesStoreError('读取待删除每日备注失败。'));
        findRequest.onsuccess = () => {
          if (findRequest.result === undefined) { setResult(false); return; }
          const deleteRequest = store.delete(findRequest.result.id);
          deleteRequest.onsuccess = () => setResult(true);
          deleteRequest.onerror = () => fail(deleteRequest.error || new DailyNotesStoreError('删除每日备注失败。'));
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
          transaction = database.transaction(OBJECT_STORE, mode);
          transaction.oncomplete = () => {
            if (operationError) rejectOnce(operationError);
            else if (!settled) { settled = true; close(); resolve(result); }
          };
          transaction.onerror = () => {
            operationError = operationError || transaction.error || new DailyNotesStoreError('每日备注数据库事务失败。');
          };
          transaction.onabort = () => rejectOnce(operationError || transaction.error || new DailyNotesStoreError('每日备注数据库事务已中止。'));
          operation(transaction.objectStore(OBJECT_STORE), (value) => { result = value; }, fail);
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
    if (!indexedDBObject || typeof indexedDBObject.open !== 'function') return Promise.reject(new DailyNotesStoreError('当前环境无法访问 IndexedDB。'));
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
      catch (error) { rejectOnce(new DailyNotesStoreError(`无法打开每日备注数据库：${safeErrorMessage(error)}`)); return; }

      request.onupgradeneeded = () => {
        try {
          const database = request.result;
          const upgradeTransaction = request.transaction;
          const store = database.objectStoreNames.contains(OBJECT_STORE)
            ? upgradeTransaction.objectStore(OBJECT_STORE)
            : database.createObjectStore(OBJECT_STORE, { keyPath: 'id' });
          for (const index of INDEXES) {
            if (!store.indexNames.contains(index.name)) store.createIndex(index.name, index.keyPath, index.options);
          }
        } catch (error) {
          openError = new DailyNotesStoreError(`每日备注数据库升级失败：${safeErrorMessage(error)}`);
          try { request.transaction.abort(); } catch (_) { rejectOnce(openError); }
        }
      };
      request.onblocked = () => rejectOnce(new DailyNotesStoreError('每日备注数据库升级被其他页面阻塞。请关闭旧版 DailyFit 页面后重试。'));
      request.onerror = () => rejectOnce(openError || new DailyNotesStoreError(`无法打开每日备注数据库：${safeErrorMessage(request.error || '未知错误')}`));
      request.onsuccess = () => {
        const database = request.result;
        if (settled) { try { database.close(); } catch (_) {} return; }
        database.onversionchange = () => { try { database.close(); } catch (_) {} };
        settled = true;
        resolve(database);
      };
    });
  }

  function assertLocalDate(localDate) {
    if (typeof localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new DailyNotesStoreError('每日备注日期必须是 YYYY-MM-DD。');
    const [year, month, day] = localDate.split('-').map(Number);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) throw new DailyNotesStoreError('每日备注日期不是有效的 YYYY-MM-DD 日历日期。');
  }

  function assertValidDailyNote(record) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new DailyNotesStoreError('每日备注记录无效。');
    if (typeof record.id !== 'string' || !record.id.trim()) throw new DailyNotesStoreError('每日备注 ID 必须是非空字符串。');
    assertLocalDate(record.localDate);
    if (typeof record.note !== 'string' || !record.note.trim()) throw new DailyNotesStoreError('每日备注内容不能为空。');
    normalizeTimestamp(record.createdAt);
    normalizeTimestamp(record.updatedAt);
  }

  function cloneDailyNote(record) {
    assertValidDailyNote(record);
    return { id: record.id, localDate: record.localDate, note: record.note, createdAt: record.createdAt, updatedAt: record.updatedAt };
  }

  function createId(idFactory) {
    const id = idFactory();
    if (typeof id !== 'string' || !id.trim()) throw new DailyNotesStoreError('无法生成每日备注稳定 ID。');
    return id;
  }

  function createStableId() {
    const cryptoObject = globalThis.crypto;
    if (!cryptoObject || typeof cryptoObject.randomUUID !== 'function') throw new DailyNotesStoreError('当前浏览器无法生成安全的每日备注 ID。');
    return cryptoObject.randomUUID();
  }

  function normalizeTimestamp(value) {
    if (value instanceof Date) value = value.toISOString();
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
      throw new DailyNotesStoreError('每日备注时间戳必须是有效的 ISO 8601 时间。');
    }
    return value;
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

  class DailyNotesStoreError extends Error {
    constructor(message) { super(message); this.name = 'DailyNotesStoreError'; }
  }
})();
