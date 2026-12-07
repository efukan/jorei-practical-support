/**
 * popup.js
 * 
 * 【役割】
 * このファイルは、拡張機能のアイコンをクリックして表示される「ポップアップ画面」の
 * 裏側で動くスクリプトです。ユーザーがスイッチを切り替えた時の動きや、設定の保存を担います。
 */
document.addEventListener('DOMContentLoaded', async () => {
  const toggles = {
    global: document.getElementById('feature-global'),
    popup: document.getElementById('feature-popup'),
    definition: document.getElementById('feature-definition'),
    externalLaw: document.getElementById('feature-externalLaw'),
    relatedReiki: document.getElementById('feature-relatedReiki'),
    delegation: document.getElementById('feature-delegation'),
    backref: document.getElementById('feature-backref'),
    quickToggle: document.getElementById('feature-quickToggle'),
    dim: document.getElementById('feature-dim'),
    conjunction: document.getElementById('feature-conjunction'),
    horizontal: document.getElementById('feature-horizontal'),
    halfToFull: document.getElementById('feature-halfToFull'),
    printLayout: document.getElementById('feature-printLayout'),
    indentCorrection: document.getElementById('feature-indentCorrection'),
    jump: document.getElementById('feature-jump'),
    toc: document.getElementById('feature-toc'),
    compare: document.getElementById('feature-compare'),
    queryNav: document.getElementById('feature-queryNav')
  };

  const defaultSettings = {
    global: true,
    popup: true,
    definition: true,
    externalLaw: true,
    relatedReiki: true,
    delegation: true,
    backref: true,
    quickToggle: true,
    compare: true,
    queryNav: true,
    dim: true,
    conjunction: true,
    horizontal: true,
    halfToFull: true,
    highlightControl: 'subtle',
    printLayout: false,
    indentCorrection: true,
    definitionColor: '#6a4b8c',
    jump: true,
    toc: true,
    fontSize: 'default',
    lineHeight: 'default',
    fontFamily: 'ud-gothic'
  };
  
  let settings = defaultSettings;
  try {
    const result = await chrome.storage.sync.get('egovSettings');
    if (result && result.egovSettings) {
      settings = { ...defaultSettings, ...result.egovSettings };
    }
  } catch (e) {
    console.error("Jorei Pro Popup: Storage retrieval failed, utilizing default values:", e);
  }

  // 版の表示は manifest.json の version を正とする（手書きすると古いまま残る）
  const versionTag = document.getElementById('version-tag');
  if (versionTag && chrome.runtime && chrome.runtime.getManifest) {
    versionTag.textContent = 'v' + chrome.runtime.getManifest().version;
  }

  // Sync state to UI
  for (const key in toggles) {
    if (settings[key] !== undefined && toggles[key]) {
      toggles[key].checked = settings[key];
    }
  }

  const selects = {
    highlightControl: document.getElementById('feature-highlightControl'),
    fontSize: document.getElementById('feature-fontSize'),
    lineHeight: document.getElementById('feature-lineHeight'),
    fontFamily: document.getElementById('feature-fontFamily')
  };

  for (const key in selects) {
    if (selects[key] && settings[key] !== undefined) {
      selects[key].value = settings[key];
    }
  }

  /**
   * 参照元の逆引きは「参照条文ポップ」が見つけた例規内参照を材料にするので、それがオフのときは働かない。
   * そのときはスイッチのカードを薄くし、理由を title に出す（スイッチ自体は切り替えられる）
   */
  const UNAVAILABLE_NOTE = '「参照条文ポップ」がオフのため使えません（参照元の逆引きは、参照条文ポップが見つけた参照を材料にします）';
  function updateDependentState() {
    const card = toggles.backref && toggles.backref.closest('.setting-card');
    if (!card) return;
    if (card.dataset.originalTitle === undefined) card.dataset.originalTitle = card.getAttribute('title') || '';
    const unavailable = !(toggles.popup && toggles.popup.checked);
    card.classList.toggle('is-unavailable', unavailable);
    if (unavailable) card.setAttribute('title', UNAVAILABLE_NOTE);
    else if (card.dataset.originalTitle) card.setAttribute('title', card.dataset.originalTitle);
    else card.removeAttribute('title');
  }

  function updateGlobalState() {
    if (toggles.global && toggles.global.checked) {
      document.body.classList.remove('global-off');
    } else {
      document.body.classList.add('global-off');
    }
    updateDependentState();
  }

  updateGlobalState();

  // Handle changes for toggles
  for (const key in toggles) {
    if (toggles[key]) {
      toggles[key].addEventListener('change', async (e) => {
        settings[key] = e.target.checked;
        await chrome.storage.sync.set({ egovSettings: settings });
        
        if (key === 'global') {
          updateGlobalState();
        }
        updateDependentState();

        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs.length > 0) {
          const isJoreiTab = !tabs[0].url || tabs[0].url.includes('jorei.slis.doshisha.ac.jp');
          if (isJoreiTab) {
            chrome.tabs.sendMessage(tabs[0].id, { type: 'SETTINGS_CHANGED', settings }).catch(() => {});
          }
        }
      });
    }
  }

  // Handle changes for dropdowns
  for (const key in selects) {
    if (selects[key]) {
      selects[key].addEventListener('change', async (e) => {
        settings[key] = e.target.value;
        await chrome.storage.sync.set({ egovSettings: settings });

        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs.length > 0) {
          const isJoreiTab = !tabs[0].url || tabs[0].url.includes('jorei.slis.doshisha.ac.jp');
          if (isJoreiTab) {
            chrome.tabs.sendMessage(tabs[0].id, { type: 'SETTINGS_CHANGED', settings }).catch(() => {});
          }
        }
      });
    }
  }

  // 詳細設定ページを開くボタンのバインド
  const openOptionsBtn = document.getElementById('open-options');
  if (openOptionsBtn) {
    openOptionsBtn.addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
  }

});
