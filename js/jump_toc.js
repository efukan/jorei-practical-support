/**
 * js/jump_toc.js
 * 
 * 【役割】
 * 条例Webアーカイブ詳細画面における「クイック条文ジャンプ」と「スマート目次（TOC）」、
 * および「左サイドバーのメタ情報折りたたみ」を提供するモジュール。
 * 
 * 1. 本文から章・節・条・附則を解析し、ジャンプマップおよび目次ツリーを構築
 * 2. グローバルヘッダー内にクイック条文ジャンプバー（常設型）をマウント
 * 3. 左サイドバー（.column.is-2.meta）のメタ情報を折りたたみ、その下にスマート目次を常時表示
 * 4. スクロール追従（Scrollspy）による現在閲覧中条文の目次ハイライト
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  'use strict';

  // 状態管理
  ext.jumpState = {
    articles: [],          // 条文リスト [{ key, num, branch, title, element }]
    articleMap: new Map(), // key => item (条文, 附則, 別表, 様式)
    tocItems: [],          // 目次アイテムリスト（章・節・本則条文）
    supplements: [],       // 附則アイテムリスト [{ key, title, element }]
    tables: [],            // 別表アイテムリスト [{ key, title, element }]
    forms: [],             // 様式アイテムリスト [{ key, title, element }]
    currentKey: null,      // 現在表示中の条文キー
    scrollObserver: null,  // スクロール監視用 IntersectionObserver
    mounted: false
  };

  /**
   * 先頭のアイコン文字列（file_download等）や空白・記号を削ぎ落とす
   * @param {string} raw 
   * @returns {string}
   */
  function cleanLeadingIconsAndDecorations(raw) {
    if (!raw) return '';
    return raw
      .replace(/^(?:file_download|download|attachment|print|[○●◎・※＊\s\u3000])+/g, '')
      .trim();
  }

  /**
   * 漢数字または全角数字を含む条番号文字列を正規化キーに変換する
   * 例: '1' -> '1', '１２' -> '12', '十二' -> '12', '第12条の2' -> '12-2', '12_2' -> '12-2'
   * 附則・別表・様式のエイリアスもサポート:
   * '附則' -> 'suppl', '別表1' -> 'table-1', '様式第1号' -> 'form-1'
   * @param {string} raw
   * @returns {string|null}
   */
  ext.normalizeArticleKey = ext.normalizeArticleKey || function(raw) {
    if (!raw) return null;
    let s = String(raw).trim();

    // 附則のエイリアス
    if (/^(?:附則|附[　\s]*則|ふそく|suppl)$/i.test(s)) {
      return 'suppl';
    }
    const supplMatch = s.match(/^(?:附則|附[　\s]*則|suppl)[-_]?([0-9０-９一二三四五六七八九十]+)$/i);
    if (supplMatch) {
      const num = ext.normalizeArticleKey(supplMatch[1]);
      return 'suppl-' + num;
    }

    // 別表のエイリアス
    if (/^(?:別表|べっぴょう)$/i.test(s)) {
      return 'table-1';
    }
    const tableMatch = s.match(/^(?:別表|table)[-_]?(?:第)?([0-9０-９一二三四五六七八九十]+(?:[-_の][0-9０-９一二三四五六七八九十]+)?)$/i);
    if (tableMatch) {
      const num = ext.normalizeArticleKey(tableMatch[1]);
      return 'table-' + num;
    }

    // 様式のエイリアス
    if (/^(?:様式|ようしき)$/i.test(s)) {
      return 'form-1';
    }
    const formMatch = s.match(/^(?:様式(?:第)?([0-9０-９一二三四五六七八九十]+)(?:号)?|第([0-9０-９一二三四五六七八九十]+)号?様式|form[-_]?([0-9０-９一二三四五六七八九十]+))$/i);
    if (formMatch) {
      const rawNum = formMatch[1] || formMatch[2] || formMatch[3];
      const num = ext.normalizeArticleKey(rawNum);
      return 'form-' + num;
    }

    // '第' の除去
    s = s.replace(/^第/, '');

    // 全角数字・英数記号の半角化
    s = s.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    s = s.replace(/[ー−―_]/g, '-');

    // 「条の」「条」「の」の統一
    s = s.replace(/条の/g, '-').replace(/条/g, '').replace(/の/g, '-');

    // 漢数字の変換（例: '十二' -> '12', '百二十三' -> '123'）
    const parts = s.split('-');
    const converted = parts.map(p => {
      p = p.trim();
      if (/^[〇一二三四五六七八九十百千万]+$/.test(p)) {
        return ext.kanjiToArabic ? ext.kanjiToArabic(p) : p;
      }
      return p;
    });
    s = converted.join('-');

    // 数字とハイフンのみを取り出す
    const m = s.match(/^(\d+(?:-\d+)*)/);
    if (m) {
      return m[1];
    }
    return null;
  };

  /**
   * 入れ子の親子要素による見出しの重複検出を打ち消す。
   *
   * 条例DBは1行を div > div[id^="l"] > div > p と入れ子で包むため、同じ見出しテキストが
   * 複数の祖先要素から繰り返し検出される（附則・別表が3〜4件ずつ並ぶ原因）。
   * 文書順では祖先が先に現れるので、採用した要素の子孫のうち
   * **テキストが完全に一致するもの**だけを処理済みとして伏せる。
   * テキストが異なる要素には触れないため、別物の見出しを取りこぼすことはない。
   *
   * @param {HTMLElement} el 採用した見出し要素
   * @param {string} text 採用した見出しのテキスト（trim済み）
   * @param {Array<HTMLElement>} lines 走査対象の要素配列（文書順）
   * @param {number} startIndex el の位置
   * @param {Set<HTMLElement>} seenElements 処理済み要素の集合
   */
  function suppressNestedDuplicates(el, text, lines, startIndex, seenElements) {
    for (let k = startIndex + 1; k < lines.length; k++) {
      const other = lines[k];
      if (!el.contains(other)) break; // 子孫の範囲を抜けたら終了（文書順のため連続している）
      const otherText = other.textContent ? other.textContent.trim() : '';
      if (otherText === text) seenElements.add(other);
    }
  }

  /**
   * 例規冒頭の「目次」ブロックに並ぶ目次項目行かどうかを判定する。
   *
   * 目次項目は「第1章　総則(第1条・第2条)」のように章見出しへ条範囲が付く形、
   * または単独の「附則」「付則」「本則」で構成される。本則の実体（条範囲を伴わない
   * 章見出しや条文本体）に到達したら false を返し、目次ブロックを終了させる。
   *
   * @param {string} text 判定対象の行テキスト
   * @returns {boolean} 目次項目行なら true
   */
  function isTOCListingLine(text) {
    const t = cleanLeadingIconsAndDecorations(text).trim();
    if (!t) return true; // 空行は目次ブロック内の区切りとみなし読み飛ばす

    // 「目次」見出しそのもの（入れ子の親要素が同じテキストを繰り返し返すため）
    if (/^目\s*次$/.test(t)) return true;

    // 単独の「附則」「付則」「本則」（目次の末尾に並ぶ項目）と「前文」（目次の先頭に並ぶ項目）
    if (/^(?:[附付]\s*則|本\s*則|前\s*文)$/.test(t)) return true;

    // 章・編・節・款・目の見出し＋条範囲（例:「第1章　総則(第1条・第2条)」「第2章　管理(第4条―第24条)」）
    const NUM = '[0-9\uff10-\uff19一二三四五六七八九十百千万]+';
    const heading = new RegExp('^第' + NUM + '(?:の' + NUM + ')?(?:編|章|節|款|目)(?:の' + NUM + ')?');
    if (heading.test(t)) {
      // 条範囲「(第◯条…)」を伴う場合のみ目次項目とみなす。
      // 本則の章見出しには条範囲が付かないため、ここで確実に切り分けられる。
      return new RegExp('[（(]\\s*第' + NUM + '条').test(t);
    }

    return false;
  }

  /** 見出しの単位（上から順） */
  const HEADING_UNITS = ['編', '章', '節', '款', '目'];

  /** 目次の中の章見出しかを見るとき、何行先まで読むか（1行の要素が入れ子で何度も出るぶんの余裕を含む） */
  const TOC_LOOKAHEAD = 40;

  /**
   * 条の範囲の付かない章見出し（「第２章　予算」）が、まだ目次の中の行か。
   * 下に節がある章は、目次でも範囲が付かない（範囲は「第１節　予算の調製(第３条―第１０条)」に付く）。
   * 条・条の見出しに着くより先に、範囲の付いた見出しがあれば目次の中とみなす。
   * @param {HTMLElement[]} lines
   * @param {number} at - 章見出しの行の位置
   * @returns {boolean}
   */
  function isChapterInsideTOC(lines, at) {
    const NUM = '[0-9\uff10-\uff19一二三四五六七八九十百千万]+';
    const heading = new RegExp('^第' + NUM + '(?:の' + NUM + ')?(?:編|章|節|款|目)');
    const textAt = (i) => cleanLeadingIconsAndDecorations(lines[i].textContent || '').trim();
    if (!heading.test(textAt(at))) return false;
    for (let i = at + 1; i < lines.length && i <= at + TOC_LOOKAHEAD; i++) {
      const t = textAt(i);
      if (!t) continue;
      if (!heading.test(t)) return false;
      if (new RegExp('^[^\\n]{0,80}[（(]\\s*第' + NUM + '条').test(t)) return true;
    }
    return false;
  }

  /**
   * 条例本文から章・節・条文・附則を走査してマップと目次を構築する
   * @param {HTMLElement} [container] 
   */
  ext.scanArticlesAndTOC = function(container) {
    const lawBody = container || (ext.getLawBody ? ext.getLawBody() : document.querySelector('#primaryInner2, #primary, .reiki-detail #content'));
    if (!lawBody) return;

    ext.jumpState.articles = [];
    ext.jumpState.articleMap.clear();
    ext.jumpState.tocItems = [];
    ext.jumpState.supplements = [];
    ext.jumpState.tables = [];
    ext.jumpState.forms = [];

    // パターンA (div[id^="l"]) または パターンB (div[id^="h:"])、または汎用ブロック要素を取得
    const lines = Array.from(lawBody.querySelectorAll('div[id^="l"], div[id^="h:"], p, div'));
    const seenElements = new Set();
    const seenChapterKeys = new Set();
    const headingPath = new Map(); // いま読んでいる編・章・節…（単位 → 番号）

    // 例規冒頭の「目次」ブロック内にいるかどうかのフラグ。
    // 目次ブロックは章立ての一覧（「第1章　総則(第1条・第2条)」等）を並べるため、
    // そのまま拾うと本則の章見出しと二重に登録されてしまう（松山市都市公園条例等）。
    let inTOCBlock = false;
    let tocBlockDone = false;

    for (let i = 0; i < lines.length; i++) {
      const el = lines[i];
      if (seenElements.has(el)) continue;

      // 自作UIやスクロール要素は除外
      if (el.closest(`.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, ${ext.SITE_NAV_SELECTOR}`)) {
        continue;
      }

      const text = el.textContent ? el.textContent.trim() : '';
      if (!text) continue;

      // 0. 例規冒頭の「目次」ブロックの検出とスキップ
      //
      // 「目次」の独立行を見つけたらブロック開始とみなし、以降の目次項目行
      //  （章見出し＋条範囲「(第1条・第2条)」や、単独の「附則」「付則」）を読み飛ばす。
      //  条範囲を伴わない見出し（＝本則の実体）や条文本体が現れた時点でブロック終了とする。
      // 目次ブロックは必ず本則より前（第1条より手前）に一度だけ現れる。
      // 別表のセル等に「目次」の文字があっても再突入しないよう、
      // 条見出しを1件も拾っていない段階での初回のみをブロック開始とみなす。
      if (!inTOCBlock && !tocBlockDone &&
          ext.jumpState.articles.length === 0 &&
          /^目\s*次$/.test(cleanLeadingIconsAndDecorations(text).trim())) {
        inTOCBlock = true;
        seenElements.add(el);
        continue;
      }
      if (inTOCBlock) {
        if (isTOCListingLine(text) || isChapterInsideTOC(lines, i)) {
          seenElements.add(el);
          continue;
        }
        // 目次項目でない行に到達＝本則の開始。以降は通常処理へ戻す。
        inTOCBlock = false;
        tocBlockDone = true;
      }

      // 1. 章・編・節・款・目 見出し
      //
      // 「第1章の2」のような枝番付きの章に対応するため、枝番（の◯）まで含めて見出し語として捕捉する。
      //  枝番を捕捉しないと「第1章」＋残り「の2　都市公園の設置」に割れてしまう。
      const chapterMatch = text.match(/^第([0-9\uff10-\uff19一二三四五六七八九十百千万]+)(?:の([0-9\uff10-\uff19一二三四五六七八九十百千万]+))?(編|章|節|款|目)(?:の([0-9\uff10-\uff19一二三四五六七八九十百千万]+))?[　\s]*([^\n\r]*)/);
      if (chapterMatch) {
        const chapNum = chapterMatch[1];
        // 枝番は「第1の2章」「第1章の2」いずれの表記でも拾えるようにする
        const chapBranch = chapterMatch[2] || chapterMatch[4] || '';
        const chapUnit = chapterMatch[3];
        const chapRest = (chapterMatch[5] || '').trim();

        // 条文番号と表記を揃えるため全角算用数字へ正規化する
        const numStr = ext.toFullWidthArabic ? ext.toFullWidthArabic(ext.kanjiToArabic ? ext.kanjiToArabic(chapNum) : chapNum) : chapNum;
        const branchStr = chapBranch
          ? ('の' + (ext.toFullWidthArabic ? ext.toFullWidthArabic(ext.kanjiToArabic ? ext.kanjiToArabic(chapBranch) : chapBranch) : chapBranch))
          : '';
        const chapLabel = '第' + numStr + chapUnit + branchStr;
        const chapTitle = (chapLabel + ' ' + chapRest).trim();

        // 入れ子の親要素（div > div[id^="l"] > div > p）が同じ見出しを重複検出するため、
        // 見出しキーで一意化する（条見出しが articleMap で一意化されているのと同じ考え方）。
        // 「第１節」は章ごとにあるので、上の編・章もキーに入れる
        const level = HEADING_UNITS.indexOf(chapUnit);
        HEADING_UNITS.slice(level).forEach(u => headingPath.delete(u));
        headingPath.set(chapUnit, numStr + branchStr);
        const chapKey = HEADING_UNITS.filter(u => headingPath.has(u)).map(u => u + headingPath.get(u)).join('/');
        if (!seenChapterKeys.has(chapKey)) {
          seenChapterKeys.add(chapKey);
          ext.jumpState.tocItems.push({
            type: 'chapter',
            unit: chapUnit,
            title: chapTitle,
            element: el
          });
        }
        seenElements.add(el);
        continue;
      }

      // 2. 附則見出し
      // パターン: 「附　則」「附則」「附　則（平成２２年３月２９日規則第２２号）」等
      const cleanSuppText = cleanLeadingIconsAndDecorations(text);
      if (/^(?:附[　\s]*則)/.test(cleanSuppText)) {
        let suppTitle = '附則';
        const suppMatch = cleanSuppText.match(/^(?:附[　\s]*則)(?:[　\s]*[（\(]([^\)）]+)[）\)])?/);
        if (suppMatch && suppMatch[1]) {
          suppTitle = '附則（' + suppMatch[1].trim() + '）';
        } else {
          // 直後の独立行に（公布番号）があるか先読みチェック（最大2要素）
          for (let k = i + 1; k < lines.length && k <= i + 2; k++) {
            const nextText = lines[k].textContent ? lines[k].textContent.trim() : '';
            if (!nextText) continue;
            const nextCap = nextText.match(/^[（\(]([^\)）]*(?:年|号|条例|規則|規程|告示)[^\)）]*)[）\)]$/);
            if (nextCap) {
              suppTitle = '附則（' + nextCap[1].trim() + '）';
              break;
            }
            break;
          }
        }

        const suppIndex = ext.jumpState.supplements.length + 1;
        const suppKey = suppIndex === 1 ? 'suppl' : ('suppl-' + suppIndex);
        const suppItem = {
          type: 'supplement',
          key: suppKey,
          title: suppTitle,
          element: el
        };

        suppressNestedDuplicates(el, text, lines, i, seenElements);
        ext.jumpState.supplements.push(suppItem);
        ext.jumpState.articleMap.set(suppKey, suppItem);
        if (suppIndex === 1) {
          ext.jumpState.articleMap.set('附則', suppItem);
        }

        seenElements.add(el);
        continue;
      }

      // 3. 別表見出し
      // 例: 「別表」「別表１（第３条関係）」「別表第１」「別表第１の２」「別表（第５条関係）」
      const cleanTableText = cleanLeadingIconsAndDecorations(text);
      const tableMatch = cleanTableText.match(/^(別表(?:第[0-9０-９一二三四五六七八九十百千万]+(?:の[0-9０-９一二三四五六七八九十百千万]+)?|[0-9０-９一二三四五六七八九十百千万]+(?:の[0-9０-９一二三四五六七八九十百千万]+)?)?)(.*)$/);

      if (tableMatch && cleanTableText.startsWith('別表')) {
        const prefix = tableMatch[1];
        const rest = tableMatch[2].trim();

        // 助詞接続や本文文章（「〜に掲げる」「〜で定める」「。」等）を見出しと誤認しない除外ガード
        const isPostposition = /^(?:に|で|を|は|が|の|から|まで|へ|より)/.test(rest);
        const isPredicateSentence = /[。]/.test(cleanTableText) || /(?:定める|掲げる|いう|こと|ものとする|規定する|準用する)$/.test(rest);
        const isTooLong = cleanTableText.length > 80;

        if (!isPostposition && !isPredicateSentence && !isTooLong) {
          let displayTitle = cleanTableText;

          // 直後の独立行に（第◯条関係）等の括弧があれば結合
          if (!/[（\(]/.test(displayTitle)) {
            for (let k = i + 1; k < lines.length && k <= i + 2; k++) {
              const nextText = lines[k].textContent ? lines[k].textContent.trim() : '';
              if (!nextText) continue;
              const nextCap = nextText.match(/^[（\(〔\[]([^）\)〕\]]+)[）\)〕\]]$/);
              if (nextCap) {
                displayTitle += '（' + nextCap[1].trim() + '）';
                break;
              }
              break;
            }
          }

          const tableIndex = ext.jumpState.tables.length + 1;
          let normTableKey = '';
          const numMatch = prefix.match(/([0-9０-９一二三四五六七八九十百千万]+(?:の[0-9０-９一二三四五六七八九十百千万]+)?)/);
          if (numMatch) {
            normTableKey = ext.normalizeArticleKey(numMatch[1]);
          }
          const tableKey = normTableKey ? ('table-' + normTableKey) : ('table-' + tableIndex);

          const tableItem = {
            type: 'table',
            key: tableKey,
            title: displayTitle,
            element: el
          };

          suppressNestedDuplicates(el, text, lines, i, seenElements);
          ext.jumpState.tables.push(tableItem);
          ext.jumpState.articleMap.set(tableKey, tableItem);
          if (normTableKey) {
            ext.jumpState.articleMap.set('別表' + normTableKey, tableItem);
            ext.jumpState.articleMap.set('別表第' + normTableKey, tableItem);
          }
          if (tableIndex === 1) {
            ext.jumpState.articleMap.set('別表', tableItem);
          }

          seenElements.add(el);
          continue;
        }
      }

      // 4. 様式見出し
      // 例: 「様式第１号（第３条関係）」「様式第１号」「様式１」「第１号様式」「第１号様式（第３条関係）」
      const cleanFormText = cleanLeadingIconsAndDecorations(text);
      const formMatch = cleanFormText.match(/^(様式(?:第[0-9０-９一二三四五六七八九十百千万]+号?|[0-9０-９一二三四五六七八九十百千万]+号?)?|第[0-9０-９一二三四五六七八九十百千万]+号?様式)(.*)$/);

      if (formMatch && (cleanFormText.startsWith('様式') || /^第[0-9０-９一二三四五六七八九十百千万]+号?様式/.test(cleanFormText))) {
        const prefix = formMatch[1];
        const rest = formMatch[2].trim();

        // 助詞接続や本文文章を見出しと誤認しない除外ガード
        const isPostposition = /^(?:による|によって|により|に|で|を|は|が|の|から|まで|へ|より)/.test(rest);
        const isPredicateSentence = /[。]/.test(cleanFormText) || /(?:定める|掲げる|いう|こと|ものとする|提出|申請|規定する)$/.test(rest);
        const isTooLong = cleanFormText.length > 80;

        if (!isPostposition && !isPredicateSentence && !isTooLong) {
          let displayTitle = cleanFormText;

          // 直後の独立行に（第◯条関係）等の括弧があれば結合
          if (!/[（\(]/.test(displayTitle)) {
            for (let k = i + 1; k < lines.length && k <= i + 2; k++) {
              const nextText = lines[k].textContent ? lines[k].textContent.trim() : '';
              if (!nextText) continue;
              const nextCap = nextText.match(/^[（\(〔\[]([^）\)〕\]]+)[）\)〕\]]$/);
              if (nextCap) {
                displayTitle += '（' + nextCap[1].trim() + '）';
                break;
              }
              break;
            }
          }

          const formIndex = ext.jumpState.forms.length + 1;
          let normFormKey = '';
          const numMatch = prefix.match(/([0-9０-９一二三四五六七八九十百千万]+)/);
          if (numMatch) {
            normFormKey = ext.normalizeArticleKey(numMatch[1]);
          }
          const formKey = normFormKey ? ('form-' + normFormKey) : ('form-' + formIndex);

          const formItem = {
            type: 'form',
            key: formKey,
            title: displayTitle,
            element: el
          };

          suppressNestedDuplicates(el, text, lines, i, seenElements);
          ext.jumpState.forms.push(formItem);
          ext.jumpState.articleMap.set(formKey, formItem);
          if (normFormKey) {
            ext.jumpState.articleMap.set('様式' + normFormKey, formItem);
            ext.jumpState.articleMap.set('様式第' + normFormKey + '号', formItem);
            ext.jumpState.articleMap.set('第' + normFormKey + '号様式', formItem);
          }
          if (formIndex === 1) {
            ext.jumpState.articleMap.set('様式', formItem);
          }

          seenElements.add(el);
          continue;
        }
      }

      // 3. 条文・項目見出し（例: 「第1条」「第十二条」「第12条の2」、または「第1」「第一」「第二の二」等）
      // パターンA: 「第〇条」「第〇条の〇」
      // パターンB: 「第〇」「第〇の〇」（条なし）
      const articleMatch = text.match(/^第([0-9０-９一二三四五六七八九十百千万]+)(条(?:の([0-9０-９一二三四五六七八九十百千万]+))?|(?:の([0-9０-９一二三四五六七八九十百千万]+))?)/);
      if (articleMatch) {
        const numPart = articleMatch[1];
        const branchPart = articleMatch[3] || articleMatch[4];
        const rawKey = branchPart ? (numPart + '-' + branchPart) : numPart;
        const normKey = ext.normalizeArticleKey(rawKey);

        // 「条」の有無を厳密に判定（条がない規程・要綱等の例規で「第◯条」と誤表示するのを防止）
        const hasJou = articleMatch[2] ? articleMatch[2].startsWith('条') : false;

        if (normKey && !ext.jumpState.articleMap.has(normKey)) {
          // 見出し括弧（キャプション: （目的）等）を探す
          let caption = '';

          // 優先度1: 直前の独立見出し行を探索（最優先。空行やタグスペーサーを最大3要素遡って検査）
          for (let k = i - 1; k >= 0 && k >= i - 3; k--) {
            const prevText = lines[k].textContent ? lines[k].textContent.trim() : '';
            if (!prevText) continue;
            const capMatch = prevText.match(/^[（\(]([^\)）]+)[）\)]$/);
            if (capMatch) {
              caption = '（' + capMatch[1].trim() + '）';
              break;
            }
            break;
          }

          // 優先度2: 直前に独立行がない場合、条番号の直前・直後に同居しているインライン見出しカッコを探索
          // ※本文奥深くにあるカッコ（公布番号や定義「以下「◯」という。」等）を誤認しないよう条番号隣接のみに限定
          if (!caption) {
            // 2-A. 条番号の直後に続く見出しカッコ: 例「第１条（目的）」、「第1条 （設置）」
            const afterArticle = text.slice(articleMatch[0].length).trim();
            const inlineAfterMatch = afterArticle.match(/^[（\(]([^\)）]{1,25})[）\)]/);
            if (inlineAfterMatch) {
              caption = '（' + inlineAfterMatch[1].trim() + '）';
            } else {
              // 2-B. 条番号の直前の行頭見出しカッコ: 例「（目的）第１条」
              const beforeMatch = text.match(/^[（\(]([^\)）]{1,25})[）\)][　\s]*第/);
              if (beforeMatch) {
                caption = '（' + beforeMatch[1].trim() + '）';
              }
            }
          }

          // 優先度3: カッコがない場合、見出し番号直後の全角・半角スペースに続く短い見出し語（例: 「第一　趣旨」「第1　目的」）
          if (!caption) {
            const afterMatch = text.slice(articleMatch[0].length).trim();
            const titleWordMatch = afterMatch.match(/^([^\s　\n\r。、，]{1,15})(?:[　\s]|$)/);
            if (titleWordMatch) {
              const word = titleWordMatch[1];
              // 本文文章（「この条例は」「〜とする」等）を除外し、純粋な見出し語のみをキャプション化
              if (!/^(?:この|その|本|次|前|各|第|ただし|なお)/.test(word) && !/(?:こと|もの|いう|する|定める|規定する)$/.test(word)) {
                caption = '（' + word + '）';
              }
            }
          }

          const jouStr = hasJou ? '条' : '';
          const branchStr = branchPart ? ('の' + (ext.toFullWidthArabic ? ext.toFullWidthArabic(ext.kanjiToArabic ? ext.kanjiToArabic(branchPart) : branchPart) : branchPart)) : '';
          const numStr = ext.toFullWidthArabic ? ext.toFullWidthArabic(ext.kanjiToArabic ? ext.kanjiToArabic(numPart) : numPart) : numPart;
          const displayTitle = ('第' + numStr + jouStr + branchStr + ' ' + caption).trim();

          const articleObj = {
            key: normKey,
            title: displayTitle,
            caption: caption,
            element: el
          };

          ext.jumpState.articles.push(articleObj);
          ext.jumpState.articleMap.set(normKey, articleObj);
          ext.jumpState.tocItems.push({
            type: 'article',
            key: normKey,
            title: displayTitle,
            element: el
          });

          seenElements.add(el);
          continue;
        }
      }
    }
  };

  /**
   * 対象要素をふわっとフラッシュハイライトする
   * @param {HTMLElement} el 
   */
  ext.flashElement = function(el) {
    if (!el) return;
    el.classList.remove('egov-jump-flash');
    void el.offsetWidth; // リフロー強制
    el.classList.add('egov-jump-flash');
    setTimeout(() => {
      if (el) {
        el.classList.remove('egov-jump-flash');
      }
    }, 1500);
  };

  /**
   * 指定した条文キー（または条番号文字列、附則、別表、様式）へスムーズスクロールする
   * @param {string} rawKey 
   * @returns {boolean} 成功時 true
   */
  ext.jumpToArticle = function(rawKey) {
    if (!rawKey) return false;
    const trimmed = String(rawKey).trim();
    const normKey = ext.normalizeArticleKey(trimmed);

    // 1. 正規化キーまたは rawKey で articleMap から検索
    let item = (normKey && ext.jumpState.articleMap.get(normKey)) || ext.jumpState.articleMap.get(trimmed);

    // 2. 表・様式・附則のフォールバック
    if (!item && normKey) {
      if (/^table/.test(normKey) && ext.jumpState.tables.length > 0) {
        item = ext.jumpState.tables[0];
      } else if (/^form/.test(normKey) && ext.jumpState.forms.length > 0) {
        item = ext.jumpState.forms[0];
      } else if (/^suppl/.test(normKey) && ext.jumpState.supplements.length > 0) {
        item = ext.jumpState.supplements[0];
      }
    }

    if (!item || !item.element) return false;

    // スムーズスクロール
    item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });

    // 着地要素をふわっとフラッシュハイライト
    ext.flashElement(item.element);

    // 状態更新
    const activeKey = item.key || normKey;
    ext.jumpState.currentKey = activeKey;
    ext.updateActiveTOCItem(activeKey);

    // 入力欄にも反映
    const input = document.getElementById('egov-ext-jump-input');
    if (input) {
      input.value = activeKey;
    }

    return true;
  };

  /**
   * 目次項目のアクティブ状態を更新する
   * @param {string} key 
   */
  ext.updateActiveTOCItem = function(key) {
    const tocSection = document.getElementById('egov-ext-toc-section');
    if (!tocSection) return;

    const items = tocSection.querySelectorAll('.egov-ext-toc-item');
    let activeItem = null;

    items.forEach(el => {
      if (el.getAttribute('data-article-key') === key) {
        el.classList.add('is-active');
        activeItem = el;
      } else {
        el.classList.remove('is-active');
      }
    });

    if (activeItem) {
      const scrollArea = tocSection.querySelector('.egov-ext-toc-scroll-area');
      if (scrollArea) {
        // 重要: scrollIntoView は親ウィンドウ全体をスクロールさせて本文スクロールに干渉するため絶対に使用しない！
        // scrollArea 内の相対スクロール位置のみを更新
        const itemTop = activeItem.offsetTop;
        const itemHeight = activeItem.offsetHeight;
        const areaTop = scrollArea.scrollTop;
        const areaHeight = scrollArea.clientHeight;

        if (itemTop < areaTop) {
          scrollArea.scrollTop = itemTop - 6;
        } else if (itemTop + itemHeight > areaTop + areaHeight) {
          scrollArea.scrollTop = itemTop + itemHeight - areaHeight + 6;
        }
      }
    }
  };

  /**
   * 最上部ヘッダー（nav.navbar）内にクイック条文ジャンプバーをマウントする
   */
  ext.mountJumpBar = function() {
    // 非条例ページでは絶対にマウントせず、既存のものがあれば削除する
    if (ext.checkIfLawPage && !ext.checkIfLawPage()) {
      ext.removeJumpBar();
      return;
    }

    if (document.getElementById('egov-ext-jump-container')) return;

    const navbar = document.querySelector('nav.header.navbar');
    if (!navbar) return;

    const navbarEnd = navbar.querySelector('.navbar-end') ||
                      document.querySelector('nav.header.navbar .navbar-end');
    const menu = navbar.querySelector('.navbar-menu');
    const brand = navbar.querySelector('.navbar-brand');

    const container = document.createElement('div');
    container.id = 'egov-ext-jump-container';
    container.className = 'navbar-item egov-ext-jump-container';

    container.innerHTML = 
      '<div class="egov-ext-jump-box">' +
        '<span class="egov-ext-jump-icon" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
            '<circle cx="11" cy="11" r="8"/>' +
            '<line x1="21" y1="21" x2="16.65" y2="16.65"/>' +
          '</svg>' +
        '</span>' +
        '<input type="text" id="egov-ext-jump-input" class="egov-ext-jump-input" placeholder="条番号 (例: 12)" aria-label="条番号で移動" autocomplete="off" spellcheck="false" />' +
        '<button type="button" id="egov-ext-jump-btn" class="egov-ext-jump-btn">移動</button>' +
      '</div>';

    // 挿入位置: 右上の「例規集一覧」のすぐ左（navbar-endの先頭。表示の切り替えボタンがあればその右隣）
    const quickToggles = navbarEnd ? navbarEnd.querySelector(':scope > #egov-ext-quick-toggles') : null;
    if (quickToggles) {
      navbarEnd.insertBefore(container, quickToggles.nextSibling);
    } else if (navbarEnd && navbarEnd.firstChild) {
      navbarEnd.insertBefore(container, navbarEnd.firstChild);
    } else if (navbarEnd) {
      navbarEnd.appendChild(container);
    } else if (menu) {
      menu.appendChild(container);
    } else if (brand && brand.nextSibling) {
      navbar.insertBefore(container, brand.nextSibling);
    } else {
      navbar.appendChild(container);
    }

    const input = document.getElementById('egov-ext-jump-input');
    const btn = document.getElementById('egov-ext-jump-btn');
    ext.setHint(input, '条番号を入れて Enter で、その条へ移動します（例: 12、5の2、附則、別表）\nキーボードの J・/・Ctrl+K（Mac は ⌘K）でここに入れます');
    ext.setHint(btn, '入れた条番号の条へ移動します');

    const doJump = () => {
      if (input && input.value.trim()) {
        const ok = ext.jumpToArticle(input.value.trim());
        if (!ok) {
          input.classList.add('is-invalid');
          setTimeout(() => input.classList.remove('is-invalid'), 600);
        }
      }
    };

    if (btn) btn.addEventListener('click', doJump);
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doJump();
        }
      });
    }

    // ショートカットキー（J・/ で入力欄へ。Ctrl+K・⌘K、従来の Ctrl+J・⌘J も。
    // 「/」「Ctrl+K」は e-Gov法令ひもときと同じ。ほかの入力欄で文字を打っているときは横取りしない）
    const onKeydownGlobal = (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) {
        if (e.key === 'Escape' && e.target === input) {
          input.blur();
        }
        return;
      }

      const noMod = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (noMod && (e.key === 'j' || e.key === 'J' || e.key === '/')) {
        e.preventDefault();
        if (input) {
          input.focus();
          input.select();
        }
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'j' || e.key === 'J' || e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (input) {
          input.focus();
          input.select();
        }
      }
    };

    window.addEventListener('keydown', onKeydownGlobal);
    container._egov_keydown_listener = onKeydownGlobal;
  };

  /**
   * 左サイドバーのメタ情報を折りたたみ、スマート目次を常時配置する
   */
  ext.mountSidebarTOC = function() {
    if (document.getElementById('egov-ext-toc-section')) return;

    const aside = document.querySelector('.reiki-detail .column.is-2.meta aside.menu') ||
                  document.querySelector('.reiki-detail .meta aside');
    if (!aside) return;

    // 1. メタ情報の折りたたみアコーディオン化
    // 自治体（1番目の menu-label + menu-list）と例規番号以外の詳細項目を details に包む
    if (!document.getElementById('egov-ext-meta-details')) {
      const labels = Array.from(aside.querySelectorAll('p.menu-label'));
      const details = document.createElement('details');
      details.id = 'egov-ext-meta-details';
      details.className = 'egov-ext-meta-details';

      const summary = document.createElement('summary');
      summary.className = 'egov-ext-meta-summary';
      summary.innerHTML = '詳細メタ情報 <span class="egov-ext-meta-arrow">▼</span>';
      details.appendChild(summary);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'egov-ext-meta-content';

      labels.forEach(p => {
        const text = p.textContent.trim();
        if (text === '自治体' || text === '例規番号') {
          return;
        }

        const nextUl = p.nextElementSibling;
        contentWrap.appendChild(p);
        if (nextUl && (nextUl.tagName === 'UL' || nextUl.classList.contains('menu-list'))) {
          contentWrap.appendChild(nextUl);
        }
      });

      details.appendChild(contentWrap);
      aside.appendChild(details);
    }

    // 2. スマート目次セクションの構築
    const tocSection = document.createElement('div');
    tocSection.id = 'egov-ext-toc-section';
    tocSection.className = 'egov-ext-toc-section';

    // 件数表示は目次に並ぶ実体と揃える。章立てのある例規では条数に加えて章数等も示す
    // （例:「全37条・5章」）。単位（編/章/節/款/目）は実際に検出されたものだけを出す。
    const count = ext.jumpState.articles.length;
    const unitOrder = ['編', '章', '節', '款', '目'];
    const unitCounts = new Map();
    ext.jumpState.tocItems.forEach(item => {
      if (item.type !== 'chapter' || !item.unit) return;
      unitCounts.set(item.unit, (unitCounts.get(item.unit) || 0) + 1);
    });
    const countParts = [];
    if (count > 0) countParts.push('全' + count + '条');
    unitOrder.forEach(u => {
      if (unitCounts.has(u)) countParts.push(unitCounts.get(u) + u);
    });

    tocSection.innerHTML = 
      '<div class="egov-ext-toc-header">' +
        '<span class="egov-ext-toc-title">条文目次</span>' +
        '<span class="egov-ext-toc-count">' + countParts.join('・') + '</span>' +
      '</div>' +
      '<div class="egov-ext-toc-scroll-area">' +
        '<ul class="egov-ext-toc-list"></ul>' +
      '</div>';

    const scrollArea = tocSection.querySelector('.egov-ext-toc-scroll-area');
    const listUl = tocSection.querySelector('.egov-ext-toc-list');

    // 2-A. 本則アイテム（章・節・条文）の描画
    ext.jumpState.tocItems.forEach(item => {
      const li = document.createElement('li');
      li.className = 'egov-ext-toc-item egov-ext-toc-' + item.type;
      li.textContent = item.title;
      li.title = item.title;

      if (item.type === 'article' && item.key) {
        li.setAttribute('data-article-key', item.key);
        li.addEventListener('click', () => {
          ext.jumpToArticle(item.key);
        });
      } else if (item.element) {
        li.addEventListener('click', () => {
          item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
          ext.flashElement(item.element);
        });
      }

      listUl.appendChild(li);
    });

    // 2-B. 附則グループ（初期状態: 折りたたみ・閉）
    if (ext.jumpState.supplements && ext.jumpState.supplements.length > 0) {
      const suppCount = ext.jumpState.supplements.length;
      const suppDetails = document.createElement('details');
      suppDetails.className = 'egov-ext-toc-group egov-ext-toc-supplement-group';

      const suppSummary = document.createElement('summary');
      suppSummary.className = 'egov-ext-toc-group-summary';
      suppSummary.innerHTML = 
        '<span class="egov-ext-toc-group-title">附則</span>' +
        '<span class="egov-ext-toc-group-count">（' + suppCount + '件）</span>' +
        '<span class="egov-ext-toc-group-arrow">▶</span>';
      suppDetails.appendChild(suppSummary);

      const suppUl = document.createElement('ul');
      suppUl.className = 'egov-ext-toc-sublist';

      ext.jumpState.supplements.forEach(item => {
        const li = document.createElement('li');
        li.className = 'egov-ext-toc-item egov-ext-toc-supplement';
        li.textContent = item.title;
        li.title = item.title;

        if (item.key) {
          li.setAttribute('data-article-key', item.key);
          li.addEventListener('click', () => {
            ext.jumpToArticle(item.key);
          });
        } else if (item.element) {
          li.addEventListener('click', () => {
            item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            ext.flashElement(item.element);
          });
        }

        suppUl.appendChild(li);
      });

      suppDetails.appendChild(suppUl);
      scrollArea.appendChild(suppDetails);
    }

    // 2-C. 別表グループ（別表が存在する場合・初期状態: 開）
    if (ext.jumpState.tables && ext.jumpState.tables.length > 0) {
      const tableCount = ext.jumpState.tables.length;
      const tableDetails = document.createElement('details');
      tableDetails.className = 'egov-ext-toc-group egov-ext-toc-table-group';
      tableDetails.open = true;

      const tableSummary = document.createElement('summary');
      tableSummary.className = 'egov-ext-toc-group-summary';
      tableSummary.innerHTML = 
        '<span class="egov-ext-toc-group-title">別表</span>' +
        '<span class="egov-ext-toc-group-count">（' + tableCount + '件）</span>' +
        '<span class="egov-ext-toc-group-arrow">▶</span>';
      tableDetails.appendChild(tableSummary);

      const tableUl = document.createElement('ul');
      tableUl.className = 'egov-ext-toc-sublist';

      ext.jumpState.tables.forEach(item => {
        const li = document.createElement('li');
        li.className = 'egov-ext-toc-item egov-ext-toc-table';
        li.textContent = item.title;
        li.title = item.title;

        if (item.key) {
          li.setAttribute('data-article-key', item.key);
          li.addEventListener('click', () => {
            ext.jumpToArticle(item.key);
          });
        } else if (item.element) {
          li.addEventListener('click', () => {
            item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            ext.flashElement(item.element);
          });
        }

        tableUl.appendChild(li);
      });

      tableDetails.appendChild(tableUl);
      scrollArea.appendChild(tableDetails);
    }

    // 2-D. 様式グループ（様式が存在する場合・初期状態: 開）
    if (ext.jumpState.forms && ext.jumpState.forms.length > 0) {
      const formCount = ext.jumpState.forms.length;
      const formDetails = document.createElement('details');
      formDetails.className = 'egov-ext-toc-group egov-ext-toc-form-group';
      formDetails.open = true;

      const formSummary = document.createElement('summary');
      formSummary.className = 'egov-ext-toc-group-summary';
      formSummary.innerHTML = 
        '<span class="egov-ext-toc-group-title">様式</span>' +
        '<span class="egov-ext-toc-group-count">（' + formCount + '件）</span>' +
        '<span class="egov-ext-toc-group-arrow">▶</span>';
      formDetails.appendChild(formSummary);

      const formUl = document.createElement('ul');
      formUl.className = 'egov-ext-toc-sublist';

      ext.jumpState.forms.forEach(item => {
        const li = document.createElement('li');
        li.className = 'egov-ext-toc-item egov-ext-toc-form';
        li.textContent = item.title;
        li.title = item.title;

        if (item.key) {
          li.setAttribute('data-article-key', item.key);
          li.addEventListener('click', () => {
            ext.jumpToArticle(item.key);
          });
        } else if (item.element) {
          li.addEventListener('click', () => {
            item.element.scrollIntoView({ behavior: 'smooth', block: 'start' });
            ext.flashElement(item.element);
          });
        }

        formUl.appendChild(li);
      });

      formDetails.appendChild(formUl);
      scrollArea.appendChild(formDetails);
    }

    aside.appendChild(tocSection);

    // 3. スクロール追従（現在地ハイライト）の設定
    ext.setupScrollspy();
  };

  /**
   * スクロール位置に応じて目次のアクティブ項目を更新するリスナーを設定
   */
  ext.setupScrollspy = function() {
    if (ext.jumpState.scrollObserver) {
      ext.jumpState.scrollObserver.disconnect();
      ext.jumpState.scrollObserver = null;
    }

    if (!window.IntersectionObserver || !ext.jumpState.articles.length) return;

    ext.jumpState.scrollObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const el = entry.target;
          const found = ext.jumpState.articles.find(a => a.element === el);
          if (found) {
            ext.jumpState.currentKey = found.key;
            ext.updateActiveTOCItem(found.key);
            const input = document.getElementById('egov-ext-jump-input');
            if (input && document.activeElement !== input) {
              input.value = found.key;
            }
          }
        }
      }
    }, {
      rootMargin: '-10% 0px -75% 0px',
      threshold: 0
    });

    ext.jumpState.articles.forEach(a => {
      if (a.element) {
        ext.jumpState.scrollObserver.observe(a.element);
      }
    });
  };

  /**
   * モジュールの初期化
   */
  ext.initJumpAndTOC = function() {
    if (ext.checkIfLawPage && !ext.checkIfLawPage()) return;

    ext.scanArticlesAndTOC();

    if (ext.settings.jump !== false) {
      ext.mountJumpBar();
    } else {
      ext.removeJumpBar();
    }

    if (ext.settings.toc !== false) {
      ext.mountSidebarTOC();
    } else {
      ext.removeSidebarTOC();
    }

    ext.jumpState.mounted = true;
  };

  /**
   * クイック条文ジャンプバーの削除
   */
  ext.removeJumpBar = function() {
    const el = document.getElementById('egov-ext-jump-container');
    if (el) {
      if (el._egov_keydown_listener) {
        window.removeEventListener('keydown', el._egov_keydown_listener);
      }
      el.remove();
    }
  };

  /**
   * スマート目次とメタ情報折りたたみの削除
   */
  ext.removeSidebarTOC = function() {
    if (ext.jumpState.scrollObserver) {
      ext.jumpState.scrollObserver.disconnect();
      ext.jumpState.scrollObserver = null;
    }

    const toc = document.getElementById('egov-ext-toc-section');
    if (toc) toc.remove();

    const details = document.getElementById('egov-ext-meta-details');
    if (details) {
      const aside = details.parentElement;
      if (aside) {
        const contentWrap = details.querySelector('.egov-ext-meta-content');
        if (contentWrap) {
          while (contentWrap.firstChild) {
            aside.appendChild(contentWrap.firstChild);
          }
        }
      }
      details.remove();
    }
  };

  /* ------------------------------------------------------------------ */
  /* 吹き出しからの移動と、元の位置へ戻る                                  */
  /* ------------------------------------------------------------------ */

  /*
   * 定義語・例規内参照の吹き出しの「ジャンプ」、定義語一覧の「本文へ」で読んでいた位置を離れたとき、
   * 画面下のボタンでそこへ戻れるようにする。位置はスクロール量ではなく「画面の上端付近にあった行と、
   * その行の画面上の位置」で控える（字下げ補正などで上の行の高さが後から変わっても同じ行に戻れる）。
   */

  /** 控えておく位置の数（古いものから捨てる） */
  const RETURN_STACK_LIMIT = 10;

  /** @type {{el: Element, top: number, label: string}[]} */
  const returnStack = [];

  /** 画面の上端から何 px 下の行を「読んでいた行」とみなすか（固定ヘッダーの下） */
  const READING_PROBE_OFFSETS = [90, 130, 200, 280];

  /** 行の器（条例DBの1行） */
  const LINE_BOX_SELECTOR = 'div[id^="l"], div[id^="h:"]';

  /**
   * 画面の上端付近に見えている本文の行と、その画面上の位置を控える
   * @returns {{el: Element, top: number, label: string}|null}
   */
  function captureReadingPosition() {
    const body = ext.getLawBody ? ext.getLawBody() : null;
    if (!body || typeof document.elementFromPoint !== 'function') return null;
    const rect = body.getBoundingClientRect();
    if (!rect.width) return null;
    // 吹き出しが上に重なっていることがあるので、何か所か当たってみる
    for (const dy of READING_PROBE_OFFSETS) {
      for (const fx of [0.5, 0.25, 0.75]) {
        const hit = document.elementFromPoint(rect.left + rect.width * fx, dy);
        if (!hit || !body.contains(hit)) continue;
        if (hit.closest('.egov-ext-popup, .egov-ext-return, .egov-ext-definition-sidebar')) continue;
        const el = hit.closest(ext.BLOCK_SELECTOR) || hit.closest(LINE_BOX_SELECTOR);
        if (!el || el === body) continue;
        const info = ext.structureInfoFor ? ext.structureInfoFor(el) : null;
        const label = info && ext.structureLabel ? ext.structureLabel(info) : '';
        return { el, top: el.getBoundingClientRect().top, label };
      }
    }
    return null;
  }

  /**
   * 今読んでいる位置を控える（移動する直前に呼ぶ）
   */
  ext.rememberReadingPosition = function() {
    if (!ext.settings || !ext.settings.global) return;
    const entry = captureReadingPosition();
    if (!entry) return;
    const last = returnStack[returnStack.length - 1];
    // 同じ所から続けて移動したときは一つにまとめる
    if (last && last.el === entry.el && Math.abs(last.top - entry.top) < 40) return;
    returnStack.push(entry);
    if (returnStack.length > RETURN_STACK_LIMIT) returnStack.shift();
    renderReturnButton();
  };

  /** 最後に控えた位置へ戻る */
  ext.returnToReadingPosition = function() {
    let entry = returnStack.pop();
    while (entry && !entry.el.isConnected) entry = returnStack.pop();
    renderReturnButton();
    if (!entry) return;
    const delta = entry.el.getBoundingClientRect().top - entry.top;
    const scroller = findScrollParent(entry.el);
    if (scroller) scroller.scrollBy({ top: delta, behavior: 'smooth' });
    else window.scrollBy({ top: delta, behavior: 'smooth' });
    ext.flashElement(entry.el);
  };

  /** 控えた位置をすべて捨て、ボタンを消す（別の例規へ移ったとき・機能を切ったとき） */
  ext.clearReturnStack = function() {
    returnStack.length = 0;
    renderReturnButton();
  };

  /**
   * 要素をスクロールさせている祖先（無ければ null = ページ全体）
   * @param {Element} el
   * @returns {Element|null}
   */
  function findScrollParent(el) {
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return null;
  }

  /**
   * 右下の「↩ 第５条へ戻る」ボタンを、控えた位置に合わせて出す・消す。
   * 戻り先が無いときは何も出さない（以前の「ひもとき稼働中」の状態バッジは 2026-12-07 に廃止）。
   */
  function renderReturnButton() {
    let box = document.getElementById('egov-ext-return');
    if (!returnStack.length || !ext.settings || !ext.settings.global) {
      if (box) {
        box.remove();
        if (ext.checkAndRemoveHeaderContainer) ext.checkAndRemoveHeaderContainer();
      }
      return;
    }
    if (!box) {
      box = document.createElement('div');
      box.id = 'egov-ext-return';
      box.className = 'egov-ext-return';
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', '元の位置へ戻る');

      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'egov-ext-return-btn';
      back.addEventListener('click', (e) => {
        e.preventDefault();
        ext.returnToReadingPosition();
      });

      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'egov-ext-return-close';
      close.textContent = '×';
      close.setAttribute('aria-label', '戻り先を消す');
      ext.setHint(close, '戻り先を消します（このボタンも消えます）');
      close.addEventListener('click', (e) => {
        e.preventDefault();
        ext.clearReturnStack();
      });

      box.appendChild(back);
      box.appendChild(close);
      ext.getOrCreateHeaderContainer().appendChild(box);
    }
    const entry = returnStack[returnStack.length - 1];
    const back = box.querySelector('.egov-ext-return-btn');
    const where = entry.label ? `${entry.label}へ戻る` : '元の位置へ戻る';
    back.textContent = `↩ ${where}`;
    const more = returnStack.length > 1 ? `\nその前の戻り先もあと ${returnStack.length - 1} か所あります` : '';
    ext.setHint(back, `${entry.label ? `移動する前に読んでいた${entry.label}` : '移動する前に読んでいた位置'}へ戻ります${more}`);
  }
  ext.renderReturnButton = renderReturnButton;

  /** 表示中の吹き出しをすべて閉じる（遅延表示のタイマーも止める） */
  function hideAllPopups() {
    if (ext.referPopupHoverIntent) ext.referPopupHoverIntent.cancel();
    if (ext.definitionHoverIntent) ext.definitionHoverIntent.cancel();
    document.querySelectorAll('.egov-ext-popup.visible').forEach(el => ext.hidePopup(el));
  }

  /**
   * 本文の中の要素へ移動する（吹き出しの「ジャンプ」、定義語一覧の「本文へ」）。
   * 移動の前に読んでいた位置を控え、着地した行を光らせる。
   * @param {Element} target - 移動先（行の要素）
   * @param {Object} [opts]
   * @param {Element[]} [opts.flash] - 光らせる要素（省略時は target）
   * @param {ScrollLogicalPosition} [opts.block='start'] - 画面のどこに置くか
   * @returns {boolean} 移動したら true
   */
  ext.jumpToElement = function(target, opts = {}) {
    if (!target || !target.isConnected) return false;
    ext.rememberReadingPosition();
    hideAllPopups();
    target.scrollIntoView({ behavior: 'smooth', block: opts.block || 'start' });
    (opts.flash && opts.flash.length ? opts.flash : [target]).forEach(el => ext.flashElement(el));
    return true;
  };

})(window.egovExt);
