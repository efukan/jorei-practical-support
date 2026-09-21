/**
 * half_to_full.js
 * 
 * 半角→全角変換（文中半角→全角、号見出し保護）のロジックを管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // 正規表現を定数化
  const HAS_HALF_REGEX = /[\(\)a-zA-Z0-9]/;

  /**
   * 半角 ➔ 全角変換機能
   * 本文中の半角英数字・半角括弧を全角に変換する。
   * ただし、号の見出し（例: 「(1)」「(1)の2」「(a)」等）は半角のまま維持する。
   */
  function convertHalfToFullWidth(text) {
    if (!text) return '';

    // 号見出しのパターン (例: (1) , (1)の2 , (a) ) を検出
    const itemHeaderRegex = /^(\(|（)([0-9a-zA-Z\uff10-\uff19\uff41-\uff5a\uff21-\uff3a]+(?:の[0-9\uff10-\uff19]+)*)(\)|）)/;
    const match = text.match(itemHeaderRegex);
    
    let prefix = '';
    let body = text;
    
    if (match) {
      // 見出し部分は半角に統一して保護
      const originalHeader = match[0];
      const p1 = '(';
      const inner = ext.toHalfWidthArabic(match[2]); // 中身を半角にする
      const p2 = ')';
      
      const headerLength = originalHeader.length;
      prefix = p1 + inner + p2;
      
      // 見出し後の余白を保護
      const rest = text.substring(headerLength);
      const spaceMatch = rest.match(/^[　\s]+/);
      if (spaceMatch) {
        prefix += spaceMatch[0];
        body = rest.substring(spaceMatch[0].length);
      } else {
        body = rest;
      }
    }

    // 残りの本文部分を全角化する
    let result = '';
    for (let i = 0; i < body.length; i++) {
      const char = body[i];
      if (char === '(') {
        result += '（';
      } else if (char === ')') {
        result += '）';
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
      if (ext.settings.global && ext.settings.halfToFull && !HAS_HALF_REGEX.test(block.textContent)) {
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
        // アイコンフォント（Material Icons「file_download」等）やコードタグ内のテキストは保護
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return;
        }

        if (node.parentNode && node.parentNode.closest) {
          const parentTooltip = node.parentNode.closest('.egov-ext-definition-tooltip, .egov-ext-tooltip');
          if (parentTooltip) {
            if (targetContainer && (targetContainer === parentTooltip || targetContainer.contains(parentTooltip))) {
              // OK
            } else {
              return;
            }
          }
        }

        if (ext.settings.global && ext.settings.halfToFull) {
          const text = node.textContent;
          const newVal = convertHalfToFullWidth(text);
          if (node.textContent !== newVal) {
            node.textContent = newVal;
          }
        }
      });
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
