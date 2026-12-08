// Pure training-session model and calculations. No DOM or browser storage access.
(() => {
  const TRAINING_MODES = Object.freeze(['bodyweight', 'weighted', 'assisted']);
  const SAME_AS_PREVIOUS = 'same-as-previous';

  const api = Object.freeze({
    TRAINING_MODES,
    SAME_AS_PREVIOUS,
    createSession,
    validateSession,
    assertValidSession,
    calculateSessionTotals,
    resolveRestAfterSec,
    isValidLocalDate,
    cloneSession
  });

  globalThis.DailyFitTrainingRecords = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createSession(input, options = {}) {
    if (!isObject(input)) throw new TrainingValidationError(['训练记录必须是对象。']);
    const now = normalizeTimestamp(options.now ?? new Date().toISOString(), '当前时间');
    const idFactory = typeof options.idFactory === 'function' ? options.idFactory : createStableId;
    const usedIds = new Set();
    const takeId = (candidate) => {
      let id = candidate;
      if (id === undefined || id === null || id === '') {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          id = idFactory();
          if (typeof id === 'string' && id.trim() && !usedIds.has(id)) break;
          id = null;
        }
      }
      if (typeof id !== 'string' || !id.trim()) throw new TrainingValidationError(['所有训练实体都必须有非空字符串 ID。']);
      if (usedIds.has(id)) throw new TrainingValidationError([`发现重复 ID：${id}`]);
      usedIds.add(id);
      return id;
    };

    const session = {
      id: takeId(input.id),
      localDate: input.localDate,
      name: input.name,
      startedAt: nullable(input.startedAt),
      endedAt: nullable(input.endedAt),
      note: input.note === undefined ? '' : input.note,
      exercises: normalizeArray(input.exercises, '动作').map((exercise) => {
        if (!isObject(exercise)) throw new TrainingValidationError(['动作必须是对象。']);
        return {
          id: takeId(exercise.id),
          ...(exercise.exerciseDefinitionId === undefined || exercise.exerciseDefinitionId === null ? {} : { exerciseDefinitionId: exercise.exerciseDefinitionId }),
          nameSnapshot: exercise.nameSnapshot,
          bodyPart: nullable(exercise.bodyPart),
          mode: exercise.mode,
          weightBlocks: normalizeArray(exercise.weightBlocks, '重量区块').map((block) => {
            if (!isObject(block)) throw new TrainingValidationError(['重量区块必须是对象。']);
            return {
              id: takeId(block.id),
              weightKg: nullable(block.weightKg),
              assistanceKg: nullable(block.assistanceKg),
              sets: normalizeArray(block.sets, '训练组').map((set) => {
                if (!isObject(set)) throw new TrainingValidationError(['训练组必须是对象。']);
                return {
                  id: takeId(set.id),
                  reps: nullable(set.reps),
                  durationSec: nullable(set.durationSec),
                  restAfterSec: nullable(set.restAfterSec),
                  completed: set.completed === undefined ? true : set.completed
                };
              })
            };
          })
        };
      }),
      createdAt: normalizeTimestamp(input.createdAt ?? now, '创建时间'),
      updatedAt: normalizeTimestamp(input.updatedAt ?? now, '更新时间')
    };

    assertValidSession(session);
    return session;
  }

  function validateSession(session) {
    const errors = [];
    if (!isObject(session)) return { valid: false, errors: ['训练记录必须是对象。'] };
    checkId(session.id, '训练 ID', errors);
    if (!isValidLocalDate(session.localDate)) errors.push('训练日期必须是有效的 YYYY-MM-DD 日历日期。');
    if (!isNonEmptyString(session.name)) errors.push('训练名称不能为空。');
    checkTimestamp(session.startedAt, '开始时间', true, errors);
    checkTimestamp(session.endedAt, '结束时间', true, errors);
    if (session.note !== undefined && typeof session.note !== 'string') errors.push('训练备注必须是字符串。');
    checkTimestamp(session.createdAt, '创建时间', false, errors);
    checkTimestamp(session.updatedAt, '更新时间', false, errors);
    if (!Array.isArray(session.exercises)) {
      errors.push('动作列表必须是数组。');
    } else {
      session.exercises.forEach((exercise, exerciseIndex) => {
        const path = `第 ${exerciseIndex + 1} 个动作`;
        if (!isObject(exercise)) { errors.push(`${path}必须是对象。`); return; }
        checkId(exercise.id, `${path} ID`, errors);
        if (exercise.exerciseDefinitionId !== undefined && (typeof exercise.exerciseDefinitionId !== 'string' || !exercise.exerciseDefinitionId.trim())) errors.push(`${path}动作资料 ID 必须是非空字符串或省略。`);
        if (!isNonEmptyString(exercise.nameSnapshot)) errors.push(`${path}名称快照不能为空。`);
        if (exercise.bodyPart !== null && !isNonEmptyString(exercise.bodyPart)) errors.push(`${path}训练部位必须是非空字符串或 null。`);
        if (!TRAINING_MODES.includes(exercise.mode)) errors.push(`${path}训练方式无效。`);
        if (!Array.isArray(exercise.weightBlocks)) { errors.push(`${path}重量区块必须是数组。`); return; }
        exercise.weightBlocks.forEach((block, blockIndex) => {
          const blockPath = `${path}的第 ${blockIndex + 1} 个重量区块`;
          if (!isObject(block)) { errors.push(`${blockPath}必须是对象。`); return; }
          checkId(block.id, `${blockPath} ID`, errors);
          checkNullableNumber(block.weightKg, `${blockPath}负重 kg`, { min: 0 }, errors);
          checkNullableNumber(block.assistanceKg, `${blockPath}辅助重量 kg`, { min: 0 }, errors);
          if (exercise.mode === 'bodyweight' && (block.weightKg !== null || block.assistanceKg !== null)) errors.push(`${blockPath}为自重训练时不能记录负重或辅助重量。`);
          if (exercise.mode === 'weighted' && block.assistanceKg !== null) errors.push(`${blockPath}为负重训练时辅助重量必须为 null。`);
          if (exercise.mode === 'assisted' && block.weightKg !== null) errors.push(`${blockPath}为辅助训练时负重必须为 null。`);
          if (!Array.isArray(block.sets)) { errors.push(`${blockPath}训练组必须是数组。`); return; }
          block.sets.forEach((set, setIndex) => {
            const setPath = `${blockPath}的第 ${setIndex + 1} 组`;
            if (!isObject(set)) { errors.push(`${setPath}必须是对象。`); return; }
            checkId(set.id, `${setPath} ID`, errors);
            checkNullableNumber(set.reps, `${setPath}次数`, { min: 1, integer: true }, errors);
            checkNullableNumber(set.durationSec, `${setPath}训练时间`, { min: 0, integer: true }, errors);
            checkNullableNumber(set.restAfterSec, `${setPath}组间休息`, { min: 0, integer: true }, errors);
            if (typeof set.completed !== 'boolean') errors.push(`${setPath}完成状态必须是布尔值。`);
          });
        });
      });
    }

    const ids = collectIds(session);
    const seen = new Set();
    for (const id of ids) {
      if (typeof id !== 'string' || !id.trim()) continue;
      if (seen.has(id)) errors.push(`训练记录内 ID 必须唯一：${id}`);
      seen.add(id);
    }
    return { valid: errors.length === 0, errors };
  }

  function assertValidSession(session) {
    const result = validateSession(session);
    if (!result.valid) throw new TrainingValidationError(result.errors);
    return session;
  }

  function calculateSessionTotals(session) {
    assertValidSession(session);
    const completedSets = [];
    let totalReps = 0;
    let totalSets = 0;
    let weightedVolumeKg = 0;
    let assistedVolumeKg = 0;
    let exerciseTimeSec = 0;

    for (const exercise of session.exercises) {
      for (const block of exercise.weightBlocks) {
        for (const set of block.sets) {
          if (!set.completed) continue;
          completedSets.push({ exercise, block, set });
          totalSets += 1;
          if (set.reps !== null) totalReps += set.reps;
          if (set.durationSec !== null) exerciseTimeSec += set.durationSec;
          if (set.reps !== null && exercise.mode === 'weighted' && block.weightKg !== null) weightedVolumeKg += block.weightKg * set.reps;
          if (set.reps !== null && exercise.mode === 'assisted' && block.assistanceKg !== null) assistedVolumeKg += block.assistanceKg * set.reps;
        }
      }
    }

    let restTimeSec = 0;
    for (let index = 0; index < completedSets.length - 1; index += 1) {
      const rest = completedSets[index].set.restAfterSec;
      if (rest !== null) restTimeSec += rest;
    }

    return {
      totalReps,
      totalSets,
      weightedVolumeKg: roundToThreeDecimals(weightedVolumeKg),
      assistedVolumeKg: roundToThreeDecimals(assistedVolumeKg),
      exerciseTimeSec,
      restTimeSec,
      totalTrainingTimeSec: exerciseTimeSec + restTimeSec
    };
  }

  function resolveRestAfterSec(selection, previousSet) {
    if (selection === SAME_AS_PREVIOUS) {
      const snapshot = previousSet && previousSet.restAfterSec !== undefined ? previousSet.restAfterSec : null;
      if (snapshot !== null && (!Number.isInteger(snapshot) || snapshot < 0)) throw new TrainingValidationError(['上一组休息时间快照必须是非负整数秒或 null。']);
      return snapshot;
    }
    if (selection === null || selection === undefined || selection === '') return null;
    if (!Number.isInteger(selection) || selection < 0) throw new TrainingValidationError(['组间休息必须是非负整数秒或 null。']);
    return selection;
  }

  function isValidLocalDate(value) {
    if (typeof value !== 'string') return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1) return false;
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysByMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysByMonth[month - 1];
  }

  function cloneSession(session) {
    const copy = typeof structuredClone === 'function' ? structuredClone(session) : JSON.parse(JSON.stringify(session));
    if (copy && copy.note === undefined) copy.note = '';
    return copy;
  }

  function normalizeArray(value, label) {
    if (!Array.isArray(value)) throw new TrainingValidationError([`${label}必须是数组。`]);
    return value;
  }

  function nullable(value) {
    return value === undefined ? null : value;
  }

  function checkNullableNumber(value, label, rules, errors) {
    if (value === null) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < rules.min || (rules.integer && !Number.isInteger(value))) {
      errors.push(`${label}必须是${rules.integer ? '非负整数秒/次数或' : '非负有限数字或'} null。`);
    }
  }

  function checkId(value, label, errors) {
    if (typeof value !== 'string' || !value.trim()) errors.push(`${label}必须是非空字符串。`);
  }

  function checkTimestamp(value, label, nullableValue, errors) {
    if (nullableValue && value === null) return;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
      errors.push(`${label}必须是带时区的 ISO 8601 时间${nullableValue ? '或 null' : ''}。`);
    }
  }

  function normalizeTimestamp(value, label) {
    if (value instanceof Date) value = value.toISOString();
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) {
      throw new TrainingValidationError([`${label}必须是带时区的 ISO 8601 时间。`]);
    }
    return value;
  }

  function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function collectIds(session) {
    const ids = [session.id];
    if (!Array.isArray(session.exercises)) return ids;
    for (const exercise of session.exercises) {
      if (!isObject(exercise)) continue;
      ids.push(exercise.id);
      if (!Array.isArray(exercise.weightBlocks)) continue;
      for (const block of exercise.weightBlocks) {
        if (!isObject(block)) continue;
        ids.push(block.id);
        if (Array.isArray(block.sets)) for (const set of block.sets) if (isObject(set)) ids.push(set.id);
      }
    }
    return ids;
  }

  function createStableId() {
    const cryptoObject = globalThis.crypto;
    if (!cryptoObject || typeof cryptoObject.randomUUID !== 'function') throw new Error('当前环境无法生成安全的训练记录 ID。');
    return cryptoObject.randomUUID();
  }

  function roundToThreeDecimals(value) {
    return Math.round((value + Number.EPSILON) * 1000) / 1000;
  }

  class TrainingValidationError extends Error {
    constructor(errors) {
      super(errors.join(' '));
      this.name = 'TrainingValidationError';
      this.errors = errors;
    }
  }
})();
