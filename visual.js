// DailyFit visual preferences and motivation are stored separately from check-ins.
 (async () => {
  await globalThis.DailyFitUserContext?.getReady();
  const dataClient = globalThis.DailyFitAppDataClient || globalThis.DailyFitDataClient.createDataClient(
    globalThis.DailyFitLocalDataAdapter.createLocalDataAdapter({ exerciseCatalog: globalThis.DailyFitExerciseCatalog })
  );
  const BACKGROUND_DB = 'dailyfit.visuals.v1';
  const BACKGROUND_STORE = 'backgrounds';
  const BACKGROUND_KEY = 'user-background';
  const QUOTE_STATE_KEY = 'dailyfit.motivation.v1';
  const FAVORITES_KEY = 'dailyfit.motivation.favorites.v1';
  const MAX_BACKGROUND_BYTES = 10 * 1024 * 1024;
  const RECENT_QUOTE_LIMIT = 24;
  const DEFAULT_BACKGROUND = 'assets/dailyfit-background.png';

  const quotes = [
    '当你坚持不住的时候，意志力会带你杀出重围。',
    '每一次举起，都在回答昨天的自己。',
    '今天的汗水，是明天底气的来源。',
    '不必完美开场，只要继续向前。',
    '力量不是突然拥有的，是一次次练出来的。',
    '把注意力放回下一次呼吸、下一次动作。',
    '你不需要赢过别人，只要不放弃自己。',
    '慢一点没关系，停下来才会错过改变。',
    '每个认真完成的动作，都会留下回响。',
    '身体记得你为它付出的每一天。',
    '今天多坚持一分钟，明天就多一分从容。',
    '训练不只塑造肌肉，也塑造选择。',
    '疲惫会过去，完成训练的骄傲会留下。',
    '真正的进步，常常发生在无人喝彩的时候。',
    '你正在成为那个说到做到的人。',
    '让行动先出发，状态会跟上来。',
    '今天的自己，值得一场认真对待的训练。',
    '没有白费的训练，只有尚未显现的积累。',
    '强大不是不累，而是知道为何继续。',
    '一次专注的训练，胜过许多次犹豫。',
    '为自己守住今天，明天就更值得期待。',
    '持续前进的人，终会走出自己的节奏。',
    '把借口放下，把重量稳稳举起。',
    '训练的回报，藏在日复一日的选择里。',
    '每次开始，都是重新相信自己的机会。',
    '不求一下改变全部，只求今天再向前一点。',
    '你流下的汗，会变成看得见的力量。',
    '认真完成今天，就是对未来最好的投资。',
    '先完成，再精进；先坚持，再突破。',
    '当身体想停下，记得你已经走了多远。',
    '每一组结束时，你都比开始时更坚定。',
    '进步不总是热烈，有时只是没有放弃。',
    '别等动力降临，先给自己一个开始。',
    '你为健康做的每个选择，都算数。',
    '强韧来自反复练习，不来自一时冲动。',
    '今天的坚持，会成为明天的习惯。',
    '把目标拆小，把每一步走实。',
    '力量增长之前，耐心先要增长。',
    '给自己一次全力以赴的机会。',
    '训练结束时，记得感谢那个没有离开的你。',
    '再做一次，就是向更好的自己靠近一次。',
    '身体的变化，始于你决定照顾它的那天。',
    '别和昨天的成绩争辩，用今天的行动回答。',
    '不需要被看见，也可以很有力量。',
    '每一次按计划训练，都是兑现承诺。',
    '今天的节奏由你决定，坚持由你完成。',
    '你能承受的范围，会随着练习不断拓宽。',
    '真正可靠的动力，是一次次做到。',
    '状态普通也能训练，普通的日子最能积累。',
    '把最后一组做完，把今天交给自己。',
    '每次训练都在教你：困难可以被拆解。',
    '不必着急发光，先持续打磨自己。',
    '有目标的人，会把今天过得更具体。',
    '训练场上的认真，会带你走过更远的路。',
    '每一次选择健康，你都在为自己加分。',
    '再小的进步，也比原地等待更有力量。',
    '让呼吸稳定下来，让动作坚定起来。',
    '坚持不是咬牙硬撑，也是在疲惫时懂得调整。',
    '你的节奏不必像任何人，只要继续走。',
    '今天完成的部分，就是今天的胜利。',
    '自律让想做的事，慢慢变成做得到的事。',
    '你和目标之间，隔着一段段完成的训练。',
    '一步一步来，力量会在路上长出来。',
    '不要低估重复的价值，它正在改变你。',
    '休息是计划的一部分，恢复让力量更完整。',
    '认真练，也认真恢复，才能走得更长。',
    '最值得比较的人，是昨天的自己。',
    '把今天练好，远胜于担心遥远的终点。',
    '当你愿意再试一次，局面就还没有结束。',
    '每滴汗都在提醒你：你正在行动。',
    '真正的强者，也会稳稳地照顾自己。',
    '训练是给自己的时间，请把它用得认真。',
    '身体不会辜负长期而温柔的坚持。',
    '目标很远时，就专注脚下这一组。',
    '每个训练日，都是为自己投下的一票。',
    '不被情绪左右，按计划完成该做的事。',
    '如果今天很难，就把任务缩小到下一步。',
    '有时突破不是更重，而是动作更稳。',
    '你正在用行动，建立对自己的信任。',
    '勇气不一定响亮，也可以是安静地开始。',
    '练习掌控身体，也练习掌控选择。',
    '即使进展缓慢，坚持也在累积优势。',
    '把专注留给动作，把结果留给时间。',
    '今天不需要传奇，只需要完成承诺。',
    '每次训练，都让你更熟悉自己的潜力。',
    '变强的过程，先从不再逃避开始。',
    '用耐心打底，用汗水加固，用时间见证。',
    '身体值得你的认真，目标值得你的行动。',
    '练得稳，走得远；坚持住，才有改变。',
    '最好的时机是现在，最好的动作是开始。',
    '今天的训练，就是你给自己的确定答案。',
    '不要等到准备好，训练会让你准备好。',
    '每次结束训练，你都完成了一次自我超越。',
    '能持续的计划，比一时猛烈的冲刺更强。',
    '你的力量，来自你一次也没有轻易放弃。',
    '把疲惫当作信号，调整之后继续前进。',
    '完成今天，再为明天保留期待。',
    '当努力成为习惯，改变就有了方向。',
    '没有捷径，但每一步都算数。',
    '你可以从容，也可以坚定，两者并不冲突。',
    '把每次训练当作和自己并肩作战。',
    '真正的进度，是你仍然愿意回来。',
    '训练不是惩罚身体，而是让身体更有能力。',
    '每一次坚持，都在拓宽你对自己的想象。',
    '不论今天起点如何，都能从下一步开始。',
    '把力量练进身体，也把信心练进生活。',
    '照顾好自己，是长期坚持的第一条规则。',
    '选择继续的人，终会看见新的自己。',
    '每一份努力都有时间表，耐心等它兑现。',
    '训练结束不是终点，而是下一次开始的底气。',
    '让今天留下记录，也留下值得骄傲的自己。',
    '只要方向没变，每一步都在接近目标。',
    '不必一次做到最好，只要比放弃多做一点。',
    '你已经开始了，这比等待完美更重要。',
    '坚持自己的节奏，也尊重身体的信号。',
    '那些看似平凡的日子，正在组成你的成果。',
    '今天训练的意义，是给未来多一种可能。',
    '在困难面前稳住动作，也稳住信念。',
    '你的每一次回归，都比中断更有力量。'
  ].map((text, index) => ({ id: `quote-${String(index + 1).padStart(3, '0')}`, text }));

  // Read-only lookup for backup validation and merge previews.
  globalThis.DailyFitMotivationCatalog = Object.freeze({
    ids: Object.freeze(quotes.map(({ id }) => id)),
    getText(id) { return quotes.find((quote) => quote.id === id)?.text || null; }
  });

  const uploadInput = document.querySelector('#background-upload');
  const resetBackgroundButton = document.querySelector('#background-reset');
  const backgroundFillImage = document.querySelector('#background-image-fill');
  const backgroundImage = document.querySelector('#background-image-contain');
  const quoteText = document.querySelector('#motivation-quote');
  const quoteDate = document.querySelector('#motivation-date');
  const quoteStatus = document.querySelector('#motivation-status');
  const favoriteButton = document.querySelector('#quote-favorite');
  const nextQuoteButton = document.querySelector('#quote-next');
  const quoteRemaining = document.querySelector('#quote-remaining');
  const favoritesOpenButton = document.querySelector('#favorites-open');
  const favoritesCount = document.querySelector('#favorites-count');
  const favoritesDialog = document.querySelector('#favorites-dialog');
  const favoritesCloseButton = document.querySelector('#favorites-close');
  const favoritesList = document.querySelector('#favorites-list');
  const visualMessage = document.querySelector('#visual-message');
  let quoteState = { date: '', quoteId: '', switchCount: 0, recentIds: [] };
  let favorites = [];
  let currentBackgroundUrl = '';

  quoteState = normalizeQuoteState(await dataClient.settings.get(QUOTE_STATE_KEY));
  favorites = normalizeFavorites(await dataClient.settings.get(FAVORITES_KEY));
  await initializeQuoteForToday();
  renderQuote();
  renderFavorites();
  await initializeBackground();

  uploadInput.addEventListener('change', handleBackgroundUpload);
  resetBackgroundButton.addEventListener('click', restoreDefaultBackground);
  favoriteButton.addEventListener('click', () => { void toggleCurrentFavorite(); });
  nextQuoteButton.addEventListener('click', () => { void showNextQuote(); });
  favoritesOpenButton.addEventListener('click', () => {
    renderFavorites();
    favoritesDialog.showModal();
  });
  favoritesCloseButton.addEventListener('click', () => favoritesDialog.close());
  favoritesDialog.addEventListener('click', (event) => {
    if (event.target === favoritesDialog) favoritesDialog.close();
  });
  favoritesList.addEventListener('click', handleFavoriteAction);
  window.setTimeout(() => { void refreshQuoteIfNewDay(); }, millisecondsUntilTomorrow());

  function getLocalDateKey(date = new Date()) {
    const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return localDate.toISOString().slice(0, 10);
  }

  function millisecondsUntilTomorrow() {
    const now = new Date();
    return Math.max(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime() - now.getTime(), 1000);
  }

  async function refreshQuoteIfNewDay() {
    if (quoteState.date !== getLocalDateKey()) {
      await initializeQuoteForToday();
      renderQuote();
    }
    window.setTimeout(() => { void refreshQuoteIfNewDay(); }, millisecondsUntilTomorrow());
  }

  function hashString(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function chooseQuote(excludedIds, seed) {
    let candidates = quotes.filter((quote) => !excludedIds.includes(quote.id));
    if (candidates.length === 0) candidates = quotes.filter((quote) => quote.id !== quoteState.quoteId);
    if (candidates.length === 0) candidates = quotes;
    return candidates[hashString(seed) % candidates.length];
  }

  async function initializeQuoteForToday() {
    const today = getLocalDateKey();
    if (quoteState.date === today && quotes.some((quote) => quote.id === quoteState.quoteId)) return;
    const recent = quoteState.recentIds.filter((id) => quotes.some((quote) => quote.id === id));
    const current = chooseQuote(recent.slice(-RECENT_QUOTE_LIMIT), today);
    quoteState = { date: today, quoteId: current.id, switchCount: 0, recentIds: [...recent, current.id].slice(-RECENT_QUOTE_LIMIT) };
    await saveQuoteState();
  }

  function renderQuote() {
    const quote = quotes.find((item) => item.id === quoteState.quoteId) || quotes[0];
    quoteText.textContent = `“${quote.text}”`;
    quoteDate.textContent = quoteState.date.replaceAll('-', ' / ');
    const remaining = Math.max(0, 3 - quoteState.switchCount);
    quoteRemaining.textContent = `还可切换 ${remaining} 次`;
    nextQuoteButton.disabled = remaining === 0;
    quoteStatus.textContent = remaining === 0 ? '今日切换次数已用完' : '每天最多手动切换三次';
    const isFavorite = favorites.includes(quote.id);
    favoriteButton.setAttribute('aria-pressed', String(isFavorite));
    favoriteButton.classList.toggle('is-favorite', isFavorite);
    favoriteButton.innerHTML = `${isFavorite ? '★' : '☆'} <span>${isFavorite ? '已收藏' : '收藏'}</span>`;
  }

  async function showNextQuote() {
    await initializeQuoteForToday();
    if (quoteState.switchCount >= 3) return;
    const recent = quoteState.recentIds.slice(-RECENT_QUOTE_LIMIT);
    const quote = chooseQuote(recent, `${quoteState.date}:${quoteState.switchCount}:${quoteState.quoteId}`);
    quoteState = {
      date: quoteState.date,
      quoteId: quote.id,
      switchCount: quoteState.switchCount + 1,
      recentIds: [...recent, quote.id].slice(-RECENT_QUOTE_LIMIT)
    };
    await saveQuoteState();
    renderQuote();
  }

  function normalizeQuoteState(value) {
    if (value && typeof value.date === 'string' && typeof value.quoteId === 'string') {
      return { date: value.date, quoteId: value.quoteId, switchCount: Math.min(3, Math.max(0, Number(value.switchCount) || 0)), recentIds: Array.isArray(value.recentIds) ? value.recentIds : [] };
    }
    return { date: '', quoteId: '', switchCount: 0, recentIds: [] };
  }

  async function saveQuoteState() {
    try {
      await dataClient.settings.save(QUOTE_STATE_KEY, quoteState);
      return true;
    } catch (error) {
      showVisualMessage('激励状态无法保存，请检查浏览器本地存储空间。', true);
      return false;
    }
  }

  function normalizeFavorites(value) {
    return Array.isArray(value) ? [...new Set(value.filter((id) => quotes.some((quote) => quote.id === id)))] : [];
  }

  async function saveFavorites() {
    try {
      await dataClient.settings.save(FAVORITES_KEY, favorites);
      return true;
    } catch (error) {
      showVisualMessage('收藏无法保存，请检查浏览器本地存储空间。', true);
      return false;
    }
  }

  async function toggleCurrentFavorite() {
    const id = quoteState.quoteId;
    favorites = favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id];
    if (!await saveFavorites()) return;
    renderQuote();
    renderFavorites();
  }

  function renderFavorites() {
    favoritesCount.textContent = String(favorites.length);
    favoritesList.replaceChildren();
    if (favorites.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'favorites-empty';
      empty.textContent = '还没有收藏语录。看到喜欢的话，点一下星标保存。';
      favoritesList.append(empty);
      return;
    }
    for (const id of [...favorites].reverse()) {
      const quote = quotes.find((item) => item.id === id);
      if (!quote) continue;
      const item = document.createElement('article');
      item.className = 'favorite-item';
      const text = document.createElement('p');
      text.textContent = `“${quote.text}”`;
      const actions = document.createElement('div');
      actions.className = 'favorite-item-actions';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.dataset.action = 'copy';
      copy.dataset.quoteId = id;
      copy.textContent = '复制语录';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.action = 'remove';
      remove.dataset.quoteId = id;
      remove.textContent = '取消收藏';
      actions.append(copy, remove);
      item.append(text, actions);
      favoritesList.append(item);
    }
  }

  async function handleFavoriteAction(event) {
    const button = event.target.closest('button[data-action][data-quote-id]');
    if (!button) return;
    const quote = quotes.find((item) => item.id === button.dataset.quoteId);
    if (!quote) return;
    if (button.dataset.action === 'copy') {
      try {
        await navigator.clipboard.writeText(quote.text);
        showVisualMessage('语录已复制。');
      } catch (error) {
        const fallback = document.createElement('textarea');
        fallback.value = quote.text;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        document.body.append(fallback);
        fallback.select();
        const copied = document.execCommand('copy');
        fallback.remove();
        showVisualMessage(copied ? '语录已复制。' : '复制失败，请手动选择语录。', !copied);
      }
      return;
    }
    favorites = favorites.filter((id) => id !== quote.id);
    if (!await saveFavorites()) return;
    renderFavorites();
    renderQuote();
  }

  async function initializeBackground() {
    applyBackground(DEFAULT_BACKGROUND);
    try {
      const background = await dataClient.visuals.getBackground();
      if (background instanceof Blob) applyBackground(background);
    } catch (error) {
      showVisualMessage('无法读取自定义背景，将继续使用默认背景。', true);
    }
  }

  async function handleBackgroundUpload() {
    const file = uploadInput.files && uploadInput.files[0];
    uploadInput.value = '';
    if (!file) return;
    const extension = file.name.split('.').pop().toLowerCase();
    const supported = ['jpg', 'jpeg', 'png', 'webp'].includes(extension)
      && (!file.type || ['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
    if (!supported) {
      showVisualMessage('请选择 JPG、PNG 或 WebP 图片。', true);
      return;
    }
    if (file.size > MAX_BACKGROUND_BYTES) {
      showVisualMessage('背景图片不能超过 10MB。', true);
      return;
    }
    try {
      await dataClient.visuals.saveBackground(file);
      applyBackground(file);
      showVisualMessage('背景图片已保存并应用。');
    } catch (error) {
      showVisualMessage('背景保存失败，原背景仍会保留。请检查浏览器存储空间。', true);
    }
  }

  async function restoreDefaultBackground() {
    try {
      await dataClient.visuals.clearBackground();
      applyBackground(DEFAULT_BACKGROUND);
      showVisualMessage('已恢复默认背景。');
    } catch (error) {
      showVisualMessage('恢复默认背景失败，当前背景保持不变。', true);
    }
  }

  function applyBackground(background) {
    const nextUrl = background instanceof Blob ? URL.createObjectURL(background) : '';
    const imageUrl = nextUrl || background;
    backgroundFillImage.src = imageUrl;
    backgroundImage.src = imageUrl;
    if (currentBackgroundUrl) URL.revokeObjectURL(currentBackgroundUrl);
    currentBackgroundUrl = nextUrl;
  }

  function showVisualMessage(message, isError = false) {
    visualMessage.textContent = message;
    visualMessage.classList.toggle('is-error', isError);
  }
})().catch((error) => {
  console.error('DailyFit visual initialization failed.', error);
  const message = document.querySelector('#visual-message');
  if (message) message.textContent = `用户偏好数据暂时无法打开：${error.message || String(error)}`;
});
