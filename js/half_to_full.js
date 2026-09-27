/**
 * half_to_full.js
 * 
 * 半角→全角変換（文中半角→全角、号見出し保護）のロジックを管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // 正規表現を定数化
  const HAS_HALF_REGEX = /[\(\)a-zA-Z0-9,.]/;

  /**
   * 半角 ➔ 全角変換機能
   * 本文中の半角英数字・半角括弧を全角に変換する。
   *
   * 等幅フォントで字の縦の並びをそろえるため、変換後の行はどの字も全角1字の幅の倍数に
   * そろえる（半角が奇数個混ざると、その後ろの字が半字ずつずれる）。
   * - 号の見出し（「(1)」「(１)」「（１）」「(1)の2」）は半角の「(1) 」にする（`ext.normalizeItemHeaderNodes`）。
   *   ここでは行頭のノードの見出しを全角にしないだけで、形をそろえるのは行ごとの後処理。
   * - 数の中の「,」「.」（「3,000円」「100分の1.8」）は全角の「，」「．」にする。数字だけ全角に
   *   すると「３,０００」のように半角の記号が1つ残り、そこから後ろが半字ずれていた。
   */
  function convertHalfToFullWidth(text, atLineStart) {
    if (!text) return '';

    const itemHeaderRegex = /^([\s　]*)(\(|（)([0-9a-zA-Z\uff10-\uff19\uff41-\uff5a\uff21-\uff3a]+(?:の[0-9\uff10-\uff19]+)*)(\)|）)/;
    // 見出しとして扱うのは行頭のノードだけ（行の途中のノードが「(1)」で始まることがある）
    const match = atLineStart ? text.match(itemHeaderRegex) : null;

    let prefix = '';
    let body = text;

    if (match) {
      prefix = match[1] + '(' + toHalfWidthChars(match[3]) + ')';
      body = text.substring(match[0].length);
      // 見出し後の余白を保護
      const spaceMatch = body.match(/^[　\s]+/);
      if (spaceMatch) {
        prefix += spaceMatch[0];
        body = body.substring(spaceMatch[0].length);
      }
    }

    // 残りの本文部分を全角化する
    const isDigit = (c) => !!c && ((c >= '0' && c <= '9') || (c >= '０' && c <= '９'));
    let result = '';
    for (let i = 0; i < body.length; i++) {
      const char = body[i];
      if (char === '(') {
        result += '（';
      } else if (char === ')') {
        result += '）';
      } else if ((char === ',' || char === '.') && isDigit(body[i - 1]) && isDigit(body[i + 1])) {
        result += char === ',' ? '，' : '．';
      } else if (char >= '0' && char <= '9') {
        result += String.fromCharCode(char.charCodeAt(0) + 0xFEE0);
      } else if ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z')) {
        result += String.fromCharCode(char.charCodeAt(0) + 0xFEE0);
      } else {
        result += char;
      }
    }

    return prefix + result;
  }

  /** 全角括弧の号の見出し（「（３）」）。半角の字が無くても「(3) 」にそろえる。 */
  const FULL_ITEM_HEADER_REGEX = /^[\s　]*（[０-９ａ-ｚＡ-Ｚ]+）/;

  /** 和文の字の間の半角空白（改行を含む）。 */
  const CJK_SPACE_REGEX = /[^\x00-\x7F][ \t\r\n]+[^\x00-\x7F]/;

  /**
   * 和文の字と字の間にある半角の空白を取り除く。
   *
   * 条例DBの本文には、他例規の名称の前後などに原文HTMLの改行・空白が残っており
   * （「ただし、␣一般職給与条例第４４条␣の例による」）、ブラウザが半角1字分の空白として描くため、
   * 等幅の字の並びがそこから半字ずれていた。前後がともに和文（非ASCII）の字のときだけ取り除き、
   * 英文の語の間の空白は残す。空白は隣のテキストノード（リンクや印の外側）にあることが多いので、
   * 行の中のテキストノードを通して前後の字を見る。
   * @param {Text[]} nodes - 行の中のテキストノード（文書順）
   */
  function removeSpacesBetweenJapanese(nodes) {
    const texts = nodes.map(n => (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(n)) ? null : n.nodeValue);
    const isWide = (c) => !!c && c.charCodeAt(0) > 0x7F;
    // 指定位置より前・後の、空白でない最初の字
    const prevChar = (ni, ci) => {
      for (let i = ni; i >= 0; i--) {
        const t = texts[i];
        if (t === null) return '';
        for (let k = (i === ni ? ci : t.length) - 1; k >= 0; k--) {
          if (!/[ \t\r\n]/.test(t[k])) return t[k];
        }
      }
      return '';
    };
    const nextChar = (ni, ci) => {
      for (let i = ni; i < texts.length; i++) {
        const t = texts[i];
        if (t === null) return '';
        for (let k = (i === ni ? ci : 0); k < t.length; k++) {
          if (!/[ \t\r\n]/.test(t[k])) return t[k];
        }
      }
      return '';
    };
    nodes.forEach((node, ni) => {
      const t = texts[ni];
      if (!t || !/[ \t\r\n]/.test(t)) return;
      const out = t.replace(/[ \t\r\n]+/g, (run, offset) => {
        return isWide(prevChar(ni, offset)) && isWide(nextChar(ni, offset + run.length)) ? '' : run;
      });
      if (out !== t) {
        node.nodeValue = out;
        texts[ni] = out;
      }
    });
  }

  /** 全角英数字を半角にする（号の見出しの中身用）。 */
  function toHalfWidthChars(str) {
    return str.replace(/[０-９ａ-ｚＡ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  }

  /**
   * メイン適用ロジック
   */
  ext.applyHalfToFullConversion = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('half_to_full_leaf');
    }

    const container = targetContainer || ext.getLawBody();
    if (!container) return;

    const leafBlocks = ext.collectLeafBlocks(container, {
      includeInlineAsCandidate: true,
      isPartialTarget: !!targetContainer
    });

    const processLeaf = (block) => {
      // 処理対象テキストに対象の半角文字が含まれるかチェック
      if (ext.settings.global && ext.settings.halfToFull && !HAS_HALF_REGEX.test(block.textContent) && !CJK_SPACE_REGEX.test(block.textContent) && !FULL_ITEM_HEADER_REGEX.test(block.textContent)) {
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

      // 行頭の空白だけのノードの後ろまでが「行頭のノード」
      let atLineStart = true;
      nodes.forEach(node => {
        const isLineStart = atLineStart;
        if (/\S/.test(node.nodeValue || '')) atLineStart = false;
        // アイコンフォント（Material Icons「file_download」等）やコードタグ内のテキストは保護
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

        if (ext.settings.global && ext.settings.halfToFull) {
          const text = node.textContent;
          const newVal = convertHalfToFullWidth(text, isLineStart);
          if (node.textContent !== newVal) {
            node.textContent = newVal;
          }
        }
      });

      if (ext.settings.global && ext.settings.halfToFull) {
        removeSpacesBetweenJapanese(nodes);
        if (ext.normalizeItemHeaderNodes) {
          ext.normalizeItemHeaderNodes(nodes.filter(n => !(ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(n))));
        }
      }
    };

    if (targetContainer) {
      leafBlocks.forEach(processLeaf);
    } else {
      ext.runTaskInChunks('half_to_full_leaf', leafBlocks, processLeaf, 100);
    }
  };

  /**
   * 解除
   */
  ext.removeHalfToFullConversion = function() {
    ext.cancelTask('half_to_full_leaf');
    if (ext.restoreAllOriginalHTML) {
      ext.restoreAllOriginalHTML();
    }
  };

})(window.egovExt);
