// UI state controller for the date-scoped note panel. It does not access training or check-in storage.
(() => {
  const api = Object.freeze({ createDailyNotePanelController });
  globalThis.DailyFitDailyNotePanel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createDailyNotePanelController(options = {}) {
    const store = options.store;
    const onState = typeof options.onState === 'function' ? options.onState : () => {};
    if (!store || typeof store.getByDate !== 'function' || typeof store.upsert !== 'function') {
      throw new Error('每日备注存储需要提供 getByDate 和 upsert 接口。');
    }
    let generation = 0;
    let state = { localDate: '', status: 'idle', note: null, draft: '' };
    return Object.freeze({ get state() { return snapshot(); }, load, invalidate, beginEdit, setDraft, cancel, save, remove });

    function snapshot() { return { ...state }; }
    function publish() { onState(snapshot()); }
    function invalidate() { generation += 1; }

    async function load(localDate) {
      const requestGeneration = ++generation;
      state = { localDate, status: 'loading', note: null, draft: '' };
      publish();
      try {
        const note = await store.getByDate(localDate);
        if (requestGeneration !== generation) return null;
        state = { localDate, status: note ? 'view' : 'empty', note, draft: note?.note || '' };
        publish();
        return snapshot();
      } catch (error) {
        if (requestGeneration !== generation) return null;
        state = { localDate, status: 'error', note: null, draft: '', error };
        publish();
        return snapshot();
      }
    }

    function beginEdit() {
      if (!state.localDate || !['empty', 'view'].includes(state.status)) return false;
      state = { ...state, status: 'editing', draft: state.note?.note || '', error: undefined };
      publish();
      return true;
    }

    function setDraft(value) {
      if (state.status !== 'editing') return false;
      state.draft = String(value ?? '');
      return true;
    }

    function cancel() {
      if (state.status !== 'editing') return false;
      state = { ...state, status: state.note ? 'view' : 'empty', draft: state.note?.note || '', error: undefined };
      publish();
      return true;
    }

    async function save() {
      if (state.status !== 'editing') return null;
      const requestGeneration = generation;
      const localDate = state.localDate;
      state = { ...state, status: 'saving', error: undefined };
      publish();
      try {
        const note = await store.upsert(localDate, state.draft);
        if (requestGeneration !== generation) return null;
        state = { localDate, status: note ? 'view' : 'empty', note: note || null, draft: note?.note || '' };
        publish();
        return snapshot();
      } catch (error) {
        if (requestGeneration !== generation) return null;
        state = { ...state, status: 'editing', error };
        publish();
        throw error;
      }
    }

    async function remove() {
      if (!state.localDate || !state.note || !['view', 'editing'].includes(state.status)) return false;
      const requestGeneration = generation;
      const localDate = state.localDate;
      state = { ...state, status: 'deleting', error: undefined };
      publish();
      try {
        const removeByDate = store.deleteByDate || store.deleteNote;
        if (typeof removeByDate !== 'function') throw new Error('每日备注存储缺少按日期删除接口。');
        await removeByDate.call(store, localDate);
        if (requestGeneration !== generation) return false;
        state = { localDate, status: 'empty', note: null, draft: '' };
        publish();
        return true;
      } catch (error) {
        if (requestGeneration !== generation) return false;
        state = { ...state, status: state.note ? 'view' : 'empty', error };
        publish();
        throw error;
      }
    }
  }
})();
