/**
 * compare_entry.js
 *
 * 条文比較表（compare.html）への入口。
 * - 検索結果（/search）: 各例規の題名の前に「比較」のチェック欄を置く。
 * - 本文（/reiki/{id}）: 題名の下に「比較に加える」と「他の自治体の同じ題名の例規を探す」を置く。
 * - 選んだ例規（比較のかご）は chrome.storage.local に置き、画面の左下に件数・一覧・「比較表を開く」を出す。
 *
 * 通信はしない（かごは端末の中だけ）。比較表を開くと、比較表の画面が条例Webアーカイブから本文を1回で取る。
 * 条例DBは Vue の画面で、検索結果のページ送りでは同じ要素の中身が入れ替わるため、印は毎回「今の題名のリンク」に
 * 合わせ直す（以前の例規のチェックが残らないように）。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  const BASKET_KEY = 'egovCompareBasket';
  const BAR_ID = 'egov-ext-compare-bar';
  const ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

  const state = {
    enabled: false,
    basket: [],          // [{ id, title, place }]
    observer: null,
    timer: null,
    listOpen: false,
    barSignature: ''
  };

  const maxDocs = () => (ext.compare && ext.compare.MAX_DOCS) || 8;
  const inBasket = (id) => state.basket.some(item => item.id === id);

  /* ------------------------------------------------------------------ */
  /* かご                                                                */
  /* ------------------------------------------------------------------ */

  function sanitizeBasket(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    return list.filter(item => item && ID_REGEX.test(item.id) && !seen.has(item.id) && seen.add(item.id))
      .slice(0, maxDocs())
      .map(item => ({ id: item.id, title: String(item.title || item.id).slice(0, 200), place: String(item.place || '').slice(0, 60) }));
  }

  async function loadBasket() {
    try {
      const got = await chrome.storage.local.get(BASKET_KEY);
      state.basket = sanitizeBasket(got && got[BASKET_KEY]);
    } catch (e) {
      state.basket = [];
    }
  }

  function saveBasket() {
    const fail = (e) => console.debug('egov-ext: 比較のかごを保存できませんでした:', e);
    try {
      const done = chrome.storage.local.set({ [BASKET_KEY]: state.basket });
      if (done && typeof done.catch === 'function') done.catch(fail);
    } catch (e) {
      // 拡張機能を読み込み直した後の古いページでは chrome.* が使えない
      fail(e);
    }
  }

  function addToBasket(item) {
    if (!item || !ID_REGEX.test(item.id) || inBasket(item.id)) return false;
    if (state.basket.length >= maxDocs()) return false;
    state.basket.push({ id: item.id, title: item.title || item.id, place: item.place || '' });
    saveBasket();
    return true;
  }

  function removeFromBasket(id) {
    state.basket = state.basket.filter(item => item.id !== id);
    saveBasket();
  }

  function openCompare() {
    const ids = state.basket.map(item => item.id);
    if (ids.length < 2) return;
    const fail = (e) => console.debug('egov-ext: 比較表を開けませんでした:', e);
    try {
      const sent = chrome.runtime.sendMessage({ type: 'EGOV_OPEN_COMPARE', ids });
      if (sent && typeof sent.catch === 'function') sent.catch(fail);
    } catch (e) {
      fail(e);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 検索結果                                                            */
  /* ------------------------------------------------------------------ */

  /** 検索結果のカードの「広島県 三次市」（例規番号の span を除いた字） */
  function placeOfCard(card) {
    const box = card.querySelector('.reiki-content > div');
    if (!box) return '';
    return Array.from(box.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/[\s ]+/g, ' ').trim();
  }

  function decorateSearch() {
    const full = state.basket.length >= maxDocs();
    document.querySelectorAll('.reiki').forEach(card => {
      const link = card.querySelector('.reiki-title h1 a[href*="/reiki/"]');
      if (!link) return;
      const id = ext.getLawIdFromUrl ? ext.getLawIdFromUrl(link.getAttribute('href') || '') : null;
      if (!id) return;
      const h1 = link.parentElement;
      let label = h1.querySelector(':scope > .egov-ext-compare-check');
      if (!label) {
        label = document.createElement('label');
        label.className = 'egov-ext-compare-check';
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.addEventListener('change', () => {
          const cardNow = label.closest('.reiki');
          const linkNow = cardNow && cardNow.querySelector('.reiki-title h1 a[href*="/reiki/"]');
          const idNow = label.dataset.id;
          if (box.checked) {
            if (!addToBasket({ id: idNow, title: linkNow ? linkNow.textContent.trim() : idNow, place: cardNow ? placeOfCard(cardNow) : '' })) box.checked = false;
          } else {
            removeFromBasket(idNow);
          }
          refresh();
        });
        const text = document.createElement('span');
        text.textContent = '比較';
        label.appendChild(box);
        label.appendChild(text);
        h1.insertBefore(label, link);
      }
      label.dataset.id = id;
      const box = label.querySelector('input');
      const checked = inBasket(id);
      if (box.checked !== checked) box.checked = checked;
      const disabled = !checked && full;
      if (box.disabled !== disabled) box.disabled = disabled;
      ext.setHint(label, disabled ? `比べられるのは${maxDocs()}件までです` : (checked
        ? '条文比較表から外します'
        : '条文比較表に加えます。2件以上選ぶと、画面の左下から条の見出しでそろえた表を開けます'));
    });
  }

  /* ------------------------------------------------------------------ */
  /* 本文                                                                */
  /* ------------------------------------------------------------------ */

  /** 本文画面の左の欄の「自治体」の値（「広島県 三次市」） */
  function sidebarPlace() {
    const labels = document.querySelectorAll('.menu .menu-label, .menu p, .menu span, .menu div');
    for (const node of labels) {
      if (node.children.length === 0 && (node.textContent || '').trim() === '自治体') {
        let next = node.nextElementSibling;
        while (next && !/^(UL|OL)$/.test(next.tagName)) next = next.nextElementSibling;
        const li = next && next.querySelector('li');
        if (li) return li.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  }

  function decorateReiki() {
    const id = ext.getLawIdFromUrl ? ext.getLawIdFromUrl(location.href) : null;
    const h1 = document.querySelector('div.title > h1');
    let box = document.querySelector('.egov-ext-compare-entry');
    if (!id || !h1) {
      if (box) box.remove();
      return;
    }
    const title = h1.textContent.trim();
    if (!box || box.parentElement !== h1.parentElement) {
      if (box) box.remove();
      box = document.createElement('div');
      box.className = 'egov-ext-compare-entry';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'egov-ext-compare-add';
      add.addEventListener('click', () => {
        const curId = box.dataset.id;
        if (inBasket(curId)) removeFromBasket(curId);
        else addToBasket({ id: curId, title: box.dataset.title, place: box.dataset.place });
        refresh();
      });
      const find = document.createElement('a');
      find.className = 'egov-ext-compare-find';
      find.target = '_blank';
      find.rel = 'noopener noreferrer';
      box.appendChild(add);
      box.appendChild(find);
      h1.insertAdjacentElement('afterend', box);
    }
    const place = sidebarPlace();
    box.dataset.id = id;
    box.dataset.title = title;
    box.dataset.place = place;

    const add = box.querySelector('.egov-ext-compare-add');
    const added = inBasket(id);
    const full = !added && state.basket.length >= maxDocs();
    const addText = added ? '✓ 比較に加えた（外す）' : '＋ 比較に加える';
    if (add.textContent !== addText) add.textContent = addText;
    add.classList.toggle('is-added', added);
    add.disabled = full;
    ext.setHint(add, full ? `比べられるのは${maxDocs()}件までです` : (added
      ? '条文比較表から外します'
      : '条文比較表に加えます。他の自治体の例規と2件以上選ぶと、画面の左下から条の見出しでそろえた表を開けます'));

    const names = ext.compare ? ext.compare.namesFromPlace(place) : [];
    const stem = ext.compare ? ext.compare.stripMunicipality(title, names) : title;
    const find = box.querySelector('.egov-ext-compare-find');
    const href = `/search?simple=${encodeURIComponent(stem)}`;
    if (find.getAttribute('href') !== href) find.setAttribute('href', href);
    const findText = `他の自治体の「${stem}」を探す`;
    if (find.textContent !== findText) find.textContent = findText;
    ext.setHint(find, `題名から自治体名を外した「${stem}」で検索し、新しいタブで開きます。検索結果の「比較」で条文比較表に加えられます`);
  }

  /* ------------------------------------------------------------------ */
  /* 左下の欄                                                            */
  /* ------------------------------------------------------------------ */

  function renderBar() {
    const show = state.basket.length > 0;
    let bar = document.getElementById(BAR_ID);
    const signature = JSON.stringify([state.basket, state.listOpen]);
    if (!show) {
      if (bar) bar.remove();
      state.barSignature = '';
      return;
    }
    if (bar && signature === state.barSignature && bar.isConnected) return;
    state.barSignature = signature;
    if (!bar) {
      bar = document.createElement('div');
      bar.id = BAR_ID;
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', '条文比較表に加えた例規');
      document.body.appendChild(bar);
    }
    bar.textContent = '';

    const head = document.createElement('div');
    head.className = 'egov-ext-compare-bar-head';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'egov-ext-compare-bar-toggle';
    toggle.setAttribute('aria-expanded', String(state.listOpen));
    toggle.textContent = `条文比較 ${state.basket.length}件 ${state.listOpen ? '▾' : '▴'}`;
    toggle.addEventListener('click', () => { state.listOpen = !state.listOpen; renderBar(); });
    ext.setHint(toggle, state.listOpen ? '選んだ例規の一覧を閉じます' : '選んだ例規の一覧を開きます');
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'egov-ext-compare-bar-open';
    open.textContent = '比較表を開く';
    open.disabled = state.basket.length < 2;
    ext.setHint(open, state.basket.length < 2 ? 'もう1件以上選ぶと開けます' : '選んだ例規を、条の見出しでそろえた表にして新しいタブで開きます。違う字は色で示します');
    open.addEventListener('click', openCompare);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'egov-ext-compare-bar-clear';
    clear.textContent = '空にする';
    ext.setHint(clear, '選んだ例規をすべて外します');
    clear.addEventListener('click', () => {
      state.basket = [];
      state.listOpen = false;
      saveBasket();
      refresh();
    });
    head.appendChild(toggle);
    head.appendChild(open);
    head.appendChild(clear);
    bar.appendChild(head);

    if (state.listOpen) {
      const ul = document.createElement('ul');
      ul.className = 'egov-ext-compare-bar-list';
      state.basket.forEach(item => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = `/reiki/${encodeURIComponent(item.id)}`;
        a.textContent = item.title;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        li.appendChild(a);
        if (item.place) {
          const p = document.createElement('span');
          p.className = 'egov-ext-compare-bar-place';
          p.textContent = item.place;
          li.appendChild(p);
        }
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'egov-ext-compare-bar-remove';
        x.textContent = '×';
        x.setAttribute('aria-label', `${item.title}を外す`);
        ext.setHint(x, 'この例規を条文比較表から外します');
        x.addEventListener('click', () => { removeFromBasket(item.id); refresh(); });
        li.appendChild(x);
        ul.appendChild(li);
      });
      const note = document.createElement('li');
      note.className = 'egov-ext-compare-bar-note';
      note.textContent = `${maxDocs()}件まで選べます。`;
      ul.appendChild(note);
      bar.appendChild(ul);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 全体                                                                */
  /* ------------------------------------------------------------------ */

  function refresh() {
    if (!state.enabled || !document.body) return;
    const path = location.pathname || '';
    if (path.startsWith('/search')) decorateSearch();
    else removeSearchMarks();
    if (/^\/reiki\//.test(path)) decorateReiki();
    else {
      const box = document.querySelector('.egov-ext-compare-entry');
      if (box) box.remove();
    }
    renderBar();
  }

  function schedule() {
    if (state.timer) return;
    state.timer = setTimeout(() => {
      state.timer = null;
      refresh();
    }, 150);
  }

  function removeSearchMarks() {
    document.querySelectorAll('.egov-ext-compare-check').forEach(el => el.remove());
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
    removeSearchMarks();
    const box = document.querySelector('.egov-ext-compare-entry');
    if (box) box.remove();
    const bar = document.getElementById(BAR_ID);
    if (bar) bar.remove();
    state.barSignature = '';
  }

  /**
   * 設定に合わせて入口を出す・消す（content.js の初期化と設定の変更のたびに呼ぶ）。
   * @param {Object} settings
   */
  ext.setupCompareEntry = async function(settings) {
    const on = !!(settings && settings.global && settings.compare !== false);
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
    await loadBasket();
    if (!state.enabled) return;
    if (!state.observer && typeof MutationObserver !== 'undefined') {
      state.observer = new MutationObserver(schedule);
      state.observer.observe(document.body, { childList: true, subtree: true });
    }
    refresh();
  };

  // 他のタブ・比較表の画面でかごが変わったら合わせる
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[BASKET_KEY]) return;
      state.basket = sanitizeBasket(changes[BASKET_KEY].newValue);
      if (state.enabled) refresh();
    });
  }

  // テスト用の公開
  ext._compareEntryInternals = { state, refresh, decorateSearch, decorateReiki, placeOfCard, sanitizeBasket, BASKET_KEY };

})(window.egovExt);
