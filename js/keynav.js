/**
 * keynav.js
 *
 * 本文の印（例規内参照・参照元の「↩3」・国の法令・自治体の別例規）のキーボード操作。
 *
 * 印はそれぞれ Tab キーで止まる作りだったため、長い例規（2,604行の町税条例で例規内参照 2,584・
 * 参照元 714）では、キーボードで本文を抜けるまでに数千回 Tab を押す必要があった。
 * 条ごとに1つの組にまとめ、組の中で Tab が止まるのは1か所だけにする（roving tabindex。WAI-ARIA の
 * 複合ウィジェットのやり方）。
 * - Tab / Shift+Tab: 次の条・前の条の組へ（組の中で最後に選んでいた印に止まる）
 * - ← / →: 組の中の前後の印へ
 * - Home / End: 組の最初・最後の印へ
 * 組は構造索引（local_ref.js）の条。条の外（題名・目次・別表等）の印は、その行ごとに1つの組にする。
 *
 * 付けた tabindex は data-egov-keynav に元の値を控え、removeKeyNav で戻す。
 */

window.egovExt = window.egovExt || {};

(function(ext) {

  /** Tab の止まり方をそろえる印 */
  const MARK_SELECTOR = [
    '.egov-ext-local-ref',
    'a[data-egov-local-target]',
    '.egov-ext-backref-btn',
    '.egov-ext-law-ref',
    '.egov-ext-related-reiki',
    '.egov-ext-deleg'
  ].join(', ');

  /** 吹き出し・一覧などの自作UIの中の印は対象外 */
  const UI_SELECTOR = '.egov-ext-popup, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container, #egov-ext-header-container';

  /** 行の器（条例DBの1行） */
  const LINE_BOX_SELECTOR = 'div[id^="l"], div[id^="h:"]';

  /**
   * 印ごとの組（同じ組の印の配列）。本文が描き直されたら一緒に捨てられるよう WeakMap に持つ
   * @type {WeakMap<HTMLElement, HTMLElement[]>}
   */
  let groupOf = new WeakMap();

  let listenersReady = false;

  function isEnabled() {
    return !!(ext.settings && ext.settings.global);
  }

  /**
   * 印の組の鍵（条。条の外なら行）
   * @param {HTMLElement} mark
   */
  function groupKeyOf(mark) {
    const line = mark.closest(ext.BLOCK_SELECTOR);
    const info = line && ext.structureInfoFor ? ext.structureInfoFor(line) : null;
    if (info && info.article) return info.article;
    return (line && line.closest(LINE_BOX_SELECTOR)) || line || mark.parentElement;
  }

  /**
   * 印の tabindex を変える。元の値を初めて変えるときに控える
   * @param {HTMLElement} el
   * @param {string} value
   */
  function setTabIndex(el, value) {
    if (el.dataset.egovKeynav === undefined) {
      el.dataset.egovKeynav = el.hasAttribute('tabindex') ? el.getAttribute('tabindex') : '';
    }
    if (el.getAttribute('tabindex') !== value) el.setAttribute('tabindex', value);
  }

  /**
   * 組の中で、Tab で止まる印を mark にする
   * @param {HTMLElement} mark
   */
  function makeCurrent(mark) {
    const group = groupOf.get(mark);
    if (!group) return;
    group.forEach(m => setTabIndex(m, m === mark ? '0' : '-1'));
  }

  /**
   * 本文の印を条ごとの組にまとめ、各組の最初の印だけを Tab で止まるようにする
   * @param {HTMLElement} container
   */
  function build(container) {
    groupOf = new WeakMap();
    const groups = new Map();
    container.querySelectorAll(MARK_SELECTOR).forEach(mark => {
      if (mark.closest(UI_SELECTOR)) return;
      // 印の中の印は外側の印に任せる（Tab では止めない）
      if (mark.parentElement && mark.parentElement.closest(MARK_SELECTOR)) {
        setTabIndex(mark, '-1');
        return;
      }
      const key = groupKeyOf(mark);
      let group = groups.get(key);
      if (!group) {
        group = [];
        groups.set(key, group);
      }
      group.push(mark);
    });
    groups.forEach(group => {
      group.forEach((mark, i) => {
        groupOf.set(mark, group);
        setTabIndex(mark, i === 0 ? '0' : '-1');
      });
    });
    return groups.size;
  }

  /**
   * 矢印キーで組の中を動く
   * @param {KeyboardEvent} e
   */
  function onKeydown(e) {
    if (!isEnabled() || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const mark = e.target && e.target.closest ? e.target.closest(MARK_SELECTOR) : null;
    if (!mark) return;
    const group = groupOf.get(mark);
    if (!group || group.length === 0) return;
    const i = group.indexOf(mark);
    let next = -1;
    if (e.key === 'ArrowRight') next = Math.min(group.length - 1, i + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = group.length - 1;
    e.preventDefault();
    if (next === i || next < 0) return;
    const target = group[next];
    if (!target.isConnected) return;
    makeCurrent(target);
    target.focus();
  }

  /**
   * マウスで押した印も、その組で Tab が止まる印にする（Tab で戻ったときに同じ所に止まる）
   * @param {FocusEvent} e
   */
  function onFocusin(e) {
    if (!isEnabled()) return;
    const mark = e.target && e.target.closest ? e.target.closest(MARK_SELECTOR) : null;
    if (mark && groupOf.has(mark)) makeCurrent(mark);
  }

  /**
   * 本文の印のキーボード操作を整える。印を付けるタスク（参照元の印まで）が済んでから動くよう、
   * タスクの列の最後に入れる
   */
  ext.applyKeyNav = function() {
    if (!isEnabled()) return;
    const container = ext.getLawBody ? ext.getLawBody() : null;
    if (!container) return;
    if (!listenersReady) {
      listenersReady = true;
      document.addEventListener('keydown', onKeydown);
      document.addEventListener('focusin', onFocusin);
    }
    ext.runTaskInChunks('keynav', [container], (target) => {
      if (target.isConnected) build(target);
    }, 1);
  };

  /**
   * 付けた tabindex を元に戻す
   */
  ext.removeKeyNav = function() {
    if (ext.cancelTask) ext.cancelTask('keynav');
    document.querySelectorAll('[data-egov-keynav]').forEach(el => {
      const orig = el.dataset.egovKeynav;
      if (orig === '') el.removeAttribute('tabindex');
      else el.setAttribute('tabindex', orig);
      delete el.dataset.egovKeynav;
    });
    groupOf = new WeakMap();
  };

  // テスト用の公開
  ext._keynavInternals = { build, groupKeyOf, MARK_SELECTOR };

})(window.egovExt);
