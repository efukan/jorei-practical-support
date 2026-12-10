/**
 * refer_popup.js
 *
 * 参照条文プレビュー（ポップアップ）のロジックを管理するモジュール。
 *
 * ポップアップの生成・遅延制御・位置決め・非表示は js/utils.js の共通基盤
 * （ensurePopupEl / positionPopup / showPopup / hidePopup / createHoverIntent）に
 * 委譲し、本モジュールは「どのリンクが対象か」「何を中身として見せるか」に専念する。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  /**
   * ポップアップ表示用DIV要素の参照
   * @type {HTMLElement|null}
   */
  ext.tooltipEl = null;

  /**
   * ホバー意図コントローラ（遅延表示・遅延非表示を管理）
   * @type {Object|null}
   */
  let hoverIntent = null;

  /**
   * リンクのハッシュから参照先の要素を解決する。
   *
   * 条例DBは自治体ごとにID表記が揺れる（ハイフン／アンダースコア、改正附則の連番など）ため、
   * 完全一致 → 表記揺れの相互変換 → 附則の前方後方一致、の順に段階的に探索する。
   *
   * @param {HTMLAnchorElement} a - 対象のリンク要素
   * @returns {HTMLElement|null} 参照先の要素。見つからない場合は null
   */
  function resolveTargetElement(a) {
    const hrefAttr = a.getAttribute('href');
    if (!hrefAttr || !hrefAttr.includes('#')) return null;

    const targetId = a.href.split('#')[1];
    if (!targetId) return null;

    const findById = (id) =>
      document.getElementById(id) ||
      document.querySelector(`[name="${id}"]`) ||
      ext.deepQuerySelectorAll(document.body, `[id="${id}"], [name="${id}"]`)[0] ||
      null;

    let targetEl = findById(targetId);

    // 1. ハイフンとアンダースコアの表記揺れを相互変換して再検索
    if (!targetEl) {
      let altId = null;
      if (targetId.includes('-')) {
        altId = targetId.replace(/-/g, '_');
      } else if (targetId.includes('_')) {
        altId = targetId.replace(/_/g, '-');
      }
      if (altId) targetEl = findById(altId);
    }

    // 2. 改正附則などの前方一致・後方一致検索（ハイフンとアンダースコア両方に対応）
    if (!targetEl) {
      const match = targetId.match(/^(Mp|Sp|Sp_.*)-(.+)$/);
      if (match) {
        const prefix = match[1];
        const suffix = match[2];
        const selector = `[id^="${prefix}-"][id$="${suffix}"], [id^="${prefix}_"][id$="${suffix}"]`;
        targetEl = document.querySelector(selector) ||
                   ext.deepQuerySelectorAll(document.body, selector)[0] ||
                   null;
      }
    }

    return targetEl;
  }

  /**
   * ポップアップ対象として妥当なリンクかどうかを判定する。
   *
   * 参照先が現在のDOM内に実在することが内部リンクの決め手であり、
   * それに加えて目次・サイドバー内のリンクと他法令へのリンクを除外する。
   *
   * @param {HTMLAnchorElement} a - 対象のリンク要素
   * @param {HTMLElement|null} targetEl - 解決済みの参照先要素
   * @returns {boolean} プレビュー対象なら true
   */
  function isPreviewableLink(a, targetEl) {
    // 参照先が現在のページ内に見つからないものは、別ページへの遷移とみなしてプレビューしない
    if (!targetEl) return false;

    // 自治体DBの誤リンク除外、他例規・国法令言及の除外、読替表内リンクおよび自例規全体指し（「この規則」等・#l000000000）の除外
    if (a.dataset && a.dataset.egovBypass === 'true') return false;
    if (a.classList && a.classList.contains('egov-ext-bypassed-link')) return false;
    if (a.querySelector && a.querySelector('.egov-ext-related-reiki, .egov-ext-law-ref')) return false;
    if (a.closest && a.closest('.egov-ext-related-reiki, .egov-ext-law-ref')) return false;
    if (ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(a)) return false;

    const linkText = (a.textContent || '').trim();
    if (/^(?:この|本)(?:条例|規則|規程|要綱|告示|訓令|細則)$/.test(linkText)) return false;
    if (targetEl.id === 'l000000000' && !/第[0-9０-９一二三四五六七八九十百千]+[条項号]|^(?:附|付)[\s　]*則|^(?:別表|様式)/.test((targetEl.textContent || '').trim())) {
      return false;
    }

    // 左カラム（サイドバー、目次）内のリンクはプレビューしない
    if (ext.deepClosest(a, '.sidebar, #sidebar, .toc')) return false;

    // 同じIDが偶然一致した場合に備え、自法令とリンク先法令のIDを比較して他法令を除外する
    const currentLawId = ext.getLawIdFromUrl(window.location.href);
    const targetLawId = ext.getLawIdFromUrl(a.href);
    if (currentLawId && targetLawId && currentLawId !== targetLawId) return false;

    return true;
  }

  /**
   * 参照先要素から、プレビューとして表示する条文のDOMを組み立てる。
   *
   * インライン要素（a や span）のIDが指定されている場合は、該当する条文全体
   * （親ブロックdiv）を対象にする。アンカーが name 属性のみを持つ場合は
   * 親ブロックが存在しないため、次の条見出しに達するまで兄弟要素を収集する。
   *
  /**
   * 条見出し判定用正規表現（文中の「〜第◯条に規定する」などの言及を除外）
   */
  const ARTICLE_HEADING_REGEX = /(?:^|[\n\r])\s*(?:○[^\n\r]+[\s\u3000\n\r]+)?(?:[（\(][^）\)]+[）\)][\s\u3000\n\r]*)?(第[0-9０-９一二三四五六七八九十百千万]+条(?:の[0-9０-９一二三四五六七八九十百千万]+)?)(?:[　\s\n\r]|$)/;

  /**
   * targetEl の直前に存在する条見出しまたは附則見出しを探索する。
   *
   * @param {HTMLElement} targetEl 
   * @returns {{ articleNum: string, caption: string, isSupplement: boolean }|null}
   */
  function findPrecedingArticleHeading(targetEl) {
    if (!targetEl) return null;

    const doc = targetEl.ownerDocument || document;
    const filter = (doc.defaultView && doc.defaultView.NodeFilter) || (typeof NodeFilter !== 'undefined' ? NodeFilter : null);
    // 条例コンテナまたは親ブロックの境界を設定し、他コンテナへのはみ出しを防止
    const root = targetEl.closest('#primaryInner2, #primary, .reiki-detail, [id*="wrap"]') || doc.body || doc.documentElement;

    // targetEl 自体または所属ブロック（p, div[id^="l"] 等）をまず検査
    const block = targetEl.closest(ext.LAW_LINE_SELECTOR || 'div[id^="l"], div[id^="h:"], p') || targetEl;
    const blockText = block.textContent ? block.textContent.trim() : '';

    const directMatch = blockText.match(ARTICLE_HEADING_REGEX);
    if (directMatch) {
      let cap = '';
      const capMatch = blockText.match(/[（\(]([^\)）]+)[）\)]/);
      if (capMatch) cap = '（' + capMatch[1] + '）';
      return { articleNum: directMatch[1], caption: cap, isSupplement: false };
    }

    if (/^(?:附[　\s]*則|付[　\s]*則)/.test(blockText)) {
      return { articleNum: '附則', caption: '', isSupplement: true };
    }

    // 直前の先行要素を TreeWalker でさかのぼる
    const showElementFlag = (filter && filter.SHOW_ELEMENT) ? filter.SHOW_ELEMENT : 1;
    const walker = doc.createTreeWalker(root, showElementFlag);
    walker.currentNode = block;

    while (walker.previousNode()) {
      const el = walker.currentNode;
      if (el.closest && el.closest('.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section')) {
        continue;
      }
      const text = el.textContent ? el.textContent.trim() : '';
      if (!text) continue;

      const m = text.match(ARTICLE_HEADING_REGEX);
      if (m) {
        let cap = '';
        const capMatch = text.match(/[（\(]([^\)）]+)[）\)]/);
        if (capMatch) cap = '（' + capMatch[1] + '）';
        return { articleNum: m[1], caption: cap, isSupplement: false };
      }

      if (/^(?:附[　\s]*則|付[　\s]*則)/.test(text)) {
        return { articleNum: '附則', caption: '', isSupplement: true };
      }
    }

    return null;
  }

  /**
   * リンク要素と参照先要素から、ポップアップヘッダーに表示する条名・条項名・条項号名を解決する。
   *
   * @param {HTMLAnchorElement|null} a - ホバーされたリンク要素
   * @param {HTMLElement} targetEl - 解決済みの参照先要素
   * @returns {string} 表示用タイトル文字列（例: 「第４条第１項第４号」「第３条」等）
   */
  function resolveReferenceTitle(a, targetEl) {
    if (!targetEl) return '';

    const rawLinkText = a ? (a.textContent || '').trim() : '';
    const cleanLinkText = rawLinkText.replace(/[\s\u3000]+/g, ' ');

    // 1. 様式・別表・目次の特別扱い
    if (/^(?:別表|様式|第[0-9０-９一二三四五六七八九十百千万]+号様式|目次)/.test(cleanLinkText)) {
      return cleanLinkText;
    }

    // 2. リンクテキスト自体が条から始まる完全な条項号指定か？
    // 例: 「第6条第2項第1号」「第2条第2号」「第12条の2」など
    // ※「前条」「次条」「同条」など相対語を含むものは targetEl から条を解決するため除外
    const fullArticleClauseRegex = /^(?:附則)?第[0-9０-９一二三四五六七八九十百千万]+条(?:の[0-9０-９一二三四五六七八九十百千万]+)?(?:(?:第)?[0-9０-９一二三四五六七八九十百千万]+項)?(?:(?:第)?[0-9０-９一二三四五六七八九十百千万]+号(?:の[0-9０-９一二三四五六七八九十百千万]+)?)?(?:から第[0-9０-９一二三四五六七八九十百千万]+条(?:の[0-9０-９一二三四五六七八九十百千万]+)?まで)?/;
    const fullMatch = cleanLinkText.match(fullArticleClauseRegex);
    if (fullMatch && !cleanLinkText.includes('前条') && !cleanLinkText.includes('次条') && !cleanLinkText.includes('同条')) {
      return fullMatch[0];
    }

    // 3. targetEl から所属する条文・附則を特定
    let articleNum = '';
    let articleCaption = '';
    let isSupplement = false;

    const headingInfo = findPrecedingArticleHeading(targetEl);
    if (headingInfo) {
      articleNum = headingInfo.articleNum;
      articleCaption = headingInfo.caption;
      isSupplement = headingInfo.isSupplement;
    }

    // 4. 項の特定
    const targetBlock = targetEl.closest(ext.LAW_LINE_SELECTOR || 'div[id^="l"], div[id^="h:"], p') || targetEl;
    const targetText = targetBlock.textContent ? targetBlock.textContent.trim() : '';

    let para = '';
    const linkParaMatch = cleanLinkText.match(/(?:第)?([0-9０-９一二三四五六七八九十百千万]+)項/);
    if (linkParaMatch) {
      para = '第' + linkParaMatch[1] + '項';
    } else if (cleanLinkText.includes('前項') || cleanLinkText.includes('同項') || cleanLinkText.includes('前二項') || cleanLinkText.includes('次項')) {
      const pNumMatch = targetText.match(/^([0-9０-９]+)[　\s]/);
      if (pNumMatch) {
        para = '第' + pNumMatch[1] + '項';
      } else if (articleNum && targetText.includes(articleNum)) {
        para = '第1項';
      }
    } else {
      const pNumMatch = targetText.match(/^([0-9０-９]+)[　\s]/);
      if (pNumMatch) {
        para = '第' + pNumMatch[1] + '項';
      }
    }

    // 5. 号の特定
    let item = '';
    const linkItemMatch = cleanLinkText.match(/(?:第)?([0-9０-９一二三四五六七八九十百千万]+)号/);
    if (linkItemMatch) {
      item = '第' + linkItemMatch[1] + '号';
    } else if (cleanLinkText.includes('次の各号') || cleanLinkText.includes('前各号') || cleanLinkText.includes('前項各号') || cleanLinkText.includes('当該各号') || cleanLinkText.includes('各号')) {
      item = '各号';
    } else {
      const itemHeadMatch = targetText.match(/^([一二三四五六七八九十百千万]+|\([0-9０-９]+\))[　\s]/);
      if (itemHeadMatch) {
        item = '第' + itemHeadMatch[1].replace(/[()（）]/g, '') + '号';
      }
    }

    // 6. 組み立て
    if (articleNum) {
      let title = articleNum;
      if (para && !title.includes('項')) title += para;
      if (item && !title.includes('号')) title += item;

      // 条単体でキャプションがある場合、見出し語を添える
      if (!para && !item && articleCaption) {
        title += ' ' + articleCaption;
      }
      return title;
    }

    if (isSupplement) {
      let title = '附則';
      if (para) title += para;
      if (item) title += item;
      return title;
    }

    // タイトル行など特定不能時のフォールバック
    if (cleanLinkText && !cleanLinkText.includes('この規程') && !cleanLinkText.includes('この条例') && !cleanLinkText.includes('この規則')) {
      return cleanLinkText;
    }

    return '例規本文';
  }

  /**
   * 参照先要素から、プレビューとして表示する条文のDOMを組み立てる。
   *
   * インライン要素（a や span）のIDが指定されている場合は、該当する条文全体
   * （親ブロックdiv）を対象にする。アンカーが name 属性のみを持つ場合は
   * 親ブロックが存在しないため、次の条見出しに達するまで兄弟要素を収集する。
   *
   * @param {HTMLElement} targetEl - 参照先の要素
   * @param {HTMLAnchorElement} [a] - ホバーされたリンク要素（省略可能）
   * @returns {HTMLElement} プレビュー用に成形済みのコンテナ要素
   */
  function buildPreviewContent(targetEl, a) {
    let blockEl = targetEl;
    const parentBlock = ext.deepClosest(targetEl, ext.LAW_LINE_SELECTOR);
    if (parentBlock) blockEl = parentBlock;

    let clone;
    if (blockEl.tagName.toLowerCase() === 'a' && blockEl.hasAttribute('name')) {
      clone = document.createElement('div');
      let current = blockEl.nextElementSibling;
      let foundTitle = false;

      while (current) {
        const isTitle = current.classList && (
          current.classList.contains('_div_ArticleTitle') || current.classList.contains('ArticleTitle')
        );
        if (isTitle) {
          // 2つ目の条見出しに達したら、そこから先は次の条なので打ち切る
          if (foundTitle) break;
          foundTitle = true;
        }
        const isHeader = current.classList && (
          current.classList.contains('ChapterTitle') || current.classList.contains('_div_ChapterTitle') ||
          current.classList.contains('SectionTitle') || current.classList.contains('_div_SectionTitle')
        );
        if (isHeader) break;

        clone.appendChild(current.cloneNode(true));
        current = current.nextElementSibling;
      }
    } else {
      clone = blockEl.cloneNode(true);
    }

    const content = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'egov-ext-reference-tooltip-header';

    const badge = document.createElement('span');
    badge.className = 'egov-ext-reference-badge';
    badge.textContent = '例規内参照';
    header.appendChild(badge);

    // 参照条名（条項名・条項号名）の表示
    const titleText = resolveReferenceTitle(a, targetEl);
    if (titleText) {
      const titleSpan = document.createElement('span');
      titleSpan.className = 'egov-ext-reference-title';
      titleSpan.textContent = titleText;
      header.appendChild(titleSpan);
    }

    // 参照先へ移動するボタン（リンク先の行を画面の上に置く）
    if (ext.createPopupJumpButton && ext.jumpToElement && blockEl.isConnected) {
      header.appendChild(ext.createPopupJumpButton({
        label: 'ジャンプ',
        title: '参照先の条文へ移動',
        onJump: () => ext.jumpToElement(blockEl)
      }));
    }

    content.appendChild(header);

    content.appendChild(clone);

    // 共通成形関数でポップアップDOMをインライン化・クリーンアップ
    ext.formatInlinePreview(content);

    return content;
  }

  /**
   * 参照（条例DBのリンク、または local_ref.js が検出した span.egov-ext-local-ref）に対応する
   * 参照条文プレビューを構築して表示する
   * @param {HTMLElement} el - ホバーされた参照要素
   */
  function showPreviewFor(el) {
    const isLocalSpan = el.classList && el.classList.contains('egov-ext-local-ref');
    let content = null;
    let key;

    if (isLocalSpan) {
      if (!ext.buildLocalRefPreview) return;
      content = ext.buildLocalRefPreview(el);
      key = 'local:' + el.dataset.egovLocalTarget;
    } else {
      const targetEl = resolveTargetElement(el);
      if (!isPreviewableLink(el, targetEl)) return;
      key = el.href;
      // 条例DBのリンクも条・項・号の単位で見せる。張られた先がこちらの解決と食い違うときは、リンクを正とする
      if (el.dataset.egovLocalTarget && ext.buildLocalRefPreview && ext.localRefContains && ext.localRefContains(el, targetEl)) {
        content = ext.buildLocalRefPreview(el);
      }
      if (!content) content = buildPreviewContent(targetEl, el);
    }
    if (!content) return;

    ext.tooltipEl = ext.ensurePopupEl(ext.tooltipEl, 'egov-ext-popup egov-ext-popup--reference egov-ext-tooltip');

    // 同じ参照先を表示中なら再構築しない（連続ホバー時のちらつきと無駄な再描画を防ぐ）
    if (ext.tooltipEl.dataset.activeKey === key && ext.tooltipEl.classList.contains('visible')) {
      return;
    }
    ext.tooltipEl.dataset.activeKey = key;

    ext.setPopupContent(ext.tooltipEl, content);

    ext.positionPopup(ext.tooltipEl, el.getBoundingClientRect());
    ext.showPopup(ext.tooltipEl);
  }

  /**
   * 参照条文プレビューのイベントを有効化し、ポップアップ機能を初期化する関数
   */
  ext.enablePopup = function() {
    if (!ext.settings.global || !ext.settings.popup) return;

    ext.tooltipEl = ext.ensurePopupEl(ext.tooltipEl, 'egov-ext-popup egov-ext-popup--reference egov-ext-tooltip');

    // イベントリスナーは重複登録を防ぐため、bodyに1回だけ設定する
    if (document.body.dataset.popupListenersAdded) return;

    hoverIntent = ext.createHoverIntent({
      getEl: () => ext.tooltipEl,
      onShow: showPreviewFor
    });
    ext.referPopupHoverIntent = hoverIntent;

    document.body.addEventListener('mouseover', (e) => {
      if (!ext.settings.global || !ext.settings.popup) return;

      const localRef = ext.getComposedTarget(e, '.egov-ext-local-ref');
      if (localRef) {
        hoverIntent.enter(localRef);
        return;
      }

      const a = ext.getComposedTarget(e, 'a');
      if (a && a.getAttribute('href') && a.getAttribute('href').includes('#')) {
        // 自治体DBの誤リンク（他例規・国法令言及）やバイパス指定リンクは例規内参照を起動しない
        if (a.dataset && a.dataset.egovBypass === 'true') return;
        if (a.classList && a.classList.contains('egov-ext-bypassed-link')) return;
        if (a.querySelector && a.querySelector('.egov-ext-related-reiki, .egov-ext-law-ref')) return;
        if (a.closest && a.closest('.egov-ext-related-reiki, .egov-ext-law-ref')) return;

        hoverIntent.enter(a);
        return;
      }

      // ポップアップ本体に入った場合は表示を維持する（スクロール・テキスト選択のため）
      if (ext.tooltipEl && ext.getComposedTarget(e, '.egov-ext-popup--reference')) {
        hoverIntent.hold();
      }
    });

    document.body.addEventListener('mouseout', (e) => {
      if (!ext.tooltipEl) return;

      const related = e.relatedTarget;
      if (!related) {
        hoverIntent.leave();
        return;
      }

      const toA = related.closest ? related.closest('a, .egov-ext-local-ref') : null;
      const toTooltip = (related === ext.tooltipEl) ||
                        (ext.tooltipEl.contains && ext.tooltipEl.contains(related));

      if (!toA && !toTooltip) {
        hoverIntent.leave();
      }
    });

    // キーボードで例規内参照の印に移ったときも吹き出しを出す（keynav.js の ← → で移ったときも）。
    // 以前は印に Tab で止まっても何も出なかった
    document.body.addEventListener('focusin', (e) => {
      if (!ext.settings.global || !ext.settings.popup) return;
      const target = e.target && e.target.closest ? e.target.closest('.egov-ext-local-ref, a[data-egov-local-target]') : null;
      if (target) hoverIntent.enter(target);
    });
    document.body.addEventListener('focusout', (e) => {
      const from = e.target && e.target.closest ? e.target.closest('.egov-ext-local-ref, a[data-egov-local-target]') : null;
      if (!from) return;
      // 吹き出しの中を押したときは閉じない（ext.isFocusStayingWithPopup）
      if (ext.isFocusStayingWithPopup && ext.isFocusStayingWithPopup(e, ext.tooltipEl)) return;
      hoverIntent.leave();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ext.tooltipEl && ext.tooltipEl.classList.contains('visible')) hoverIntent.cancel();
    });

    document.body.dataset.popupListenersAdded = 'true';
  };

  ext.resolveReferenceTitle = resolveReferenceTitle;
  ext.buildReferencePreviewContent = buildPreviewContent;

})(window.egovExt);
