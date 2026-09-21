/**
 * definition.js
 * 
 * 定義語ホバー辞書、定義語抽出、および定義語ハイライトのロジックを管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  // 定義語ポップアップ表示用の要素と登録状態フラグを保持
  /**
   * 定義語ポップアップ用DIV要素の参照
   * @type {HTMLElement|null}
   */
  ext.definitionTooltipEl = null;

  /**
   * 定義語ポップアップのイベントが登録済みかどうかのフラグ
   * @type {boolean}
   */
  ext.definitionTooltipEventsAdded = false;

  // 定義語抽出パターン用の正規表現を定数化（スコープ定数）
  const INLINE_DEFINITION_REGEX = /[（(](?:(?!以下)[\s\S])*?以下(?:単に)?「([^」]+)」と(?:いう|総称する|いい)[^）)]*?[）)]/g;
  const CLAUSE_DEFINITION_REGEX = /「([^」]+)」とは、(?:[^。]|（(?:[^（）]|（[^（）]*?）)*?）|\((?:[^()]|\([^()]*?\))*?\))*?をい(?:う|い)/g;
  const CLAUSE_DEFINITION_NO_QUOTES_REGEX = /(?:^|[、　\s])([^　\s（「”、。]+)とは、(?:[^。]|（(?:[^（）]|（[^（）]*?）)*?）|\((?:[^()]|\([^()]*?\))*?\))*?をい(?:う|い)/g;
  const ITEM_LIST_DEFINITION_REGEX = /(?:^|\s)[　\s]*(?:[一二三四五六七八九十百]+|イ|ロ|ハ|ニ|ホ|ヘ|ト|チ|リ|ヌ|ル|ヲ|[0-9\uff10-\uff19]+|[\(（][0-9a-zA-Z\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf\u30cb\u30db\u30d8\u30c8\u30c1\u30ea\u30cc\u30eb\u30f2\u30f3]+[\)）])[　\s]+([^　\s（「]+)[　\s]+[\s\S]+?をい(?:う|い)/g;

  // 定義語として登録しない一文字のメタ文字や数字など（法・令は略称定義されるため除外解除）
  const INVALID_DEFINITION_WORDS = new Set([
    '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
    '条', '項', '号', '章', '節', '款', '目', '前', '同',
    'イ', 'ロ', 'ハ', 'ニ', 'ホ', 'ヘ', 'ト', 'チ', 'リ', 'ヌ', 'ル', 'ヲ'
  ]);

  // 号・項番号やその枝番などのインデックス表現を除外するための正規表現
  const ITEM_MARKER_REGEX = /^[()（）0-9\uff10-\uff19a-zA-Z\uff41-\uff5a\uff21-\uff3a\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u30a4\u30ed\u30cf\u30cb\u30db\u30d8\u30c8\u30c1\u30ea\u30cc\u30eb\u30f2の]+$/;

  /**
   * 抽出された定義語をキャッシュマップに安全に登録するヘルパー関数
   */
  const addDefinition = (word, data) => {
    if (!word) return;
    if (word.length === 1 && (INVALID_DEFINITION_WORDS.has(word) || /^[0-9\uff10-\uff19a-zA-Z\uff41-\uff5a\uff21-\uff3a]$/.test(word))) {
      return;
    }
    if (ITEM_MARKER_REGEX.test(word)) {
      return;
    }
    const existing = ext.definitionMap.get(word);
    if (existing) {
      if (!existing.elements) {
        existing.elements = [existing.element];
      }
      if (data.element && !existing.elements.includes(data.element)) {
        existing.elements.push(data.element);
      }
      if (data.formalName && !existing.formalName) {
        existing.formalName = data.formalName;
      }
    } else {
      data.elements = data.element ? [data.element] : [];
      ext.definitionMap.set(word, data);
    }
  };

  /**
   * パターン1：インライン略称型定義の抽出（例: 「...以下「法」という。」）
   */
  function parseInlineDefinition(text, contextEl) {
    INLINE_DEFINITION_REGEX.lastIndex = 0;
    let match;
    while ((match = INLINE_DEFINITION_REGEX.exec(text)) !== null) {
      const definedWord = match[1].replace(/[\s　]+/g, '');
      if (definedWord) {
        // 括弧の直前にある被定義語（正式名称）を抽出
        let formalName = '';
        const textBefore = text.substring(0, match.index);
        const formalMatch = textBefore.match(/([一-龠ぁ-んァ-ヶa-zA-Z0-9ー]+)\s*$/);
        if (formalMatch) {
          formalName = formalMatch[1].trim();
        }

        addDefinition(definedWord, {
          source: getSourceClauseNumber(contextEl),
          element: contextEl,
          pattern: 1,
          formalName: formalName
        });
      }
    }
  }

  /**
   * パターン2：明示定義型定義の抽出（例: 「...とは、...をいう。」）
   */
  function parseClauseDefinition(text, contextEl) {
    // 引用符あり
    CLAUSE_DEFINITION_REGEX.lastIndex = 0;
    let match;
    while ((match = CLAUSE_DEFINITION_REGEX.exec(text)) !== null) {
      const definedWord = match[1].replace(/[\s　]+/g, '');
      if (definedWord) {
        addDefinition(definedWord, {
          source: getSourceClauseNumber(contextEl),
          element: contextEl,
          pattern: 2
        });
      }
    }

    // 引用符なし
    CLAUSE_DEFINITION_NO_QUOTES_REGEX.lastIndex = 0;
    while ((match = CLAUSE_DEFINITION_NO_QUOTES_REGEX.exec(text)) !== null) {
      const definedWord = match[1].replace(/[\s　]+/g, '');
      if (definedWord) {
        addDefinition(definedWord, {
          source: getSourceClauseNumber(contextEl),
          element: contextEl,
          pattern: 2
        });
      }
    }
  }

  /**
   * パターン3：号・箇条書き定義型定義の抽出（例: 「(1) 空家等 ... をいう。」）
   */
  function parseItemListDefinition(text, contextEl) {
    ITEM_LIST_DEFINITION_REGEX.lastIndex = 0;
    let match;
    while ((match = ITEM_LIST_DEFINITION_REGEX.exec(text)) !== null) {
      const definedWord = match[1].replace(/[\s　]+/g, '');
      if (definedWord) {
        addDefinition(definedWord, {
          source: getSourceClauseNumber(contextEl),
          element: contextEl,
          pattern: 3
        });
      }
    }
  }

  /**
   * パターン3b：号・箇条書き定義型（スペースなし・span分割型フォールバック）
   */
  function parseFragmentedSpanDefinition(el, contextEl) {
    const getLeafTexts = (element) => {
      const leaves = [];
      const walk = (node) => {
        if (node.nodeType === 3) { // TEXT_NODE
          const val = node.nodeValue || '';
          const t = val.trim();
          if (t) leaves.push({ text: t, node: node });
        } else if (node.nodeType === 1) { // ELEMENT_NODE
          if (node.classList && node.classList.toString().includes('egov-')) {
            return;
          }
          if (node.childNodes.length === 0) {
            const t = node.textContent.trim();
            if (t) leaves.push({ text: t, node: node });
          } else {
            for (let child of node.childNodes) {
              walk(child);
            }
          }
        }
      };
      walk(element);
      return leaves;
    };

    const leaves = getLeafTexts(el);
    if (leaves.length >= 2) {
      const itemNumberRegex = /^[\(（]?[0-9\uff10-\uff19a-zA-Z\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf]+[\)）]?$/;
      if (itemNumberRegex.test(leaves[0].text)) {
        const rawWord = leaves[1].text;
        
        // もし定義語候補のテキストの中にスペースが含まれている場合、
        // 最初のスペースの手前までを定義語とし、残りを説明文とする
        let definedWord = rawWord;
        let remainingFromWord = '';
        const spaceMatch = rawWord.match(/[\s　]+/);
        if (spaceMatch) {
          const idx = spaceMatch.index;
          definedWord = rawWord.substring(0, idx);
          remainingFromWord = rawWord.substring(idx + spaceMatch[0].length);
        }
        
        const remainingText = remainingFromWord + leaves.slice(2).map(l => l.text).join('');
        
        if (definedWord && definedWord.length > 1 && definedWord.length < 20 && 
            !definedWord.match(/[\(\)（）「」『』、。・]/) && 
            !definedWord.match(/[\s　]/) && 
            remainingText.match(/をい(?:う|い)/)) {
          addDefinition(definedWord, {
            source: getSourceClauseNumber(contextEl),
            element: contextEl,
            pattern: 3
          });
        }
      }
    }
  }

  /**
   * 対象要素が属する条・項・号の名称を組み立てるヘルパー関数
   * @param {HTMLElement} element - 探索対象のDOM要素
   * @returns {string} 出典を示す条・項・号のテキスト
   */
  function getSourceClauseNumber(element) {
    if (!element) return '';
    
    // パターンB (d1-law) のID座標デコード
    const d1LawMatch = (element.id || '').match(/h:[^:]+:::\d+:([0-9.-]+):/);
    const parentWithD1Law = !d1LawMatch && ext.deepClosest(element, '[id^="h:"]');
    const activeId = d1LawMatch ? element.id : (parentWithD1Law ? parentWithD1Law.id : '');
    
    if (activeId && activeId.startsWith('h:')) {
      const match = activeId.match(/(h:[^:]+:::)\d+:([0-9.-]+):/);
      if (match) {
        const prefix = match[1];
        const coords = match[2].split('-');
        
        const decodePart = (part, suffix) => {
          if (!part) return '';
          const dots = part.split('.');
          const main = parseInt(dots[0], 10);
          const sub = dots[1] ? parseInt(dots[1], 10) : 0;
          if (!main || isNaN(main)) return '';
          
          const mainStr = ext.toFullWidthArabic(main);
          const subStr = sub ? 'の' + ext.toFullWidthArabic(sub) : '';
          
          if (suffix === '条') {
            return '第' + mainStr + suffix + subStr;
          } else {
            return '第' + mainStr + subStr + suffix;
          }
        };
        
        const parts = [];
        const article = decodePart(coords[0], '条');
        if (article) parts.push(article);
        
        const paragraph = decodePart(coords[1], '項');
        // パターンB (d1-law) の場合も第2項以降の存在チェックを行う
        if (paragraph) {
          if (paragraph === '第１項') {
            // 同一の条の中に「第2項」が存在するか確認
            const container = ext.getLawBody();
            let hasSecondParagraph = false;
            if (container) {
              const allLines = ext.deepQuerySelectorAll(container, `div[id^="${prefix}"]`);
              const secParaPrefix = `${prefix}${coords[0]}-2`;
              
              for (const line of allLines) {
                if (line.id && line.id.startsWith(secParaPrefix)) {
                  hasSecondParagraph = true;
                  break;
                }
              }
            }
            if (hasSecondParagraph) {
              parts.push(paragraph);
            }
          } else {
            parts.push(paragraph);
          }
        }
        
        const item = decodePart(coords[2], '号');
        if (item) parts.push(item);
        
        return parts.join('');
      }
    }

    // パターンA (g-reiki) のスキャントラバース
    const container = ext.getLawBody(element);
    if (!container) return '';

    // フラットな出現順で要素リストを取得し、兄弟のネストによる途切れを回避
    const allLines = Array.from(ext.deepQuerySelectorAll(container, 'div[id^="l"], div[id^="h:"]'));
    const targetBlock = element.closest('div[id^="l"], div[id^="h:hL"]') || element;
    const targetIdx = allLines.indexOf(targetBlock);
    
    let articleText = '';
    let paragraphText = '';
    let itemText = '';
    
    // 最初の要素（定義語がある要素自体）のテキストで「号」が取れるかチェック
    const initialText = targetBlock.textContent.trim();
    const selfItemMatch = initialText.match(/^([\(（][0-9a-zA-Z\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf]+[\)）]|[一二三四五六七八九十百]+)[　\s]/);
    if (selfItemMatch && !selfItemMatch[1].startsWith('第')) {
      const numRaw = selfItemMatch[1].replace(/[\(\)（）]/g, '').trim();
      itemText = '第' + ext.toFullWidthArabic(numRaw) + '号';
    }
    
    const startIdx = targetIdx !== -1 ? targetIdx : allLines.length - 1;
    const scanParts = { article: articleText, paragraph: paragraphText, item: itemText };

    // 1行のテキストから「条」「項」「号」を判別してマージする内部ヘルパー
    function scanClauseParts(text, parts, isTargetEl) {
      if (!parts.article) {
        // 先頭カッコ書きCaption考慮、全角半角アラビア数字・漢数字サポート、行頭/見出しカッコ直後限定
        const artMatch = text.match(/^\s*(?:[（\(].*?[）\)]\s*)?(第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条(?:の[0-9\uff10-\uff19一二三四五六七八九十百]+)*)/);
        if (artMatch) {
          parts.article = ext.toFullWidthArabic(artMatch[1]);
        }
      }
      if (!parts.paragraph) {
        const paraMatch = text.match(/^([二三四五六七八九十百]|[0-9\uff10-\uff19]+)[　\s]/);
        if (paraMatch) {
          parts.paragraph = '第' + ext.toFullWidthArabic(paraMatch[1].trim()) + '項';
        }
      }
      if (!parts.item && !isTargetEl) {
        const itemMatch = text.match(/^([\(（][0-9a-zA-Z\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf]+[\)）]|[一二三四五六七八九十百]+)[　\s]/);
        if (itemMatch && !itemMatch[1].startsWith('第') && !itemMatch[1].startsWith('条')) {
          const numRaw = itemMatch[1].replace(/[\(\)（）]/g, '').trim();
          parts.item = '第' + ext.toFullWidthArabic(numRaw) + '号';
        }
      }
    }
    
    if (targetIdx === -1) {
      // フォールバック：allLinesに見つからない場合、DOMツリーを物理的に上方に兄弟要素に沿ってトラバースする
      let curr = targetBlock;
      while (curr) {
        // 自身、または自身の一番最初の子孫行要素を取得 (g-reikiのIDなし親div構造への対策)
        const lineEl = (curr.id && (curr.id.startsWith('l') || curr.id.startsWith('h:'))) ? curr : curr.querySelector('div[id^="l"], div[id^="h:"]');
        if (lineEl) {
          const text = lineEl.textContent.trim();
          scanClauseParts(text, scanParts, lineEl === targetBlock);
          if (scanParts.article) {
            break;
          }
        }
        
        // 前の兄弟要素へ。なければ親の前の兄弟要素へ
        if (curr.previousElementSibling) {
          curr = curr.previousElementSibling;
        } else if (curr.parentElement) {
          curr = curr.parentElement.previousElementSibling;
        } else {
          curr = null;
        }
      }
    } else {
      // 従来通りのインデックススキャン
      for (let i = targetIdx; i >= 0; i--) {
        const line = allLines[i];
        const text = line.textContent.trim();
        scanClauseParts(text, scanParts, i === targetIdx);
        if (scanParts.article) {
          break;
        }
      }
    }

    articleText = scanParts.article;
    paragraphText = scanParts.paragraph;
    itemText = scanParts.item;
    
    // 項の補完判定（条が見つかり、項が空＝第1項にいる場合）
    if (articleText && !paragraphText) {
      // 同一の条の中に「第2項」以降が存在するかどうかを確認
      let hasSecondParagraph = false;
      const artIdx = allLines.findIndex((line, index) => {
        if (index > startIdx) return false;
        const lineText = line.textContent.trim();
        const m = lineText.match(/(?:^|[（\(].*?[）\)]\s*)(第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条)/);
        return m && ext.toFullWidthArabic(m[1]) === articleText;
      });
      
      if (artIdx !== -1) {
        for (let j = artIdx + 1; j < allLines.length; j++) {
          const checkText = allLines[j].textContent.trim();
          // 次の条に到達したら終了 (カッコ書き見出し考慮)
          if (checkText.match(/(?:^|[（\(].*?[）\)]\s*)第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条/)) {
            break;
          }
          // 第2項のパターン（全角・半角・漢数字の 2）
          if (checkText.match(/^([２2二]|[0-9\uff10-\uff19]+)[　\s]/)) {
            hasSecondParagraph = true;
            break;
          }
        }
      }
      
      if (hasSecondParagraph) {
        paragraphText = '第１項';
      }
    }
    
    return articleText + paragraphText + itemText;
  }

  /**
   * 条例Webアーカイブデータベースの本文から定義語および定義文・出典番号を抽出し、メモリ上に保持する関数（非同期チャンク分割版）
   * @returns {Promise<void>}
   */
  ext.extractDefinitionsAsync = async function(targetContainer = null) {
    if (!targetContainer) {
      ext.definitionMap.clear();
    }
 
    const container = targetContainer || ext.getLawBody();
    if (!container) return;
 
    let elements = ext.deepQuerySelectorAll(container, ext.LAW_LINE_SELECTOR);
    if (!elements || elements.length === 0) {
      elements = Array.from(container.children).length > 0 ? Array.from(container.children) : [container];
    }
    let isBodyStarted = false;
    let isSupplProvisionReached = false;
    
    await ext.runTaskInChunksPromise('definitionExtract', elements, (el) => {
      if (isSupplProvisionReached) return;

      const text = el.textContent;
      if (!text) return;
      
      const trimmedText = text.trim();
      
      // 本則の開始（第〇条）を検知した後にのみ、附則による早期打ち切りを有効にする
      // ※見出しカッコ（例: (手数料の徴収)第一条 ）が前置されている場合にも対応
      if (!isBodyStarted && /^(?:[\(（].+?[\)）])?\s*第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条/.test(trimmedText)) {
        isBodyStarted = true;
      }
      
      // 「附則」または「付則」の開始要素に遭遇した場合、本則の終了とみなし、それ以降の定義語抽出を打ち切る
      if (isBodyStarted && /^(?:附|付)[　\s]*則/.test(trimmedText)) {
        isSupplProvisionReached = true;
        return;
      }
      
      const contextEl = el.closest(ext.LAW_LINE_SELECTOR) || el;
      
      // パターン1：インライン略称型
      parseInlineDefinition(text, contextEl);
 
      // パターン2＆2b：明示定義型＆引用符なし明示型
      parseClauseDefinition(text, contextEl);
 
      // パターン3：号・箇条書き定義型
      parseItemListDefinition(text, contextEl);
 
      // パターン3b：号・箇条書き定義型（スペースなし・span分割型へのフォールバック）
      parseFragmentedSpanDefinition(el, contextEl);
    }, 200);
 
    // タスクが途中でキャンセルされていた場合は、中途半端なキャッシュデータを残さないようにクリアする
    const task = ext.activeTasks['definitionExtract'];
    if (task && task.cancelled) {
      ext.definitionMap.clear();
    }
  };

  /**
   * 抽出された定義語を安全にハイライト処理する関数（非同期チャンク分割版）
   * @param {HTMLElement|null} [targetContainer=null] - 適用対象のDOMコンテナ
   */
  ext.enableDefinitionHighlighting = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('definitionHighlight');
    }
    ext.updateStatusBadge(ext.definitionMap.size);
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
    if (ext.definitionMap.size === 0) {
      return;
    }

    const allTerms = Array.from(ext.definitionMap.keys());
    const globalTermsEscaped = allTerms
      .sort((a, b) => b.length - a.length)
      .map(term => term.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'));
    const globalRegex = new RegExp(`(${globalTermsEscaped.join('|')})`);

    const container = targetContainer || ext.getLawBody() || document.body;
    const excludedSelectors = [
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
      'div[id^="h:hL10:::"]',
      '.material-icons',
      '[class*="material-icons"]',
      '.notranslate'
    ].join(', ');

    const blocks = ext.collectLeafBlocks(container, {
      excludedSelector: excludedSelectors,
      isPartialTarget: !!targetContainer
    });

    // URLのパラメータから検索用キーワードを安全にパース
    const urlParams = new URLSearchParams(window.location.search);
    const rawKeyword = urlParams.get('keyword') || urlParams.get('query') || '';
    const queryWords = rawKeyword ? rawKeyword.split(/[　\s]+/).filter(Boolean) : [];

    const unwrapQuerySpans = (container) => {
      const querySpans = container.querySelectorAll('span.query');
      querySpans.forEach(span => {
        const parent = span.parentNode;
        if (!parent) return;
        const textNode = document.createTextNode(span.textContent);
        parent.replaceChild(textNode, span);
      });
      container.normalize();
    };

    const reHighlightKeywords = (container, keywords) => {
      if (!keywords || keywords.length === 0) return;
      keywords.forEach(keyword => {
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
        const textNodes = [];
        let node;
        while (node = walker.nextNode()) {
          if (node.parentNode && node.parentNode.tagName === 'SPAN' && node.parentNode.classList.contains('query')) {
            continue;
          }
          const parentTagName = (node.parentNode.tagName || '').toLowerCase();
          if (parentTagName === 'script' || parentTagName === 'style' || parentTagName === 'textarea') {
            continue;
          }
          textNodes.push(node);
        }

        textNodes.forEach(node => {
          const text = node.nodeValue;
          if (!text || !text.includes(keyword)) return;
          const parent = node.parentNode;
          if (!parent) return;

          const frag = document.createDocumentFragment();
          let lastIndex = 0;
          let index = text.indexOf(keyword);

          while (index !== -1) {
            if (index > lastIndex) {
              frag.appendChild(document.createTextNode(text.substring(lastIndex, index)));
            }

            const span = document.createElement('span');
            span.className = 'query';
            span.appendChild(document.createTextNode(keyword));
            frag.appendChild(span);

            lastIndex = index + keyword.length;
            index = text.indexOf(keyword, lastIndex);
          }

          if (lastIndex < text.length) {
            frag.appendChild(document.createTextNode(text.substring(lastIndex)));
          }

          parent.replaceChild(frag, node);
        });
      });
    };

    const processHighlight = (block) => {
      if (!globalRegex.test(block.textContent)) {
        return;
      }

      if (ext.saveOriginalHTML) {
        ext.saveOriginalHTML(block);
      }

      // span.query の平坦化
      unwrapQuerySpans(block);

      const activeTerms = [];
      ext.definitionMap.forEach((def, term) => {
        if (def.pattern === 1 && (def.element || def.elements)) {
          const elements = def.elements && def.elements.length > 0 ? def.elements : [def.element];
          const isAtOrAfter = elements.some(el => {
            return el === block || (el.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING);
          });
          if (isAtOrAfter) {
            activeTerms.push(term);
          }
        } else {
          activeTerms.push(term);
        }
      });

      if (activeTerms.length === 0) return;

      const escapedTerms = activeTerms
        .sort((a, b) => b.length - a.length)
        .map(term => term.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'));
      
      const regex = new RegExp(`(${escapedTerms.join('|')})`, 'g');

      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
      const nodes = [];
      while (walker.nextNode()) {
        nodes.push(walker.currentNode);
      }

      nodes.forEach(node => {
        if (!node.parentNode) return;
        
        if (node.parentNode.classList && node.parentNode.classList.contains('egov-definition-word')) {
          return;
        }
        
        // アイコンフォントやコード要素はスキップ
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return;
        }

        const parentTagName = (node.parentNode.tagName || '').toLowerCase();
        if (parentTagName === 'script' || parentTagName === 'style' || parentTagName === 'textarea') {
          return;
        }

        const text = node.nodeValue;
        if (!text) return;

        regex.lastIndex = 0;
        if (!regex.test(text)) return;

        regex.lastIndex = 0;
        const frag = document.createDocumentFragment();
        let lastIndex = 0;
        let match;
        let hasRealHighlight = false;

        while ((match = regex.exec(text)) !== null) {
          const matchIndex = match.index;
          const matchedText = match[1];

          const prevChar = text[matchIndex - 1];
          const textBefore = text.substring(0, matchIndex);

          const isKanji = (char) => char && /\p{Script=Han}/u.test(char);
          const isKatakana = (char) => char && /[\p{Script=Katakana}ー]/u.test(char);

          const allowedPrefixRegex = /(当該|同|本|各|前|新|旧|元|全|現|同一|同等|同種|共同|連帯|根|第三|代表|社外|他)$/;
          const allowedSuffixRegex = /^(等|及び|若しくは|又は|並びに|第|条|対策|対応|活用|管理|整備|設計|設置|関係|行政|支援|推進)/;

          // matchIndex + matchedText.length の安全な参照
          const nextChar = text[matchIndex + matchedText.length];
          const textAfter = text.substring(matchIndex + matchedText.length);

          // 許可された接尾辞が「名詞系」であるか判定する正規表現
          const nounSuffixRegex = /^(対策|対応|活用|管理|整備|設計|設置|関係|行政|支援|推進)/;

          // 許可された接尾辞（名詞系）の後ろに漢字がさらに2文字以上続くかチェック
          let isFollowedByLongKanji = false;
          if (isKanji(nextChar)) {
            const suffixMatch = textAfter.match(nounSuffixRegex);
            if (suffixMatch) {
              const matchedSuffix = suffixMatch[0];
              // 接尾辞が名詞系の場合のみ、その後の漢字連続数をカウント
              const remainingText = textAfter.substring(matchedSuffix.length);
              let kanjiCount = 0;
              for (let i = 0; i < remainingText.length; i++) {
                if (isKanji(remainingText[i])) {
                  kanjiCount++;
                } else {
                  break;
                }
              }
              // 漢字がさらに2文字以上続く場合は、より大きな複合名詞の一部とみなして除外
              if (kanjiCount >= 2) {
                isFollowedByLongKanji = true;
              }
            }
          }

          // 1文字定義語（法、令など）のための特別安全判定
          let isSingleCharFalsePositive = false;
          if (matchedText.length === 1) {
            // 直前が漢字なら無条件で除外（方法、工法、命令、司法、加法などへの誤爆防止）
            if (isKanji(prevChar)) {
              isSingleCharFalsePositive = true;
            }
            // 直後が漢字の場合、助詞・接続詞・条文番号境界（等、及び、若しくは、又は、並びに、第、条）以外は除外（法人、法律、法案などへの誤爆防止）
            else if (isKanji(nextChar) && !/^(等|及び|若しくは|又は|並びに|第|条)/.test(textAfter)) {
              isSingleCharFalsePositive = true;
            }
          }

          const isFalsePositive = 
            isSingleCharFalsePositive ||
            isFollowedByLongKanji ||
            (isKatakana(nextChar) || isKatakana(prevChar)) ||
            (isKanji(prevChar) && !allowedPrefixRegex.test(textBefore)) ||
            (isKanji(nextChar) && !allowedSuffixRegex.test(textAfter));

          if (isFalsePositive) {
            frag.appendChild(document.createTextNode(text.substring(lastIndex, regex.lastIndex)));
          } else {
            if (matchIndex > lastIndex) {
              frag.appendChild(document.createTextNode(text.substring(lastIndex, matchIndex)));
            }

            const span = document.createElement('span');
            span.className = 'egov-definition-word';
            span.textContent = matchedText;
            span.dataset.word = matchedText;
            frag.appendChild(span);
            hasRealHighlight = true;
          }

          lastIndex = regex.lastIndex;
        }

        if (hasRealHighlight) {
          if (lastIndex < text.length) {
            frag.appendChild(document.createTextNode(text.substring(lastIndex)));
          }
          node.parentNode.replaceChild(frag, node);
        }
      });

      // 定義語ハイライト完了後に、元の検索キーワードを再適用（黄色ハイライト）
      reHighlightKeywords(block, queryWords);
    };

    if (targetContainer) {
      blocks.forEach(processHighlight);
      setupDefinitionTooltipEvents();
    } else {
      ext.runTaskInChunks('definitionHighlight', blocks, processHighlight, 100, (state) => {
        if (state.cancelled) return;
        setupDefinitionTooltipEvents();
      });
    }
  };

  ext.disableDefinitionHighlighting = function() {
    ext.cancelTask('definitionHighlight');
    if (ext.restoreAllOriginalHTML) {
      ext.restoreAllOriginalHTML();
    }
    // 遅延表示タイマーが走っている可能性があるため、cancel経由で確実に停止させる
    if (ext.definitionHoverIntent) ext.definitionHoverIntent.cancel();
    else ext.hidePopup(ext.definitionTooltipEl);
    ext.updateStatusBadge(0);
    document.body.classList.remove('egov-ext-sidebar-open');
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
  };

  /**
   * 定義語ポップアップのクラス名（共通基底 + 定義語用モディファイア + 旧クラス名）
   * @type {string}
   */
  const DEFINITION_POPUP_CLASS = 'egov-ext-popup egov-ext-popup--definition egov-ext-definition-tooltip';

  /**
   * 定義語のホバー辞書の中身を構築して表示する
   * @param {HTMLElement} target - ホバーされた定義語のspan要素
   */
  function showDefinitionFor(target) {
    const word = target.dataset.word;
    const def = ext.definitionMap.get(word);
    if (!def || !def.element) return;

    ext.definitionTooltipEl = ext.ensurePopupEl(ext.definitionTooltipEl, DEFINITION_POPUP_CLASS);

    // 同じ定義語を表示中なら再構築しない（連続ホバー時のちらつきと無駄な再描画を防ぐ）
    if (ext.definitionTooltipEl.dataset.activeKey === word && ext.definitionTooltipEl.classList.contains('visible')) {
      return;
    }
    ext.definitionTooltipEl.dataset.activeKey = word;

    // ヘッダーには定義の出典（第○条第○項など）を表示する
    const header = document.createElement('div');
    header.className = 'egov-ext-definition-tooltip-header';
    let headerText = def.source || '定義語';
    if (def.formalName && def.formalName !== word) {
      headerText = `${def.formalName} （${def.source || '定義'}）`;
    }
    header.textContent = headerText;

    const body = document.createElement('div');
    body.className = 'egov-ext-definition-tooltip-body';

    const clone = def.element.cloneNode(true);

    // 共通成形関数で定義ポップアップDOMをインライン化・クリーンアップ
    ext.formatInlinePreview(clone);

    body.appendChild(clone);
    ext.setPopupContent(ext.definitionTooltipEl, header, body);

    // 横書き表記への変換は本文と表示を揃えるためポップアップ内にも適用する
    if (ext.settings.horizontal && ext.applyHorizontalConversion) {
      ext.applyHorizontalConversion(ext.definitionTooltipEl);
    }

    ext.positionPopup(ext.definitionTooltipEl, target.getBoundingClientRect());
    ext.showPopup(ext.definitionTooltipEl);
  }

  /**
   * 定義ホバーのイベント登録及び表示位置制御
   */
  function setupDefinitionTooltipEvents() {
    if (!ext.settings || !ext.settings.global || !ext.settings.definition) return;

    ext.definitionTooltipEl = ext.ensurePopupEl(ext.definitionTooltipEl, DEFINITION_POPUP_CLASS);

    if (ext.definitionTooltipEventsAdded) return;

    const hoverIntent = ext.createHoverIntent({
      getEl: () => ext.definitionTooltipEl,
      onShow: showDefinitionFor
    });
    ext.definitionHoverIntent = hoverIntent;

    document.body.addEventListener('mouseover', (e) => {
      if (!ext.settings.global || !ext.settings.definition) return;

      const target = ext.getComposedTarget(e, '.egov-definition-word');
      if (target) {
        hoverIntent.enter(target);
        return;
      }

      // ポップアップ本体に入った場合は表示を維持する（スクロール・テキスト選択のため）
      if (ext.definitionTooltipEl && ext.getComposedTarget(e, '.egov-ext-popup--definition')) {
        hoverIntent.hold();
      }
    });

    document.body.addEventListener('mouseout', (e) => {
      if (!ext.definitionTooltipEl) return;

      const related = e.relatedTarget;
      if (!related) {
        hoverIntent.leave();
        return;
      }

      const toWord = related.closest ? related.closest('.egov-definition-word') : null;
      const toTooltip = (related === ext.definitionTooltipEl) ||
                        (ext.definitionTooltipEl.contains && ext.definitionTooltipEl.contains(related));

      if (!toWord && !toTooltip) {
        hoverIntent.leave();
      }
    });

    ext.definitionTooltipEventsAdded = true;
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
  }

  /**
   * 定義語一覧サイドパネルとフローティングボタンの構築および同期更新
   */
  ext.updateDefinitionSidebar = function() {
    let btn = document.querySelector('.egov-ext-definition-sidebar-btn');
    let sidebar = document.querySelector('.egov-ext-definition-sidebar');

    const isEnabled = ext.settings.global && ext.settings.definition && ext.definitionMap && ext.definitionMap.size > 0;

    if (!isEnabled) {
      if (btn) btn.style.display = 'none';
      if (sidebar) sidebar.classList.remove('open');
      return;
    }

    // フローティングボタンの生成・更新
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'egov-ext-definition-sidebar-btn';
      btn.title = '定義語一覧を開く';
      btn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
          <circle cx="12" cy="10" r="3" />
        </svg>
        <span class="badge-count">0</span>
      `;
      btn.addEventListener('click', () => {
        if (sidebar) {
          const isOpen = sidebar.classList.toggle('open');
          document.body.classList.toggle('egov-ext-sidebar-open', isOpen);
        }
      });
      document.body.appendChild(btn);
    }
    btn.style.display = 'flex';
    
    const countBadge = btn.querySelector('.badge-count');
    if (countBadge) {
      countBadge.textContent = ext.definitionMap.size;
    }

    // サイドパネルの生成
    if (!sidebar) {
      sidebar = document.createElement('div');
      sidebar.className = 'egov-ext-definition-sidebar';
      sidebar.innerHTML = `
        <div class="egov-ext-definition-sidebar-header">
          <h3>定義語一覧 (<span class="sidebar-total-count">0</span>)</h3>
          <button class="egov-ext-definition-sidebar-close-btn" title="閉じる">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <div class="egov-ext-definition-sidebar-body"></div>
      `;
      
      const closeBtn = sidebar.querySelector('.egov-ext-definition-sidebar-close-btn');
      if (closeBtn) {
        closeBtn.addEventListener('click', () => {
          sidebar.classList.remove('open');
          document.body.classList.remove('egov-ext-sidebar-open');
        });
      }
      document.body.appendChild(sidebar);
    }

    const totalBadge = sidebar.querySelector('.sidebar-total-count');
    if (totalBadge) {
      totalBadge.textContent = ext.definitionMap.size;
    }

    const body = sidebar.querySelector('.egov-ext-definition-sidebar-body');
    if (body) {
      body.innerHTML = '';
      
      const container = ext.getLawBody();
      const allLines = container ? Array.from(ext.deepQuerySelectorAll(container, 'div[id^="l"], div[id^="h:"]')) : [];
      const lineIndexMap = new Map();
      allLines.forEach((el, i) => lineIndexMap.set(el, i));

      const sortedKeys = Array.from(ext.definitionMap.keys()).sort((a, b) => {
        const defA = ext.definitionMap.get(a);
        const defB = ext.definitionMap.get(b);
        if (!defA || !defA.element) return 1;
        if (!defB || !defB.element) return -1;
        const idxA = lineIndexMap.has(defA.element) ? lineIndexMap.get(defA.element) : -1;
        const idxB = lineIndexMap.has(defB.element) ? lineIndexMap.get(defB.element) : -1;
        if (idxA === -1) return 1;
        if (idxB === -1) return -1;
        return idxA - idxB;
      });
      
      sortedKeys.forEach(word => {
        const def = ext.definitionMap.get(word);
        if (!def || !def.element) return;
        
        const item = document.createElement('details');
        item.className = 'egov-ext-sidebar-item';
        
        const summary = document.createElement('summary');
        
        const left = document.createElement('div');
        left.className = 'egov-ext-sidebar-summary-left';
        if (def.formalName && def.formalName !== word) {
          left.textContent = `${word} (${def.formalName})`;
        } else {
          left.textContent = word;
        }
        
        const right = document.createElement('div');
        right.className = 'egov-ext-sidebar-summary-right';
        
        if (def.source) {
          const sourceBadge = document.createElement('span');
          sourceBadge.className = 'egov-ext-sidebar-source-badge';
          sourceBadge.textContent = def.source;
          right.appendChild(sourceBadge);
        }
        
        const gotoBtn = document.createElement('button');
        gotoBtn.className = 'egov-ext-sidebar-goto-btn';
        gotoBtn.title = '本文へスクロール';
        gotoBtn.innerHTML = `
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="15 3 21 3 21 9"></polyline>
            <polyline points="9 21 3 21 3 15"></polyline>
            <line x1="21" y1="3" x2="14" y2="10"></line>
            <line x1="3" y1="21" x2="10" y2="14"></line>
          </svg>
        `;
        
        gotoBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          
          if (def.element) {
            def.element.scrollIntoView({ behavior: 'smooth', block: 'center' });
            
            const flashTarget = def.element;
            flashTarget.classList.remove('egov-ext-highlight-flash');
            void flashTarget.offsetWidth;
            flashTarget.classList.add('egov-ext-highlight-flash');
            
            setTimeout(() => {
              flashTarget.classList.remove('egov-ext-highlight-flash');
            }, 2100);
          }
        });
        
        right.appendChild(gotoBtn);
        summary.appendChild(left);
        summary.appendChild(right);
        item.appendChild(summary);
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'egov-ext-sidebar-content';
        
        const clone = def.element.cloneNode(true);
        ext.formatInlinePreview(clone);
        contentDiv.appendChild(clone);
        
        item.appendChild(contentDiv);
        body.appendChild(item);
      });
    }
  };

})(window.egovExt);
