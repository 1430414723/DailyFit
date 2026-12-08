// Read-only helpers for showing training sessions in the homepage calendar.
(() => {
  const api = Object.freeze({
    createTrainingCalendarController,
    summarizeTrainingSession,
    formatSessionTime,
    buildTrainingOverview,
    getCalendarDayMarker
  });

  globalThis.DailyFitTrainingCalendar = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  function createTrainingCalendarController(options = {}) {
    const store = options.store;
    const trainingRecords = options.trainingRecords || globalThis.DailyFitTrainingRecords;
    const onState = typeof options.onState === 'function' ? options.onState : () => {};
    if (!store || typeof store.getSessionsByDate !== 'function') throw new Error('训练记录查询接口未加载。');
    if (!trainingRecords || typeof trainingRecords.isValidLocalDate !== 'function') throw new Error('训练记录模型未加载。');

    let generation = 0;
    return Object.freeze({ load, invalidate });

    function invalidate() {
      generation += 1;
    }

    async function load(localDate) {
      if (!trainingRecords.isValidLocalDate(localDate)) throw new TypeError('训练日期必须是有效的 YYYY-MM-DD 日历日期。');
      const requestGeneration = ++generation;
      onState({ localDate, status: 'loading', sessions: [] });
      try {
        const sessions = await store.getSessionsByDate(localDate);
        if (requestGeneration !== generation) return null;
        const safeSessions = Array.isArray(sessions) ? sessions : [];
        const state = { localDate, status: safeSessions.length ? 'ready' : 'empty', sessions: safeSessions };
        onState(state);
        return state;
      } catch (error) {
        if (requestGeneration !== generation) return null;
        const state = { localDate, status: 'error', sessions: [], error };
        onState(state);
        return state;
      }
    }
  }

  function summarizeTrainingSession(session, trainingRecords = globalThis.DailyFitTrainingRecords) {
    if (!trainingRecords || typeof trainingRecords.calculateSessionTotals !== 'function') throw new Error('训练记录计算模块未加载。');
    const totals = trainingRecords.calculateSessionTotals(session);
    const summaryParts = [
      `${session.exercises.length} 个动作`,
      `${totals.totalSets} 组`,
      `${totals.totalReps} 次`,
      `训练 ${formatDuration(totals.totalTrainingTimeSec)}`
    ];
    const volumeParts = [];
    if (totals.weightedVolumeKg > 0) volumeParts.push(`负重容量 ${formatNumber(totals.weightedVolumeKg)} kg·次`);
    if (totals.assistedVolumeKg > 0) volumeParts.push(`辅助统计 ${formatNumber(totals.assistedVolumeKg)} kg·次`);
    return {
      name: session.name,
      timeText: formatSessionTime(session.startedAt, session.endedAt),
      summaryText: summaryParts.join(' · '),
      volumeText: volumeParts.join(' · ')
    };
  }

  function buildTrainingOverview(sessions, options = {}) {
    const year = Number(options.year);
    const month = Number(options.month);
    const today = options.today;
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0 || month > 11 || !isValidDateKey(today)) {
      throw new TypeError('训练统计需要有效的年月和本地日期。');
    }
    const monthStart = makeDateKey(year, month, 1);
    const monthKey = monthStart.slice(0, 7);
    const todayKey = today.slice(0, 7);
    const futureMonth = monthKey > todayKey;
    const currentMonth = monthKey === todayKey;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const periodDays = futureMonth ? 0 : currentMonth ? Number(today.slice(8, 10)) : daysInMonth;
    const periodEnd = futureMonth ? '' : currentMonth ? today : makeDateKey(year, month, daysInMonth);
    const sessionsByDate = new Map();
    for (const session of Array.isArray(sessions) ? sessions : []) {
      if (!session || !isValidDateKey(session.localDate)) continue;
      const onDate = sessionsByDate.get(session.localDate) || [];
      onDate.push(session);
      sessionsByDate.set(session.localDate, onDate);
    }
    const throughToday = [...sessionsByDate.entries()]
      .filter(([date]) => date <= today)
      .flatMap(([, daySessions]) => daySessions);
    const monthSessions = periodDays
      ? throughToday.filter((session) => session.localDate >= monthStart && session.localDate <= periodEnd)
      : [];
    const monthTrainingDays = new Set(monthSessions.map((session) => session.localDate)).size;
    const weekdayNames = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const weekdayDistribution = weekdayNames.map((name) => ({ name, sessionCount: 0, occurrences: 0 }));
    for (let day = 1; day <= daysInMonth && day <= periodDays; day += 1) {
      const dateKey = makeDateKey(year, month, day);
      const localDate = parseLocalDateKey(dateKey);
      if (!localDate) continue;
      const weekday = weekdayDistribution[(localDate.getDay() + 6) % 7];
      weekday.occurrences += 1;
      weekday.sessionCount += sessionsByDate.get(dateKey)?.length || 0;
    }
    return {
      sessionsByDate,
      monthStart,
      periodEnd,
      periodDays,
      futureMonth,
      currentMonth,
      monthSessionCount: monthSessions.length,
      monthTrainingDays,
      averageSessionsPerWeek: periodDays ? monthSessions.length / periodDays * 7 : null,
      totalSessionCount: throughToday.length,
      totalTrainingDays: new Set(throughToday.map((session) => session.localDate)).size,
      weekdayDistribution
    };
  }

  function getCalendarDayMarker(trainingSessionCount, isRestDay) {
    const count = Number.isInteger(trainingSessionCount) && trainingSessionCount > 0 ? trainingSessionCount : 0;
    if (count) return { kind: 'training', label: `${count}次` };
    if (isRestDay) return { kind: 'rest-day', label: '休息' };
    return { kind: 'none', label: '' };
  }

  function isValidDateKey(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    return Boolean(parseLocalDateKey(value));
  }

  function parseLocalDateKey(value) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return date;
  }

  function makeDateKey(year, month, day) {
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function formatSessionTime(startedAt, endedAt) {
    const start = formatLocalTime(startedAt);
    const end = formatLocalTime(endedAt);
    if (start && end) return `${start}–${end}`;
    if (start) return `开始 ${start}`;
    if (end) return `结束 ${end}`;
    return '未记录训练时间';
  }

  function formatLocalTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  function formatDuration(seconds) {
    const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
    const hours = Math.floor(safeSeconds / 3600);
    const minutes = Math.floor((safeSeconds % 3600) / 60);
    const remainingSeconds = safeSeconds % 60;
    if (hours) return `${hours}小时${minutes}分${remainingSeconds}秒`;
    if (minutes) return `${minutes}分${remainingSeconds}秒`;
    return `${remainingSeconds} 秒`;
  }

  function formatNumber(value) {
    return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 }).format(value);
  }
})();
