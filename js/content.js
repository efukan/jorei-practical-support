/**
 * content.js
 *
 * オーケストレーター（監視およびイベント伝達）を担当するメインスクリプト。
 * 分割された各機能モジュール（utils, horizontal, half_to_full, dim, refer_popup,
 * definition, indent）の呼び出し制御と、MutationObserverによる動的DOM監視を行います。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  /**
   * DOM更新の連続実行を遅延（デバウンス）させるためのタイマーID
   * @type {number|null}
   */
  let domUpdateTimer = null;

  /**
   * 前回の動的適用処理が実行されたタイムスタンプ（ミリ秒）
   * @type {number}
   */
  let lastExecutionTime = 0;

  /**
   * DOM更新適用をデバウンスする際の遅延時間（ミリ秒）
   * @type {number}
   */
  const DEBOUNCE_DELAY = 200;

  /**
   * DOM更新が頻発した際、最長で一度処理を強制適用する最大遅延（ミリ秒）
   * @type {number}
   */
  const MAX_DELAY = 1000;

  /**
   * 前回処理時のページのURL文字列（定義語抽出の再処理判定用）
   * @type {string}
   */
  let lastObservedUrl = '';

  /**
   * 前回処理時の法令ID（同一法令内でのタブ切り替え時に定義語抽出をスキップするため）
   * @type {string}
   */
  let lastObservedLawId = '';

  /**
   * 拡張機能が読み込まれた時に最初に実行される初期化関数
   * @returns {Promise<void>}
   */
  async function init() {
    try {
      // 保存されているユーザー設定を読み込む
      const result = await chrome.storage.sync.get('egovSettings');
      if (result && result.egovSettings) {
        // デフォルト設定をベースに安全にマージ（新機能追加時などのundefinedを防ぐ）
        ext.settings = Object.assign({}, ext.settings, result.egovSettings);
      }
    } catch (e) {
      console.error("egov-ext: Error reading storage, using default settings:", e);
    }
    
    try {
      // 読み込んだ設定を反映して各機能を初期適用する
      applySettings();
      
      // 画面の動的変化を常に見張るため、MutationObserverを開始する
      observeDOMChanges();
    } catch (e) {
      console.error("egov-ext: Error during initialization execution:", e);
    }
  }

  /**
   * 現在の settings の状態に合わせて、各機能の有効/無効化や初期化を制御する司令塔関数
   */
  function applySettings() {
    ext.updateStatusBadge();

    if (!ext.settings.global) {
      // 監視を一時停止
      if (ext.globalDOMObserver) {
        ext.globalDOMObserver.disconnect();
        ext.globalDOMObserver = null;
      }

      if (ext.disableDefinitionHighlighting) ext.disableDefinitionHighlighting();
      if (ext.disableDimParentheses) ext.disableDimParentheses();
      if (ext.disableConjunctionHighlight) ext.disableConjunctionHighlight();
      if (ext.removeHorizontalConversion) ext.removeHorizontalConversion();
      if (ext.removeHalfToFullConversion) ext.removeHalfToFullConversion();
      if (ext.disableIndentConversion) ext.disableIndentConversion();
      if (ext.disableExternalLawPreview) ext.disableExternalLawPreview();
      if (ext.disableRelatedReikiPreview) ext.disableRelatedReikiPreview();
      if (ext.removeJumpBar) ext.removeJumpBar();
      if (ext.removeSidebarTOC) ext.removeSidebarTOC();
      // 遅延表示タイマーが走っている可能性があるため、cancel経由で確実に停止させる
      if (ext.referPopupHoverIntent) ext.referPopupHoverIntent.cancel();
      else ext.hidePopup(ext.tooltipEl);
      if (ext.definitionHoverIntent) ext.definitionHoverIntent.cancel();
      else ext.hidePopup(ext.definitionTooltipEl);
      if (ext.externalLawHoverIntent) ext.externalLawHoverIntent.cancelShow();
      else if (ext.hidePopup && ext.lawPreviewTooltipEl) ext.hidePopup(ext.lawPreviewTooltipEl);
      if (ext.relatedReikiHoverIntent) ext.relatedReikiHoverIntent.cancel();
      delete document.body.dataset.highlightControl;
      document.body.classList.remove('egov-ext-print-layout');
      // 読書環境スタイルをリセット
      if (ext.applyReadingEnv) ext.applyReadingEnv({ fontSize: 'default', lineHeight: 'default', fontFamily: 'default' });
      // サイドパネル非表示
      if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
      return;
    }
    
    // 読書環境カスタマイズ（フォント・文字サイズ・行間）を適用
    if (ext.applyReadingEnv) {
      ext.applyReadingEnv(ext.settings);
    }

    // 検索語ハイライト制御の設定をDOMのデータ属性に反映
    document.body.dataset.highlightControl = ext.settings.highlightControl || 'subtle';

    // 印刷用クリーンレイアウト設定を反映
    document.body.classList.toggle('egov-ext-print-layout', !!ext.settings.printLayout);

    // 定義語ハイライトカラー変数を適用
    if (ext.applyDefinitionColor) {
      ext.applyDefinitionColor(ext.settings.definitionColor);
    }

    // 接続詞設定が無効化された場合はクリーンアップ
    if (!ext.settings.conjunction && ext.disableConjunctionHighlight) {
      ext.disableConjunctionHighlight();
    }

    // インデント設定が無効化された場合はクリーンアップ
    if (!ext.settings.indentCorrection && ext.disableIndentConversion) {
      ext.disableIndentConversion();
    }

    // 国の引用法令プレビュー設定が無効化された場合はクリーンアップ
    if (!ext.settings.externalLaw && ext.disableExternalLawPreview) {
      ext.disableExternalLawPreview();
    }

    // 同一自治体の別例規リンク・プレビュー設定が無効化された場合はクリーンアップ
    if (!ext.settings.relatedReiki && ext.disableRelatedReikiPreview) {
      ext.disableRelatedReikiPreview();
    }

    // ジャンプ設定が無効化された場合はクリーンアップ
    if (!ext.settings.jump && ext.removeJumpBar) {
      ext.removeJumpBar();
    }

    // 目次設定が無効化された場合はクリーンアップ
    if (!ext.settings.toc && ext.removeSidebarTOC) {
      ext.removeSidebarTOC();
    }

    // 監視が停止している場合は再開する
    if (!ext.globalDOMObserver) {
      observeDOMChanges();
    }
    
    // 画面の構造に依存する処理（薄字化など）を呼び出す
    handleDynamicContent(true);
  }

  /**
   * コミット中のDOM更新によるMutationObserverの無限ループを防ぐため、
   * 一時的切断後に以前の監視対象ルートをすべて再接続する関数
   */
  ext.reconnectDOMObserver = function() {
    if (!ext.globalDOMObserver) return;
    try {
      ext.globalDOMObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {
      console.error("egov-ext: Failed to reconnect DOM observer:", e);
    }
  };

  /**
   * 画面の要素が変化したことを検知する「MutationObserver」を初期化・接続する関数
   */
  function observeDOMChanges() {
    if (ext.globalDOMObserver) {
      ext.globalDOMObserver.disconnect();
    }

    ext.globalDOMObserver = new MutationObserver((mutations) => {
      const now = Date.now();
      const currentUrl = window.location.href;
      const currentLawId = ext.getLawIdFromUrl(currentUrl);
      
      const urlOrIdChanged = currentUrl !== lastObservedUrl || currentLawId !== lastObservedLawId;
      
      // 条例本文コンテナの存在確認
      const container = ext.getLawBody();
      const isLawPage = ext.checkIfLawPage();
      
      if (!isLawPage || !container) {
        // 条例ページから離脱した場合、または非条例ページの場合に状態・UIを安全にリセットする
        if (!isLawPage && (lastObservedLawId || document.getElementById('egov-ext-jump-container') || document.getElementById('egov-ext-toc-section'))) {
          lastObservedLawId = '';
          lastObservedUrl = currentUrl;
          ext.cancelAllTasks();
          if (ext.removeJumpBar) ext.removeJumpBar();
          if (ext.removeSidebarTOC) ext.removeSidebarTOC();
          if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
          if (ext.updateStatusBadge) ext.updateStatusBadge();
        }
        return;
      }

      // 新しい条例が表示された、またはコンテナに子要素がレンダリングされたかをチェック
      let shouldUpdate = false;
      
      if (urlOrIdChanged) {
        shouldUpdate = true;
      } else {
        // コンテナ内に実際にパース対象となる要素が存在するか
        const hasContent = container.querySelector('div[id^="l"], div[id^="h:"]') !== null;
        if (hasContent && ext.definitionMap.size === 0) {
          shouldUpdate = true;
        }
      }

      if (!shouldUpdate) return;

      if (domUpdateTimer) clearTimeout(domUpdateTimer);
      
      if (now - lastExecutionTime >= MAX_DELAY) {
        lastExecutionTime = now;
        handleDynamicContent(false);
      } else {
        domUpdateTimer = setTimeout(() => {
          lastExecutionTime = Date.now();
          handleDynamicContent(false);
        }, DEBOUNCE_DELAY);
      }
    });

    try {
      ext.globalDOMObserver.observe(document.body, { childList: true, subtree: true });
    } catch (e) {
      console.error("egov-ext: Failed to observe document.body:", e);
    }
  }

  /**
   * 画面が書き換わった後に、各機能を再度適用し直すためのオーケストレーション関数
   * @param {boolean} [forceReset=false] - 既存の適用を一度クリアしてリセット適用するかどうか
   * @returns {Promise<void>}
   */
  async function handleDynamicContent(forceReset = false) {
    if (!ext.settings.global) return;

    // 進行中のすべての非同期チャンク処理タスクをキャンセル
    ext.cancelAllTasks();

    // 自分がDOMを書き換える間、一時的にObserverを止めて無限ループを防ぐ
    if (ext.globalDOMObserver) {
      ext.globalDOMObserver.disconnect();
    }

    const isLawPage = ext.checkIfLawPage();
    const currentUrl = window.location.href;
    const urlChanged = currentUrl !== lastObservedUrl;
    if (urlChanged) {
      lastObservedUrl = currentUrl;
    }

    const currentLawId = ext.getLawIdFromUrl(currentUrl);
    const lawIdChanged = currentLawId !== lastObservedLawId;
    if (lawIdChanged) {
      lastObservedLawId = currentLawId;
      if (ext.definitionMap) {
        ext.definitionMap.clear();
      }
    }

    if (forceReset) {
      try {
        if (ext.restoreAllOriginalHTML) ext.restoreAllOriginalHTML();
      } catch (e) {
        console.error("egov-ext: Error restoring original HTML:", e);
      }
    }

    if (!isLawPage) {
      if (ext.removeJumpBar) ext.removeJumpBar();
      if (ext.removeSidebarTOC) ext.removeSidebarTOC();
      if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
      if (ext.globalDOMObserver) {
        ext.reconnectDOMObserver();
      }
      return;
    }

    const container = ext.getLawBody();

    if (!container) {
      if (ext.globalDOMObserver) {
        ext.reconnectDOMObserver();
      }
      return;
    }

    // 横書き表記変換 (漢数字➔半角)
    if (ext.settings.horizontal && ext.applyHorizontalConversion) {
      try {
        ext.applyHorizontalConversion();
      } catch (e) {
        console.error("egov-ext: Error applying horizontal conversion:", e);
      }
    }

    // 半角→全角変換
    if (ext.settings.halfToFull && ext.applyHalfToFullConversion) {
      try {
        ext.applyHalfToFullConversion();
      } catch (e) {
        console.error("egov-ext: Error applying half-to-full conversion:", e);
      }
    }

    // 国の引用法令スマートプレビュー (e-Gov法令API連携)
    if (ext.settings.externalLaw !== false && ext.enableExternalLawPreview) {
      try {
        ext.enableExternalLawPreview();
      } catch (e) {
        console.error("egov-ext: Error enabling external law preview:", e);
      }
    }

    // 同一自治体の別例規リンク ＆ 条文プレビュー (Solr API連携)
    if (ext.settings.relatedReiki !== false && ext.enableRelatedReikiPreview) {
      try {
        ext.enableRelatedReikiPreview();
      } catch (e) {
        console.error("egov-ext: Error enabling related reiki preview:", e);
      }
    }

    // 括弧書きの薄字化・虹色カッコ
    if (ext.settings.dim && ext.enableDimParentheses) {
      try {
        ext.enableDimParentheses();
      } catch (e) {
        console.error("egov-ext: Error enabling dim parentheses:", e);
      }
    }

    // 接続詞の色分け（並びに/及び、又は/若しくは）
    if (ext.settings.conjunction && ext.enableConjunctionHighlight) {
      try {
        ext.enableConjunctionHighlight();
      } catch (e) {
        console.error("egov-ext: Error enabling conjunction highlight:", e);
      }
    }
    
    // 定義語ホバー辞書＆ハイライト
    if (ext.settings.definition && ext.extractDefinitionsAsync && ext.enableDefinitionHighlighting) {
      try {
        const isExtractTaskCancelled = ext.activeTasks['definitionExtract'] && ext.activeTasks['definitionExtract'].cancelled;
        const shouldExtract = forceReset || lawIdChanged || ext.definitionMap.size === 0 || isExtractTaskCancelled;
        if (shouldExtract) {
          await ext.extractDefinitionsAsync();
          
          if (ext.activeTasks['definitionExtract'] && ext.activeTasks['definitionExtract'].cancelled) {
            if (ext.globalDOMObserver) {
              ext.reconnectDOMObserver();
            }
            return;
          }
        }
        ext.enableDefinitionHighlighting();
      } catch (e) {
        console.error("egov-ext: Error enabling definition highlighting:", e);
      }
    }

    // 正しい字下げレイアウト
    if (ext.settings.indentCorrection && ext.enableIndentConversion) {
      try {
        ext.enableIndentConversion();
      } catch (e) {
        console.error("egov-ext: Error enabling indent conversion:", e);
      }
    }

    // 参照ポップアップ
    if (ext.settings.popup && ext.enablePopup) {
      try {
        ext.enablePopup();
      } catch (e) {
        console.error("egov-ext: Error enabling popup:", e);
      }
    }

    // クイック条文ジャンプ＆スマート目次
    if ((ext.settings.jump || ext.settings.toc) && ext.initJumpAndTOC) {
      try {
        ext.initJumpAndTOC();
      } catch (e) {
        console.error("egov-ext: Error initializing jump and TOC:", e);
      }
    }

    if (ext.globalDOMObserver) {
      ext.reconnectDOMObserver();
    }
  }


  // メッセージ監視 (通信の受け口)
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'SETTINGS_CHANGED') {
      const prevFontSize = ext.settings.fontSize;
      const prevLineHeight = ext.settings.lineHeight;
      const prevFontFamily = ext.settings.fontFamily;
      ext.settings = request.settings;
      applySettings();

      // 文字サイズ・行間・フォントが動的変更された場合、インデントの動的再計算と目次Scrollspyのリフレッシュを実行
      const readingEnvChanged = prevFontSize !== ext.settings.fontSize ||
                                prevLineHeight !== ext.settings.lineHeight ||
                                prevFontFamily !== ext.settings.fontFamily;

      if (readingEnvChanged && ext.settings.global) {
        if (ext.settings.indentCorrection && ext.disableIndentConversion && ext.enableIndentConversion) {
          ext.disableIndentConversion();
          ext.enableIndentConversion();
        }
        if (ext.setupScrollspy && (ext.settings.jump || ext.settings.toc)) {
          ext.setupScrollspy();
        }
      }
    }
  });

  // 実行開始のトリガー
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(window.egovExt);
