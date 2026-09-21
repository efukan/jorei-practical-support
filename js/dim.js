/**
 * dim.js
 * 
 * 括弧書きの薄字化・虹色カッコのロジックを管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // カッコ判定用正規表現を定数化
  const PAREN_CHECK_REGEX = /[（()）]/;

  // 見出し部分の括弧や目次、タイムバーなどは対象外にするセレクタ一覧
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
   * 括弧が法制執務上の薄字化対象（文的挿入句、定義、除外規定等）であるかを判定する。
   * 法令番号の括弧（「（昭和43年法律第100号）」）や、
   * 条関係の括弧（「（第3条関係）」）、見出し・ラベル等は除外し、
   * 句点（「。」「．」）で終わる文や定型挿入句のみを薄字化対象とする。
   * 
   * @param {string} inner - 括弧の内側テキスト
   * @param {number} openIndex - 開き括弧のブロック内インデックス
   * @param {number} closeIndex - 閉じ括弧のブロック内インデックス
   * @param {string} fullText - ブロック全体のテキスト
   * @returns {boolean} 薄字化対象であれば true
   */
  function shouldDimParentheses(inner, openIndex, closeIndex, fullText) {
    if (!inner) return false;
    const trimmed = inner.trim();
    if (!trimmed) return false;

    // 1. 号見出し（例: (1)、（ア）、(a)、(1の2) 等）は除外
    if (/^[0-9\uff10-\uff19一二三四五六七八九十百a-zA-Z\u30a1-\u30f6\u3041-\u3096の-]+$/.test(trimmed)) {
      const before = fullText.substring(0, openIndex).trim();
      if (!before) return false;
    }

    // 2. 条関係注記（例: （第３条関係）、（第２条、第３条関係）、（別表関係）等）は除外
    if (/(?:第[0-9\uff10-\uff19一二三四五六七八九十百]+条|別表|様式)[^。]*?関係/.test(trimmed)) {
      return false;
    }

    // 3. 法令番号・条例公布番号単体（例: （昭和４３年法律第１００号）、（平成17年公営企業管理規程第10号）等）は除外
    // ※後続に「。以下「法」という。」等の定義が続く場合は除外しない
    if (/(?:明治|大正|昭和|平成|令和)[^。]+?(?:法律|政令|閣令|省令|府令|命令|規則|告示|訓令|条例|規程)第?[^。]*?号?$/.test(trimmed)) {
      return false;
    }

    // 4. 見出し・キャプション括弧（例: （趣旨）、（定義）、（公園施設の建築面積の基準の特例）等）
    // 行頭または条番号（第〇条）の直後にあり、内部に文末句点がないものは除外
    const textBefore = fullText.substring(0, openIndex).trim();
    if (!textBefore || /^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+(?:編|章|節|款|目|条(?:\s*の[0-9\uff10-\uff19一二三四五六七八九十百千万]+)*)$/.test(textBefore)) {
      if (!trimmed.endsWith('。') && !trimmed.endsWith('．')) {
        return false;
      }
    }

    // 5. 句点（「。」「．」）で終わるもの、または内部に句点を含むものは薄字化対象
    if (trimmed.endsWith('。') || trimmed.endsWith('．')) {
      return true;
    }

    if (trimmed.includes('。') || trimmed.includes('．')) {
      return true;
    }

    // 句点脱落ケースへの配慮（「という」「を除く」「に限る」「を含む」「とする」「以下同じ」等で終わる場合）
    if (/(?:という|を除く|に限る|を含む|とする|以下同じ|に準用する)$/.test(trimmed)) {
      return true;
    }

    // それ以外の単語・ラベル・体言止め（（ふりがな）、（印鑑証明印）、（様式２）、（単位　千円）等）は除外
    return false;
  }

  ext.shouldDimParentheses = shouldDimParentheses;

  /**
   * 括弧書きの薄字化・虹色カッコをDOMに適用する関数
   * @param {HTMLElement|null} [targetContainer=null] - 適用対象のDOMコンテナ
   */
  ext.enableDimParentheses = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('dim');
    }
    document.body.classList.add('egov-ext-dim-active');
    
    const container = targetContainer || ext.getLawBody() || document.body;
    const blocks = ext.collectLeafBlocks(container, {
      excludedSelector: EXCLUDED_SELECTORS,
      isPartialTarget: !!targetContainer
    });
    
    // 残ったブロック内の「テキストそのもの」を解析していく
    const processDim = (block) => {
      // 見出し行（章・節などの見出し、独立した「第〇条」行、条見出し「第〇条（見出し）」、または「（趣旨）」のように行全体がカッコ書きの行）は対象外にする
      const textContent = block.textContent.trim();
      if (/^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+(?:編|章|節|款|目)/.test(textContent) ||
          /^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条(?:\s*[（\(][^）\)]+[）\)])?\s*$/.test(textContent)) {
        return;
      }
      if (/^[（\(][^）\)]+[）\)]$/.test(textContent)) {
        return;
      }

      // 高速化パス: 括弧が含まれないブロックは走査をスキップする
      if (!PAREN_CHECK_REGEX.test(block.textContent)) {
        return;
      }

      const fullText = block.textContent;
      const stack = [];
      const openBracketMap = new Map();
      const closeBracketMap = new Map();

      // ブロック全体のテキストから括弧ペアを解析
      for (let i = 0; i < fullText.length; i++) {
        const char = fullText[i];
        if (char === '（' || char === '(') {
          stack.push({ openIndex: i, depth: stack.length + 1 });
        } else if (char === '）' || char === ')') {
          if (stack.length > 0) {
            const openInfo = stack.pop();
            const openIndex = openInfo.openIndex;
            const closeIndex = i;
            const inner = fullText.substring(openIndex + 1, closeIndex);
            const shouldDim = shouldDimParentheses(inner, openIndex, closeIndex, fullText);
            if (shouldDim) {
              openBracketMap.set(openIndex, openInfo.depth);
              closeBracketMap.set(closeIndex, openInfo.depth);
            }
          }
        }
      }

      // 薄字化対象の括弧が1つもない場合は早期リターン（DOM改変なし）
      if (openBracketMap.size === 0) {
        return;
      }

      if (ext.saveOriginalHTML) {
        ext.saveOriginalHTML(block);
      }
      
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
      const nodes = [];
      while(walker.nextNode()) {
        nodes.push(walker.currentNode);
      }

      let charIndexOffset = 0;
      let currentDimDepth = 0;
      
      nodes.forEach(node => {
        // 既に過去の処理で色分け用（spanタグ）に囲まれているテキストならスキップ
        if (node.parentNode && node.parentNode.classList && 
           (node.parentNode.classList.contains('egov-ext-dimmed-text') || node.parentNode.classList.contains('egov-ext-bracket'))) {
          charIndexOffset += node.nodeValue ? node.nodeValue.length : 0;
          return;
        }
        
        // テキストノードの親要素が対象外クラス（ItemTitleやアイコン等）に含まれている場合はスキップ
        if ((ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) ||
            (node.parentNode && node.parentNode.closest && node.parentNode.closest(EXCLUDED_SELECTORS))) {
          charIndexOffset += node.nodeValue ? node.nodeValue.length : 0;
          return;
        }
        
        const text = node.nodeValue;
        if (!text) return;

        // フラグメント（仮想のDOMコンテナ）を作成
        const frag = document.createDocumentFragment();
        let currentStr = '';
        
        // テキストをspanタグで包んでフラグメントに押し込む関数
        const flush = (isDimmed) => {
          if (!currentStr) return;
          if (isDimmed) {
            const span = document.createElement('span');
            span.className = 'egov-ext-dimmed-text';
            span.textContent = currentStr;
            frag.appendChild(span);
          } else {
            frag.appendChild(document.createTextNode(currentStr));
          }
          currentStr = '';
        };
        
        // 1文字ずつ順番に読み取りながら、薄字化対象の括弧境界を検出
        for (let i = 0; i < text.length; i++) {
          const char = text[i];
          const absoluteIndex = charIndexOffset + i;
          
          if (openBracketMap.has(absoluteIndex)) {
            flush(currentDimDepth > 0);
            const depth = openBracketMap.get(absoluteIndex);
            currentDimDepth++;
            const span = document.createElement('span');
            span.className = `egov-ext-bracket egov-ext-bracket-level-${depth}`;
            span.textContent = char;
            frag.appendChild(span);
          } else if (closeBracketMap.has(absoluteIndex)) {
            flush(currentDimDepth > 0);
            const depth = closeBracketMap.get(absoluteIndex);
            currentDimDepth = Math.max(0, currentDimDepth - 1);
            const span = document.createElement('span');
            span.className = `egov-ext-bracket egov-ext-bracket-level-${depth}`;
            span.textContent = char;
            frag.appendChild(span);
          } else {
            currentStr += char;
          }
        }
        
        flush(currentDimDepth > 0);
        
        // テキストが分割されて加工された場合のみ、元のテキストを書き換える
        if (frag.childNodes.length > 1 || (frag.childNodes.length === 1 && frag.firstChild.nodeType !== Node.TEXT_NODE)) {
          if (node.parentNode) {
            node.parentNode.replaceChild(frag, node);
          }
        }
        charIndexOffset += text.length;
      });
    };

    if (targetContainer) {
      blocks.forEach(processDim);
    } else {
      ext.runTaskInChunks('dim', blocks, processDim, 150);
    }
  };

  ext.disableDimParentheses = function() {
    ext.cancelTask('dim');
    document.body.classList.remove('egov-ext-dim-active');
    if (ext.restoreAllOriginalHTML) {
      ext.restoreAllOriginalHTML();
    }
  };

})(window.egovExt);
