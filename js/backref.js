/**
 * backref.js
 *
 * 当該例規の中の参照元（逆引き）。
 * 条・項・号の行の左の余白に「↩3」のような印を出し、その条・項・号をこの例規のどこが参照しているかを示す。
 * 印にマウスを乗せる（押す・キーボードで選ぶ）と参照元の一覧（参照元の条項と、参照している文の前後）が出て、
 * 一覧の行にマウスを乗せる（キーボードで選ぶ）と、参照元を含む条の全文を一覧の横に出す（移動しなくても読める）。
 * 一覧の行を押すとそこへ移動する（右下の「↩ 第◯条へ戻る」で読んでいた位置へ戻れる）。
 * 設定「参照元の逆引き」（backref）でオン・オフする。
 *
 * 材料は local_ref.js が本文に付けた例規内参照の印（span.egov-ext-local-ref）と、
 * 条例DBのリンクのうち同じ規則で参照先を解決できたもの（a[data-egov-local-target]）だけで、通信はしない。
 * そのため「参照条文ポップ」（popup）がオフのときは働かない。
 *
 * 印は行の末尾に足し、CSS で行の左の余白へ出す（position:absolute）。
 * - 行の頭に足すと、行のテキストが「↩3第５条…」になり、構造索引・目次・参照の検出など
 *   行頭の「第◯条」を手がかりにする処理が壊れる。
 * - 字の流れの中に置くと、その後ろの字がずれて、等幅フォントで字が縦に揃う並び（half_to_full.js）が崩れる。
 * それでも行のテキストには入るので、各回の最初（構造索引を作る前）に必ず取り除く（content.js）。
 * 吹き出しに複製した行からは ext.setPopupContent で取り除く。
 */

window.egovExt = window.egovExt || {};

