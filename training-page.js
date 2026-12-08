// Training entry page controller. Draft state and session assembly are testable without a DOM.
(() => {
  const BODY_PARTS = Object.freeze(['胸部', '背部', '肩部', '手臂', '腿部', '核心', '有氧']);
  const EXERCISE_CATALOG = Object.freeze([
    { id: 'chest-push-up', bodyPart: '胸部', name: '俯卧撑' },
    { id: 'chest-bench-press', bodyPart: '胸部', name: '卧推' },
    { id: 'chest-dumbbell-press', bodyPart: '胸部', name: '哑铃卧推' },
    { id: 'chest-cable-fly', bodyPart: '胸部', name: '绳索夹胸' },
    { id: 'back-pull-up', bodyPart: '背部', name: '引体向上' },
    { id: 'back-lat-pulldown', bodyPart: '背部', name: '高位下拉' },
    { id: 'back-row', bodyPart: '背部', name: '坐姿划船' },
    { id: 'back-deadlift', bodyPart: '背部', name: '硬拉' },
    { id: 'shoulder-overhead-press', bodyPart: '肩部', name: '肩上推举' },
    { id: 'shoulder-lateral-raise', bodyPart: '肩部', name: '侧平举' },
    { id: 'shoulder-face-pull', bodyPart: '肩部', name: '面拉' },
    { id: 'arm-biceps-curl', bodyPart: '手臂', name: '哑铃弯举' },
    { id: 'arm-triceps-pushdown', bodyPart: '手臂', name: '绳索下压' },
    { id: 'arm-dip', bodyPart: '手臂', name: '双杠臂屈伸' },
    { id: 'leg-squat', bodyPart: '腿部', name: '深蹲' },
    { id: 'leg-leg-press', bodyPart: '腿部', name: '腿举' },
    { id: 'leg-lunge', bodyPart: '腿部', name: '弓步蹲' },
    { id: 'leg-romanian-deadlift', bodyPart: '腿部', name: '罗马尼亚硬拉' },
    { id: 'core-plank', bodyPart: '核心', name: '平板支撑' },
    { id: 'core-crunch', bodyPart: '核心', name: '卷腹' },
    { id: 'core-dead-bug', bodyPart: '核心', name: '死虫式' },
    { id: 'cardio-running', bodyPart: '有氧', name: '跑步' },
    { id: 'cardio-cycling', bodyPart: '有氧', name: '骑行' },
    { id: 'cardio-rowing', bodyPart: '有氧', name: '划船机' }
  ]);
  const MODE_LABELS = Object.freeze({ bodyweight: '自重', weighted: '负重', assisted: '辅助' });
  const CUSTOM_EXERCISE_ID = '__custom__';
  const CUSTOM_MOVEMENT_PATTERNS = Object.freeze(['horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull', 'squat', 'hinge', 'lunge', 'isolation', 'core', 'cardio']);
  const MOVEMENT_PATTERN_LABELS = Object.freeze({ horizontal_push: '水平推', vertical_push: '垂直推', horizontal_pull: '水平拉', vertical_pull: '垂直拉', squat: '深蹲', hinge: '髋铰链', lunge: '弓步', isolation: '孤立动作', core: '核心', cardio: '有氧' });

  const api = Object.freeze({
    BODY_PARTS,
    EXERCISE_CATALOG,
    MODE_LABELS,
    CUSTOM_EXERCISE_ID,
    searchExerciseCatalog,
    searchExerciseDefinitions,
    createDraftState,
    createTrainingPageController,
    buildSessionInput,
    localDateTimeToIso,
    readInitialDateFromSearch,
    readInitialSessionIdFromSearch,
    hydrateSessionToDraft,
    initializeTrainingPage
  });

  globalThis.DailyFitTrainingPage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document !== 'undefined' && document.querySelector('#training-form')) initializeTrainingPage(document);

  function createDraftState(options = {}) {
    const idFactory = options.idFactory || createDraftId;
    return {
      localDate: options.today || getLocalDate(),
      name: '',
      note: '',
      startedAtInput: '',
      endedAtInput: '',
      exercises: [createExerciseDraft(idFactory)],
      savedSession: null,
      sessionLoadFailed: false,
      dirty: false
    };
  }

  function createTrainingPageController(options = {}) {
    const trainingRecords = options.trainingRecords || globalThis.DailyFitTrainingRecords;
    const store = options.store || options.dataClient?.sessions || null;
    const idFactory = options.idFactory || createDraftId;
    const now = typeof options.now === 'function' ? options.now : () => new Date().toISOString();
    const today = typeof options.today === 'function' ? options.today : getLocalDate;
    let exerciseDefinitions = normalizeExerciseDefinitions(options.exerciseDefinitions);
    if (!trainingRecords || typeof trainingRecords.createSession !== 'function') throw new Error('训练模型未加载。');
    if (!store || typeof store.createSession !== 'function' || typeof store.updateSession !== 'function') throw new Error('训练存储模块未加载。');
    const initialDate = trainingRecords.isValidLocalDate(options.initialDate) ? options.initialDate : today();
    let state = createDraftState({ today: initialDate, idFactory });

    const controller = {
      get state() { return state; },
      setBasicValue,
      setExerciseSearch,
      setExerciseChoice,
      setExerciseDefinitions,
      setCustomExerciseName,
      setCustomExerciseMovementPattern,
      setExerciseBodyPart,
      setExerciseMode,
      addExercise,
      removeExercise,
      addWeightBlock,
      removeWeightBlock,
      addSet,
      removeSet,
      setBlockValue,
      setSetValue,
      setRestMode,
      buildInput,
      save,
      loadSession,
      startNew
    };
    return controller;

    function touch() { state.dirty = true; }

    function setBasicValue(field, value) {
      if (!['localDate', 'name', 'note', 'startedAtInput', 'endedAtInput'].includes(field)) throw new TrainingPageInputError(`不支持的训练字段：${field}`);
      state[field] = value;
      touch();
    }

    function setExerciseSearch(exerciseId, value) {
      findExercise(exerciseId).searchText = value;
      touch();
    }

    function setExerciseChoice(exerciseId, choice) {
      const exercise = findExercise(exerciseId);
      exercise.searchText = '';
      if (choice === CUSTOM_EXERCISE_ID) {
        exercise.selectedExerciseId = choice;
        exercise.exerciseDefinitionId = null;
        exercise.nameSnapshot = '';
        exercise.bodyPart = null;
      } else {
        const selected = exerciseDefinitions.find((item) => item.id === choice);
        if (!selected) throw new TrainingPageInputError('请选择动作库中的动作，或选择自定义动作。');
        if (exercise.mode && !selected.supportedModes.includes(exercise.mode)) throw new TrainingPageInputError(`「${selected.name}」不支持当前${MODE_LABELS[exercise.mode]}训练方式。请先调整训练方式。`);
        exercise.selectedExerciseId = choice;
        exercise.exerciseDefinitionId = selected.id;
        exercise.nameSnapshot = selected.name;
        exercise.bodyPart = selected.bodyPart || exercise.bodyPart || null;
      }
      touch();
    }

    function setExerciseDefinitions(definitions) {
      exerciseDefinitions = normalizeExerciseDefinitions(definitions);
    }

    function setCustomExerciseName(exerciseId, value) {
      const exercise = findExercise(exerciseId);
      exercise.selectedExerciseId = CUSTOM_EXERCISE_ID;
      exercise.exerciseDefinitionId = null;
      exercise.nameSnapshot = value;
      touch();
    }

    function setExerciseBodyPart(exerciseId, value) {
      const exercise = findExercise(exerciseId);
      exercise.bodyPart = value || null;
      touch();
    }

    function setExerciseMode(exerciseId, mode) {
      if (mode && !trainingRecords.TRAINING_MODES.includes(mode)) throw new TrainingPageInputError('训练方式无效。');
      const exercise = findExercise(exerciseId);
      const definition = exerciseDefinitions.find((item) => item.id === exercise.exerciseDefinitionId);
      if (mode && definition && !definition.supportedModes.includes(mode)) throw new TrainingPageInputError(`「${definition.name}」不支持${MODE_LABELS[mode]}训练方式。`);
      exercise.mode = mode || '';
      touch();
    }

    function setCustomExerciseMovementPattern(exerciseId, movementPattern) {
      if (!CUSTOM_MOVEMENT_PATTERNS.includes(movementPattern)) throw new TrainingPageInputError('动作类型无效。');
      findExercise(exerciseId).customMovementPattern = movementPattern;
      touch();
    }

    function addExercise() {
      const exercise = createExerciseDraft(idFactory);
      state.exercises.push(exercise);
      touch();
      return exercise.id;
    }

    function removeExercise(exerciseId) {
      const index = state.exercises.findIndex((exercise) => exercise.id === exerciseId);
      if (index < 0) return false;
      state.exercises.splice(index, 1);
      touch();
      return true;
    }

    function addWeightBlock(exerciseId) {
      const exercise = findExercise(exerciseId);
      if (!['weighted', 'assisted'].includes(exercise.mode)) throw new TrainingPageInputError('只有负重和辅助动作可以添加重量区块。');
      const block = createWeightBlockDraft(idFactory);
      exercise.weightBlocks.push(block);
      touch();
      return block.id;
    }

    function removeWeightBlock(exerciseId, blockId) {
      const exercise = findExercise(exerciseId);
      if (exercise.weightBlocks.length <= 1) return false;
      const index = exercise.weightBlocks.findIndex((block) => block.id === blockId);
      if (index < 0) return false;
      exercise.weightBlocks.splice(index, 1);
      touch();
      return true;
    }

    function addSet(exerciseId, blockId) {
      const block = findBlock(exerciseId, blockId);
      const set = createSetDraft(idFactory);
      block.sets.push(set);
      touch();
      return set.id;
    }

    function removeSet(exerciseId, blockId, setId) {
      const block = findBlock(exerciseId, blockId);
      const index = block.sets.findIndex((set) => set.id === setId);
      if (index < 0) return false;
      block.sets.splice(index, 1);
      touch();
      return true;
    }

    function setBlockValue(exerciseId, blockId, field, value) {
      if (!['weightKgText', 'assistanceKgText'].includes(field)) throw new TrainingPageInputError(`不支持的重量字段：${field}`);
      findBlock(exerciseId, blockId)[field] = value;
      touch();
    }

    function setSetValue(exerciseId, blockId, setId, field, value) {
      if (!['repsText', 'durationSecText', 'restAfterSecText'].includes(field)) throw new TrainingPageInputError(`不支持的训练组字段：${field}`);
      findSet(exerciseId, blockId, setId)[field] = value;
      touch();
    }

    function setRestMode(exerciseId, blockId, setId, mode) {
      if (!['manual', 'same'].includes(mode)) throw new TrainingPageInputError('组间休息选择无效。');
      const set = findSet(exerciseId, blockId, setId);
      if (mode === 'same') {
        const previousSet = findPreviousSet(exerciseId, blockId, setId);
        if (!previousSet) throw new TrainingPageInputError('第一组没有上一组可供跟随。');
        const previousSeconds = parseOptionalNumber(previousSet.restAfterSecText, '上一组休息时间', { integer: true, min: 0 });
        const snapshot = trainingRecords.resolveRestAfterSec(trainingRecords.SAME_AS_PREVIOUS, { restAfterSec: previousSeconds });
        set.restAfterSecText = snapshot === null ? '' : String(snapshot);
      }
      set.restMode = mode;
      touch();
    }

    function buildInput() {
      return buildSessionInput(state);
    }

    async function save() {
      const input = buildInput();
      const timestamp = now();
      const validated = trainingRecords.createSession({
        ...input,
        ...(state.savedSession ? { id: state.savedSession.id, createdAt: state.savedSession.createdAt } : {}),
        updatedAt: timestamp
      }, { now: timestamp, idFactory });
      const saved = state.savedSession
        ? await store.updateSession(state.savedSession.id, validated)
        : await store.createSession(validated);
      if (!saved) throw new Error('训练记录已不存在，无法更新。');
      state.savedSession = { id: saved.id, createdAt: saved.createdAt, updatedAt: saved.updatedAt };
      state.dirty = false;
      return saved;
    }

    async function loadSession(id) {
      if (typeof id !== 'string' || !id.trim()) throw new TrainingPageInputError('训练记录 ID 无效。');
      if (typeof store.getSession !== 'function') throw new Error('训练存储暂不支持按 ID 读取记录。');
      const session = await store.getSession(id);
      if (!session) {
        state.sessionLoadFailed = true;
        return null;
      }
      const draft = hydrateSessionToDraft(session, idFactory);
      state = {
        ...draft,
        savedSession: { id: session.id, createdAt: session.createdAt, updatedAt: session.updatedAt },
        sessionLoadFailed: false,
        dirty: false
      };
      return session;
    }

    function startNew() {
      state = createDraftState({ today: today(), idFactory });
      return state;
    }

    function findExercise(exerciseId) {
      const exercise = state.exercises.find((item) => item.id === exerciseId);
      if (!exercise) throw new TrainingPageInputError('找不到对应动作。');
      return exercise;
    }

    function findBlock(exerciseId, blockId) {
      const block = findExercise(exerciseId).weightBlocks.find((item) => item.id === blockId);
      if (!block) throw new TrainingPageInputError('找不到对应重量区块。');
      return block;
    }

    function findSet(exerciseId, blockId, setId) {
      const set = findBlock(exerciseId, blockId).sets.find((item) => item.id === setId);
      if (!set) throw new TrainingPageInputError('找不到对应训练组。');
      return set;
    }

    function findPreviousSet(exerciseId, blockId, setId) {
      let previous = null;
      for (const exercise of state.exercises) {
        for (const block of exercise.weightBlocks) {
          for (const set of block.sets) {
            if (exercise.id === exerciseId && block.id === blockId && set.id === setId) return previous;
            previous = set;
          }
        }
      }
      throw new TrainingPageInputError('找不到当前训练组。');
    }
  }

  function buildSessionInput(draft) {
    if (!draft || typeof draft !== 'object') throw new TrainingPageInputError('训练表单状态无效。');
    if (!Array.isArray(draft.exercises) || draft.exercises.length === 0) throw new TrainingPageInputError('请至少添加一个训练动作。');
    const exercises = draft.exercises.map((exercise, exerciseIndex) => {
      const label = `第 ${exerciseIndex + 1} 个动作`;
      if (!exercise.nameSnapshot || !exercise.nameSnapshot.trim()) throw new TrainingPageInputError(`${label}：请选择动作或输入自定义动作名称。`);
      if (!['bodyweight', 'weighted', 'assisted'].includes(exercise.mode)) throw new TrainingPageInputError(`${label}：请选择训练方式。`);
      if (!Array.isArray(exercise.weightBlocks) || exercise.weightBlocks.length === 0) throw new TrainingPageInputError(`${label}：至少需要一个训练区块。`);
      return {
        id: exercise.id,
        ...(typeof exercise.exerciseDefinitionId === 'string' && exercise.exerciseDefinitionId.trim() ? { exerciseDefinitionId: exercise.exerciseDefinitionId } : {}),
        nameSnapshot: exercise.nameSnapshot.trim(),
        bodyPart: exercise.bodyPart || null,
        mode: exercise.mode,
        weightBlocks: exercise.weightBlocks.map((block, blockIndex) => {
          if (!Array.isArray(block.sets) || block.sets.length === 0) throw new TrainingPageInputError(`${label}的第 ${blockIndex + 1} 个区块至少需要一组。`);
          return {
            id: block.id,
            weightKg: exercise.mode === 'weighted' ? parseOptionalNumber(block.weightKgText, `${label}负重`, { min: 0 }) : null,
            assistanceKg: exercise.mode === 'assisted' ? parseOptionalNumber(block.assistanceKgText, `${label}辅助重量`, { min: 0 }) : null,
            sets: block.sets.map((set, setIndex) => ({
              id: set.id,
              reps: parseOptionalNumber(set.repsText, `${label}第 ${setIndex + 1} 组次数`, { integer: true, min: 1 }),
              durationSec: parseOptionalNumber(set.durationSecText, `${label}第 ${setIndex + 1} 组训练时间`, { integer: true, min: 0 }),
              restAfterSec: parseOptionalNumber(set.restAfterSecText, `${label}第 ${setIndex + 1} 组间休息`, { integer: true, min: 0 }),
              completed: set.completed !== false
            }))
          };
        })
      };
    });

    return {
      localDate: draft.localDate,
      name: draft.name,
      note: draft.note === undefined ? '' : draft.note,
      startedAt: localDateTimeToIso(draft.startedAtInput, '开始时间'),
      endedAt: localDateTimeToIso(draft.endedAtInput, '结束时间'),
      exercises
    };
  }

  function localDateTimeToIso(value, label = '时间') {
    if (value === null || value === undefined || value === '') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
    if (!match) throw new TrainingPageInputError(`${label}格式无效。`);
    const [year, month, day, hour, minute, second] = match.slice(1).map((part, index) => Number(part || (index === 5 ? 0 : 0)));
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) throw new TrainingPageInputError(`${label}不是有效的本地日期时间。`);
    const date = new Date(year, month - 1, day, hour, minute, second, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day || date.getHours() !== hour || date.getMinutes() !== minute || date.getSeconds() !== second) {
      throw new TrainingPageInputError(`${label}不是有效的本地日期时间。`);
    }
    return date.toISOString();
  }

  function readInitialDateFromSearch(search, trainingRecords = globalThis.DailyFitTrainingRecords) {
    if (!trainingRecords || typeof trainingRecords.isValidLocalDate !== 'function') return null;
    const requestedDate = new URLSearchParams(String(search || '')).get('date');
    return trainingRecords.isValidLocalDate(requestedDate) ? requestedDate : null;
  }

  function readInitialSessionIdFromSearch(search) {
    const requestedId = new URLSearchParams(String(search || '')).get('id');
    return requestedId && requestedId.trim() ? requestedId : null;
  }

  function hydrateSessionToDraft(session, idFactory = createDraftId) {
    if (!session || typeof session !== 'object' || !Array.isArray(session.exercises)) throw new TrainingPageInputError('训练记录内容无效，无法打开编辑。');
    return {
      localDate: session.localDate,
      name: session.name || '',
      note: session.note || '',
      startedAtInput: isoToLocalDateTimeInput(session.startedAt),
      endedAtInput: isoToLocalDateTimeInput(session.endedAt),
      exercises: session.exercises.map((exercise) => {
        const exerciseDefinitionId = typeof exercise.exerciseDefinitionId === 'string' && exercise.exerciseDefinitionId.trim() ? exercise.exerciseDefinitionId : null;
        return {
          id: exercise.id,
          exerciseDefinitionId,
          selectedExerciseId: exerciseDefinitionId || CUSTOM_EXERCISE_ID,
          searchText: '',
          nameSnapshot: exercise.nameSnapshot,
          bodyPart: exercise.bodyPart || null,
          mode: exercise.mode,
          weightBlocks: exercise.weightBlocks.map((block) => ({
            id: block.id,
            weightKgText: block.weightKg === null || block.weightKg === undefined ? '' : String(block.weightKg),
            assistanceKgText: block.assistanceKg === null || block.assistanceKg === undefined ? '' : String(block.assistanceKg),
            sets: block.sets.map((set) => ({
              id: set.id,
              repsText: set.reps === null || set.reps === undefined ? '' : String(set.reps),
              durationSecText: set.durationSec === null || set.durationSec === undefined ? '' : String(set.durationSec),
              restAfterSecText: set.restAfterSec === null || set.restAfterSec === undefined ? '' : String(set.restAfterSec),
              restMode: 'manual',
              completed: set.completed !== false
            }))
          }))
        };
      })
    };
  }

  function isoToLocalDateTimeInput(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
    return `${parts}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  async function initializeTrainingPage(documentObject = document) {
    const form = documentObject.querySelector('#training-form');
    const exerciseList = documentObject.querySelector('#training-exercises');
    const status = documentObject.querySelector('#training-status');
    const saveButton = documentObject.querySelector('#training-save');
    const newButton = documentObject.querySelector('#training-new');
    const addExerciseButton = documentObject.querySelector('#training-add-exercise');
    if (!form || !exerciseList || !status || !saveButton || !newButton || !addExerciseButton) return null;

    let controller;
    let dataClient;
    let exerciseDirectory;
    let exerciseLibraryStore;
    try {
      await globalThis.DailyFitUserContext?.getReady();
      const search = documentObject.defaultView?.location?.search || '';
      const catalog = globalThis.DailyFitExerciseCatalog;
      if (!catalog || typeof catalog.getAllExercises !== 'function') throw new Error('标准动作目录未加载。');
      dataClient = globalThis.DailyFitDataClient.createDataClient(
        globalThis.DailyFitLocalDataAdapter.createLocalDataAdapter({ trainingRecords: globalThis.DailyFitTrainingRecords, exerciseCatalog: catalog })
      );
      let exerciseDefinitions = catalog.getAllExercises();
      exerciseLibraryStore = dataClient.exercises;
      exerciseDirectory = dataClient.exercises;
      if (exerciseDirectory) {
        try {
          exerciseDefinitions = await exerciseDirectory.getAllExercises();
        } catch (error) {
          exerciseDirectory = null;
          exerciseLibraryStore = null;
          status.textContent = `自定义动作库暂不可用，预置动作仍可记录。${error.message || String(error)}`;
          status.classList.add('is-error');
        }
      }
      controller = createTrainingPageController({ dataClient, initialDate: readInitialDateFromSearch(search), exerciseDefinitions });
    } catch (error) {
      status.textContent = error.message || String(error);
      status.classList.add('is-error');
      saveButton.disabled = true;
      addExerciseButton.disabled = true;
      return null;
    }

    const requestedSessionId = readInitialSessionIdFromSearch(documentObject.defaultView?.location?.search || '');
    if (requestedSessionId) {
      form.querySelectorAll('input, textarea, select, button').forEach((control) => { control.disabled = true; });
      status.textContent = '正在读取训练记录…';
      try {
        const session = await controller.loadSession(requestedSessionId);
        if (!session) status.textContent = '没有找到这条训练记录。可以点击“新建训练”开始新的记录。';
      } catch (error) {
        controller.state.sessionLoadFailed = true;
        status.textContent = error.message || String(error);
        status.classList.add('is-error');
      }
    }

    render();
    form.querySelectorAll('input, textarea, select, button').forEach((control) => { control.disabled = false; });
    syncSaveButton();
    if (requestedSessionId && controller.state.sessionLoadFailed) saveButton.disabled = true;
    form.addEventListener('input', handleInput);
    form.addEventListener('change', handleChange);
    form.addEventListener('click', handleClick);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      status.classList.remove('is-error');
      status.textContent = '正在校验并保存训练记录…';
      saveButton.disabled = true;
      try {
        const saved = await controller.save();
        status.textContent = `已保存「${saved.name}」，训练记录已写入本机。修改后可再次保存。`;
        render();
      } catch (error) {
        status.textContent = error.message || String(error);
        status.classList.add('is-error');
        syncSaveButton();
      }
    });
    documentObject.defaultView?.addEventListener('beforeunload', (event) => {
      if (!controller.state.dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });

    function handleInput(event) {
      const target = event.target;
      if (!target.dataset.input) return;
      try {
        switch (target.dataset.input) {
          case 'basic': controller.setBasicValue(target.dataset.field, target.value); break;
          case 'exercise-search':
            controller.setExerciseSearch(target.dataset.exerciseId, target.value);
            renderExerciseOptions(target.dataset.exerciseId);
            break;
          case 'custom-name': controller.setCustomExerciseName(target.dataset.exerciseId, target.value); break;
          case 'block-value': controller.setBlockValue(target.dataset.exerciseId, target.dataset.blockId, target.dataset.field, target.value); break;
          case 'set-value': controller.setSetValue(target.dataset.exerciseId, target.dataset.blockId, target.dataset.setId, target.dataset.field, target.value); break;
          default: return;
        }
        clearStatus();
        syncSaveButton();
      } catch (error) { showError(error); }
    }

    function handleChange(event) {
      const target = event.target;
      try {
        switch (target.dataset.select) {
          case 'exercise': controller.setExerciseChoice(target.dataset.exerciseId, target.value); render(); break;
          case 'body-part': controller.setExerciseBodyPart(target.dataset.exerciseId, target.value); render(); break;
          case 'mode': controller.setExerciseMode(target.dataset.exerciseId, target.value); render(); break;
          case 'custom-movement-pattern': controller.setCustomExerciseMovementPattern(target.dataset.exerciseId, target.value); render(); break;
          case 'rest-mode':
            controller.setRestMode(target.dataset.exerciseId, target.dataset.blockId, target.dataset.setId, target.value);
            render();
            break;
          default: return;
        }
        clearStatus();
        syncSaveButton();
      } catch (error) {
        showError(error);
        render();
      }
    }

    async function handleClick(event) {
      const button = event.target.closest('button[data-action]');
      if (!button) return;
      const { action, exerciseId, blockId, setId } = button.dataset;
      let startedNewSession = false;
      try {
        if (action === 'add-exercise') controller.addExercise();
        else if (action === 'remove-exercise') {
          const exercise = controller.state.exercises.find((item) => item.id === exerciseId);
          if (!exercise || (hasExerciseContent(exercise) && !documentObject.defaultView.confirm('删除此动作及其重量区块和训练组？'))) return;
          controller.removeExercise(exerciseId);
        } else if (action === 'add-block') controller.addWeightBlock(exerciseId);
        else if (action === 'remove-block') {
          const exercise = controller.state.exercises.find((item) => item.id === exerciseId);
          const block = exercise?.weightBlocks.find((item) => item.id === blockId);
          if (block && hasBlockContent(block) && !documentObject.defaultView.confirm('删除此重量区块及其中的训练组？')) return;
          controller.removeWeightBlock(exerciseId, blockId);
        } else if (action === 'add-set') controller.addSet(exerciseId, blockId);
        else if (action === 'remove-set') {
          const set = controller.state.exercises.find((item) => item.id === exerciseId)?.weightBlocks.find((item) => item.id === blockId)?.sets.find((item) => item.id === setId);
          if (set && hasSetContent(set) && !documentObject.defaultView.confirm('删除这一组训练数据？')) return;
          controller.removeSet(exerciseId, blockId, setId);
        } else if (action === 'save-custom-exercise') {
          const exercise = controller.state.exercises.find((item) => item.id === exerciseId);
          if (!exercise || !exercise.nameSnapshot.trim() || !exercise.mode || !exercise.customMovementPattern) throw new TrainingPageInputError('请填写动作名称、动作类型和训练方式后保存到动作库。');
          if (!exerciseLibraryStore || !exerciseDirectory) throw new Error('自定义动作资料库暂不可用。');
          const created = await exerciseLibraryStore.createCustomExercise({
            name: exercise.nameSnapshot.trim(), aliases: [], primaryMuscles: [], secondaryMuscles: [],
            movementPattern: exercise.customMovementPattern, supportedModes: [exercise.mode], equipment: ['user-defined']
          });
          controller.setExerciseDefinitions(await exerciseDirectory.getAllExercises());
          controller.setExerciseChoice(exerciseId, created.id);
          status.textContent = `已将「${created.name}」加入自定义动作库。`;
        } else if (action === 'deactivate-custom-exercise') {
          const exercise = controller.state.exercises.find((item) => item.id === exerciseId);
          if (!exercise?.exerciseDefinitionId || !exerciseLibraryStore || !exerciseDirectory) throw new Error('无法停用当前动作。');
          const definition = await exerciseDirectory.getExerciseById(exercise.exerciseDefinitionId);
          if (definition?.sourceType !== 'custom') throw new TrainingPageInputError('预置动作不能停用。');
          await exerciseLibraryStore.deactivateCustomExercise(exercise.exerciseDefinitionId);
          controller.setExerciseDefinitions(await exerciseDirectory.getAllExercises());
          status.textContent = `已停用「${definition.name}」。历史训练仍保留原动作名称。`;
        } else if (action === 'new-session') {
          if (controller.state.dirty && !documentObject.defaultView.confirm('当前训练尚未保存，开始新训练会放弃当前输入。继续吗？')) return;
          controller.startNew();
          status.textContent = '已开始新的训练记录。';
          startedNewSession = true;
        } else return;
        render();
        if (!startedNewSession) clearStatus();
        syncSaveButton();
      } catch (error) { showError(error); }
    }

    function render() {
      const state = controller.state;
      setValue('#training-date', state.localDate);
      setValue('#training-name', state.name);
      setValue('#training-note', state.note);
      setValue('#training-started-at', state.startedAtInput);
      setValue('#training-ended-at', state.endedAtInput);
      exerciseList.replaceChildren(...state.exercises.map((exercise, index) => renderExerciseCard(exercise, index)));
      saveButton.textContent = state.savedSession ? '保存修改' : '保存训练';
      syncSaveButton();
    }

    function renderExerciseCard(exercise, index) {
      const card = element('article', 'training-exercise-card');
      const heading = element('div', 'training-card-heading');
      heading.append(element('h3', '', `动作 ${index + 1}`));
      const removeAction = actionButton('删除动作', 'remove-exercise', { exerciseId: exercise.id }, 'training-danger-button');
      removeAction.setAttribute('aria-label', `删除动作 ${index + 1}`);
      heading.append(removeAction);

      const selection = element('div', 'training-exercise-selection');
      selection.append(labeledInput(`搜索动作 ${index + 1}`, 'search', exercise.searchText, { input: 'exercise-search', exerciseId: exercise.id, placeholder: '搜索动作名称或部位' }));
      selection.append(labeledSelect(`动作 ${index + 1}`, buildExerciseOptions(exercise), exercise.selectedExerciseId || '', { select: 'exercise', exerciseId: exercise.id }));
      if (exercise.selectedExerciseId === CUSTOM_EXERCISE_ID) {
        selection.append(labeledInput('自定义动作名称', 'text', exercise.nameSnapshot, { input: 'custom-name', exerciseId: exercise.id, placeholder: '输入动作名称', required: true }));
        selection.append(labeledSelect('动作类型', CUSTOM_MOVEMENT_PATTERNS.map((value) => ({ value, label: MOVEMENT_PATTERN_LABELS[value] })), exercise.customMovementPattern || 'isolation', { select: 'custom-movement-pattern', exerciseId: exercise.id }));
        selection.append(labeledSelect('训练部位', simpleOptions(['请选择部位', ...BODY_PARTS], ['', ...BODY_PARTS]), exercise.bodyPart || '', { select: 'body-part', exerciseId: exercise.id }));
      } else {
        const definition = exerciseDefinitions.find((item) => item.id === exercise.exerciseDefinitionId);
        if (definition?.isCustom && definition.isActive !== false) selection.append(actionButton('停用自定义动作', 'deactivate-custom-exercise', { exerciseId: exercise.id }, 'training-text-danger'));
      }
      const definition = exerciseDefinitions.find((item) => item.id === exercise.exerciseDefinitionId);
      const supportedModes = exercise.selectedExerciseId === CUSTOM_EXERCISE_ID
        ? Object.keys(MODE_LABELS)
        : definition?.supportedModes || Object.keys(MODE_LABELS);
      const modeOptions = [
        { value: '', label: '请选择训练方式' },
        ...supportedModes.map((mode) => ({ value: mode, label: MODE_LABELS[mode] || mode }))
      ];
      if (exercise.mode && !supportedModes.includes(exercise.mode)) modeOptions.push({ value: exercise.mode, label: `${MODE_LABELS[exercise.mode] || exercise.mode}（历史训练方式）` });
      selection.append(labeledSelect('训练方式', modeOptions, exercise.mode, { select: 'mode', exerciseId: exercise.id }));
      if (exercise.selectedExerciseId === CUSTOM_EXERCISE_ID) selection.append(actionButton('保存到自定义动作库', 'save-custom-exercise', { exerciseId: exercise.id }, 'training-secondary-button'));
      card.append(heading, selection);

      if (exercise.mode) {
        const blocks = element('div', 'training-block-list');
        exercise.weightBlocks.forEach((block, blockIndex) => blocks.append(renderWeightBlock(exercise, block, blockIndex)));
        card.append(blocks);
        if (exercise.mode !== 'bodyweight') card.append(actionButton('＋ 添加重量区块', 'add-block', { exerciseId: exercise.id }, 'training-secondary-button'));
      }
      return card;
    }

    function renderWeightBlock(exercise, block, blockIndex) {
      const wrapper = element('section', 'training-weight-block');
      const heading = element('div', 'training-subheading');
      heading.append(element('h4', '', exercise.mode === 'bodyweight' ? (exercise.weightBlocks.length > 1 ? `训练组区块 ${blockIndex + 1}` : '训练组') : `重量区块 ${blockIndex + 1}`));
      if (exercise.weightBlocks.length > 1) {
        heading.append(actionButton('删除区块', 'remove-block', { exerciseId: exercise.id, blockId: block.id }, 'training-text-danger'));
      }
      wrapper.append(heading);
      if (exercise.mode === 'weighted') wrapper.append(labeledInput('负重（kg）', 'number', block.weightKgText, { input: 'block-value', field: 'weightKgText', exerciseId: exercise.id, blockId: block.id, min: '0', step: 'any', placeholder: '未填写' }));
      if (exercise.mode === 'assisted') wrapper.append(labeledInput('辅助重量（kg）', 'number', block.assistanceKgText, { input: 'block-value', field: 'assistanceKgText', exerciseId: exercise.id, blockId: block.id, min: '0', step: 'any', placeholder: '未填写' }));

      const setList = element('div', 'training-set-list');
      block.sets.forEach((set, setIndex) => setList.append(renderSet(exercise, block, set, setIndex)));
      wrapper.append(setList, actionButton('＋ 添加训练组', 'add-set', { exerciseId: exercise.id, blockId: block.id }, 'training-secondary-button'));
      return wrapper;
    }

    function renderSet(exercise, block, set, setIndex) {
      const card = element('div', 'training-set-card');
      const heading = element('div', 'training-subheading');
      heading.append(element('h5', '', `第 ${setIndex + 1} 组`));
      heading.append(actionButton('删除组', 'remove-set', { exerciseId: exercise.id, blockId: block.id, setId: set.id }, 'training-text-danger'));
      card.append(heading);
      const grid = element('div', 'training-set-fields');
      grid.append(labeledInput('次数', 'number', set.repsText, { input: 'set-value', field: 'repsText', exerciseId: exercise.id, blockId: block.id, setId: set.id, min: '1', step: '1', placeholder: '未填写' }));
      grid.append(labeledInputWithUnit('训练时间', 'number', set.durationSecText, '秒', { input: 'set-value', field: 'durationSecText', exerciseId: exercise.id, blockId: block.id, setId: set.id, min: '0', step: '1', placeholder: '未填写' }));
      const restField = element('div', 'training-field');
      const restLabel = element('span', 'training-field-label', '组间休息');
      const previous = findPreviousSetInState(controller.state, exercise.id, block.id, set.id);
      const modeSelect = createSelect([
        { value: 'manual', label: '自行输入' },
        { value: 'same', label: '与上一组相同' }
      ], set.restMode, { select: 'rest-mode', exerciseId: exercise.id, blockId: block.id, setId: set.id });
      const sameOption = modeSelect.querySelector('option[value="same"]');
      if (!previous) sameOption.disabled = true;
      restField.append(restLabel, modeSelect);
      if (set.restMode === 'same') {
        restField.append(element('span', 'training-rest-snapshot', set.restAfterSecText === '' ? '已保存为空值快照' : `已保存快照：${set.restAfterSecText} 秒`));
      } else {
        restField.append(inputWithUnitControl('number', set.restAfterSecText, '秒', { input: 'set-value', field: 'restAfterSecText', exerciseId: exercise.id, blockId: block.id, setId: set.id, min: '0', step: '1', placeholder: '未填写' }));
      }
      grid.append(restField);
      card.append(grid);
      return card;
    }

    function buildExerciseOptions(exercise) {
      const filteredItems = searchExerciseDefinitions(exerciseDefinitions, exercise.searchText, [exercise.exerciseDefinitionId]);
      if (exercise.exerciseDefinitionId && !filteredItems.some((item) => item.id === exercise.exerciseDefinitionId)) {
        filteredItems.unshift({ id: exercise.exerciseDefinitionId, name: exercise.nameSnapshot || `未知动作（${exercise.exerciseDefinitionId}）`, bodyPart: exercise.bodyPart, aliases: [], supportedModes: [], isCustom: false, isActive: false });
      }
      const parts = [...new Set(filteredItems.map((item) => item.bodyPart || (item.isCustom ? '自定义动作' : '其他动作')))];
      const groups = parts.map((part) => ({ part, items: filteredItems.filter((item) => (item.bodyPart || (item.isCustom ? '自定义动作' : '其他动作')) === part) }));
      if (exercise.selectedExerciseId && exercise.selectedExerciseId !== CUSTOM_EXERCISE_ID && !groups.some((group) => group.items.some((item) => item.id === exercise.selectedExerciseId))) {
        const selected = exerciseDefinitions.find((item) => item.id === exercise.selectedExerciseId);
        if (selected) groups.unshift({ part: '当前选择', items: [selected] });
      }
      return [{ value: '', label: '请选择动作' }, ...groups.map((group) => ({ label: group.part, options: group.items.map((item) => ({ value: item.id, label: `${item.name}${item.isActive === false ? '（已停用）' : ''}` })) })),
        { value: CUSTOM_EXERCISE_ID, label: '找不到动作？输入自定义动作' }];
    }

    function renderExerciseOptions(exerciseId) {
      const exercise = controller.state.exercises.find((item) => item.id === exerciseId);
      const select = exerciseList.querySelector(`select[data-select="exercise"][data-exercise-id="${cssEscape(exerciseId)}"]`);
      if (!exercise || !select) return;
      const options = buildExerciseOptions(exercise);
      const selected = exercise.selectedExerciseId || '';
      select.replaceChildren(...createOptions(options, selected));
    }

    function syncSaveButton() {
      saveButton.disabled = Boolean(controller.state.sessionLoadFailed || (controller.state.savedSession && !controller.state.dirty));
    }

    function clearStatus() {
      status.classList.remove('is-error');
      status.textContent = controller.state.savedSession ? '有未保存修改。' : '训练内容已暂存于当前页面；点击保存后才会写入本机。';
    }

    function showError(error) {
      status.textContent = error.message || String(error);
      status.classList.add('is-error');
    }

    function setValue(selector, value) {
      const target = form.querySelector(selector);
      if (target) target.value = value ?? '';
    }
  }

  function createExerciseDraft(idFactory) {
    return {
      id: idFactory(),
      exerciseDefinitionId: null,
      selectedExerciseId: '',
      searchText: '',
      nameSnapshot: '',
      bodyPart: null,
      customMovementPattern: 'isolation',
      mode: '',
      weightBlocks: [createWeightBlockDraft(idFactory)]
    };
  }

  function createWeightBlockDraft(idFactory) {
    return { id: idFactory(), weightKgText: '', assistanceKgText: '', sets: [createSetDraft(idFactory)] };
  }

  function createSetDraft(idFactory) {
    return { id: idFactory(), repsText: '', durationSecText: '', restAfterSecText: '', restMode: 'manual', completed: true };
  }

  function findPreviousSetInState(state, exerciseId, blockId, setId) {
    let previous = null;
    for (const exercise of state.exercises) {
      for (const block of exercise.weightBlocks) {
        for (const set of block.sets) {
          if (exercise.id === exerciseId && block.id === blockId && set.id === setId) return previous;
          previous = set;
        }
      }
    }
    return null;
  }

  function searchExerciseCatalog(query = '') {
    const search = String(query).trim().toLocaleLowerCase();
    return EXERCISE_CATALOG.filter((item) => !search || `${item.name} ${item.bodyPart}`.toLocaleLowerCase().includes(search));
  }

  function searchExerciseDefinitions(definitions, query = '', includeIds = []) {
    const needle = normalizeSearch(query);
    const included = new Set(Array.isArray(includeIds) ? includeIds.filter((id) => typeof id === 'string') : []);
    return normalizeExerciseDefinitions(definitions).filter((item) => (item.isActive !== false || included.has(item.id))
      && (!needle || [item.name, ...(item.aliases || []), item.bodyPart || ''].some((value) => normalizeSearch(value).includes(needle))))
      .map((item) => ({ ...item, aliases: [...item.aliases], supportedModes: [...item.supportedModes] }));
  }

  function normalizeExerciseDefinitions(definitions) {
    if (!Array.isArray(definitions)) {
      return EXERCISE_CATALOG.map((exercise) => ({ ...exercise, aliases: [], supportedModes: Object.keys(MODE_LABELS), isCustom: false, isActive: true }));
    }
    return definitions.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string').map((item) => {
      const preset = EXERCISE_CATALOG.find((candidate) => candidate.id === item.id);
      return { ...item, bodyPart: item.bodyPart || preset?.bodyPart || null, aliases: Array.isArray(item.aliases) ? [...item.aliases] : [], supportedModes: Array.isArray(item.supportedModes) ? [...item.supportedModes] : [], isActive: item.isActive !== false };
    });
  }

  function normalizeSearch(value) {
    return String(value ?? '').normalize('NFKC').trim().toLocaleLowerCase();
  }

  function parseOptionalNumber(value, label, options = {}) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < (options.min ?? 0) || (options.integer && !Number.isInteger(number))) {
      throw new TrainingPageInputError(`${label}必须是${options.integer ? '有效整数' : '有效数字'}，未填写时留空。`);
    }
    return number;
  }

  function createDraftId() {
    const cryptoObject = globalThis.crypto;
    if (cryptoObject && typeof cryptoObject.randomUUID === 'function') return cryptoObject.randomUUID();
    throw new Error('当前浏览器无法生成稳定 ID，请使用支持 crypto.randomUUID 的现代浏览器。');
  }

  function getLocalDate() {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function element(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function labeledInput(labelText, type, value, attributes) {
    const wrapper = element('label', 'training-field');
    wrapper.append(element('span', 'training-field-label', labelText), createInput(type, value, attributes));
    return wrapper;
  }

  function labeledInputWithUnit(labelText, type, value, unit, attributes) {
    const wrapper = element('label', 'training-field');
    wrapper.append(element('span', 'training-field-label', labelText), inputWithUnitControl(type, value, unit, attributes));
    return wrapper;
  }

  function inputWithUnitControl(type, value, unit, attributes) {
    const control = element('span', 'training-input-unit-wrap');
    control.append(createInput(type, value, attributes), element('span', 'training-input-unit', unit));
    return control;
  }

  function createInput(type, value, attributes = {}) {
    const input = document.createElement('input');
    input.type = type;
    input.value = value ?? '';
    for (const [key, attributeValue] of Object.entries(attributes)) {
      if (key === 'placeholder' || key === 'min' || key === 'max' || key === 'step') input.setAttribute(key, attributeValue);
      else if (key === 'required') input.required = Boolean(attributeValue);
      else input.dataset[key] = String(attributeValue);
    }
    return input;
  }

  function labeledSelect(labelText, options, value, attributes) {
    const wrapper = element('label', 'training-field');
    wrapper.append(element('span', 'training-field-label', labelText), createSelect(options, value, attributes));
    return wrapper;
  }

  function createSelect(options, value, attributes = {}) {
    const select = document.createElement('select');
    for (const [key, attributeValue] of Object.entries(attributes)) select.dataset[key] = String(attributeValue);
    select.replaceChildren(...createOptions(options, value));
    return select;
  }

  function createOptions(options, value) {
    return options.map((option) => {
      if (Array.isArray(option.options)) {
        const group = document.createElement('optgroup');
        group.label = option.label;
        for (const child of option.options) group.append(createOption(child, value));
        return group;
      }
      return createOption(option, value);
    });
  }

  function createOption(option, value) {
    const node = document.createElement('option');
    node.value = option.value;
    node.textContent = option.label;
    node.selected = option.value === value;
    return node;
  }

  function simpleOptions(labels, values) {
    return labels.map((label, index) => ({ label, value: values[index] }));
  }

  function actionButton(label, action, data = {}, className = '') {
    const button = element('button', className, label);
    button.type = 'button';
    button.dataset.action = action;
    for (const [key, value] of Object.entries(data)) button.dataset[key] = value;
    return button;
  }

  function hasExerciseContent(exercise) {
    return Boolean(exercise.nameSnapshot || exercise.mode || exercise.weightBlocks.some(hasBlockContent));
  }

  function hasBlockContent(block) {
    return Boolean(block.weightKgText || block.assistanceKgText || block.sets.some(hasSetContent));
  }

  function hasSetContent(set) {
    return Boolean(set.repsText || set.durationSecText || set.restAfterSecText);
  }

  function cssEscape(value) {
    if (globalThis.CSS && typeof globalThis.CSS.escape === 'function') return globalThis.CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  class TrainingPageInputError extends Error {
    constructor(message) { super(message); this.name = 'TrainingPageInputError'; }
  }
})();
