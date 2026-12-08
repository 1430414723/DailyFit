// Local-only backup reminder state, persisted through the injected settings API.
(() => {
  const REMINDER_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
  const SETTING_KEYS = Object.freeze([
    'backupReminderEnabled',
    'lastBackupGeneratedAt',
    'nextBackupReminderAt',
    'backupReminderSnoozedUntil'
  ]);

  function createBackupReminderController(settings, options = {}) {
    if (!settings || typeof settings.get !== 'function' || typeof settings.save !== 'function') {
      throw new TypeError('Backup reminder requires settings.get and settings.save.');
    }
    const clock = typeof options.now === 'function' ? options.now : () => new Date();
    let state = createDefaultState();
    let initialized = false;

    return Object.freeze({
      initialize,
      getState,
      getStatus,
      recordSuccessfulBackup,
      snoozeForSevenDays,
      setEnabled
    });

    async function initialize() {
      const values = await Promise.all(SETTING_KEYS.map((key) => settings.get(key)));
      const loaded = {
        backupReminderEnabled: values[0] === null ? true : values[0] === true,
        lastBackupGeneratedAt: normalizeTimestamp(values[1]),
        nextBackupReminderAt: normalizeTimestamp(values[2]),
        backupReminderSnoozedUntil: normalizeTimestamp(values[3])
      };
      if (values[0] === null) await persistState(loaded, createDefaultState());
      state = loaded;
      initialized = true;
      if (state.backupReminderEnabled && !state.backupReminderSnoozedUntil) {
        const calculatedNext = state.lastBackupGeneratedAt ? addInterval(state.lastBackupGeneratedAt) : null;
        if (state.nextBackupReminderAt !== calculatedNext) {
          const next = { ...state, nextBackupReminderAt: calculatedNext };
          await persistState(next, state);
          state = next;
        }
      }
      return getState();
    }

    function getState() {
      ensureInitialized();
      return { ...state };
    }

    function getStatus(now = clock()) {
      ensureInitialized();
      const currentTime = toTimestamp(now);
      const scheduledAt = state.backupReminderSnoozedUntil || state.nextBackupReminderAt;
      const firstBackup = !state.lastBackupGeneratedAt;
      const shouldRemind = state.backupReminderEnabled
        && !(state.backupReminderSnoozedUntil && Date.parse(state.backupReminderSnoozedUntil) > Date.parse(currentTime))
        && (firstBackup || Boolean(scheduledAt && Date.parse(scheduledAt) <= Date.parse(currentTime)));
      return {
        enabled: state.backupReminderEnabled,
        firstBackup,
        shouldRemind,
        lastBackupGeneratedAt: state.lastBackupGeneratedAt,
        nextBackupReminderAt: state.backupReminderSnoozedUntil || state.nextBackupReminderAt
      };
    }

    async function recordSuccessfulBackup(at = clock()) {
      ensureInitialized();
      const timestamp = toTimestamp(at);
      const next = {
        backupReminderEnabled: state.backupReminderEnabled,
        lastBackupGeneratedAt: timestamp,
        nextBackupReminderAt: addInterval(timestamp),
        backupReminderSnoozedUntil: null
      };
      await persistState(next, state);
      state = next;
      return getState();
    }

    async function snoozeForSevenDays(at = clock()) {
      ensureInitialized();
      const until = addInterval(toTimestamp(at));
      const next = { ...state, nextBackupReminderAt: until, backupReminderSnoozedUntil: until };
      await persistState(next, state);
      state = next;
      return getState();
    }

    async function setEnabled(enabled, at = clock()) {
      ensureInitialized();
      if (typeof enabled !== 'boolean') throw new TypeError('Reminder enabled state must be a boolean.');
      const next = {
        ...state,
        backupReminderEnabled: enabled,
        nextBackupReminderAt: enabled && state.lastBackupGeneratedAt ? addInterval(state.lastBackupGeneratedAt) : null,
        backupReminderSnoozedUntil: null
      };
      if (enabled && !next.lastBackupGeneratedAt) next.nextBackupReminderAt = null;
      await persistState(next, state);
      state = next;
      return getState();
    }

    async function persistState(next, previous) {
      const values = stateToValues(next);
      const oldValues = stateToValues(previous);
      let written = 0;
      try {
        for (const key of SETTING_KEYS) {
          await settings.save(key, values[key]);
          written += 1;
        }
      } catch (error) {
        const rollbackErrors = [];
        for (const key of SETTING_KEYS.slice(0, written).reverse()) {
          try { await settings.save(key, oldValues[key]); } catch (rollbackError) { rollbackErrors.push(rollbackError); }
        }
        if (rollbackErrors.length) error.rollbackErrors = rollbackErrors;
        throw error;
      }
    }

    function ensureInitialized() {
      if (!initialized) throw new Error('Backup reminder controller has not been initialized.');
    }
  }

  function createDefaultState() {
    return {
      backupReminderEnabled: true,
      lastBackupGeneratedAt: null,
      nextBackupReminderAt: null,
      backupReminderSnoozedUntil: null
    };
  }

  function stateToValues(state) {
    return Object.fromEntries(SETTING_KEYS.map((key) => [key, state[key]]));
  }

  function normalizeTimestamp(value) {
    if (typeof value !== 'string') return null;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
  }

  function toTimestamp(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new TypeError('Backup reminder date must be valid.');
    return date.toISOString();
  }

  function addInterval(timestamp) {
    return new Date(Date.parse(timestamp) + REMINDER_INTERVAL_MS).toISOString();
  }

  const api = Object.freeze({ REMINDER_INTERVAL_MS, SETTING_KEYS, createBackupReminderController });
  globalThis.DailyFitBackupReminder = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
