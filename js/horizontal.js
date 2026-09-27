/**
 * horizontal.js
 * 
 * 横書き表記変換（漢数字→半角アラビア数字）のロジックを管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // 正規表現を定数化
  const HAS_NUM_REGEX = /[一二三四五六七八九十百千万億兆〇]/;
  // 号の見出しで始まる行（漢数字が無くても見出しの形をそろえる）
  const ITEM_HEAD_START_REGEX = /^[\s　]*[(（]/;
  
  // 漢数字および半角数字での法令・条例番号
  const ERA_LAW_NUM_REGEX = /((?:昭和|平成|令和|明治|大正)[一二三四五六七八九十百千万億兆〇0-9]+年)?(法律|政令|閣令|省令|府令|命令|規則|告示|条例|規程)第([一二三四五六七八九十百千万億兆〇0-9]+)号/g;
  const REFER_CLAUSE_REGEX = /第([一二三四五六七八九十百千万億兆〇]+)(条|項|号|章|節|款|目|編|表|別表)/g;
  const SPECIAL_TABLE_STYLE_REGEX = /((?:別表|様式)第)([一二三四五六七八九十百千万億兆〇]+)/g;
  
  const SUB_BRANCH_NUM_KANJI_REGEX = /([条項号章節款目編表別表様式０-９0-9])の([一二三四五六七八九十百千万億兆〇]+)/g;
  
  const ITEM_TITLE_PATTERN = /^[一二三四五六七八九十百]+(の[一二三四五六七八九十百]+)*$/;

  /**
   * 1. 横書き表記変換機能（漢数字 ➔ 半角アラビア数字）
   * 例: 令和五年法律第百二号 ➔ 令和5年法律第102号
   */
  function convertKanjiToArabicNumbers(text) {
    if (!text) return '';

    // 法令番号の変換 (例: 令和五年法律第百二号 ➔ 令和5年法律第102号)
    text = text.replace(ERA_LAW_NUM_REGEX, function(match, yearPart, typePart, numPart) {
      let result = '';
      if (yearPart) {
        const yearStr = yearPart.replace(/^(昭和|平成|令和|明治|大正)/, '').replace(/年$/, '');
        // 漢数字であれば半角アラビア数字へ。半角数字であればそのまま
        const yearArabic = /[一二三四五六七八九十百]/.test(yearStr) ? ext.kanjiToArabic(yearStr) : yearStr;
        const era = yearPart.match(/^(昭和|平成|令和|明治|大正)/)[1];
        result += era + yearArabic + '年';
      }
      const numArabic = /[一二三四五六七八九十百]/.test(numPart) ? ext.kanjiToArabic(numPart) : numPart;
      result += typePart + '第' + numArabic + '号';
      return result;
    });

    // 引用条項の変換 (例: 第百二条 ➔ 第102条)
    text = text.replace(REFER_CLAUSE_REGEX, function(match, kanji, suffix) {
      return '第' + ext.kanjiToArabic(kanji) + suffix;
    });

    // 「前〇条」「前〇項」の変換 (例: 前二条 ➔ 前2条)
    text = text.replace(/([前次])([一二三四五六七八九十百]+)(条|項|号)/g, function(match, prefix, kanji, suffix) {
      return prefix + ext.kanjiToArabic(kanji) + suffix;
    });

    // 別表第〇 の変換 (例: 別表第一 ➔ 別表第1)
    text = text.replace(SPECIAL_TABLE_STYLE_REGEX, function(match, prefix, kanji) {
      return prefix + ext.kanjiToArabic(kanji);
    });

    // 枝番の変換 (例: 条の二 ➔ 条の2)
    let prevText;
    do {
      prevText = text;
      text = text.replace(SUB_BRANCH_NUM_KANJI_REGEX, function(match, prefix, kanji) {
        return prefix + 'の' + ext.kanjiToArabic(kanji);
      });
    } while (text !== prevText);

    // 行頭の「号」の見出し（漢数字）の変換 (例: 「一　○○に関する...」 ➔ 「(1)　○○に関する...」)
    text = text.replace(/^[一二三四五六七八九十百]+(?=[　\s])/g, function(match) {
      const arabic = ext.kanjiToArabic(match);
      return arabic ? `(${arabic})` : match;
    });

    return text;
  }

  /**
   * 号（リスト項目見出し）の漢数字を半角カッコ書き (1) の形式に変換する関数
   * （後ろの空白の幅は行ごとの後処理 `ext.normalizeItemHeaderNodes` がそろえる）
   */
  function convertItemTitleToHorizontal(originalText) {
    if (!originalText) return '';
    const trimmed = originalText.trim();
    
    if (/^\([0-9]+\)(の[0-9]+)*$/.test(trimmed)) {
      return originalText;
    }
    
    if (trimmed.includes('の')) {
      const parts = trimmed.split('の');
      const convertedParts = parts.map(part => ext.kanjiToArabic(part.trim()));
      if (convertedParts.every(part => part !== '' && !isNaN(part))) {
        const main = convertedParts[0];
        const branches = convertedParts.slice(1).join('の');
        return `(${main})の${branches}　`;
      }
    }

    const arabic = ext.kanjiToArabic(trimmed);
    if (arabic) {
      return `(${arabic})　`;
    }

    return originalText;
  }

  /**
   * メイン適用ロジック
   */
  ext.applyHorizontalConversion = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('horizontal_leaf');
    }

    const container = targetContainer || ext.getLawBody();
    if (!container) return;

    const layoutPattern = ext.detectLayoutPattern(container);

    const leafBlocks = ext.collectLeafBlocks(container, {
      includeInlineAsCandidate: true,
      isPartialTarget: !!targetContainer
    });

    const processLeaf = (block) => {
      // 処理対象テキストに対象の漢数字が含まれるかチェック
      if (ext.settings.global && ext.settings.horizontal && !HAS_NUM_REGEX.test(block.textContent) && !ITEM_HEAD_START_REGEX.test(block.textContent)) {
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
        // アイコンフォントやコードタグ内のテキストは保護
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return;
        }

        if (node.parentNode && node.parentNode.closest) {
          const parentTooltip = node.parentNode.closest('.egov-ext-definition-tooltip, .egov-ext-tooltip');
          if (parentTooltip) {
            if (targetContainer && (parentTooltip.contains(targetContainer) || targetContainer.contains(parentTooltip))) {
              // OK
            } else {
              return;
            }
          }
        }

        if (ext.settings.global && ext.settings.horizontal) {
          let text = node.textContent;
          let isModified = false;

          // パターンAでの「号の見出し単体」の処理
          if (layoutPattern === 'patternA' && node.parentNode && node.parentNode.id && node.parentNode.id.startsWith('e')) {
            const trimmed = text.trim();
            if (ITEM_TITLE_PATTERN.test(trimmed)) {
              text = convertItemTitleToHorizontal(text);
              isModified = true;
            }
          }

          const beforeText = text;
          text = convertKanjiToArabicNumbers(text);
          if (text !== beforeText) {
            isModified = true;
          }

          if (isModified && node.textContent !== text) {
            node.textContent = text;
          }
        }
      });

      // 号の見出しを「(1) 」の形にそろえる（見出しと空白が別のノードにあることがあるので行ごとに見る）
      if (ext.settings.global && ext.settings.horizontal && ext.normalizeItemHeaderNodes) {
        ext.normalizeItemHeaderNodes(nodes.filter(n => !(ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(n))));
      }
    };

    if (targetContainer) {
      leafBlocks.forEach(processLeaf);
    } else {
      ext.runTaskInChunks('horizontal_leaf', leafBlocks, processLeaf, 100);
    }
  };

  /**
   * 解除
   */
  ext.removeHorizontalConversion = function() {
    ext.cancelTask('horizontal_leaf');
    if (ext.restoreAllOriginalHTML) {
      ext.restoreAllOriginalHTML();
    }
  };

})(window.egovExt);
