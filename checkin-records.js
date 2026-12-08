// Small immutable helpers for operating on individual records when a date has multiple entries.
(() => {
  const api = Object.freeze({
    replaceAt(records, index, replacement) {
      if (!Array.isArray(records) || !Number.isInteger(index) || index < 0 || index >= records.length) throw new RangeError('Invalid check-in record index.');
      const next = records.slice();
      next[index] = replacement;
      return next;
    },
    removeAt(records, index) {
      if (!Array.isArray(records) || !Number.isInteger(index) || index < 0 || index >= records.length) throw new RangeError('Invalid check-in record index.');
      return records.filter((_, candidate) => candidate !== index);
    },
    indexOf(records, record) {
      return Array.isArray(records) ? records.indexOf(record) : -1;
    },
    forDate(records, date) {
      if (!Array.isArray(records)) return [];
      return records.map((record, index) => ({ record, index })).filter(({ record }) => record.date === date);
    },
    primaryIndexForDate(records, date) {
      if (!Array.isArray(records)) return -1;
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index].date === date) return index;
      }
      return -1;
    }
  });
  globalThis.DailyFitCheckinRecords = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
