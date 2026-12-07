/**
 * favorites.js
 *
 * 例規のお気に入り。content script とポップアップの両方から読み込まれる。
 * - 保存・読み込み（chrome.storage.sync。ブラウザの同期で他の端末にもそろう）
 * - 例規の本文画面の題名の下の「☆ お気に入り」ボタン（設定「お気に入り」でオン・オフ。content script のみ）
 * - ポップアップからの「今開いている例規」の問い合わせ（EGOV_GET_REIKI_INFO）への返事
 *
 * 条例DBは同じ例規を収録の時期（版）ごとに別の ID で持つ（c2607-011002-71650058・c1807-011002-71650058）。
 * 版を除いた後ろの部分（011002-71650058。Solr の reiki_id）は版が変わっても同じなので、これを鍵にする。
 * 登録した版の ID も持っておき、ポップアップから開くときは最新の版を探し、無ければ登録した版を開く。
 *
 * 同期ストレージは1項目8KB・全体で約100KB・最大512項目なので、一覧を1つの配列にせず、
 * 1件ずつ「joreiFav:<reiki_id>」のキーに分けて置く（配列だと数十件で1項目の上限に届くうえ、
 * 2台で同時に登録すると後から書いた方の配列で上書きされて片方が消える）。
 * 保存するのは ID・題名・自治体名・登録日時だけで、容量を節約するため短い名前（i/t/p/a）で持つ。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  /** お気に入り1件ごとの chrome.storage.sync のキーの頭。後ろに版を除いた例規の ID を付ける */
  ext.FAVORITE_KEY_PREFIX = 'joreiFav:';

  /** お気に入りの上限。同期ストレージの容量（約100KB）と項目数（512）に余裕を残す */
  ext.FAVORITES_MAX = 300;

  const ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

  /**
   * @typedef {Object} FavoriteReiki
   * @property {string} key     - 版を除いた例規の ID（例: 011002-71650058）
   * @property {string} id      - 登録した版の ID（例: c2607-011002-71650058）
   * @property {string} title   - 題名（例: 札幌市情報公開条例）
   * @property {string} place   - 自治体（例: 北海道 札幌市）
   * @property {number} addedAt - 登録日時（ミリ秒）
   */

  /**
   * 登録・解除の結果
   * @typedef {Object} FavoriteResult
   * @property {boolean} ok
   * @property {'full'|'quota'|'error'|'invalid'} [reason] - 失敗したとき。full: 上限の件数、quota: 同期ストレージの容量
   */

  /**
   * 例規の ID から版を除いた鍵を作る（c2607-011002-71650058 → 011002-71650058）。
   * 版の付かない形の ID はそのまま使う
   * @param {string} id
   * @returns {string|null}
   */
  ext.favoriteKeyOf = function(id) {
    const s = String(id || '');
    if (!ID_REGEX.test(s)) return null;
    const m = s.match(/^c\d{4}-(.+)$/);
    return m ? m[1] : s;
  };

  /**
   * 例規の本文画面の URL（同じサイトの /reiki/{id}）
   * @param {string} id
   * @returns {string}
   */
  ext.getReikiPageUrl = function(id) {
    return 'https://jorei.slis.doshisha.ac.jp/reiki/' + encodeURIComponent(id);
  };

  /**
   * 登録・解除に失敗したときの利用者向けの説明
   * @param {FavoriteResult} result
   * @returns {string}
   */
  ext.describeFavoriteError = function(result) {
    if (result && result.reason === 'full') {
      return `お気に入りは${ext.FAVORITES_MAX}件まで登録できます。使わないものを外してから登録してください`;
    }
    if (result && result.reason === 'quota') {
      return 'ブラウザの同期の保存容量がいっぱいで登録できませんでした。使わないお気に入りを外してください';
    }
    return 'お気に入りを保存できませんでした。もう一度お試しください';
  };

  function storageKeyOf(key) {
    return ext.FAVORITE_KEY_PREFIX + key;
  }

  /**
   * 保存済みのお気に入りを返す（新しく登録したものが先頭）
   * @returns {Promise<FavoriteReiki[]>}
   */
  ext.loadFavorites = async function() {
    try {
      const all = await chrome.storage.sync.get(null);
      return Object.keys(all || {})
        .filter(k => k.startsWith(ext.FAVORITE_KEY_PREFIX) && all[k])
        .map(k => {
          const v = all[k];
          const key = k.slice(ext.FAVORITE_KEY_PREFIX.length);
          const id = ID_REGEX.test(String(v.i || '')) ? String(v.i) : key;
          return { key, id, title: String(v.t || id), place: String(v.p || ''), addedAt: Number(v.a) || 0 };
        })
        .sort((a, b) => b.addedAt - a.addedAt);
    } catch (e) {
      console.debug('egov-ext: お気に入りを読み込めませんでした:', e);
    }
    return [];
  };

  let writeQueue = Promise.resolve();
  function withLock(fn) {
    const next = writeQueue.then(fn, fn);
    writeQueue = next.catch(() => {});
    return next;
  }

  /**
   * お気に入りに加える。登録済みなら題名・自治体・版の ID だけ新しくし、並び順（登録日時）は変えない
   * @param {{id: string, title?: string, place?: string}} reiki
   * @returns {Promise<FavoriteResult>}
   */
  ext.addFavorite = function(reiki) {
    return withLock(async () => {
      const key = ext.favoriteKeyOf(reiki && reiki.id);
      if (!key) return { ok: false, reason: 'invalid' };
      const storageKey = storageKeyOf(key);
      try {
        const got = await chrome.storage.sync.get(storageKey);
        const current = got && got[storageKey];
        if (!current) {
          const list = await ext.loadFavorites();
          if (list.length >= ext.FAVORITES_MAX) return { ok: false, reason: 'full' };
        }
        await chrome.storage.sync.set({
          [storageKey]: {
            i: reiki.id,
            t: String(reiki.title || (current && current.t) || reiki.id).slice(0, 200),
            p: String(reiki.place || (current && current.p) || '').slice(0, 60),
            a: current && current.a ? current.a : Date.now()
          }
        });
        return { ok: true };
      } catch (e) {
        const quota = /quota/i.test(String(e && e.message));
        console.debug('egov-ext: お気に入りを保存できませんでした:', e);
        return { ok: false, reason: quota ? 'quota' : 'error' };
      }
    });
  };

  /**
   * お気に入りから外す
   * @param {string} idOrKey - 版の付いた ID でも、版を除いた鍵でもよい
   * @returns {Promise<FavoriteResult>}
   */
  ext.removeFavorite = function(idOrKey) {
    return withLock(async () => {
      const key = ext.favoriteKeyOf(idOrKey);
      if (!key) return { ok: false, reason: 'invalid' };
      try {
        await chrome.storage.sync.remove(storageKeyOf(key));
        return { ok: true };
      } catch (e) {
        console.debug('egov-ext: お気に入りを外せませんでした:', e);
        return { ok: false, reason: 'error' };
      }
    });
  };

  /**
   * storage.onChanged の変更の中に、お気に入りの登録・解除が含まれているか
   * @param {Object} changes
   * @param {string} areaName
   * @returns {boolean}
   */
  ext.isFavoritesChange = function(changes, areaName) {
    return areaName === 'sync' && Object.keys(changes || {}).some(k => k.startsWith(ext.FAVORITE_KEY_PREFIX));
  };

  /* ------------------------------------------------------------------ */
  /* 本文画面の「☆ お気に入り」ボタン（content script 用）                 */
  /* ------------------------------------------------------------------ */

  const BUTTON_CLASS = 'egov-ext-fav-btn';

  const STAR_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">'
    + '<polygon points="12 2.8 14.9 8.7 21.4 9.6 16.7 14.2 17.8 20.6 12 17.6 6.2 20.6 7.3 14.2 2.6 9.6 9.1 8.7" '
    + 'stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';

  const state = {
    enabled: false,
    keys: new Set(),   // 登録済みの鍵（版を除いた ID）
    loaded: false,
    observer: null,
    timer: null,
    errorTimer: null
  };

  /**
   * 開いている例規の ID・題名・自治体を本文画面から読む。本文画面でなければ null
   * @returns {{id: string, title: string, place: string}|null}
   */
  ext.readCurrentReikiInfo = function() {
    if (!/^\/reiki\//.test(location.pathname || '')) return null;
    const id = ext.getLawIdFromUrl ? ext.getLawIdFromUrl(location.href) : null;
    const h1 = document.querySelector('div.title > h1');
    if (!id || !ID_REGEX.test(id) || !h1) return null;
    const title = h1.textContent.replace(/\s+/g, ' ').trim();
    if (!title) return null;
    return { id, title, place: ext.readSidebarPlace ? ext.readSidebarPlace() : '' };
  };

  /**
   * ボタンの見た目（登録済みかどうか）を合わせる
   * @param {HTMLButtonElement} btn
   * @param {boolean} isFavorite
   */
  function renderButtonState(btn, isFavorite) {
    btn.classList.toggle('is-favorite', isFavorite);
    btn.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
    if (btn.classList.contains('has-error')) return;
    // 色だけでなく文言でも登録済みかどうかが分かるようにする
    const label = btn.querySelector('.egov-ext-fav-label');
    const text = isFavorite ? 'お気に入り済み' : 'お気に入り';
    if (label && label.textContent !== text) label.textContent = text;
    if (ext.setHint) {
      ext.setHint(btn, isFavorite
        ? 'お気に入りから外します'
        : 'この例規をお気に入りに加えます\n拡張機能のアイコンを押すと出る一覧から開けます。開くときは最新の版を開きます');
    }
  }

  /**
   * 保存できなかったことをボタンの中に数秒だけ出す
   * @param {HTMLButtonElement} btn
   * @param {string} message
   */
  function showButtonError(btn, message) {
    const label = btn.querySelector('.egov-ext-fav-label');
    if (!label) return;
    btn.classList.add('has-error');
    label.textContent = '登録できません';
    if (ext.setHint) ext.setHint(btn, '登録できませんでした\n' + message);
    clearTimeout(state.errorTimer);
    state.errorTimer = setTimeout(() => {
      btn.classList.remove('has-error');
      renderButtonState(btn, btn.classList.contains('is-favorite'));
    }, 4000);
  }

  async function handleButtonClick(e) {
    e.preventDefault();
    e.stopPropagation();
    const btn = e.currentTarget;
    const info = ext.readCurrentReikiInfo();
    if (!info) return;
    const key = ext.favoriteKeyOf(info.id);
    const willAdd = !btn.classList.contains('is-favorite');
    // 保存を待たずに見た目を先に変える（押した手応えを遅らせない）。登録したときは星を一度弾ませる
    if (willAdd) state.keys.add(key);
    else state.keys.delete(key);
    renderButtonState(btn, willAdd);
    btn.classList.remove('is-popping');
    if (willAdd) {
      void btn.offsetWidth; // 続けて押したときもアニメーションをやり直す
      btn.classList.add('is-popping');
      setTimeout(() => btn.classList.remove('is-popping'), 400);
    }
    const result = willAdd ? await ext.addFavorite(info) : await ext.removeFavorite(info.id);
    if (!result.ok) {
      if (willAdd) state.keys.delete(key);
      else state.keys.add(key);
      renderButtonState(btn, !willAdd);
      showButtonError(btn, ext.describeFavoriteError(result));
    }
  }

  /**
   * 題名の下に並べる道具の行（お気に入り・比較に加える）。無ければ作る。
   * 題名（h1）の直後に置き、本文の器の外なので構造索引には入らない
   * @param {Element} h1
   * @returns {HTMLDivElement}
   */
  ext.getTitleToolsRow = function(h1) {
    let row = h1.parentElement && h1.parentElement.querySelector(':scope > .egov-ext-title-tools');
    if (!row) {
      row = document.createElement('div');
      row.className = 'egov-ext-title-tools';
      h1.insertAdjacentElement('afterend', row);
    }
    return row;
  };

  /** 中身の無くなった道具の行を取り除く */
  ext.cleanupTitleToolsRow = function() {
    document.querySelectorAll('.egov-ext-title-tools').forEach(row => {
      if (!row.firstElementChild) row.remove();
    });
  };

  function removeButton() {
    document.querySelectorAll('.' + BUTTON_CLASS).forEach(b => b.remove());
    ext.cleanupTitleToolsRow();
  }

  function refresh() {
    if (!state.enabled || !document.body) return;
    const info = ext.readCurrentReikiInfo();
    const h1 = info && document.querySelector('div.title > h1');
    if (!info || !h1) {
      removeButton();
      return;
    }
    const row = ext.getTitleToolsRow(h1);
    let btn = row.querySelector(':scope > .' + BUTTON_CLASS);
    if (!btn) {
      // 行の外に残ったボタン（題名が描き直された等）だけを消す。removeButton() は空の行も消すので、
      // ここで呼ぶと今作った行を消してしまい、ボタンが文書の外に入る（比較表の入口がオフのとき）
      document.querySelectorAll('.' + BUTTON_CLASS).forEach(b => b.remove());
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = BUTTON_CLASS;
      btn.innerHTML = STAR_SVG + '<span class="egov-ext-fav-label">お気に入り</span>';
      btn.addEventListener('click', handleButtonClick);
      row.insertBefore(btn, row.firstChild);
    }
    const isFavorite = state.keys.has(ext.favoriteKeyOf(info.id));
    if (btn.classList.contains('is-favorite') !== isFavorite || !btn.hasAttribute('aria-pressed')) {
      renderButtonState(btn, isFavorite);
    }
  }

  function schedule() {
    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = null;
      refresh();
    }, 150);
  }

  async function reloadKeys() {
    const list = await ext.loadFavorites();
    state.keys = new Set(list.map(f => f.key));
    state.loaded = true;
  }

  function teardown() {
    if (state.observer) {
      state.observer.disconnect();
      state.observer = null;
    }
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    removeButton();
  }

  /**
   * 設定に合わせてボタンを出す・消す（content.js の初期化と設定の変更のたびに呼ぶ）。
   * 条例DBは Vue の画面で題名が後から描かれるので、自分で画面の変化を見て置き直す
   * @param {Object} settings
   */
  ext.setupFavoriteButton = async function(settings) {
    const on = !!(settings && settings.global && settings.favorite !== false);
    if (!on) {
      state.enabled = false;
      teardown();
      return;
    }
    if (state.enabled) {
      schedule();
      return;
    }
    state.enabled = true;
    if (!state.loaded) await reloadKeys();
    if (!state.enabled) return;
    if (!state.observer && typeof MutationObserver !== 'undefined') {
      state.observer = new MutationObserver(schedule);
      state.observer.observe(document.body, { childList: true, subtree: true });
    }
    refresh();
  };

  // content script でだけ、ほかの画面との同期とポップアップからの問い合わせを受ける
  // （ポップアップでも読み込まれるので、本文画面のあるサイトかどうかで分ける）
  const isContentScript = typeof location !== 'undefined' && /(^|\.)jorei\.slis\.doshisha\.ac\.jp$/.test(location.hostname || '');
  if (isContentScript && typeof chrome !== 'undefined') {
    // ポップアップ・別タブ・同期している別の端末で登録・解除されたら、見た目を合わせる
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (!ext.isFavoritesChange(changes, areaName)) return;
        Object.keys(changes).forEach(k => {
          if (!k.startsWith(ext.FAVORITE_KEY_PREFIX)) return;
          const key = k.slice(ext.FAVORITE_KEY_PREFIX.length);
          if (changes[k].newValue) state.keys.add(key);
          else state.keys.delete(key);
        });
        if (state.enabled) refresh();
      });
    }
    // ポップアップが「今開いている例規」を出すために聞いてくる
    if (chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (!request || request.type !== 'EGOV_GET_REIKI_INFO') return;
        sendResponse({ reiki: ext.readCurrentReikiInfo() });
      });
    }
  }

  // テスト用の公開
  ext._favoritesInternals = { state, refresh, reloadKeys, BUTTON_CLASS };

})(window.egovExt);
