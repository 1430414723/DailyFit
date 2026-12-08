// Pure cross-session training analytics. This module does not access storage or the DOM.
(() => {
  const VALID_MODES = new Set(['bodyweight', 'weighted', 'assisted']);
  const api = Object.freeze({
    calculateOverallStats,
    aggregateWeeklyStats,
    aggregateMonthlyStats,
    analyzeExerciseHistory,
    analyzeTrainingDurations,
    inspectTrainingDataQuality
  });

  globalThis.DailyFitTrainingAnalytics = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function calculateOverallStats(sessions, options = {}) {
    const today = resolveToday(options.today);
    const eligible = usableSessions(sessions).filter((session) => session.localDate <= today);
    const currentMonth = today.slice(0, 7);
    const month = eligible.filter((session) => session.localDate.slice(0, 7) === currentMonth);
    const last7Start = addDays(today, -6);
    const last30Start = addDays(today, -29);
    const last7 = eligible.filter((session) => session.localDate >= last7Start);
    const last30 = eligible.filter((session) => session.localDate >= last30Start);
    return {
      totalTrainingCount: eligible.length,
      totalTrainingDays: uniqueDateCount(eligible),
      currentMonthTrainingCount: month.length,
      currentMonthTrainingDays: uniqueDateCount(month),
      last7DaysTrainingCount: last7.length,
      last30DaysTrainingCount: last30.length,
      last30DaysTrainingDays: uniqueDateCount(last30)
    };
  }

  function aggregateWeeklyStats(sessions, options = {}) {
    const eligible = usableSessions(sessions);
    const today = resolveToday(options.today);
    const range = resolveRange(eligible, options, today, 'week');
    if (!range) return [];
    const filtered = eligible.filter((session) => session.localDate >= range.start && session.localDate <= range.end && session.localDate <= today);
    const byWeek = new Map();
    for (let cursor = mondayOf(range.start); cursor <= range.end; cursor = addDays(cursor, 7)) {
      const weekStartDate = cursor;
      const weekEndDate = addDays(weekStartDate, 6);
      byWeek.set(weekStartDate, makeBucket(weekStartDate, weekEndDate));
    }
    for (const session of filtered) {
      const weekStart = mondayOf(session.localDate);
      const bucket = byWeek.get(weekStart) || makeBucket(weekStart, addDays(weekStart, 6));
      byWeek.set(weekStart, bucket);
      addSessionToBucket(bucket, session, options.trainingRecords);
    }
    return [...byWeek.values()].sort((a, b) => a.weekStartDate.localeCompare(b.weekStartDate)).map(finishBucket);
  }

  function aggregateMonthlyStats(sessions, options = {}) {
    const eligible = usableSessions(sessions);
    const today = resolveToday(options.today);
    const range = resolveRange(eligible, options, today, 'month');
    if (!range) return [];
    const filtered = eligible.filter((session) => session.localDate >= range.start && session.localDate <= range.end && session.localDate <= today);
    const byMonth = new Map();
    let cursor = range.start.slice(0, 7);
    const lastMonth = range.end.slice(0, 7);
    while (cursor <= lastMonth) {
      byMonth.set(cursor, makeBucket(cursor, cursor));
      cursor = addMonth(cursor);
    }
    for (const session of filtered) {
      const month = session.localDate.slice(0, 7);
      const bucket = byMonth.get(month) || makeBucket(month, month);
      byMonth.set(month, bucket);
      addSessionToBucket(bucket, session, options.trainingRecords);
    }
    return [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, bucket]) => ({
      month,
      trainingCount: bucket.trainingCount,
      trainingDays: bucket.trainingDates.size,
      completedSetCount: bucket.completedSetCount,
      totalReps: bucket.totalReps,
      weightedVolumeKg: bucket.weightedVolumeKg,
      assistedVolumeKg: bucket.assistedVolumeKg,
      recordedSetTrainingTimeSec: bucket.recordedSetTrainingTimeSec
    }));
  }

  function analyzeExerciseHistory(sessions, options = {}) {
    const today = resolveToday(options.today);
    const records = usableSessions(sessions).filter((session) => session.localDate <= today);
    const grouped = new Map();
    for (const session of records) {
      for (const [exerciseIndex, exercise] of (Array.isArray(session.exercises) ? session.exercises : []).entries()) {
        if (!exercise || typeof exercise !== 'object') continue;
        const name = nonEmptyString(exercise.nameSnapshot) ? exercise.nameSnapshot.trim() : null;
        const mode = VALID_MODES.has(exercise.mode) ? exercise.mode : null;
        const bodyPart = nonEmptyString(exercise.bodyPart) ? exercise.bodyPart : null;
        const key = JSON.stringify([name, mode, bodyPart]);
        if (!grouped.has(key)) grouped.set(key, {
          nameSnapshot: name,
          mode,
          bodyPart,
          sessionIds: new Set(),
          trainingDates: new Set(),
          completedSetCount: 0,
          completedReps: 0,
          hasReps: false,
          weightRecords: [],
          assistanceRecords: [],
          repRecords: [],
          setRecords: [],
          history: [],
          bestSingleSet: null
        });
        const action = grouped.get(key);
        action.sessionIds.add(session.id ?? `session-${records.indexOf(session)}`);
        action.trainingDates.add(session.localDate);
        const visit = { sessionId: session.id ?? null, localDate: session.localDate, exerciseId: exercise.id ?? null, exerciseIndex, nameSnapshot: name, mode, bodyPart, completedSetCount: 0, completedReps: 0, weightRecords: [], assistanceRecords: [], repRecords: [], setRecords: [] };
        for (const block of Array.isArray(exercise.weightBlocks) ? exercise.weightBlocks : []) {
          if (!block || typeof block !== 'object') continue;
          for (const set of Array.isArray(block.sets) ? block.sets : []) {
            if (!isCompleted(set)) continue;
            visit.completedSetCount += 1;
            action.completedSetCount += 1;
            const setId = set.id ?? null;
            const base = {
              sessionId: visit.sessionId,
              localDate: session.localDate,
              exerciseId: visit.exerciseId,
              blockId: block.id ?? null,
              setId,
              reps: isFiniteNonNegative(set.reps) ? set.reps : null,
              weightKg: mode === 'weighted' && isFiniteNonNegative(block.weightKg) ? block.weightKg : null,
              assistanceKg: mode === 'assisted' && isFiniteNonNegative(block.assistanceKg) ? block.assistanceKg : null
            };
            visit.setRecords.push(base);
            action.setRecords.push(base);
            if (isFiniteNonNegative(set.reps)) {
              visit.completedReps += set.reps;
              action.completedReps += set.reps;
              action.hasReps = true;
              const repRecord = { ...base };
              visit.repRecords.push(repRecord);
              action.repRecords.push(repRecord);
            }
            if (mode === 'weighted') {
              const record = { ...base };
              visit.weightRecords.push(record);
              action.weightRecords.push(record);
              if (record.weightKg !== null && record.reps !== null) action.bestSingleSet = chooseBest(action.bestSingleSet, { ...record, mode, basis: '最高实际记录负重；同重量时以次数较多者优先' }, mode);
            } else if (mode === 'assisted') {
              const record = { ...base };
              visit.assistanceRecords.push(record);
              action.assistanceRecords.push(record);
              if (record.assistanceKg !== null && record.reps !== null) action.bestSingleSet = chooseBest(action.bestSingleSet, { ...record, mode, basis: '最低实际记录辅助重量；同辅助重量时以次数较多者优先' }, mode);
            } else if (mode === 'bodyweight' && isFiniteNonNegative(set.reps)) {
              action.bestSingleSet = chooseBest(action.bestSingleSet, { ...base, reps: set.reps, mode, basis: '自重模式完成次数最多的单组' }, mode);
            }
          }
        }
        action.history.push(visit);
      }
    }
    return [...grouped.values()].map((action) => {
      action.history.sort(compareHistory);
      const recordedLoads = action.weightRecords.filter((item) => isFiniteNonNegative(item.weightKg)).map((item) => item.weightKg);
      const highestRecordedLoadKg = recordedLoads.length ? Math.max(...recordedLoads) : null;
      return {
        nameSnapshot: action.nameSnapshot,
        mode: action.mode,
        bodyPart: action.bodyPart,
        trainingCount: action.sessionIds.size,
        trainingDates: [...action.trainingDates].sort(),
        completedSetCount: action.completedSetCount,
        completedReps: action.hasReps ? action.completedReps : null,
        weightRecords: action.weightRecords,
        assistanceRecords: action.assistanceRecords,
        repRecords: action.repRecords,
        setRecords: action.setRecords,
        highestRecordedLoadKg,
        bestSingleSet: action.bestSingleSet,
        history: action.history
      };
    }).sort((a, b) => (a.nameSnapshot || '').localeCompare(b.nameSnapshot || '') || (a.mode || '').localeCompare(b.mode || '') || (a.bodyPart || '').localeCompare(b.bodyPart || ''));
  }

  function analyzeTrainingDurations(sessions, options = {}) {
    const today = resolveToday(options.today);
    return usableSessions(sessions).filter((session) => session.localDate <= today).map((session) => {
      const totals = safeTotals(session, options.trainingRecords);
      const startMs = parseTimestamp(session.startedAt);
      const endMs = parseTimestamp(session.endedAt);
      const actualElapsedSec = startMs !== null && endMs !== null && endMs > startMs ? (endMs - startMs) / 1000 : null;
      return {
        sessionId: session.id ?? null,
        localDate: session.localDate,
        recordedSetTrainingTimeSec: totals.exerciseTimeSec,
        recordedSetRestTimeSec: totals.restTimeSec,
        actualElapsedTimeSec: actualElapsedSec
      };
    }).sort(compareHistory);
  }

  function inspectTrainingDataQuality(sessions) {
    const issues = [];
    const list = Array.isArray(sessions) ? sessions : [];
    const add = (session, code, details = {}) => issues.push({ sessionId: session?.id ?? null, localDate: isValidDate(session?.localDate) ? session.localDate : null, code, ...details });
    for (const session of list) {
      if (!session || typeof session !== 'object') { issues.push({ sessionId: null, localDate: null, code: 'invalid-session' }); continue; }
      if (!isValidDate(session.localDate)) add(session, 'invalid-training-date');
      const start = parseTimestamp(session.startedAt);
      const end = parseTimestamp(session.endedAt);
      if (start === null) add(session, 'missing-or-invalid-start-time');
      if (end === null) add(session, 'missing-or-invalid-end-time');
      if (start === null || end === null || end <= start) add(session, 'unavailable-session-elapsed-time');
      const exercises = Array.isArray(session.exercises) ? session.exercises : [];
      exercises.forEach((exercise, exerciseIndex) => {
        if (!exercise || typeof exercise !== 'object') { add(session, 'invalid-exercise', { exerciseIndex }); return; }
        if (!nonEmptyString(exercise.nameSnapshot)) add(session, 'missing-exercise-name', { exerciseIndex });
        const mode = exercise.mode;
        const blocks = Array.isArray(exercise.weightBlocks) ? exercise.weightBlocks : [];
        blocks.forEach((block, blockIndex) => {
          if (!block || typeof block !== 'object') { add(session, 'invalid-weight-block', { exerciseIndex, blockIndex }); return; }
          const sets = Array.isArray(block.sets) ? block.sets : [];
          const hasCompletedSet = sets.some(isCompleted);
          if (hasCompletedSet && mode === 'weighted' && !isFiniteNonNegative(block.weightKg)) add(session, 'missing-weight', { exerciseIndex, blockIndex, weightKind: 'load' });
          if (hasCompletedSet && mode === 'assisted' && !isFiniteNonNegative(block.assistanceKg)) add(session, 'missing-weight', { exerciseIndex, blockIndex, weightKind: 'assistance' });
          sets.forEach((set, setIndex) => {
            if (!set || typeof set !== 'object') { add(session, 'invalid-set', { exerciseIndex, blockIndex, setIndex }); return; }
            if (set.completed === false) add(session, 'incomplete-set', { exerciseIndex, blockIndex, setIndex });
            if (isCompleted(set) && !isFiniteNonNegative(set.reps)) add(session, 'missing-reps', { exerciseIndex, blockIndex, setIndex });
            if (isCompleted(set) && (!Number.isInteger(set.durationSec) || set.durationSec < 0)) add(session, 'missing-set-training-time', { exerciseIndex, blockIndex, setIndex });
          });
        });
      });
    }
    const countsByCode = {};
    for (const issue of issues) countsByCode[issue.code] = (countsByCode[issue.code] || 0) + 1;
    return { sessionCount: list.length, issueCount: issues.length, countsByCode, issues };
  }

  function makeBucket(start, end) {
    return { weekStartDate: start, weekEndDate: end, trainingCount: 0, trainingDates: new Set(), completedSetCount: 0, totalReps: 0, weightedVolumeKg: 0, assistedVolumeKg: 0, recordedSetTrainingTimeSec: 0 };
  }

  function addSessionToBucket(bucket, session, trainingRecords) {
    bucket.trainingCount += 1;
    bucket.trainingDates.add(session.localDate);
    const totals = safeTotals(session, trainingRecords);
    bucket.completedSetCount += totals.totalSets;
    bucket.totalReps += totals.totalReps;
    bucket.weightedVolumeKg += totals.weightedVolumeKg;
    bucket.assistedVolumeKg += totals.assistedVolumeKg;
    bucket.recordedSetTrainingTimeSec += totals.exerciseTimeSec;
  }

  function finishBucket(bucket) {
    return {
      weekStartDate: bucket.weekStartDate,
      weekEndDate: bucket.weekEndDate,
      trainingCount: bucket.trainingCount,
      trainingDays: bucket.trainingDates.size,
      completedSetCount: bucket.completedSetCount,
      totalReps: bucket.totalReps,
      weightedVolumeKg: bucket.weightedVolumeKg,
      assistedVolumeKg: bucket.assistedVolumeKg,
      recordedSetTrainingTimeSec: bucket.recordedSetTrainingTimeSec
    };
  }

  function safeTotals(session, trainingRecords) {
    const calculator = trainingRecords || globalThis.DailyFitTrainingRecords;
    if (!calculator || typeof calculator.calculateSessionTotals !== 'function') return zeroTotals();
    const normalized = normalizeForTotals(session);
    try { return calculator.calculateSessionTotals(normalized); }
    catch (_) { return zeroTotals(); }
  }

  function normalizeForTotals(session) {
    let generated = 0;
    const nextId = () => `analytics-${generated++}`;
    const validTimestamp = (value) => parseTimestamp(value) !== null ? value : null;
    const exercises = Array.isArray(session?.exercises) ? session.exercises.flatMap((exercise) => {
      if (!exercise || !VALID_MODES.has(exercise.mode)) return [];
      const weightBlocks = Array.isArray(exercise.weightBlocks) ? exercise.weightBlocks.flatMap((block) => {
        if (!block || !Array.isArray(block.sets)) return [];
        const sets = block.sets.filter((set) => set && typeof set === 'object').map((set) => ({
          id: nextId(),
          reps: isFiniteNonNegative(set.reps) && Number.isInteger(set.reps) && set.reps >= 1 ? set.reps : null,
          durationSec: Number.isInteger(set.durationSec) && set.durationSec >= 0 ? set.durationSec : null,
          restAfterSec: Number.isInteger(set.restAfterSec) && set.restAfterSec >= 0 ? set.restAfterSec : null,
          completed: set.completed === undefined ? true : set.completed === true
        }));
        const weightKg = isFiniteNonNegative(block.weightKg) ? block.weightKg : null;
        const assistanceKg = isFiniteNonNegative(block.assistanceKg) ? block.assistanceKg : null;
        return [{ id: nextId(), weightKg: exercise.mode === 'weighted' ? weightKg : null, assistanceKg: exercise.mode === 'assisted' ? assistanceKg : null, sets }];
      }) : [];
      return [{ id: nextId(), nameSnapshot: nonEmptyString(exercise.nameSnapshot) ? exercise.nameSnapshot : '未命名动作', bodyPart: nonEmptyString(exercise.bodyPart) ? exercise.bodyPart : null, mode: exercise.mode, weightBlocks }];
    }) : [];
    return {
      id: nextId(),
      localDate: isValidDate(session?.localDate) ? session.localDate : '2000-01-01',
      name: nonEmptyString(session?.name) ? session.name : '未命名训练',
      startedAt: validTimestamp(session?.startedAt),
      endedAt: validTimestamp(session?.endedAt),
      note: typeof session?.note === 'string' ? session.note : '',
      createdAt: validTimestamp(session?.createdAt) || '2000-01-01T00:00:00.000Z',
      updatedAt: validTimestamp(session?.updatedAt) || '2000-01-01T00:00:00.000Z',
      exercises
    };
  }

  function zeroTotals() { return { totalReps: 0, totalSets: 0, weightedVolumeKg: 0, assistedVolumeKg: 0, exerciseTimeSec: 0, restTimeSec: 0, totalTrainingTimeSec: 0 }; }
  function usableSessions(sessions) { return (Array.isArray(sessions) ? sessions : []).filter((session) => session && isValidDate(session.localDate)); }
  function uniqueDateCount(sessions) { return new Set(sessions.map((session) => session.localDate)).size; }
  function isCompleted(set) { return Boolean(set && typeof set === 'object' && set.completed !== false); }
  function isFiniteNonNegative(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0; }
  function nonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
  function parseTimestamp(value) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
    if (!match || !isValidDate(match[1])) return null;
    const [, , hour, minute, second, offsetHour = '0', offsetMinute = '0'] = match;
    if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || Number(offsetHour) > 23 || Number(offsetMinute) > 59) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  function isValidDate(value) {
    if (typeof value !== 'string') return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
    if (m < 1 || m > 12 || d < 1) return false;
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    return d <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  }
  function resolveToday(value) { if (value !== undefined) { if (!isValidDate(value)) throw new TypeError('today must be a valid YYYY-MM-DD date'); return value; } const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; }
  function resolveRange(sessions, options, today, granularity) {
    const startOption = granularity === 'month' ? options.startMonth : options.startDate;
    const endOption = granularity === 'month' ? options.endMonth : options.endDate;
    const validBoundary = (value, monthBoundary) => typeof value === 'string' && (monthBoundary ? /^\d{4}-(0[1-9]|1[0-2])$/.test(value) : isValidDate(value));
    if (startOption !== undefined && !validBoundary(startOption, granularity === 'month')) throw new TypeError(`Invalid ${granularity} start range`);
    if (endOption !== undefined && !validBoundary(endOption, granularity === 'month')) throw new TypeError(`Invalid ${granularity} end range`);
    let start = startOption === undefined ? null : granularity === 'month' ? `${startOption}-01` : startOption;
    let end = endOption === undefined ? today : granularity === 'month' ? `${endOption}-${String(daysInMonth(endOption)).padStart(2, '0')}` : endOption;
    if (granularity === 'month' && endOption === undefined) end = `${today.slice(0, 7)}-${String(Number(today.slice(8, 10))).padStart(2, '0')}`;
    if (!start) {
      const dates = sessions.map((session) => session.localDate).filter((date) => date <= today).sort();
      start = dates[0] || (granularity === 'month' ? `${today.slice(0, 7)}-01` : today);
    }
    if (granularity === 'month') start = `${start.slice(0, 7)}-01`;
    if (end > today) end = today;
    if (start > end) return null;
    return { start, end };
  }
  function mondayOf(value) { const day = new Date(`${value}T12:00:00Z`).getUTCDay(); return addDays(value, -(day + 6) % 7); }
  function addDays(value, amount) { const [year, month, day] = value.split('-').map(Number); const date = new Date(Date.UTC(year, month - 1, day + amount, 12)); return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`; }
  function addMonth(value) { const [year, month] = value.split('-').map(Number); const next = new Date(Date.UTC(year, month, 1, 12)); return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`; }
  function daysInMonth(value) { const [year, month] = value.split('-').map(Number); return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
  function chooseBest(current, candidate, mode) {
    if (!current) return candidate;
    const candidatePrimary = mode === 'weighted' ? candidate.weightKg : mode === 'assisted' ? -candidate.assistanceKg : candidate.reps;
    const currentPrimary = mode === 'weighted' ? current.weightKg : mode === 'assisted' ? -current.assistanceKg : current.reps;
    if (candidatePrimary > currentPrimary || (candidatePrimary === currentPrimary && (candidate.reps ?? -1) > (current.reps ?? -1))) return candidate;
    return current;
  }
  function compareHistory(a, b) { return String(a.localDate || '').localeCompare(String(b.localDate || '')) || String(a.sessionId || '').localeCompare(String(b.sessionId || '')); }
})();
