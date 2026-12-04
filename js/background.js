/**
 * background.js
 * 
 * 【役割】
 * このファイルは「Service Worker（サービスワーカー）」としてバックグラウンドで常に待機・実行されるプログラムです。
 * 拡張機能全体のオン・オフ状態を監視し、ツールバーのアイコンをカラーまたはグレーアウトさせる処理を行います。
 */

function updateIcon(isGlobalEnabled) {
  const suffix = isGlobalEnabled ? '' : '-off';
  chrome.action.setIcon({
    path: {
      "16": `/icons/icon16${suffix}.png`,
      "48": `/icons/icon48${suffix}.png`,
      "128": `/icons/icon128${suffix}.png`
    }
  }).catch(e => console.error("Error setting icon:", e));
}

// Initial set on startup
// ブラウザ起動時の初期化処理
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.sync.get('egovSettings', (result) => {
    const settings = result.egovSettings || { global: true };
    updateIcon(settings.global);
  });
});

// Initial set on install/reload
// 拡張機能がインストール・更新された時の初期化処理
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get('egovSettings', (result) => {
    const settings = result.egovSettings || { global: true };
    updateIcon(settings.global);
  });
});

// Listen for settings changes to update the icon dynamically
// ストレージ（設定値）の変更を検知して、アイコンの表示状態を即座に更新する
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'sync' && changes.egovSettings) {
    const newSettings = changes.egovSettings.newValue;
    if (newSettings && typeof newSettings.global === 'boolean') {
      updateIcon(newSettings.global);
    }
  }
});

// 条文比較表を新しいタブで開く（compare_entry.js の「比較表を開く」から）。
// 拡張機能の画面はページの中から直接は開けない（web_accessible_resources にしない）ので、ここで開く。
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!request || request.type !== 'EGOV_OPEN_COMPARE' || !Array.isArray(request.ids)) return;
  // 送り元は対象サイトの content script だけ
  if (!sender || sender.id !== chrome.runtime.id) return;
  const ids = request.ids.filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)).slice(0, 8);
  if (ids.length < 2) {
    sendResponse({ ok: false });
    return;
  }
  const url = chrome.runtime.getURL(`compare.html?ids=${ids.join(',')}`);
  const opts = { url };
  // 押したタブと同じウィンドウの、そのタブの右隣に開く
  if (sender.tab && typeof sender.tab.windowId === 'number') opts.windowId = sender.tab.windowId;
  if (sender.tab && typeof sender.tab.index === 'number') opts.index = sender.tab.index + 1;
  if (sender.tab && typeof sender.tab.id === 'number') opts.openerTabId = sender.tab.id;
  chrome.tabs.create(opts).catch(e => console.debug('egov-ext: 比較表のタブを開けませんでした:', e));
  // 返事をしないと、送り元の sendMessage が「応答の前に接続が閉じた」で失敗する
  sendResponse({ ok: true });
});
