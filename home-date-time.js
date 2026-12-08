// Local homepage date and clock. This module does not read or write storage.
(() => {
  const controllersByDocument = new WeakMap();
  let activeController = null;

  const api = Object.freeze({
    formatHomeDateTime,
    initializeHomeDateTime
  });

  globalThis.DailyFitHomeDateTime = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  if (typeof document !== 'undefined' && document.querySelector('#home-date')) {
    initializeHomeDateTime(document);
  }

  function formatHomeDateTime(date) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new TypeError('日期时间必须是有效的 Date 对象。');
    const dateParts = new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric'
    }).formatToParts(date);
    const part = (type) => dateParts.find((item) => item.type === type)?.value;
    const year = part('year');
    const month = part('month');
    const day = part('day');
    const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' }).format(date);
    const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
    const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return {
      dateText: `${year}年${month}月${day}日 ${weekday}`,
      dateTime: dateKey,
      timeText: time
    };
  }

  function initializeHomeDateTime(documentObject = document, options = {}) {
    const existing = controllersByDocument.get(documentObject);
    if (existing) return existing;
    if (activeController) activeController.dispose();

    const dateElement = documentObject.querySelector('#home-date');
    const timeElement = documentObject.querySelector('#home-time');
    if (!dateElement || !timeElement) return null;

    const now = typeof options.now === 'function' ? options.now : () => new Date();
    const setIntervalFunction = options.setInterval || globalThis.setInterval.bind(globalThis);
    const clearIntervalFunction = options.clearInterval || globalThis.clearInterval.bind(globalThis);
    let timerId = null;
    let disposed = false;

    function refresh() {
      const formatted = formatHomeDateTime(now());
      dateElement.textContent = formatted.dateText;
      dateElement.dateTime = formatted.dateTime;
      timeElement.textContent = formatted.timeText;
      timeElement.dateTime = formatted.timeText;
    }

    function onVisibilityChange() {
      if (documentObject.visibilityState !== 'hidden') refresh();
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      if (timerId !== null) clearIntervalFunction(timerId);
      documentObject.removeEventListener?.('visibilitychange', onVisibilityChange);
      documentObject.defaultView?.removeEventListener?.('pageshow', refresh);
      controllersByDocument.delete(documentObject);
      if (activeController === controller) activeController = null;
    }

    const controller = Object.freeze({ refresh, dispose, get timerId() { return timerId; } });

    // Render synchronously so the component is populated on first paint.
    refresh();
    timerId = setIntervalFunction(refresh, 1000);
    documentObject.addEventListener?.('visibilitychange', onVisibilityChange);
    documentObject.defaultView?.addEventListener?.('pageshow', refresh);
    controllersByDocument.set(documentObject, controller);
    activeController = controller;
    return controller;
  }
})();
