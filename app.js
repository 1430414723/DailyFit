// Homepage orchestration for the local-first training calendar and date details.
async function initializeDailyFitHome() {
await globalThis.DailyFitUserContext?.getReady();
const calendarMonth = document.querySelector('#calendar-month');
const calendarGrid = document.querySelector('#calendar-grid');
const calendarDetail = document.querySelector('#calendar-detail');
const previousMonthButton = document.querySelector('#previous-month');
const nextMonthButton = document.querySelector('#next-month');
const statsPeriod = document.querySelector('#stats-period');
const statsRangeDates = document.querySelector('#stats-range-dates');
const statsRangeToday = document.querySelector('#stats-range-today');
const statsSessionCount = document.querySelector('#stats-session-count');
const statsTrainingDays = document.querySelector('#stats-training-days');
const statsWeeklyAverage = document.querySelector('#stats-weekly-average');
const statsTotalSessions = document.querySelector('#stats-total-sessions');
const weekdayChart = document.querySelector('#weekday-chart');
const statsChartMessage = document.querySelector('#stats-chart-message');

let displayedMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedDate = '';
let trainingSessions = [];
let trainingLoadStatus = 'loading';
let trainingCalendarController = null;
let dailyNotePanelController = null;
let restDayRecords = [];
let restDayLoadStatus = 'loading';
let restDayActionPending = false;

const trainingRecords = globalThis.DailyFitTrainingRecords;
const dataClient = globalThis.DailyFitDataClient.createDataClient(
  globalThis.DailyFitLocalDataAdapter.createLocalDataAdapter({ trainingRecords, exerciseCatalog: globalThis.DailyFitExerciseCatalog })
);
globalThis.DailyFitAppDataClient = dataClient;
const trainingStore = dataClient.sessions;
const restDaysStore = dataClient.restDays;

renderCalendar();
scheduleNextDayRefresh();
loadTrainingSessions();
loadRestDays();

previousMonthButton.addEventListener('click', () => {
  displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() - 1, 1);
  selectedDate = '';
  renderCalendar();
});

nextMonthButton.addEventListener('click', () => {
  displayedMonth = new Date(displayedMonth.getFullYear(), displayedMonth.getMonth() + 1, 1);
  selectedDate = '';
  renderCalendar();
});

calendarGrid.addEventListener('click', (event) => {
  const dayButton = event.target.closest('button[data-date]');
  if (!dayButton) return;
  selectedDate = dayButton.dataset.date;
  calendarGrid.querySelectorAll('.calendar-day').forEach((button) => {
    const isSelected = button.dataset.date === selectedDate;
    button.classList.toggle('is-selected', isSelected);
    button.setAttribute('aria-pressed', String(isSelected));
  });
  renderCalendarDetail();
});

calendarDetail.addEventListener('click', (event) => {
  const restDayButton = event.target.closest('button[data-rest-day-action]');
  if (restDayButton) { handleRestDayAction(restDayButton.dataset.restDayAction, restDayButton.dataset.localDate); return; }
  const button = event.target.closest('button[data-daily-note-action]');
  if (button) handleDailyNoteAction(button.dataset.dailyNoteAction);
});

calendarDetail.addEventListener('input', (event) => {
  if (event.target.matches('[data-daily-note-input]')) dailyNotePanelController?.setDraft(event.target.value);
});

async function loadTrainingSessions() {
  try {
    trainingSessions = await trainingStore.getAllSessions();
    trainingLoadStatus = 'ready';
  } catch (error) {
    trainingSessions = [];
    trainingLoadStatus = 'error';
    console.error('读取训练记录失败。', error);
  }
  renderCalendar();
}

async function loadRestDays() {
  try {
    restDayRecords = await restDaysStore.getAll();
    restDayLoadStatus = 'ready';
  } catch (error) {
    restDayRecords = [];
    restDayLoadStatus = 'error';
    console.error('读取休息日标记失败。', error);
  }
  renderCalendar();
}

function getToday() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function scheduleNextDayRefresh() {
  const now = new Date();
  const nextLocalDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  window.setTimeout(() => {
    renderCalendar();
    scheduleNextDayRefresh();
  }, Math.max(nextLocalDay.getTime() - now.getTime(), 1000));
}

