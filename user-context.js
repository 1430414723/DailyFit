// Local profile registry and per-user storage namespace helpers.
(() => {
  const USERS_KEY = 'dailyfit.users.v1';
  const CURRENT_USER_KEY = 'dailyfit.current-user.v1';
  const LEGACY_DEFAULT_USER_ID = 'default';

  function createUserContext(options = {}) {
    const storage = options.storage || globalThis.localStorage;
    const cryptoObject = options.crypto || globalThis.crypto;
    const idFactory = options.idFactory || (() => `user-${cryptoObject.randomUUID()}`);
    if (!storage) throw new UserContextError('本地用户列表需要 localStorage。');
    let users = loadUsers();
    let currentUserId = loadCurrentUserId();
    let ready = Promise.resolve({ status: 'ready', migrated: false });

    return Object.freeze({
      USERS_KEY,
      CURRENT_USER_KEY,
      LEGACY_DEFAULT_USER_ID,
      getUsers,
      getActiveUsers,
      getCurrentUser,
      getCurrentUserId,
      setCurrentUser,
      createUser,
      renameUser,
      archiveUser,
      restoreUser,
      getUserStorageKey,
      getUserDatabaseName,
      mountUserSwitcher,
      getReady: () => ready,
      setReady
    });

    function loadUsers() {
      let parsed;
      try { parsed = JSON.parse(storage.getItem(USERS_KEY) || 'null'); }
      catch (error) { throw new UserContextError(`本地用户列表无法读取：${error.message || String(error)}`); }
      if (parsed === null) {
        const seeded = [{ id: LEGACY_DEFAULT_USER_ID, name: '默认用户', createdAt: timestamp(options.clock), updatedAt: timestamp(options.clock), isArchived: false }];
        storage.setItem(USERS_KEY, JSON.stringify(seeded));
        return seeded;
      }
      if (!Array.isArray(parsed) || parsed.some((user) => !validUser(user))) throw new UserContextError('本地用户列表格式无效；为保护现有数据，已停止初始化。');
      if (!parsed.some((user) => user.id === LEGACY_DEFAULT_USER_ID)) parsed.unshift({ id: LEGACY_DEFAULT_USER_ID, name: '默认用户', createdAt: timestamp(options.clock), updatedAt: timestamp(options.clock), isArchived: false });
      return parsed;
    }

    function loadCurrentUserId() {
      const requested = storage.getItem(CURRENT_USER_KEY);
      const selected = users.find((user) => user.id === requested && !user.isArchived) || users.find((user) => user.id === LEGACY_DEFAULT_USER_ID);
      storage.setItem(CURRENT_USER_KEY, selected.id);
      return selected.id;
    }

    function getUsers() { return clone(users); }
    function getActiveUsers() { return clone(users.filter((user) => !user.isArchived)); }
    function getCurrentUser() { return clone(users.find((user) => user.id === currentUserId)); }
    function getCurrentUserId() { return currentUserId; }

    function setCurrentUser(id) {
      const user = users.find((item) => item.id === id && !item.isArchived);
      if (!user) throw new UserContextError('找不到可用的本地用户。');
      currentUserId = user.id;
      storage.setItem(CURRENT_USER_KEY, currentUserId);
      return clone(user);
    }

    function createUser(name) {
      const normalized = normalizeName(name);
      const id = idFactory();
      if (!normalized) throw new UserContextError('用户名称不能为空。');
      if (typeof id !== 'string' || !/^user-[A-Za-z0-9_-]{8,100}$/.test(id) || users.some((user) => user.id === id)) throw new UserContextError('无法生成唯一的本地用户 ID。');
      const now = timestamp(options.clock);
      const user = { id, name: normalized, createdAt: now, updatedAt: now, isArchived: false };
      users.push(user);
      saveUsers();
      return clone(user);
    }

    function renameUser(id, name) {
      const normalized = normalizeName(name);
      if (!normalized) throw new UserContextError('用户名称不能为空。');
      const user = requireUser(id);
      user.name = normalized;
      user.updatedAt = timestamp(options.clock);
      saveUsers();
      return clone(user);
    }

    function archiveUser(id) {
      const user = requireUser(id);
      if (user.id === LEGACY_DEFAULT_USER_ID) throw new UserContextError('默认用户不能删除。');
      user.isArchived = true;
      user.updatedAt = timestamp(options.clock);
      saveUsers();
      if (currentUserId === user.id) setCurrentUser(LEGACY_DEFAULT_USER_ID);
      return clone(user);
    }

    function restoreUser(id) {
      const user = requireUser(id);
      user.isArchived = false;
      user.updatedAt = timestamp(options.clock);
      saveUsers();
      return clone(user);
    }

    function getUserStorageKey(baseKey, userId = currentUserId) {
      validateUserId(userId);
      if (typeof baseKey !== 'string' || !baseKey.trim()) throw new UserContextError('存储键无效。');
      return `${baseKey}.user.${userId}`;
    }

    function getUserDatabaseName(baseName, userId = currentUserId) {
      validateUserId(userId);
      if (typeof baseName !== 'string' || !baseName.startsWith('dailyfit.')) throw new UserContextError('DailyFit 数据库名称无效。');
      return `${baseName}.user.${userId}`;
    }

    function getReady() { return ready; }
    function setReady(promise) { ready = Promise.resolve(promise); return ready; }

    function requireUser(id) {
      const user = users.find((item) => item.id === id);
      if (!user) throw new UserContextError('找不到本地用户。');
      return user;
    }

    function saveUsers() { storage.setItem(USERS_KEY, JSON.stringify(users)); }
  }

  function validUser(user) {
    return Boolean(user && typeof user === 'object' && !Array.isArray(user)
      && typeof user.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(user.id)
      && typeof user.name === 'string' && user.name.trim()
      && typeof user.createdAt === 'string' && Number.isFinite(Date.parse(user.createdAt))
      && typeof user.updatedAt === 'string' && Number.isFinite(Date.parse(user.updatedAt))
      && typeof user.isArchived === 'boolean');
  }

  function validateUserId(id) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new UserContextError('本地用户 ID 无效。');
  }

  function normalizeName(name) {
    return typeof name === 'string' ? name.trim().slice(0, 60) : '';
  }

  function timestamp(clock) {
    const value = typeof clock === 'function' ? clock() : new Date();
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new UserContextError('本地用户时间无效。');
    return date.toISOString();
  }

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function mountUserSwitcher(documentObject, userContext = globalThis.DailyFitUserContext?.context) {
    if (!documentObject || !userContext) return null;
    const host = documentObject.querySelector('.topbar-tools');
    if (!host) return null;
    const tools = documentObject.createElement('div');
    tools.className = 'dailyfit-user-tools';
    const label = documentObject.createElement('label');
    label.className = 'dailyfit-user-label';
    label.append(documentObject.createTextNode('本地用户 '));
    const select = documentObject.createElement('select');
    select.className = 'dailyfit-user-select';
    select.setAttribute('aria-label', '切换 DailyFit 本地用户');
    const fillOptions = () => {
      const active = userContext.getActiveUsers().map((user) => {
        const option = documentObject.createElement('option');
        option.value = user.id;
        option.textContent = user.name;
        option.selected = user.id === userContext.getCurrentUserId();
        return option;
      });
      const archived = userContext.getUsers().filter((user) => user.isArchived);
      if (archived.length) {
        const group = documentObject.createElement('optgroup');
        group.label = '已删除（数据保留）';
        archived.forEach((user) => {
          const option = documentObject.createElement('option');
          option.value = `restore:${user.id}`;
          option.textContent = `恢复：${user.name}`;
          group.append(option);
        });
        active.push(group);
      }
      select.replaceChildren(...active);
    };
    fillOptions();
    label.append(select);
    const add = makeButton('添加用户');
    const rename = makeButton('改名');
    const archive = makeButton('删除用户');
    const note = documentObject.createElement('span');
    note.className = 'dailyfit-user-note';
    note.textContent = '仅数据隔离，不是安全认证或加密';
    tools.append(label, add, rename, archive, note);
    host.prepend(tools);

    select.addEventListener('change', () => {
      try {
        if (select.value.startsWith('restore:')) {
          const id = select.value.slice(8);
          const user = userContext.getUsers().find((item) => item.id === id);
          if (!globalThis.confirm(`恢复「${user?.name || '该用户'}」及其保留的数据？`)) { fillOptions(); return; }
          userContext.restoreUser(id);
          userContext.setCurrentUser(id);
        } else userContext.setCurrentUser(select.value);
        globalThis.location?.reload();
      } catch (error) { globalThis.alert?.(error.message || String(error)); fillOptions(); }
    });
    add.addEventListener('click', () => {
      const name = globalThis.prompt?.('输入新用户显示名称：');
      if (name === null || name === undefined) return;
      try { const user = userContext.createUser(name); userContext.setCurrentUser(user.id); globalThis.location?.reload(); }
      catch (error) { globalThis.alert?.(error.message || String(error)); }
    });
    rename.addEventListener('click', () => {
      const current = userContext.getCurrentUser();
      const name = globalThis.prompt?.('修改显示名称：', current.name);
      if (name === null || name === undefined) return;
      try { userContext.renameUser(current.id, name); fillOptions(); }
      catch (error) { globalThis.alert?.(error.message || String(error)); }
    });
    archive.addEventListener('click', () => {
      const current = userContext.getCurrentUser();
      if (current.id === LEGACY_DEFAULT_USER_ID) { globalThis.alert?.('默认用户不能删除。'); return; }
      if (!globalThis.confirm(`删除「${current.name}」？为保护数据，本地数据库不会清除；可从“已删除”列表恢复。`)) return;
      try { userContext.archiveUser(current.id); globalThis.location?.reload(); }
      catch (error) { globalThis.alert?.(error.message || String(error)); }
    });

    function makeButton(text) {
      const button = documentObject.createElement('button');
      button.type = 'button';
      button.className = 'dailyfit-user-button';
      button.textContent = text;
      return button;
    }
    return tools;
  }

  class UserContextError extends Error { constructor(message) { super(message); this.name = 'UserContextError'; } }

  const api = Object.freeze({ USERS_KEY, CURRENT_USER_KEY, LEGACY_DEFAULT_USER_ID, createUserContext, mountUserSwitcher, UserContextError });
  let context = null;
  let contextError = null;
  try { context = globalThis.localStorage ? createUserContext() : null; }
  catch (error) { contextError = error; }
  const getReady = context ? context.getReady : () => Promise.reject(contextError || new UserContextError('本地用户上下文不可用。'));
  globalThis.DailyFitUserContext = Object.freeze({ ...api, context, ...(context || {}), getReady });
  // The default profile is automatic. Keep the management API available for
  // legacy compatibility, but do not expose profile switching in the 1.0 UI.
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
