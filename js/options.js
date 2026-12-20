/**
 * options.js
 * 
 * 【役割】
 * 詳細設定画面（options.html）のコントロール用スクリプトです。
 * 設定状態の保存、読み込み、条例DBタブへのリアルタイム通知、
 * およびポップアップ操作による設定変更時のリアルタイム同期を担います。
 */
document.addEventListener('DOMContentLoaded', async () => {
  // 各スイッチ要素の参照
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
    queryNav: document.getElementById('feature-queryNav'),
    favorite: document.getElementById('feature-favorite')
  };

  // 初期設定のデフォルト値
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
    favorite: true,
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
  
  // ストレージから現在の設定を読み込み
  try {
    const result = await chrome.storage.sync.get('egovSettings');
    if (result && result.egovSettings) {
      settings = { ...defaultSettings, ...result.egovSettings };
    }
  } catch (e) {
    console.error("Jorei Pro Options: 設定の取得に失敗しました:", e);
  }

  // 現在の設定状態を画面（UI）のスイッチに反映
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

  // カラーUI要素の取得
  const swatches = Array.from(document.querySelectorAll('.def-color-swatch'));
  const colorPicker = document.getElementById('def-color-picker');
  const colorPreview = document.getElementById('def-color-preview-sample');

  function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== 'string') return `rgba(106, 75, 140, ${alpha})`;
    let c = hex.replace('#', '');
    if (c.length === 3) {
      c = c.split('').map(x => x + x).join('');
    }
    const r = parseInt(c.substring(0, 2), 16) || 0;
    const g = parseInt(c.substring(2, 4), 16) || 0;
    const b = parseInt(c.substring(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // 定義語カラーの画面反映
  function syncColorUI() {
    const currentColor = settings.definitionColor || defaultSettings.definitionColor;
    if (colorPicker) {
      colorPicker.value = currentColor.startsWith('#') ? currentColor : '#6a4b8c';
    }
    if (swatches.length > 0) {
      swatches.forEach(swatch => {
        const match = swatch.getAttribute('data-color').toLowerCase() === currentColor.toLowerCase();
        swatch.classList.toggle('active', match);
      });
    }
    if (colorPreview) {
      colorPreview.style.setProperty('--egov-def-color', currentColor);
      colorPreview.style.setProperty('--egov-def-bg', 'transparent');
    }
  }

  syncColorUI();

  // 読書環境プレビューの反映
  const readingPreview = document.getElementById('reading-preview-sample');
  function syncReadingPreview() {
    if (!readingPreview) return;
    const fontSizes = {
      default: '14px',
      medium: '16.1px', // 115%
      large: '18.2px'    // 130%
    };
    const lineHeights = {
      default: '1.6',
      relaxed: '1.85',
      loose: '2.1'
    };
    // 本文に使うものと同じ並び（js/utils.js の ext.READING_FONT_FAMILIES）
    const fontFamilies = {
      default: 'inherit',
      'ud-gothic': '"BIZ UDGothic", "MS Gothic", "Osaka-Mono", "Osaka−等幅", "Hiragino Kaku Gothic ProN", monospace',
      'gothic': '"MS Gothic", "Osaka-Mono", "Osaka−等幅", "BIZ UDGothic", "Hiragino Kaku Gothic ProN", monospace',
      'mincho': '"BIZ UDMincho", "MS Mincho", "Hiragino Mincho ProN", serif'
    };

    readingPreview.style.fontSize = fontSizes[settings.fontSize] || fontSizes.default;
    readingPreview.style.lineHeight = lineHeights[settings.lineHeight] || lineHeights.default;
    readingPreview.style.fontFamily = fontFamilies[settings.fontFamily] || fontFamilies.default;
  }

  syncReadingPreview();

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

  // グローバルスイッチの有効・無効に合わせて画面のスタイル（グレーアウト）を更新
  function updateGlobalState() {
    if (toggles.global && toggles.global.checked) {
      document.body.classList.remove('global-off');
    } else {
      document.body.classList.add('global-off');
    }
    updateDependentState();
  }

  updateGlobalState();

  /** 画面のスイッチ・選択欄・色を settings に合わせる */
  function reflectSettings() {
    for (const key in toggles) {
      if (toggles[key] && settings[key] !== undefined) toggles[key].checked = settings[key];
    }
    for (const key in selects) {
      if (selects[key] && settings[key] !== undefined) selects[key].value = settings[key];
    }
    syncColorUI();
    syncReadingPreview();
    updateGlobalState();
  }

  const saveError = document.getElementById('save-error');
  let saveErrorTimer = null;

  /**
   * 設定を保存する。失敗したとき（同期の書き込みの上限＝1分120回・容量等）は、保存されている設定に画面を戻し、一言出す。
   * 以前は失敗を受け止めず、スイッチが切り替わって見えるだけで保存されていなかった
   * @returns {Promise<boolean>} 保存できたか
   */
  async function saveSettings() {
    try {
      await chrome.storage.sync.set({ egovSettings: settings });
      return true;
    } catch (e) {
      console.debug('egov-ext: 設定を保存できませんでした:', e);
      try {
        const result = await chrome.storage.sync.get('egovSettings');
        settings = { ...defaultSettings, ...((result && result.egovSettings) || {}) };
      } catch (e2) {
        console.debug('egov-ext: 設定を読み直せませんでした:', e2);
      }
      reflectSettings();
      // 色を選んでいる間に先に伝えた分（下の colorPicker の input）も、保存されている設定に戻す
      broadcast(settings);
      if (saveError) {
        saveError.textContent = '設定を保存できませんでした。少し待ってから、もう一度変えてください。';
        saveError.hidden = false;
        clearTimeout(saveErrorTimer);
        saveErrorTimer = setTimeout(() => { saveError.hidden = true; }, 8000);
      }
      return false;
    }
  }

  // 開いているすべての条例DBタブに変更後の設定内容を通知する
  async function broadcast(newSettings) {
    const tabs = await chrome.tabs.query({});
    tabs.forEach(tab => {
      const isJoreiTab = tab.url && tab.url.includes('jorei.slis.doshisha.ac.jp');
      if (isJoreiTab) {
        chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_CHANGED', settings: newSettings }).catch(() => {});
      }
    });
  }

  // スイッチが切り替えられた時の保存とメッセージ送信イベントを登録
  for (const key in toggles) {
    if (toggles[key]) {
      toggles[key].addEventListener('change', async (e) => {
        settings[key] = e.target.checked;
        if (!(await saveSettings())) return;
        
        if (key === 'global') {
          updateGlobalState();
        }
        updateDependentState();

        broadcast(settings);
      });
    }
  }

  // プルダウンメニューが変更された時のイベント登録
  for (const key in selects) {
    if (selects[key]) {
      selects[key].addEventListener('change', async (e) => {
        settings[key] = e.target.value;
        if (key === 'fontSize' || key === 'lineHeight' || key === 'fontFamily') {
          syncReadingPreview();
        }
        if (!(await saveSettings())) return;
        broadcast(settings);
      });
    }
  }

  // カラースウォッチのクリック
  if (swatches.length > 0) {
    swatches.forEach(swatch => {
      swatch.addEventListener('click', async () => {
        const selectedColor = swatch.getAttribute('data-color');
        if (!selectedColor) return;
        settings.definitionColor = selectedColor;
        syncColorUI();
        if (!(await saveSettings())) return;
        broadcast(settings);
      });
    });
  }

  // カラーピッカーの変更。
  // 選んでいる間（input）は画面とタブの色だけ変え、保存は決めたとき（change）に1回だけにする。
  // 以前は input のたびに保存し、ドラッグですぐに同期の書き込みの上限（1分120回）に届いて、
  // その間はほかの設定・お気に入りの保存も失敗していた
  if (colorPicker) {
    let broadcastQueued = false;
    colorPicker.addEventListener('input', (e) => {
      settings.definitionColor = e.target.value;
      syncColorUI();
      if (broadcastQueued) return;
      broadcastQueued = true;
      requestAnimationFrame(() => {
        broadcastQueued = false;
        broadcast(settings);
      });
    });
    colorPicker.addEventListener('change', async (e) => {
      settings.definitionColor = e.target.value;
      syncColorUI();
      if (!(await saveSettings())) return;
      broadcast(settings);
    });
  }

  // ポップアップ画面等、他の場所で設定が変更されたことをリアルタイムに検知してスイッチ表示を同期する
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'sync' && changes.egovSettings) {
      const newSettings = changes.egovSettings.newValue;
      if (newSettings) {
        settings = newSettings;
        for (const key in toggles) {
          if (settings[key] !== undefined && toggles[key]) {
            toggles[key].checked = settings[key];
          }
        }
        for (const key in selects) {
          if (selects[key] && settings[key] !== undefined) {
            selects[key].value = settings[key];
          }
        }
        syncColorUI();
        syncReadingPreview();
        updateGlobalState();
      }
    }
  });

});