function renderCalendar() {
  const year = displayedMonth.getFullYear();
  const month = displayedMonth.getMonth();
  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const sessionsByDate = groupSessionsByDate(trainingSessions);
  const restDates = new Set(restDayRecords.map((record) => record.localDate));
  const today = getToday();

  calendarMonth.textContent = `${year}年${month + 1}月`;
  calendarGrid.replaceChildren();
  for (let cell = 0; cell < cellCount; cell += 1) {
    const dayNumber = cell - firstWeekday + 1;
    if (dayNumber < 1 || dayNumber > daysInMonth) {
      const blank = document.createElement('span');
      blank.className = 'calendar-blank';
      blank.setAttribute('aria-hidden', 'true');
      calendarGrid.append(blank);
      continue;
    }

    const date = formatDateKey(year, month, dayNumber);
    const daySessions = sessionsByDate.get(date) || [];
    const dayMarker = globalThis.DailyFitTrainingCalendar.getCalendarDayMarker(daySessions.length,
      restDayLoadStatus === 'ready' && restDates.has(date));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'calendar-day';
    button.dataset.date = date;
    button.setAttribute('aria-pressed', String(date === selectedDate));
    if (dayMarker.kind === 'training') button.classList.add('has-training');
    else if (dayMarker.kind === 'rest-day') button.classList.add('has-rest-day');
    if (date === today) button.classList.add('is-today');
    if (date === selectedDate) button.classList.add('is-selected');

    const number = document.createElement('span');
    number.className = 'calendar-day-number';
    number.textContent = String(dayNumber);
    button.append(number);
    if (dayMarker.kind === 'training') {
      const marker = document.createElement('span');
      marker.className = 'calendar-day-training';
      marker.textContent = dayMarker.label;
      button.append(marker);
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，${daySessions.length} 次训练`);
    } else if (dayMarker.kind === 'rest-day') {
      const marker = document.createElement('span');
      marker.className = 'calendar-day-rest';
      marker.textContent = dayMarker.label;
      button.append(marker);
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，已标记休息日`);
    } else if (trainingLoadStatus === 'loading') {
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，正在读取训练记录`);
    } else if (restDayLoadStatus === 'loading') {
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，正在读取日期标记`);
    } else if (restDayLoadStatus === 'error') {
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，休息日标记读取失败`);
    } else {
      button.setAttribute('aria-label', `${formatCalendarDate(date)}，暂无训练记录`);
    }
    calendarGrid.append(button);
  }

  renderCalendarDetail();
  renderTrainingStats();
}

function groupSessionsByDate(sessions) {
  const result = new Map();
  for (const session of sessions) {
    if (!trainingRecords.isValidLocalDate(session.localDate)) continue;
    const entries = result.get(session.localDate) || [];
    entries.push(session);
    result.set(session.localDate, entries);
  }
  return result;
}

function renderTrainingStats() {
  const year = displayedMonth.getFullYear();
  const month = displayedMonth.getMonth();
  const today = getToday();
  const overview = globalThis.DailyFitTrainingCalendar.buildTrainingOverview(trainingSessions, { year, month, today });
  statsPeriod.textContent = `${year}年${month + 1}月`;
  statsRangeDates.textContent = overview.futureMonth
    ? '该月份尚无统计日期'
    : `${formatCalendarDate(overview.monthStart)} 至 ${formatCalendarDate(overview.periodEnd)}`;
  statsRangeToday.textContent = overview.currentMonth ? '包含今天' : '截至本月结束';
  statsSessionCount.textContent = trainingLoadStatus === 'loading' ? '…' : String(overview.monthSessionCount);
  statsTrainingDays.textContent = trainingLoadStatus === 'loading' ? '…' : String(overview.monthTrainingDays);
  statsWeeklyAverage.textContent = trainingLoadStatus === 'loading' || overview.averageSessionsPerWeek === null
    ? '—'
    : overview.averageSessionsPerWeek.toFixed(1);
  statsTotalSessions.textContent = trainingLoadStatus === 'loading' ? '…' : String(overview.totalSessionCount);
  renderWeekdayChart(overview.weekdayDistribution);

  if (trainingLoadStatus === 'error') {
    statsChartMessage.textContent = '训练记录读取失败，统计暂不可用。请刷新页面重试。';
  } else if (trainingLoadStatus === 'loading') {
    statsChartMessage.textContent = '正在读取本地训练记录…';
  } else if (overview.futureMonth) {
    statsChartMessage.textContent = '该月份尚未开始。未来日期的训练记录不计入统计。';
  } else if (overview.monthSessionCount === 0) {
    statsChartMessage.textContent = '本统计周期暂无训练记录。只有保存的训练 session 会计入训练次数。';
  } else {
    statsChartMessage.textContent = '按训练 session 计数；同一天的多次训练分别计算，日期按 localDate 去重统计训练天数。';
  }
}

function renderWeekdayChart(distribution) {
  weekdayChart.replaceChildren();
  const maxCount = Math.max(1, ...distribution.map((item) => item.sessionCount));
  for (const item of distribution) {
    const column = document.createElement('div');
    column.className = 'weekday-column';
    column.setAttribute('role', 'img');
    column.setAttribute('aria-label', `${item.name}：${item.sessionCount} 次训练`);
    const count = document.createElement('span');
    count.className = 'weekday-value';
    count.textContent = String(item.sessionCount);
    const track = document.createElement('div');
    track.className = 'weekday-track';
    const bar = document.createElement('span');
    bar.className = 'weekday-session-bar';
    bar.style.height = item.sessionCount ? `${Math.max(6, item.sessionCount / maxCount * 100)}%` : '0%';
    track.append(bar);
    const label = document.createElement('span');
    label.className = 'weekday-name';
    label.textContent = item.name;
    column.append(count, track, label);
    weekdayChart.append(column);
  }
}

function renderCalendarDetail() {
  calendarDetail.replaceChildren();
  trainingCalendarController?.invalidate();
  dailyNotePanelController?.invalidate();
  if (!selectedDate) {
    const prompt = document.createElement('p');
    prompt.className = 'calendar-detail-prompt';
    prompt.textContent = '点击一个日期查看当天训练和每日备注。';
    calendarDetail.append(prompt);
    return;
  }

  const heading = document.createElement('h3');
  heading.className = 'calendar-detail-date';
  heading.textContent = formatCalendarDate(selectedDate);
  calendarDetail.append(heading);
  appendTrainingCalendarSection(selectedDate);
  appendRestDaySection(selectedDate);
  appendDailyNoteSection(selectedDate);
}

function appendRestDaySection(date) {
  const sessions = trainingSessions.filter((session) => session.localDate === date);
  if (sessions.length) return;

  const section = document.createElement('section');
  section.className = 'calendar-rest-section';
  section.dataset.restDate = date;
  const title = document.createElement('h4');
  title.className = 'calendar-training-title';
  title.textContent = '休息日';
  const content = document.createElement('div');
  content.className = 'calendar-rest-content';
  section.append(title, content);

  if (trainingLoadStatus === 'loading' || restDayLoadStatus === 'loading') {
    content.textContent = '正在读取日期状态…';
  } else if (trainingLoadStatus === 'error' || restDayLoadStatus === 'error') {
    content.textContent = '日期状态读取失败，暂时无法修改休息日标记。';
    content.classList.add('is-error');
  } else {
    const marked = restDayRecords.some((record) => record.localDate === date);
    const message = document.createElement('p');
    message.className = marked ? 'calendar-rest-status is-marked' : 'calendar-rest-status';
    message.textContent = marked ? '已标记为休息日。' : '这一天尚未标记为休息日。';
    const action = createRestDayButton(marked ? '取消休息日' : '标记为休息日', marked ? 'unmark' : 'mark', date);
    section.classList.toggle('is-marked', marked);
    content.append(message, action);
  }
  calendarDetail.append(section);
}

function createRestDayButton(label, action, localDate) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `calendar-rest-button calendar-rest-${action}`;
  button.dataset.restDayAction = action;
  button.dataset.localDate = localDate;
  button.disabled = restDayActionPending;
  button.textContent = label;
  return button;
}

async function handleRestDayAction(action, localDate) {
  if (restDayActionPending || localDate !== selectedDate || !['mark', 'unmark'].includes(action)) return;
  if (trainingLoadStatus !== 'ready' || restDayLoadStatus !== 'ready') return;
  if (trainingSessions.some((session) => session.localDate === localDate)) return;
  if (action === 'unmark' && !window.confirm(`确定取消 ${localDate} 的休息日标记吗？`)) return;
  restDayActionPending = true;
  renderCalendarDetail();
  try {
    if (action === 'mark') {
      const sessions = await trainingStore.getSessionsByDate(localDate);
      if (sessions.length) {
        trainingSessions = await trainingStore.getAllSessions();
        window.alert('当天已经有训练记录，不能标记为休息日。');
        return;
      }
      await restDaysStore.markRestDay(localDate);
    } else {
      await restDaysStore.deleteByDate(localDate);
    }
    restDayRecords = await restDaysStore.getAll();
    restDayLoadStatus = 'ready';
  } catch (error) {
    console.error('更新休息日标记失败。', error);
    window.alert(`休息日操作失败：${error.message || String(error)}`);
  } finally {
    restDayActionPending = false;
    renderCalendar();
  }
}

function appendTrainingCalendarSection(date) {
  const section = document.createElement('section');
  section.className = 'calendar-training-section';
  section.dataset.trainingDate = date;
  const heading = document.createElement('div');
  heading.className = 'calendar-training-heading';
  const title = document.createElement('h4');
  title.className = 'calendar-training-title';
  title.textContent = '当天训练记录';
  const addLink = document.createElement('a');
  addLink.className = 'calendar-training-add';
  addLink.href = `training.html?date=${encodeURIComponent(date)}`;
  addLink.textContent = '+ 添加训练';
  const hasTraining = trainingSessions.some((session) => session.localDate === date);
  const hasRestDay = restDayLoadStatus === 'ready' && restDayRecords.some((record) => record.localDate === date);
  heading.append(title);
  if (hasTraining || !hasRestDay) heading.append(addLink);

  const status = document.createElement('p');
  status.className = 'calendar-training-status';
  status.dataset.trainingStatus = '';
  status.textContent = '正在读取当天训练记录…';
  const list = document.createElement('div');
  list.className = 'calendar-training-list';
  list.dataset.trainingList = '';
  section.append(heading, status, list);
  calendarDetail.append(section);

  try {
    if (!trainingCalendarController) {
      trainingCalendarController = globalThis.DailyFitTrainingCalendar.createTrainingCalendarController({
        store: trainingStore,
        trainingRecords,
        onState: renderTrainingCalendarState,
      });
    }
    trainingCalendarController.load(date);
  } catch (error) {
    status.textContent = `无法读取当天训练记录：${error.message || String(error)}`;
    status.classList.add('is-error');
  }
}

function renderTrainingCalendarState(state) {
  if (state.localDate !== selectedDate) return;
  const section = Array.from(calendarDetail.querySelectorAll('.calendar-training-section'))
    .find((item) => item.dataset.trainingDate === state.localDate);
  if (!section) return;
  const status = section.querySelector('[data-training-status]');
  const list = section.querySelector('[data-training-list]');
  list.replaceChildren();
  status.classList.remove('is-error');
  if (state.status === 'loading') {
    status.textContent = '正在读取当天训练记录…';
    return;
  }
  if (state.status === 'error') {
    status.textContent = `读取当天训练记录失败：${state.error?.message || '请稍后重试。'}`;
    status.classList.add('is-error');
    return;
  }
  if (state.status === 'empty') {
    status.textContent = '当天暂无训练记录。';
    return;
  }

  status.textContent = `共 ${state.sessions.length} 次训练`;
  for (const session of state.sessions) {
    const summary = globalThis.DailyFitTrainingCalendar.summarizeTrainingSession(session, trainingRecords);
    const item = document.createElement('article');
    item.className = 'calendar-training-item';
    const name = document.createElement('h5');
    name.className = 'calendar-training-name';
    name.textContent = summary.name;
    const time = document.createElement('p');
    time.className = 'calendar-training-time';
    time.textContent = summary.timeText;
    const details = document.createElement('p');
    details.className = 'calendar-training-summary';
    details.textContent = summary.summaryText;
    item.append(name, time, details);
    if (summary.volumeText) {
      const volume = document.createElement('p');
      volume.className = 'calendar-training-volume';
      volume.textContent = summary.volumeText;
      item.append(volume);
    }
    const editLink = document.createElement('a');
    editLink.className = 'calendar-training-edit';
    editLink.href = `training.html?id=${encodeURIComponent(session.id)}&date=${encodeURIComponent(session.localDate)}`;
    editLink.textContent = '编辑训练';
    item.append(editLink);
    list.append(item);
  }
}

function appendDailyNoteSection(date) {
  const section = document.createElement('section');
  section.className = 'calendar-note-section';
  section.dataset.noteDate = date;
  const heading = document.createElement('div');
  heading.className = 'calendar-training-heading';
  const title = document.createElement('h4');
  title.className = 'calendar-training-title';
  title.textContent = '每日备注';
  heading.append(title);
  const content = document.createElement('div');
  content.className = 'calendar-note-content';
  content.dataset.dailyNoteContent = '';
  content.setAttribute('aria-live', 'polite');
  section.append(heading, content);
  calendarDetail.append(section);

  try {
    if (!dailyNotePanelController) {
      dailyNotePanelController = globalThis.DailyFitDailyNotePanel.createDailyNotePanelController({ store: dataClient.dailyNotes, onState: renderDailyNoteState });
    }
    dailyNotePanelController.load(date);
  } catch (error) {
    content.textContent = `无法读取每日备注：${error.message || String(error)}`;
    content.classList.add('is-error');
  }
}

function renderDailyNoteState(state) {
  if (state.localDate !== selectedDate) return;
  const section = Array.from(calendarDetail.querySelectorAll('.calendar-note-section'))
    .find((item) => item.dataset.noteDate === state.localDate);
  const content = section?.querySelector('[data-daily-note-content]');
  if (!content) return;
  content.replaceChildren();
  content.classList.toggle('is-error', state.status === 'error');
  if (state.status === 'loading') { content.textContent = '正在读取这一天的备注…'; return; }
  if (state.status === 'error') { content.textContent = `每日备注读取失败：${state.error?.message || '请稍后重试。'}`; return; }
  if (state.status === 'saving' || state.status === 'deleting') {
    content.textContent = state.status === 'saving' ? '正在保存备注…' : '正在删除备注…';
    return;
  }

  if (state.error) {
    const error = document.createElement('p');
    error.className = 'calendar-note-error';
    error.textContent = `操作失败：${state.error.message || String(state.error)}`;
    content.append(error);
  }
  if (state.status === 'editing') {
    const textarea = document.createElement('textarea');
    textarea.className = 'calendar-note-editor';
    textarea.dataset.dailyNoteInput = '';
    textarea.maxLength = 2000;
    textarea.rows = 4;
    textarea.placeholder = '记录当天的身体状态、恢复情况或其他想法';
    textarea.value = state.draft;
    const actions = document.createElement('div');
    actions.className = 'calendar-note-actions';
    actions.append(createDailyNoteButton('保存备注', 'save'), createDailyNoteButton('取消', 'cancel'));
    content.append(textarea, actions);
    return;
  }
  const text = document.createElement('p');
  text.className = state.note ? 'calendar-note-text' : 'calendar-note-empty';
  text.textContent = state.note?.note || '这一天还没有备注。可以记录身体状态、恢复情况或其他想法。';
  const actions = document.createElement('div');
  actions.className = 'calendar-note-actions';
  actions.append(createDailyNoteButton(state.note ? '编辑备注' : '添加备注', 'edit'));
  if (state.note) actions.append(createDailyNoteButton('删除备注', 'delete'));
  content.append(text, actions);
}

function createDailyNoteButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `calendar-note-button calendar-note-${action}`;
  button.dataset.dailyNoteAction = action;
  button.textContent = label;
  return button;
}

async function handleDailyNoteAction(action) {
  if (!dailyNotePanelController) return;
  try {
    if (action === 'edit') dailyNotePanelController.beginEdit();
    else if (action === 'cancel') dailyNotePanelController.cancel();
    else if (action === 'save') await dailyNotePanelController.save();
    else if (action === 'delete') {
      if (!window.confirm(`确定删除 ${selectedDate} 的每日备注吗？`)) return;
      await dailyNotePanelController.remove();
    }
  } catch (error) {
    const current = dailyNotePanelController.state;
    renderDailyNoteState({ ...current, status: current.note ? 'view' : 'editing', error });
  }
}

function formatDateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function formatCalendarDate(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12);
  const weekday = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][date.getDay()];
  return `${year}年${month}月${day}日 ${weekday}`;
}

}

initializeDailyFitHome().catch((error) => {
  console.error('DailyFit initialization failed.', error);
  const status = document.querySelector('#calendar-detail');
  if (status) status.textContent = `本地用户数据暂时无法打开：${error.message || String(error)}。请修复后重试。`;
});
