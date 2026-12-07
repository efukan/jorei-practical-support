/**
 * query_nav.js
 *
 * 検索語ナビ。検索結果から例規を開いたとき（URL に ?keyword= がある）に、画面の下の中ほどに小さな欄を出し、
 * 本文の検索語（条例DBが付ける span.query）の件数・何件目か・前へ／次へを示す。
 * 長い例規で黄色の印を目で探し回らずに、検索語の出てくる箇所を順に読めるようにする。
 *
 * - 件数は検索語ごとにも出す。語を押すと、その語だけを順にたどる（もう一度押すと全部に戻る）。
 * - キーは n（次へ）・Shift+N（前へ）。ほかの入力欄で文字を打っているときは横取りしない。
 * - 「×」で閉じると、このページ（同じ URL）では出さない。
 * - 設定「検索語ナビ」（queryNav）がオフ、または「検索語の色」で「消す」を選んでいるときは出さない。
 * - 下へスクロールすると隠れ、上へスクロールすると出る（本文の最下行を隠し続けないように）。
 *   ▲▼・n／Shift+N で移ったときのスクロールでは隠さない（移った先を見ながら続けて押せるように）。
 *
 * 通信しない。保存もしない。本文には印を付けず、今の1件の span.query にクラスを足すだけ。
 * span.query は他の機能（定義語・参照の検出）が一時的に外して付け直すので、要素を覚えておかず、
 * 使うたびに本文から集め直す（今の1件が付け直されて文書から外れたら、同じ番目の要素で引き継ぐ）。
 */

window.egovExt = window.egovExt || {};

