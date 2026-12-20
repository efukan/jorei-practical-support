/**
 * js/external_law.js
 *
 * 【役割】
 * 条例Webアーカイブ本文中に登場する国の法律・政省令の引用
 * （例: 「地方自治法（昭和22年法律第67号）第252条の2」「建築基準法第6条」「消防法第17条」など）
 * を自動検出し、ホバー時にデジタル庁の公式「e-Gov法令API (v2)」から該当条文を取得して
 * 吹き出しプレビューを表示するモジュール。
 *
 * 1. 本文から他法令引用箇所を正規表現で検出・リンク化（.egov-ext-law-ref）
 * 2. e-Gov法令API (v2) による法令IDの解決・法令XMLの非同期フェッチ・重複相乗り・メモリキャッシュ
 * 3. 法令XMLから該当条文（<Article>）を抽出して項・号インデント付きのプレビューHTMLを生成
 * 4. utils.js のポップアップ基盤を用いたホバープレビュー表示とe-Gov公式外部リンク提供
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  'use strict';

  // 内部状態管理
  ext.externalLawState = {
    lawIdCache: new Map(),        // 法令名（法令番号が分かれば `法令名__法令番号`）-> law_id (例: '地方自治法' -> '322AC0000000067')
    // 検索したが e-Gov に見つからなかった法令名。記憶しておかないと、
    // 解決できない法令にホバーするたびデジタル庁のAPIへ問い合わせが飛ぶ。
    notFoundLaws: new Set(),      // 法令名（＋法令番号）のキー
    lawTitleCache: new Map(),     // 法令名またはlaw_id -> API取得の正式法令名 (例: '地方自治法')
    lawXmlCache: new Map(),       // law_id -> XML Document
    previewDomCache: new Map(),   // `${lawId}:${articleNum}` -> HTMLElement
    inFlightFetches: new Map(),   // law_id -> Promise<Document|null>
    inFlightIdFetches: new Map(), // lawName -> Promise<Object|null>
    knownLaws: new Map(),         // 正式法令名 -> { lawName, rawLawNum, normalizedLawNum, lawId }
    aliases: new Map(),           // 略称 (例: '法', '令', '地公法') -> 正式法令名 ('地方自治法')
    lastExtLawRef: null,          // 直前に登場した国の法令コンテキスト { lawName, rawArticle, articleNum }
    mounted: false
  };

  /** 法令全体の XML を取るときの時間切れ（ミリ秒） */
  const LAW_XML_TIMEOUT_MS = 30000;

  /**
   * ポップアップ要素の参照
   * @type {HTMLElement|null}
   */
  let lawTooltipEl = null;

  /**
   * ホバー意図コントローラ
   * @type {Object|null}
   */
  let hoverIntent = null;

  /**
   * 現在ホバー中の法令引用要素
   * @type {HTMLElement|null}
   */
  let activeRefEl = null;

  /**
   * 法令種別サフィックス（最長一致順）
   */
  const LAW_TYPE_SUFFIXES = '(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|法|令)';

  /**
   * 条・項・号の共通正規表現パーツ
   */
  const ARTICLE_SUB_PATTERN = '(第([0-9０-９一二三四五六七八九十百千万]+)条(?:の([0-9０-９一二三四五六七八九十百千万]+))*)';
  const PARA_SUB_PATTERN = '(?:(?:\\s*|　*)(?:第)?([0-9０-９一二三四五六七八九十百千万]+)項)?';
  const ITEM_SUB_PATTERN = '(?:(?:\\s*|　*)(?:第)?([0-9０-９一二三四五六七八九十百千万]+)号(?:の([0-9０-９一二三四五六七八九十百千万]+))*)?';
  const CLAUSE_SUB_PATTERN = `(${ARTICLE_SUB_PATTERN}${PARA_SUB_PATTERN}${ITEM_SUB_PATTERN})`;

  /**
   * 同法・同令等の文脈参照正規表現パターン
   * グループ1: (同法|同令|同規則|同府令|同省令)
   * グループ2: 条・項・号全体 (rawClause)
   * グループ3: 条番号全体 (rawArticle: 第〇条(の〇)*)
   * グループ4: 条本番
   * グループ5: 条枝番
   * グループ6: 項番号
   * グループ7: 号番号
   * グループ8: 号枝番
   */
  const SAME_LAW_PATTERN_STR = `(同法|同令|同規則|同府令|同省令)(?:\\s*|　*)${CLAUSE_SUB_PATTERN}`;
  const SAME_LAW_REGEX = new RegExp(SAME_LAW_PATTERN_STR);
  const SAME_LAW_GLOBAL_REGEX = new RegExp(SAME_LAW_PATTERN_STR, 'g');

  /**
   * 同条の文脈参照正規表現パターン
   * グループ1: 同条(の〇)*
   * グループ2: 条枝番 (もし「同条の２」等があれば)
   * グループ3: 項番号
   * グループ4: 号番号
   * グループ5: 号枝番
   */
  const SAME_ARTICLE_PATTERN_STR = `(同条(?:の([0-9０-９一二三四五六七八九十百千万]+))?)${PARA_SUB_PATTERN}${ITEM_SUB_PATTERN}`;
  const SAME_ART_REGEX = new RegExp(SAME_ARTICLE_PATTERN_STR);
  const SAME_ART_GLOBAL_REGEX = new RegExp(SAME_ARTICLE_PATTERN_STR, 'g');

  /**
   * 自条例の単独条文参照（文脈リセット用）
   * 例: "第6条第2項の規定により", "第10条に規定する"
   */
  const LOCAL_ARTICLE_PATTERN_STR = '(?<![一-龠ぁ-んァ-ヶa-zA-Z0-9ー])(第[0-9０-９一二三四五六七八九十百千万]+条(?:の[0-9０-９一二三四五六七八九十百千万]+)*)';
  const LOCAL_ART_GLOBAL_REGEX = new RegExp(LOCAL_ARTICLE_PATTERN_STR, 'g');

  /**
   * 除外すべき単語（自己言及や法令名でない一般的な用語）
   */
  const EXCLUDED_LAW_NAMES = new Set([
    '本条例', 'この条例', '同条例', '条例',
    '本規則', 'この規則', '同規則', '規則',
    '本要綱', 'この要綱', '同要綱', '要綱',
    '本規程', 'この規程', '同規程', '規程',
    '方法', '工法', '寸法', '作法', '技法', '用法', '製法', '手法'
  ]);

  /**
   * 自治体の例規（地方公共団体の条例・規則・規程等）や除外すべき名称であるかを判定する。
   * 国の法令のみを対象とするため、自治体名が冠されたものや自治体公布番号を持つものは除外する。
   * 
   * @param {string} lawName - 法令名（例: "帯広市木造住宅耐震改修補助金交付等に関する規則", "地方税法施行規則"）
   * @param {string} [rawNum] - 公布番号（例: "平成20年規則第36号", "昭和29年号外総理府令第23号"）
   * @returns {boolean} 自治体例規または除外対象であれば true
   */
  function isLocalReikiOrExcludedLaw(lawName, rawNum) {
    if (!lawName) return true;
    const trimmed = lawName.trim();
    if (!trimmed || EXCLUDED_LAW_NAMES.has(trimmed)) return true;

    // 0. 「算定方法」「評価方法」等の一般語（「…法」で終わるが法令ではない語）を除外
    if (/(?:方法|工法|寸法|作法|技法|用法|製法|手法)$/.test(trimmed)) {
      return true;
    }

    // 1. 公布番号（rawNum）による判定
    if (rawNum) {
      const numTrim = rawNum.trim();
      // (a) 条例・規程・要綱・規約・告示・訓令・通達（国の法令公布番号ではない）
      if (/(?:条例|規程|要綱|規約|告示|訓令|通達)第?[0-9０-９一二三四五六七八九十百千万]+号/.test(numTrim)) {
        return true;
      }
      // (b) 自治体固有の行政機関・委員会規則（教育委員会、選挙管理委員会、監査委員、公安委員会規則、公営企業管理規程等）
      if (/(?:都|道|府|県|市|区|町|村|教育委員会|選挙管理委員会|監査委員|公安委員会|公営企業)(?:.*?)規則第?[0-9０-９一二三四五六七八九十百千万]+号/.test(numTrim)) {
        return true;
      }
      // (c) 単独の「◯◯年規則第◯号」（※府省庁名の付かない単独の「規則第◯号」は地方公共団体の規則）
      // 国の規則公布番号は「人事院規則一―〇」「最高裁判所規則第◯号」「公正取引委員会規則第◯号」等であり、府省令なら「◯◯省令第◯号」「内閣府令第◯号」等となる。
      if (/(?:明治|大正|昭和|平成|令和)\s*(?:元|[0-9０-９一二三四五六七八九十百千万]+)\s*年\s*規則\s*第?[0-9０-９一二三四五六七八九十百千万]+\s*号/.test(numTrim)) {
        return true;
      }
    }

    // 「…基準」で終わる名称は、国の省令・府令等の公布番号を伴う場合（「指定居宅サービス等の事業の人員、設備及び運営に関する基準（平成11年厚生省令第37号）」等）のみ国の法令として扱う
    if (trimmed.endsWith('基準')) {
      if (!rawNum || !/(?:省令|府令|政令|法律|規則)/.test(rawNum)) {
        return true;
      }
    }

    // 2. 法令名（lawName）による判定
    // (a) 自治体名プレフィックスで始まり、末尾が地方例規種別であるもの
    // 都道府県名、市区町村名等（例: 帯広市...規則、東京都...規程、文京区...要綱等）
    const PREF_MUNI_PREFIX_REGEX = /^(?:東京都|北海道|(?:京都|大阪)府|[一-龠々ぁ-んァ-ヶa-zA-Z0-9ー]{2,10}(?:県|市|区|町|村|広域連合|組合))/;
    if (PREF_MUNI_PREFIX_REGEX.test(trimmed)) {
      if (/(?:条例|規則|規程|規約|要綱|要領|細則|館則|会則|園則|校則|庁則|学則|通則)$/.test(trimmed)) {
        return true;
      }
    }

    // (b) 地方公共団体固有のサフィックス（国には存在しない文書種別）
    if (/(?:条例|規約|要綱|要領|館則|会則|園則|校則|庁則|学則)$/.test(trimmed)) {
      return true;
    }

    // (c) 「◯◯市規則」「◯◯県規則」等の総称
    if (new RegExp(`^(?:[^\\s]{2,10}(?:都|道|府|県|市|区|町|村))の?(?:条例|規則|規程)$`).test(trimmed)) {
      return true;
    }

    // (d) 自条例自身との一致（自条例タイトルが取得できている場合）
    if (ext.relatedReikiState && ext.relatedReikiState.thisReikiTitle) {
      const selfTitle = ext.relatedReikiState.thisReikiTitle.replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]]+/, '').trim();
      if (trimmed === selfTitle || (selfTitle.length >= 4 && (selfTitle.endsWith(trimmed) || trimmed.endsWith(selfTitle)))) {
        return true;
      }
    }

    return false;
  }

  ext.isLocalReikiOrExcludedLaw = isLocalReikiOrExcludedLaw;

  /**
   * 初回登場時の公布法令番号およびインライン略称定義を検出する正規表現
   * グループ1: 法令名（例: 個人情報の保護に関する法律、地方自治法、建築基準法施行令、子ども・子育て支援法）
   * グループ2: 公布番号（例: 昭和22年法律第67号、平成15年法律第57号）
   * グループ3: 略称（例: 法、令、地公法）[任意]
   */
  const LAW_SCAN_WITH_NUM_REGEX = /([一-龠々ぁ-んァ-ヶa-zA-Z0-9０-９ー・、]+(?<!同)(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|基準|法|令))\s*[（\(]\s*((?:明治|大正|昭和|平成|令和)\s*(?:元|[0-9０-９一二三四五六七八九十百千万]+)\s*年\s*(?:[^\s0-9０-９第〇一二三四五六七八九十百千万（）\(\)]+?)\s*(?:第\s*)?[0-9０-９一二三四五六七八九十百千万]+\s*号)(?:[。、，\s　]*?以下[^「]*?「([^」]+)」と(?:いう|総称する|総称し|いい|称する))?[^）\)]*?[\)）]/g;

  /**
   * 公布番号なしのインライン略称定義を検出する正規表現（フォールバック）
   * グループ1: 法令名
   * グループ2: 略称
   */
  const LAW_SCAN_ALIAS_ONLY_REGEX = /([一-龠々ぁ-んァ-ヶa-zA-Z0-9０-９ー・]+(?<!同)(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|法|令))\s*[（\(][^）\)]*?以下[^「]*?「([^」]+)」と(?:いう|総称する|総称し|いい|称する)[^）\)]*?[\)）]/g;

  /**
   * 法令名の前方に誤って巻き込まれた地の文（助詞や文脈語句）を削ぎ落とす関数
   * utils.js の共通実装を使用
   */
  const cleanPrefixFromLawName = ext.cleanPrefixFromLawName || function(rawLawName) {
    return rawLawName ? rawLawName.trim() : '';
  };

  /**
   * 「…等の一部を改正する法律」の題名。前置きの削ぎ落としは「を」で名称を切るため「改正する法律」だけが
   * 残っていた（実データ60例規で144か所）。題名の形で読み直す。
   */
  const AMENDING_LAW_TITLE_REGEX = /((?:[一-龠々ァ-ヶー・0-9０-９]+(?:の|に関する|及び|並びに))*[一-龠々ァ-ヶー・0-9０-９]+の(?:一部|全部)を改正する(?:法律|政令|省令|府令))$/;

  function isAmendingLawTitle(name) {
    return /の(?:一部|全部)を改正する(?:法律|政令|省令|府令)$|^(?:一部|全部)?(?:を)?(?:改正|廃止)する(?:法律|政令|省令|府令)$/.test(name || '');
  }

  function recoverAmendingLawTitle(raw) {
    const m = (raw || '').match(AMENDING_LAW_TITLE_REGEX);
    return m ? m[1] : null;
  }

  /**
   * 改正前・廃止前の版を指す語（「…による改正前の地方税法」「旧地方税法」）。
   * 今の条文を見せると別の内容を見せることになるので、国の法令の印を付けない。
   */
  const OLD_VERSION_BEFORE_REGEX = /(?:改正前の|廃止前の|旧)$/;

  /**
   * 条例本文コンテナを事前走査し、初回登場法令の公布番号と略称定義（「以下「法」という。」等）を学習する
   * @param {HTMLElement} container 
   * @param {Array<HTMLElement>} [precollectedBlocks]
   */
  function scanKnownLawsAndAliases(container, precollectedBlocks = null) {
    if (!container) return;
    // 隣接する表セル（<td>）や段落（<p>）のテキストが区切りなく連結されるのを防ぎ、かつ読替表のセルを除外して走査する
    let text = '';
    const blocks = precollectedBlocks || (ext.collectLeafBlocks ? ext.collectLeafBlocks(container) : null);
    if (blocks && blocks.length > 0) {
      text = blocks
        .filter(b => !(ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(b)))
        .map(b => b.textContent || '')
        .join('\n');
    }
    if (!text) {
      text = container.textContent || '';
    }
    if (!text) return;

    const seenAliasesInScan = new Set();

    // 1. 公布番号付きの初回登場スキャン
    LAW_SCAN_WITH_NUM_REGEX.lastIndex = 0;
    let match;
    while ((match = LAW_SCAN_WITH_NUM_REGEX.exec(text)) !== null) {
      let rawLawName = match[1];
      const rawLawNum = match[2];
      const alias = match[3];

      // 前置詞・地の文の削ぎ落とし（「改正後の」は今の法令なので外す）
      const cleanLawName = cleanPrefixFromLawName(rawLawName).replace(/^.*?改正後の/, '');
      if (!cleanLawName || isLocalReikiOrExcludedLaw(cleanLawName, rawLawNum)) continue;
      // 改正法は同じ題名が法令番号違いで多数あるので、名称で覚えない（引用の場で法令番号から引く）
      if (isAmendingLawTitle(cleanLawName)) continue;
      // 改正前・廃止前の版は今の法令ではないので覚えない（覚えると以後の「改正前の地方税法」が法令名として引かれる）
      if (/(?:改正|廃止)前の/.test(cleanLawName)) continue;

      const normLawNum = ext.normalizeLawNum ? ext.normalizeLawNum(rawLawNum) : rawLawNum;

      if (!ext.externalLawState.knownLaws.has(cleanLawName)) {
        ext.externalLawState.knownLaws.set(cleanLawName, {
          lawName: cleanLawName,
          rawLawNum: rawLawNum,
          normalizedLawNum: normLawNum,
          lawId: null
        });
      }

      let effectiveAlias = alias;
      if (!effectiveAlias) {
        const afterParen = text.slice(match.index + match[0].length, match.index + match[0].length + 20);
        if (/^[\s　]*をい(?:う|い)/.test(afterParen)) {
          const lineStart = text.lastIndexOf('\n', match.index) + 1;
          const cleanPosInRaw = rawLawName.lastIndexOf(cleanLawName);
          const beforeLawOnLine = text.slice(lineStart, match.index + (cleanPosInRaw >= 0 ? cleanPosInRaw : 0));
          const colMatch = beforeLawOnLine.match(/^(?:[\s　]*(?:(?:第[0-9０-９一二三四五六七八九十百]+条(?:の[0-9０-９一二三四五六七八九十百]+)?|[0-9０-９]+|[一二三四五六七八九十百]+|[ア-ン])[\s　]+|[（(](?:[0-9０-９一二三四五六七八九十百]+|[ア-ン])[）)](?:の[0-9０-９一二三四五六七八九十百]+)?[\s　]*))*「?([一-龠々ぁ-んァ-ヶa-zA-Z0-9０-９ー・]{1,20})」?(?:[\s　]+|とは[、，\s　]*)$/);
          if (colMatch && /(?:法律|政令|府令|省令|規則|規程|要綱|基準|法|令)$/.test(colMatch[1])) {
            effectiveAlias = colMatch[1];
          }
        }
      }

      if (effectiveAlias) {
        const cleanAlias = effectiveAlias.trim();
        if (cleanAlias && cleanAlias !== cleanLawName && !seenAliasesInScan.has(cleanAlias)) {
          seenAliasesInScan.add(cleanAlias);
          ext.externalLawState.aliases.set(cleanAlias, cleanLawName);
        }
      }
    }

    // 2. 公布番号なしの略称定義スキャン（フォールバック）
    LAW_SCAN_ALIAS_ONLY_REGEX.lastIndex = 0;
    while ((match = LAW_SCAN_ALIAS_ONLY_REGEX.exec(text)) !== null) {
      let rawLawName = match[1];
      const alias = match[2];

      const cleanLawName = cleanPrefixFromLawName(rawLawName).replace(/^.*?改正後の/, '').trim();
      if (!cleanLawName || isLocalReikiOrExcludedLaw(cleanLawName, null)) continue;
      // 改正前・廃止前の版の略称（「…による廃止前の農用地整備公団法（以下「旧公団法」という。）」）は覚えない
      if (/(?:改正|廃止)前の/.test(cleanLawName)) continue;

      if (alias) {
        const cleanAlias = alias.trim();
        if (cleanAlias && cleanAlias !== cleanLawName) {
          if (!ext.externalLawState.aliases.has(cleanAlias) && !seenAliasesInScan.has(cleanAlias)) {
            seenAliasesInScan.add(cleanAlias);
            ext.externalLawState.aliases.set(cleanAlias, cleanLawName);
          }
        }
      }
    }
  }

  let cachedLawRefRegex = null;
  let cachedLawRefKey = null;
  let cachedLawDocRegex = undefined;
  let cachedLawDocKey = null;

  /**
   * 法令引用を検出する正規表現（動的エイリアス考慮版、条・項・号対応）
   * @returns {{single: RegExp, global: RegExp}}
   */
  function getLawRefRegex() {
    const aliasKeys = Array.from(ext.externalLawState.aliases.keys());
    const cacheKey = aliasKeys.join('\u0000');
    if (cachedLawRefRegex && cachedLawRefKey === cacheKey) {
      return cachedLawRefRegex;
    }

    const baseLawPattern = `(?:[\u4e00-\u7b2b\u7b2d-\u9faf々ぁ-んァ-ヶa-zA-Z0-9０-９ー・]|第(?![0-9０-９一二三四五六七八九十百千]+[条項号]))+(?<!同)${LAW_TYPE_SUFFIXES}`;
    let lawPattern = baseLawPattern;
    if (aliasKeys.length > 0) {
      const sortedAliases = aliasKeys
        .sort((a, b) => b.length - a.length)
        .map(k => k.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'));
      lawPattern = `(?:${sortedAliases.join('|')}|${baseLawPattern})`;
    }

    const bracketPattern = '(?:[（\\(](?:[^（）\\(\\)]|[（\\(][^（）\\(\\)]*?[）\\)])*?(?:明治|大正|昭和|平成|令和|以下|同法|政令|府令|省令|法律)[^（）\\(\\)]*?[）\\)])?';
    const regexStr = `(${lawPattern})${bracketPattern}(?:\\s*|　*)${CLAUSE_SUB_PATTERN}`;
    cachedLawRefKey = cacheKey;
    cachedLawRefRegex = {
      single: new RegExp(regexStr),
      global: new RegExp(regexStr, 'g')
    };
    return cachedLawRefRegex;
  }

  /**
   * 条番号なし単独法令名を検出する正規表現（knownLaws ベース、2文字以上の正式法令名）
   * @returns {{single: RegExp, global: RegExp}|null}
   */
  function getLawDocLinkRegex() {
    const knownKeys = Array.from(ext.externalLawState.knownLaws.keys())
      .filter(k => k && k.length >= 2 && !EXCLUDED_LAW_NAMES.has(k));
    const cacheKey = knownKeys.join('\u0000');
    if (cachedLawDocRegex !== undefined && cachedLawDocKey === cacheKey) {
      return cachedLawDocRegex;
    }
    cachedLawDocKey = cacheKey;
    if (knownKeys.length === 0) {
      cachedLawDocRegex = null;
      return null;
    }

    const sortedKeys = knownKeys
      .sort((a, b) => b.length - a.length)
      .map(k => k.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'));

    // 直前が「同」でなく、直後に全角半角の条・項番号が直接くっついていないパターン
    const patternStr = `(?<!同)(?:${sortedKeys.join('|')})`;
    cachedLawDocRegex = {
      single: new RegExp(patternStr),
      global: new RegExp(patternStr, 'g')
    };
    return cachedLawDocRegex;
  }

  /**
   * 条番号文字列から e-Gov 法令XML の Num 属性（例: "252_2"）を生成する
   * @param {string} rawClause - 例: "第252条の2", "第二百五十二条の二", "第6条"
   * @returns {string|null} - 例: "252_2", "6"
   */
  ext.toXmlArticleNum = function(rawClause) {
    if (!rawClause) return null;
    const normKey = ext.normalizeArticleKey ? ext.normalizeArticleKey(rawClause) : null;
    if (normKey) {
      return normKey.replace(/-/g, '_');
    }
    return null;
  };

  /**
   * e-Gov 法令API (v2) から法令名に対応する law_id および正式法令名を取得する
   * 初回記憶された法令番号（preferredLawNum）がある場合は最優先で照合します。
   * @param {string} lawName - 法令名 (例: "地方自治法")
   * @param {string|null} [preferredLawNum=null] - 優先照合する法令番号 (例: "昭和22年法律第67号")
   * @returns {Promise<{lawId: string, officialTitle: string, lawNum: string|null}|null>}
   */
  /**
   * 法令の覚えのキー。法令番号が分かれば番号も入れる（同じ名前の法律＝年ごとの「…の一部を改正する法律」等が、
   * 最初に引いたものに寄らないように）
   * @param {string} name
   * @param {string|null} lawNum
   * @returns {string}
   */
  function lawCacheKey(name, lawNum) {
    if (!lawNum) return name;
    const norm = ext.normalizeLawNum ? ext.normalizeLawNum(lawNum) : lawNum;
    return norm ? `${name}__${norm}` : name;
  }

  async function fetchLawInfo(lawName, preferredLawNum = null) {
    if (!lawName) return null;
    const cleanName = lawName.trim();

    // 照合対象とする法令番号（引数指定、または既知の法令番号）
    let targetLawNum = preferredLawNum;
    if (!targetLawNum && ext.externalLawState.knownLaws.has(cleanName)) {
      targetLawNum = ext.externalLawState.knownLaws.get(cleanName).rawLawNum;
    }

    const cacheKey = lawCacheKey(cleanName, targetLawNum);
    if (ext.externalLawState.lawIdCache.has(cacheKey) && ext.externalLawState.lawTitleCache.has(cacheKey)) {
      return {
        lawId: ext.externalLawState.lawIdCache.get(cacheKey),
        officialTitle: ext.externalLawState.lawTitleCache.get(cacheKey),
        lawNum: targetLawNum || null
      };
    }

    const inFlightKey = targetLawNum ? `${cleanName}__${targetLawNum}` : cleanName;

    // 過去に検索して見つからなかった法令は再問い合わせしない
    if (ext.externalLawState.notFoundLaws.has(inFlightKey)) return null;
    if (ext.externalLawState.inFlightIdFetches.has(inFlightKey)) {
      return ext.externalLawState.inFlightIdFetches.get(inFlightKey);
    }

    const fetchPromise = (async () => {
      try {
        let matched = null;

        // 【最優先】公布法令番号がある場合、法令番号による直接検索（/api/2/laws?law_num=...）を実行
        if (targetLawNum && ext.toKanjiLawNum) {
          const kanjiLawNum = ext.toKanjiLawNum(targetLawNum);
          if (kanjiLawNum) {
            const numUrl = 'https://laws.e-gov.go.jp/api/2/laws?law_num=' + encodeURIComponent(kanjiLawNum);
            try {
              const resNum = await ext.fetchWithRetry(numUrl, {
                headers: { 'Accept': 'application/json' }
              });
              if (resNum.ok) {
                const dataNum = await resNum.json();
                if (dataNum && Array.isArray(dataNum.laws) && dataNum.laws.length > 0) {
                  matched = dataNum.laws[0];
                }
              }
            } catch (numErr) {
              // 通信の失敗なら法令名での検索も通らないので、そのまま失敗とする
              if (ext.isNetworkError(numErr)) throw numErr;
              console.warn('egov-ext: law_num query failed, falling back to law_title:', numErr);
            }
          }
        }

        // 法令番号で特定できなかった場合、法令名による検索（/api/2/laws?law_title=...）へフォールバック
        if (!matched) {
          const titleUrl = 'https://laws.e-gov.go.jp/api/2/laws?law_title=' + encodeURIComponent(cleanName);
          const res = await ext.fetchWithRetry(titleUrl, {
            headers: { 'Accept': 'application/json' }
          });
          // サーバーの一時的な不調（500・503・429等）を「見つからない」と記憶すると、
          // この画面を開いている間ずっと引けなくなるので、失敗として扱い記憶しない
          // （該当なしは 200 で空の一覧が返る）
          if (ext.isTemporaryHttpStatus(res.status)) {
            const httpErr = new Error(`e-Gov法令APIから応答を得られませんでした（${res.status}）。少し待ってから、もう一度マウスを当ててください。`);
            httpErr.egovTemporaryError = true;
            throw httpErr;
          }
          const data = res.ok ? await res.json() : null;
          if (data && Array.isArray(data.laws) && data.laws.length > 0) {
            const normTargetLawNum = (targetLawNum && ext.normalizeLawNum) ? ext.normalizeLawNum(targetLawNum) : targetLawNum;
            if (normTargetLawNum) {
              matched = data.laws.find(l => {
                if (!l.law_info || !l.law_info.law_num) return false;
                const normApiLawNum = ext.normalizeLawNum ? ext.normalizeLawNum(l.law_info.law_num) : l.law_info.law_num;
                return normApiLawNum === normTargetLawNum;
              });
            }
            if (!matched) {
              matched = data.laws.find(l => l.revision_info && l.revision_info.law_title === cleanName);
            }
            if (!matched) {
              matched = data.laws.find(l => l.revision_info && l.revision_info.law_title.startsWith(cleanName));
            }
            if (!matched && data.laws[0]) {
              matched = data.laws[0];
            }
          }
        }

        if (matched && matched.law_info && matched.law_info.law_id) {
          const id = matched.law_info.law_id;
          const officialTitle = (matched.revision_info && matched.revision_info.law_title)
            || (matched.law_info && matched.law_info.law_title)
            || cleanName;
          const returnedLawNum = (matched.law_info && matched.law_info.law_num) || targetLawNum || null;

          ext.externalLawState.lawIdCache.set(cacheKey, id);
          ext.externalLawState.lawTitleCache.set(cacheKey, officialTitle);
          // 番号なしで引く分（名称だけの言及）は、今までどおり最初に見つかったものを使う
          if (!ext.externalLawState.lawIdCache.has(cleanName)) {
            ext.externalLawState.lawIdCache.set(cleanName, id);
            ext.externalLawState.lawTitleCache.set(cleanName, officialTitle);
          }
          ext.externalLawState.lawIdCache.set(officialTitle, id);
          ext.externalLawState.lawTitleCache.set(officialTitle, officialTitle);
          ext.externalLawState.lawTitleCache.set(id, officialTitle);

          // 正式名称を knownLaws にも即時登録
          if (!ext.externalLawState.knownLaws.has(officialTitle)) {
            ext.externalLawState.knownLaws.set(officialTitle, {
              lawName: officialTitle,
              rawLawNum: returnedLawNum,
              normalizedLawNum: (returnedLawNum && ext.normalizeLawNum) ? ext.normalizeLawNum(returnedLawNum) : returnedLawNum,
              lawId: id
            });
          }

          return {
            lawId: id,
            officialTitle: officialTitle,
            lawNum: returnedLawNum
          };
        }
        // 検索は成功したが該当なし。以降は問い合わせずに即 null を返す
        ext.externalLawState.notFoundLaws.add(inFlightKey);
        return null;
      } catch (err) {
        // 通信エラーは一時的な可能性があるため記憶せず、次回の操作で再試行する。
        // 吹き出しに理由を出せるよう投げ直す（管理画面に警告を積もらせないよう debug で記録）
        if (ext.isNetworkError(err) || err.egovTemporaryError) {
          console.debug('egov-ext: law info fetch failed (temporary):', cleanName, err);
          throw err;
        }
        console.warn('egov-ext: Failed to fetch law info for:', cleanName, err);
        return null;
      } finally {
        ext.externalLawState.inFlightIdFetches.delete(inFlightKey);
      }
    })();

    ext.externalLawState.inFlightIdFetches.set(inFlightKey, fetchPromise);
    return fetchPromise;
  }

  /**
   * e-Gov 法令API (v2) から法令名に対応する law_id を取得する
   * @param {string} lawName 
   * @param {string|null} [preferredLawNum=null] 
   * @returns {Promise<string|null>}
   */
  async function fetchLawId(lawName, preferredLawNum = null) {
    const info = await fetchLawInfo(lawName, preferredLawNum);
    return info ? info.lawId : null;
  }

  /**
   * e-Gov 法令API (v2) から法令XMLを取得しパースして Document を返す
   * @param {string} lawId - 法令ID (例: "322AC0000000067")
   * @returns {Promise<Document|null>}
   */
  async function fetchLawXml(lawId) {
    if (!lawId) return null;

    if (ext.externalLawState.lawXmlCache.has(lawId)) {
      return ext.externalLawState.lawXmlCache.get(lawId);
    }

    if (ext.externalLawState.inFlightFetches.has(lawId)) {
      return ext.externalLawState.inFlightFetches.get(lawId);
    }

    const fetchPromise = (async () => {
      try {
        const url = 'https://laws.e-gov.go.jp/api/2/law_file/xml/' + encodeURIComponent(lawId);
        // 法令全体の XML は大きい（地方税法は数MB）ので、時間切れを長めにする
        const res = await ext.fetchWithRetry(url, {
          headers: { 'Accept': 'application/xml, text/xml, */*' }
        }, undefined, LAW_XML_TIMEOUT_MS);
        if (!res.ok) return null;

        const xmlText = await res.text();
        const parser = new (window.DOMParser || DOMParser)();
        const doc = parser.parseFromString(xmlText, 'text/xml');

        if (doc.querySelector('parsererror')) {
          return null;
        }

        ext.externalLawState.lawXmlCache.set(lawId, doc);
        return doc;
      } catch (err) {
        // 通信の失敗は一時的なものなので記憶せず、吹き出しに理由を出せるよう投げ直す
        if (ext.isNetworkError(err)) {
          console.debug('egov-ext: law XML fetch failed (temporary):', lawId, err);
          throw err;
        }
        console.warn('egov-ext: Failed to fetch law XML for:', lawId, err);
        return null;
      } finally {
        ext.externalLawState.inFlightFetches.delete(lawId);
      }
    })();

    ext.externalLawState.inFlightFetches.set(lawId, fetchPromise);
    return fetchPromise;
  }

  /**
   * 法令XMLドキュメントから指定された条文ノード（<Article>）を特定する
   * @param {Document} xmlDoc 
   * @param {string} articleNum - Num属性 (例: "252_2")
   * @param {string} rawClause - 元テキスト (例: "第二百五十二条の二")
   * @returns {Element|null}
   */
  function findArticleElementInXml(xmlDoc, articleNum, rawClause) {
    if (!xmlDoc) return null;

    // 本文の「第５条」は国の法令の本則の条を指す（附則の条を引く書き方は検出していない）。
    // 以前は本則に無い番号を附則の同じ番号の条で、それも無ければ法令の最初の段落で黙って出していた
    const mainArticles = Array.from(xmlDoc.querySelectorAll('MainProvision Article'));

    // 1. Article[Num="..."] による厳密一致（本則だけ）
    if (articleNum) {
      const exact = mainArticles.find(a => a.getAttribute('Num') === articleNum);
      if (exact) return exact;

      // 「第五条から第七条まで　削除」は Num="5:7" の1つの条として入っている
      const target = parseXmlArticleNum(articleNum);
      if (target) {
        const range = mainArticles.find(a => {
          const num = a.getAttribute('Num') || '';
          const sep = num.indexOf(':');
          if (sep < 0) return false;
          const from = parseXmlArticleNum(num.slice(0, sep));
          const to = parseXmlArticleNum(num.slice(sep + 1));
          return from && to && compareArticleNums(from, target) <= 0 && compareArticleNums(target, to) <= 0;
        });
        if (range) return range;
      }
    }

    // 2. ArticleTitle によるテキスト一致フォールバック（本則だけ）
    if (rawClause) {
      const cleanClause = rawClause.trim();
      for (let i = 0; i < mainArticles.length; i++) {
        const tEl = mainArticles[i].querySelector(':scope > ArticleTitle');
        if (tEl && tEl.textContent.trim() === cleanClause) {
          return mainArticles[i];
        }
      }
    }

    // 3. 条の無い法令（本則が Paragraph だけ）のときだけ、その段落を出す。
    //    条のある法令で番号が見つからないとき（削除・繰り下げ等）は「見つからない」とする
    if (mainArticles.length === 0 && !xmlDoc.querySelector('Article')) {
      return xmlDoc.querySelector('MainProvision > Paragraph') || xmlDoc.querySelector('Paragraph');
    }

    return null;
  }

  /**
   * XML の条番号（"252_2"）を数の並び（[252, 2]）にする。読めなければ null
   * @param {string} num
   * @returns {number[]|null}
   */
  function parseXmlArticleNum(num) {
    if (!num || !/^\d+(?:_\d+)*$/.test(num)) return null;
    return num.split('_').map(Number);
  }

  /** 条番号の並び（[5] < [5, 2] < [6]）を比べる */
  function compareArticleNums(a, b) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const x = i < a.length ? a[i] : -1;
      const y = i < b.length ? b[i] : -1;
      if (x !== y) return x - y;
    }
    return 0;
  }

  /**
   * 号細分ノード（Subitem1〜4）を再帰的にパースして親要素に追加する
   * @param {Element} parentNode - 親ノード (Item または SubitemX)
   * @param {HTMLElement} containerEl - 追加先のコンテナ要素 (body)
   * @param {number} level - 階層深度 (1: Subitem1, 2: Subitem2, 3: Subitem3, 4: Subitem4)
   * @param {boolean} isParentTarget - 親がハイライト対象かどうか
   */
  function appendSubitems(parentNode, containerEl, level, isParentTarget) {
    if (level > 4) return;
    const tagName = `Subitem${level}`;
    const subitems = parentNode.querySelectorAll(`:scope > ${tagName}`);
    if (!subitems || subitems.length === 0) return;

    subitems.forEach(subNode => {
      const subDiv = document.createElement('div');
      subDiv.className = `egov-ext-law-preview-item egov-ext-law-preview-subitem${level}`;

      if (isParentTarget) {
        subDiv.classList.add('is-target-clause');
      }

      const titleNode = subNode.querySelector(`:scope > ${tagName}Title`);
      let titleText = titleNode ? titleNode.textContent.trim() : '';
      if (titleText && !titleText.endsWith('　') && !titleText.endsWith(' ')) {
        titleText += '　';
      }

      const sentences = subNode.querySelectorAll(`:scope > ${tagName}Sentence > Sentence, :scope > ${tagName}Sentence > Column > Sentence`);
      let sentText = '';
      sentences.forEach(s => sentText += s.textContent.trim());

      if (titleText) {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'egov-ext-law-preview-item-num';
        titleSpan.textContent = titleText;
        subDiv.appendChild(titleSpan);
      }

      const textSpan = document.createElement('span');
      textSpan.className = 'egov-ext-law-preview-text';
      textSpan.textContent = sentText;
      subDiv.appendChild(textSpan);

      containerEl.appendChild(subDiv);

      // さらに深い細分（Subitem(level+1)）を再帰探索
      appendSubitems(subNode, containerEl, level + 1, isParentTarget);
    });
  }

  /**
   * 法令条文ノードからポップアップ表示用のHTML要素を生成する
   * @param {string} lawName - 法令名（またはエイリアス解決名）
   * @param {string} lawId - 法令ID
   * @param {string} rawClause - 条項表記全体（例: "第252条の2第2項"）
   * @param {string} articleNum - Num属性値（例: "252_2"）
   * @param {Element} articleNode - XMLの <Article> または <Paragraph> ノード
   * @param {string|null} [rawLaw=null] - 本文中の表記（略称等の場合）
   * @param {string|null} [targetParaNum=null] - 特定対象の項番号 (算用数字, 例: "2")
   * @param {string|null} [targetItemNum=null] - 特定対象の号番号 (算用数字, 例: "1")
   * @param {string|null} [rawArticle=null] - 条番号部分（例: "第252条の2"）
   * @param {string|null} [officialLawTitle=null] - APIまたはXMLから取得した正式法令名
   * @returns {HTMLElement}
   */
  function buildLawPreviewDOM(lawName, lawId, rawClause, articleNum, articleNode, rawLaw = null, targetParaNum = null, targetItemNum = null, rawArticle = null, officialLawTitle = null) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-law-preview';

    // 1. ヘッダー部
    const header = document.createElement('div');
    header.className = 'egov-ext-law-preview-header';

    const badge = document.createElement('span');
    badge.className = 'egov-ext-law-preview-badge';
    badge.textContent = '国の法令';
    header.appendChild(badge);

    const titleEl = document.createElement('span');
    titleEl.className = 'egov-ext-law-preview-title';

    let captionText = '';
    const capNode = articleNode.querySelector(':scope > ArticleCaption');
    if (capNode) {
      captionText = capNode.textContent.trim();
    }

    let artTitleText = '';
    const titleNode = articleNode.querySelector(':scope > ArticleTitle');
    if (titleNode) {
      artTitleText = titleNode.textContent.trim();
    }

    // 条項表記の構築（本文表記 rawClause を優先し、必要なら項・号を補完）
    let clauseDisp = rawClause || artTitleText;
    // 範囲でまとめて削られた条（Num="5:7"）は、引用された条が入る範囲を添える（本文は「削除」）
    if (rawClause && artTitleText && (articleNode.getAttribute('Num') || '').includes(':')) {
      clauseDisp = `${rawClause}（${artTitleText}）`;
    }
    if (targetParaNum && !clauseDisp.includes('項')) {
      clauseDisp += ` 第${targetParaNum}項`;
    }
    if (targetItemNum && !clauseDisp.includes('号')) {
      clauseDisp += ` 第${targetItemNum}号`;
    }

    // 法令名の表示: API取得の正式法令名（officialLawTitle）を最優先で使用
    const effectiveLawTitle = officialLawTitle
      || ext.externalLawState.lawTitleCache.get(lawId)
      || ext.externalLawState.lawTitleCache.get(lawName)
      || lawName;

    titleEl.textContent = `${effectiveLawTitle} ${clauseDisp} ${captionText}`.trim();
    header.appendChild(titleEl);
    wrap.appendChild(header);

    // 2. 本文部
    const body = document.createElement('div');
    body.className = 'egov-ext-law-preview-body';

    // 各項（Paragraph）を走査
    const paragraphs = articleNode.querySelectorAll(':scope > Paragraph');
    if (paragraphs.length > 0) {
      paragraphs.forEach((pNode, pIndex) => {
        const pDiv = document.createElement('div');
        pDiv.className = 'egov-ext-law-preview-paragraph';

        const pNumAttr = pNode.getAttribute('Num') || String(pIndex + 1);
        const isFirstPara = (pNumAttr === '1' || pIndex === 0);

        // targetParaNum と一致するか判定
        const isTargetPara = (targetParaNum && pNumAttr === String(targetParaNum));
        if (isTargetPara) {
          pDiv.classList.add('is-target-clause');
        }

        const pNumNode = pNode.querySelector(':scope > ParagraphNum');
        const pNumText = pNumNode ? pNumNode.textContent.trim() : '';

        // 第1項の場合: 「第◯条　」（条番号 ＋ 全角スペース）を表示
        // 第2項以降の場合: 「２　」（全角算用数字 ＋ 全角スペース）を表示
        let numLabel = '';
        if (isFirstPara) {
          const artLabel = rawArticle || artTitleText;
          if (artLabel) {
            numLabel = artLabel + '　';
          }
        } else {
          if (pNumText) {
            numLabel = (ext.toFullWidthArabic ? ext.toFullWidthArabic(pNumText) : pNumText) + '　';
          } else {
            numLabel = (ext.toFullWidthArabic ? ext.toFullWidthArabic(pNumAttr) : pNumAttr) + '　';
          }
        }

        if (numLabel) {
          const numSpan = document.createElement('span');
          numSpan.className = 'egov-ext-law-preview-num';
          if (isFirstPara) {
            numSpan.classList.add('egov-ext-law-preview-art-num');
          }
          numSpan.textContent = numLabel;
          pDiv.appendChild(numSpan);
        }

        const sentences = pNode.querySelectorAll(':scope > ParagraphSentence > Sentence, :scope > ParagraphSentence > Column > Sentence');
        let sentenceText = '';
        sentences.forEach(s => sentenceText += s.textContent.trim());

        const textSpan = document.createElement('span');
        textSpan.className = 'egov-ext-law-preview-text';
        textSpan.textContent = sentenceText;
        pDiv.appendChild(textSpan);

        body.appendChild(pDiv);

        // 各号（Item）を走査
        const items = pNode.querySelectorAll(':scope > Item');
        if (items.length > 0) {
          items.forEach(itNode => {
            const itDiv = document.createElement('div');
            itDiv.className = 'egov-ext-law-preview-item';

            const itNumAttr = itNode.getAttribute('Num');
            // targetItemNum と一致するか判定（targetParaNum指定時はその項内のみ）
            const isTargetItem = (targetItemNum && itNumAttr === String(targetItemNum) && (!targetParaNum || isTargetPara));
            if (isTargetItem) {
              itDiv.classList.add('is-target-clause');
            }

            const itTitleNode = itNode.querySelector(':scope > ItemTitle');
            let itTitleText = itTitleNode ? itTitleNode.textContent.trim() : '';
            if (itTitleText && !itTitleText.endsWith('　') && !itTitleText.endsWith(' ')) {
              itTitleText += '　';
            }

            const itSentences = itNode.querySelectorAll(':scope > ItemSentence > Sentence, :scope > ItemSentence > Column > Sentence');
            let itSentText = '';
            itSentences.forEach(s => itSentText += s.textContent.trim());

            if (itTitleText) {
              const itTitleSpan = document.createElement('span');
              itTitleSpan.className = 'egov-ext-law-preview-item-num';
              itTitleSpan.textContent = itTitleText;
              itDiv.appendChild(itTitleSpan);
            }

            const itTextSpan = document.createElement('span');
            itTextSpan.textContent = itSentText;
            itDiv.appendChild(itTextSpan);

            body.appendChild(itDiv);

            // 号細分（Subitem1〜4: イ、ロ、(1)、(2) 等）を走査して追加
            appendSubitems(itNode, body, 1, isTargetItem);
          });
        }
      });
    } else {
      // Paragraph がない場合は直接のテキスト
      const pDiv = document.createElement('div');
      pDiv.className = 'egov-ext-law-preview-paragraph';
      pDiv.textContent = articleNode.textContent.trim();
      body.appendChild(pDiv);
    }

    wrap.appendChild(body);

    // 3. フッター部（公式e-Gov法令検索へのリンク）
    const footer = document.createElement('div');
    footer.className = 'egov-ext-law-preview-footer';

    const egovLink = document.createElement('a');
    egovLink.className = 'egov-ext-law-preview-link';
    const hash = articleNum ? `#Mp-At_${articleNum}` : '';
    egovLink.href = `https://laws.e-gov.go.jp/law/${encodeURIComponent(lawId)}${hash}`;
    egovLink.target = '_blank';
    egovLink.rel = 'noopener noreferrer';
    egovLink.innerHTML = 
      '<span>e-Gov法令検索で確認する</span>' +
      '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>' +
        '<polyline points="15 3 21 3 21 9"></polyline>' +
        '<line x1="10" y1="14" x2="21" y2="3"></line>' +
      '</svg>';
    footer.appendChild(egovLink);

    wrap.appendChild(footer);

    return wrap;
  }

  /**
   * ローディング表示用のDOMを生成する
   * @param {string} lawName 
   * @param {string} rawClause 
   * @param {string|null} [rawLaw=null] 
   * @param {string|null} [officialLawTitle=null] 
   * @returns {HTMLElement}
   */
  function buildLoadingDOM(lawName, rawClause, rawLaw = null, officialLawTitle = null) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-law-preview egov-ext-law-loading';
    const effectiveTitle = officialLawTitle || lawName;

    const header = document.createElement('div');
    header.className = 'egov-ext-law-preview-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-law-preview-badge';
    badge.textContent = '国の法令';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'egov-ext-law-preview-title';
    titleSpan.textContent = `${effectiveTitle} ${rawClause || ''}`;
    header.appendChild(badge);
    header.appendChild(titleSpan);

    const body = document.createElement('div');
    body.className = 'egov-ext-law-loading-body';
    const spinner = document.createElement('span');
    spinner.className = 'egov-ext-spinner';
    const msgSpan = document.createElement('span');
    msgSpan.textContent = 'e-Gov法令APIから条文を取得中...';
    body.appendChild(spinner);
    body.appendChild(msgSpan);

    wrap.appendChild(header);
    wrap.appendChild(body);
    return wrap;
  }

  /**
   * エラー表示用のDOMを生成する
   * @param {string} lawName 
   * @param {string} rawClause 
   * @param {string} msg 
   * @param {string|null} [rawLaw=null] 
   * @param {string|null} [officialLawTitle=null] 
   * @returns {HTMLElement}
   */
  function buildErrorDOM(lawName, rawClause, msg, rawLaw = null, officialLawTitle = null) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-law-preview egov-ext-law-error';
    const effectiveTitle = officialLawTitle || lawName;

    const header = document.createElement('div');
    header.className = 'egov-ext-law-preview-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-law-preview-badge';
    badge.textContent = '国の法令';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'egov-ext-law-preview-title';
    titleSpan.textContent = `${effectiveTitle} ${rawClause || ''}`;
    header.appendChild(badge);
    header.appendChild(titleSpan);

    const body = document.createElement('div');
    body.className = 'egov-ext-law-error-body';
    const msgSpan = document.createElement('span');
    msgSpan.textContent = msg || '条文を取得できませんでした';
    const link = document.createElement('a');
    link.href = 'https://laws.e-gov.go.jp/';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'egov-ext-law-preview-link';
    link.style.marginTop = '8px';
    link.style.display = 'inline-flex';
    link.textContent = 'e-Gov法令検索を開く ↗';
    body.appendChild(msgSpan);
    body.appendChild(link);

    wrap.appendChild(header);
    wrap.appendChild(body);
    return wrap;
  }

  /**
   * 項番号の正規化（算用数字へ）
   * @param {string|null} rawPara 
   * @returns {string|null}
   */
  function normalizePara(rawPara) {
    if (!rawPara) return null;
    return String(ext.kanjiToArabic ? ext.kanjiToArabic(rawPara) : rawPara)
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  }

  /**
   * 号番号・枝番の正規化（算用数字へ）
   * @param {string|null} rawItem 
   * @param {string|null} [rawItemBranch=null] 
   * @returns {string|null}
   */
  function normalizeItem(rawItem, rawItemBranch = null) {
    if (!rawItem) return null;
    let norm = String(ext.kanjiToArabic ? ext.kanjiToArabic(rawItem) : rawItem)
      .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    if (rawItemBranch) {
      const normBranch = String(ext.kanjiToArabic ? ext.kanjiToArabic(rawItemBranch) : rawItemBranch)
        .replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
      norm = `${norm}_${normBranch}`;
    }
    return norm;
  }

  /**
   * 1つの末端ブロック要素内の他法令引用をマークアップする
   * @param {HTMLElement} element 
   */
  function processBlockForExternalLaw(element) {
    if (!element || !element.childNodes) return;

    // 自作UIや既存のリンクは除外
    if (element.closest('.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container, a, select, button')) {
      return;
    }

    // ブロック自体の見出し判定: 自条例の新しい条（第◯条、附則等）の開始時は直前の国の法令コンテキストをリセット
    const blockText = (element.textContent || '').trim();
    if (/^第[0-9０-９一二三四五六七八九十百千万]+条/.test(blockText) || /^(?:附\s*則|別表)/.test(blockText)) {
      ext.externalLawState.lastExtLawRef = null;
    }

    // ?keyword= 検索ハイライト（span.query）が法令名を分断している場合は一時的に平坦化し、処理後に再適用する
    let queryWordsToRestore = null;
    if (ext.unwrapQuerySpans && element.querySelector && element.querySelector('span.query')) {
      if (ext.saveOriginalHTML) ext.saveOriginalHTML(element);
      const unwrapped = ext.unwrapQuerySpans(element);
      const urlWords = ext.getQueryKeywords ? ext.getQueryKeywords() : [];
      queryWordsToRestore = urlWords.length > 0 ? urlWords : unwrapped;
    }

    try {
    // テキストノードのみを収集
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.textContent || !node.textContent.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('.egov-ext-law-ref, .egov-ext-popup, a')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const textNodes = [];
    let currNode;
    while ((currNode = walker.nextNode())) {
      textNodes.push(currNode);
    }

    const { single: lawRefRegex, global: lawRefGlobalRegex } = getLawRefRegex();
    const sameLawRegex = SAME_LAW_REGEX;
    const sameLawGlobalRegex = SAME_LAW_GLOBAL_REGEX;
    const sameArtRegex = SAME_ART_REGEX;
    const sameArtGlobalRegex = SAME_ART_GLOBAL_REGEX;
    const localArtGlobalRegex = LOCAL_ART_GLOBAL_REGEX;
    const lawDocLinkRegexes = getLawDocLinkRegex();

    for (const textNode of textNodes) {
      const text = textNode.textContent;
      if (!text) continue;

      // いずれのパターンにも引っかからない場合は高速スキップ
      // ※条番号付き引用（lawRef / sameLaw / sameArt / localArt）は必ず「条」を含むため、includes('条') で先に足切りする
      const hasArtChar = text.includes('条');
      const hasLawDocMatch = lawDocLinkRegexes ? lawDocLinkRegexes.single.test(text) : false;
      if (!hasArtChar && !hasLawDocMatch) {
        continue;
      }
      const hasLawRefMatch = hasArtChar && lawRefRegex.test(text);
      const hasSameLawMatch = hasArtChar && text.includes('同') && sameLawRegex.test(text);
      const hasSameArtMatch = hasArtChar && text.includes('同条') && sameArtRegex.test(text);
      if (!hasLawDocMatch && !hasLawRefMatch && !hasSameLawMatch && !hasSameArtMatch) {
        // 自条例の条文参照（第◯条）が含まれている場合、国の法令文脈をリセット
        localArtGlobalRegex.lastIndex = 0;
        if (localArtGlobalRegex.test(text)) {
          ext.externalLawState.lastExtLawRef = null;
        }
        continue;
      }

      const matches = [];
      let m;

      // 1. 通常法令引用のスキャン
      if (hasLawRefMatch) {
        lawRefGlobalRegex.lastIndex = 0;
        while ((m = lawRefGlobalRegex.exec(text)) !== null) {
        let fullMatch = m[0];
        let rawLawWord = m[1];
        let prefixOffset = 0;
        const originalLawWord = m[1];
        const prefixMatch = rawLawWord.match(/^(?:及び|並びに|又は|若しくは|同|他の|各|当該|関係|現行|改正[前後]|から|より|[とにはをがでの、，・\s　])+/);
        if (prefixMatch) {
          prefixOffset = prefixMatch[0].length;
          rawLawWord = rawLawWord.substring(prefixOffset);
          fullMatch = fullMatch.substring(prefixOffset);
        }

        // fullMatch から公布法令番号を抽出（もし存在すれば）
        const lawNumMatch = fullMatch.match(/[（\(]\s*((?:明治|大正|昭和|平成|令和)\s*(?:元|[0-9０-９一二三四五六七八九十百千万]+)\s*年\s*(?:[^\s0-9０-９第〇一二三四五六七八九十百千万（）\(\)]+?)\s*(?:第\s*)?[0-9０-９一二三四五六七八九十百千万]+\s*号)/);
        const extractedLawNum = lawNumMatch ? lawNumMatch[1] : null;

        // 前方に巻き込まれた地の文（助詞や文脈語句）の削ぎ落とし
        let cleanWord = null;
        for (const knownName of ext.externalLawState.knownLaws.keys()) {
          if (rawLawWord.endsWith(knownName)) {
            cleanWord = knownName;
            break;
          }
        }

        // 登録された略称（法、令、規則、規程、省令等）の後方一致照合
        // 例: 「に掲げる場合に関する法」->「法」、「条例の規定による令」->「令」
        // ※公布番号を伴う引用（「◯◯法施行規則（昭和…号）第1条」）は初出の正式名称なので略称への縮小を行わない
        if (!cleanWord && !extractedLawNum && ext.externalLawState.aliases) {
          const sortedAliases = Array.from(ext.externalLawState.aliases.keys())
            .sort((a, b) => b.length - a.length);
          for (const alias of sortedAliases) {
            if (rawLawWord.endsWith(alias)) {
              const cutIdx = rawLawWord.length - alias.length;
              if (cutIdx === 0) {
                cleanWord = alias;
                break;
              }
              const prevChar = rawLawWord[cutIdx - 1];
              const prefixPart = rawLawWord.substring(0, cutIdx);
              // 「個人情報の保護に関する法律」「基準等を定める省令」等が汎用略称（「法律」「省令」等）に縮小されるのを防ぐ
              if (/^(?:法律|政令|省令|府令|規則|規程|要綱)$/.test(alias) && /(?:に関する|に関し|を定める|を改正する)$/.test(prefixPart)) {
                continue;
              }
              // 直前が漢字以外（ひらがな、助詞、記号）または前置修飾表現（「に関する」「に基づく」「に掲げる」「定める」等）で終わる場合
              if (!/[\u4e00-\u9faf々]/.test(prevChar) || /(?:に関する|に関し|に係る|について|に基づく|に基づき|による|により|によって|(?<!を)(?:に掲げる|掲げる|に定める|定める|に規定する|規定する))$/.test(prefixPart)) {
                cleanWord = alias;
                break;
              }
            }
          }
        }

        if (!cleanWord) {
          cleanWord = cleanPrefixFromLawName(rawLawWord);
        }

        if (cleanWord && cleanWord !== rawLawWord && rawLawWord.endsWith(cleanWord)) {
          const cutLen = rawLawWord.length - cleanWord.length;
          prefixOffset += cutLen;
          rawLawWord = cleanWord;
          fullMatch = fullMatch.substring(cutLen);
        }

        // 「改正後の租税特別措置法」は今の法令なので「改正後の」を外す
        const afterVersion = rawLawWord.match(/^.*?改正後の/);
        if (afterVersion && afterVersion[0].length < rawLawWord.length) {
          prefixOffset += afterVersion[0].length;
          rawLawWord = rawLawWord.substring(afterVersion[0].length);
          fullMatch = fullMatch.substring(afterVersion[0].length);
        }

        // 「…等の一部を改正する法律」は題名全体を読み直す。題名が同じ改正法は多数あるので、
        // 法令番号が書かれていないものは引かない
        if (isAmendingLawTitle(rawLawWord)) {
          const title = recoverAmendingLawTitle(originalLawWord);
          if (!title || !extractedLawNum) continue;
          prefixOffset = originalLawWord.length - title.length;
          rawLawWord = title;
          fullMatch = m[0].substring(prefixOffset);
        }

        const matchStart = m.index + prefixOffset;
        const matchEnd = matchStart + fullMatch.length;

        // 改正前・廃止前の版の引用は引かない。直後の「同法」も同じ版を指すので文脈を切る
        if (OLD_VERSION_BEFORE_REGEX.test(text.slice(Math.max(0, matchStart - 5), matchStart)) || /(?:改正|廃止)前の/.test(rawLawWord)) {
          ext.externalLawState.lastExtLawRef = null;
          continue;
        }

        // 1文字の略称（法、令等）の場合、直前が漢字（方法、工法、命令等）なら除外
        if (rawLawWord.length === 1 && matchStart > 0) {
          const prevChar = text[matchStart - 1];
          if (/\p{Script=Han}/u.test(prevChar)) {
            continue;
          }
        }

        // 自治体例規（地方公共団体の条例・規則・規程等）や除外対象ならスキップ
        if (isLocalReikiOrExcludedLaw(rawLawWord, extractedLawNum)) {
          continue;
        }

        matches.push({
          type: 'lawRef',
          start: matchStart,
          end: matchEnd,
          fullMatch: fullMatch,
          rawLawWord: rawLawWord,
          rawClause: m[2],
          rawArticle: m[3],
          rawPara: m[6],
          rawItem: m[7],
          rawItemBranch: m[8],
          rawLawNum: extractedLawNum
        });
      }
      }

      // 2. 同法・同令・同規則引用のスキャン
      if (hasSameLawMatch) {
        sameLawGlobalRegex.lastIndex = 0;
        while ((m = sameLawGlobalRegex.exec(text)) !== null) {
          matches.push({
            type: 'sameLaw',
            start: m.index,
            end: m.index + m[0].length,
            fullMatch: m[0],
            sameWord: m[1],
            rawClause: m[2],
            rawArticle: m[3],
            rawPara: m[6],
            rawItem: m[7],
            rawItemBranch: m[8]
          });
        }
      }

      // 3. 同条引用のスキャン
      if (hasSameArtMatch) {
        sameArtGlobalRegex.lastIndex = 0;
        while ((m = sameArtGlobalRegex.exec(text)) !== null) {
          matches.push({
            type: 'sameArt',
            start: m.index,
            end: m.index + m[0].length,
            fullMatch: m[0],
            sameWord: m[1],
            artBranch: m[2],
            rawPara: m[3],
            rawItem: m[4],
            rawItemBranch: m[5]
          });
        }
      }

      // 4. 自条例の条文参照（リセット用）
      if (hasArtChar) {
        localArtGlobalRegex.lastIndex = 0;
        while ((m = localArtGlobalRegex.exec(text)) !== null) {
          matches.push({
            type: 'localRef',
            start: m.index,
            end: m.index + m[0].length,
            fullMatch: m[0]
          });
        }
      }

      // 5. 条番号なし単独法令名（e-Gov該当ページ直接ジャンプリンク）のスキャン
      if (hasLawDocMatch && lawDocLinkRegexes) {
        lawDocLinkRegexes.global.lastIndex = 0;
        let mDoc;
        while ((mDoc = lawDocLinkRegexes.global.exec(text)) !== null) {
          const rawMatch = mDoc[0];
          const matchStart = mDoc.index;
          const matchEnd = matchStart + rawMatch.length;

          // 直前が漢字の場合は複合語の可能性があるため除外
          if (matchStart > 0) {
            const prevChar = text[matchStart - 1];
            if (/[\u4e00-\u9faf]/.test(prevChar)) {
              continue;
            }
          }
          // 改正前・廃止前の版の言及は引かない
          if (OLD_VERSION_BEFORE_REGEX.test(text.slice(Math.max(0, matchStart - 5), matchStart))) {
            continue;
          }
          const afterText = text.slice(matchEnd, matchEnd + 30);
          // 改正法の題名の一部（「地方税法等の一部を改正する法律」の「地方税法」）は引かない
          if (/^等?の(?:一部|全部)を改正する/.test(afterText)) {
            continue;
          }
          // 別の法令・自治体例規の題名の一部（「個人情報の保護に関する法律施行条例」「地方自治法施行令」
          // 「個人情報の保護に関する法律の施行に関する条例」等）を途中切断しない
          if (/^(?:施行(?:令|規則|条例|規程|細則|法)|の施行(?:に関(?:する|し)|に伴う)[^。、，（）()\s　]{0,20}(?:条例|規則|規程|細則)|条例|規則|規程|細則|政令|省令|府令)/.test(afterText)) {
            continue;
          }

          const knownData = ext.externalLawState.knownLaws.get(rawMatch) || null;
          const rawLawNum = knownData ? knownData.rawLawNum : null;

          if (isLocalReikiOrExcludedLaw(rawMatch, rawLawNum)) {
            continue;
          }

          matches.push({
            type: 'lawDocLink',
            start: matchStart,
            end: matchEnd,
            fullMatch: rawMatch,
            resolvedLawName: rawMatch,
            rawLawNum: rawLawNum
          });
        }
      }

      if (matches.length === 0) continue;

      // 開始位置で昇順ソート（同じ位置なら最長一致優先）
      matches.sort((a, b) => {
        if (a.start !== b.start) return a.start - b.start;
        return (b.end - b.start) - (a.end - a.start);
      });

      // 重なり除去（先頭一致・最長優先）
      const validMatches = [];
      let currentEnd = 0;
      for (const match of matches) {
        if (match.start < currentEnd) {
          continue;
        }
        validMatches.push(match);
        currentEnd = match.end;
      }

      // 各マッチを順番に評価し、文脈追跡・データ属性を決定
      for (const match of validMatches) {
        if (match.type === 'localRef') {
          // 自条例自身の条文参照が出現したため、国の法令コンテキストをリセット
          ext.externalLawState.lastExtLawRef = null;
          continue;
        }

        if (match.type === 'lawRef') {
          let resolvedLawName = match.rawLawWord;
          if (ext.externalLawState.aliases.has(match.rawLawWord)) {
            resolvedLawName = ext.externalLawState.aliases.get(match.rawLawWord);
          }

          if (!ext.externalLawState.aliases.has(match.rawLawWord) && (EXCLUDED_LAW_NAMES.has(resolvedLawName) || !resolvedLawName || isLocalReikiOrExcludedLaw(resolvedLawName, match.rawLawNum))) {
            continue;
          }

          const articleNum = ext.toXmlArticleNum(match.rawArticle);
          const normParaNum = normalizePara(match.rawPara);
          const normItemNum = normalizeItem(match.rawItem, match.rawItemBranch);

          // 直前の国の法令コンテキストを更新
          ext.externalLawState.lastExtLawRef = {
            lawName: resolvedLawName,
            rawLaw: match.rawLawWord,
            rawArticle: match.rawArticle,
            articleNum: articleNum
          };

          match.resolvedLawName = resolvedLawName;
          match.articleNum = articleNum;
          match.normParaNum = normParaNum;
          match.normItemNum = normItemNum;
          match.tooltipTitle = `${resolvedLawName} ${match.rawClause} の条文をプレビュー`;
          match.shouldRender = true;
        } else if (match.type === 'sameLaw') {
          // 直前の国の法令コンテキストを引き継ぎ、条番号を更新
          if (!ext.externalLawState.lastExtLawRef) {
            continue;
          }

          const resolvedLawName = ext.externalLawState.lastExtLawRef.lawName;
          const articleNum = ext.toXmlArticleNum(match.rawArticle);
          const normParaNum = normalizePara(match.rawPara);
          const normItemNum = normalizeItem(match.rawItem, match.rawItemBranch);

          ext.externalLawState.lastExtLawRef.rawArticle = match.rawArticle;
          ext.externalLawState.lastExtLawRef.articleNum = articleNum;

          match.resolvedLawName = resolvedLawName;
          match.rawLawWord = match.sameWord;
          match.articleNum = articleNum;
          match.normParaNum = normParaNum;
          match.normItemNum = normItemNum;
          match.tooltipTitle = `${resolvedLawName} ${match.rawClause} の条文をプレビュー`;
          match.shouldRender = true;
        } else if (match.type === 'sameArt') {
          // 直前の国の法令コンテキスト（法令名および条番号）を引き継ぐ
          if (!ext.externalLawState.lastExtLawRef) {
            continue;
          }

          const resolvedLawName = ext.externalLawState.lastExtLawRef.lawName;
          let effectiveRawArticle = ext.externalLawState.lastExtLawRef.rawArticle;
          let effectiveArticleNum = ext.externalLawState.lastExtLawRef.articleNum;

          if (match.artBranch) {
            effectiveRawArticle = `${effectiveRawArticle}の${match.artBranch}`;
            effectiveArticleNum = ext.toXmlArticleNum(effectiveRawArticle);
          }

          const normParaNum = normalizePara(match.rawPara);
          const normItemNum = normalizeItem(match.rawItem, match.rawItemBranch);

          let displayClause = effectiveRawArticle;
          if (match.rawPara) displayClause += `第${match.rawPara}項`;
          if (match.rawItem) {
            displayClause += `第${match.rawItem}号`;
            if (match.rawItemBranch) displayClause += `の${match.rawItemBranch}`;
          }

          match.resolvedLawName = resolvedLawName;
          match.rawLawWord = match.sameWord;
          match.rawArticle = effectiveRawArticle;
          match.articleNum = effectiveArticleNum;
          match.rawClause = displayClause;
          match.normParaNum = normParaNum;
          match.normItemNum = normItemNum;
          match.tooltipTitle = `${resolvedLawName} ${displayClause} の条文をプレビュー`;
          match.shouldRender = true;
        } else if (match.type === 'lawDocLink') {
          const resolvedLawName = match.resolvedLawName;
          if (EXCLUDED_LAW_NAMES.has(resolvedLawName) || !resolvedLawName) {
            continue;
          }

          match.tooltipTitle = `e-Gov法令検索で「${resolvedLawName}」を開く（外部サイト）`;
          match.shouldRender = true;

          // 直後の「同法」等の文脈参照に備え、国の法令コンテキストを更新
          ext.externalLawState.lastExtLawRef = {
            lawName: resolvedLawName,
            rawLaw: resolvedLawName,
            rawArticle: null,
            articleNum: null
          };
        }
      }

      const renderableMatches = validMatches.filter(m => m.shouldRender);
      if (renderableMatches.length === 0) continue;

      const frag = document.createDocumentFragment();
      let lastIndex = 0;

      // 親要素が自治体DBの既存アンカーリンク <a> かどうか確認
      const parentAnchor = (textNode.parentElement && textNode.parentElement.closest)
        ? textNode.parentElement.closest('a')
        : (textNode.parentNode && textNode.parentNode.nodeType === 1 && textNode.parentNode.tagName.toLowerCase() === 'a' ? textNode.parentNode : null);

      if (parentAnchor && parentAnchor.getAttribute('href') && parentAnchor.getAttribute('href').includes('#')) {
        parentAnchor.dataset.egovBypass = 'true';
        parentAnchor.classList.add('egov-ext-bypassed-link');
        parentAnchor.addEventListener('click', (e) => {
          e.preventDefault();
        }, true);
      }

      for (const m of renderableMatches) {
        if (m.start > lastIndex) {
          frag.appendChild(document.createTextNode(text.substring(lastIndex, m.start)));
        }

        if (m.type === 'lawDocLink') {
          const isNestedInA = !!parentAnchor;
          const a = document.createElement(isNestedInA ? 'span' : 'a');
          a.className = 'egov-ext-law-ref egov-ext-law-doc-link';
          a.textContent = m.fullMatch;
          a.dataset.lawName = m.resolvedLawName;
          a.dataset.rawLaw = m.fullMatch;
          if (m.rawLawNum) {
            a.dataset.lawNum = m.rawLawNum;
          }
          if (isNestedInA) {
            a.setAttribute('role', 'link');
            a.tabIndex = 0;
          } else {
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener noreferrer');
          }
          a.setAttribute('title', m.tooltipTitle);

          // すでに lawId がキャッシュされていれば、即時に正式な href を付与
          const cachedLawId = ext.externalLawState.lawIdCache.get(lawCacheKey(m.resolvedLawName, m.rawLawNum));
          const initialHref = cachedLawId
            ? `https://laws.e-gov.go.jp/law/${encodeURIComponent(cachedLawId)}`
            : 'https://laws.e-gov.go.jp/';
          if (!isNestedInA) {
            a.href = initialHref;
          } else {
            a.dataset.destHref = initialHref;
          }

          // ホバー（mouseenter）時にバックグラウンドで lawId を先行取得（プリフェッチ）
          a.addEventListener('mouseenter', () => {
            if (!ext.externalLawState.lawIdCache.has(lawCacheKey(m.resolvedLawName, m.rawLawNum))) {
              fetchLawInfo(m.resolvedLawName, m.rawLawNum).then(info => {
                if (info && info.lawId) {
                  const resolvedUrl = `https://laws.e-gov.go.jp/law/${encodeURIComponent(info.lawId)}`;
                  if (!isNestedInA) {
                    a.href = resolvedUrl;
                  } else {
                    a.dataset.destHref = resolvedUrl;
                  }
                }
              }).catch(() => {});
            }
          }, { once: true });

          // クリック時のフォールバック処理（未解決時に即時API取得して遷移）
          a.addEventListener('click', async (e) => {
            e.stopPropagation();
            const currentId = ext.externalLawState.lawIdCache.get(lawCacheKey(m.resolvedLawName, m.rawLawNum));
            if (isNestedInA || !currentId) {
              e.preventDefault();
              try {
                const info = await fetchLawInfo(m.resolvedLawName, m.rawLawNum);
                if (info && info.lawId) {
                  const targetUrl = `https://laws.e-gov.go.jp/law/${encodeURIComponent(info.lawId)}`;
                  if (!isNestedInA) a.href = targetUrl;
                  window.open(targetUrl, '_blank', 'noopener,noreferrer');
                } else {
                  const fallbackUrl = (!isNestedInA && a.href) ? a.href : (a.dataset.destHref || 'https://laws.e-gov.go.jp/');
                  window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
                }
              } catch (err) {
                window.open('https://laws.e-gov.go.jp/', '_blank', 'noopener,noreferrer');
              }
            }
          });

          // キーボード操作（Enterで開く）
          if (isNestedInA) {
            a.addEventListener('keydown', async (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                try {
                  const info = await fetchLawInfo(m.resolvedLawName, m.rawLawNum);
                  if (info && info.lawId) {
                    window.open(`https://laws.e-gov.go.jp/law/${encodeURIComponent(info.lawId)}`, '_blank', 'noopener,noreferrer');
                  } else {
                    window.open(a.dataset.destHref || 'https://laws.e-gov.go.jp/', '_blank', 'noopener,noreferrer');
                  }
                } catch (err) {
                  window.open('https://laws.e-gov.go.jp/', '_blank', 'noopener,noreferrer');
                }
              }
            });
          }

          frag.appendChild(a);
        } else {
          const span = document.createElement('span');
          span.className = 'egov-ext-law-ref';
          span.textContent = m.fullMatch;
          span.dataset.lawName = m.resolvedLawName;
          span.dataset.rawLaw = m.rawLawWord;
          span.dataset.rawClause = m.rawClause;
          span.dataset.rawArticle = m.rawArticle;
          if (m.rawLawNum) {
            span.dataset.lawNum = m.rawLawNum;
          }
          if (m.articleNum) {
            span.dataset.articleNum = m.articleNum;
          }
          if (m.normParaNum) {
            span.dataset.paraNum = m.normParaNum;
          }
          if (m.normItemNum) {
            span.dataset.itemNum = m.normItemNum;
          }
          span.setAttribute('tabindex', '0');
          span.setAttribute('role', 'button');
          span.setAttribute('title', m.tooltipTitle);
          span.addEventListener('click', (e) => e.stopPropagation());

          frag.appendChild(span);
        }

        lastIndex = m.end;
      }

      if (lastIndex < text.length) {
        frag.appendChild(document.createTextNode(text.substring(lastIndex)));
      }

      if (textNode.parentNode) {
        if (!element._egov_originalHTML && ext.saveOriginalHTML) {
          ext.saveOriginalHTML(element);
        }
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }
    } finally {
      if (queryWordsToRestore && queryWordsToRestore.length > 0 && ext.reHighlightKeywords) {
        ext.reHighlightKeywords(element, queryWordsToRestore);
      }
    }
  }

  /**
   * 他法令ホバーイベントの初期化
   */
  function setupExternalLawHover() {
    if (hoverIntent) return;

    lawTooltipEl = ext.ensurePopupEl ? ext.ensurePopupEl(lawTooltipEl, 'egov-ext-popup egov-ext-popup--law-preview') : null;

    const showPreviewForElement = async (target) => {
      activeRefEl = target;
      const lawName = target.dataset.lawName;
      const rawLaw = target.dataset.rawLaw || lawName;
      const rawClause = target.dataset.rawClause;
      const rawArticle = target.dataset.rawArticle || rawClause;
      const articleNum = target.dataset.articleNum;
      const paraNum = target.dataset.paraNum || null;
      const itemNum = target.dataset.itemNum || null;
      const preferredLawNum = target.dataset.lawNum || null;

      if (!lawName) return;

      const rect = target.getBoundingClientRect();
      const cacheKey = `${lawName}:${articleNum || rawArticle}:${paraNum || ''}:${itemNum || ''}`;

      // 既知またはキャッシュされた正式法令名の事前取得
      let cachedOfficialTitle = ext.externalLawState.lawTitleCache.get(lawName) || null;
      if (!cachedOfficialTitle && ext.externalLawState.knownLaws.has(lawName)) {
        cachedOfficialTitle = ext.externalLawState.knownLaws.get(lawName).lawName;
      }

      // 1. キャッシュが存在する場合、即時表示
      if (ext.externalLawState.previewDomCache.has(cacheKey)) {
        const cachedDOM = ext.externalLawState.previewDomCache.get(cacheKey);
        if (ext.setPopupContent && ext.positionPopup && ext.showPopup) {
          ext.setPopupContent(lawTooltipEl, cachedDOM.cloneNode(true));
          ext.positionPopup(lawTooltipEl, rect);
          ext.showPopup(lawTooltipEl);
        }
        return;
      }

      // 2. キャッシュがない場合、ローディング表示
      const loadingDOM = buildLoadingDOM(lawName, rawClause, rawLaw, cachedOfficialTitle);
      if (ext.setPopupContent && ext.positionPopup && ext.showPopup) {
        ext.setPopupContent(lawTooltipEl, loadingDOM);
        ext.positionPopup(lawTooltipEl, rect);
        ext.showPopup(lawTooltipEl);
      }

      // 3. API経由で非同期取得（公布番号優先）
      try {
        const lawInfo = await fetchLawInfo(lawName, preferredLawNum);
        if (!lawInfo || !lawInfo.lawId) {
          throw new Error(`法令「${lawName}」がe-Govに見つかりませんでした`);
        }
        const lawId = lawInfo.lawId;
        const officialTitle = lawInfo.officialTitle || cachedOfficialTitle || lawName;

        const xmlDoc = await fetchLawXml(lawId);
        if (!xmlDoc) {
          throw new Error(`法令「${lawName}」の条文データを取得できませんでした`);
        }

        // XMLのLawTitleでさらに高精度に補完
        const xmlLawTitle = xmlDoc.querySelector('LawTitle')?.textContent.trim();
        const finalOfficialTitle = xmlLawTitle || officialTitle;
        if (finalOfficialTitle) {
          ext.externalLawState.lawTitleCache.set(lawName, finalOfficialTitle);
          ext.externalLawState.lawTitleCache.set(lawId, finalOfficialTitle);
        }

        const articleNode = findArticleElementInXml(xmlDoc, articleNum, rawArticle);
        if (!articleNode) {
          throw new Error(`条文「${rawArticle || rawClause}」が見つかりませんでした`);
        }

        const previewDOM = buildLawPreviewDOM(
          lawName, lawId, rawClause, articleNum, articleNode,
          rawLaw, paraNum, itemNum, rawArticle, finalOfficialTitle
        );
        ext.externalLawState.previewDomCache.set(cacheKey, previewDOM);

        // 取得完了時、まだ対象要素に注目している場合のみ更新
        if (activeRefEl === target && ext.setPopupContent && ext.positionPopup && ext.showPopup) {
          ext.setPopupContent(lawTooltipEl, previewDOM.cloneNode(true));
          const latestRect = target.getBoundingClientRect();
          ext.positionPopup(lawTooltipEl, latestRect);
          ext.showPopup(lawTooltipEl);
        }
      } catch (err) {
        if (activeRefEl === target && ext.setPopupContent && ext.positionPopup && ext.showPopup) {
          const errDOM = buildErrorDOM(lawName, rawClause, err.message, rawLaw, cachedOfficialTitle);
          ext.setPopupContent(lawTooltipEl, errDOM);
          const latestRect = target.getBoundingClientRect();
          ext.positionPopup(lawTooltipEl, latestRect);
          ext.showPopup(lawTooltipEl);
        }
      }
    };

    const hidePreview = () => {
      activeRefEl = null;
      if (ext.hidePopup && lawTooltipEl) {
        ext.hidePopup(lawTooltipEl);
      }
    };

    hoverIntent = ext.createHoverIntent ? ext.createHoverIntent({
      getEl: () => lawTooltipEl,
      enterDelay: 180,
      leaveDelay: 150,
      onShow: (target) => showPreviewForElement(target)
    }) : null;

    ext.lawPreviewTooltipEl = lawTooltipEl;
    ext.externalLawHoverIntent = hoverIntent;

    // イベント委譲
    document.addEventListener('mouseover', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('.egov-ext-law-ref') : null;
      if (target) {
        // 単独法令名リンク (.egov-ext-law-doc-link) は条文プレビュー吹き出しの対象外
        if (target.classList.contains('egov-ext-law-doc-link')) {
          hidePreview();
          return;
        }
        if (hoverIntent) hoverIntent.enter(target);
        return;
      }
      if (lawTooltipEl && e.target && e.target.closest && e.target.closest('.egov-ext-popup--law-preview')) {
        if (hoverIntent) hoverIntent.hold();
      }
    });

    document.addEventListener('mouseout', (e) => {
      if (!lawTooltipEl) return;
      const related = e.relatedTarget;
      if (!related) {
        if (hoverIntent) hoverIntent.leave();
        return;
      }
      const toRef = related.closest ? related.closest('.egov-ext-law-ref') : null;
      const toTooltip = (related === lawTooltipEl) || (lawTooltipEl.contains && lawTooltipEl.contains(related));
      if (!toRef && !toTooltip) {
        if (hoverIntent) hoverIntent.leave();
      }
    });

    document.addEventListener('focusin', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('.egov-ext-law-ref') : null;
      if (target && !target.classList.contains('egov-ext-law-doc-link')) {
        showPreviewForElement(target);
      }
    });

    document.addEventListener('focusout', (e) => {
      const target = e.target && e.target.closest ? e.target.closest('.egov-ext-law-ref') : null;
      // 吹き出しの中のリンクを押したときに閉じると、リンクが開かない（ext.isFocusStayingWithPopup）
      if (target && !(ext.isFocusStayingWithPopup && ext.isFocusStayingWithPopup(e, lawTooltipEl))) {
        hidePreview();
      }
    });
  }

  /**
   * 本文内の他法令引用を検出してプレビュー機能を有効化する
   * @param {HTMLElement} [container] 
   */
  ext.enableExternalLawPreview = function(container) {
    if (!ext.settings || ext.settings.global === false || ext.settings.externalLaw === false) {
      ext.disableExternalLawPreview();
      return;
    }

    setupExternalLawHover();

    const targetContainer = container || (ext.getLawBody ? ext.getLawBody() : document.querySelector('#primaryInner2, #primary, .reiki-detail #content'));
    if (!targetContainer) return;

    const leafBlocks = ext.collectLeafBlocks ? ext.collectLeafBlocks(targetContainer, {
      excludedSelector: '.egov-ext-law-ref, .egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section'
    }) : [];

    // 条例文脈から初回公布番号と略称定義（「以下「法」という。」等）を学習
    scanKnownLawsAndAliases(targetContainer, leafBlocks);
    ext.externalLawState.lastExtLawRef = null;

    if (leafBlocks.length > 0) {
      if (container) {
        leafBlocks.forEach(processBlockForExternalLaw);
      } else if (ext.runTaskInChunks) {
        ext.runTaskInChunks('externalLaw', leafBlocks, processBlockForExternalLaw, 100);
      } else {
        leafBlocks.forEach(processBlockForExternalLaw);
      }
    }

    ext.externalLawState.mounted = true;
  };

  /**
   * 他法令プレビューを無効化し、DOMを元に戻す
   */
  ext.disableExternalLawPreview = function() {
    if (hoverIntent) {
      hoverIntent.cancel();
    }
    if (ext.hidePopup && lawTooltipEl) {
      ext.hidePopup(lawTooltipEl);
    }
    activeRefEl = null;
    ext.externalLawState.lastExtLawRef = null;

    // マークアップされた span.egov-ext-law-ref をテキストノードに復元
    const refs = document.querySelectorAll('.egov-ext-law-ref');
    refs.forEach(span => {
      const text = span.textContent;
      const textNode = document.createTextNode(text);
      if (span.parentNode) {
        span.parentNode.replaceChild(textNode, span);
      }
    });

    if (ext.externalLawState.knownLaws) {
      ext.externalLawState.knownLaws.clear();
    }
    if (ext.externalLawState.aliases) {
      ext.externalLawState.aliases.clear();
    }
  };

  /**
   * 別の例規へ移ったとき（content.js の lawIdChanged）に、前の例規の本文から学んだものを捨てる。
   * 初出の法令番号（knownLaws）・略称（「以下「法」という。」）・「同法」の文脈は例規ごとのもの。
   * e-Gov から引いた法令の覚え（法令名・番号 → law_id、XML）は例規によらないので残す
   */
  ext.resetExternalLawPageState = function() {
    ext.externalLawState.knownLaws.clear();
    ext.externalLawState.aliases.clear();
    ext.externalLawState.lastExtLawRef = null;
  };

  // テスト用・内部連携用のヘルパー関数公開
  ext.buildLawPreviewDOM = buildLawPreviewDOM;
  ext.findArticleElementInXml = findArticleElementInXml;
  ext.appendSubitems = appendSubitems;
  ext.fetchLawInfo = fetchLawInfo;

})(window.egovExt);
