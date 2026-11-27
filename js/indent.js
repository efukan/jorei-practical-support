/**
 * js/indent.js
 * 
 * 【役割】
 * 条例詳細ページの「条・項・号」の2行目以降を、正しい法制執務レイアウトへ調整するスクリプト。
 * - 条・項：1行目字下げなし、2行目以降を全角1文字分字下げ (padding-left: 1em; text-indent: -1em;)
 * - 号：1行目全角1文字字下げ、2行目以降を全角2文字分字下げ (padding-left: 2em; text-indent: -1em;)
 * - 既に二行目以降が字下げされている市町村（天理市等）については自動検知し、スキップします。
 */
(function(ext) {
  'use strict';

  if (!ext) return;

  /**
   * 要素が元からインデントされている（字下げレイアウトが適用されている）か判定する
   * @param {HTMLElement} el 
   * @returns {boolean}
   */
  function isAlreadyIndented(el) {
    if (!el) return false;
    
    // インラインの style 属性で負の text-indent (ぶら下げインデント) が記述されているか
    if (el.style.textIndent) {
      const tIndent = parseFloat(el.style.textIndent) || 0;
      if (tIndent < 0) {
        return true;
      }
    }

    // 計算済みのスタイルを取得して検証
    try {
      const style = window.getComputedStyle(el);
      const textIndentVal = parseFloat(style.textIndent) || 0;

      // ブラウザでの計算値として、1行目が左に引っ張られている（＝2行目以降がさらに右に下がっている）場合
      // これが法制執務ルール上の「正しいぶら下げインデント」の構造です。
      if (textIndentVal < -4) {
        return true;
      }
    } catch (e) {
      // styles computation failed
    }

    return false;
  }

  /**
   * 行要素単体に対してインデント調整クラスおよびスタイルを判定して付与する
   * @param {HTMLElement} el 
   */
  ext.processIndentForElement = function(el) {
    if (!el || el.classList.contains('egov-ext-indent-article') || el.classList.contains('egov-ext-indent-item') || el.classList.contains('egov-ext-indent-subitem') || el.classList.contains('egov-ext-indent-caption')) {
      return;
    }

    // もし el が DIV であり、かつ直接の子要素として <p> などのブロック要素を持っている場合、
    // 親要素への一括インデントは行わず、各ブロック子要素に対して個別に処理を再帰委譲する。
    // （※これにより、同じ div 内に「キャプション」と「条文本文」が別々の <p> で同居しているケースを正しく分離判定できる）
    if (el.tagName === 'DIV' && el.children.length > 0) {
      const blockTags = ['P', 'DIV', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'];
      const blockChildren = Array.from(el.children).filter(child => blockTags.includes(child.tagName));
      
      if (blockChildren.length > 0) {
        blockChildren.forEach(child => ext.processIndentForElement(child));
        return; // 親要素自体への処理はスキップ
      }
    }

    // 元からインデントされている市町村（天理市等）は変更不要のためスキップ
    if (isAlreadyIndented(el)) {
      return;
    }

    const text = el.textContent.trim();
    if (!text) return;

    // 「キャプション（見出し）」の判定条件: 全体が括弧で囲まれている短い行
    // ※ただし、(1) や (a) などの号番号単体、長文、および改正履歴（一部改正等）の行は除外
    const isCaption = /^[\(（].+?[\)）]$/.test(text) && 
                      text.length <= 35 &&
                      !/^[\(（][0-9a-zA-Z\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf]+[\)）]$/.test(text) &&
                      !/[\(（].*?(?:一部)?(?:改正|追加|新設|廃止|全改).*?[\)）]/.test(text);

    // 「号」の判定条件：(1) や 一、イ などの号番号から始まるもの
    // ※ただし、第◯条や第◯項などは除外
    const isItem = /^([\(（][0-9a-zA-Z\uff10-\uff19\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u30a4\u30ed\u30cf]+[\)）]|[一二三四五六七八九十百]+)[　\s]/.test(text) &&
                   !/^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条/.test(text) &&
                   !/^第[0-9\uff10-\uff19一二三四五六七八九十百]+項/.test(text);

    // 「号の細分」の判定条件：「ア」「イ」などのカタカナ項目から始まるもの
    const isSubItem = /^[\u30a1-\u30f6][　\s]/.test(text);

    // 見出し（空行削除の対象）の判定: キャプション、章・節・附則の見出し、または「第〇条」のみで独立している行
    const isHeadingForEmptyLineRemoval = isCaption || 
      /^(?:第[0-9\uff10-\uff19一二三四五六七八九十百千万]+(?:編|章|節|款|目))/.test(text) || 
      /^(?:附[　\s]*則)/.test(text) || 
      /^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条$/.test(text);

    // 元のインラインスタイルを退避・バックアップする
    if (el.style.paddingLeft) {
      el.setAttribute('data-egov-ext-orig-padding-left', el.style.paddingLeft);
    }
    if (el.style.textIndent) {
      el.setAttribute('data-egov-ext-orig-text-indent', el.style.textIndent);
    }
    if (el.style.marginTop) {
      el.setAttribute('data-egov-ext-orig-margin-top', el.style.marginTop);
    }
    if (el.style.marginBottom) {
      el.setAttribute('data-egov-ext-orig-margin-bottom', el.style.marginBottom);
    }

    try {
      const computedStyle = window.getComputedStyle(el);
      
      // 要素固有のフォントサイズを取得して 1em 分の px 値を算出
      const fontSizeStr = computedStyle.fontSize;
      const emSize = fontSizeStr ? (parseFloat(fontSizeStr) || 16) : 16;
      
      // 元の padding-left および margin-left の計算値を取得（0px またはそれ以上）
      const origPaddingLeft = parseFloat(computedStyle.paddingLeft) || 0;
      const origMarginLeft = parseFloat(computedStyle.marginLeft) || 0;
      const totalOrigLeft = origPaddingLeft + origMarginLeft;

      if (isCaption) {
        // 見出し（キャプション）：最終的に1字下げにする
        // もし元から 1em 相当（0.8em以上）の左余白が存在する場合は、加算を行わない（二重字下げ防止）
        const newPadding = totalOrigLeft >= (0.8 * emSize) ? origPaddingLeft : (origPaddingLeft + emSize);
        const newIndent = 0;

        el.style.setProperty('padding-left', newPadding + 'px', 'important');
        el.style.setProperty('text-indent', newIndent + 'px', 'important');
        el.classList.add('egov-ext-indent-caption');
      } else if (isItem) {
        // 号：1行目を全角1字下げ (orig + 1em)、2行目以降を全角2字下げ (orig + 2em)
        // ➔ padding-left = orig + 2em, text-indent = -1em にすることで、
        //    1行目の開始：(orig + 2em) - 1em = orig + 1em,
        //    2行目の開始：orig + 2em
        const newPadding = origPaddingLeft + (2 * emSize);
        const newIndent = -emSize;

        el.style.setProperty('padding-left', newPadding + 'px', 'important');
        el.style.setProperty('text-indent', newIndent + 'px', 'important');
        el.classList.add('egov-ext-indent-item');
      } else if (isSubItem) {
        // 号の細分（ア、イなど）：1行目を全角2字下げ (orig + 2em)、2行目以降を全角3字下げ (orig + 3em)
        // ➔ padding-left = orig + 3em, text-indent = -1em にすることで、
        //    1行目の開始：(orig + 3em) - 1em = orig + 2em,
        //    2行目の開始：orig + 3em
        const newPadding = origPaddingLeft + (3 * emSize);
        const newIndent = -emSize;

        el.style.setProperty('padding-left', newPadding + 'px', 'important');
        el.style.setProperty('text-indent', newIndent + 'px', 'important');
        el.classList.add('egov-ext-indent-subitem');
      } else {
        // 条・項：1行目字下げなし (orig)、2行目以降を全角1字下げ (orig + 1em)
        // ➔ padding-left = orig + 1em, text-indent = -1em にすることで、
        //    1行目の開始：(orig + 1em) - 1em = orig,
        //    2行目の開始：orig + 1em
        const newPadding = origPaddingLeft + emSize;
        const newIndent = -emSize;

        el.style.setProperty('padding-left', newPadding + 'px', 'important');
        el.style.setProperty('text-indent', newIndent + 'px', 'important');
        el.classList.add('egov-ext-indent-article');
      }

      // 条の開始境界（第N条で始まる行、キャプション、章・節・附則の見出し）の判定
      // ※ただし、見出し（キャプション）の直後に条文本文が続く場合、二重適用を防ぐため本文側の上マージンは0にする
      let isArticleStart = isCaption || 
                           /^(?:第[0-9\uff10-\uff19一二三四五六七八九十百千万]+(?:編|章|節|款|目))/.test(text) || 
                           /^(?:附[　\s]*則)/.test(text);

      if (!isArticleStart && /^第[0-9\uff10-\uff19一二三四五六七八九十百千万]+条/.test(text)) {
        let hasPrevCaption = false;
        let prevEl = el.previousElementSibling;
        
        // 親がDIVで行が包まれている場合を考慮し、親の前の兄弟要素もチェック
        if (!prevEl && el.parentElement && el.parentElement.tagName === 'DIV') {
          const prevParent = el.parentElement.previousElementSibling;
          if (prevParent) {
            prevEl = prevParent.querySelector('p, div');
          }
        }
        
        if (prevEl) {
          const prevText = prevEl.textContent.trim();
          if (/^[\(（].+?[\)）]$/.test(prevText) && prevText.length <= 35) {
            hasPrevCaption = true;
          }
        }
        
        if (!hasPrevCaption) {
          isArticleStart = true;
        }
      }

      if (isArticleStart) {
        // 条の開始境界：上マージンを1em、下マージンを0pxにする（マージン相殺対策）
        el.style.setProperty('margin-top', '1em', 'important');
        el.style.setProperty('margin-bottom', '0px', 'important');
        el.classList.add('egov-ext-indent-caption-margin');
        
        // 直後の空行（<br>など）を非表示にし、最初の本文要素の上マージンを0pxに設定する
        const hideEmptySiblingsAndRemoveMargin = (startEl) => {
          let nextEl = startEl.nextElementSibling;
          while (nextEl) {
            const nextText = nextEl.textContent.trim();
            if (nextEl.tagName === 'BR' || nextText === '') {
              nextEl.style.setProperty('display', 'none', 'important');
              nextEl.classList.add('egov-ext-indent-hidden-br');
              nextEl = nextEl.nextElementSibling;
            } else {
              if (!nextEl.hasAttribute('data-egov-ext-orig-margin-top')) {
                nextEl.setAttribute('data-egov-ext-orig-margin-top', nextEl.style.marginTop || '');
              }
              if (!nextEl.hasAttribute('data-egov-ext-orig-margin-bottom') && nextEl.style.marginBottom) {
                nextEl.setAttribute('data-egov-ext-orig-margin-bottom', nextEl.style.marginBottom);
              }
              nextEl.style.setProperty('margin-top', '0px', 'important');
              nextEl.style.setProperty('margin-bottom', '0px', 'important');
              nextEl.classList.add('egov-ext-indent-caption-margin');
              break;
            }
          }
        };
        
        hideEmptySiblingsAndRemoveMargin(el);
        if (!el.nextElementSibling && el.parentElement && el.parentElement.tagName === 'DIV') {
          hideEmptySiblingsAndRemoveMargin(el.parentElement);
        }
      } else {
        // 条の開始境界ではない行（号、号細分、項など）：上下マージンを0pxにして密着させる
        el.style.setProperty('margin-top', '0px', 'important');
        el.style.setProperty('margin-bottom', '0px', 'important');
        el.classList.add('egov-ext-indent-caption-margin');
      }

    } catch (e) {
      // Fallback in case of style calculation error
    }
  };

  /**
   * 全体のインデント調整機能を有効化する
   * @param {HTMLElement|null} [targetContainer=null]
   */
  ext.enableIndentConversion = function(targetContainer = null) {
    if (!ext.settings.global || !ext.settings.indentCorrection) return;

    if (!targetContainer) {
      ext.cancelTask('indent');
    }

    const container = targetContainer || ext.getLawBody() || document.body;
    const allLines = ext.deepQuerySelectorAll(container, 'div[id^="l"], div[id^="h:"]');

    // 事前チェック：いずれかの行要素にすでにぶら下げインデントが適用されているか
    // （先頭数行〜15行をサンプリング検証することで、全行への重い getComputedStyle 呼び出しを回避）
    const sampleLines = allLines.slice(0, 15);
    const isContainerAlreadyIndented = sampleLines.some(line => {
      // インラインスタイルのチェック
      if (line.style.textIndent) {
        const tIndent = parseFloat(line.style.textIndent) || 0;
        if (tIndent < 0) return true;
      }
      // 計算スタイルのチェック
      try {
        const style = window.getComputedStyle(line);
        const textIndentVal = parseFloat(style.textIndent) || 0;
        if (textIndentVal < -4) return true;
      } catch (e) {}
      return false;
    });

    // 条例DB側で既にぶら下げインデントが適用済みなら、二重字下げを避けて何もしない
    if (isContainerAlreadyIndented) {
      return;
    }

    // 各行をスキャンして適用（targetContainer がある場合は同期、全体の場合は非同期チャンク分割）
    if (targetContainer) {
      allLines.forEach(line => {
        ext.processIndentForElement(line);
      });
    } else {
      ext.runTaskInChunks('indent', allLines, ext.processIndentForElement, 150);
    }
  };

  /**
   * インデント調整機能を無効化し、クラスをクリーンアップする
   */
  ext.disableIndentConversion = function() {
    ext.cancelTask('indent');
    const indentedElements = document.querySelectorAll('.egov-ext-indent-article, .egov-ext-indent-item, .egov-ext-indent-subitem, .egov-ext-indent-caption, .egov-ext-indent-caption-margin');
    indentedElements.forEach(el => {
      // インラインスタイルを退避した元の値に復元、または削除
      if (el.hasAttribute('data-egov-ext-orig-padding-left')) {
        el.style.paddingLeft = el.getAttribute('data-egov-ext-orig-padding-left');
        el.removeAttribute('data-egov-ext-orig-padding-left');
      } else {
        el.style.removeProperty('padding-left');
      }

      if (el.hasAttribute('data-egov-ext-orig-text-indent')) {
        el.style.textIndent = el.getAttribute('data-egov-ext-orig-text-indent');
        el.removeAttribute('data-egov-ext-orig-text-indent');
      } else {
        el.style.removeProperty('text-indent');
      }

      // マージンの復元
      if (el.hasAttribute('data-egov-ext-orig-margin-top')) {
        const origTop = el.getAttribute('data-egov-ext-orig-margin-top');
        if (origTop) {
          el.style.marginTop = origTop;
        } else {
          el.style.removeProperty('margin-top');
        }
        el.removeAttribute('data-egov-ext-orig-margin-top');
      } else {
        el.style.removeProperty('margin-top');
      }

      if (el.hasAttribute('data-egov-ext-orig-margin-bottom')) {
        const origBottom = el.getAttribute('data-egov-ext-orig-margin-bottom');
        if (origBottom) {
          el.style.marginBottom = origBottom;
        } else {
          el.style.removeProperty('margin-bottom');
        }
        el.removeAttribute('data-egov-ext-orig-margin-bottom');
      } else {
        el.style.removeProperty('margin-bottom');
      }

      el.classList.remove('egov-ext-indent-article', 'egov-ext-indent-item', 'egov-ext-indent-subitem', 'egov-ext-indent-caption', 'egov-ext-indent-caption-margin');
    });

    // 隠した空行を復元
    const hiddenBrs = document.querySelectorAll('.egov-ext-indent-hidden-br');
    hiddenBrs.forEach(br => {
      br.style.removeProperty('display');
      br.classList.remove('egov-ext-indent-hidden-br');
    });
  };

})(window.egovExt);
