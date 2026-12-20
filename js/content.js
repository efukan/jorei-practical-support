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
   * 最後に全機能を適用し終えた本文コンテナと、その最初の行。
   * 本文が描き直されたか（SPA が別の例規を描いた・同じ例規を描き直した）の判定に使う。
   * @type {HTMLElement|null}
   */
  let lastAppliedBody = null;
  let lastAppliedFirstLine = null;
  let handleRunId = 0;

  /**
   * 今の本文に、括弧の薄字化・接続詞の色分けの印（span）を付けたか。
   * 切り替えボタン等でこれらをオフにしたときは印を残して色だけ消す（body のクラスを外す）ので、
   * オンに戻すときは、印があればクラスを付け直すだけでよい（本文を元に戻して全機能を掛け直さない）。
   * 本文を元に戻したら（forceReset）付け直すまで false。
   */
  const renderApplied = { dim: false, conjunction: false };

  /** 本文コンテナの最初の行（条例DBの行の器）。 */
  function firstLawLine(container) {
    return container ? container.querySelector('div[id^="l"], div[id^="h:"]') : null;
  }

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

    try {
      // 条文比較表の入口（検索結果・本文の両方。本文の処理とは別に、自分で画面の変化を見る）
      if (ext.setupCompareEntry) ext.setupCompareEntry(ext.settings);
    } catch (e) {
      console.error("egov-ext: Error setting up the compare entry:", e);
    }

    try {
      // 題名の下の「☆ お気に入り」（本文と関わらないので、自分で画面の変化を見る）
      if (ext.setupFavoriteButton) ext.setupFavoriteButton(ext.settings);
    } catch (e) {
      console.error("egov-ext: Error setting up the favorite button:", e);
    }
  }

  /**
   * 現在の settings の状態に合わせて、各機能の有効/無効化や初期化を制御する司令塔関数
   */
  function applySettings() {
    if (ext.renderReturnButton) ext.renderReturnButton();

    if (!ext.settings.global) {
      // 準備の途中（手番を返している間・定義語の抽出を待っている間）の handleDynamicContent を打ち切る。
      // 回の番号を進めないと、その回は自分が最新だと思って続きを処理し、オフにした本文に定義語の印や
      // ジャンプ欄を付け直していた。列に入れたタスクも、元に戻す前に止める
      handleRunId++;
      ext.cancelAllTasks();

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
      if (ext.disableDelegation) ext.disableDelegation();
      if (ext.disableBackrefs) ext.disableBackrefs();
      if (ext.removeKeyNav) ext.removeKeyNav();
      if (ext.disableLocalRefs) ext.disableLocalRefs();
      if (ext.removeJumpBar) ext.removeJumpBar();
      if (ext.removeQuickToggles) ext.removeQuickToggles();
      if (ext.removeQueryNav) ext.removeQueryNav();
      if (ext.removeSidebarTOC) ext.removeSidebarTOC();
      if (ext.clearReturnStack) ext.clearReturnStack();
      // 遅延表示タイマーが走っている可能性があるため、cancel経由で確実に停止させる
      if (ext.referPopupHoverIntent) ext.referPopupHoverIntent.cancel();
      else ext.hidePopup(ext.tooltipEl);
      if (ext.definitionHoverIntent) ext.definitionHoverIntent.cancel();
      else ext.hidePopup(ext.definitionTooltipEl);
      if (ext.externalLawHoverIntent && ext.externalLawHoverIntent.cancel) ext.externalLawHoverIntent.cancel();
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
    // 委任先の規則（「規則で定める」の印）
    if (!ext.settings.delegation && ext.disableDelegation) {
      ext.disableDelegation();
    }

    // 参照条文プレビュー設定が無効化された場合は、例規内参照の印を外す
    if (!ext.settings.popup && ext.disableLocalRefs) {
      ext.disableLocalRefs();
    }

    // 参照元の逆引きは例規内参照の印を材料にするので、どちらかがオフなら印を外す
    if ((!ext.settings.backref || !ext.settings.popup) && ext.disableBackrefs) {
      ext.disableBackrefs();
    }

    // 切り替えボタンの組を出さない設定なら外す
    if (!ext.settings.quickToggle && ext.removeQuickToggles) {
      ext.removeQuickToggles();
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
          if (ext.removeQuickToggles) ext.removeQuickToggles();
          if (ext.removeQueryNav) ext.removeQueryNav();
          if (ext.removeSidebarTOC) ext.removeSidebarTOC();
          if (ext.clearReturnStack) ext.clearReturnStack();
          if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
        }
        return;
      }

      // 新しい条例が表示された、またはコンテナに子要素がレンダリングされたかをチェック
      let shouldUpdate = false;
      
      if (urlOrIdChanged) {
        shouldUpdate = true;
      } else {
        // 本文が新しく描かれたときだけ適用し直す。
        // 以前は「定義語が0件」を未適用の目印にしていたため、定義語の無い例規や定義語機能をOFFにした場合、
        // 吹き出しの表示など自分自身のDOM変更のたびに全機能を適用し直し、進行中の処理を中断していた。
        const firstLine = firstLawLine(container);
        if (firstLine && (container !== lastAppliedBody || firstLine !== lastAppliedFirstLine)) {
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

    const currentRunId = ++handleRunId;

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
      // 戻り先は前の例規の行なので捨てる
      if (ext.clearReturnStack) ext.clearReturnStack();
      // 前の例規の本文から学んだ略称・初出の法令番号・自治体を捨てる（サイトの中で別の自治体の例規へ移ったとき、
      // 前の例規の略称や前の自治体で引くことがあった）
      if (ext.resetExternalLawPageState) ext.resetExternalLawPageState();
      if (ext.resetRelatedReikiPageState) ext.resetRelatedReikiPageState();
    }

    if (forceReset) {
      renderApplied.dim = false;
      renderApplied.conjunction = false;
      try {
        if (ext.disableIndentConversion) ext.disableIndentConversion();
        if (ext.restoreAllOriginalHTML) ext.restoreAllOriginalHTML();
      } catch (e) {
        console.error("egov-ext: Error restoring original HTML:", e);
      }
    }

    if (!isLawPage) {
      if (ext.removeJumpBar) ext.removeJumpBar();
      if (ext.removeQuickToggles) ext.removeQuickToggles();
      if (ext.removeQueryNav) ext.removeQueryNav();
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

    // 本文が描き替わった（別の例規・同じ例規の描き直し）ら、前の本文に付けた印の記録は使えない
    if (container !== lastAppliedBody || firstLawLine(container) !== lastAppliedFirstLine) {
      renderApplied.dim = false;
      renderApplied.conjunction = false;
    }

    // 非同期チャンク処理中に MutationObserver が再接続された際、自身のDOM変更で再発火して
    // 実行中のタスク群をキャンセルしてしまわないよう、タスク開始前に適用対象を記録する
    lastAppliedBody = container;
    lastAppliedFirstLine = firstLawLine(container);

    // 各機能の準備（処理する行を集めて列に入れる・本文全体を先に読む）の途中でブラウザに手番を返し、
    // 長い例規で画面が止まる時間を細かく分ける。その間に分割処理の続きが走ると後の機能の準備が読む本文が
    // 変わってしまうので、準備が済むまで列を止めておく（utils.js の holdTaskQueue）。
    // 手番を返している間に次の回が始まった・全体がオフになったら、この回はやめる。
    // やめるときは列を離す（持ち主でなければ何もしない）。次の回が準備の前に抜けた（本文がまだ無い等）・
    // 全体をオフにしたときは誰も列を離さず、分割処理の続きが止まったままになるため
    const queueHold = {};
    if (ext.holdTaskQueue) ext.holdTaskQueue(queueHold);
    const yieldToBrowser = async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (currentRunId === handleRunId && ext.settings.global) return true;
      if (ext.releaseTaskQueue) ext.releaseTaskQueue(queueHold);
      return false;
    };

    // 参照元の印（行の末尾の「↩3」）は行のテキストに入るので、索引を読む前に必ず取り除く
    if (ext.removeBackrefs) ext.removeBackrefs();
    // 印の Tab の止まり方（keynav.js）は、印を付け直したあとに整え直す
    if (ext.removeKeyNav) ext.removeKeyNav();

    // 条・項・号の構造索引（例規内参照・定義語の範囲で使う）。横書き変換で号の「一」が「(1)」に
    // 変わる前に読む必要があるので、最初に作る
    if (ext.buildStructureIndex) {
      try {
        ext.buildStructureIndex(container);
      } catch (e) {
        console.error("egov-ext: Error building structure index:", e);
      }
    }
    if (!(await yieldToBrowser())) return;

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
    if (!(await yieldToBrowser())) return;

    // 国の引用法令スマートプレビュー (e-Gov法令API連携)
    if (ext.settings.externalLaw !== false && ext.enableExternalLawPreview) {
      try {
        ext.enableExternalLawPreview();
      } catch (e) {
        console.error("egov-ext: Error enabling external law preview:", e);
      }
    }
    if (!(await yieldToBrowser())) return;

    // 同一自治体の別例規リンク ＆ 条文プレビュー (Solr API連携)
    if (ext.settings.relatedReiki !== false && ext.enableRelatedReikiPreview) {
      try {
        ext.enableRelatedReikiPreview();
      } catch (e) {
        console.error("egov-ext: Error enabling related reiki preview:", e);
      }
    }
    if (!(await yieldToBrowser())) return;

    // 当該例規内参照（第◯条・前条・前項各号等）の検出。
    // 国の法令・他例規の印が付いたあと、括弧の薄字化・接続詞の色分けで本文が分割される前に行う
    if (ext.settings.popup && ext.enableLocalRefs) {
      try {
        ext.enableLocalRefs();
      } catch (e) {
        console.error("egov-ext: Error enabling local references:", e);
      }
    }

    // 委任文言（「規則で定める」）の印。押すと委任先の規則の条を出す（通信は押したときだけ）。
    // 例規内参照の後（「第５条第１項の規則で定める」の参照を先に包む）、括弧の薄字化の前に付ける
    if (ext.settings.delegation !== false && ext.enableDelegation) {
      try {
        ext.enableDelegation();
      } catch (e) {
        console.error("egov-ext: Error enabling delegation marks:", e);
      }
    }

    // 括弧書きの薄字化・虹色カッコ
    if (ext.settings.dim && ext.enableDimParentheses) {
      try {
        ext.enableDimParentheses();
        renderApplied.dim = true;
      } catch (e) {
        console.error("egov-ext: Error enabling dim parentheses:", e);
      }
    }

    // オフの機能の色は消しておく（オフに切り替えたときに残した印が、本文に残っていることがある）
    if (!ext.settings.dim) document.body.classList.remove('egov-ext-dim-active');
    if (!ext.settings.conjunction) document.body.classList.remove('egov-ext-conjunction-active');

    // 接続詞の色分け（並びに/及び、又は/若しくは）
    if (ext.settings.conjunction && ext.enableConjunctionHighlight) {
      try {
        ext.enableConjunctionHighlight();
        renderApplied.conjunction = true;
      } catch (e) {
        console.error("egov-ext: Error enabling conjunction highlight:", e);
      }
    }
    
    // 準備が済んだので列を離す（定義語の抽出は列の処理が進むのを待つので、この後に置く）
    if (ext.releaseTaskQueue) ext.releaseTaskQueue(queueHold);

    // 定義語ホバー辞書＆ハイライト
    if (ext.settings.definition && ext.extractDefinitionsAsync && ext.enableDefinitionHighlighting) {
      try {
        // 前の回の抽出が中断された（本文の描き直し等）なら、定義語が途中までしか無いので抽出し直す
        const shouldExtract = forceReset || lawIdChanged || ext.definitionMap.size === 0 || !ext.definitionExtractComplete;
        if (shouldExtract) {
          await ext.extractDefinitionsAsync();

          if (currentRunId !== handleRunId || !ext.definitionExtractComplete) {
            if (currentRunId === handleRunId && ext.globalDOMObserver) {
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

    // 参照元の逆引き（条・項・号の左の「↩3」）。例規内参照の検出が済んでから動くよう、タスクの列の最後に入れる
    if (ext.settings.backref && ext.settings.popup && ext.enableBackrefs) {
      try {
        ext.enableBackrefs();
      } catch (e) {
        console.error("egov-ext: Error enabling back references:", e);
      }
    }

    // 本文の印のキーボード操作（条ごとに Tab で1回止まり、条の中は ← → で動く）。印を付けるタスクの後に入れる
    if (ext.applyKeyNav) {
      try {
        ext.applyKeyNav();
      } catch (e) {
        console.error("egov-ext: Error applying keyboard navigation:", e);
      }
    }

    // ヘッダーの表示の切り替えボタン（算用数字・括弧・接続詞・定義語・参照元）
    if (ext.setupQuickToggles) {
      try {
        ext.setupQuickToggles();
      } catch (e) {
        console.error("egov-ext: Error setting up quick toggles:", e);
      }
    }

    // 検索語ナビ（?keyword= で開いたとき、検索語の件数・前へ／次へ）。span.query は他の機能のタスクが
    // 外して付け直すので、件数はタスクの列の最後で数える
    if (ext.setupQueryNav) {
      try {
        ext.setupQueryNav();
      } catch (e) {
        console.error("egov-ext: Error setting up query navigation:", e);
      }
    }

    lastAppliedBody = container;
    lastAppliedFirstLine = firstLawLine(container);

    if (ext.globalDOMObserver) {
      ext.reconnectDOMObserver();
    }
  }


  const READING_ENV_KEYS = new Set(['fontSize', 'lineHeight', 'fontFamily']);
  const STYLE_ONLY_KEYS = new Set(['fontSize', 'lineHeight', 'fontFamily', 'highlightControl', 'printLayout', 'definitionColor', 'compare', 'favorite']);
  /** 本文を元に戻さず、その機能の分だけ付け外しできる設定（applyPartialToggles） */
  const PARTIAL_KEYS = new Set(['dim', 'conjunction', 'definition', 'backref', 'quickToggle', 'queryNav', 'delegation']);

  /**
   * 括弧・接続詞・定義語・参照元・切り替えボタンの切り替えを、本文を元に戻さずに反映する。
   *
   * 以前はどれを切り替えても、本文を元の HTML に戻して全機能（構造索引・横書き変換・参照の検出・
   * 定義語の抽出…）を掛け直していたため、長い例規では1回の切り替えに数秒かかり、その間は表示が崩れていた。
   * - 括弧・接続詞: オフでは印（span）を残し、色だけ消す（body のクラスを外す。CSS で色を付けない）。
   *   オンに戻すときは印があればクラスを付け直す。印が無い（読み込んだときにオフだった）ときは掛け直す
   *   （印を付ける順が本来と変わり、括弧・接続詞・定義語の入れ子が変わるのを避けるため）。
   * - 定義語: オフでは印を外す（抽出結果は残す）。オンでは残した抽出結果で印を付け直す。
   *   抽出結果が無い（読み込んだときにオフだった）ときは掛け直す。
   * - 参照元・切り替えボタン: それぞれ付け外しする。
   * 分割処理が進行中（読み込みの直後など）のときは、途中の状態に重ねないよう掛け直す。
   * @param {string[]} changedKeys
   * @returns {boolean} 反映できたら true（false なら呼び出し側が全機能を掛け直す）
   */
  function applyPartialToggles(changedKeys) {
    if (!ext.checkIfLawPage() || !ext.getLawBody() || lastAppliedBody !== ext.getLawBody()) return false;
    if (Object.values(ext.activeTasks).some(Boolean)) return false;
    const changed = new Set(changedKeys);
    const s = ext.settings;
    // オンに戻すのに掛け直しが要るものが1つでもあれば、ここでは何もしない
    if (changed.has('dim') && s.dim && !renderApplied.dim) return false;
    if (changed.has('conjunction') && s.conjunction && !renderApplied.conjunction) return false;
    if (changed.has('definition') && s.definition && !(ext.definitionExtractComplete && ext.definitionMap && ext.definitionMap.size > 0)) return false;
    // 委任文言の印はオフなら外すだけ。オンに戻すときは掛け直す（読み込んだときと同じく、定義語より先に印を付けるため。
    // 後から付けると「教育委員会」の定義語の印で「教育委員会規則で定める」が分かれる）
    if (changed.has('delegation') && s.delegation) return false;

    if (changed.has('dim')) {
      document.body.classList.toggle('egov-ext-dim-active', !!s.dim);
    }
    if (changed.has('conjunction')) {
      document.body.classList.toggle('egov-ext-conjunction-active', !!s.conjunction);
    }
    if (changed.has('definition')) {
      if (s.definition) {
        // 参照元の印（行の末尾）は定義語の前後の字の判定に入らないよう外しておき、あとで付け直す
        if (ext.removeBackrefs) ext.removeBackrefs();
        ext.enableDefinitionHighlighting();
        if (s.backref && s.popup && ext.enableBackrefs) ext.enableBackrefs();
      } else if (ext.hideDefinitionHighlighting) {
        ext.hideDefinitionHighlighting();
      }
    }
    if (changed.has('backref') && !changed.has('definition')) {
      if (s.backref && s.popup) {
        if (ext.enableBackrefs) ext.enableBackrefs();
      } else if (ext.disableBackrefs) {
        ext.disableBackrefs();
      }
    }
    if (changed.has('delegation') && !s.delegation && ext.disableDelegation) ext.disableDelegation();
    // 参照元・委任文言の印を付け外ししたら、印の Tab の止まり方を整え直す（参照元のタスクの後に入る）
    if ((changed.has('backref') || changed.has('definition') || changed.has('delegation')) && ext.applyKeyNav) ext.applyKeyNav();
    // 切り替えボタンの見た目（オン・オフ）を今の設定に合わせる（quickToggle がオフなら取り除く）
    if (ext.setupQuickToggles) ext.setupQuickToggles();
    // 定義語の付け外しで span.query が付け直され、今の1件の印が外れることがあるので数え直す
    if (ext.setupQueryNav) ext.setupQueryNav();
    return true;
  }

  /**
   * ポップアップ・詳細設定・他タブ同期からの設定変更を反映する共通ハンドラ。
   * 同一設定の重複通知（onMessage と storage.onChanged の両方）を抑止し、
   * 読書環境や表示スタイルのみの変更では本文の再解析を行わず高速に反映する。
   * @param {Object} rawNewSettings
   */
  function handleSettingsUpdate(rawNewSettings) {
    if (!rawNewSettings || typeof rawNewSettings !== 'object') return;
    const prevSettings = ext.settings || {};
    const nextSettings = Object.assign({}, prevSettings, rawNewSettings);

    const allKeys = new Set([...Object.keys(prevSettings), ...Object.keys(nextSettings)]);
    const changedKeys = [];
    allKeys.forEach((key) => {
      if (prevSettings[key] !== nextSettings[key]) {
        changedKeys.push(key);
      }
    });
    if (changedKeys.length === 0) return;

    const wasGlobal = !!prevSettings.global;
    const readingEnvChanged = changedKeys.some((key) => READING_ENV_KEYS.has(key));
    const onlyStyleChanged = wasGlobal && !!nextSettings.global && changedKeys.every((key) => STYLE_ONLY_KEYS.has(key));
    const partialOnly = wasGlobal && !!nextSettings.global && !onlyStyleChanged &&
      changedKeys.every((key) => STYLE_ONLY_KEYS.has(key) || PARTIAL_KEYS.has(key));

    ext.settings = nextSettings;
    // 条文比較表の入口（検索結果のチェック欄・題名の下のボタン・左下の欄）は本文と関わらないので、ここで出し入れする
    if (ext.setupCompareEntry) ext.setupCompareEntry(ext.settings);
    if (ext.setupFavoriteButton) ext.setupFavoriteButton(ext.settings);

    if (onlyStyleChanged || partialOnly) {
      if (ext.applyReadingEnv) {
        ext.applyReadingEnv(ext.settings);
      }
      document.body.dataset.highlightControl = ext.settings.highlightControl || 'subtle';
      document.body.classList.toggle('egov-ext-print-layout', !!ext.settings.printLayout);
      if (ext.applyDefinitionColor) {
        ext.applyDefinitionColor(ext.settings.definitionColor);
      }

      // 文字サイズ・行間・フォントが動的変更された場合、インデントの動的再計算と目次Scrollspyのリフレッシュを実行
      if (readingEnvChanged) {
        if (ext.settings.indentCorrection && ext.disableIndentConversion && ext.enableIndentConversion) {
          ext.disableIndentConversion();
          ext.enableIndentConversion();
        }
        if (ext.setupScrollspy && (ext.settings.jump || ext.settings.toc)) {
          ext.setupScrollspy();
        }
      }
      // 検索語の色を「消す」にしたら検索語ナビも出さない（戻したら出す）
      if (changedKeys.includes('highlightControl') && ext.setupQueryNav) ext.setupQueryNav();
      if (onlyStyleChanged) return;
      if (applyPartialToggles(changedKeys.filter((key) => PARTIAL_KEYS.has(key)))) return;
    }

    applySettings();
  }

  // メッセージ監視 (通信の受け口)
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request && request.type === 'SETTINGS_CHANGED') {
      handleSettingsUpdate(request.settings);
    }
  });

  // ストレージ変更監視（複数タブで条例ページを開いている場合もポップアップ変更を同期）
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'sync' && changes.egovSettings && changes.egovSettings.newValue) {
        handleSettingsUpdate(changes.egovSettings.newValue);
      }
    });
  }

  // 実行開始のトリガー
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(window.egovExt);
