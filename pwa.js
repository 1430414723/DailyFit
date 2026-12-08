(() => {
  const panel = document.querySelector('#pwa-install-panel');
  const title = document.querySelector('#pwa-install-title');
  const message = document.querySelector('#pwa-install-message');
  const steps = document.querySelector('#pwa-install-steps');
  const installButton = document.querySelector('#pwa-install-button');
  let deferredInstallPrompt = null;

  const userAgent = navigator.userAgent || '';
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const isIOS = /iPhone|iPad|iPod/i.test(`${userAgent} ${platform}`)
    || (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(userAgent);
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches
    || navigator.standalone === true;

  function showInstallPanel({ heading, copy, showButton = false, showSteps = false }) {
    if (!panel) return;
    if (title) title.textContent = heading;
    if (message) message.textContent = copy;
    if (installButton) installButton.hidden = !showButton;
    if (steps) steps.hidden = !showSteps;
    panel.hidden = false;
  }

  function showInstalledState() {
    deferredInstallPrompt = null;
    showInstallPanel({ heading: 'DailyFit 已安装', copy: '可以从手机桌面打开 DailyFit。' });
  }

  if (isStandalone) {
    showInstalledState();
  } else if (isIOS) {
    const isSafari = /Safari/i.test(userAgent) && !/(CriOS|FxiOS|EdgiOS|OPiOS)/i.test(userAgent);
    showInstallPanel({
      heading: '将 DailyFit 添加到主屏幕',
      copy: isSafari
        ? '在 Safari 中按下面步骤添加。'
        : '请先使用 Safari 打开此页面，再按照下面步骤添加。',
      showSteps: true
    });
  } else if (!('serviceWorker' in navigator)) {
    showInstallPanel({
      heading: '当前浏览器暂不支持安装',
      copy: '请使用 Android Chrome 或 iPhone Safari 打开 DailyFit。'
    });
  } else if (isAndroid) {
    showInstallPanel({
      heading: '安装 DailyFit',
      copy: '如果没有出现安装按钮，请打开 Chrome 菜单并选择“安装应用”或“添加到主屏幕”。'
    });
  } else if (!/(Chrome|Chromium|Edg)/i.test(userAgent)) {
    showInstallPanel({
      heading: '当前浏览器可能不支持安装',
      copy: '请使用 Android Chrome 或 iPhone Safari 打开 DailyFit，再添加到手机主屏幕。'
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showInstallPanel({
      heading: '安装 DailyFit',
      copy: '安装后可从手机桌面独立打开，训练数据仍保存在本机。',
      showButton: true
    });
  });

  installButton?.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    const installEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    installButton.disabled = true;
    try {
      await installEvent.prompt();
      const choice = await installEvent.userChoice;
      if (choice?.outcome === 'accepted') {
        showInstallPanel({ heading: '正在安装 DailyFit', copy: '安装完成后可从手机桌面打开。' });
      } else {
        installButton.disabled = false;
        showInstallPanel({
          heading: '安装 DailyFit',
          copy: '你可以稍后再次点击安装，或从浏览器菜单添加到主屏幕。',
          showButton: true
        });
        deferredInstallPrompt = installEvent;
      }
    } catch (error) {
      installButton.disabled = false;
      deferredInstallPrompt = installEvent;
      showInstallPanel({
        heading: '暂时无法启动安装',
        copy: '请稍后重试，或从浏览器菜单选择安装应用。',
        showButton: true
      });
      console.warn('DailyFit installation prompt failed.', error);
    }
  });

  window.addEventListener('appinstalled', showInstalledState);

  if (!('serviceWorker' in navigator)) return;

  const scriptUrl = document.currentScript?.src || location.href;
  const appBase = new URL('./', scriptUrl);
  const workerUrl = new URL('service-worker.js', appBase);
  let updateChosen = false;
  let reloadPending = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateChosen || reloadPending) return;
    reloadPending = true;
    location.reload();
  });

  navigator.serviceWorker.register(workerUrl.href, { scope: appBase.pathname })
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) showUpdate(registration);

      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) showUpdate(registration);
        });
      });

      registration.update().catch(() => {});
      window.setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
    })
    .catch((error) => console.warn('DailyFit offline support registration failed.', error));

  function showUpdate(registration) {
    if (document.querySelector('.pwa-update-notice')) return;
    const host = document.querySelector('.topbar-tools') || document.body;
    const notice = document.createElement('div');
    notice.className = 'pwa-update-notice';
    notice.setAttribute('role', 'status');

    const updateMessage = document.createElement('span');
    updateMessage.textContent = 'DailyFit 有可用更新。';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '刷新应用';
    button.addEventListener('click', () => {
      updateChosen = true;
      button.disabled = true;
      registration.waiting?.postMessage({ type: 'SKIP_WAITING' });
    });
    notice.append(updateMessage, button);
    host.prepend(notice);
  }
})();
