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
    queryNav: document.getElementById('feature-queryNav'),
    favorite: document.getElementById('feature-favorite')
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

  /** 画面のスイッチ・選択欄を settings に合わせる */
  function reflectSettings() {
    for (const key in toggles) {
      if (toggles[key] && settings[key] !== undefined) toggles[key].checked = settings[key];
    }
    for (const key in selects) {
      if (selects[key] && settings[key] !== undefined) selects[key].value = settings[key];
    }
    updateGlobalState();
  }

  const settingsNotice = document.getElementById('settings-notice');
  let settingsNoticeTimer = null;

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
      if (settingsNotice) {
        settingsNotice.textContent = '設定を保存できませんでした。少し待ってから、もう一度切り替えてください。';
        settingsNotice.hidden = false;
        clearTimeout(settingsNoticeTimer);
        settingsNoticeTimer = setTimeout(() => { settingsNotice.hidden = true; }, 6000);
      }
      return false;
    }
  }

  // Handle changes for toggles
  for (const key in toggles) {
    if (toggles[key]) {
      toggles[key].addEventListener('change', async (e) => {
        settings[key] = e.target.checked;
        if (!(await saveSettings())) return;
        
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
        if (!(await saveSettings())) return;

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

/* ------------------------------------------------------------------ */
/* お気に入り（保存は js/favorites.js）                                  */
/* ------------------------------------------------------------------ */
/*
 * - 一覧: 登録の新しい順。押すと、その例規の最新の版を条例Webアーカイブに1回問い合わせて新しいタブで開く
 *   （最新の版に無い＝廃止・削除等か、確かめられなかったときは、その行に理由と「登録した版を開く」を出す）。
 * - 一覧の ☆ で外した行はその場では消さず、☆ だけ白抜きにする（押し間違えてもすぐ戻せる）。次に開いたときに消える。
 * - 上の欄: 題名・自治体名で絞り込む。Enter で条例Webアーカイブの検索（/search?simple=）を新しいタブで開く。
 * - 今のタブが例規の本文画面なら「開いている例規」を出し、☆ で登録できる（本文画面の content script に聞く）。
 */
document.addEventListener('DOMContentLoaded', async () => {
  const ext = window.egovExt || {};
  const SITE_ORIGIN = 'https://jorei.slis.doshisha.ac.jp';
  const RESOLVE_TIMEOUT_MS = 4000;

  const searchInput = document.getElementById('fav-search');
  const siteSearchBtn = document.getElementById('site-search');
  const siteSearchLabel = document.getElementById('site-search-label');
  const notice = document.getElementById('popup-notice');
  const currentSection = document.getElementById('current-section');
  const currentList = document.getElementById('current-list');
  const favoriteList = document.getElementById('favorite-list');
  const favoriteEmpty = document.getElementById('favorite-empty');
  const favoriteNoMatch = document.getElementById('favorite-nomatch');
  const favoriteCount = document.getElementById('favorite-count');
  if (!searchInput || !favoriteList || !ext.loadFavorites) return;

  const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + '<polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.6 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7" '
    + 'stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

  /** @type {Array<{key: string, id: string, title: string, place: string, addedAt: number}>} */
  let favorites = [];
  /** 登録済みの鍵（版を除いた ID）。☆ の見た目はここを見て決める */
  let favoriteKeys = new Set();
  /** @type {{id: string, title: string, place: string}|null} */
  let currentReiki = null;

  let noticeTimer = null;
  function showNotice(message) {
    notice.textContent = message;
    notice.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
  }

  function renderStar(btn, isFavorite) {
    btn.classList.toggle('is-favorite', isFavorite);
    btn.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    const label = isFavorite ? 'お気に入りから外す' : 'お気に入りに加える';
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }

  /** 一覧・開いている例規の両方にある ☆ をそろえる */
  function syncStars() {
    document.querySelectorAll('.fav-toggle').forEach(btn => {
      renderStar(btn, favoriteKeys.has(btn.dataset.key));
    });
  }

  function updateCount(shown) {
    const total = favorites.filter(f => favoriteKeys.has(f.key)).length;
    if (total === 0) favoriteCount.textContent = '';
    else if (shown !== undefined && shown !== favorites.length) favoriteCount.textContent = `（${shown}／${total}）`;
    else favoriteCount.textContent = `（${total}）`;
  }

  /**
   * 最新の版の ID を条例Webアーカイブに聞く（版を除いた ID で、収録が latest のもの）。
   * reason: 'latest'＝最新の版がある、'notInLatest'＝最新の収録に無い（廃止等）、'failed'＝確かめられなかった（時間切れ・通信の失敗）
   * @param {string} key
   * @returns {Promise<{id: string|null, reason: 'latest'|'notInLatest'|'failed'}>}
   */
  async function resolveLatestId(key) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) return { id: null, reason: 'failed' };
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), RESOLVE_TIMEOUT_MS) : null;
    try {
      const params = new URLSearchParams({ wt: 'json', rows: '1', fl: 'id', q: `reiki_id:"${key}"`, fq: 'collection:latest' });
      const res = await fetch(`${SITE_ORIGIN}/api/reiki/select?${params}`, controller ? { signal: controller.signal } : undefined);
      if (!res.ok) return { id: null, reason: 'failed' };
      const data = await res.json();
      const docs = data && data.response && data.response.docs;
      if (!Array.isArray(docs)) return { id: null, reason: 'failed' };
      const doc = docs[0];
      return doc && /^[A-Za-z0-9_-]{1,64}$/.test(String(doc.id || ''))
        ? { id: String(doc.id), reason: 'latest' }
        : { id: null, reason: 'notInLatest' };
    } catch (e) {
      console.debug('egov-ext: 最新の版を確かめられませんでした:', e);
      return { id: null, reason: 'failed' };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * 版の ID の収録の時期（c2401-… → 「2024年1月収録」）。読めなければ空
   * @param {string} id
   * @returns {string}
   */
  function collectionLabel(id) {
    const m = /^c(\d{2})(\d{2})-/.exec(String(id || ''));
    if (!m) return '';
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? `20${m[1]}年${month}月収録` : '';
  }

  /**
   * 最新の版を開けなかったとき、その行に理由と「登録した版を開く」ボタンを出す。
   * 以前は知らせずに登録した版を開いており、古い版の条文を最新と思って読むおそれがあった
   * @param {{id: string}} fav
   * @param {HTMLElement|null} li
   * @param {'notInLatest'|'failed'} reason
   */
  function showStaleWarning(fav, li, reason) {
    if (!li) return;
    li.classList.add('has-warning');
    let box = li.querySelector('.law-warning');
    if (!box) {
      box = document.createElement('div');
      box.className = 'law-warning';
      box.setAttribute('role', 'alert');
      li.appendChild(box);
    }
    box.textContent = reason === 'notInLatest'
      ? 'この例規は最新の収録にありません（廃止された等の可能性があります）。'
      : '最新の版を確かめられませんでした（時間切れ・通信の失敗）。題名をもう一度押すと確かめ直します。';
    const label = collectionLabel(fav.id);
    const openOld = document.createElement('button');
    openOld.type = 'button';
    openOld.className = 'law-warning-open';
    openOld.textContent = `登録した版${label ? `（${label}）` : ''}を開く`;
    openOld.addEventListener('click', () => openTab(ext.getReikiPageUrl(fav.id)));
    box.appendChild(openOld);
  }

  function openTab(url) {
    chrome.tabs.create({ url });
    window.close();
  }

  async function openFavorite(fav, button) {
    if (button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    const latest = await resolveLatestId(fav.key);
    button.removeAttribute('aria-busy');
    if (latest.id) {
      openTab(ext.getReikiPageUrl(latest.id));
      return;
    }
    showStaleWarning(fav, button.closest('li'), latest.reason);
  }

  /**
   * 一覧の1行（開くボタン＋☆）を作る
   * @param {{key: string, id: string, title: string, place: string}} item
   * @param {{current?: boolean}} [options] - 開いている例規の行（押しても開かない）
   * @returns {HTMLLIElement}
   */
  function buildItem(item, options) {
    const isCurrent = !!(options && options.current);
    const li = document.createElement('li');
    li.className = 'law-item' + (isCurrent ? ' law-item--current' : '');

    const open = document.createElement(isCurrent ? 'div' : 'button');
    open.className = 'law-open';
    if (!isCurrent) {
      open.type = 'button';
      open.title = `${item.title} を新しいタブで開く（最新の版）`;
      open.addEventListener('click', () => openFavorite(item, open));
    }
    const title = document.createElement('span');
    title.className = 'law-title';
    title.textContent = item.title;
    open.appendChild(title);
    if (item.place) {
      const meta = document.createElement('span');
      meta.className = 'law-meta';
      meta.textContent = item.place;
      open.appendChild(meta);
    }

    const star = document.createElement('button');
    star.type = 'button';
    star.className = 'fav-toggle';
    star.dataset.key = item.key;
    star.innerHTML = STAR_SVG;
    renderStar(star, favoriteKeys.has(item.key));
    star.addEventListener('click', async () => {
      const adding = !favoriteKeys.has(item.key);
      // 保存を待たずに見た目を先に変え、保存できなかったら戻す
      if (adding) favoriteKeys.add(item.key);
      else favoriteKeys.delete(item.key);
      syncStars();
      updateCount();
      const result = adding ? await ext.addFavorite(item) : await ext.removeFavorite(item.key);
      if (!result.ok) {
        if (adding) favoriteKeys.delete(item.key);
        else favoriteKeys.add(item.key);
        syncStars();
        updateCount();
        showNotice(ext.describeFavoriteError(result));
        return;
      }
      // 開いている例規を登録したら、一覧にもすぐ出す
      if (adding && !favorites.some(f => f.key === item.key)) {
        favorites.unshift({ ...item, addedAt: Date.now() });
        renderList();
      }
    });

    li.appendChild(open);
    li.appendChild(star);
    return li;
  }

  function normalize(s) {
    return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  }

  /** 入力した語（空白で区切った語のすべて）を題名か自治体名に含むお気に入りだけを出す */
  function renderList() {
    const terms = searchInput.value.split(/[\s　]+/).map(normalize).filter(Boolean);
    const shown = favorites.filter(f => {
      if (terms.length === 0) return true;
      const text = normalize(f.title + ' ' + f.place);
      return terms.every(t => text.includes(t));
    });
    favoriteList.textContent = '';
    shown.forEach(f => favoriteList.appendChild(buildItem(f)));
    favoriteEmpty.hidden = favorites.length > 0;
    favoriteNoMatch.hidden = !(favorites.length > 0 && shown.length === 0);
    if (!favoriteNoMatch.hidden) favoriteNoMatch.textContent = '一致するお気に入りはありません。Enter で条例Webアーカイブを検索できます。';
    updateCount(terms.length > 0 ? shown.length : undefined);
  }

  function renderCurrent() {
    currentList.textContent = '';
    currentSection.hidden = !currentReiki;
    if (!currentReiki) return;
    const key = ext.favoriteKeyOf(currentReiki.id);
    if (!key) {
      currentSection.hidden = true;
      return;
    }
    currentList.appendChild(buildItem({ key, id: currentReiki.id, title: currentReiki.title, place: currentReiki.place }, { current: true }));
  }

  async function loadFavorites() {
    favorites = await ext.loadFavorites();
    favoriteKeys = new Set(favorites.map(f => f.key));
    renderList();
    syncStars();
  }

  /** 今のタブが例規の本文画面なら、その content script に例規の ID・題名・自治体を聞く */
  async function loadCurrentReiki() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tab = tabs && tabs[0];
      if (!tab || typeof tab.id !== 'number') return;
      // 例規の本文画面のタブにだけ聞く（対象サイトは host_permissions にあるので URL が読める。
      // URL が読めないタブは対象サイトではない）
      if (!tab.url || !/^https?:\/\/jorei\.slis\.doshisha\.ac\.jp\/reiki\//.test(tab.url)) return;
      const reply = await chrome.tabs.sendMessage(tab.id, { type: 'EGOV_GET_REIKI_INFO' });
      currentReiki = reply && reply.reiki && reply.reiki.id ? reply.reiki : null;
    } catch (e) {
      currentReiki = null; // 拡張機能を読み込み直す前から開いていたタブ等は返事をしない
    }
    renderCurrent();
  }

  function siteSearchUrl(query) {
    return `${SITE_ORIGIN}/search?simple=${encodeURIComponent(query)}`;
  }

  function updateSiteSearch() {
    const q = searchInput.value.trim();
    siteSearchBtn.hidden = !q;
    if (q) siteSearchLabel.textContent = `「${q}」を条例Webアーカイブで検索`;
  }

  searchInput.addEventListener('input', () => {
    renderList();
    updateSiteSearch();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // 変換確定の Enter では検索しない
    if (e.key === 'Enter') {
      const q = searchInput.value.trim();
      if (!q) return;
      e.preventDefault();
      openTab(siteSearchUrl(q));
    } else if (e.key === 'ArrowDown') {
      const first = favoriteList.querySelector('.law-open');
      if (first) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  siteSearchBtn.addEventListener('click', () => {
    const q = searchInput.value.trim();
    if (q) openTab(siteSearchUrl(q));
  });

  // 一覧の中は ↑↓ で行を移れるようにする（先頭で ↑ なら入力欄へ戻る）
  favoriteList.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const current = e.target;
    if (!current || !current.classList || !current.classList.contains('law-open')) return;
    const buttons = Array.from(favoriteList.querySelectorAll('.law-open'));
    const index = buttons.indexOf(current);
    e.preventDefault();
    if (e.key === 'ArrowDown' && index < buttons.length - 1) buttons[index + 1].focus();
    else if (e.key === 'ArrowUp') {
      if (index > 0) buttons[index - 1].focus();
      else searchInput.focus();
    }
  });

  // 別のタブ・同期している別の端末で登録・解除されたら合わせる（この画面で外した行は残す）
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (!ext.isFavoritesChange(changes, areaName)) return;
      let added = false;
      Object.keys(changes).forEach(k => {
        if (!k.startsWith(ext.FAVORITE_KEY_PREFIX)) return;
        const key = k.slice(ext.FAVORITE_KEY_PREFIX.length);
        if (changes[k].newValue) {
          favoriteKeys.add(key);
          if (!favorites.some(f => f.key === key)) added = true;
        } else {
          favoriteKeys.delete(key);
        }
      });
      if (added) loadFavorites();
      else {
        syncStars();
        updateCount();
      }
    });
  }

  await Promise.all([loadFavorites(), loadCurrentReiki()]);
});
