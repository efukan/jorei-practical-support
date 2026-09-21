/**
 * conjunction.js
 * 
 * 条例の接続詞（「並びに」「及び」「又は」「若しくは」）を検知し、
 * 法制執務における階層関係（大グループ・小グループ）に合わせて色・太字・下線で色分けハイライトするモジュール。
 * 
 * 【並列】（青系）
 *   大：並びに ── 太字 ＋ 濃い青 ＋ 太下線 (2px)
 *   小：及び   ── 通常 ＋ 青色     ＋ 細下線 (1px)
 * 
 * 【選択】（赤系）
 *   大：又は   ── 太字 ＋ 濃い赤 ＋ 太下線 (2px)
 *   小：若しくは ─ 通常 ＋ 赤色     ＋ 細下線 (1px)
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // 接続詞判定用の高速チェック正規表現
  const CONJUNCTION_CHECK_REGEX = /(?:並びに|若しくは|及び|又は)/;

  // 抽出・分割用の正規表現（キャプチャ付き）
  const CONJUNCTION_SPLIT_REGEX = /(並びに|若しくは|及び|又は)/g;

  /**
   * 接続詞に対応するクラス名マッピング
   */
  const CONJUNCTION_CLASS_MAP = {
    '並びに': 'egov-conjunction egov-conjunction-and-major',
    '及び': 'egov-conjunction egov-conjunction-and-minor',
    '又は': 'egov-conjunction egov-conjunction-or-major',
    '若しくは': 'egov-conjunction egov-conjunction-or-minor'
  };

  /**
   * 除外対象とする見出し・キャプション・目次等のセレクタ一覧
   */
  const EXCLUDED_SELECTORS = [
    '[class*="ArticleCaption"]',
    '[class*="PartTitle"]',
    '[class*="ChapterTitle"]',
    '[class*="SectionTitle"]',
    '[class*="SubsectionTitle"]',
    '[class*="DivisionTitle"]',
    '[class*="SupplProvisionLabel"]',
    '[class*="revisionamendinglawtitle"]',
    '[class*="timebar"]',
    '[class*="openingtocitems"]',
    '[class*="lawdetaillawtitle"]',
    '[class*="title-law"]',
    '[class*="lawtitle"]',
    '[class*="LawTitle"]',
    '[class*="law-title"]',
    '[class*="Law-Title"]',
    '[class*="appid"]',
    '[class*="ItemTitle"]',
    '[class*="itemtitle"]',
    '[class*="ParagraphNum"]',
    '[class*="paragraphtitle"]',
    'div[id^="h:hL10"]',
    '.egov-ext-law-ref',
    '.material-icons',
    '[class*="material-icons"]',
    '.notranslate'
  ].join(', ');

  /**
   * 接続詞の色分けハイライトをDOMに適用する関数
   * @param {HTMLElement|null} [targetContainer=null] - 適用対象のDOMコンテナ（ポップアップ等の部分適用時に指定）
   */
  ext.enableConjunctionHighlight = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('conjunction');
    }
    document.body.classList.add('egov-ext-conjunction-active');

    const container = targetContainer || ext.getLawBody();
    if (!container) return;

    const blocks = ext.collectLeafBlocks(container, {
      excludedSelector: EXCLUDED_SELECTORS,
      isPartialTarget: !!targetContainer
    });

    const processConjunction = (block) => {
      // 高速化パス: 接続詞が含まれないブロックは走査をスキップ
      if (!CONJUNCTION_CHECK_REGEX.test(block.textContent)) {
        return;
      }

      // 冪等性ガード: 既にこのブロックが接続詞ハイライト済みの場合はスキップ
      if (block.querySelector && block.querySelector('.egov-conjunction')) {
        return;
      }

      if (ext.saveOriginalHTML) {
        ext.saveOriginalHTML(block);
      }

      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
      const nodes = [];
      while (walker.nextNode()) {
        nodes.push(walker.currentNode);
      }

      nodes.forEach(node => {
        if (!node.parentNode) return;

        // アイコンフォントやコード要素はスキップ
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return;
        }

        // 既に接続詞で囲まれている場合、または自作UI・スクリプト等の場合はスキップ
        if (node.parentNode.closest && (
          node.parentNode.closest('.egov-conjunction') ||
          node.parentNode.closest('.egov-ext-popup') ||
          node.parentNode.closest('#egov-ext-status-badge') ||
          node.parentNode.closest('.egov-ext-header-container') ||
          node.parentNode.closest('.sidebar, #sidebar, .toc')
        )) {
          return;
        }

        const parentTagName = (node.parentNode.tagName || '').toLowerCase();
        if (parentTagName === 'script' || parentTagName === 'style' || parentTagName === 'textarea') {
          return;
        }

        const text = node.nodeValue;
        if (!text || !CONJUNCTION_CHECK_REGEX.test(text)) {
          return;
        }

        CONJUNCTION_SPLIT_REGEX.lastIndex = 0;
        const frag = document.createDocumentFragment();
        let lastIdx = 0;
        let match;

        while ((match = CONJUNCTION_SPLIT_REGEX.exec(text)) !== null) {
          const matchIndex = match.index;
          const matchedWord = match[1];

          // マッチ前の通常テキスト
          if (matchIndex > lastIdx) {
            frag.appendChild(document.createTextNode(text.substring(lastIdx, matchIndex)));
          }

          // 接続詞ハイライト用 span
          const span = document.createElement('span');
          span.className = CONJUNCTION_CLASS_MAP[matchedWord] || 'egov-conjunction';
          span.textContent = matchedWord;
          frag.appendChild(span);

          lastIdx = matchIndex + matchedWord.length;
        }

        // 残りの通常テキスト
        if (lastIdx < text.length) {
          frag.appendChild(document.createTextNode(text.substring(lastIdx)));
        }

        node.parentNode.replaceChild(frag, node);
      });
    };

    if (targetContainer) {
      for (let i = 0; i < blocks.length; i++) {
        processConjunction(blocks[i]);
      }
    } else {
      ext.runTaskInChunks('conjunction', blocks, processConjunction, 150);
    }
  };

  /**
   * 接続詞の色分けハイライトを無効化する関数
   */
  ext.disableConjunctionHighlight = function() {
    ext.cancelTask('conjunction');
    document.body.classList.remove('egov-ext-conjunction-active');
    if (ext.restoreAllOriginalHTML) {
      ext.restoreAllOriginalHTML();
    }
  };

})(window.egovExt);