(function(ext) {

  const BAR_ID = 'egov-ext-query-nav';
  const CURRENT_CLASS = 'egov-ext-query-current';
  /** 数えない場所（拡張機能の吹き出し・定義語一覧・右下の入れ物）。吹き出しに写した行にも span.query がある */
  const OWN_UI_SELECTOR = '.egov-ext-popup, .egov-ext-definition-sidebar, .egov-ext-header-container, #' + BAR_ID;

  const state = {
    /** 今の1件（span.query）。付け直されて文書から外れていることがある */
    current: null,
    /** 今の1件の、たどる並びの中の番目（0 から）。current が外れたときの引き継ぎに使う */
    index: -1,
    /** 押した語（その語だけをたどる）。null なら全部 */
    word: null,
    /** 「×」で閉じたページ（pathname + search） */
    closedFor: null,
    keysReady: false,
    /** 最後に隠す・出すを決めたときのスクロール位置 */
    lastY: 0,
    /** この時刻（performance.now）までのスクロールは、▲▼で移ったときのものなので隠さない */
    suppressUntil: 0
  };

  /** この量（px）を超えて同じ向きにスクロールしたら隠す・出す（指の小さな揺れでちらつかないように） */
  const SCROLL_THRESHOLD = 8;
  /** ▲▼で移ったあと、このあいだ（ms）のスクロールは自分のものとみなす（scrollIntoView の scroll は次の描画で届く） */
  const OWN_SCROLL_MS = 500;

  function pageKey() {
    return window.location.pathname + window.location.search;
  }

  /** いまの設定で欄を出してよいか（URL の検索語の有無は別に見る） */
  function isEnabled() {
    const s = ext.settings || {};
    return !!(s.global && s.queryNav !== false && s.highlightControl !== 'none' && ext.checkIfLawPage && ext.checkIfLawPage());
  }

  function scrollTop() {
    return window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0;
  }

  /**
   * 欄を隠す・出す。キーボードで欄の中にいるときは隠さない
   * @param {boolean} hidden
   */
  function setHidden(hidden) {
    const bar = document.getElementById(BAR_ID);
    if (!bar) return;
    if (hidden && bar.contains(document.activeElement)) return;
    bar.classList.toggle('is-hidden', hidden);
  }

  /**
   * 下へスクロールしたら隠し、上へスクロールしたら出す。▲▼で移った直後のスクロールでは変えない
   */
  function onScroll() {
    if (!document.getElementById(BAR_ID)) return;
    const y = scrollTop();
    if (performance.now() < state.suppressUntil) {
      state.lastY = y;
      return;
    }
    const dy = y - state.lastY;
    // 小さな動きは位置を更新せずに溜める（ゆっくりのスクロールでも、合わせて閾値を超えたら決める）
    if (Math.abs(dy) < SCROLL_THRESHOLD && y > 0) return;
    state.lastY = y;
    setHidden(dy > 0 && y > 0);
  }

  /**
   * 本文の検索語（span.query）を、文書の順に集める。
   * 拡張機能の吹き出し等の中と、画面に出ていないもの（d1-law 形式の隠れた改正注記の行等）は数えない。
   * 画面に出ているかは配置の計算ができるとき（ブラウザ）だけ見る（jsdom では配置が無いので見ない）
   * @param {HTMLElement} container - 本文の器
   * @param {string|null} [word] - この語だけ（省略で全部）
   * @returns {HTMLElement[]}
   */
  ext.collectQueryMatches = function(container, word) {
    if (!container || !container.querySelectorAll) return [];
    const canMeasure = document.body && document.body.getClientRects().length > 0;
    return Array.from(container.querySelectorAll('span.query')).filter(el => {
      if (word && (el.textContent || '') !== word) return false;
      if (el.closest(OWN_UI_SELECTOR)) return false;
      if (canMeasure && el.getClientRects().length === 0) return false;
      return true;
    });
  };

  /**
   * 欄に並べる語。URL の検索語の順に、本文にしか無い語（サイトが別の形で印を付けたもの）を後ろに足す
   * @param {HTMLElement[]} all
   * @returns {string[]}
   */
  function wordsFor(all) {
    const words = [];
    const seen = new Set();
    const add = (w) => { if (w && !seen.has(w)) { seen.add(w); words.push(w); } };
    (ext.getQueryKeywords ? ext.getQueryKeywords() : []).forEach(add);
    all.forEach(el => add(el.textContent || ''));
    return words;
  }

  /** ヘッダー（上に固定）の下端。次へを押したとき、ここより下の最初の1件から始める */
  function headerBottom() {
    const nav = document.querySelector('nav.header.navbar');
    if (!nav) return 0;
    const rect = nav.getBoundingClientRect();
    return rect.bottom > 0 ? rect.bottom : 0;
  }

  /**
   * 今の1件の、並びの中の番目。文書から外れていたら（他の機能が span.query を付け直した）、
   * 覚えておいた番目の要素を今の1件にする
   * @param {HTMLElement[]} list
   * @returns {number} 無ければ -1
   */
  function resolveCurrent(list) {
    if (state.current) {
      const i = list.indexOf(state.current);
      if (i >= 0) {
        state.index = i;
        return i;
      }
    }
    if (state.index >= 0 && list.length > 0) {
      const i = Math.min(state.index, list.length - 1);
      setCurrent(list[i], i);
      return i;
    }
    return -1;
  }

  /**
   * 今の1件を替える（クラスを付け替える）
   * @param {HTMLElement|null} el
   * @param {number} index
   */
  function setCurrent(el, index) {
    document.querySelectorAll('span.query.' + CURRENT_CLASS).forEach(q => {
      if (q !== el) q.classList.remove(CURRENT_CLASS);
    });
    state.current = el;
    state.index = el ? index : -1;
    if (el) el.classList.add(CURRENT_CLASS);
  }

  /**
   * 次（dir = 1）・前（dir = -1）の1件へ移る。今の1件が無いときは、画面に見えている所から探し始める
   * （次へなら画面の上端より下の最初の1件、前へなら画面の中ほどより上の最後の1件）
   * @param {number} dir
   */
  function move(dir) {
    const container = ext.getLawBody ? ext.getLawBody() : null;
    const list = ext.collectQueryMatches(container, state.word);
    if (list.length === 0) {
      render();
      return;
    }
    let i = resolveCurrent(list);
    if (i < 0) {
      const top = headerBottom();
      const middle = (window.innerHeight || 0) / 2;
      if (dir > 0) {
        i = list.findIndex(el => el.getBoundingClientRect().top >= top);
        if (i < 0) i = 0;
      } else {
        i = -1;
        list.forEach((el, k) => { if (el.getBoundingClientRect().top < middle) i = k; });
        if (i < 0) i = list.length - 1;
      }
    } else {
      // 端まで来たら反対の端へ回る（ブラウザのページ内検索と同じ）
      i = (i + dir + list.length) % list.length;
    }
    const el = list[i];
    setCurrent(el, i);
    // 移ったときのスクロールでは欄を隠さない（隠れていたら出す）
    state.suppressUntil = performance.now() + OWN_SCROLL_MS;
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'nearest' });
    setHidden(false);
    render();
  }

  /**
   * 語を押したら、その語だけをたどる（同じ語をもう一度押したら全部に戻る）。
   * 今の1件がその語なら、その1件から続ける
   * @param {string} word
   */
  function toggleWord(word) {
    state.word = state.word === word ? null : word;
    if (state.current && state.word && (state.current.textContent || '') !== state.word) {
      setCurrent(null, -1);
    } else {
      state.index = -1; // 並びが変わるので番目は覚え直す（current が残っていれば resolveCurrent が見つける）
    }
    render();
  }

  function makeButton(className, text, label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = text;
    if (label) btn.setAttribute('aria-label', label);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  /** 欄を作る（中身は render が入れる） */
  function ensureBar() {
    let bar = document.getElementById(BAR_ID);
    if (bar) return bar;
    bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'egov-ext-query-nav';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '検索語の移動');

    const label = document.createElement('span');
    label.className = 'egov-ext-query-nav-label';
    label.textContent = '検索語';
    bar.appendChild(label);

    const words = document.createElement('span');
    words.className = 'egov-ext-query-nav-words';
    bar.appendChild(words);

    const pos = document.createElement('span');
    pos.className = 'egov-ext-query-nav-pos';
    pos.setAttribute('aria-live', 'polite');
    bar.appendChild(pos);

    const prev = makeButton('egov-ext-query-nav-prev', '▲', '前の検索語へ', () => move(-1));
    const next = makeButton('egov-ext-query-nav-next', '▼', '次の検索語へ', () => move(1));
    const close = makeButton('egov-ext-query-nav-close', '×', '検索語の欄を閉じる', () => {
      state.closedFor = pageKey();
      ext.removeQueryNav();
    });
    ext.setHint(prev, '前の検索語へ\nキーボードでは Shift+N。最初の1件の前は最後の1件に回ります');
    ext.setHint(next, '次の検索語へ\nキーボードでは N。最後の1件の次は最初の1件に回ります');
    ext.setHint(close, 'この欄を閉じる\nこのページを開き直すまで出しません。検索語の色は残ります');
    bar.appendChild(prev);
    bar.appendChild(next);
    bar.appendChild(close);
    // 隠れているときに Tab で欄の中へ来たら出す
    bar.addEventListener('focusin', () => setHidden(false));

    document.body.appendChild(bar);
    state.lastY = scrollTop();
    return bar;
  }

  /**
   * 欄の中身（語ごとの件数・何件目か）を本文の今の状態に合わせる
   */
  function render() {
    const container = ext.getLawBody ? ext.getLawBody() : null;
    const all = ext.collectQueryMatches(container, null);
    const bar = ensureBar();

    // 本文に無くなった語は選んだままにしない
    if (state.word && !all.some(el => (el.textContent || '') === state.word)) state.word = null;
    const list = state.word ? all.filter(el => (el.textContent || '') === state.word) : all;
    const i = resolveCurrent(list);
    if (i < 0 && state.current) setCurrent(null, -1);

    const wordsEl = bar.querySelector('.egov-ext-query-nav-words');
    wordsEl.textContent = '';
    const words = wordsFor(all);
    words.forEach(word => {
      const count = all.filter(el => (el.textContent || '') === word).length;
      // 件数が0の語も説明（ext.setHint）は出したいので、disabled ではなく aria-disabled にして押しても何もしない
      const chip = makeButton('egov-ext-query-nav-word', '', null, () => {
        if (count > 0) toggleWord(word);
      });
      chip.dataset.word = word;
      const text = document.createElement('span');
      text.className = 'egov-ext-query-nav-word-text';
      text.textContent = word;
      const num = document.createElement('span');
      num.className = 'egov-ext-query-nav-count';
      num.textContent = String(count);
      chip.appendChild(text);
      chip.appendChild(num);
      const selected = state.word === word;
      chip.setAttribute('aria-pressed', selected ? 'true' : 'false');
      chip.classList.toggle('is-selected', selected);
      if (count === 0) {
        chip.setAttribute('aria-disabled', 'true');
        ext.setHint(chip, `「${word}」\n本文には見つかりません（題名・見出し等にだけある語や、表記の違う語は数えません）`);
      } else if (words.length > 1) {
        ext.setHint(chip, selected
          ? `「${word}」だけをたどっています\n押すと、すべての検索語に戻ります`
          : `「${word}」　本文に${count}件\n押すと、この語だけをたどります`);
      } else {
        ext.setHint(chip, `「${word}」　本文に${count}件`);
      }
      wordsEl.appendChild(chip);
    });

    const pos = bar.querySelector('.egov-ext-query-nav-pos');
    const total = list.length;
    pos.textContent = total === 0 ? '本文に無し' : `${i >= 0 ? i + 1 : '–'} / ${total}`;
    bar.querySelectorAll('.egov-ext-query-nav-prev, .egov-ext-query-nav-next').forEach(btn => {
      btn.disabled = total === 0;
    });
  }

  /**
   * キー（n・Shift+N）。入力欄で打っているとき・修飾キー付き（Ctrl+N 等）は横取りしない
   * @param {KeyboardEvent} e
   */
  function onKeydown(e) {
    if (!document.getElementById(BAR_ID)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key !== 'n' && e.key !== 'N') return;
    const t = e.target;
    const tag = (t && t.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    e.preventDefault();
    move(e.shiftKey || e.key === 'N' ? -1 : 1);
  }

  /**
   * 検索語ナビを出す・中身を合わせる（URL に検索語が無い・設定で出さないときは取り除く）。
   * span.query は他の機能のタスクが外して付け直すので、件数はタスクの列の最後で数える
   */
  ext.setupQueryNav = function() {
    const words = ext.getQueryKeywords ? ext.getQueryKeywords() : [];
    if (!isEnabled() || words.length === 0 || state.closedFor === pageKey()) {
      ext.removeQueryNav();
      return;
    }
    if (!state.keysReady) {
      state.keysReady = true;
      document.addEventListener('keydown', onKeydown);
      window.addEventListener('scroll', onScroll, { passive: true });
    }
    if (ext.runTaskInChunks) {
      ext.runTaskInChunks('queryNav', [true], () => render(), 1);
    } else {
      render();
    }
  };

  /**
   * 欄と今の1件の印を取り除く（span.query 自体は条例DBのものなので残す）
   */
  ext.removeQueryNav = function() {
    if (ext.cancelTask) ext.cancelTask('queryNav');
    const bar = document.getElementById(BAR_ID);
    if (bar) bar.remove();
    setCurrent(null, -1);
    state.word = null;
  };

  // テスト用の公開
  ext._queryNavInternals = { state, move, toggleWord, render, onScroll, BAR_ID, CURRENT_CLASS, OWN_SCROLL_MS };

})(window.egovExt);