(function(ext) {

  const BUTTON_CLASS = 'egov-ext-backref-btn';
  const HOST_CLASS = 'egov-ext-backref-host';

  /** 一覧の抜き出しで、参照の前後に出す字数 */
  const SNIPPET_BEFORE = 28;
  const SNIPPET_AFTER = 24;

  /** 「ジャンプ」で光らせる行の上限（長い条を丸ごと光らせない） */
  const FLASH_LIMIT = 30;

  /**
   * 印（ボタン）ごとの参照元。印が本文から消えたら一緒に捨てられるよう WeakMap に持つ
   * @type {WeakMap<HTMLElement, Array<Object>>}
   */
  const entriesByButton = new WeakMap();

  /** 吹き出しの要素とホバー意図（参照元の一覧と、その横に出す参照元の条文） */
  ext.backrefTooltipEl = null;
  ext.backrefPreviewEl = null;
  let hoverIntent = null;
  let previewIntent = null;

  /** 一覧の行（button）ごとの参照元（横に出す条文の材料） */
  const entryByItem = new WeakMap();

  /** 参照の印（例規内参照の span と、解決済みの条例DBのリンク） */
  const REF_SELECTOR = '.egov-ext-local-ref[data-egov-local-target], a[data-egov-local-target]';

  const LIST_SELECTOR = '.egov-ext-popup--backref';
  const PREVIEW_SELECTOR = '.egov-ext-popup--backref-preview';

  /**
   * 参照の行の位置から、参照元の単位（いちばん内側の条・項・号）を返す
   * @param {{article: Object, para: Object|null, item: Object|null}} info
   */
  function innermostUnit(info) {
    return info.item || info.para || info.article;
  }

  /**
   * 参照元が参照先の中にある（「次の各号」が自分の項の号を指す、「第２条各号」を第２条の中で言う）、
   * またはその逆のときは数えない。自分の中を指す参照は、逆引きしても読む助けにならない
   * @param {{article, para, item}} src - 参照元の行の位置
   * @param {{article, para, item}} tgt - 参照先（para・item は無いこともある）
   */
  function isSelfReference(src, tgt) {
    if (src.article !== tgt.article) return false;
    // 参照先が条全体なら、同じ条の中からの参照はすべて自分の中
    if (!tgt.para) return true;
    if (src.para !== tgt.para) return false;
    // 参照先が項全体、または参照元が項の柱書（号の外）なら、包む・包まれるの関係
    if (!tgt.item || !src.item) return true;
    return src.item === tgt.item;
  }

  /**
   * 参照先の単位の、印を付ける行（その単位の最初の行。条の見出し「（目的）」の行は除く）
   * @param {{article, para, item}} tgt
   * @returns {HTMLElement|null}
   */
  function anchorLineOf(tgt) {
    // 別表・様式は見出しの行。見出しが独立した行でない形式（中身ごと1つの器）では、印を置く所が無いので付けない
    if (tgt.appendix) return tgt.appendix.rows[0].box ? null : tgt.appendix.headEl;
    let rows;
    if (tgt.item) rows = tgt.item.rows;
    else if (tgt.para) rows = tgt.para.rows;
    else rows = tgt.article.paras.length ? tgt.article.paras[0].rows : tgt.article.rows;
    const first = rows.find(r => !r.note && !r.caption);
    return first ? first.el : null;
  }

  /** 行頭の条・項・号の番号（一覧では参照元の名前に出しているので、抜き出しからは省く） */
  const LINE_HEAD_REGEX = /^(?:[（(][^（）()]{1,30}[）)])?\s*(?:(?:[附付]則)?第[0-9０-９]+条(?:の[0-9０-９]+)*|[0-9０-９]+|[（(][0-9０-９]+[）)](?:の[0-9０-９]+)*|[ア-ン])\s*/;

  /**
   * 参照元の名前（「第１２条第２項」）。改正附則は見出し（公布日・番号）を付けて見分けられるようにする
   * （改正附則がいくつもあると、どれも「附則第２項」になる）
   * @param {{article, para, item}} info
   */
  function sourceLabelOf(info) {
    const label = ext.structureLabel ? ext.structureLabel(info) : '';
    const realm = info.article && info.article.realm;
    const index = ext.localRefState && ext.localRefState.index;
    if (!realm || realm === 'm' || !index || !index.supplHeads) return label;
    const head = index.supplHeads.get(realm) || '';
    if (!head || head === '附則' || head === '付則') return label;
    return head + label.replace(/^[附付]則/, '');
  }

  /**
   * 参照のある行のテキストから、参照の前後を切り出す（作る時点の行のテキストで切る。
   * あとで行に印が足されても、一覧の文言は変わらない）
   * @param {HTMLElement} line - 参照のある行
   * @param {HTMLElement} ref - 参照の要素
   * @returns {{before: string, text: string, after: string}}
   */
  function captureSnippet(line, ref) {
    const norm = (s) => s.replace(/\s+/g, ' ');
    const text = norm(ref.textContent || '');
    // 行のテキストノードを順にたどり、参照より前と後ろに分ける。
    // Range（document.createRange）は使わない。Range は捨てても GC されるまで文書に登録されたままで、
    // DOM を書き換えるたびにブラウザが全部を更新する。参照の数だけ作ると、2,604行の町税条例では
    // 本文を元に戻す処理（restoreAllOriginalHTML）が 30ms → 約440ms に遅くなっていた
    let before = '';
    let after = '';
    let passed = false;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (ref.contains(node)) {
        passed = true;
        continue;
      }
      if (passed) after += node.nodeValue;
      else before += node.nodeValue;
    }
    if (!passed) {
      // 行の外の参照（ありえないが）では前後を出さない
      before = '';
      after = '';
    }
    before = norm(before).replace(/^ /, '').replace(LINE_HEAD_REGEX, '');
    after = norm(after).replace(/ $/, '');
    return {
      before: (before.length > SNIPPET_BEFORE ? '…' : '') + before.slice(-SNIPPET_BEFORE),
      text,
      after: after.slice(0, SNIPPET_AFTER) + (after.length > SNIPPET_AFTER ? '…' : '')
    };
  }

  /**
   * 本文の例規内参照から、印を付ける行ごとの参照元を集める。
   * 同じ参照元（条・項・号）が同じ所を何度指しても1件とする
   * @param {HTMLElement} container - 本文コンテナ
   * @returns {Map<HTMLElement, Array<{source: Object, line: HTMLElement, ref: HTMLElement, label: string, snippet: Object}>>}
   */
  function buildBackrefIndex(container) {
    /** @type {Map<HTMLElement, Array<Object>>} */
    const index = new Map();
    if (!container || !ext.localRefState || !ext.localRefState.index || !ext.decodeLocalTargets || !ext.structureInfoFor) {
      return index;
    }
    const refs = container.querySelectorAll(REF_SELECTOR);
    refs.forEach(ref => {
      if (ref.closest('.egov-ext-popup, .egov-ext-definition-sidebar, #egov-ext-toc-section')) return;
      // 条例DBのリンクで、他の法令・例規のものと判定したもの
      if (ref.dataset.egovBypass === 'true') return;
      const line = ref.closest(ext.BLOCK_SELECTOR);
      const src = line ? ext.structureInfoFor(line) : null;
      if (!src || !src.article) return;
      const srcUnit = innermostUnit(src);
      let snippet = null;
      let label = null;

      ext.decodeLocalTargets(ref.dataset.egovLocalTarget).forEach(tgt => {
        if (isSelfReference(src, tgt)) return;
        const anchor = anchorLineOf(tgt);
        if (!anchor || !anchor.isConnected) return;
        let entries = index.get(anchor);
        if (!entries) {
          entries = [];
          index.set(anchor, entries);
        }
        if (entries.some(e => e.source === srcUnit)) return;
        if (!snippet) snippet = captureSnippet(line, ref);
        if (label === null) label = sourceLabelOf(src);
        entries.push({ source: srcUnit, info: src, line, ref, label, snippet });
      });
    });
    return index;
  }

  /**
   * 参照元へ移動する（読んでいた位置を控え、参照している行を光らせる）
   * @param {Object} entry
   */
  function jumpToSource(entry) {
    hideBackrefPopup();
    if (!entry.line || !entry.line.isConnected) return;
    if (ext.jumpToElement) {
      ext.jumpToElement(entry.line, { block: 'center', flash: [entry.line].slice(0, FLASH_LIMIT) });
    } else {
      entry.line.scrollIntoView({ block: 'center' });
    }
  }

  /**
   * 印の吹き出しの中身（参照元の一覧）を作る
   * @param {HTMLElement} btn
   * @returns {HTMLElement|null}
   */
  function buildBackrefList(btn) {
    const entries = entriesByButton.get(btn);
    if (!entries || entries.length === 0) return null;
    const content = document.createElement('div');

    const header = document.createElement('div');
    header.className = 'egov-ext-reference-tooltip-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-reference-badge egov-ext-backref-badge';
    badge.textContent = '参照元';
    header.appendChild(badge);
    const title = document.createElement('span');
    title.className = 'egov-ext-reference-title';
    const here = btn.dataset.egovBackrefLabel || 'ここ';
    title.textContent = `この例規の中で${here}を参照している箇所（${entries.length}）`;
    header.appendChild(title);
    content.appendChild(header);

    const list = document.createElement('ul');
    list.className = 'egov-ext-backref-list';
    entries.forEach(entry => {
      const li = document.createElement('li');
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'egov-ext-backref-item';
      item.title = `${entry.label || '参照元'}へ移動`;

      const path = document.createElement('span');
      path.className = 'egov-ext-backref-path';
      path.textContent = entry.label || '（参照元）';
      item.appendChild(path);

      const snippet = document.createElement('span');
      snippet.className = 'egov-ext-backref-snippet';
      snippet.appendChild(document.createTextNode(entry.snippet.before));
      const mark = document.createElement('mark');
      mark.textContent = entry.snippet.text;
      snippet.appendChild(mark);
      snippet.appendChild(document.createTextNode(entry.snippet.after));
      item.appendChild(snippet);

      entryByItem.set(item, entry);
      item.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        jumpToSource(entry);
      });
      li.appendChild(item);
      list.appendChild(li);
    });
    content.appendChild(list);
    return content;
  }

  /**
   * 参照元を含む条の全文を、一覧の横に出す吹き出しの中身として作る。
   * 本文の行を写し（id は消す）、参照元の条・項・号の行に印を付け、参照している語を色付きにする
   * @param {Object} entry
   * @returns {HTMLElement|null}
   */
  function buildSourcePreview(entry) {
    const info = entry.info;
    if (!info || !info.article || !entry.line || !entry.line.isConnected) return null;
    const unitRows = new Set((info.item ? info.item.rows : (info.para ? info.para.rows : info.article.rows)).map(r => r.el));
    const refIndex = Array.prototype.indexOf.call(entry.line.querySelectorAll(REF_SELECTOR), entry.ref);

    const content = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'egov-ext-reference-tooltip-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-reference-badge egov-ext-backref-badge';
    badge.textContent = '参照元';
    header.appendChild(badge);
    const title = document.createElement('span');
    title.className = 'egov-ext-reference-title';
    title.textContent = entry.label + (info.article.caption ? ' ' + info.article.caption : '');
    header.appendChild(title);
    if (ext.createPopupJumpButton) {
      header.appendChild(ext.createPopupJumpButton({
        label: 'ジャンプ',
        title: 'この参照元の場所へ移動',
        onJump: () => jumpToSource(entry)
      }));
    }
    content.appendChild(header);

    const body = document.createElement('div');
    body.className = 'egov-ext-local-ref-body egov-ext-backref-preview-body';
    const seen = new Set();
    info.article.rows.forEach(row => {
      // 改正経過の注記は本文ではない。条の見出しはヘッダーに出している
      if (row.note || row.caption) return;
      const el = row.el.closest('table') || row.el;
      if (seen.has(el)) return;
      seen.add(el);
      const clone = el.cloneNode(true);
      [clone, ...clone.querySelectorAll('[id]')].forEach(n => n.removeAttribute('id'));
      clone.classList.remove(HOST_CLASS);
      if (unitRows.has(row.el)) clone.classList.add('egov-ext-backref-preview-target');
      if (row.el === entry.line && refIndex >= 0) {
        const ref = clone.querySelectorAll(REF_SELECTOR)[refIndex];
        if (ref) ref.classList.add('egov-ext-backref-preview-ref');
      }
      body.appendChild(clone);
    });
    content.appendChild(body);
    if (ext.formatInlinePreview) ext.formatInlinePreview(content);
    return content;
  }

  /**
   * 吹き出しを一覧の横（右、入らなければ左）に置き、縦は一覧の行に合わせる
   * @param {HTMLElement} el - 横に出す吹き出し
   * @param {HTMLElement} item - 一覧の行
   */
  function positionBeside(el, item) {
    const list = ext.backrefTooltipEl;
    if (!list) return;
    const GAP = 8;
    const MARGIN = 10;
    el.classList.add('measuring');
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const lr = list.getBoundingClientRect();
    const ir = item.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let left;
    if (lr.right + GAP + w <= vw - MARGIN) left = lr.right + GAP;
    else if (lr.left - GAP - w >= MARGIN) left = lr.left - GAP - w;
    else left = Math.max(MARGIN, vw - MARGIN - w);
    const top = Math.max(MARGIN, Math.min(ir.top - 12, vh - MARGIN - h));
    el.dataset.placement = 'side';
    el.style.left = `${left + window.scrollX}px`;
    el.style.top = `${top + window.scrollY}px`;
    el.classList.remove('measuring');
  }

  /**
   * 一覧の行に対して、参照元の条文を横に出す
   * @param {HTMLElement} item
   */
  function showSourcePreview(item) {
    const entry = entryByItem.get(item);
    if (!entry || !isEnabled() || !ext.backrefTooltipEl || !ext.backrefTooltipEl.classList.contains('visible')) return;
    ext.backrefPreviewEl = ext.ensurePopupEl(ext.backrefPreviewEl, 'egov-ext-popup egov-ext-popup--backref-preview egov-ext-tooltip');
    const el = ext.backrefPreviewEl;
    const items = Array.from(ext.backrefTooltipEl.querySelectorAll('.egov-ext-backref-item'));
    const key = ext.backrefTooltipEl.dataset.activeKey + ':' + items.indexOf(item);
    if (el.dataset.activeKey === key && el.classList.contains('visible')) return;
    const content = buildSourcePreview(entry);
    if (!content) return;
    el.dataset.activeKey = key;
    const scroll = ext.setPopupContent(el, content);
    positionBeside(el, item);
    ext.showPopup(el);
    // 長い条では、参照元の項・号が見える所まで送る（条の頭から近ければ送らない）
    const target = scroll.querySelector('.egov-ext-backref-preview-target');
    const head = scroll.querySelector('.egov-ext-reference-tooltip-header');
    if (target) {
      const offset = target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - (head ? head.offsetHeight : 0) - 8;
      if (offset > 0) scroll.scrollTop += offset;
    }
  }

  function hideBackrefPopup() {
    if (previewIntent) previewIntent.cancel();
    else if (ext.backrefPreviewEl) ext.hidePopup(ext.backrefPreviewEl);
    if (hoverIntent) hoverIntent.cancel();
    else if (ext.backrefTooltipEl) ext.hidePopup(ext.backrefTooltipEl);
  }

  /**
   * 印の吹き出しを出す
   * @param {HTMLElement} btn
   */
  function showBackrefPopup(btn) {
    if (!btn || !btn.isConnected || !isEnabled()) return;
    ext.backrefTooltipEl = ext.ensurePopupEl(ext.backrefTooltipEl, 'egov-ext-popup egov-ext-popup--backref egov-ext-tooltip');
    const key = 'backref:' + (btn.dataset.egovBackrefKey || '');
    if (ext.backrefTooltipEl.dataset.activeKey === key && ext.backrefTooltipEl.classList.contains('visible')) return;
    const content = buildBackrefList(btn);
    if (!content) return;
    // 別の印の一覧に替わったら、横に出していた条文は閉じる
    if (previewIntent) previewIntent.cancel();
    ext.backrefTooltipEl.dataset.activeKey = key;
    ext.setPopupContent(ext.backrefTooltipEl, content);
    ext.positionPopup(ext.backrefTooltipEl, btn.getBoundingClientRect());
    ext.showPopup(ext.backrefTooltipEl);
  }

  function isEnabled() {
    return !!(ext.settings && ext.settings.global && ext.settings.backref && ext.settings.popup);
  }

  /** 吹き出しのイベントを body に1回だけ付ける */
  function setupListeners() {
    if (hoverIntent) return;
    hoverIntent = ext.createHoverIntent({
      getEl: () => ext.backrefTooltipEl,
      onShow: showBackrefPopup
    });
    ext.backrefHoverIntent = hoverIntent;
    previewIntent = ext.createHoverIntent({
      getEl: () => ext.backrefPreviewEl,
      onShow: showSourcePreview,
      enterDelay: 250,
      leaveDelay: 250
    });

    const OURS = '.' + BUTTON_CLASS + ', ' + LIST_SELECTOR + ', ' + PREVIEW_SELECTOR;
    document.body.addEventListener('mouseover', (e) => {
      if (!isEnabled()) return;
      const btn = ext.getComposedTarget(e, '.' + BUTTON_CLASS);
      if (btn) {
        hoverIntent.enter(btn);
        return;
      }
      if (ext.backrefPreviewEl && ext.getComposedTarget(e, PREVIEW_SELECTOR)) {
        // 横に出した条文を読んでいる間は、一覧も条文も閉じない
        hoverIntent.hold();
        previewIntent.hold();
        return;
      }
      if (ext.backrefTooltipEl && ext.getComposedTarget(e, LIST_SELECTOR)) {
        hoverIntent.hold();
        const item = ext.getComposedTarget(e, '.egov-ext-backref-item');
        if (item) previewIntent.enter(item);
      }
    });
    document.body.addEventListener('mouseout', (e) => {
      if (!ext.backrefTooltipEl) return;
      const from = e.target && e.target.closest ? e.target.closest(OURS) : null;
      if (!from) return;
      const related = e.relatedTarget;
      const toOurs = related && related.closest && related.closest(OURS);
      if (!toOurs) {
        hoverIntent.leave();
        previewIntent.leave();
        return;
      }
      // 一覧の行から、横の条文でも別の行でもない所（一覧の余白）へ移ったら、横の条文を閉じる
      const fromItem = e.target.closest('.egov-ext-backref-item');
      if (fromItem && !fromItem.contains(related) && !related.closest(PREVIEW_SELECTOR) && !related.closest('.egov-ext-backref-item')) {
        previewIntent.leave();
      }
    });
    // 押したとき・キーボードで選んだときは待たずに出す（タッチ操作・キーボード操作のため）
    document.body.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.' + BUTTON_CLASS) : null;
      if (!btn || !isEnabled()) return;
      e.preventDefault();
      e.stopPropagation();
      hoverIntent.hold();
      showBackrefPopup(btn);
    });
    document.body.addEventListener('focusin', (e) => {
      if (!isEnabled() || !e.target || !e.target.closest) return;
      const btn = e.target.closest('.' + BUTTON_CLASS);
      if (btn) {
        hoverIntent.hold();
        showBackrefPopup(btn);
        return;
      }
      // キーボードで一覧の行を選んだら、待たずに横へ条文を出す
      const item = e.target.closest('.egov-ext-backref-item');
      if (item) {
        hoverIntent.hold();
        previewIntent.hold();
        showSourcePreview(item);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ext.backrefTooltipEl && ext.backrefTooltipEl.classList.contains('visible')) {
        hideBackrefPopup();
      }
    });
  }

  /**
   * 印を作る
   * @param {number} count
   * @param {string} label - 印を付けた条・項・号（「第５条第２項」）
   */
  function createButton(count, label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BUTTON_CLASS;
    btn.setAttribute('aria-label', `${label || 'ここ'}を参照している箇所 ${count}件`);
    btn.dataset.egovBackrefLabel = label || '';
    // 外枠（button）は本文の行の1行目と同じ高さにし、その中ほどに小さな札を置く（CSS 参照）
    const pill = document.createElement('span');
    pill.className = 'egov-ext-backref-pill';
    const icon = document.createElement('span');
    icon.className = 'egov-ext-backref-icon';
    icon.textContent = '↩';
    pill.appendChild(icon);
    pill.appendChild(document.createTextNode(String(count)));
    btn.appendChild(pill);
    return btn;
  }

  /**
   * 行の1行目の字が、行の要素の左端より左へはみ出す幅（em）。
   * 「margin-left:1em; text-indent:-1em」のぶら下げでは、1行目が要素の左端より1字左から始まる。
   * 印は要素の左端の外に置くので、そのままだと「(1)」等の番号に重なる
   * @param {HTMLElement} line
   * @returns {number}
   */
  function overhangOf(line) {
    try {
      const style = window.getComputedStyle(line);
      const size = parseFloat(style.fontSize) || 16;
      const over = -(parseFloat(style.textIndent) || 0) - (parseFloat(style.paddingLeft) || 0);
      return over > 0.5 ? Math.round((over / size) * 100) / 100 : 0;
    } catch (e) {
      return 0;
    }
  }

  let keySeq = 0;

  /**
   * 集めた参照元から、行の末尾に印を足す
   * @param {Map<HTMLElement, Array<Object>>} index
   */
  function applyButtons(index) {
    // 書き込みと交互に読むと、そのたびにスタイルを計算し直すので、先にまとめて読む
    const overhangs = new Map();
    index.forEach((entries, line) => {
      if (line.isConnected && entries.length > 0) overhangs.set(line, overhangOf(line));
    });
    index.forEach((entries, line) => {
      if (!line.isConnected || entries.length === 0) return;
      const info = ext.structureInfoFor ? ext.structureInfoFor(line) : null;
      // 印を付けた行が条の頭なら条、項の頭なら項、号なら号の名前（参照先の単位と同じ）
      // 条の頭の行の印は、条全体への参照と第１項への参照をまとめて数える（同じ行を指すため）
      let label = '';
      const appendix = !info && ext.appendixOf ? ext.appendixOf(line) : null;
      if (appendix) {
        label = appendix.label;
      } else if (info && ext.structureLabel) {
        if (info.item) {
          label = sourceLabelOf(info);
        } else if (info.para && info.para.num > 1) {
          label = sourceLabelOf({ article: info.article, para: info.para });
        } else {
          label = sourceLabelOf({ article: info.article });
          if (info.article.paras.length > 1) label += '（第１項を含む）';
        }
      }
      const btn = createButton(entries.length, label);
      btn.dataset.egovBackrefKey = String(++keySeq);
      entriesByButton.set(btn, entries);
      const overhang = overhangs.get(line) || 0;
      if (overhang > 0) btn.style.marginRight = `calc(${overhang}em + 4px)`;
      line.classList.add(HOST_CLASS);
      line.appendChild(btn);
    });
  }

  /**
   * 付けた印をすべて取り除く（本文のテキストを元に戻す）。
   * 各回の最初（構造索引を作る前）と、機能を切ったときに呼ぶ
   */
  ext.removeBackrefs = function() {
    document.querySelectorAll('.' + BUTTON_CLASS).forEach(btn => btn.remove());
    document.querySelectorAll('.' + HOST_CLASS).forEach(el => {
      el.classList.remove(HOST_CLASS);
      if (el.getAttribute('class') === '') el.removeAttribute('class');
    });
  };

  /**
   * 参照元の印を付ける。例規内参照の検出（localRef タスク）が済んでから動くよう、
   * タスクの列の最後に入れる（列は1つずつ順に実行される）
   */
  ext.enableBackrefs = function() {
    if (!isEnabled()) {
      ext.disableBackrefs();
      return;
    }
    const container = ext.getLawBody ? ext.getLawBody() : null;
    if (!container) return;
    setupListeners();
    ext.runTaskInChunks('backref', [container], (target) => {
      if (!isEnabled() || !target.isConnected) return;
      ext.removeBackrefs();
      applyButtons(buildBackrefIndex(target));
    }, 1);
  };

  /**
   * 印を取り除き、吹き出しを閉じる
   */
  ext.disableBackrefs = function() {
    if (ext.cancelTask) ext.cancelTask('backref');
    const wasObserving = !!ext.globalDOMObserver;
    if (wasObserving) ext.globalDOMObserver.disconnect();
    try {
      ext.removeBackrefs();
    } finally {
      if (wasObserving && ext.reconnectDOMObserver) ext.reconnectDOMObserver();
    }
    hideBackrefPopup();
  };

  // テスト用の公開
  ext._backrefInternals = { buildBackrefIndex, buildBackrefList, buildSourcePreview, showSourcePreview, isSelfReference, anchorLineOf, BUTTON_CLASS, entryByItem };

})(window.egovExt);
