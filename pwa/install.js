/* Installation UI shared by the login page and the authenticated dashboard. */
(() => {
  'use strict';
  const button = document.querySelector('[data-pwa-install]');
  const help = document.querySelector('[data-pwa-help]');
  if (!button || !help) return;

  const display = window.matchMedia('(display-mode: standalone)');
  const installed = () => display.matches || navigator.standalone === true;
  const iOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let promptEvent = null;
  let registrationFailed = false;

  function refresh() {
    button.hidden = installed();
    if (installed()) help.hidden = true;
  }
  function instructions() {
    let message;
    if (iOS) {
      message = 'Trên iPhone/iPad: mở bằng Safari, chọn Chia sẻ → Thêm vào màn hình chính → Thêm. Nếu có tùy chọn Mở dưới dạng ứng dụng web, hãy bật tùy chọn đó.';
    } else if (/Macintosh/i.test(navigator.userAgent) && /Safari/i.test(navigator.userAgent) && !/Chrome|Chromium|Edg/i.test(navigator.userAgent)) {
      message = 'Trong Safari trên Mac, chọn Tệp → Thêm vào Dock (Add to Dock) nếu trình duyệt hỗ trợ.';
    } else {
      message = 'Trong Chrome/Edge, chọn biểu tượng cài đặt trên thanh địa chỉ hoặc menu trình duyệt → Cài đặt ứng dụng / Thêm vào màn hình chính.';
    }
    if (!window.isSecureContext || registrationFailed) {
      message += ' Nếu cài đặt không khả dụng, hãy kiểm tra chứng chỉ HTTPS của máy POS đã được tin cậy. Không bỏ qua cảnh báo chứng chỉ.';
    }
    help.textContent = message;
    help.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    promptEvent = event;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    promptEvent = null;
    button.hidden = true;
    help.hidden = true;
  });
  if (display.addEventListener) display.addEventListener('change', refresh);

  button.addEventListener('click', async () => {
    if (!promptEvent) {
      instructions();
      return;
    }
    const event = promptEvent;
    promptEvent = null;
    try {
      await event.prompt();
      const result = await event.userChoice;
      if (result.outcome === 'accepted') {
        help.textContent = 'Đã yêu cầu cài Screen DVR.';
        help.hidden = false;
      }
    } catch (_) {
      instructions();
    }
  });
  refresh();

  // HTTPS with a trusted certificate (or secure loopback) is required for SW.
  // Registration failure must never prevent the normal dashboard from working.
  if (window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', {scope: './', updateViaCache: 'none'})
      .catch(() => { registrationFailed = true; if (!help.hidden) instructions(); });
  }
})();
