/**
 * js/related_reiki.js
 *
 * 【役割】
 * 条例Webアーカイブ本文中に登場する「同一自治体の別例規（他条例・規則・規程）」
 * （例: 「公文書等の管理に関する条例第６条」「附属機関設置条例（昭和32年兵庫県条例第23号）第２条」
 * 「個人情報保護条例」等）を自動検出し、
 * 1. 条番号なし（例規名単独）: クリックで同一自治体の該当例規ページへジャンプする直接リンク化
 * 2. 条番号あり: ホバー時に同一オリジンの Solr API (/api/reiki/select) から該当条文を取得して
 *    吹き出しプレビューを表示（「自治体例規」バッジ付き）＋ クリックで該当例規ページへジャンプ
 *
 * 外部通信ゼロ（同一オリジン API 通信のみ）で完全なプライバシーを保護します。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  'use strict';

  // 内部状態管理
  ext.relatedReikiState = {
    reikiInfoCache: new Map(),     // `自治体|収録の時期|題名` -> { id, title, municipality_id, reiki_numbers, content }
    previewDomCache: new Map(),    // `${reikiId}:${articleKey}:${paraNum}:${itemNum}` -> HTMLElement
    inFlightFetches: new Map(),    // reikiTitle -> Promise<Object|null>
    failedTitles: new Map(),       // 直近の取得が通信の失敗・時間切れで終わった例規名 -> 吹き出しに出す案内（「収録なし」と区別する）
    aliases: new Map(),            // alias -> fullName (インライン略称定義の対応マップ)
    selfAliases: new Set(),        // この例規自身（改正後の版＝今の本文）を指す略称（「新条例」等）
    oldAliases: new Set(),         // この例規・他例規の改正前・廃止前の版を指す略称（「旧条例」等）
    municipalityId: null,          // 現在の自治体ID (例: '280003')
    collection: null,              // 現在のコレクションID (例: 'c2607')
    thisReikiTitle: null,          // 自条例自身のタイトル (誤爆防止用)
    listenerAttached: false,
    mounted: false
  };

  /**
   * ポップアップ要素の参照
   * @type {HTMLElement|null}
   */
  let relatedReikiTooltipEl = null;

  /**
   * ホバー意図コントローラ
   * @type {Object|null}
   */
  let hoverIntent = null;

  /**
   * 現在ホバー中の要素
   * @type {HTMLElement|null}
   */
  let activeRefEl = null;

  /**
   * 除外すべき単語・表現（指示代名詞、包括委任、一般名詞等）
   */
  const EXCLUDED_TERMS = new Set([
    'この条例', '本条例', '前条の条例', '同条例', '当該条例', '他の条例',
    'この規則', '本規則', '前条の規則', '同規則', '当該規則', '他の規則',
    'この規程', '本規程', '前条の規程', '同規程', '当該規程', '他の規程',
    '規則で定める', '規程で定める', '条例で定める', '規則で指定する', '規則に定める',
    '実施機関の規則', '地方独立行政法人の規程', '公安委員会規則', '議会規則',
    '人事委員会規則', '公平委員会規則', '監査委員規程', '教育委員会規則', '選挙管理委員会規程',
    '知事部局の規則', '知事の規則',
    '市の規則', '県の規則', '町の規則', '村の規則',
    '市の条例', '県の条例', '町の条例', '村の条例',
    '都の条例', '府の条例', '道の条例',
    '国の規則', '国の法令', '国の法律',
    '運営規程', '重要事項に関する規程', '事項に関する規程', '就業規則',
    '処務規程', '管理規程', '利用規程', '業務規程', '会計規程', '経理規程', '服務規程', '給与規程', '保安規程', '予防規程'
  ]);

  /**
   * 同一自治体の例規名として認識するサフィックスパターン
   * 条例・規則・規程のほか、自治体規範文書である規約、および各種「◯則」（館則、会則、園則、校則、庁則、学則、通則）を網羅
   */
  /**
   * リンクのプリフェッチを始めるまでの待ち時間（ミリ秒）。
   * ホバー吹き出しの表示遅延と揃え、マウスが通り過ぎただけでは問い合わせない。
   * @type {number}
   */
  const PREFETCH_DELAY_MS = 180;

  const REIKI_SUFFIX_PATTERN = '(?:条例|規則|規程|規約|館則|会則|園則|校則|庁則|学則|通則)';
  const REIKI_SUFFIX_REGEX = new RegExp(REIKI_SUFFIX_PATTERN + '$');
  const REIKI_SUFFIXES = ['条例', '規則', '規程', '規約', '館則', '会則', '園則', '校則', '庁則', '学則', '通則'];

  /**
   * 本文内のインライン略称定義（例: 「（...。以下「給与条例」という。）」、「（...。以下「条例」という。）」等）を検出する正規表現
   */
  const REIKI_ALIAS_SCAN_REGEX = new RegExp(
    `([一-龠々ぁ-んァ-ヶa-zA-Z0-9０-９ー・、]{2,65}${REIKI_SUFFIX_PATTERN})\\s*[（\\(][^）\\)]*?以下(?:[^「」。（）()]{0,30}?において)?(?:単に)?「([^」]+)」と(?:いう|総称する|いい|称する)[^）\\)]*?[\\)）]`,
    'g'
  );

  /**
   * 条例本文コンテナを事前走査し、初回登場時の他例規略称定義（「以下「条例」という」等）を学習する
   * @param {HTMLElement} container 
   * @param {Array<HTMLElement>} [precollectedBlocks]
   */
  function scanRelatedReikiAliases(container, precollectedBlocks = null) {
    if (!container) return;
    ext.relatedReikiState.selfAliases.clear();
    ext.relatedReikiState.oldAliases.clear();
    // 隣接する表セルや段落のテキスト結合を防ぎ、読替表のセル内の置換字句（「以下「条例」という。」等）を除外して走査する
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
    if (!text || !REIKI_SUFFIXES.some(s => text.includes(s))) return;
    const selfTitle = (ext.relatedReikiState.thisReikiTitle || '').replace(/^[○●◎・※＊\s\u3000]+/, '').trim();
    const seenAliasesInScan = new Set();

    REIKI_ALIAS_SCAN_REGEX.lastIndex = 0;
    let match;
    while ((match = REIKI_ALIAS_SCAN_REGEX.exec(text)) !== null) {
      let rawFullName = match[1];
      const alias = match[2];
      if (!rawFullName || !alias) continue;

      const cleanFullName = ext.cleanPrefixFromLawName ? ext.cleanPrefixFromLawName(rawFullName) : rawFullName.trim();
      const cleanAlias = alias.trim();
      // 包括語句（「この条例」「本条例」等）はエイリアス登録しない
      if (EXCLUDED_TERMS.has(cleanAlias)) {
        continue;
      }

      // 版を指定した名称（「この条例による改正後の置戸町税条例（以下「新条例」という。）」
      // 「改正前の◯◯条例（以下「旧条例」という。）」）。改正後のこの例規は今の本文そのものなので
      // 例規内参照として引き、改正前・廃止前の版は今の本文とは内容が違うので引かない
      const version = rawFullName.match(/(?:改正|廃止)([前後])の([^の]*?)$/);
      if (version) {
        const baseName = version[2].trim();
        const isSelf = !!selfTitle && (baseName === selfTitle || (baseName.length >= 3 && selfTitle.endsWith(baseName)));
        if (version[1] === '後' && isSelf) ext.relatedReikiState.selfAliases.add(cleanAlias);
        else ext.relatedReikiState.oldAliases.add(cleanAlias);
        continue;
      }
      // 「条例」「規則」「規程」等の単体サフィックスであっても、定義元が正式な他例規名であれば登録を許可する
      if (cleanAlias && cleanFullName && cleanAlias !== cleanFullName && !isExcludedReikiTitle(cleanFullName)) {
        if (!seenAliasesInScan.has(cleanAlias)) {
          seenAliasesInScan.add(cleanAlias);
          ext.relatedReikiState.aliases.set(cleanAlias, cleanFullName);
        }
      }
    }
  }


  /**
   * 現在のページコンテキスト（自治体ID、コレクションID、自条例タイトル）を更新する
   */
  function updateContext() {
    const currentUrl = typeof window !== 'undefined' && window.location ? window.location.href : '';
    const lawId = ext.getLawIdFromUrl ? ext.getLawIdFromUrl(currentUrl) : null;
    if (lawId) {
      // 例: c2607-280003-51564957 形式
      const parts = lawId.split('-');
      if (parts.length >= 2) {
        ext.relatedReikiState.collection = parts[0];
        ext.relatedReikiState.municipalityId = parts[1];
      }
    }

    // フォールバック1: URLがスラッシュ区切りの場合 (/reiki/c2607/280003/...)
    if (!ext.relatedReikiState.municipalityId && currentUrl) {
      const slashMatch = currentUrl.match(/\/reiki\/([^\/\?#]+)\/([^\/\?#]+)/);
      if (slashMatch) {
        if (!ext.relatedReikiState.collection) ext.relatedReikiState.collection = slashMatch[1];
        ext.relatedReikiState.municipalityId = slashMatch[2];
      }
    }

    // フォールバック2: パンくずリスト等のリンクから探索 (/reiki/c2607/280003)
    if (!ext.relatedReikiState.municipalityId && typeof document !== 'undefined') {
      const muniLink = document.querySelector('a[href*="/reiki/"][href*="/"]');
      if (muniLink) {
        const href = muniLink.getAttribute('href') || '';
        const m = href.match(/\/reiki\/([a-zA-Z0-9_-]+)\/([0-9]+)/);
        if (m) {
          if (!ext.relatedReikiState.collection) ext.relatedReikiState.collection = m[1];
          ext.relatedReikiState.municipalityId = m[2];
        }
      }
    }

    // 自条例タイトルの特定（自条例への誤爆防止）
    let title = '';
    if (typeof document !== 'undefined') {
      const titleEl = document.querySelector('h1.title, .reiki-title, #titleBar h1, #content h1, .LawTitle');
      if (titleEl && titleEl.textContent) {
        title = titleEl.textContent.trim();
      }
      if (!title) {
        const menuLabels = document.querySelectorAll('.reiki-detail .meta aside p.menu-label');
        for (const label of menuLabels) {
          const txt = label.textContent.trim();
          if (txt === '例規名' || txt === '題名') {
            const nextUl = label.nextElementSibling;
            if (nextUl) {
              title = nextUl.textContent.trim();
              break;
            }
          }
        }
      }
      // 本文の1行目「○◯◯条例」（g-reiki・d1-law のどちらの形式もこの行から始まる）
      if (!title && ext.getLawBody) {
        const body = ext.getLawBody();
        const firstLine = ext.getFirstLawLine(body);
        const firstText = firstLine ? firstLine.textContent.trim() : '';
        if (/^○/.test(firstText) && firstText.length <= 120) {
          title = firstText.replace(/^○[\s\u3000]*/, '').trim();
        }
      }
      if (!title && document.title) {
        const parts = document.title.split(/[|\-]/);
        if (parts.length > 0) {
          title = parts[0].trim();
        }
      }
    }
    ext.relatedReikiState.thisReikiTitle = title;
  }


  const EXCL_MUNI_NO_SUFFIX_REGEX = new RegExp(`^(?:[^\\s]{2,10}(?:都|道|府|県|市|区|町|村))の${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_MUNI_BARE_SUFFIX_REGEX = new RegExp(`^(?:[^\\s]{2,10}(?:都|道|府|県|市|区|町|村))${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_PROMULGATION_NUM_REGEX = new RegExp(`${REIKI_SUFFIX_PATTERN}第[0-9０-９一二三四五六七八九十百千]+号$`);
  const EXCL_VERB_SUFFIX_REGEX = new RegExp(`(?:有する|有しない|行う|定めた|掲げた|規定した|[一-龠々]{2}された|できる|いる|いない)${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_DELEGATE_SUFFIX_REGEX = new RegExp(`(?:に|で)(?:規定する|定める|掲げる)${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_CONJ_SUFFIX_REGEX = new RegExp(`(?:その他[の]?|及び|並びに|又は|若しくは)${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_PARTICLE_SUFFIX_REGEX = new RegExp(`(?:のうち|うちの|において|により|によって|として|であって|[てにではがをば])${REIKI_SUFFIX_PATTERN}$`);
  const EXCL_DEMONSTRATIVE_SUFFIX_REGEX = new RegExp(`(?:この|その|当該)${REIKI_SUFFIX_PATTERN}`);
  const GENERIC_LAW_REF = '(?:これ|それ|同法|同令|同条例|同規則|同規程|法律|政令|省令|府令|条例|規則|規程|法|令)';
  const ADNOMINAL_PHRASE = '(?:に基づく|に基く|に基づき|に係る|による|により|によって|において|に掲げる|に規定する|に定める)';
  const EXCL_GENERIC_ADNOMINAL_REGEX = new RegExp(`^${GENERIC_LAW_REF}${ADNOMINAL_PHRASE}${REIKI_SUFFIX_PATTERN}$`);

  /**
   * 対象タイトルが除外すべきもの（自条例、国の法令、一般表現）かどうかを判定する
   * @param {string} rawTitle 
   * @param {string} [rawNum] 
   * @param {string} [rawClause]
   * @returns {boolean}
   */
  function isExcludedReikiTitle(rawTitle, rawNum, rawClause) {
    if (!rawTitle || rawTitle.length < 2) return true;
    const trimmed = rawTitle.replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]]+/, '').trim();
    if (trimmed.length < 2) return true;

    // 版を指定した略称（「新条例」＝この例規の今の本文、「旧条例」＝改正前の版）は他例規として引かない
    const versionAliases = [...(ext.relatedReikiState.selfAliases || []), ...(ext.relatedReikiState.oldAliases || [])];
    if (versionAliases.some(a => trimmed === a || trimmed.endsWith(a))) return true;

    // 0-A. 登録された他例規略称（「条例」「規則」等）であり、条番号（rawClause）を伴う引用の場合は許可
    const isRegisteredAlias = ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.has(trimmed);
    if (isRegisteredAlias && rawClause) {
      return false;
    }

    // 0-B. 汎用サフィックス単体（「条例」「規則」「規程」等）で条番号がない場合は除外（一般名詞・地の文への誤爆防止）
    if (REIKI_SUFFIXES.includes(trimmed) && !rawClause) {
      return true;
    }

    // 1. 除外定数セットに含まれるか
    if (EXCLUDED_TERMS.has(trimmed)) return true;

    // 1-b. 事業所・施設等の内部規程（「運営規程」「重要事項に関する規程」「就業規則」等）は自治体例規ではないので除外
    if (/(?:重要)?事項に関する規程$/.test(trimmed) || /^(?:事業|施設|事業所|病院|指定[^\s、。]{1,20})の?(?:運営|管理|処務|利用|業務|就業|保安|予防)(?:に関する|についての)?(?:規程|規則)$/.test(trimmed)) {
      return true;
    }

    // 2. 元号＋年で始まる公布日・沿革情報（例: 平成11年12月14日条例、令和4年条例等）
    if (/^(?:明治|大正|昭和|平成|令和)[0-9０-９一二三四五六七八九十百千]+年/.test(trimmed)) return true;

    // 2-b. 改正注記の略記形（例:「(令７条例29・一部改正)」の「令７条例」）。
    //      元号を1字に略し年号と「年」を省く表記で、括弧付き注記として条文直後に現れる。
    //      〔〕付きの注記は記号混入（ルール3）で除外できるが、()付きの略記形は素通りしていた。
    if (/^(?:明|大|昭|平|令)[0-9０-９]{1,2}(?:条例|規則|規程)[0-9０-９]*$/.test(trimmed)) return true;
    //      元号を略さない・漢数字の形もある（「(令和七条例二六・追加)」「(平成一九条例四・一部改正)」）
    if (/^(?:明治|大正|昭和|平成|令和|明|大|昭|平|令)(?:元|[0-9０-９〇一二三四五六七八九十百]{1,4})年?(?:条例|規則|規程)[0-9０-９〇一二三四五六七八九十百]*(?:・.*)?$/.test(trimmed)) return true;

    // 3. 括弧・ブラケット記号混入の除外
    if (/[〔〕【】［］\[\]]/.test(trimmed)) return true;

    // 4. 自治体名＋の＋例規サフィックス の一般的言及の除外（例: 「渋谷区の条例」「兵庫県の規則」）
    if (EXCL_MUNI_NO_SUFFIX_REGEX.test(trimmed)) return true;

    // 5. 自治体名＋例規サフィックス（単体）の総称言及の除外（例: 「渋谷区条例」「兵庫県規則」）
    if (EXCL_MUNI_BARE_SUFFIX_REGEX.test(trimmed)) return true;

    // 6. 公布番号パターンの除外（例: 「条例第41号」「規則第10号」）
    if (EXCL_PROMULGATION_NUM_REGEX.test(trimmed)) return true;

    // 7. 自条例自身との一致（完全一致、あるいは自治体冠名の有無での一致）
    const selfTitle = ext.relatedReikiState.thisReikiTitle;
    if (selfTitle) {
      const normSelf = selfTitle.replace(/^[○●◎・※＊\s\u3000\uff08\uff09\(\)〔〕【】［］\[\]]+/, '').trim();
      if (trimmed === normSelf) return true;
      if (normSelf.length >= 4 && (normSelf.endsWith(trimmed) || trimmed.endsWith(normSelf))) {
        return true;
      }
    }

    // 8. 改正前の〜、廃止前の〜等の従前表現、前置動詞
    //    例:「改正前若しくは廃止前の条例の規定の例による」の「廃止前の条例」。
    //    ※「合併前の条例」のような自治体固有の略称を巻き添えにしないよう、
    //      一般化した「◯◯前の」ではなく法制執務で定型の「改正／廃止」に限定する。
    if (/^(?:(?:改正|廃止)[前後]の|旧|新|従前の|現行の|(?:全部|一部)?改正(?:した|された|に係る|の)?|(?:公布|施行|制定|廃止)した)/.test(trimmed)) return true;
    //    名称の途中に版の指定が挟まる形（「行つた改正前の町税条例」「による改正後の条例」）も同じ
    if (/(?:改正|廃止)[前後]の/.test(trimmed)) return true;

    // 9. 動詞連体形（〜有する、〜有しない、〜行う、〜いる、〜された等）＋例規サフィックス（※「〜に関する条例」は保護）
    if (EXCL_VERB_SUFFIX_REGEX.test(trimmed)) return true;

    // 9-b. 地の文の切れ端（動詞の活用語尾・連体修飾）で始まるもの
    //      例:「…できる規則」→「きる規則」、「第５項に規定する条例」→「規定する条例」、
    //      「事項その他施行規則」「記載した施行規則」「ただし書の条例」。
    //      例規名は動詞の活用語尾や「その他」から始まらない。
    if (/^(?:きる|する|した|すべき|べき|れる|れた|った|つた|ける|おける|対する|係る|記載した|添付すべき|規定する|定める|掲げる|まず|その他|事項その他|ただし書)/.test(trimmed)) return true;

    // 9-c.「…に規定する条例」「…で定める規則」のような、他の法令が委任する例規の総称
    //      （「◯◯の基準を定める条例」の「を定める」は例規名の定型なので含めない）
    if (EXCL_DELEGATE_SUFFIX_REGEX.test(trimmed)) return true;

    // 10. 「その他の規程」「その他の条例」「及び規則」等の並立語句
    if (EXCL_CONJ_SUFFIX_REGEX.test(trimmed)) return true;

    // 11. 直前が文の切れ端の助詞（「て」「で」「に」「を」「は」「が」「ば」「のうち」等＋例規サフィックス）
    //     例:「地方公共団体が設置する公共掲示板に規則で定めるところにより…」の
    //     「設置する公共掲示板に規則」や「事項のうち規則」を例規名として拾わないための地の文ガード。
    //     ※「も」は実在する例規名（「◯◯市子ども条例」等）の末尾に現れるため加えてはならない。
    if (EXCL_PARTICLE_SUFFIX_REGEX.test(trimmed)) return true;
    if (/^(?:それぞれの|それぞれの設置)/.test(trimmed)) return true;

    // 12. 指示代名詞（「この条例」「その規則」「当該条例」）を含む地の文
    //     EXCLUDED_TERMS は完全一致のため、貪欲一致が前後の地の文を巻き込むと
    //     すり抜けてしまう（例:「同日以後におけるこの条例の適用については」→「おけるこの条例」、
    //     「この条例又はこの条例に基づく規則の規定により」→「この条例に基づく規則」）。
    //     実在の例規名が「この条例」「その規則」等を含むことはないため、部分一致で除外する。
    //     ※「その他の条例」は「その」と「条例」が隣接しないため巻き添えにならない。
    if (EXCL_DEMONSTRATIVE_SUFFIX_REGEX.test(trimmed)) return true;

    // 13. 総称語＋連体修飾句＋裸の例規サフィックスだけで構成される一般的言及
    //     例:「法に基づく条例又はこれに基づく処分に違反して」の「法に基づく条例」。
    //
    //     ※ 連体修飾句の直前を「法」「令」「これ」等の総称語に限り、かつ文字列全体が
    //       この形だけで構成される場合に限定している。
    //       「◯◯町職員の給与に関する条例附則第２５項から第２８項までの規定に基づく規則」
    //       のように「〜の規定に基づく規則」で終わる例規は実在するため、
    //       連体修飾句＋サフィックスという形だけで除外してはならない。
    //     ※「〜に関する条例」「〜についての条例」は実在する例規名の定型であるため
    //       連体修飾句の一覧に加えてはならない。
    if (EXCL_GENERIC_ADNOMINAL_REGEX.test(trimmed)) return true;

    // 14. 国の法令（法律第◯号、政令第◯号、またはKNOWN_LAWS等）
    if (rawNum && /(?:法律|政令|府令|省令|閣令)第/.test(rawNum)) return true;
    if (ext.externalLawState && ext.externalLawState.knownLaws && ext.externalLawState.knownLaws.has(trimmed)) return true;
    // 国の法令の略称（「地方税法施行規則（…以下「施行規則」という。）」の「施行規則」）
    if (ext.externalLawState && ext.externalLawState.aliases && ext.externalLawState.aliases.has(trimmed)) return true;
    if (/(?:法律|政令|府令|省令|憲法|条約|法|令)$/.test(trimmed)) return true;

    // 15. 自治体例規サフィックスを持たないものは除外
    if (!REIKI_SUFFIX_REGEX.test(trimmed)) return true;

    return false;
  }

  let cachedRelatedReikiRegex = null;
  let cachedRelatedReikiKey = null;

  /**
   * 同一自治体の別例規を検出する正規表現
   * グループ1: 例規名（例: 附属機関設置条例、公文書等の管理に関する条例、文京区立図書館館則）
   * グループ2: 公布番号（例: 昭和32年兵庫県条例第23号、昭和63年教育委員会規則第6号）[任意]
   * グループ3: 条・項・号全体 (rawClause) [任意]
   * グループ4: 条番号全体 (第◯条(の◯)*) [任意]
   * グループ5: 条本番
   * グループ6: 条枝番
   * グループ7: 項番号 [任意]
   * グループ8: 号番号 [任意]
   * グループ9: 号枝番 [任意]
   */
  function getRelatedReikiRegex() {
    const aliasKeys = (ext.relatedReikiState && ext.relatedReikiState.aliases)
      ? Array.from(ext.relatedReikiState.aliases.keys())
      : [];
    const cacheKey = aliasKeys.join('\u0000');
    if (cachedRelatedReikiRegex && cachedRelatedReikiKey === cacheKey) {
      return cachedRelatedReikiRegex;
    }

    // 読点・句点は原則として例規名の途中では拾わないが、「人員、設備及び運営」「勤務時間、休日及び休暇」のような
    // 題名内部の並列（「、◯◯及び」「、◯◯並びに」）と中黒（「教育・保育」）は例規名の一部として許容する。
    // また、条番号（「第◯条」等）をまたいで後続の「規則」「条例」へ貪欲連結しないよう、「第」の直後のみ負の先読みを行う。
    const tokenCore = `(?:[^\\s\\u3000、。，．（）()「」『』〔〕【】［］\\[\\]○●◎:：第]|第(?![0-9０-９一二三四五六七八九十百千]+[条項号]))`;
    const baseReikiPattern = `${tokenCore}{2,50}(?:[、，][一-龠々ぁ-んァ-ヶー・]{1,15}(?:及び|並びに)${tokenCore}{2,50})?${REIKI_SUFFIX_PATTERN}`;

    let namePattern = baseReikiPattern;
    if (aliasKeys.length > 0) {
      const sortedAliases = aliasKeys
        .sort((a, b) => b.length - a.length)
        .map(k => k.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'));
      namePattern = `(?:${sortedAliases.join('|')}|${baseReikiPattern})`;
    }

    const numPart = `(?:\\s*[（\\(]([^）\\)]*?第[0-9０-９一二三四五六七八九十百千万]+号[^）\\)]*?)[）\\)])?`;
    const artSub = '(第([0-9０-９一二三四五六七八九十百千万]+)条(?:の([0-9０-９一二三四五六七八九十百千万]+))*)';
    const paraSub = '(?:(?:\\s*|　*|の)*(?:第)?([0-9０-９一二三四五六七八九十百千万]+)項)?';
    const itemSub = '(?:(?:\\s*|　*|の)*(?:第)?([0-9０-９一二三四五六七八九十百千万]+)号(?:の([0-9０-９一二三四五六七八九十百千万]+))*)?';
    // 条番号が存在する場合のみ、前置の空白や助詞「の」をセパレータとして消費
    const clausePart = `(?:(?:[\\s　]|の)*(${artSub}${paraSub}${itemSub}))?`;

    const regexStr = `(${namePattern})${numPart}${clausePart}`;
    cachedRelatedReikiKey = cacheKey;
    cachedRelatedReikiRegex = new RegExp(regexStr, 'g');
    return cachedRelatedReikiRegex;
  }

  /**
   * 都道府県名 -> municipality_id の対応表。
   *
   * 条例本文には「富山県景観条例（平成14年富山県条例第45号）第18条第1項」のように
   * 都道府県の条例が頻繁に引用されるが、これらは市区町村とは別の municipality_id を
   * 持つため、市区町村スコープの検索だけでは必ず取得に失敗する。
   * 条例Webアーカイブには47都道府県すべての例規集が収録されていることを確認済み
   * （2026-09-20時点、/api/reiki/select で全件 100件超）。
   *
   * 値は全国地方公共団体コード（JIS X 0401/0402）の都道府県コード＋検査数字で、
   * 47件すべて実APIで疎通確認済み。
   * @type {Object<string, string>}
   */
  const PREFECTURE_MUNICIPALITY_IDS = {
    '北海道': '010006',
    '青森県': '020001',
    '岩手県': '030007',
    '宮城県': '040002',
    '秋田県': '050008',
    '山形県': '060003',
    '福島県': '070009',
    '茨城県': '080004',
    '栃木県': '090000',
    '群馬県': '100005',
    '埼玉県': '110001',
    '千葉県': '120006',
    '東京都': '130001',
    '神奈川県': '140007',
    '新潟県': '150002',
    '富山県': '160008',
    '石川県': '170003',
    '福井県': '180009',
    '山梨県': '190004',
    '長野県': '200000',
    '岐阜県': '210005',
    '静岡県': '220001',
    '愛知県': '230006',
    '三重県': '240001',
    '滋賀県': '250007',
    '京都府': '260002',
    '大阪府': '270008',
    '兵庫県': '280003',
    '奈良県': '290009',
    '和歌山県': '300004',
    '鳥取県': '310000',
    '島根県': '320005',
    '岡山県': '330001',
    '広島県': '340006',
    '山口県': '350001',
    '徳島県': '360007',
    '香川県': '370002',
    '愛媛県': '380008',
    '高知県': '390003',
    '福岡県': '400009',
    '佐賀県': '410004',
    '長崎県': '420000',
    '熊本県': '430005',
    '大分県': '440001',
    '宮崎県': '450006',
    '鹿児島県': '460001',
    '沖縄県': '470007'
  };

  /**
   * 例規名の冒頭の都道府県名から、その都道府県の municipality_id を返す。
   *
   * 「富山県景観条例」→ 富山県の municipality_id。
   * 冒頭が都道府県名でない場合（市区町村の例規）は null を返す。
   * ※「京都府」と「京都市」、「東京都」等を取り違えないよう、
   *   長い名称から順に前方一致で判定する。
   *
   * @param {string} title 例規名
   * @returns {string|null} 都道府県の municipality_id。該当しなければ null
   */
  function getPrefectureMunicipalityId(title) {
    if (!title) return null;
    const names = Object.keys(PREFECTURE_MUNICIPALITY_IDS).sort((a, b) => b.length - a.length);
    for (const name of names) {
      if (title.startsWith(name)) return PREFECTURE_MUNICIPALITY_IDS[name];
    }
    return null;
  }

  /**
   * 同一オリジンの Solr API (/api/reiki/select) から例規情報を取得する
   *
   * サイトへの負荷を抑えるため、以下を徹底している。
   *  - 結果はヒット・非ヒットとも記憶し、同じ例規名で再度問い合わせない
   *    （非ヒットを記憶しないと、収録のない例規にホバーするたび全段が再実行される）。
   *  - 条文本文（content）は吹き出しプレビューに必要なときだけ要求する。
   *    content 付きは1件あたり約50KB、なしなら約2.8KBで18倍の差がある。
   *  - 同時に走った同一問い合わせは1本にまとめる（inFlightFetches）。
   *
   * @param {string} reikiTitle 例規名
   * @param {boolean} [needContent=true] 条文本文が必要か（false ならIDと名称のみ要求）
   * @returns {Promise<Object|null>}
   */
  // 親の条例の定義語（parent_definition.js）でも、同じ問い合わせ（キャッシュ・相乗り・一時的な失敗の扱い）を使う
  ext.fetchReikiInfo = (reikiTitle, needContent = true) => fetchReikiInfo(reikiTitle, needContent);
  /** 自治体ID・この例規の題名を読み直し、本文の略称（「以下「条例」という。」）を学習する（別例規の機能がオフでも使えるように） */
  ext.refreshRelatedReikiContext = (container) => {
    updateContext();
    if (container) scanRelatedReikiAliases(container);
  };

  /** 題名の比べ方: 互換文字（全角・半角）と空白の違いを除く */
  function normalizeReikiTitle(title) {
    return String(title || '').normalize('NFKC').replace(/\s+/g, '');
  }

  /**
   * 問い合わせの結果から、探した題名の例規を選ぶ。無ければ null。
   * Solr の題名のフレーズ検索は部分一致にもなる（「…条例」で「…条例施行規則」「一般職の…条例」も当たる）ので、
   * 題名が同じもの、無ければ頭に自治体名が付いただけのもの（「職員の給与に関する条例」→「◯◯市職員の給与に関する条例」）を選ぶ
   * @param {Object[]} docs
   * @param {string} title
   * @returns {Object|null}
   */
  function pickReikiDoc(docs, title) {
    if (!Array.isArray(docs) || docs.length === 0) return null;
    const want = normalizeReikiTitle(title);
    if (!want) return null;
    // 同じ題名の、今の例規と廃止された例規（廃止後に同じ題名で作り直した等）が両方あれば、今の例規を選ぶ
    const best = (list) => list.find(d => !isAbolishedReiki(d)) || list[0] || null;
    const exact = docs.filter(d => d && normalizeReikiTitle(d.title) === want);
    if (exact.length) return best(exact);
    return best(docs.filter(d => {
      const got = d ? normalizeReikiTitle(d.title) : '';
      if (got.length <= want.length || !got.endsWith(want)) return false;
      return /^[^の]{1,10}[都道府県市町村区]$/.test(got.slice(0, got.length - want.length));
    }));
  }

  /**
   * 廃止された例規の版か。条例Webアーカイブは、廃止された例規の版すべての collection に deleted を付ける
   * （今も生きている例規の古い版には付かない。2026-12-21 に札幌市の例規で確かめた）
   * @param {Object} doc
   * @returns {boolean}
   */
  function isAbolishedReiki(doc) {
    const c = doc && doc.collection;
    const list = Array.isArray(c) ? c : (c ? [c] : []);
    return list.includes('deleted') && !list.includes('latest');
  }

  /**
   * 版の ID の収録の時期（c2301-… → 「2023年1月」）。読めなければ空
   * @param {string} id
   * @returns {string}
   */
  function reikiVersionLabel(id) {
    const m = /^c(\d{2})(\d{2})-/.exec(String(id || ''));
    if (!m) return '';
    const month = Number(m[2]);
    return month >= 1 && month <= 12 ? `20${m[1]}年${month}月` : '';
  }
  ext.isAbolishedReiki = isAbolishedReiki;
  ext.reikiVersionLabel = reikiVersionLabel;

  /** 題名の確かめのために取る件数（本文も付けて取るので、多くはしない） */
  const REIKI_LOOKUP_ROWS = 5;

  async function fetchReikiInfo(reikiTitle, needContent = true) {
    if (!reikiTitle) return null;
    let cleanTitle = ext.cleanPrefixFromLawName ? ext.cleanPrefixFromLawName(reikiTitle) : reikiTitle.trim();
    // 略称が登録されていれば正式名称に解決
    if (ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.has(cleanTitle)) {
      cleanTitle = ext.relatedReikiState.aliases.get(cleanTitle);
    }
    const muniId = ext.relatedReikiState.municipalityId;
    const collection = ext.relatedReikiState.collection;
    // 覚えは自治体・収録の時期ごと（サイトの中で別の自治体の例規へ移ったとき、前の自治体の同じ題名を引かない）
    const cacheKey = `${muniId || ''}|${collection || ''}|${cleanTitle}`;
    const cache = ext.relatedReikiState.reikiInfoCache;
    if (cache.has(cacheKey)) {
      const cached = cache.get(cacheKey);
      // 非ヒット（null）を記憶している場合はそのまま返し、再問い合わせしない
      if (!cached) return null;
      // 本文が要るのに本文なしで取得済みの場合のみ、本文付きで取り直す
      if (!needContent || cached.content !== undefined) return cached;
    }

    const prefId = getPrefectureMunicipalityId(cleanTitle);
    // 自治体が分からないとき、全国の同じ題名の例規から1件目を出さないよう問い合わせない
    // （都道府県名で始まる題名は、その都道府県の例規集で探せる）
    if (!muniId && !prefId) return null;

    const inFlights = ext.relatedReikiState.inFlightFetches;
    const flightKey = needContent ? cacheKey : cacheKey + '\u0000nocontent';
    if (inFlights.has(flightKey)) return inFlights.get(flightKey);

    const promise = (async () => {
      try {
        const fl = needContent
          ? 'id,title,municipality_id,reiki_numbers,collection,content'
          : 'id,title,municipality_id,reiki_numbers,collection';
        const base = `/api/reiki/select?wt=json&rows=${REIKI_LOOKUP_ROWS}&fl=${fl}&q=title:"${encodeURIComponent(cleanTitle)}"`;

        const query = async (fq, extra = '') => {
          const res = await ext.fetchWithRetry(`${base}&fq=${encodeURIComponent(fq)}${extra}`);
          // サーバーの一時的な不調を「収録なし」と記憶しないよう、失敗として扱う
          if (ext.isTemporaryHttpStatus(res.status)) {
            const httpErr = new Error(`条例Webアーカイブから応答を得られませんでした（${res.status}）`);
            httpErr.egovTemporaryError = true;
            throw httpErr;
          }
          const data = await res.json();
          const docs = data && data.response && data.response.docs;
          return pickReikiDoc(docs, cleanTitle);
        };

        // 自治体の中で、今の収録の時期 → 最新の版か廃止された例規、の順に探す。
        // 時期の指定を外すと、どの時期の版が返るかが決まらない。
        // 廃止された例規は版ごとに別の文書（どれにも deleted が付く）なので、例規ごとにまとめて（collapse）
        // ID の新しい版＝廃止前の最後の版だけを返させる（問い合わせは1回のまま）
        const LATEST_OR_ABOLISHED = `&fq=${encodeURIComponent('{!collapse field=reiki_id sort="id desc"}')}`;
        const searchIn = async (id) => {
          let found = null;
          if (collection && collection !== 'latest') {
            found = await query(`municipality_id:${id} AND collection:${collection}`);
          }
          if (!found) {
            found = await query(`municipality_id:${id} AND (collection:latest OR collection:deleted)`, LATEST_OR_ABOLISHED);
          }
          return found;
        };

        let doc = muniId ? await searchIn(muniId) : null;

        // 市区町村内で見つからず、例規名が都道府県名で始まる場合は
        // その都道府県の例規集を検索する（「富山県景観条例」等の県条例の引用は
        // 条例本文に非常に多く、市区町村スコープだけでは必ず取得に失敗するため）。
        if (!doc && prefId && prefId !== muniId) {
          doc = await searchIn(prefId);
        }

        // ヒット・非ヒットとも記憶する。非ヒットは以降まったく問い合わせない。
        cache.set(cacheKey, doc);
        ext.relatedReikiState.failedTitles.delete(cleanTitle);
        ext.relatedReikiState.failedTitles.delete(reikiTitle);
        return doc;
      } catch (err) {
        // 通信エラーは一時的な可能性があるため記憶しない（次回の操作で再試行する）
        if (ext.isNetworkError(err) || err.egovTemporaryError) {
          // 吹き出しは本文の表記（略称・前置き付き）で引くので、両方の名前で控える
          const failMessage = err.egovTimeout ? ext.TIMEOUT_MESSAGE : ext.NETWORK_ERROR_MESSAGE;
          ext.relatedReikiState.failedTitles.set(cleanTitle, failMessage);
          ext.relatedReikiState.failedTitles.set(reikiTitle, failMessage);
          // 一時的な失敗は拡張機能の管理画面に警告を積もらせないよう debug で記録する
          console.debug('egov-ext: related reiki fetch failed (temporary):', cleanTitle, err);
        } else {
          console.warn('egov-ext: Failed to fetch related reiki info for', cleanTitle, err);
        }
        return null;
      } finally {
        inFlights.delete(flightKey);
      }
    })();

    inFlights.set(flightKey, promise);
    return promise;
  }

  /**
   * 条の行のうち、引用された項・号に当たる行を返す。
   * 項・号は構造索引（local_ref.js の buildIndex）で読む。条の頭の行が第１項、「２　」で始まる行から第２項、
   * 「(1)」「一」で始まる行が号（号の細分は号に含める）。項だけの引用はその項の行すべて、号の引用はその号の行。
   * 以前は「第１項」の字を含む行（「第１項の規定による申出」）に色を付け、条の頭の行（第１項）には付けていなかった。
   * @param {Element[]} lines - 条の行（条の頭の行から、文書順）
   * @param {string} [paraNum] - 算用数字（'1'）
   * @param {string} [itemNum] - 算用数字（'2'）
   * @returns {Set<Element>}
   */
  function findTargetClauseRows(lines, paraNum, itemNum) {
    const result = new Set();
    const internals = ext._localRefInternals;
    if ((!paraNum && !itemNum) || !internals || !lines.length) return result;
    // 「条」の字の無い要綱等（「第１　…」）は、条を読み直す
    const firstArticle = (index) => (index.realms.get('m') || [])[0];
    const article = firstArticle(internals.buildIndex(lines)) ||
      firstArticle(internals.buildIndex(lines, { bareArticles: true }));
    if (!article) return result;
    const paraNo = paraNum ? internals.parseNum(String(paraNum)) : 1;
    const para = article.paras.find(p => p.num === paraNo);
    if (!para) return result;
    if (!itemNum) {
      para.rows.forEach(row => result.add(row.el));
      return result;
    }
    const itemKey = internals.numKey(String(itemNum), '');
    const item = para.items.find(it => it.key === itemKey);
    if (item) item.rows.forEach(row => result.add(row.el));
    return result;
  }

  /**
   * doc.content (HTML) から対象条文（見出し＋項＋号）を抽出する
   * @param {string} contentHtml 
   * @param {string} articleKey - 正規化条番号 (例: '2', '2-2')
   * @param {string} [paraNum] 
   * @param {string} [itemNum] 
   * @returns {HTMLElement|null}
   */
  function extractArticleFromContent(contentHtml, articleKey, paraNum, itemNum) {
    if (!contentHtml || !articleKey) return null;
    try {
      const ParserClass = typeof DOMParser !== 'undefined' ? DOMParser : (typeof window !== 'undefined' ? window.DOMParser : null);
      if (!ParserClass) return null;
      const parser = new ParserClass();
      const doc = parser.parseFromString(contentHtml, 'text/html');
      // 条の見出しの一覧（`<nav>` の「第1条　趣旨」）を条文と取り違えない
      doc.querySelectorAll(ext.SITE_NAV_SELECTOR).forEach(nav => nav.remove());

      // 末端ブロック要素（子に p, div, li を持たない要素）のみを収集（親divの textContent を一括評価すると見出しと本文が連結して判定が壊れるため）
      let rawCandidates = Array.from(doc.querySelectorAll('div[id^="l"], div[id^="h:"], p, li'));
      if (rawCandidates.length === 0) {
        rawCandidates = Array.from(doc.querySelectorAll('#primaryInner2 > div, #primary > div, #content_area div, body div'));
      }
      // 行の id がどちらの形でもない本文（`<div id="at1cl1">`）に、`<p>` や `<li>` が少しだけ混じるとき
      if (!doc.querySelector(ext.LAW_LINE_SELECTOR) && doc.querySelector('[id="name"], #honbun')) {
        rawCandidates = Array.from(doc.querySelectorAll('body div, body p, body li'));
      }
      let candidates = rawCandidates.filter(el => !el.querySelector('p, div, li') && el.textContent.trim().length > 0);
      if (candidates.length === 0) {
        candidates = rawCandidates;
      }
      let startIdx = -1;
      let headerCaption = '';


      for (let i = 0; i < candidates.length; i++) {
        const el = candidates[i];
        const text = el.textContent ? el.textContent.trim() : '';
        if (!text) continue;

        // 目次行（例: 「目次」、「第六節 ... (第二十八条―第三十条)」）のスキップ
        if (/^目[　\s]*次$/.test(text)) continue;
        if (/[(（][0-9０-９一二三四五六七八九十百千]+条.*―.*条[)）]/.test(text)) continue;
        if (/[(（]第[0-9０-９一二三四五六七八九十百千]+条.*―.*条[)）]/.test(text)) continue;

        // 条文見出しマッチ（第◯条、第◯条の◯）
        // ※「節」「章」「編」「款」「目」「様式」などは条文見出しではないため絶対にマッチさせない
        const match = text.match(/^第([0-9０-９一二三四五六七八九十百千]+)条(?:の([0-9０-９一二三四五六七八九十百千]+))?(?:[　\s]|$)/);
        if (match) {
          const numPart = match[1];
          const branchPart = match[2];
          const rawKey = branchPart ? (numPart + '-' + branchPart) : numPart;
          const norm = ext.normalizeArticleKey ? ext.normalizeArticleKey(rawKey) : rawKey;
          if (norm === articleKey) {
            startIdx = i;
            // 直前行が見出し括弧（例: （所掌事務））であればキャプションとして保持
            if (i > 0) {
              const prevTxt = candidates[i - 1].textContent.trim();
              if (/^[（\(][^）\)]+[）\)]$/.test(prevTxt)) {
                headerCaption = prevTxt;
              }
            }
            break;
          }
        }
      }

      // 「条」付きで見つからなかった場合のみ、条なし要綱（第１、第２等）のフォールバック探索
      if (startIdx === -1) {
        for (let i = 0; i < candidates.length; i++) {
          const el = candidates[i];
          const text = el.textContent ? el.textContent.trim() : '';
          if (!text) continue;
          if (/^目[　\s]*次$/.test(text)) continue;
          if (/[(（][0-9０-９一二三四五六七八九十百千]+条.*―.*条[)）]/.test(text)) continue;

          // 編章節款目号様式は明確に除外
          const matchNoArt = text.match(/^第([0-9０-９一二三四五六七八九十百千]+)(?:の([0-9０-９一二三四五六七八九十百千]+))?(?![編章節款目号様\d０-９一二三四五六七八九十百千])(?:[　\s（\(]|$)/);
          if (matchNoArt) {
            const numPart = matchNoArt[1];
            const branchPart = matchNoArt[2];
            const rawKey = branchPart ? (numPart + '-' + branchPart) : numPart;
            const norm = ext.normalizeArticleKey ? ext.normalizeArticleKey(rawKey) : rawKey;
            if (norm === articleKey) {
              startIdx = i;
              if (i > 0) {
                const prevTxt = candidates[i - 1].textContent.trim();
                if (/^[（\(][^）\)]+[）\)]$/.test(prevTxt)) {
                  headerCaption = prevTxt;
                }
              }
              break;
            }
          }
        }
      }

      if (startIdx === -1) return null;

      // 抽出コンテナを構築
      const articleContainer = document.createElement('div');
      articleContainer.className = 'egov-ext-related-reiki-article-content';

      if (headerCaption) {
        const capDiv = document.createElement('div');
        capDiv.className = 'egov-ext-related-reiki-caption';
        capDiv.textContent = headerCaption;
        articleContainer.appendChild(capDiv);
      }

      const rows = [];
      for (let i = startIdx; i < candidates.length; i++) {
        const el = candidates[i];
        const text = el.textContent ? el.textContent.trim() : '';

        // 開始要素より後で、次の条文・章・節・附則が始まったら終了
        if (i > startIdx) {
          if (/^第[0-9０-９一二三四五六七八九十百千]+(?:条|章|節|款)/.test(text) ||
              /^(?:附[　\s]*則|別表)/.test(text) ||
              (/^[（\(][^）\)]+[）\)]$/.test(text) && i + 1 < candidates.length && /^第[0-9０-９一二三四五六七八九十百千]+/.test(candidates[i + 1].textContent.trim()))) {
            break;
          }
        }

        const clone = el.cloneNode(true);
        rows.push({ el, clone });
        articleContainer.appendChild(clone);
      }

      // 引用された項・号の行に色を付ける
      const targetRows = findTargetClauseRows(rows.map(r => r.el), paraNum, itemNum);
      rows.forEach(r => {
        if (targetRows.has(r.el)) r.clone.classList.add('egov-ext-related-reiki-target-clause');
      });

      return articleContainer;
    } catch (e) {
      console.warn('egov-ext: Error parsing article content HTML:', e);
      return null;
    }
  }

  /**
   * プレビュー吹き出し DOM を構築する
   * @param {Object} info - Solr API レスポンス doc
   * @param {string} articleKey - 正規化条番号
   * @param {string} rawClause - 条・項・号文字列
   * @param {string} [paraNum] 
   * @param {string} [itemNum] 
   * @returns {HTMLElement}
   */
  function buildRelatedReikiPreviewDOM(info, articleKey, rawClause, paraNum, itemNum) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-popup__scroll egov-ext-related-reiki-preview-wrap';

    // 1. ヘッダー
    const header = document.createElement('div');
    header.className = 'egov-ext-related-reiki-header';

    const badge = document.createElement('span');
    badge.className = 'egov-ext-related-reiki-badge';
    badge.textContent = '自治体例規';
    header.appendChild(badge);

    const titleSpan = document.createElement('span');
    titleSpan.className = 'egov-ext-related-reiki-title';
    titleSpan.textContent = `${info.title} ${rawClause || ''}`.trim();
    header.appendChild(titleSpan);

    wrap.appendChild(header);

    // 廃止された例規は、廃止前の最後の版を出していることを添える
    const abolished = isAbolishedReiki(info);
    if (abolished) {
      const note = document.createElement('p');
      note.className = 'egov-ext-related-reiki-abolished';
      const when = reikiVersionLabel(info.id);
      note.textContent = `廃止された例規です。廃止前の最後の版${when ? `（${when}収録）` : ''}を出しています。`;
      wrap.appendChild(note);
    }

    // 2. 本文
    const body = document.createElement('div');
    body.className = 'egov-ext-related-reiki-body';

    if (info.content && articleKey) {
      const articleEl = extractArticleFromContent(info.content, articleKey, paraNum, itemNum);
      if (articleEl) {
        body.appendChild(articleEl);
      } else {
        const notFound = document.createElement('p');
        notFound.className = 'egov-ext-related-reiki-not-found';
        notFound.textContent = `該当の条文（${rawClause || '指定条文'}）の本文が見つかりませんでした。`;
        body.appendChild(notFound);
      }
    } else {
      const notFound = document.createElement('p');
      notFound.className = 'egov-ext-related-reiki-not-found';
      notFound.textContent = '例規本文の取得に失敗しました。';
      body.appendChild(notFound);
    }

    wrap.appendChild(body);

    // 3. フッター（例規全文を開くボタン）
    const footer = document.createElement('div');
    footer.className = 'egov-ext-related-reiki-footer';

    const link = document.createElement('a');
    link.className = 'egov-ext-related-reiki-link-btn';
    link.href = `/reiki/${info.id}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = abolished
      ? '条例Webアーカイブで廃止前の版の全文を開く（別タブ） ↗'
      : '条例Webアーカイブで例規全文を開く（別タブ） ↗';
    footer.appendChild(link);

    wrap.appendChild(footer);

    return wrap;
  }

  /**
   * ローディング中のポップアップDOMを構築する
   * @param {string} title 
   * @param {string} rawClause 
   * @returns {HTMLElement}
   */
  function buildLoadingPreviewDOM(title, rawClause) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-popup__scroll egov-ext-related-reiki-preview-wrap';

    const header = document.createElement('div');
    header.className = 'egov-ext-related-reiki-header';

    const badge = document.createElement('span');
    badge.className = 'egov-ext-related-reiki-badge';
    badge.textContent = '自治体例規';
    header.appendChild(badge);

    const titleSpan = document.createElement('span');
    titleSpan.className = 'egov-ext-related-reiki-title';
    titleSpan.textContent = `${title} ${rawClause || ''}`.trim();
    header.appendChild(titleSpan);

    wrap.appendChild(header);

    const body = document.createElement('div');
    body.className = 'egov-ext-related-reiki-body egov-ext-related-reiki-loading';
    body.innerHTML = '<span class="egov-ext-spinner"></span> 条例Webアーカイブから条文を読み込み中...';
    wrap.appendChild(body);

    return wrap;
  }

  /**
   * エラー時のポップアップDOMを構築する
   * @param {string} title 
   * @param {string} rawClause 
   * @returns {HTMLElement}
   */
  function buildErrorPreviewDOM(title, rawClause, networkFailed = false) {
    const resolvedTitle = (ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.get(title)) || title;
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-popup__scroll egov-ext-related-reiki-preview-wrap';

    const header = document.createElement('div');
    header.className = 'egov-ext-related-reiki-header';

    const badge = document.createElement('span');
    badge.className = 'egov-ext-related-reiki-badge';
    badge.textContent = '自治体例規';
    header.appendChild(badge);

    const titleSpan = document.createElement('span');
    titleSpan.className = 'egov-ext-related-reiki-title';
    titleSpan.textContent = `${resolvedTitle} ${rawClause || ''}`.trim();
    header.appendChild(titleSpan);

    wrap.appendChild(header);

    // 取得できないのは多くの場合「この例規集に収録がない」だけで、異常ではない。
    // 赤字の失敗表示はホバーのたびに目を引いて負担になるため、
    // 落ち着いた案内文にして下の検索リンクを主役にする。
    const body = document.createElement('div');
    body.className = 'egov-ext-related-reiki-body egov-ext-related-reiki-not-found';
    // networkFailed: 通信の失敗・時間切れの案内の文（true なら通信の失敗の文）
    body.textContent = networkFailed
      ? (typeof networkFailed === 'string' ? networkFailed : ext.NETWORK_ERROR_MESSAGE)
      : 'この例規集には収録がありません。';
    wrap.appendChild(body);

    const footer = document.createElement('div');
    footer.className = 'egov-ext-related-reiki-footer';

    const muniId = ext.relatedReikiState.municipalityId;
    const searchUrl = muniId
      ? `/?keyword=${encodeURIComponent(resolvedTitle)}&municipality_id=${muniId}`
      : `/?keyword=${encodeURIComponent(resolvedTitle)}`;

    const link = document.createElement('a');
    link.className = 'egov-ext-related-reiki-link-btn';
    link.href = searchUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = `条例Webアーカイブで「${resolvedTitle}」を検索 ↗`;
    footer.appendChild(link);

    wrap.appendChild(footer);

    return wrap;
  }

  /**
   * ホバーポップアップの表示処理
   * @param {HTMLElement} target 
   */
  async function showPreviewForElement(target) {
    if (!target) return;
    activeRefEl = target;

    const title = target.dataset.reikiTitle;
    const articleKey = target.dataset.articleNum;
    const rawClause = target.dataset.rawClause || '';
    const paraNum = target.dataset.paraNum || '';
    const itemNum = target.dataset.itemNum || '';

    if (!title || !articleKey) return;

    const resolvedTitle = (ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.get(title)) || title;

    relatedReikiTooltipEl = ext.ensurePopupEl(relatedReikiTooltipEl, 'egov-ext-popup egov-ext-popup--related-reiki');

    const cacheKey = `${title}:${articleKey}:${paraNum}:${itemNum}`;
    if (ext.relatedReikiState.previewDomCache.has(cacheKey)) {
      const cached = ext.relatedReikiState.previewDomCache.get(cacheKey);
      ext.setPopupContent(relatedReikiTooltipEl, cached.cloneNode(true));
      ext.positionPopup(relatedReikiTooltipEl, target);
      ext.showPopup(relatedReikiTooltipEl);
      return;
    }

    // 1. ローディング表示
    ext.setPopupContent(relatedReikiTooltipEl, buildLoadingPreviewDOM(resolvedTitle, rawClause));
    ext.positionPopup(relatedReikiTooltipEl, target);
    ext.showPopup(relatedReikiTooltipEl);

    // 2. APIフェッチ
    const info = await fetchReikiInfo(title);

    // ユーザーが別要素にマウスを動かしていたら破棄
    if (activeRefEl !== target) return;

    if (!info) {
      const failed = ext.relatedReikiState.failedTitles;
      const networkFailed = failed.get(title) || failed.get(resolvedTitle) || false;
      ext.setPopupContent(relatedReikiTooltipEl, buildErrorPreviewDOM(resolvedTitle, rawClause, networkFailed));
      ext.positionPopup(relatedReikiTooltipEl, target);
      ext.showPopup(relatedReikiTooltipEl);
      return;
    }

    // 3. 条文パースとプレビューDOM構築
    const previewDOM = buildRelatedReikiPreviewDOM(info, articleKey, rawClause, paraNum, itemNum);
    ext.relatedReikiState.previewDomCache.set(cacheKey, previewDOM);

    ext.setPopupContent(relatedReikiTooltipEl, previewDOM.cloneNode(true));
    ext.positionPopup(relatedReikiTooltipEl, target);
    ext.showPopup(relatedReikiTooltipEl);
  }

  /**
   * ポップアップ非表示
   */
  function hidePreview() {
    activeRefEl = null;
    if (relatedReikiTooltipEl) {
      ext.hidePopup(relatedReikiTooltipEl);
    }
  }

  /**
   * ホバーコントローラの初期化
   */
  function initHoverIntent() {
    if (!relatedReikiTooltipEl) {
      relatedReikiTooltipEl = ext.ensurePopupEl(relatedReikiTooltipEl, 'egov-ext-popup egov-ext-popup--related-reiki');
      ext.relatedReikiTooltipEl = relatedReikiTooltipEl;
    }

    if (!hoverIntent && ext.createHoverIntent) {
      hoverIntent = ext.createHoverIntent({
        getEl: () => relatedReikiTooltipEl,
        enterDelay: 180,
        leaveDelay: 150,
        onShow: (target) => showPreviewForElement(target)
      });
      ext.relatedReikiHoverIntent = hoverIntent;
    }

    // イベント委譲によるホバー・フォーカス監視
    if (!ext.relatedReikiState.listenerAttached && typeof document !== 'undefined') {
      document.addEventListener('mouseover', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('.egov-ext-related-reiki-preview') : null;
        if (target) {
          if (hoverIntent) hoverIntent.enter(target);
          return;
        }
        if (relatedReikiTooltipEl && e.target && e.target.closest && e.target.closest('.egov-ext-popup--related-reiki')) {
          if (hoverIntent) hoverIntent.hold();
        }
      });

      document.addEventListener('mouseout', (e) => {
        if (!relatedReikiTooltipEl) return;
        const related = e.relatedTarget;
        if (!related) {
          if (hoverIntent) hoverIntent.leave();
          return;
        }
        const toRef = related.closest ? related.closest('.egov-ext-related-reiki-preview') : null;
        const toTooltip = (related === relatedReikiTooltipEl) || (relatedReikiTooltipEl.contains && relatedReikiTooltipEl.contains(related));
        if (!toRef && !toTooltip) {
          if (hoverIntent) hoverIntent.leave();
        }
      });

      document.addEventListener('focusin', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('.egov-ext-related-reiki-preview') : null;
        if (target) {
          showPreviewForElement(target);
        }
      });

      document.addEventListener('focusout', (e) => {
        const target = e.target && e.target.closest ? e.target.closest('.egov-ext-related-reiki-preview') : null;
        // 吹き出しの中のボタン・リンクを押したときに閉じると、押しても動かない（ext.isFocusStayingWithPopup）
        if (target && !(ext.isFocusStayingWithPopup && ext.isFocusStayingWithPopup(e, relatedReikiTooltipEl))) {
          hidePreview();
        }
      });

      ext.relatedReikiState.listenerAttached = true;
    }
  }


  /**
   * 単一ブロック要素から同一自治体の別例規を検出し、マークアップする
   * @param {HTMLElement} block 
   */
  function processBlockForRelatedReiki(block) {
    if (!block || block.nodeType !== Node.ELEMENT_NODE) return;
    if (ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(block)) return;

    // 既存の拡張機能マークアップ（自条例参照、国の法令引用等）の中は走査しない
    if (block.closest && (
      block.closest('.egov-ext-law-ref') ||
      block.closest('.egov-ext-reference') ||
      block.closest('.egov-definition-word') ||
      block.closest('.egov-ext-related-reiki') ||
      block.closest('.egov-ext-popup')
    )) {
      return;
    }

    // 原文保存
    ext.saveOriginalHTML(block);

    // ?keyword= 検索ハイライト（span.query）が例規名を分断している場合は一時的に平坦化し、処理後に再適用する
    let queryWordsToRestore = null;
    if (ext.unwrapQuerySpans && block.querySelector && block.querySelector('span.query')) {
      const unwrapped = ext.unwrapQuerySpans(block);
      const urlWords = ext.getQueryKeywords ? ext.getQueryKeywords() : [];
      queryWordsToRestore = urlWords.length > 0 ? urlWords : unwrapped;
    }

    try {
    // テキストノード走査
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest && (
          parent.closest('.egov-ext-law-ref') ||
          parent.closest('.egov-ext-reference') ||
          parent.closest('.egov-definition-word') ||
          parent.closest('.egov-ext-related-reiki')
        )) {
          return NodeFilter.FILTER_REJECT;
        }
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const textNodes = [];
    let curr;
    while ((curr = walker.nextNode())) {
      textNodes.push(curr);
    }

    const regex = getRelatedReikiRegex();

    for (const textNode of textNodes) {
      const text = textNode.nodeValue;
      if (!text || !REIKI_SUFFIXES.some(s => text.includes(s))) {
        continue;
      }

      regex.lastIndex = 0;
      let match;
      const matches = [];

      while ((match = regex.exec(text)) !== null) {
        let rawTitle = match[1];
        const rawNum = match[2];
        const rawClause = match[3];
        const rawArt = match[4];
        const artNum = match[5];
        const branchNum = match[6];
        const paraNum = match[7];
        const itemNum = match[8];
        const itemBranch = match[9];

        // 前置助詞・修飾句の削ぎ落とし（例: "開示請求に係る個人情報保護条例" ➔ "個人情報保護条例"）
        let cleanTitle = rawTitle;
        let prefixOffset = 0;

        // 登録略称（「条例」「規則」「規程」「給与条例」等）の後方一致走査
        // 例: 「に規定する条例」->「条例」、「に基づく規則」->「規則」
        // ※公布番号（rawNum）を伴う初出例規名は正式名称そのものなので略称に縮小しない
        let aliasFound = false;
        if (!rawNum && ext.relatedReikiState && ext.relatedReikiState.aliases) {
          const sortedAliases = Array.from(ext.relatedReikiState.aliases.keys())
            .sort((a, b) => b.length - a.length);
          for (const alias of sortedAliases) {
            if (rawTitle.endsWith(alias)) {
              const cutIdx = rawTitle.length - alias.length;
              if (cutIdx === 0) {
                cleanTitle = alias;
                aliasFound = true;
                break;
              }
              const prefixPart = rawTitle.substring(0, cutIdx);
              const prevChar = rawTitle[cutIdx - 1];
              // 略称が汎用サフィックス単体（「条例」「規則」「規程」等）の場合、「◯◯に関する条例」「◯◯を定める条例」「◯◯市手数料条例」等の
              // 正式な他例規名を「条例」単体に誤縮小しないよう、直前が地の文の文脈境界である場合のみ縮小する
              if (REIKI_SUFFIXES.includes(alias)) {
                if (/(?:による|により|によって|に基づく|に基づき|において|(?<!を)(?:に掲げる|掲げる|に定める|定める|に規定する|規定する)|[一-龠々]{2}(?:された|した)|のうち|うちの|及び|並びに|又は|若しくは|(?:第[0-9０-９一二三四五六七八九十百千]+[条項号]|前[条項号段]|次[条項号段]|同[条項号段]|この|その|当該)の|[がはへでと、，]|(?<!を定める|を改正する|を廃止する|を統一する)を|(?<!に関する|に関し|について|に係る|に伴う|に対する|的に|並びに)に)$/.test(prefixPart)) {
                  cleanTitle = alias;
                  prefixOffset = cutIdx;
                  aliasFound = true;
                  break;
                }
                continue;
              }
              // 固有略称（「給与条例」「勤務時間条例」等）の場合: 直前が漢字以外または前置修飾表現で終わる場合
              if (!/[\u4e00-\u9faf々]/.test(prevChar) || /(?:に関する|に関し|に係る|について|に基づく|に基づき|による|により|によって|(?<!を)(?:に掲げる|掲げる|に定める|定める|に規定する|規定する))$/.test(prefixPart)) {
                cleanTitle = alias;
                prefixOffset = cutIdx;
                aliasFound = true;
                break;
              }
            }
          }
        }

        if (!aliasFound && ext.cleanPrefixFromLawName) {
          cleanTitle = ext.cleanPrefixFromLawName(rawTitle);
          if (cleanTitle !== rawTitle) {
            prefixOffset = rawTitle.lastIndexOf(cleanTitle);
            if (prefixOffset < 0) prefixOffset = 0;
          }
        }

        // 汎用サフィックス単体（「条例」「規則」「規程」等）の場合、条番号がなければ除外（一般名詞への誤爆防止）
        if (REIKI_SUFFIXES.includes(cleanTitle) && !rawClause) {
          continue;
        }

        // 除外判定
        if (isExcludedReikiTitle(cleanTitle, rawNum, rawClause)) {
          continue;
        }

        const matchStart = match.index + prefixOffset;
        const matchEnd = match.index + match[0].length;

        // 条番号キーの正規化
        let normalizedArtKey = null;
        if (artNum) {
          const rawKey = branchNum ? `${artNum}-${branchNum}` : artNum;
          normalizedArtKey = ext.normalizeArticleKey ? ext.normalizeArticleKey(rawKey) : rawKey;
        }

        matches.push({
          start: matchStart,
          end: matchEnd,
          matchedText: text.substring(matchStart, matchEnd),
          title: cleanTitle,
          rawNum: rawNum || null,
          rawClause: rawClause || null,
          rawArt: rawArt || null,
          articleKey: normalizedArtKey,
          paraNum: paraNum ? (ext.kanjiToArabic ? ext.kanjiToArabic(paraNum) : paraNum) : null,
          itemNum: itemNum ? (ext.kanjiToArabic ? ext.kanjiToArabic(itemNum) : itemNum) : null
        });
      }

      if (matches.length === 0) continue;

      // DOM 置換
      const frag = document.createDocumentFragment();
      let lastIdx = 0;

      // 親要素が自治体DBの既存アンカーリンク <a> かどうか確認
      const parentAnchor = (textNode.parentElement && textNode.parentElement.closest)
        ? textNode.parentElement.closest('a')
        : (textNode.parentNode && textNode.parentNode.nodeType === 1 && textNode.parentNode.tagName.toLowerCase() === 'a' ? textNode.parentNode : null);

      if (parentAnchor && parentAnchor.getAttribute('href') && parentAnchor.getAttribute('href').includes('#')) {
        parentAnchor.dataset.egovBypass = 'true';
        parentAnchor.classList.add('egov-ext-bypassed-link');
        // 自治体DBの誤ったハッシュジャンプ（画面先頭や自条文へのスクロール）を防止
        parentAnchor.addEventListener('click', (e) => {
          e.preventDefault();
        }, true);
      }

      for (const m of matches) {
        if (m.start < lastIdx) continue; // 重複スキップ

        if (m.start > lastIdx) {
          frag.appendChild(document.createTextNode(text.substring(lastIdx, m.start)));
        }

        const resolvedSearchTitle = (ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.get(m.title)) || m.title;

        if (!m.rawClause || !m.articleKey) {
          // パターンA: 条番号なし（例規名単体） ➔ 直接ジャンプリンク
          // 親がすでに <a> の場合は不正な <a> ネストを回避するため <span> に role="link" を付与
          const isNestedInA = !!parentAnchor;
          const link = document.createElement(isNestedInA ? 'span' : 'a');
          link.className = 'egov-ext-related-reiki egov-ext-related-reiki-link';
          link.textContent = m.matchedText;
          link.dataset.reikiTitle = m.title;
          if (m.rawNum) link.dataset.rawNum = m.rawNum;
          if (isNestedInA) {
            link.setAttribute('role', 'link');
            link.tabIndex = 0;
          } else {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          link.title = `条例Webアーカイブで「${resolvedSearchTitle}」を開く（別タブ）`;

          // 初期 href は検索または未定
          const muniId = ext.relatedReikiState.municipalityId;
          const initialHref = muniId
            ? `/?keyword=${encodeURIComponent(resolvedSearchTitle)}&municipality_id=${muniId}`
            : `/?keyword=${encodeURIComponent(resolvedSearchTitle)}`;
          if (!isNestedInA) {
            link.href = initialHref;
          } else {
            link.dataset.destHref = initialHref;
          }

          // ホバー時にプリフェッチして正式URL (/reiki/{id}) に差し替える。
          // マウスが通り過ぎただけで問い合わせが飛ばないよう、吹き出しと同じだけ待ってから実行する
          // （本文中のリンクは密集しているため、待たないと横切るたびに問い合わせが発生する）。
          let prefetchTimer = null;
          link.addEventListener('mouseenter', () => {
            if (prefetchTimer) clearTimeout(prefetchTimer);
            prefetchTimer = setTimeout(async () => {
              prefetchTimer = null;
              const info = await fetchReikiInfo(m.title, false);
              if (info && info.id) {
                if (!isNestedInA) {
                  link.href = `/reiki/${info.id}`;
                } else {
                  link.dataset.destHref = `/reiki/${info.id}`;
                }
                if (isAbolishedReiki(info) && !link.dataset.egovAbolished) {
                  link.dataset.egovAbolished = 'true';
                  const when = reikiVersionLabel(info.id);
                  link.title = `${link.title}\n廃止された例規です。廃止前の最後の版${when ? `（${when}収録）` : ''}を開きます。`;
                }
              }
            }, PREFETCH_DELAY_MS);
          });
          link.addEventListener('mouseleave', () => {
            if (prefetchTimer) {
              clearTimeout(prefetchTimer);
              prefetchTimer = null;
            }
          });

          // クリック時にも未解決なら即座に取得して開く
          link.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (isNestedInA || !link.href.includes('/reiki/')) {
              e.preventDefault();
              const info = await fetchReikiInfo(m.title, false);
              if (info && info.id) {
                if (!isNestedInA) link.href = `/reiki/${info.id}`;
                window.open(`/reiki/${info.id}`, '_blank');
              } else {
                const targetUrl = (!isNestedInA && link.href) ? link.href : (link.dataset.destHref || initialHref);
                window.open(targetUrl, '_blank');
              }
            }
          });

          // キーボード操作（Enterで開く）
          if (isNestedInA) {
            link.addEventListener('keydown', async (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                const info = await fetchReikiInfo(m.title, false);
                if (info && info.id) {
                  window.open(`/reiki/${info.id}`, '_blank');
                } else {
                  window.open(link.dataset.destHref || initialHref, '_blank');
                }
              }
            });
          }

          frag.appendChild(link);
        } else {
          // パターンB: 条番号あり ➔ 吹き出しプレビュー要素
          const span = document.createElement('span');
          span.className = 'egov-ext-related-reiki egov-ext-related-reiki-preview';
          span.textContent = m.matchedText;
          span.dataset.reikiTitle = m.title;
          if (m.rawNum) span.dataset.rawNum = m.rawNum;
          span.dataset.rawClause = m.rawClause;
          span.dataset.articleNum = m.articleKey;
          if (m.rawArt) span.dataset.rawArticle = m.rawArt;
          if (m.paraNum) span.dataset.paraNum = m.paraNum;
          if (m.itemNum) span.dataset.itemNum = m.itemNum;
          span.tabIndex = 0;
          span.setAttribute('role', 'button');
          span.title = `同一自治体の例規「${resolvedSearchTitle}」${m.rawClause}の条文プレビューを表示`;

          // キーボード・マウス直接バインド（委譲リスナー遮断時も確実に発火）
          span.addEventListener('mouseenter', (e) => { if (hoverIntent) hoverIntent.enter(e.currentTarget); });
          span.addEventListener('mouseleave', () => { if (hoverIntent) hoverIntent.leave(); });
          span.addEventListener('focus', (e) => { if (hoverIntent) hoverIntent.enter(e.currentTarget); });
          span.addEventListener('blur', () => { if (hoverIntent) hoverIntent.leave(); });

          // キーボード操作（Enterで別タブ遷移）
          span.addEventListener('keydown', async (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              const info = await fetchReikiInfo(m.title, false);
              if (info && info.id) {
                window.open(`/reiki/${info.id}`, '_blank');
              }
            }
          });

          // クリック時に例規全文ページを開く
          span.addEventListener('click', async (e) => {
            e.stopPropagation();
            const info = await fetchReikiInfo(m.title, false);
            if (info && info.id) {
              window.open(`/reiki/${info.id}`, '_blank');
            } else {
              const muniId = ext.relatedReikiState.municipalityId;
              const searchUrl = muniId
                ? `/?keyword=${encodeURIComponent(resolvedSearchTitle)}&municipality_id=${muniId}`
                : `/?keyword=${encodeURIComponent(resolvedSearchTitle)}`;
              window.open(searchUrl, '_blank');
            }
          });

          frag.appendChild(span);
        }

        lastIdx = m.end;
      }

      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.substring(lastIdx)));
      }

      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }
    } finally {
      if (queryWordsToRestore && queryWordsToRestore.length > 0 && ext.reHighlightKeywords) {
        ext.reHighlightKeywords(block, queryWordsToRestore);
      }
    }
  }

  /**
   * 同一自治体の別例規リンク・プレビュー機能を有効化する（非同期チャンク分割実行）
   * @param {HTMLElement} [container=null]
   */
  ext.enableRelatedReikiPreview = function(container = null) {
    if (ext.settings.relatedReiki === false) return;

    updateContext();
    initHoverIntent();

    const targetContainer = container || (ext.getLawBody ? ext.getLawBody() : document.querySelector('#primaryInner2, #primary, .reiki-detail #content'));
    if (!targetContainer) return;

    const leafBlocks = ext.collectLeafBlocks ? ext.collectLeafBlocks(targetContainer) : Array.from(targetContainer.querySelectorAll('div, p, li'));

    // 本文内のインライン略称定義（「以下「〇〇条例」という。」）を学習
    scanRelatedReikiAliases(targetContainer, leafBlocks);

    ext.runTaskInChunks('relatedReiki', leafBlocks, (block) => {
      processBlockForRelatedReiki(block);
    });

    ext.relatedReikiState.mounted = true;
  };

  /**
   * 機能を無効化し、マークアップを復元する
   */
  ext.disableRelatedReikiPreview = function() {
    if (ext.cancelTask) {
      ext.cancelTask('relatedReiki');
    }

    if (hoverIntent) {
      hoverIntent.cancel();
    } else {
      hidePreview();
    }

    ext.relatedReikiState.aliases.clear();
    ext.relatedReikiState.selfAliases.clear();
    ext.relatedReikiState.oldAliases.clear();

    // マークアップ要素をプレーンテキストにアンラップ復元

    const els = document.querySelectorAll('.egov-ext-related-reiki');
    for (const el of els) {
      const parent = el.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(el.textContent), el);
        parent.normalize();
      }
    }

    ext.relatedReikiState.mounted = false;
  };

  /**
   * 別の例規へ移ったとき（content.js の lawIdChanged）に、前の例規の本文から学んだものを捨てる。
   * 略称（「以下「条例」という。」）はその例規の中だけのもの。自治体・収録の時期・題名は消してから読み直す
   * （URL に例規の ID が無い画面では、前の自治体を引き継いでしまうため）。
   * 例規の覚え（reikiInfoCache）は自治体・収録の時期をキーに入れてあるので残す
   */
  ext.resetRelatedReikiPageState = function() {
    const st = ext.relatedReikiState;
    st.aliases.clear();
    st.selfAliases.clear();
    st.oldAliases.clear();
    st.municipalityId = null;
    st.collection = null;
    st.thisReikiTitle = null;
    // 国の法令の検出（別例規より先に走る）がこの例規の題名で自分を除けるよう、すぐ読み直す
    updateContext();
  };

  // テスト等での参照用エクスポート
  ext._relatedReikiInternals = {
    updateContext,
    isExcludedReikiTitle,
    getPrefectureMunicipalityId,
    getRelatedReikiRegex,
    fetchReikiInfo,
    pickReikiDoc,
    extractArticleFromContent,
    buildRelatedReikiPreviewDOM,
    processBlockForRelatedReiki
  };

})(window.egovExt);
