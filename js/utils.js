/**
 * utils.js
 * 
 * 共通設定、非同期タスク制御、DOMユーティリティ、漢数字変換などの
 * 汎用ヘルパー関数および共有状態を管理するモジュール。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  /**
   * グローバルな設定状態を保持するオブジェクト。デフォルト値はすべて true（オン）。
   * @type {Object<string, boolean>}
   */
  ext.settings = {
    global: true,
    popup: true,
    definition: true,
    dim: true,
    conjunction: true,
    horizontal: true,
    halfToFull: true,
    highlightControl: 'subtle',
    printLayout: false,
    indentCorrection: true,
    definitionColor: '#6a4b8c',
    jump: true,
    toc: true,
    externalLaw: true,
    relatedReiki: true,
    delegation: true,
    backref: true,
    quickToggle: true,
    compare: true,
    queryNav: true,
    favorite: true,
    fontSize: 'default',
    lineHeight: 'default',
    fontFamily: 'ud-gothic'
  };

  /**
   * 16進数カラーコード（#RRGGBB または #RGB）を rgba(r, g, b, alpha) 文字列に変換するヘルパー関数
   * @param {string} hex - 16進数カラー文字列
   * @param {number} alpha - 不透明度（0〜1）
   * @returns {string} rgba文字列
   */
  ext.hexToRgba = function(hex, alpha) {
    if (!hex || typeof hex !== 'string') return `rgba(106, 75, 140, ${alpha})`;
    let c = hex.replace('#', '');
    if (c.length === 3) {
      c = c.split('').map(x => x + x).join('');
    }
    const r = parseInt(c.substring(0, 2), 16) || 0;
    const g = parseInt(c.substring(2, 4), 16) || 0;
    const b = parseInt(c.substring(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  };

  /**
   * 定義語ハイライト用のCSS変数をルート要素（:root）に適用する関数
   * @param {string} [color] - 適用するカラーコード
   */
  ext.applyDefinitionColor = function(color) {
    const safeColor = color || (ext.settings && ext.settings.definitionColor) || '#6a4b8c';
    const root = document.documentElement;
    if (root && root.style) {
      root.style.setProperty('--egov-def-color', safeColor);
      root.style.setProperty('--egov-def-bg', 'transparent');
      root.style.setProperty('--egov-def-bg-hover', 'transparent');
    }
  };

  /**
   * 読書環境の「フォント種類」の選択肢と、実際に使うフォントの並び（外部通信ゼロ、OSに入っているフォント）。
   * 半角の字がすべて全角のちょうど半分の幅になる本当の等幅フォントを先に並べ、どれも無いときだけ
   * ヒラギノにする。
   * - BIZ UDゴシック・BIZ UD明朝（Pなし）: Windows 10 以降は標準。Mac は追加が必要
   * - MS ゴシック・MS 明朝: Windows 標準
   * - Osaka−等幅（Osaka-Mono）: Mac で Font Book から追加したとき
   * - ヒラギノ: Mac 標準。全角の字は全角の幅でそろうが、半角の字は字ごとに幅が違う（「(」は全角の0.36、
   *   「1」は0.66）。本文の英数字は全角にし、号の見出しは幅を決めた箱に入れているので、縦の揃いは保たれる。
   *   OpenType の "hwid"（半角幅の字形）は全角の数字・かな・括弧まで半角幅にしてしまうので使えない。
   *   また、かなのカーニング（「し」「よ」が全角の0.94〜0.97になる）と Chrome の約物の詰め
   *   （text-spacing-trim）で字がずれるので、等幅のフォントを選んだときは両方を止める
   *   （html.egov-ext-monospace。css/style.css）。
   */
  ext.READING_FONT_FAMILIES = {
    'ud-gothic': '"BIZ UDGothic", "MS Gothic", "Osaka-Mono", "Osaka−等幅", "Hiragino Kaku Gothic ProN", monospace',
    'ud': '"BIZ UDGothic", "MS Gothic", "Osaka-Mono", "Osaka−等幅", "Hiragino Kaku Gothic ProN", monospace',
    'gothic': '"MS Gothic", "Osaka-Mono", "Osaka−等幅", "BIZ UDGothic", "Hiragino Kaku Gothic ProN", monospace',
    'mincho': '"BIZ UDMincho", "MS Mincho", "Hiragino Mincho ProN", serif'
  };

  /**
   * 読書環境カスタマイズ（フォント・文字サイズ・行間）用のCSS変数をルート要素（:root）に適用する関数
   * @param {Object} [options] - 設定オブジェクト
   */
  ext.applyReadingEnv = function(options) {
    const opts = options || ext.settings || {};
    const root = document.documentElement;
    if (!root || !root.style) return;

    // 1. フォントファミリー（外部通信ゼロ、OSローカル等幅フォントスタック）
    const fontMap = ext.READING_FONT_FAMILIES;
    if (opts.fontFamily && fontMap[opts.fontFamily]) {
      root.style.setProperty('--egov-font-family', fontMap[opts.fontFamily]);
      root.classList.add('egov-ext-monospace');
    } else {
      root.style.removeProperty('--egov-font-family');
      root.classList.remove('egov-ext-monospace');
    }

    // 2. 文字サイズ
    const sizeMap = {
      'medium': '1.15em',
      'large': '1.3em',
      'xlarge': '1.3em'
    };
    if (opts.fontSize && sizeMap[opts.fontSize]) {
      root.style.setProperty('--egov-font-size', sizeMap[opts.fontSize]);
    } else {
      root.style.removeProperty('--egov-font-size');
    }

    // 3. 行間
    const lineMap = {
      'relaxed': '1.85',
      'loose': '2.1'
    };
    if (opts.lineHeight && lineMap[opts.lineHeight]) {
      root.style.setProperty('--egov-line-height', lineMap[opts.lineHeight]);
    } else {
      root.style.removeProperty('--egov-line-height');
    }
  };

  /**
   * 非同期実行タスクの追跡管理オブジェクト（多重起動防止およびキャンセル排他制御用）
   * @type {Object<string, Object|null>}
   */
  ext.activeTasks = {
    horizontal: null,
    horizontal_leaf: null,
    dim: null,
    definitionExtract: null,
    definitionHighlight: null,
    halfToFull: null,
    half_to_full_leaf: null,
    conjunction: null,
    indent: null,
    externalLaw: null,
    relatedReiki: null,
    localRef: null
  };

  /**
   * 定義語キャッシュマップ
   * @type {Map<string, Object>}
   */
  ext.definitionMap = new Map();

  /**
   * 変更が加えられたDOM要素のセット
   * @type {Set<HTMLElement>}
   */
  ext.modifiedElements = ext.modifiedElements || new Set();

  /**
   * 対象要素の元のHTMLを保存する関数
   * @param {HTMLElement} element
   */
  ext.saveOriginalHTML = function(element) {
    if (!element) return;

    // 目次（サイドバー）の要素はイベントリスナ破壊防止のため、innerHTMLによる保存・復元の対象外とする
    if (element.closest && element.closest('.sidebar, #sidebar, .toc')) {
      return;
    }

    // ホバーポップアップ内のDOMは本文のクローンであり、次のホバーで丸ごと捨てられる。
    // 復元する必要がないうえ、modifiedElements は Set なので登録するとホバーの度に
    // 参照が積み上がって解放されなくなるため、退避対象から除外する。
    if (element.closest && element.closest('.egov-ext-popup')) {
      return;
    }

    // 親子要素の二重管理・復元競合を防ぐため、標準的な行コンテナ（最外ブロック）を特定して退避する
    // 条例Webアーカイブでは div[id^="l"]（パターンA）や div[id^="h:hL"]、div[id^="h:"]（パターンB）が行コンテナとなる
    const targetSelector = 'div[id^="l"], div[id^="h:hL"], div[id^="h:"]';

    const target = element.closest ? element.closest(targetSelector) : null;
    const actualElement = target || element;

    if (actualElement._egov_originalHTML === undefined) {
      actualElement._egov_originalHTML = actualElement.innerHTML;
      ext.modifiedElements.add(actualElement);
    }
  };

  /**
   * 保存されたすべての要素のHTMLを元に戻す関数
   */
  ext.restoreAllOriginalHTML = function() {
    if (ext.modifiedElements) {
      ext.modifiedElements.forEach(element => {
        if (element.isConnected && element._egov_originalHTML !== undefined) {
          if (element.innerHTML !== element._egov_originalHTML) {
            element.innerHTML = element._egov_originalHTML;
          }
        }
        delete element._egov_originalHTML;
      });
      ext.modifiedElements.clear();
    }
  };

  /**
   * ページ内に Shadow Root が存在するかどうかのフラグ。
   *
   * 現行の条例DB（jorei.slis.doshisha.ac.jp）は Shadow DOM を使用しないため常に false であり、
   * deepQuerySelectorAll / deepClosest は通常の querySelectorAll の高速パスのみを通る。
   * Shadow DOM への再帰探索フォールバックは、対象サイトの実装が将来変わった場合の
   * 保険として残してある（true にすればそのまま有効化される）。
   * @type {boolean}
   */
  ext.hasShadowRoots = false;

  /**
   * グローバルなDOM監視用Observer（content.jsで実体化）
   * @type {MutationObserver|null}
   */
  ext.globalDOMObserver = null;

  /**
   * 特定の非同期タスクを中断する関数
   * @param {string} name - タスク識別名
   */
  ext.cancelTask = function(name) {
    if (ext.activeTasks[name]) {
      ext.activeTasks[name].cancelled = true;
      ext.activeTasks[name] = null;
    }
  };

  /**
   * すべての非同期タスクを中断する関数
   */
  ext.cancelAllTasks = function() {
    Object.keys(ext.activeTasks).forEach(ext.cancelTask);
  };

  /**
   * 実行中のタスク（null なら空き）と、その後ろで順番を待つタスク。
   *
   * タスクは1つずつ順番に実行する。並走させると、各機能のチャンクが交互に走り、
   * 同じ行を「括弧薄字化が先・国の法令検出が後」の順で処理することが起きる。
   * 薄字化は括弧を別の span に切り出すので、「地方自治法（昭和22年法律第67号）第180条」が
   * 1つのテキストノードでなくなり、条番号付きの引用として検出できなくなっていた
   * （チャンクの大きさが機能ごとに違うため、長い条例の途中からだけ起き、他の機能の
   * ON/OFF で検出件数が数十件単位で揺れた）。content.js の呼び出し順がそのまま
   * 適用順になるよう、ここで直列化する。
   */
  let runningTask = null;
  const pendingTasks = [];

  /**
   * 暇な時間の残りがこれ（ms）を切ったら、続きは次の暇な時間に回す。
   *
   * 以前は1チャンク（100〜150要素）ごとに必ず requestIdleCallback を待っていたため、
   * 計算は数msで済むのにチャンクごとに約1フレーム待ち、2,604行の町税条例（約9,000要素）では
   * 機能1つに約1.7秒、全機能で約16秒かかっていた（計算そのものは合計約1.1秒）。
   * いまは暇な時間の残り（IdleDeadline.timeRemaining）がある限り続けて処理する。
   */
  const IDLE_SLACK_MS = 2;

  /** requestIdleCallback の無い環境で、setTimeout 1回あたりに続けて処理してよい時間（ms） */
  const TIMEOUT_BUDGET_MS = 10;

  /**
   * 列を止めている持ち主（null なら止めていない）。
   *
   * content.js の handleDynamicContent は、全機能の準備（各機能が処理する行を集めて列に入れる・
   * 本文全体を先に読む）を続けて行うと、長い例規で約0.3秒画面が止まる。準備の途中でブラウザに手番を返すが、
   * その間に分割処理の続きが走ると、後の機能の準備が読む本文が以前と変わり、結果が変わってしまう。
   * そこで準備の間は列を止め、続き（requestIdleCallback 等で待っている分）は止めた人が離すまで待たせる。
   * 列に入れたときにその場で始まる最初のチャンクは、以前と同じくその場で処理する。
   * @type {Object|null}
   */
  let queueHolder = null;
  /** 列が止まっている間に来た続き */
  const heldContinuations = [];

  /**
   * 列を止める（持ち主を渡す。後から止めた人が持ち主になる）
   * @param {Object} owner
   */
  ext.holdTaskQueue = function(owner) {
    queueHolder = owner;
  };

  /**
   * 列を離し、待たせていた続きを再開する（持ち主でなければ何もしない）
   * @param {Object} owner
   */
  ext.releaseTaskQueue = function(owner) {
    if (queueHolder !== owner) return;
    queueHolder = null;
    const pending = heldContinuations.splice(0);
    pending.forEach(fn => scheduleContinuation(fn));
  };

  /**
   * 分割処理の続きを、ブラウザの暇な時間に回す（列が止まっていれば離されるまで待たせる）
   * @param {Function} runNextChunk
   */
  function scheduleContinuation(runNextChunk) {
    const run = (deadline) => {
      if (queueHolder !== null) {
        heldContinuations.push(runNextChunk);
        return;
      }
      runNextChunk(deadline);
    };
    if (window.requestIdleCallback) {
      // 描画やスクロールが続いて暇にならないページでも止まらないよう、上限を設ける
      window.requestIdleCallback(run, { timeout: 1000 });
    } else {
      setTimeout(() => {
        const start = Date.now();
        run({ didTimeout: false, timeRemaining: () => Math.max(0, start + TIMEOUT_BUDGET_MS - Date.now()) });
      }, 0);
    }
  }

  function startNextPendingTask(deadline) {
    if (runningTask || pendingTasks.length === 0) return;
    runningTask = pendingTasks.shift();
    runningTask.runNextChunk(deadline);
  }

  /**
   * 要素配列を指定サイズのチャンクに分割し、非同期かつ非ブロッキングで処理を実行する
   * （他のタスクが実行中なら、その完了を待ってから始める）
   * @param {string} taskName - タスク識別名
   * @param {Array<HTMLElement>} items - 処理対象の要素配列
   * @param {Function} processFunc - 各要素に適用する個別処理関数
   * @param {number} chunkSize - 1チャンク内の処理要素数
   * @param {Function|null} onComplete - 完了時のコールバック
   * @returns {Object} キャンセル検知用の状態オブジェクト
   */
  ext.runTaskInChunks = function(taskName, items, processFunc, chunkSize = 150, onComplete = null) {
    ext.cancelTask(taskName);

    const state = { cancelled: false };
    ext.activeTasks[taskName] = state;

    let index = 0;
    let finished = false;
    function finish(deadline) {
      if (finished) return;
      finished = true;
      if (ext.activeTasks[taskName] === state) {
        ext.activeTasks[taskName] = null;
      }
      if (runningTask === state) {
        runningTask = null;
      }
      if (onComplete) onComplete(state);
      // 暇な時間が残っていれば、次のタスクもその中で始める
      startNextPendingTask(deadline);
    }

    function processRange(end) {
      for (let i = index; i < end; i++) {
        // 1要素の例外でタスクが終わらないと、後ろで待つ全タスクが止まるため、要素単位で握りつぶす
        try {
          processFunc(items[i]);
        } catch (e) {
          console.error(`egov-ext: Error in task "${taskName}":`, e);
        }
      }
      index = end;
    }

    /** 暇な時間の残りを返す（期限切れ・期限なしは 0） */
    function remaining(deadline) {
      if (!deadline || deadline.didTimeout || typeof deadline.timeRemaining !== 'function') return 0;
      return deadline.timeRemaining();
    }

    /**
     * 1チャンクを処理し、暇な時間（deadline）が残っていれば続けて処理する
     * @param {IdleDeadline|{timeRemaining: Function, didTimeout: boolean}} [deadline] - 無ければ1チャンクだけ
     */
    function runNextChunk(deadline) {
      if (state.cancelled) {
        finish(deadline);
        return;
      }

      // 自らのDOM変更によるMutationObserverの無限ループを防ぐため、チャンク処理中のみ一時的に監視を解除
      const wasObserving = ext.globalDOMObserver !== null && ext.globalDOMObserver !== undefined;
      if (wasObserving) {
        ext.globalDOMObserver.disconnect();
      }

      processRange(Math.min(index + chunkSize, items.length));
      // 暇な時間が残っている間は、小分けにして続ける（残りを確かめる間隔は1チャンクの1/5）
      const step = Math.max(1, Math.ceil(chunkSize / 5));
      while (index < items.length && !state.cancelled && remaining(deadline) > IDLE_SLACK_MS) {
        processRange(Math.min(index + step, items.length));
      }

      // チャンク処理終了後に監視を再開
      if (wasObserving && ext.reconnectDOMObserver) {
        ext.reconnectDOMObserver();
      }

      if (index < items.length && !state.cancelled) {
        scheduleContinuation(runNextChunk);
      } else {
        finish(deadline);
      }
    }
    state.runNextChunk = runNextChunk;

    // 空いていれば最初のチャンクをその場で処理する（短い条例は呼び出しの中で適用が終わる）
    pendingTasks.push(state);
    startNextPendingTask();
    return state;
  };

  /**
   * チャンク分割処理を Promise でラップした関数（async/await 順序制御用）
   * @param {string} taskName - タスク識別名
   * @param {Array<HTMLElement>} items - 処理対象の要素配列
   * @param {Function} processFunc - 各要素に適用する個別処理関数
   * @param {number} chunkSize - 1チャンク内の処理要素数
   * @returns {Promise<Object>} キャンセル検知用の状態オブジェクト
   */
  ext.runTaskInChunksPromise = function(taskName, items, processFunc, chunkSize = 150) {
    return new Promise((resolve) => {
      ext.runTaskInChunks(taskName, items, processFunc, chunkSize, (state) => {
        resolve(state);
      });
    });
  };

  /**
   * イベントの伝播経路（Shadow DOM を含む）を走査して、指定のセレクタにマッチする要素を見つける
   * @param {Event} event - ブラウザのイベントオブジェクト
   * @param {string} selector - 検索対象のCSSセレクタ
   * @returns {HTMLElement|null} マッチした最も近い要素、見つからない場合は null
   */
  ext.getComposedTarget = function(event, selector) {
    if (typeof event.composedPath === 'function') {
      const path = event.composedPath();
      for (let i = 0; i < path.length; i++) {
        const el = path[i];
        if (el && el.closest) {
          const found = el.closest(selector);
          if (found) return found;
        }
      }
    }
    return event.target && event.target.closest ? event.target.closest(selector) : null;
  };

  /**
   * Shadow DOM の境界を超えて親要素を遡り、指定のセレクタにマッチする要素を見つける
   * @param {HTMLElement} element - 探索の起点となるDOM要素
   * @param {string} selector - 検索対象のCSSセレクタ
   * @returns {HTMLElement|null} マッチした要素、見つからない場合は null
   */
  ext.deepClosest = function(element, selector) {
    let curr = element;
    while (curr) {
      if (curr.closest) {
        const found = curr.closest(selector);
        if (found) return found;
      }
      const root = curr.getRootNode ? curr.getRootNode() : null;
      if (root && root.host) {
        curr = root.host;
      } else {
        break;
      }
    }
    return null;
  };

  /**
   * Shadow DOM の境界を越えて、すべての要素を再帰的に検索するディープクエリ関数 (カプセル化対策 - 高速化版)
   * @param {HTMLElement} root - 探索開始ノード
   * @param {string} selector - CSSセレクタ
   * @returns {HTMLElement[]} マッチした要素の配列
   */
  ext.deepQuerySelectorAll = function(root, selector) {
    const results = [];
    if (!root) return results;

    // 高速化パス: ページ内に Shadow Root が見つかっていない場合、
    // または検索元ノードが条例本文やサイドバー配下であることが明確な場合は、通常の querySelectorAll を使用する
    const isMainOrSidebar = root.closest && (
      root.closest('.reiki-detail') || 
      root.closest('#primary') || 
      root.closest('#primaryInner2') || 
      root.closest('div[id^="l"]') || 
      root.closest('div[id^="h:"]') || 
      root.closest('.sidebar') || 
      root.closest('#sidebar') || 
      root.closest('.toc')
    );

    if (!ext.hasShadowRoots || isMainOrSidebar) {
      if (root.querySelectorAll) {
        try {
          const matches = root.querySelectorAll(selector);
          return Array.from(matches);
        } catch (e) {}
      }
      return results;
    }

    // 従来の再帰的探索フォールバック（Shadow DOM が存在する可能性のあるエリア用）
    if (root.querySelectorAll) {
      try {
        const matches = root.querySelectorAll(selector);
        for (let i = 0; i < matches.length; i++) {
          results.push(matches[i]);
        }
      } catch (e) {}
    }
    
    function findShadows(node) {
      if (!node) return;
      
      if (node.shadowRoot) {
        try {
          const matches = node.shadowRoot.querySelectorAll(selector);
          for (let i = 0; i < matches.length; i++) {
            if (!results.includes(matches[i])) {
              results.push(matches[i]);
            }
          }
        } catch (e) {}
        findShadows(node.shadowRoot);
      }
      
      let child = node.firstElementChild;
      while (child) {
        findShadows(child);
        child = child.nextElementSibling;
      }
    }
    
    findShadows(root);
    return results;
  };

  /**
   * 現在表示されているページが条例本文表示ページであるかをURLおよびDOM構造から厳密に判定する関数
   * 条例Webアーカイブデータベースにおいて、条例本文ページは必ず /reiki/{id} 形式のURLを持ちます。
   * トップページ（/）、検索結果一覧（/search）、例規集一覧（/list）、使い方（/help）等では絶対に false を返します。
   * @returns {boolean} 条例本文表示ページの場合は true、それ以外は false
   */
  ext.checkIfLawPage = function() {
    const url = (typeof window !== 'undefined' && window.location) ? window.location.href : '';
    // /reiki/{id} 形式または /reiki/ を含むURLのみを対象とする
    const isUrlMatch = /\/reiki\/[a-zA-Z0-9_-]+/.test(url) || url.includes('/reiki/');
    if (!isUrlMatch) {
      return false;
    }

    // URLが条例ページの場合、DOMに条例本文コンテナが描画されているかチェック
    const hasLawDOM = ext.getLawBody();
    return hasLawDOM !== null;
  };

  /**
   * 漢数字の文字列をアラビア数字の数値文字列に変換する関数
   * 例: "百二十三" -> "123", "二〇二六" -> "2026"
   * @param {string} kanjiStr - 対象の漢数字文字列
   * @returns {string} 置換後のアラビア数値文字列
   */
  ext.kanjiToArabic = function(kanjiStr) {
    if (!kanjiStr) return '';
    
    const kanjiMap = {
      '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4,
      '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
      '０': 0, '１': 1, '２': 2, '３': 3, '４': 4,
      '５': 5, '６': 6, '７': 7, '８': 8, '９': 9
    };
    
    const units = {
      '十': 10,
      '百': 100,
      '千': 1000
    };
    
    const largeUnits = {
      '万': 10000,
      '億': 100000000,
      '兆': 1000000000000
    };

    // 桁区切り単位（十、百、千、万等）が含まれているかチェック
    let hasUnit = false;
    for (let key in units) {
      if (kanjiStr.includes(key)) hasUnit = true;
    }
    for (let key in largeUnits) {
      if (kanjiStr.includes(key)) hasUnit = true;
    }

    // 単位なし（単なる数字の羅列、例: 年号「二〇二六」や枝番「一二」など）
    if (!hasUnit) {
      let result = '';
      for (let i = 0; i < kanjiStr.length; i++) {
        const char = kanjiStr[i];
        if (kanjiMap[char] !== undefined) {
          result += kanjiMap[char];
        } else {
          result += char;
        }
      }
      return result;
    }

    // 単位あり（例: 百二十三, 二万五千など）の解析
    let total = 0;
    let currentSection = 0; // 万、億などの単位で区切られた現在の区間
    let currentNum = 0;

    for (let i = 0; i < kanjiStr.length; i++) {
      const char = kanjiStr[i];
      if (kanjiMap[char] !== undefined) {
        currentNum = kanjiMap[char];
      } else if (units[char] !== undefined) {
        const unitVal = units[char];
        if (currentNum === 0) currentNum = 1; // "十"は"一十"の意味
        currentSection += currentNum * unitVal;
        currentNum = 0;
      } else if (largeUnits[char] !== undefined) {
        const largeUnitVal = largeUnits[char];
        if (currentNum > 0) {
          currentSection += currentNum;
        }
        if (currentSection === 0) currentSection = 1;
        total += currentSection * largeUnitVal;
        currentSection = 0;
        currentNum = 0;
      }
    }

    if (currentNum > 0) {
      currentSection += currentNum;
    }
    total += currentSection;

    return total.toString();
  };

  /**
   * アラビア数字を法制執務形式の漢数字に変換する関数
   * 例: 22 -> "二十二", 67 -> "六十七", 201 -> "二百一"
   * @param {number|string} num
   * @returns {string} 漢数字文字列
   */
  ext.arabicToKanji = function(num) {
    const n = parseInt(num, 10);
    if (isNaN(n) || n < 0) return String(num || '');
    if (n === 0) return '〇';

    const digits = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    const units = ['', '十', '百', '千'];
    const largeUnits = ['', '万', '億'];

    let result = '';
    let temp = n;
    let largeIdx = 0;

    while (temp > 0) {
      const part = temp % 10000;
      if (part > 0) {
        let partStr = '';
        let pTemp = part;
        for (let i = 0; i < 4 && pTemp > 0; i++) {
          const d = pTemp % 10;
          if (d > 0) {
            const unit = units[i];
            const digitStr = (d === 1 && i > 0) ? '' : digits[d];
            partStr = digitStr + unit + partStr;
          }
          pTemp = Math.floor(pTemp / 10);
        }
        result = partStr + largeUnits[largeIdx] + result;
      }
      temp = Math.floor(temp / 10000);
      largeIdx++;
    }

    return result;
  };

  /**
   * 算用数字を含む公布法令番号を e-Gov 法令API のキー形式である漢数字形式に変換する関数
   * 例: "昭和22年法律第67号" -> "昭和二十二年法律第六十七号"
   * 例: "平成15年法律第57号" -> "平成十五年法律第五十七号"
   * 例: "令和元年政令第1号"   -> "令和元年政令第一号"
   * @param {string} rawLawNum
   * @returns {string} 漢数字形式の公布番号
   */
  ext.toKanjiLawNum = function(rawLawNum) {
    if (!rawLawNum || typeof rawLawNum !== 'string') return '';
    let str = rawLawNum.trim();
    str = str.replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0));

    const regex = /(明治|大正|昭和|平成|令和)\s*(元|[0-9]+|[〇一二三四五六七八九十百千万]+)\s*年\s*([^\s0-9第〇一二三四五六七八九十百千万]+?)\s*(?:第\s*)?([0-9]+|[〇一二三四五六七八九十百千万]+)\s*号?/i;
    const match = str.match(regex);
    if (!match) return str;

    const era = match[1];
    let year = match[2];
    const type = match[3].trim();
    let num = match[4];

    let yearKanji = year;
    if (year === '元') {
      yearKanji = '元';
    } else if (/^[0-9]+$/.test(year)) {
      yearKanji = ext.arabicToKanji(year);
    }

    let numKanji = num;
    if (/^[0-9]+$/.test(num)) {
      numKanji = ext.arabicToKanji(num);
    }

    return `${era}${yearKanji}年${type}第${numKanji}号`;
  };

  /**
   * 半角アラビア数字を全角アラビア数字に変換する関数
   * 例: "123" -> "１２３"
   * @param {string|number} numStr - 置換前の半角文字列または数値
   * @returns {string} 全角数値文字列
   */
  ext.toFullWidthArabic = function(numStr) {
    if (!numStr) return '';
    return numStr.toString().replace(/[0-9]/g, function(s) {
      return String.fromCharCode(s.charCodeAt(0) + 0xFEE0);
    });
  };

  /**
   * 全角アラビア数字を半角アラビア数字に変換する関数
   * 例: "１２３" -> "123"
   * @param {string|number} numStr - 置換前の全角文字列または数値
   * @returns {string} 半角数値文字列
   */
  ext.toHalfWidthArabic = function(numStr) {
    if (!numStr) return '';
    return numStr.toString().replace(/[\uff10-\uff19]/g, function(s) {
      return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
    });
  };

  /**
   * 法令番号（公布番号）を比較・照合可能な標準キー形式に正規化する関数
   * 漢数字表記（昭和二十二年法律第六十七号）と算用数字表記（昭和22年法律第67号）を
   * 同一の「昭和-22-法律-67」のような標準形式に変換します。
   *
   * @param {string} lawNumStr - 対象の法令番号文字列
   * @returns {string} 正規化されたキー
   */
  ext.normalizeLawNum = function(lawNumStr) {
    if (!lawNumStr || typeof lawNumStr !== 'string') return '';

    // トリムと全角数字の半角化
    let str = lawNumStr.trim();
    str = str.replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0));

    // 元号 + 年 + 法令種別 + 号 の解析
    // 例: 昭和22年法律第67号, 昭和二十二年法律第六十七号, 令和元年政令第1号, 平成12年内閣府令第5号など
    const regex = /(明治|大正|昭和|平成|令和)\s*(元|[0-9]+|[〇一二三四五六七八九十百千万]+)\s*年\s*([^\s0-9第〇一二三四五六七八九十百千万]+?)\s*(?:第\s*)?([0-9]+|[〇一二三四五六七八九十百千万]+)\s*号?/i;
    const match = str.match(regex);
    if (match) {
      const era = match[1];
      let year = match[2];
      if (year === '元') {
        year = '1';
      } else if (/[〇一二三四五六七八九十百千万]/.test(year)) {
        year = ext.kanjiToArabic ? ext.kanjiToArabic(year) : year;
      }
      const type = match[3].trim();
      let num = match[4];
      if (/[〇一二三四五六七八九十百千万]/.test(num)) {
        num = ext.kanjiToArabic ? ext.kanjiToArabic(num) : num;
      }
      return `${era}-${year}-${type}-${num}`;
    }

    return str.replace(/\s+/g, '').replace(/第/g, '').replace(/号/g, '');
  };

  /**
   * 漢数字または全角数字を含む条番号文字列を正規化キーに変換する
   * 例: '1' -> '1', '１２' -> '12', '十二' -> '12', '第12条の2' -> '12-2', '12_2' -> '12-2', '12-3-4' -> '12-3-4'
   * 附則・別表・様式のエイリアスもサポート:
   * '附則' -> 'suppl', '別表1' -> 'table-1', '様式第1号' -> 'form-1'
   * @param {string} raw
   * @returns {string|null}
   */
  ext.normalizeArticleKey = function(raw) {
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

    // 数字とハイフンのみを取り出す（枝番が複数続く場合も対応）
    const m = s.match(/^(\d+(?:-\d+)*)/);
    if (m) {
      return m[1];
    }
    return null;
  };

  /**
   * 右下に出す自作UI（「元の位置へ戻る」ボタン）の入れ物を取得または作成する関数
   * @returns {HTMLElement} ヘッダーのコンテナDIV要素
   */
  ext.getOrCreateHeaderContainer = function() {
    let container = document.getElementById('egov-ext-header-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'egov-ext-header-container';
      container.className = 'egov-ext-header-container';
      document.body.appendChild(container);
    }
    return container;
  };

  /**
   * 空になったヘッダーコンテナをDOMから削除する関数
   */
  ext.checkAndRemoveHeaderContainer = function() {
    const container = document.getElementById('egov-ext-header-container');
    if (container && container.children.length === 0) {
      container.remove();
    }
  };

  /* ---------------------------------------------------------------------------
   * ボタンの説明（マウスを乗せたときの短い説明）
   *
   * 拡張機能が置いたボタン（切り替えボタン・条文ジャンプ・定義語一覧・戻る・条文比較）に、
   * 何をするボタンかを出す。ブラウザ標準の title は出るまで約1秒かかり気づかれにくいので、
   * title は使わず data-egov-hint に持たせ、約0.35秒で吹き出しと同じ色合いの札を出す。
   * 改行（\n）で2行目に今の状態などを書ける。
   * ------------------------------------------------------------------------- */
  const HINT_ID = 'egov-ext-hint';
  const HINT_DELAY_MS = 350;
  const hintState = { installed: false, anchor: null, pending: null, timer: null };

  function hintAnchorOf(target) {
    return target && target.closest ? target.closest('[data-egov-hint]') : null;
  }

  function positionHint(tip, anchor) {
    const r = anchor.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const gap = 8;
    // 前に出した位置のままだと、右端で狭められた幅を測ってしまうので、左上に置いてから測る
    tip.style.left = '0px';
    tip.style.top = '0px';
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    // 画面の上半分のボタン（ヘッダー等）は下に、下半分のボタン（右下に浮いているボタン等）は上に出す
    const below = r.bottom + gap;
    const above = r.top - gap - th;
    const preferAbove = r.top + r.height / 2 > vh / 2;
    let top = preferAbove ? above : below;
    if (top < gap) top = below;
    else if (top + th > vh - gap) top = above;
    let left = r.left + r.width / 2 - tw / 2;
    left = Math.max(gap, Math.min(left, vw - gap - tw));
    tip.style.top = `${Math.round(top)}px`;
    tip.style.left = `${Math.round(left)}px`;
  }

  function showHint(anchor) {
    const text = anchor.getAttribute('data-egov-hint');
    if (!text || !anchor.isConnected) return;
    let tip = document.getElementById(HINT_ID);
    if (!tip) {
      tip = document.createElement('div');
      tip.id = HINT_ID;
      tip.className = 'egov-ext-hint';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    // 1行目は見出し（太字）、2行目からは説明
    tip.textContent = '';
    text.split('\n').forEach((line, i) => {
      const row = document.createElement('div');
      row.className = i === 0 ? 'egov-ext-hint__head' : 'egov-ext-hint__line';
      row.textContent = line;
      tip.appendChild(row);
    });
    tip.classList.add('is-visible');
    positionHint(tip, anchor);
    hintState.anchor = anchor;
    anchor.setAttribute('aria-describedby', HINT_ID);
  }

  function hideHint() {
    clearTimeout(hintState.timer);
    hintState.timer = null;
    hintState.pending = null;
    const tip = document.getElementById(HINT_ID);
    if (tip) tip.classList.remove('is-visible');
    if (hintState.anchor && hintState.anchor.getAttribute('aria-describedby') === HINT_ID) {
      hintState.anchor.removeAttribute('aria-describedby');
    }
    hintState.anchor = null;
  }
  ext.hideHint = hideHint;

  function scheduleHint(anchor, delay) {
    clearTimeout(hintState.timer);
    hintState.pending = anchor;
    hintState.timer = setTimeout(() => {
      hintState.timer = null;
      hintState.pending = null;
      showHint(anchor);
    }, delay);
  }

  function installHintListeners() {
    if (hintState.installed) return;
    hintState.installed = true;
    document.addEventListener('mouseover', (e) => {
      const anchor = hintAnchorOf(e.target);
      // 同じボタンの中（文字・点）を動いているだけなら、出したまま・待ったまま
      if (anchor === (hintState.anchor || hintState.pending)) return;
      hideHint();
      if (anchor) scheduleHint(anchor, HINT_DELAY_MS);
    }, true);
    document.addEventListener('mouseout', (e) => {
      const anchor = hintAnchorOf(e.target);
      if (!anchor) return;
      // 同じボタンの中（文字・点）へ移っただけなら出したまま
      if (e.relatedTarget && anchor.contains(e.relatedTarget)) return;
      hideHint();
    }, true);
    // キーボードで止まったときも出す（入力欄は打っている字を隠さないよう出さない）
    document.addEventListener('focusin', (e) => {
      const anchor = hintAnchorOf(e.target);
      if (!anchor || /^(INPUT|TEXTAREA|SELECT)$/.test(anchor.tagName)) return;
      let visible = true;
      try { visible = anchor.matches(':focus-visible'); } catch (err) { /* 古い環境 */ }
      if (visible) scheduleHint(anchor, 0);
    }, true);
    document.addEventListener('focusout', (e) => {
      if (hintAnchorOf(e.target) === hintState.anchor) hideHint();
    }, true);
    document.addEventListener('mousedown', hideHint, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideHint(); }, true);
    window.addEventListener('scroll', hideHint, true);
    window.addEventListener('blur', hideHint);
  }

  /**
   * 要素にボタンの説明を付ける（変わったときに呼び直してよい）。
   * ブラウザ標準の説明と二重に出ないよう、title は外す。
   * @param {HTMLElement} el
   * @param {string} text - 説明。改行（\n）で行を分ける。空なら説明を外す
   */
  ext.setHint = function(el, text) {
    if (!el) return;
    el.removeAttribute('title');
    if (!text) {
      el.removeAttribute('data-egov-hint');
      if (hintState.anchor === el) hideHint();
      return;
    }
    if (el.getAttribute('data-egov-hint') !== text) el.setAttribute('data-egov-hint', text);
    if (hintState.anchor === el) showHint(el);
    installHintListeners();
  };

  /* ---------------------------------------------------------------------------
   * ホバーポップアップ共通基盤
   *
   * 参照条文プレビュー（refer_popup.js）と定義語ホバー辞書（definition.js）は
   * 表示するDOMの中身が違うだけで、生成・遅延制御・位置決め・非表示は同一である。
   * 両者の差異が広がるのを防ぐため、共通処理をここに集約する。
   * ------------------------------------------------------------------------- */

  /**
   * ポップアップとアンカー（リンク・定義語）との間隔（px）
   * @type {number}
   */
  const POPUP_GAP = 8;

  /**
   * ポップアップをビューポート端から離す最小マージン（px）
   * @type {number}
   */
  const POPUP_VIEWPORT_MARGIN = 10;

  /**
   * ポップアップ用のDIV要素を取得する。未作成、またはSPA遷移などで
   * DOMから切り離されてしまった場合は再作成して body に追加する。
   * @param {HTMLElement|null} current - 現在保持している要素の参照
   * @param {string} className - 付与するクラス名（スペース区切り可）
   * @returns {HTMLElement} ポップアップ要素
   */
  ext.ensurePopupEl = function(current, className) {
    if (current && document.body.contains(current)) return current;
    const el = document.createElement('div');
    el.className = className;
    document.body.appendChild(el);
    return el;
  };

  /**
   * ポップアップの内容を、スクロール可能な内側ラッパーごと差し替える。
   *
   * 矢印（caret）はポップアップの外側に疑似要素で描かれるため、ポップアップ本体に
   * overflow を持たせると切り取られてしまう。スクロールは内側のラッパーが担当する。
   *
   * @param {HTMLElement} el - ポップアップ要素
   * @param {...Node} nodes - 内容として挿入するノード
   * @returns {HTMLElement} 生成されたスクロールラッパー要素
   */
  ext.setPopupContent = function(el, ...nodes) {
    el.textContent = '';
    const scroll = document.createElement('div');
    scroll.className = 'egov-ext-popup__scroll';
    nodes.forEach(node => scroll.appendChild(node));
    // 本文から複製した行に付いてくる参照元の印（backref.js が行の末尾に足す「↩3」）は吹き出しに出さない
    scroll.querySelectorAll('.egov-ext-backref-btn').forEach(btn => btn.remove());
    el.appendChild(scroll);
    ext.applyTextConversionsToPopup(scroll);
    return scroll;
  };

  /**
   * 吹き出しの中身にも、本文と同じ表記の変換（横書き・半角→全角）をかける。
   *
   * 本文から複製した中身は変換済みだが、他例規（Solr から取った本文）や国の法令（e-Gov の XML）は
   * 変換されておらず、本文は「昭和２８年法律第１８２号」なのに吹き出しは「昭和28年法律第182号」と
   * 表記がそろっていなかった。すべての吹き出しがここを通るので、ここで一度だけかける
   * （変換済みのテキストにかけても結果は変わらない）。
   * @param {HTMLElement} root
   */
  ext.applyTextConversionsToPopup = function(root) {
    if (!root || !ext.settings || !ext.settings.global) return;
    try {
      if (ext.settings.horizontal && ext.applyHorizontalConversion) ext.applyHorizontalConversion(root);
      if (ext.settings.halfToFull && ext.applyHalfToFullConversion) ext.applyHalfToFullConversion(root);
    } catch (e) {
      console.error('egov-ext: Error converting popup text:', e);
    }
  };

  /**
   * 吹き出しの見出しに置く「ジャンプ」ボタンを作る（定義語・例規内参照の吹き出しで共通）。
   * 吹き出しの中身は複製せずに差し込むので、ボタンに直接つけたリスナーがそのまま効く。
   * @param {Object} options
   * @param {string} options.label - ボタンの文言
   * @param {string} options.title - title / aria-label
   * @param {Function} options.onJump - 押されたときの処理
   * @returns {HTMLButtonElement}
   */
  ext.createPopupJumpButton = function(options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'egov-ext-popup-jump-btn';
    btn.title = options.title || options.label;
    btn.setAttribute('aria-label', options.title || options.label);
    // 下向きの矢印（この場所へ移動）
    btn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>';
    const span = document.createElement('span');
    span.textContent = options.label;
    btn.appendChild(span);
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options.onJump();
    });
    return btn;
  };

  /**
   * ポップアップをアンカー要素に対して配置する。
   *
   * 下側に収まらない場合は上側へフリップし、上下いずれにも収まらない場合は
   * ビューポート内にクランプする。左右も同様にビューポート内へ収める。
   * 配置方向は data-placement 属性に反映され、CSS側の矢印（caret）の向きに使われる。
   *
   * @param {HTMLElement} el - 配置対象のポップアップ要素
   * @param {DOMRect|HTMLElement} targetOrRect - アンカー要素またはその getBoundingClientRect() の結果
   */
  ext.positionPopup = function(el, targetOrRect) {
    if (!el || !targetOrRect) return;

    // targetOrRect が HTMLElement の場合は getBoundingClientRect() を取得する防護策
    let rect = targetOrRect;
    if (typeof targetOrRect.getBoundingClientRect === 'function') {
      rect = targetOrRect.getBoundingClientRect();
    }

    // 表示前にサイズを確定させる。visibility:hidden のまま可視化しておくことで、
    // 一度だけのレイアウト計測でフリップ判定と座標決定の両方をまかなう。
    el.classList.add('measuring');

    const popupWidth = el.offsetWidth;
    const popupHeight = el.offsetHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;

    // --- 垂直方向: 下に収まらなければ上へフリップする ---
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    const needed = popupHeight + POPUP_GAP;

    let placement;
    let top;
    if (spaceBelow >= needed || spaceBelow >= spaceAbove) {
      placement = 'bottom';
      top = rect.bottom + POPUP_GAP;
    } else {
      placement = 'top';
      top = rect.top - popupHeight - POPUP_GAP;
    }
    // どちらにも収まらない場合に備えてビューポート内へクランプする
    const maxTop = viewportHeight - popupHeight - POPUP_VIEWPORT_MARGIN;
    top = Math.max(POPUP_VIEWPORT_MARGIN, Math.min(top, maxTop));

    // --- 水平方向: 画面右半分のアンカーは右端揃えにして画面外へのはみ出しを避ける ---
    let left = (rect.left > viewportWidth / 2) ? (rect.right - popupWidth) : rect.left;
    const maxLeft = viewportWidth - popupWidth - POPUP_VIEWPORT_MARGIN;
    left = Math.max(POPUP_VIEWPORT_MARGIN, Math.min(left, maxLeft));

    el.dataset.placement = placement;
    el.style.left = `${left + window.scrollX}px`;
    el.style.top = `${top + window.scrollY}px`;

    // 矢印（caret）をアンカーの中心に合わせる。ポップアップ左端からの相対位置で指定し、
    // 角丸に食い込まないよう両端16pxの範囲内にクランプする。
    const anchorCenter = rect.left + rect.width / 2;
    const caretOffset = Math.max(16, Math.min(anchorCenter - left, popupWidth - 16));
    el.style.setProperty('--egov-popup-caret', `${caretOffset}px`);

    el.classList.remove('measuring');
  };

  /**
   * ポップアップを表示状態にする
   * @param {HTMLElement} el - ポップアップ要素
   */
  ext.showPopup = function(el) {
    if (el) el.classList.add('visible');
  };

  /**
   * ポップアップを非表示にし、内容の再構築判定に使うキーをクリアする
   * @param {HTMLElement|null} el - ポップアップ要素
   */
  ext.hidePopup = function(el) {
    if (!el) return;
    el.classList.remove('visible');
    el.dataset.activeKey = '';
  };

  /**
   * 本文の印からフォーカスが外れたとき（focusout）、吹き出しを閉じずに残すべきかを返す。
   *
   * 印を一度押すと印にフォーカスが残り、その後に吹き出しの中のリンク（「e-Gov法令検索で確認する」等）を
   * 押すと、押し下げた時点で印の focusout が起きる。ここで吹き出しを閉じると、押し上げた位置が
   * 吹き出しの下の本文になってクリックが成り立たず、リンクが開かなかった。
   * フォーカスの移り先が吹き出しの中のとき、または吹き出しの上にマウスがあるとき
   * （押した所がフォーカスを受けない字でも）は残す。マウスで離れたときは mouseout の側で閉じる。
   * @param {FocusEvent} e - focusout のイベント
   * @param {HTMLElement|null} popupEl - 吹き出しの要素
   * @returns {boolean}
   */
  ext.isFocusStayingWithPopup = function(e, popupEl) {
    if (!popupEl) return false;
    const to = e && e.relatedTarget;
    if (to && (to === popupEl || (popupEl.contains && popupEl.contains(to)))) return true;
    if (!popupEl.classList || !popupEl.classList.contains('visible')) return false;
    try {
      return !!(popupEl.matches && popupEl.matches(':hover'));
    } catch (err) {
      return false;
    }
  };

  /**
   * ホバー意図（hover intent）を判定してポップアップの表示・非表示を制御するコントローラを生成する。
   *
   * リンクの上をマウスが通過しただけでポップアップが明滅するのを防ぐため表示を遅らせ、
   * ポップアップ本体へマウスを移す猶予を作るため非表示も遅らせる。
   * 既に表示中に同種の別ターゲットへ移った場合は、待たされる感覚を避けて即座に差し替える。
   *
   * @param {Object} options
   * @param {Function} options.getEl - 現在のポップアップ要素を返す関数
   * @param {Function} options.onShow - 表示時に呼ばれる関数。引数はホバー対象要素
   * @param {number} [options.enterDelay=180] - 表示までの遅延（ミリ秒）
   * @param {number} [options.leaveDelay=150] - 非表示までの遅延（ミリ秒）
   * @returns {{enter: Function, leave: Function, cancel: Function}} コントローラ
   */
  ext.createHoverIntent = function(options) {
    const enterDelay = options.enterDelay != null ? options.enterDelay : 180;
    const leaveDelay = options.leaveDelay != null ? options.leaveDelay : 150;

    let enterTimer = null;
    let leaveTimer = null;

    function clearTimers() {
      if (enterTimer) { clearTimeout(enterTimer); enterTimer = null; }
      if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null; }
    }

    return {
      /**
       * ホバー対象に入ったことを通知する
       * @param {HTMLElement} target - ホバーされた要素
       */
      enter(target) {
        clearTimers();
        const el = options.getEl();
        // 既に別の内容を表示中なら、遅延を挟まず即座に差し替える
        if (el && el.classList.contains('visible')) {
          options.onShow(target);
          return;
        }
        enterTimer = setTimeout(() => {
          enterTimer = null;
          options.onShow(target);
        }, enterDelay);
      },

      /**
       * ポップアップ本体にマウスが入ったことを通知し、進行中の非表示待ちを取り消す。
       * アンカーとポップアップの間には隙間があるため、そこを横切る間に走り出した
       * 非表示タイマーをここで止めないと、ポップアップ上にいるのに消えてしまう。
       */
      hold() {
        clearTimers();
      },

      /**
       * ホバー対象から離れたことを通知する（猶予後に非表示）
       */
      leave() {
        clearTimers();
        leaveTimer = setTimeout(() => {
          leaveTimer = null;
          ext.hidePopup(options.getEl());
        }, leaveDelay);
      },

      /**
       * タイマーを破棄して即座に非表示にする（設定OFF・ページ遷移時など）
       */
      cancel() {
        clearTimers();
        ext.hidePopup(options.getEl());
      }
    };
  };

  /**
   * ポップアップ表示用にDOM要素（見出しと本文）をインライン化・成形する共通関数
   * @param {HTMLElement} container - 成形対象のコンテナ要素
   */
  ext.formatInlinePreview = function(container) {
    const titles = container.querySelectorAll('._div_ArticleTitle, .ArticleTitle, .paragraphtitle');
    titles.forEach(t => {
      t.classList.add('egov-ext-inline');
      let hasInnerDiv = false;
      Array.from(t.children).forEach(child => {
         if (child.tagName.toLowerCase() === 'div') {
           child.classList.add('egov-ext-inline');
           hasInnerDiv = true;
         }
      });
      if (!hasInnerDiv) {
        if (!t.textContent.includes('　')) {
          const space = document.createElement('span');
          space.textContent = '　';
          t.appendChild(space);
        }
      }
    });

    const sentences = container.querySelectorAll('._div_ParagraphSentence, .ParagraphSentence, ._div_ItemSentence, .ItemSentence, ._div_Sentence, .Sentence, .sentence');
    sentences.forEach(s => {
      const text = s.textContent.trim();
      if (!/^[0-9０-９]/.test(text)) {
        s.classList.add('egov-ext-inline');
        s.querySelectorAll('br').forEach(br => br.remove());
      }
    });
  };

  /**
   * 条例本文が表示されるコンテナ要素を取得する関数
   * @returns {HTMLElement|null} コンテナ要素
   */
  ext.getLawBody = function() {
    // 検索結果カードや抜粋コンテナ内の要素であるかを判定するヘルパー（誤爆防止）
    const isInsideSearchResult = (el) => {
      if (!el || !el.closest) return false;
      return el.closest('.result-card, .result-list, .reiki-content, .search, .reiki-entry, .hl') !== null;
    };

    // 1. 標準的な既知のコンテナIDを検索（検索結果カード内の抜粋は除外）
    const primaryInner2 = document.getElementById('primaryInner2');
    if (primaryInner2 && !isInsideSearchResult(primaryInner2)) return primaryInner2;

    const primary = document.getElementById('primary');
    if (primary && !isInsideSearchResult(primary)) return primary;

    // 条例詳細専用コンテナ（.reiki-detail）が存在する場合はその中を優先探索
    const reikiDetail = document.querySelector('.reiki-detail');
    const rootSearch = reikiDetail || document;

    // 2. もし見つからない場合、パターンB（d1-law）の要素（h:hL...）から親を遡って特定
    const anyPatternBEl = rootSearch.querySelector('div[id^="h:"]');
    if (anyPatternBEl && !isInsideSearchResult(anyPatternBEl)) {
      let parent = anyPatternBEl.parentElement;
      while (parent && parent !== document.body) {
        if (parent.id && (parent.id.includes('content') || parent.id.includes('inner') || parent.id.includes('main') || parent.id.includes('primary') || parent.id.includes('Body'))) {
          return parent;
        }
        parent = parent.parentElement;
      }
      return anyPatternBEl.parentElement || document.body;
    }

    // 3. パターンA（g-reiki）の要素（l...）から親を遡って特定
    const patternAElements = rootSearch.querySelectorAll('div[id^="l"]');
    for (const anyPatternAEl of patternAElements) {
      if (isInsideSearchResult(anyPatternAEl)) continue;
      let parent = anyPatternAEl.parentElement;
      while (parent && parent !== document.body) {
        if (parent.id && (parent.id.includes('content') || parent.id.includes('inner') || parent.id.includes('main') || parent.id.includes('primary') || parent.id.includes('Body'))) {
          return parent;
        }
        parent = parent.parentElement;
      }
      return anyPatternAEl.parentElement || document.body;
    }

    // 4. 行の id がどちらの形でもない例規（`<div id="at1cl1">`、id の無い `<p>` だけの本文等）。
    //    本文の器の中に、題名の行か「第N条」で始まる行があるときだけ本文とみなす（描き終わる前は null のまま）
    const content = reikiDetail ? reikiDetail.querySelector('#content') : null;
    if (content && !isInsideSearchResult(content) && looksLikeLawText(content)) return content;

    return null;
  };

  /** 行の id で見分けられない本文を探すとき、頭から何行まで見るか */
  const LAW_TEXT_PROBE_LIMIT = 60;

  function looksLikeLawText(content) {
    if (content.querySelector('[id="name"], #honbun')) return true;
    const blocks = content.querySelectorAll('div, p');
    let probed = 0;
    for (const el of blocks) {
      if (el.firstElementChild && el.querySelector('div, p, table')) continue;
      const text = (el.textContent || '').trim();
      if (!text) continue;
      if (/^○\S/.test(text) || /^第[0-9０-９一二三四五六七八九十]+条[\s　]/.test(text)) return true;
      if (++probed >= LAW_TEXT_PROBE_LIMIT) break;
    }
    return false;
  }

  /**
   * 本文の行の要素を文書順に返す。行の id（LAW_LINE_SELECTOR）の無い形式では、末端ブロックを行とする。
   * @param {HTMLElement} container
   * @returns {HTMLElement[]}
   */
  ext.getLawLines = function(container) {
    if (!container) return [];
    const lines = Array.from(ext.deepQuerySelectorAll(container, ext.LAW_LINE_SELECTOR));
    if (lines.length > 0) return lines;
    return ext.collectLeafBlocks(container, { excludedSelector: '.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container' })
      .filter(el => (el.textContent || '').trim());
  };

  /** 本文の最初の行（1行だけ要るときは getLawLines より軽い） */
  ext.getFirstLawLine = function(container) {
    if (!container) return null;
    return container.querySelector(ext.LAW_LINE_SELECTOR) ||
      container.querySelector('[id="name"], #honbun') ||
      Array.from(container.querySelectorAll('p, div')).find(el => !el.querySelector('p, div, table') && (el.textContent || '').trim()) || null;
  };

  /**
   * 本文の中の、条の見出しの一覧（`<nav>` の「第1条　趣旨」等）。本文の行ではないので読まない。
   * d1-law 形式のダウンロードのアイコン（nav.material-icons）は、行の中の要素なので含めない
   */
  ext.SITE_NAV_SELECTOR = 'nav:not(.material-icons)';

  /**
   * 現在の条例表示HTMLのレイアウトパターン（パターンA または パターンB）を検出する関数
   * @param {HTMLElement} container - 本文コンテナ要素
   * @returns {string} 'patternA' または 'patternB'
   */
  ext.detectLayoutPattern = function(container) {
    if (!container) return 'patternA';
    
    // パターンBのID付きdivが存在するか確認
    const hasPatternB = container.querySelector('div[id^="h:hL"]') !== null ||
                         container.querySelector('div[id^="h:"]') !== null;
    
    return hasPatternB ? 'patternB' : 'patternA';
  };

  /**
   * 条例本文の行要素（パターンA: div[id^="l"], パターンB: div[id^="h:hL"], div[id^="h:"]）を特定する共通セレクタ定数
   * @type {string}
   */
  ext.LAW_LINE_SELECTOR = 'div[id^="l"], div[id^="h:hL"], div[id^="h:"]';

  /**
   * 本文画面の左の欄の「自治体」の値（「広島県 三次市」）。無ければ空の文字列。
   * 条文比較表の入口（compare_entry.js）とお気に入り（favorites.js）が使う
   * @returns {string}
   */
  ext.readSidebarPlace = function() {
    const labels = document.querySelectorAll('.menu .menu-label, .menu p, .menu span, .menu div');
    for (const node of labels) {
      if (node.children.length === 0 && (node.textContent || '').trim() === '自治体') {
        let next = node.nextElementSibling;
        while (next && !/^(UL|OL)$/.test(next.tagName)) next = next.nextElementSibling;
        const li = next && next.querySelector('li');
        if (li) return li.textContent.replace(/\s+/g, ' ').trim();
      }
    }
    return '';
  };

  /**
   * URLから法令・条例のID（例: c2601-075426-78551665）を抽出する共通ヘルパー関数
   * @param {string} urlString - 解析対象のURL文字列
   * @returns {string|null} 抽出されたID、見つからない場合はnull
   */
  ext.getLawIdFromUrl = function(urlString) {
    if (!urlString) return null;
    try {
      const match = urlString.match(/\/reiki\/([a-zA-Z0-9_-]+)/);
      if (match) return match[1];
    } catch (e) {}
    return null;
  };

  /**
   * ブロック要素のセレクタ定数
   * @type {string}
   */
  ext.BLOCK_SELECTOR = 'div, p, h1, h2, h3, h4, h5, h6, li, td, th';

  /**
   * 指定コンテナから、内部にそれ以上ブロック要素を持たない末端（leaf）ブロック要素を収集する共通高速関数。
   * ブラウザネイティブの querySelector による早期打ち切り（子孫ブロックが1つでもあれば即探索終了）を活用し、
   * 不要な全子孫走査を大幅に削減して高速化を実現します。
   *
   * @param {HTMLElement} container - 探索の起点となるコンテナ要素
   * @param {Object} [options={}] - 収集オプション
   * @param {boolean} [options.includeInlineAsCandidate=false] - 候補要素に span, a を含めるか（横書き表記変換用）
   * @param {string|null} [options.excludedSelector=null] - 除外する見出し・キャプション等のCSSセレクタ
   * @param {boolean} [options.isPartialTarget=false] - ポップアップ等の部分適用か（サイドバー除外のスキップ判定）
   * @returns {HTMLElement[]} 末端ブロック要素の配列
   */
  ext.collectLeafBlocks = function(container, options = {}) {
    if (!container) return [];

    const {
      includeInlineAsCandidate = false,
      excludedSelector = null,
      isPartialTarget = false
    } = options;

    const candidateSelector = includeInlineAsCandidate
      ? 'div, p, h1, h2, h3, h4, h5, h6, li, td, th, span, a'
      : ext.BLOCK_SELECTOR;

    const titlebar = document.getElementById('titlebar');
    // 吹き出しの中身そのものを対象にした呼び出し（表記の変換）では、吹き出しの中を除外しない
    const containerInPopup = !!(container.closest && container.closest('.egov-ext-popup'));

    if (!ext.hasShadowRoots) {
      return collectLeafBlocksFast(container, candidateSelector, excludedSelector, isPartialTarget, titlebar, containerInPopup);
    }

    let candidates = [];
    if (container.matches && container.matches(candidateSelector)) {
      candidates.push(container);
    }
    const queryMatches = ext.deepQuerySelectorAll(container, candidateSelector);
    candidates = candidates.concat(Array.from(queryMatches));

    return candidates.filter(el => {
      // 拡張機能自作UI内の要素は除外
      if (el.closest && (
        el.closest('.egov-ext-header-container') ||
        (!containerInPopup && el.closest('.egov-ext-popup'))
      )) {
        return false;
      }

      // タイトルバー内の要素は除外
      if (titlebar && (titlebar === el || titlebar.contains(el))) {
        return false;
      }

      // 部分適用（ポップアップ内など）でない場合、目次・サイドバー内の要素を除外
      if (!isPartialTarget && ext.deepClosest(el, `.sidebar, #sidebar, .toc, ${ext.SITE_NAV_SELECTOR}`)) {
        return false;
      }

      // 見出しやキャプション等の特定セレクタが指定されている場合の除外
      if (excludedSelector) {
        if (el.matches && el.matches(excludedSelector)) return false;
        if (ext.deepClosest(el, excludedSelector)) return false;
      }

      // アイコンフォント（Material Icons等）やコードブロック要素自体の除外
      if (el.matches && el.matches(LEAF_ICON_SELECTOR)) {
        return false;
      }

      // 末端（leaf）判定: 子要素・子孫にブロック要素が存在しないこと（ネイティブによる高速早期打ち切り）
      return el.querySelector(ext.BLOCK_SELECTOR) === null;
    });
  };

  /** 末端ブロックの候補から外す要素（アイコンフォント・コード等） */
  const LEAF_ICON_SELECTOR = '.material-icons, [class*="material-icons"], svg, code, pre, script, style';

  /*
   * collectLeafBlocks の速い版（Shadow DOM の無いページ。条例DBは常にこちら）。
   *
   * 以前は候補の要素ごとに closest() で祖先をさかのぼり、「自作UIの中か」「目次の中か」「除外する見出しの中か」を
   * 確かめていた。括弧の薄字化・接続詞・定義語の除外条件は25通りの [class*=…] で、2,604行の町税条例では
   * 1回の呼び出しに約85ms、全機能の掛け直しで計約0.4秒、画面が止まっていた。
   * ここでは本文を上から1回たどり、親の判定を子に引き継ぐ（各要素で matches() を1回ずつ）。結果（要素とその順）は
   * 以前の書き方と同じ。
   */
  const FLAG_UI = 1;
  const FLAG_TITLEBAR = 2;
  const FLAG_SIDEBAR = 4;
  const FLAG_EXCLUDED = 8;

  function collectLeafBlocksFast(container, candidateSelector, excludedSelector, isPartialTarget, titlebar, containerInPopup) {
    const uiSelector = '.egov-ext-header-container' + (containerInPopup ? '' : ', .egov-ext-popup');
    const sidebarSelector = `.sidebar, #sidebar, .toc, ${ext.SITE_NAV_SELECTOR}`;

    // 本文の器より上（器自身を含む）の判定は、器で1回だけ closest() で取る
    let rootFlags = 0;
    if (container.closest) {
      if (container.closest(uiSelector)) rootFlags |= FLAG_UI;
      if (!isPartialTarget && container.closest(sidebarSelector)) rootFlags |= FLAG_SIDEBAR;
      if (excludedSelector && container.closest(excludedSelector)) rootFlags |= FLAG_EXCLUDED;
    }
    if (titlebar && (titlebar === container || titlebar.contains(container))) rootFlags |= FLAG_TITLEBAR;

    const result = [];
    const accept = (el, flags) => {
      if (flags) return;
      if (!el.matches(candidateSelector)) return;
      if (el.matches(LEAF_ICON_SELECTOR)) return;
      if (el.querySelector(ext.BLOCK_SELECTOR) !== null) return;
      result.push(el);
    };
    accept(container, rootFlags);

    /** @type {Map<Element, number>} 要素ごとの判定（親から引き継いだものを含む） */
    const flagsOf = new Map([[container, rootFlags]]);
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_ELEMENT);
    let el;
    while ((el = walker.nextNode())) {
      let flags = flagsOf.get(el.parentNode) || 0;
      // 親で決まっていない判定だけを、この要素で確かめる
      if (!(flags & FLAG_UI) && el.matches(uiSelector)) flags |= FLAG_UI;
      if (!(flags & FLAG_TITLEBAR) && el === titlebar) flags |= FLAG_TITLEBAR;
      if (!isPartialTarget && !(flags & FLAG_SIDEBAR) && el.matches(sidebarSelector)) flags |= FLAG_SIDEBAR;
      if (excludedSelector && !(flags & FLAG_EXCLUDED) && el.matches(excludedSelector)) flags |= FLAG_EXCLUDED;
      if (el.firstElementChild) flagsOf.set(el, flags);
      accept(el, flags);
    }
    return result;
  }

  /**
   * アイコンフォント（Material Icons等）やコード、SVGなど、
   * テキスト変換（半角全角変換、漢数字変換等）やハイライトから保護すべきノード・要素かを判定する共通ヘルパー
   * @param {Node|HTMLElement} node - 判定対象ノード
   * @returns {boolean}
   */
  ext.isExcludedIconOrCodeNode = function(node) {
    if (!node) return true;
    const el = node.nodeType === 3 ? (node.parentElement || node.parentNode) : node;
    if (!el || typeof el.closest !== 'function') return false;

    // Material Icons, FontAwesome, SVG, コードタグ, 非翻訳要素等の保護
    if (el.closest('.material-icons, [class*="material-icons"], .notranslate, svg, code, pre, kbd, samp, script, style, .no-print')) {
      return true;
    }

    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'CODE' || tag === 'PRE' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'SVG') {
      return true;
    }

    return false;
  };

  /**
   * 行頭の号の見出し（「(1)」「(１)」「（１）」「(1)の2」「(a)」）と、その直後の空白。
   * 見出しの後ろに空白が無いもの（「(1)に係る」等）は見出しとみなさない。
   */
  const ITEM_HEADER_LINE_REGEX = /^([\s　]*)[(（]([0-9０-９]+|[a-zA-Zａ-ｚＡ-Ｚ]{1,4})[)）]((?:の[0-9０-９]+)*)([ \t\r\n　]+)/;

  /**
   * 号の見出しを「(1) 」の形（半角の見出し＋半角の空白）にそろえる。
   *
   * 等幅フォントで見出しの後ろの本文を全角1字の幅の位置に置くため、見出しと空白を合わせた幅を
   * 全角の字の倍数にする。「(1)」は半角3字なので半角の空白を1つ足して全角2字、「(10)」は半角4字
   * なので全角の空白を足して全角3字にする（「(1)の2」は「の」が全角なので全角の空白）。
   * g-reiki 形式では見出し（`<span>(1)</span>`）と空白（`　`）が別のノードにあるので、行の中の
   * テキストノードをつないで見て、見出しと空白を見出しのノードにまとめる。
   *
   * 見出しと空白は `span.egov-ext-item-head`（全角N字ぶんの幅の箱）に入れる。字の幅がまちまちな
   * フォント（「サイト標準」）では半角の字と空白が全角の倍数にならず、本文の頭や2行目以降と
   * 揃わないため（半角の空白は特に細く、空白が無いように見える）。
   * 何度かけても同じ結果になる。
   * @param {Text[]} nodes - 行の中のテキストノード（文書順）
   * @returns {boolean} 書き換えたら true
   */
  ext.normalizeItemHeaderNodes = function(nodes) {
    if (!nodes || !nodes.length) return false;
    const texts = nodes.map(n => n.nodeValue || '');
    const full = texts.join('');
    const m = full.match(ITEM_HEADER_LINE_REGEX);
    if (!m) return false;

    const toHalf = (s) => s.replace(/[０-９ａ-ｚＡ-Ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const head = '(' + toHalf(m[2]) + ')' + toHalf(m[3]);
    const halfUnits = Array.from(head).reduce((n, c) => n + (c.charCodeAt(0) > 0x7F ? 2 : 1), 0);
    const pad = halfUnits % 2 ? ' ' : '　';
    const headText = head + pad;
    const widthEm = (halfUnits + (pad === ' ' ? 1 : 2)) / 2;

    const headStart = m[1].length;
    const spaceEnd = m[0].length;

    // 見出しの字がどのノードの何字目から始まるか
    let offset = 0;
    let headIdx = -1;
    for (let i = 0; i < nodes.length; i++) {
      if (headStart < offset + texts[i].length) { headIdx = i; break; }
      offset += texts[i].length;
    }
    if (headIdx < 0) return false;
    const headNode = nodes[headIdx];
    const headFrom = headStart - offset;

    // 既にそろえて箱に入っていれば何もしない
    const box = headNode.parentNode;
    if (box && box.classList && box.classList.contains('egov-ext-item-head') &&
        headFrom === 0 && headNode.nodeValue === headText) {
      return false;
    }

    // 見出しと空白を見出しのノードにまとめ、後ろのノードからは消す
    let pos = offset;
    for (let i = headIdx; i < nodes.length && pos < spaceEnd; i++) {
      const t = texts[i];
      const nodeStart = pos;
      pos += t.length;
      if (i === headIdx) {
        const to = Math.min(spaceEnd, pos) - nodeStart;
        texts[i] = t.slice(0, headFrom) + headText + t.slice(to);
      } else {
        const to = Math.min(spaceEnd, pos) - nodeStart;
        texts[i] = t.slice(to);
      }
    }
    nodes.forEach((node, i) => {
      if (node.nodeValue !== texts[i]) node.nodeValue = texts[i];
    });

    // 見出しと空白だけのテキストノードに切り分けて箱に入れる
    let target = headNode;
    if (headFrom > 0) target = target.splitText(headFrom);
    if (target.nodeValue.length > headText.length) target.splitText(headText.length);
    const parent = target.parentNode;
    if (parent && parent.classList && parent.classList.contains('egov-ext-item-head')) {
      parent.style.minWidth = widthEm + 'em';
    } else if (parent) {
      const span = document.createElement('span');
      span.className = 'egov-ext-item-head';
      span.style.minWidth = widthEm + 'em';
      parent.insertBefore(span, target);
      span.appendChild(target);
    }
    return true;
  };

  /**
   * 行（ブロック要素）の号の見出しを「(1) 」の形にそろえる（`ext.normalizeItemHeaderNodes` の要素版）。
   * @param {HTMLElement} block
   * @returns {boolean}
   */
  ext.normalizeItemHeader = function(block) {
    if (!block) return false;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
    const nodes = [];
    while (walker.nextNode()) {
      if (!ext.isExcludedIconOrCodeNode(walker.currentNode)) nodes.push(walker.currentNode);
    }
    return ext.normalizeItemHeaderNodes(nodes);
  };

  /**
   * 要素が「読替表」（「読み替えられる字句」「読み替える字句」等をヘッダに持つ表）の内部にあるか判定する。
   * 読替表のセル内の条番号や「以下「…」という。」は他規定の引用・置換字句であり、本則の構造や全体定義ではない。
   * @param {Node| null} el
   * @returns {boolean}
   */
  ext.isInReadingReplacementTable = function(el) {
    const elm = el && el.nodeType === 1 ? el : (el && el.parentElement ? el.parentElement : null);
    if (!elm || !elm.closest) return false;
    const table = elm.closest('table');
    if (!table) return false;
    if (table.dataset && table.dataset.egovReadingTable !== undefined) {
      return table.dataset.egovReadingTable === '1';
    }
    const rows = Array.from(table.querySelectorAll('tr')).slice(0, 3);
    const headText = rows.map(r => (r.textContent || '').replace(/\s+/g, '')).join('|');
    let isReading = /読み?替えられる字句|読み?替える字句|読替え?前の字句|読替え?後の字句/.test(headText);
    if (!isReading) {
      // 表ヘッダ行を持たず、直前の条項本文で「技術的読替えは、次の表のとおり」「次の表の左欄に掲げる…右欄に掲げる字句に読み替える」と導入される読替表も検出する
      let cur = table;
      for (let depth = 0; depth < 3 && cur && !cur.previousElementSibling; depth++) {
        cur = cur.parentElement;
      }
      let prev = cur ? cur.previousElementSibling : null;
      for (let step = 0; step < 3 && prev; step++, prev = prev.previousElementSibling) {
        const prevText = (prev.textContent || '').replace(/\s+/g, '');
        if (/技術的読替えは[、，]?次の表|次の表の[^。]*?(?:字句に)?読み替える/.test(prevText)) {
          isReading = true;
          break;
        }
        if (prevText.length > 0 && !/^(?:表|読替表)$/.test(prevText)) break;
      }
    }
    if (table.dataset) {
      table.dataset.egovReadingTable = isReading ? '1' : '0';
    }
    return isReading;
  };

  /**
   * 法令名・条例名の前方に誤って巻き込まれた地の文（助詞や文脈語句）を削ぎ落とす共通関数
   * @param {string} rawLawName 
   * @returns {string} クリーンアップ後の法令名・条例名
   */
  ext.cleanPrefixFromLawName = function(rawLawName, customAliases = null) {
    if (!rawLawName) return '';
    let name = rawLawName.replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]]+/g, '').trim();

    // 0-A. 句点・未閉鎖の開き括弧・鉤括弧・空白（全角スペース含む）が内部に残っている場合（「(4) 施設サービス計画　介護保険法」「介護福祉施設サービス（介護保険法」等）、最後の区切り以降を採る
    const hardSplitParts = name.split(/(?:[。．「」『』〔〕【】［］\[\]\s\u3000]+|[（(](?![^（）()]*[）)]))+/).filter(Boolean);
    if (hardSplitParts.length > 1) {
      name = hardSplitParts[hardSplitParts.length - 1].trim();
    }

    // 0-B. 読点（、・，）が含まれる場合、題名内部の並列（「人員、設備及び運営」「防止、…支援等に関する法律」「条例、規則及び規程」「小、中学校」）でなければ読点以前を切り落とす
    const commaParts = name.split(/[、，]/);
    if (commaParts.length > 1) {
      let keepFrom = 0;
      for (let i = 0; i < commaParts.length - 1; i++) {
        const beforeComma = commaParts[i].trim();
        const afterComma = commaParts.slice(i + 1).join('、').trim();
        const isEnumOfReiki =
          /(?:条例|規則|規程)$/.test(beforeComma) &&
          /^(?:(?:諸)?(?:条例|規則|規程|要綱)|(?:東京都|北海道|(?:京都|大阪)府|[一-龠々ぁ-んァ-ヶー]{1,8}[都道府県市区町村])[^\s、。]*?(?:条例|規則|規程).*(?:及び|並びに))/.test(afterComma);
        const isElemMiddleSchool = /小$/.test(beforeComma) && /^中学校/.test(afterComma);
        const isTitleInternalComma =
          isEnumOfReiki ||
          isElemMiddleSchool ||
          (beforeComma.length > 0 &&
            !/(?:法律|政令|省令|府令|条例|規則|規程|要綱|法|令|条|項|号|は|が|を|に|で|と|へ|から|より|により|に基づき|において|として|であって|し|して|ず|く|とき|場合|もの|こと|ほか|ただし|なお|また)$/.test(beforeComma) &&
            /(?:及び|並びに|又は|若しくは|等|に関する|ための)/.test(afterComma));
        if (!isTitleInternalComma) {
          keepFrom = i + 1;
        }
      }
      if (keepFrom > 0) {
        name = commaParts.slice(keepFrom).join('、').trim();
      }
    }

    // 1. 先頭の一般的な接続詞・助詞・接頭辞・数字・空白・法令文脈指示語・前置動詞を除去
    // 複数字の助詞（「による」「から」「より」）は1語として外す。1字ずつの文字クラスで外すと
    // 「による改正前の地方税法」が「る改正前の地方税法」になり、名称の先頭に切れ端が残っていた。
    // 漢数字は年月日・条項号の番号のときだけ外す（「一般廃棄物…」の「一」、「百年記念館」の「百年」、「三条市」の「三」を外さない）。
    // 「新」「旧」単体は「新型インフルエンザ…」「新潟県…」「旧軍港…」「新条例」等の先頭字を壊すため外さない。
    const prefixMatch = name.match(/^(?:(?:法|法律|政令|省令|府令|条例|規則|規程|要綱)?(?:第[0-9０-９一二三四五六七八九十百千]+(?:条|項|号)(?:の[0-9０-９一二三四五六七八九十百千]+)*)+中?|(?:法|法律|政令|省令|府令|条例|規則|規程|要綱)(?:及び|並びに|又は|若しくは|、|，)(?!(?:諸)?(?:条例|規則|規程|要綱))|(?:読み替えて)?準用する|適用する|及び|並びに|又は|若しくは|同|他の|各|当該|関係|現行|改正[前後]|前[項条段]の?|次[項条段]の?|同[項条段]の?|(?:全部|一部)?改正(?:した|された|に係る|の)?|(?:公布|施行|制定|廃止|定め)した|による|により|によって|における|に係る|に基づく|に基づき|について|において|からの|までの|から|より|(?:[0-9０-９]+|[十百千]*[一二三四五六七八九〇][一二三四五六七八九十百千〇]*)[年月日]|[一二三四五六七八九十百千]+(?=[条項号](?![市区町村県]))|[0-9０-９とにはをがでの、，\s　])+/);
    if (prefixMatch) {
      name = name.substring(prefixMatch[0].length).replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]]+/g, '').trim();
    }

    // 2. 内部に文脈語句や地の文の助詞が残っている場合（例: "開示請求に係る行政文書が地方自治法", "別表に掲げる附属機関設置条例", "前項の附属機関設置条例", "場合に関する法"）
    // ※「〜に関する法律」「〜についての条例」「子ども・子育て支援法」等の内部表現を保護しつつ、文脈境界で分割
    const hiraganaMuniMatch = name.match(/^[ぁ-ん]{3,8}[市区町村]/);
    const hiraganaMuniEnd = hiraganaMuniMatch ? hiraganaMuniMatch[0].length : 0;
    const startsWithCleanMuniTitle =
      /^(?:東京都|北海道|(?:京都|大阪)府|(?:[一-龠々ァ-ヶー]{1,8}|[ぁ-ん]{2,8})[都道府県市区町村])(?!(?:において|における|の(?:条例|規則|規程)|[がはをにでと]|から|より))/.test(name) &&
      !/(?:において|に規定する|に掲げる|に定める|と定める|とする|という)/.test(name);

    const boundaryRegex = /(?:に係る|についての|について|において|であって|として|による|により|によって|に基づく|に基づき|(?<!を)(?:に掲げる|掲げる|に規定する|規定する|に定める|定める)|[一-龠々]{2}(?:された|した)|に関する|に関し|前[項条段]の|次[項条段]の|同[項条段]の|のうち|うちの|(?:読み替えて)?準用する|適用する|が|は|を|へ|から|より|で|にて|(?<!的|並び|特|共|とも|新た|適正|円滑|公平|公正|迅速|適切|確実|安全)に(?!関する|関し|対する|に対し|対し|伴う|伴い|係る|基づく|に基づき|ついて|おいて|おける|よる|より|よって|適用される|適用する))+/g;
    let m;
    let lastCutIdx = -1;
    while ((m = boundaryRegex.exec(name)) !== null) {
      if (m.index < hiraganaMuniEnd) continue;
      if (startsWithCleanMuniTitle) continue;
      const matchedBoundary = m[0];
      const beforeBoundary = name.substring(0, m.index);
      const cand = name.substring(m.index + matchedBoundary.length).replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]、，,]+/g, '').trim();
      // 分割後の候補が題名内部の修飾句・動詞句（「関する」「対する」「総合的に支援するための」「一部を改正する」「定める」「法律施行令」「基準等を定める条例」「規則の実施規程」等）で始まっている場合は不当な分割なので除外
      if (/^(?:関する|関し|対する|に対し|対し|伴う|伴い|ついて|関|の|による|により|おける|係る|基づく|する|(?:[^\s、。]{1,15}的に)?(?:支援|推進|促進|確保|防止|解消|保護|救済|整備|育成|振興|充実|円滑化|適正化)するための|(?:一部を|全部を)?(?:改正|廃止|制定|統一|推進|促進|防止|保護|確保|支援|救済|整備)する|定める|(?:法律|政令|府令|省令|規則|規程|要綱|基準|条例)(?:施行|等|を|の))/.test(cand)) {
        continue;
      }
      // 登録略称であれば単体サフィックス（「法」「令」等）でも許可
      const isRegisteredAlias = (customAliases && customAliases.has && customAliases.has(cand)) ||
                                (ext.externalLawState && ext.externalLawState.aliases && ext.externalLawState.aliases.has(cand)) ||
                                (ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.has(cand));
      // 「に係る」の前に並列（及び・並びに）・「における」がある場合、または先頭が自治体名・「指定」「特定」で文脈助詞を含まない場合は題名の内部表現なので分割しない
      if (/に係る$/.test(matchedBoundary) && (
        /(?:及び|並びに|における)/.test(beforeBoundary) ||
        /^(?:東京都|北海道|(?:京都|大阪)府|[一-龠々ぁ-んァ-ヶー]{1,8}[都道府県市区町村]|指定|特定)[^、。がはをにでとからより]*$/.test(beforeBoundary)
      )) {
        continue;
      }
      // 「〇〇に関する条例」「〇〇を定める規則」等の末尾で、登録略称「条例」「規則」等に釣られて「に関する」等で分割しない（「法」「令」1文字略称を除く）
      if (/^(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|基準|条例)$/.test(cand) &&
          /(?:に関する|に関し|に係る|についての|について|を定める|定める)$/.test(matchedBoundary)) {
        continue;
      }
      if (!isRegisteredAlias && /^(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|基準|法|令|条例)$/.test(cand)) {
        continue;
      }
      // 分割後の候補が法令・条例サフィックス（法、法律、条例、規則、規程等）で終わっているか確認
      if (cand && (isRegisteredAlias || /(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|基準|法|令|条例)$/.test(cand))) {
        lastCutIdx = m.index + matchedBoundary.length;
      }
    }
    if (lastCutIdx >= 0) {
      name = name.substring(lastCutIdx).replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]、，,]+/g, '').trim();
    }

    return name;
  };

  /**
   * 通信の失敗（回線の瞬断・ページ移動による中断等で fetch が投げたもの）か、時間切れか。
   * 印は ext.fetchWithRetry が付ける。サーバーが応答を返した失敗（404・500等）は含まない。
   * 以前は TypeError をすべて通信の失敗とみなしていたので、届いたデータを読む処理の不具合まで
   * 「通信に失敗しました」と出し、ホバーのたびに問い合わせ直していた
   * @param {*} err
   * @returns {boolean}
   */
  ext.isNetworkError = function(err) {
    return !!err && (err.egovNetworkError === true || err.egovTimeout === true);
  };

  /**
   * サーバーの一時的な不調を表す HTTP ステータスか（時間をおけば取れる見込みがあるもの）。
   * @param {number} status
   * @returns {boolean}
   */
  ext.isTemporaryHttpStatus = function(status) {
    return status === 429 || status >= 500;
  };

  /** 吹き出し等に出す、通信の失敗の案内 */
  ext.NETWORK_ERROR_MESSAGE = '通信に失敗しました。少し待ってから、もう一度マウスを当ててください。';
  /** 吹き出し等に出す、時間切れの案内 */
  ext.TIMEOUT_MESSAGE = '時間内に返事がありませんでした。少し待ってから、もう一度マウスを当ててください。';
  /** 問い合わせの時間切れ（ミリ秒）。返事の頭が届くまでと、届いた本文を読み終えるまでの合計 */
  ext.FETCH_TIMEOUT_MS = 15000;

  /**
   * URL のクエリパラメータ（?keyword= / ?query=）から検索キーワード配列を取得する（重複は除く）。
   * 検索結果のリンクは語ごとに keyword を並べる（`?keyword=情報公開&keyword=札幌`）ので、すべて読む
   * （以前は最初の1つだけを読んでいた）。1つの値の中の空白区切りも別の語にする。
   * @returns {string[]}
   */
  ext.getQueryKeywords = function() {
    try {
      const urlParams = new URLSearchParams(window.location.search || '');
      let values = urlParams.getAll('keyword');
      if (values.length === 0) values = urlParams.getAll('query');
      const words = [];
      values.forEach(v => (v || '').split(/[　\s]+/).forEach(w => {
        if (w && !words.includes(w)) words.push(w);
      }));
      return words;
    } catch (e) {
      return [];
    }
  };

  /**
   * 要素内の検索語ハイライト（span.query）を一時的に解除してプレーンテキスト化し、
   * 解除した語句の一覧（重複除去済み）を返す。span.query が無ければ空配列を返す。
   * @param {HTMLElement} container
   * @returns {string[]}
   */
  ext.unwrapQuerySpans = function(container) {
    if (!container || !container.querySelectorAll) return [];
    const querySpans = container.querySelectorAll('span.query');
    if (querySpans.length === 0) return [];
    const unwrappedSet = new Set();
    querySpans.forEach(span => {
      const parent = span.parentNode;
      if (!parent) return;
      const text = span.textContent || '';
      if (text) unwrappedSet.add(text);
      parent.replaceChild(document.createTextNode(text), span);
    });
    container.normalize();
    return Array.from(unwrappedSet);
  };

  /**
   * 要素内のテキストノードに検索語ハイライト（span.query）を再適用する。
   * @param {HTMLElement} container
   * @param {string[]} keywords
   */
  ext.reHighlightKeywords = function(container, keywords) {
    if (!container || !keywords || keywords.length === 0) return;
    keywords.forEach(keyword => {
      if (!keyword) return;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
      const textNodes = [];
      let node;
      while ((node = walker.nextNode())) {
        if (node.parentNode && node.parentNode.tagName === 'SPAN' && node.parentNode.classList.contains('query')) {
          continue;
        }
        const parentTagName = (node.parentNode && node.parentNode.tagName || '').toLowerCase();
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

  /**
   * 時間切れ付きで1回だけ fetch する。時間切れは返事の頭が届くまでと、本文（json・text）を読み終えるまでの合計。
   * fetch が投げた失敗には egovFetchFailed、時間切れには egovTimeout の印を付けて投げる
   * @param {string} url
   * @param {RequestInit} [init]
   * @param {number} timeoutMs - 0 なら時間切れなし
   * @returns {Promise<Response>}
   */
  async function fetchOnce(url, init, timeoutMs) {
    const controller = (timeoutMs > 0 && typeof AbortController !== 'undefined') ? new AbortController() : null;
    if (!controller) {
      try {
        return await fetch(url, init);
      } catch (err) {
        if (err && err.name !== 'AbortError') err.egovFetchFailed = true;
        throw err;
      }
    }
    const deadline = Date.now() + timeoutMs;
    let timedOut = false;
    const timeoutError = () => {
      const e = new Error(ext.TIMEOUT_MESSAGE);
      e.egovTimeout = true;
      return e;
    };
    const armTimer = (ms) => setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(ms, 0));
    // 呼び出し元が渡した signal（ポップアップを閉じた等）でも止まるようにする
    const outer = init && init.signal;
    if (outer) {
      if (outer.aborted) controller.abort();
      else outer.addEventListener('abort', () => controller.abort(), { once: true });
    }

    let timer = armTimer(timeoutMs);
    let res;
    try {
      res = await fetch(url, Object.assign({}, init, { signal: controller.signal }));
    } catch (err) {
      if (timedOut) throw timeoutError();
      if (err && err.name !== 'AbortError') err.egovFetchFailed = true;
      throw err;
    } finally {
      clearTimeout(timer);
    }
    // 本文を読み終えるまで、残りの時間で見張る（読まないときはタイマーを残さない）
    ['json', 'text', 'arrayBuffer', 'blob'].forEach(name => {
      const original = res && res[name];
      if (typeof original !== 'function') return;
      try {
        res[name] = async function() {
          timer = armTimer(deadline - Date.now());
          try {
            return await original.apply(res, arguments);
          } catch (err) {
            if (timedOut) throw timeoutError();
            throw err;
          } finally {
            clearTimeout(timer);
          }
        };
      } catch (e) {
        // 書き換えられない応答なら、本文の読み込みは見張らない
      }
    });
    return res;
  }

  /**
   * 時間切れ付きで、通信が失敗したときに1回だけ取り直す fetch。
   * 一時的な失敗で吹き出しがエラーになり、拡張機能の管理画面に警告が積もるのを防ぐ。
   * 取り直しても失敗したら、egovNetworkError を付けた Error を投げる。
   * 時間切れ（egovTimeout）は取り直さない（返事の遅いサーバーに重ねて問い合わせないため）。
   * 以前は時間切れが無く、サーバーが返事をしないと吹き出しも比較表も「読み込み中」のまま止まり、
   * 同じ問い合わせに相乗りした後のホバーも待ち続けた
   * @param {string} url
   * @param {RequestInit} [init]
   * @param {number} [retryDelay=700] - 取り直すまでの待ち時間（ミリ秒）
   * @param {number} [timeoutMs=ext.FETCH_TIMEOUT_MS] - 時間切れ（ミリ秒）
   * @returns {Promise<Response>}
   */
  ext.fetchWithRetry = async function(url, init, retryDelay = 700, timeoutMs = ext.FETCH_TIMEOUT_MS) {
    try {
      return await fetchOnce(url, init, timeoutMs);
    } catch (err) {
      if (!err || !err.egovFetchFailed) throw err;
      await new Promise(resolve => setTimeout(resolve, retryDelay));
      try {
        return await fetchOnce(url, init, timeoutMs);
      } catch (err2) {
        if (!err2 || !err2.egovFetchFailed) throw err2;
        const netErr = new Error(ext.NETWORK_ERROR_MESSAGE);
        netErr.egovNetworkError = true;
        netErr.cause = err2;
        throw netErr;
      }
    }
  };

})(window.egovExt);

