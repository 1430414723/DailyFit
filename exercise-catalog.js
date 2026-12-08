// Immutable, browser-storage-free definitions for DailyFit exercises and muscle groups.
(() => {
  const CATALOG_TIMESTAMP = '2026-11-25T00:00:00.000Z';
  const TRAINING_MODES = Object.freeze(['bodyweight', 'weighted', 'assisted']);
  const MOVEMENT_PATTERNS = Object.freeze([
    'horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull',
    'squat', 'hinge', 'lunge', 'isolation', 'core', 'cardio'
  ]);

  const MUSCLE_TREE = deepFreeze([
    { id: 'group_chest', name: '胸部', children: [{ id: 'chest', name: '胸部', countable: true }] },
    { id: 'group_back', name: '背部', children: [
      { id: 'lats', name: '背阔肌', countable: true },
      { id: 'upper_back', name: '上背部（不含斜方肌）', countable: true },
      { id: 'trapezius', name: '斜方肌', countable: true }
    ] },
    { id: 'group_shoulders', name: '肩部', children: [
      { id: 'front_delts', name: '肩部前束', countable: true },
      { id: 'side_delts', name: '肩部中束', countable: true },
      { id: 'rear_delts', name: '肩部后束', countable: true }
    ] },
    { id: 'group_arms', name: '手臂', children: [
      { id: 'biceps', name: '肱二头肌', countable: true },
      { id: 'triceps', name: '肱三头肌', countable: true },
      { id: 'forearms', name: '前臂', countable: true }
    ] },
    { id: 'group_core', name: '核心', children: [{ id: 'abs', name: '腹部', countable: true }] },
    { id: 'group_lower_body', name: '下肢', children: [
      { id: 'quadriceps', name: '股四头肌', countable: true },
      { id: 'hamstrings', name: '腘绳肌', countable: true },
      { id: 'glutes', name: '臀部', countable: true },
      { id: 'calves', name: '小腿', countable: true }
    ] }
  ]);

  // These IDs are retained from the original page catalog and are now permanent catalog identities.
  // A catalog edit must not rename an ID or reuse it for another movement.
  const PRESET_EXERCISES = deepFreeze([
    exercise('chest-push-up', '俯卧撑', ['push-up', 'push up'], ['chest'], ['front_delts', 'triceps'], 'horizontal_push', ['bodyweight', 'weighted'], ['bodyweight', 'weight_plate']),
    exercise('chest-bench-press', '卧推', ['bench press', 'barbell bench press'], ['chest'], ['front_delts', 'triceps'], 'horizontal_push', ['weighted'], ['barbell']),
    exercise('chest-dumbbell-press', '哑铃卧推', ['dumbbell bench press', 'dumbbell chest press'], ['chest'], ['front_delts', 'triceps'], 'horizontal_push', ['weighted'], ['dumbbell']),
    exercise('chest-cable-fly', '绳索夹胸', ['cable fly', 'cable chest fly'], ['chest'], ['front_delts'], 'isolation', ['weighted'], ['cable_machine']),

    exercise('back-pull-up', '引体向上', ['pull-up', 'pull up'], ['lats'], ['biceps', 'upper_back', 'forearms'], 'vertical_pull', ['bodyweight', 'weighted', 'assisted'], ['pull_up_bar', 'assisted_pull_up_machine']),
    exercise('back-lat-pulldown', '高位下拉', ['lat pulldown', 'lat pull-down'], ['lats'], ['biceps', 'upper_back', 'forearms'], 'vertical_pull', ['weighted'], ['cable_machine']),
    exercise('back-row', '坐姿划船', ['seated row', 'seated cable row'], ['lats', 'upper_back'], ['rear_delts', 'biceps', 'forearms'], 'horizontal_pull', ['weighted'], ['seated_row_machine'], 'needs-review', '握距、把手和躯干角度会改变背阔肌与上背部的主次；需确认资料库采用的通用动作定义。'),
    exercise('back-deadlift', '硬拉', ['deadlift'], ['glutes', 'hamstrings'], ['quadriceps', 'lats', 'trapezius', 'forearms'], 'hinge', ['weighted'], ['barbell'], 'needs-review', '名称未指定传统、相扑或六角杠变式；当前肌群映射是暂定的传统硬拉解释。'),

    exercise('shoulder-overhead-press', '肩上推举', ['overhead press', 'shoulder press'], ['front_delts'], ['side_delts', 'triceps', 'trapezius'], 'vertical_push', ['weighted'], ['barbell_or_dumbbell']),
    exercise('shoulder-lateral-raise', '侧平举', ['lateral raise', 'side raise'], ['side_delts'], ['trapezius'], 'isolation', ['weighted'], ['dumbbell_or_cable']),
    exercise('shoulder-face-pull', '面拉', ['face pull', 'cable face pull'], ['rear_delts'], ['upper_back', 'trapezius'], 'horizontal_pull', ['weighted'], ['cable_machine']),

    exercise('arm-biceps-curl', '哑铃弯举', ['dumbbell curl', 'dumbbell biceps curl'], ['biceps'], ['forearms'], 'isolation', ['weighted'], ['dumbbell']),
    exercise('arm-triceps-pushdown', '绳索下压', ['triceps pushdown', 'cable triceps pushdown'], ['triceps'], [], 'isolation', ['weighted'], ['cable_machine']),
    exercise('arm-dip', '双杠臂屈伸', ['parallel bar dip', 'dip'], ['triceps'], ['chest', 'front_delts'], 'vertical_push', ['bodyweight', 'weighted', 'assisted'], ['parallel_bars', 'assisted_dip_machine'], 'needs-review', '躯干前倾程度会改变胸部与肱三头肌的主次；当前采用偏直立、肱三头肌主导的解释。'),

    exercise('leg-squat', '深蹲', ['squat', 'bodyweight squat'], ['quadriceps', 'glutes'], ['hamstrings', 'abs'], 'squat', ['bodyweight', 'weighted'], ['bodyweight', 'barbell']),
    exercise('leg-leg-press', '腿举', ['leg press', 'machine leg press'], ['quadriceps'], ['glutes', 'hamstrings'], 'squat', ['weighted'], ['leg_press_machine'], 'needs-review', '脚位和器械轨迹会影响股四头肌与臀部强调；当前采用常规腿举的暂定映射。'),
    exercise('leg-lunge', '弓步蹲', ['lunge', 'forward lunge'], ['quadriceps', 'glutes'], ['hamstrings'], 'lunge', ['bodyweight', 'weighted'], ['bodyweight', 'dumbbell']),
    exercise('leg-romanian-deadlift', '罗马尼亚硬拉', ['romanian deadlift', 'rdl'], ['hamstrings', 'glutes'], ['forearms', 'upper_back'], 'hinge', ['weighted'], ['barbell_or_dumbbell']),

    exercise('core-plank', '平板支撑', ['plank', 'front plank'], ['abs'], ['glutes', 'front_delts'], 'core', ['bodyweight', 'weighted'], ['bodyweight', 'weight_plate']),
    exercise('core-crunch', '卷腹', ['crunch', 'abdominal crunch'], ['abs'], [], 'core', ['bodyweight', 'weighted'], ['bodyweight', 'weight_plate', 'cable_machine']),
    exercise('core-dead-bug', '死虫式', ['dead bug', 'dead bug exercise'], ['abs'], [], 'core', ['bodyweight'], ['bodyweight']),

    exercise('cardio-running', '跑步', ['running', 'run'], [], [], 'cardio', ['bodyweight'], ['outdoor', 'treadmill'], 'needs-review', '原名称未区分户外跑步与跑步机；暂不映射肌群，避免把心肺训练误算成肌群训练组。'),
    exercise('cardio-cycling', '骑行', ['cycling', 'bicycling'], [], [], 'cardio', ['bodyweight'], ['bicycle', 'stationary_bike'], 'needs-review', '原名称未区分户外骑行与固定自行车；暂不映射肌群，避免器械阻力被误作公斤负重。'),
    exercise('cardio-rowing', '划船机', ['rowing machine', 'indoor rower'], [], [], 'cardio', ['bodyweight'], ['rowing_machine'], 'needs-review', '划船机同时涉及上下肢与躯干，发力受技术和阻力设置影响；暂不映射肌群。')
  ]);

  const MUSCLE_BY_ID = new Map();
  for (const group of MUSCLE_TREE) {
    MUSCLE_BY_ID.set(group.id, { id: group.id, name: group.name, countable: false, children: group.children.map((child) => child.id) });
    for (const muscle of group.children) MUSCLE_BY_ID.set(muscle.id, { ...muscle, parentId: group.id, children: [] });
  }
  const PRESET_BY_ID = new Map(PRESET_EXERCISES.map((item) => [item.id, item]));

  const api = Object.freeze({
    TRAINING_MODES,
    MOVEMENT_PATTERNS,
    getAllExercises,
    getActiveExercises,
    getExerciseById,
    searchExercises,
    getMuscleById,
    getMuscleTree,
    validateExerciseDefinition
  });
  globalThis.DailyFitExerciseCatalog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function getAllExercises() { return PRESET_EXERCISES.map(clone); }
  function getActiveExercises(definitions = PRESET_EXERCISES) {
    if (!Array.isArray(definitions)) throw new TypeError('definitions must be an array');
    return definitions.filter((item) => item && item.isActive === true).map(clone);
  }
  function getExerciseById(id) { const result = PRESET_BY_ID.get(id); return result ? clone(result) : null; }
  function searchExercises(keyword) {
    const query = normalizeSearch(keyword);
    const found = PRESET_EXERCISES.filter((item) => item.isActive && (!query || [item.name, ...item.aliases].some((value) => normalizeSearch(value).includes(query))));
    return found.map(clone);
  }
  function getMuscleById(id) { const result = MUSCLE_BY_ID.get(id); return result ? clone(result) : null; }
  function getMuscleTree() { return clone(MUSCLE_TREE); }

  function validateExerciseDefinition(exercise) {
    const errors = [];
    if (!isObject(exercise)) return { valid: false, errors: ['动作资料必须是对象。'] };
    if (!isNonEmptyString(exercise.id)) errors.push('id 必须是非空字符串。');
    if (!isNonEmptyString(exercise.name)) errors.push('name 必须是非空字符串。');
    if (!Array.isArray(exercise.aliases) || exercise.aliases.some((item) => !isNonEmptyString(item))) errors.push('aliases 必须是非空字符串组成的数组。');
    else if (new Set(exercise.aliases.map(normalizeSearch)).size !== exercise.aliases.length || exercise.aliases.some((alias) => normalizeSearch(alias) === normalizeSearch(exercise.name))) errors.push('aliases 不能有重复项，也不能重复标准名称。');
    validateMuscleList(exercise.primaryMuscles, 'primaryMuscles', errors);
    validateMuscleList(exercise.secondaryMuscles, 'secondaryMuscles', errors);
    if (Array.isArray(exercise.primaryMuscles) && Array.isArray(exercise.secondaryMuscles) && exercise.primaryMuscles.some((id) => exercise.secondaryMuscles.includes(id))) errors.push('同一肌群不能同时列入主要和次要肌群。');
    if (!MOVEMENT_PATTERNS.includes(exercise.movementPattern)) errors.push('movementPattern 不在支持的稳定枚举中。');
    if (!Array.isArray(exercise.supportedModes) || exercise.supportedModes.length === 0 || exercise.supportedModes.some((mode) => !TRAINING_MODES.includes(mode)) || new Set(exercise.supportedModes).size !== exercise.supportedModes.length) errors.push('supportedModes 必须是非空、无重复的有效训练方式数组。');
    if (!Array.isArray(exercise.equipment) || exercise.equipment.length === 0 || exercise.equipment.some((item) => !isNonEmptyString(item))) errors.push('equipment 必须是非空字符串组成的数组。');
    if (typeof exercise.isCustom !== 'boolean') errors.push('isCustom 必须是布尔值。');
    if (typeof exercise.isActive !== 'boolean') errors.push('isActive 必须是布尔值。');
    if (!isStableTimestamp(exercise.createdAt)) errors.push('createdAt 必须是带时区的 ISO 8601 时间。');
    if (!isStableTimestamp(exercise.updatedAt)) errors.push('updatedAt 必须是带时区的 ISO 8601 时间。');
    if (isStableTimestamp(exercise.createdAt) && isStableTimestamp(exercise.updatedAt) && Date.parse(exercise.updatedAt) < Date.parse(exercise.createdAt)) errors.push('updatedAt 不能早于 createdAt。');
    if (exercise.mappingStatus !== undefined && !['reviewed', 'needs-review'].includes(exercise.mappingStatus)) errors.push('mappingStatus 必须是 reviewed 或 needs-review。');
    if (exercise.mappingStatus === 'needs-review' && !isNonEmptyString(exercise.mappingNotes)) errors.push('needs-review 动作必须说明待审核原因。');
    if (exercise.mappingNotes !== undefined && typeof exercise.mappingNotes !== 'string') errors.push('mappingNotes 必须是字符串。');
    return { valid: errors.length === 0, errors };
  }

  function validateMuscleList(value, label, errors) {
    if (!Array.isArray(value)) { errors.push(`${label} 必须是肌群 ID 数组。`); return; }
    if (new Set(value).size !== value.length) errors.push(`${label} 不能包含重复肌群。`);
    for (const id of value) if (typeof id !== 'string' || !MUSCLE_BY_ID.has(id) || MUSCLE_BY_ID.get(id).countable !== true) errors.push(`${label} 引用了未知或不可统计的肌群：${String(id)}。`);
  }

  function exercise(id, name, aliases, primaryMuscles, secondaryMuscles, movementPattern, supportedModes, equipment, mappingStatus = 'reviewed', mappingNotes) {
    return {
      id, name, aliases, primaryMuscles, secondaryMuscles, movementPattern, supportedModes, equipment,
      isCustom: false, isActive: true, createdAt: CATALOG_TIMESTAMP, updatedAt: CATALOG_TIMESTAMP,
      mappingStatus,
      ...(mappingNotes ? { mappingNotes } : {})
    };
  }
  function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
  function isNonEmptyString(value) { return typeof value === 'string' && value.trim().length > 0; }
  function isStableTimestamp(value) {
    if (typeof value !== 'string') return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-](\d{2}):(\d{2}))$/.exec(value);
    if (!match) return false;
    const [, year, month, day, hour, minute, second, offsetHour = '0', offsetMinute = '0'] = match;
    const y = Number(year), m = Number(month), d = Number(day);
    const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (m < 1 || m > 12 || d < 1 || d > days[m - 1]) return false;
    if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 || Number(offsetHour) > 23 || Number(offsetMinute) > 59) return false;
    return Number.isFinite(Date.parse(value));
  }
  function normalizeSearch(value) { return String(value ?? '').trim().toLocaleLowerCase(); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
    return value;
  }
})();
