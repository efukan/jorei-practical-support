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

  /*
    定義語の規則（宣言の形・語として採るか・宣言の効く範囲・本文で塗ってよいか）は、
    国の法令の読み方と同じにしてある。条例も法令と同じ法制執務の書き方で定義語を宣言するため。
  */

  /**
   * 定義語の宣言（鉤括弧「」）の形。
   * - 「以下「X」という」（「以下この条において」「以下単に」「と総称する」「といい」も）
   * - 「次項において「X」という」「この条例において「X」という」
   * - 「「X」とは、…をいう」（読点は求めない。「「A」とは…を、「B」とは…をいう」の形があるため）
   *
   * 以前は「（…以下「X」という。）」の括弧を丸ごと求めていたため、括弧の中に別の括弧書きが
   * 先にある宣言（「協議会（国民健康保険法（…。以下「法」という。）第11条…。以下「協議会」という。）」）や、
   * 「以下この条において「X」という」「次項において「X」という」を取りこぼしていた
   * （実データ60例規で、本則の鉤括弧の宣言の約3割）。
   */
  const DECL_REGEXPS = [
    /以下(?:[^「」。]{0,30}?において)?(?:単に)?「([^「」]{1,60}?)」と(?:いう|いい|総称する|総称し)/g,
    /において(?:単に)?「([^「」]{1,60}?)」と(?:いう|いい|総称する|総称し)/g,
    /「([^「」]{1,60}?)」とは/g
  ];

  /**
   * 鉤括弧を使わない「Xとは、…をいう」。語の境目が決まらないので、厳しい判定（isDefinitionTerm）を通るものだけ採る。
   */
  const CLAUSE_DEFINITION_NO_QUOTES_REGEX = /(?:^|[、，　\s])([^　\s（「”、，。]+)とは[、，](?:[^。]|（(?:[^（）]|（[^（）]*?）)*?）|\((?:[^()]|\([^()]*?\))*?\))*?をい(?:う|い)/g;

  /** 「Xとは」の前に付く、定義の場所を言う前置き（「この条例で文化財とは」の「この条例で」）。 */
  const DEFINITION_LEAD_PREFIX_REGEX = /^(?:この|本)(?:条例|規則|規程|要綱|条|章|節)(?:で|において|中)[、，]?/;

  /** 号の一覧が定義の並び（「次の各号に掲げる用語の意義は、当該各号に定めるところによる。」）であることを示す前置き。 */
  const COLUMN_LEAD_REGEX = /用語の(?:意義|定義)|次の各号に掲げる用語|次に掲げる用語/;

  /** 号の行頭（「(１)」「（1）」「一」、枝番「(１)の２」）。 */
  const ITEM_LINE_HEAD_REGEX = /^[\s　]*(?:[（(](?:[0-9０-９]+|[一二三四五六七八九十百]+)[）)](?:の[0-9０-９一二三四五六七八九十]+)*|[一二三四五六七八九十百]+(?:の[一二三四五六七八九十]+)*(?=[\s　]))[\s　]*/;

  /** 号の細分（ア・イ、(ア)）の行頭。定義の並びの途中に出ても並びは続く。 */
  const SUBITEM_LINE_HEAD_REGEX = /^[\s　]*(?:[（(][ア-ン][）)]|[ア-ン][\s　])/;

  // 定義語として登録しない一文字のメタ文字や数字など（法・令は略称定義されるため除外解除）
  const INVALID_DEFINITION_WORDS = new Set([
    '一', '二', '三', '四', '五', '六', '七', '八', '九', '十',
    '条', '項', '号', '章', '節', '款', '目', '前', '同',
    'イ', 'ロ', 'ハ', 'ニ', 'ホ', 'ヘ', 'ト', 'チ', 'リ', 'ヌ', 'ル', 'ヲ'
  ]);

  // 号・項番号やその枝番などのインデックス表現を除外するための正規表現
  const ITEM_MARKER_REGEX = /^[()（）0-9０-９a-zA-Zａ-ｚＡ-Ｚ一二三四五六七八九十百イロハニホヘトチリヌルヲの]+$/;

  /**
   * 定義語らしさの判定。
   *
   * 書き手が鉤括弧で名指しした語（declared）は形では疑わない（「第１号被保険者」「個人識別符号」のように
   * 「第」で始まる語や「号」を含む語も正しい定義語）。句読点・括弧を含むものだけ落とす。
   * 鉤括弧の無い形（号の並び・「Xとは」）は語の境目が推測なので、短い名詞句であることを求める。
   * 求めていなかったため、「前項」「第１項」「前項各号の保育内容支援連携協力者」「第47条の3」が定義語になっていた。
   */
  function isDefinitionTerm(term, declared) {
    const t = (term || '').trim();
    if (!t || /[、，。．（）「」()\s　]/.test(t)) return false;
    if (declared) return true;
    if (t.length > 20) return false;
    if (/(?:とき|場合|もの|こと)$/.test(t)) return false;
    if (/^(?:次|前|第|同|当該|附則|付則|別表|この|その)/.test(t)) return false;
    // 条・項・号の参照を含む語（「前項の所有者」「第１項第２号」）は落とす。「個人番号カード」の「号」は落とさない
    if (/(?:第[0-9０-９〇一二三四五六七八九十百]+|[前次同各])[条項号]|規定|附則/.test(t)) return false;
    if (/^[0-9０-９]/.test(t)) return false;
    return true;
  }

  /**
   * 抽出された定義語をキャッシュマップに安全に登録するヘルパー関数。
   *
   * 同じ語でも効く範囲の違う宣言（「以下この条において「担当者」という」が条ごとにある等）は、
   * 別の定義として variants に持つ。本文ではその行に効く定義を選んで塗る。
   */
  const addDefinition = (word, data) => {
    if (!word) return;
    if (word.length === 1 && (INVALID_DEFINITION_WORDS.has(word) || /^[0-9０-９a-zA-Zａ-ｚＡ-Ｚ]$/.test(word))) {
      return;
    }
    if (ITEM_MARKER_REGEX.test(word)) {
      return;
    }
    data.word = word;
    data.scope = data.scope || null;
    const existing = ext.definitionMap.get(word);
    if (!existing) {
      data.elements = data.element ? [data.element] : [];
      data.variants = [];
      data.key = word;
      ext.definitionMap.set(word, data);
      return;
    }
    const all = [existing].concat(existing.variants);
    const sameScope = all.find(d => sameScopeSet(d.scope, data.scope));
    if (sameScope) {
      if (data.element && !sameScope.elements.includes(data.element)) {
        sameScope.elements.push(data.element);
      }
      if (data.formalName && !sameScope.formalName) {
        sameScope.formalName = data.formalName;
      }
      return;
    }
    data.elements = data.element ? [data.element] : [];
    data.key = `${word}#${existing.variants.length + 1}`;
    existing.variants.push(data);
  };

  function sameScopeSet(a, b) {
    if (!a || !b) return !a && !b;
    if (a.size !== b.size) return false;
    for (const x of a) if (!b.has(x)) return false;
    return true;
  }

  /** 定義語の鍵（'施策' / '担当者#2'）から定義を引く。 */
  function getDefinitionByKey(key) {
    if (!key) return null;
    const word = key.replace(/#\d+$/, '');
    const primary = ext.definitionMap.get(word);
    if (!primary) return null;
    if (primary.key === key) return primary;
    return primary.variants.find(v => v.key === key) || primary;
  }
  ext.getDefinitionByKey = getDefinitionByKey;

  /* ------------------------------------------------------------------ */
  /* 宣言の効く範囲                                                       */
  /* ------------------------------------------------------------------ */

  const SCOPE_N = '[0-9０-９〇一二三四五六七八九十百千]+';

  /** 宣言「X」（start は「の位置）の前の「…において」の句。無ければ null（＝この例規の全体）。 */
  function declScopePhrase(text, start) {
    const head = text.slice(Math.max(0, start - 80), start);
    const m = head.match(/において[、，]?(?:単に)?$/);
    return m ? phraseBefore(head, m.index) : null;
  }

  /** 定義の並びの前置き（「この条において次の各号に掲げる用語の意義は」）の範囲を言う句。 */
  function columnScopePhrase(lead) {
    const m = lead.match(/において[、，]?(?:次の各号|次|同項各号|前項各号|各号)に掲げる用語の(?:意義|定義)/);
    return m ? phraseBefore(lead, m.index) : null;
  }

  /** text の end より前、文や括弧の切れ目までの句。 */
  function phraseBefore(text, end) {
    const p = text.slice(Math.max(0, end - 80), end);
    // 条見出しの後の空白（「第２条　この条において「X」とは」）でも切る
    const cut = Math.max(p.lastIndexOf('。'), p.lastIndexOf('「'), p.lastIndexOf('」'), p.lastIndexOf('（'), p.lastIndexOf('）'), p.lastIndexOf('('), p.lastIndexOf(')'), p.lastIndexOf('　'), p.lastIndexOf(' '));
    return p.slice(cut + 1).replace(/^[、，\s　]+/, '');
  }

  /**
   * 「…において」の句から、宣言の効く条の集まり（条ID の Set）を読む。null はこの例規の全体。
   *
   * 「以下この条において「X」という」のような範囲を限った宣言を全体に塗ると、関係のない条の
   * ふつうの言葉が定義語の色になり、ホバーすると別の条の定義が出る（「担当者」「期間」「利用者等」）。
   * 条・項・号を限った宣言は条までを範囲にする（同じ条の中で別の意味に使われることはまず無い）。
   * 章・節は、その章・節の条。**読めない書き方は全体に倒す**——狭く読み違えて色が消えるほうが悪い。
   *
   * @param {string|null} phrase
   * @param {Object|null} info - 宣言のある行の構造情報（ext.structureInfoFor）
   * @returns {Set<string>|null}
   */
  function readDefScope(phrase, info) {
    if (!phrase || !info || !info.article) return null;
    const p = phrase.replace(/^以下/, '').trim();
    if (!p || /^(?:この|本)(?:条例|規則|規程|要綱|告示|訓令)$/.test(p)) return null;
    const index = ext.localRefState && ext.localRefState.index;
    if (!index) return null;
    const art = info.article;
    const list = index.realms.get(art.realm) || [];
    const out = new Set();

    const divMatch = p.match(/^(?:この|本)(編|章|節|款|目)$/);
    if (divMatch) {
      const div = art.divs.slice().reverse().find(d => d.unit === divMatch[1]);
      if (!div) return null;
      list.forEach(a => { if (a.divs.some(d => d.id === div.id)) out.add(a.id); });
      return out.size ? out : null;
    }

    // 条の中を指す語（この条・この項・次項・第３項・同号・この表・当該各号 等）は、宣言のある条
    const HERE_REGEX = new RegExp(`^(?:(?:この|本)(?:条|項|号|表)|(?:前|次|同)(?:項|号|表)|第${SCOPE_N}項(?:第${SCOPE_N}号)?|第${SCOPE_N}号|当該各号|各号|[ア-ン](?=$|、|，|及び|並びに|から|まで))`);
    const ARTICLE_REGEX = new RegExp(`^([附付]則)?第(${SCOPE_N})条((?:の${SCOPE_N})*)`);
    const readOne = (q) => {
      let m;
      if ((m = q.match(HERE_REGEX))) return { at: art.pos, len: m[0].length };
      if ((m = q.match(/^(次|前)条/))) return { at: art.pos + (m[1] === '次' ? 1 : -1), len: 2 };
      if ((m = q.match(ARTICLE_REGEX))) {
        const key = ext._localRefInternals.numKey(m[2], m[3]);
        const target = key ? index.articles.get(`${m[1] ? 's1' : 'm'}/${key}`) : null;
        if (!target || target.realm !== art.realm) return null;
        return { at: target.pos, len: m[0].length };
      }
      return null;
    };

    let rest = p;
    let from = null;
    while (rest) {
      const one = readOne(rest);
      if (!one || one.at < 0 || one.at >= list.length) return null;
      rest = rest.slice(one.len).replace(new RegExp(`^(?:第${SCOPE_N}(?:項|号))+`), '');
      if (from !== null) {
        if (!rest.startsWith('まで')) return null;
        const [a, b] = from <= one.at ? [from, one.at] : [one.at, from];
        for (let k = a; k <= b; k++) out.add(list[k].id);
        rest = rest.slice(2);
        from = null;
      } else if (rest.startsWith('から')) {
        from = one.at;
        rest = rest.slice(2);
        continue;
      } else {
        out.add(list[one.at].id);
      }
      if (!rest) break;
      const sep = rest.match(/^(?:、|，|及び|並びに)/);
      if (!sep) return null;
      rest = rest.slice(sep[0].length);
    }
    return from === null && out.size ? out : null;
  }

  /* ------------------------------------------------------------------ */
  /* 宣言の読み取り                                                       */
  /* ------------------------------------------------------------------ */

  /** 名称の字（漢字・カタカナ・英数・中黒）。 */
  const NAME_CHARS = '一-鿿々ァ-ヶー・Ａ-Ｚａ-ｚA-Za-z0-9０-９';

  /** 正式名称として見せても意味をなさない一般語（「…に関する法律（以下「法」という。）」の「法律」だけ等）。 */
  const GENERIC_FORMAL_NAMES = new Set(['法律', '法', '条例', '規則', '規程', '政令', '省令', '府令', '基準', '時間', '部分', '事項', '事業', '施設', '計画', '機関', '職員', '者', '物', '額', '日', '期間', '書類']);

  /**
   * 宣言の括弧の直前にある正式名称（「国民健康保険運営協議会（…以下「協議会」という。）」の「国民健康保険運営協議会」）。
   *
   * 誤った名称を出すくらいなら出さない。以前は括弧の直前の語をそのまま採っていたため、
   * 並列の最後の語（「主幹保育教諭…及び保育教諭（以下「保育教諭等」という。）」→「保育教諭」）や
   * 修飾された語の末尾（「知事その他の執行機関」→「執行機関」、「…に関する基準」→「基準」）、
   * 日付（「基準日」→「１２月１日」）を正式名称として出していた。
   * - 国の法令・他例規として学習済みの名称が括弧の直前にあれば、それを採る（ひらがなを含む題名も採れる）
   * - それ以外は、漢字・カタカナ等だけの連なりで、直前が並列・修飾（及び・又は・「、」・「の」・連体形）でなく、
   *   一般語でも数字入りでもないときだけ採る
   */
  function findFormalName(text, quoteStart, word) {
    // 宣言を囲む括弧の開き位置を、先頭から括弧の対応を数えて求める（括弧の中の「。」で止まらないように）
    const stack = [];
    for (let k = 0; k < quoteStart; k++) {
      const c = text[k];
      if (c === '（' || c === '(') stack.push(k);
      else if ((c === '）' || c === ')') && stack.length) stack.pop();
    }
    if (stack.length === 0) return '';
    const before = text.slice(0, stack[stack.length - 1]).replace(/[\s　]+$/, '');

    // 1. 学習済みの法令・例規の名称、または括弧直前の法令・例規題名
    const known = [];
    const lawState = ext.externalLawState || {};
    const reikiState = ext.relatedReikiState || {};
    if (lawState.aliases && lawState.aliases.get(word)) known.push(lawState.aliases.get(word));
    if (lawState.knownLaws) lawState.knownLaws.forEach((v, k) => known.push(k));
    if (reikiState.aliases && reikiState.aliases.get(word)) known.push(reikiState.aliases.get(word));
    if (reikiState.thisReikiTitle) {
      const selfClean = reikiState.thisReikiTitle.replace(/^[○●◎・※＊\s\u3000]+/, '').trim();
      if (/施行(?:規則|規程|細則|要綱)$/.test(selfClean)) {
        known.push(selfClean.replace(/施行(?:規則|規程|細則|要綱)$/, ''));
      }
    }
    if (/(?:法律|政令|府令|省令|規則|規程|憲法|条約|協定|要綱|法|令|条例)$/.test(before) && ext.cleanPrefixFromLawName) {
      known.push(ext.cleanPrefixFromLawName(before));
    }
    // 名称の直前が助詞以外のひらがな（「…総合的な提供の推進に関する法律」の「な」）なら、名称はもっと前から始まっている
    const cutInside = (head) => /[ぁ-ん]$/.test(head) && !/(?:による|により|によって|に基づく|に基づき|において|に掲げる|掲げる|に規定する|規定する|に定める|定める|のうち|準用する|適用する|及び|並びに|又は|若しくは|から|まで|より|[をにがはでとへもや])$/.test(head);
    let best = '';
    known.forEach(name => {
      const cand = ext.cleanPrefixFromLawName ? ext.cleanPrefixFromLawName(name) : (name || '').trim();
      if (cand.length < 3 || cand === word || GENERIC_FORMAL_NAMES.has(cand) || /^(?:この|その|当該|同|前|次|他の|各)/.test(cand)) return;
      if (!before.endsWith(cand) || !/(?:法律|法|令|規則|規程|条例|要綱|基準)$/.test(cand)) return;
      if (cutInside(before.slice(0, before.length - cand.length)) || !isAbbreviationOf(word, cand)) return;
      if (cand.length > best.length) best = cand;
    });
    if (best) return best;

    // 2. 括弧の直前の語
    const m = before.match(new RegExp(`([${NAME_CHARS}]{2,40})$`));
    if (!m || m[1] === word) return '';
    const name = m[1];
    const head = before.slice(0, before.length - name.length);
    if (GENERIC_FORMAL_NAMES.has(name) || /[0-9０-９]/.test(name)) return '';
    if (/(?:その他|[・等の])$/.test(head) || cutInside(head)) return '';
    if (/(?:及び|又は|並びに|若しくは|[、，])$/.test(head) && /等$/.test(word)) return '';
    return isAbbreviationOf(word, name) ? name : '';
  }

  /**
   * word が name の略称か。略称は正式名称の字を順に拾った形（「協議会」←「国民健康保険運営協議会」、
   * 「給与条例」←「松山市職員給与条例」）か、法令の種類の語（「法」「省令」）。
   * これに当たらない括弧の前の語は、定義語の正式名称ではなく別の語（「宿泊室（以下「個室」という。）」）。
   */
  function isAbbreviationOf(word, name) {
    if (/^(?:法|令|法律|政令|省令|府令|規則|規程|条例|要綱|国要綱|国基準|国指針)$/.test(word)) return /(?:法律|法|令|規則|規程|条例|要綱|基準|指針)$/.test(name);
    if (name.length <= word.length) return false;
    const isSubseq = (sub, full) => {
      let k = 0;
      for (const c of full) {
        if (c === sub[k]) k++;
        if (k === sub.length) return true;
      }
      return false;
    };
    if (isSubseq(word, name)) return true;
    // 「サービス省令」←「指定居宅サービス等の事業の人員、設備及び運営に関する基準（平成11年厚生省令第37号）」のように
    // 略称の末尾が法令種別（「省令」「法」「条例」等）で、その前の語幹（2文字以上）が正式名称の部分列である場合も略称と認める
    const stemMatch = word.match(/^(.{2,})(?:省令|府令|政令|法律|法|条例|規則|規程|要綱)$/);
    if (stemMatch && /(?:法律|法|令|規則|規程|条例|要綱|基準)$/.test(name)) {
      return isSubseq(stemMatch[1], name);
    }
    return false;
  }

  /**
   * 1行の鉤括弧の宣言を読む。同じ括弧が複数の形に当たる（「以下この条において「X」という」）ので、括弧の位置で1つにする。
   */
  function parseQuotedDeclarations(text, contextEl, info) {
    const seen = new Set();
    DECL_REGEXPS.forEach((re, formIdx) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        const open = m.index + m[0].indexOf('「');
        if (seen.has(open)) continue;
        seen.add(open);
        const word = m[1].replace(/[\s　]+/g, '');
        if (!isDefinitionTerm(word, true)) continue;
        const scope = readDefScope(declScopePhrase(text, open), info);
        addDefinition(word, {
          source: sourceLabelFor(contextEl, info),
          element: contextEl,
          // 「以下「X」という」「…において「X」という」は宣言より後にだけ効く。「「X」とは」は範囲の全体
          pattern: formIdx === 2 ? 2 : 1,
          after: formIdx !== 2,
          formalName: formIdx === 2 ? '' : findFormalName(text, open, word),
          scope
        });
      }
    });
  }

  /**
   * 鉤括弧の無い「Xとは、…をいう」。
   */
  function parseUnquotedClauseDefinition(text, contextEl, info) {
    CLAUSE_DEFINITION_NO_QUOTES_REGEX.lastIndex = 0;
    let m;
    while ((m = CLAUSE_DEFINITION_NO_QUOTES_REGEX.exec(text)) !== null) {
      const word = m[1].replace(/[\s　]+/g, '').replace(DEFINITION_LEAD_PREFIX_REGEX, '');
      if (!isDefinitionTerm(word, false)) continue;
      addDefinition(word, {
        source: sourceLabelFor(contextEl, info),
        element: contextEl,
        pattern: 2,
        scope: null
      });
    }
  }

  /**
   * 定義の並びの号（「(１)　実施機関　市長、教育委員会…をいう。」）から語を読む。
   * 語と意義のあいだは全角空白。空白が無い（語と意義が別の span に分かれている）ときは、
   * 号の番号の次のテキスト片を語とみなす。「A又はB　それぞれ…」は2つの語にする。
   */
  function parseColumnItem(el, text, contextEl, info, scope) {
    const body = text.replace(ITEM_LINE_HEAD_REGEX, '');
    let term = '';
    const sp = body.match(/^([^\s　]+)[\s　]+\S/);
    if (sp) {
      term = sp[1];
    } else {
      const leaves = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        const t = (n.nodeValue || '').trim();
        if (t) leaves.push(t);
      }
      if (leaves.length >= 3 && /^[（(]?[0-9０-９一二三四五六七八九十]+[）)]?$/.test(leaves[0])) term = leaves[1];
    }
    if (!term) return;
    // 「「X」とは」で書かれた号は鉤括弧の宣言として読み済み
    if (/[「」]/.test(term)) return;
    const parts = term.split(/又は|及び/);
    const terms = parts.length > 1 && parts.every(t => isDefinitionTerm(t, false)) ? parts : [term];
    terms.forEach(t => {
      if (!isDefinitionTerm(t, false)) return;
      const aliasFormal = (ext.externalLawState && ext.externalLawState.aliases && ext.externalLawState.aliases.get(t)) ||
                          (ext.relatedReikiState && ext.relatedReikiState.aliases && ext.relatedReikiState.aliases.get(t)) || '';
      addDefinition(t, {
        source: sourceLabelFor(contextEl, info),
        element: contextEl,
        pattern: 3,
        formalName: aliasFormal,
        scope
      });
    });
  }

  /**
   * 定義のある行の出典（「第２条第１項第３号」）。構造索引から作る。索引で引けない行だけ従来の走査に頼る。
   */
  function sourceLabelFor(contextEl, info) {
    if (info && info.article && ext.structureLabel) return ext.structureLabel(info);
    return getSourceClauseNumber(contextEl);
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
    const allLines = ext.getLawLines(container);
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

  /** 定義語の抽出・塗りで対象外にする自作UI。 */
  const DEFINITION_UI_EXCLUDE = '.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container';

  /** 本文全体の定義語の抽出を始めた回数（extractDefinitionsAsync） */
  let extractGeneration = 0;

  /**
   * 条例Webアーカイブデータベースの本文から定義語および定義文・出典番号を抽出し、メモリ上に保持する関数（非同期チャンク分割版）
   *
   * 親の行 div の textContent をまとめて読むと、見出しと本文が連結して判定が壊れる自治体があるため、
   * 末端ブロック（p 等）の単位で読む。
   * @returns {Promise<void>}
   */
  ext.extractDefinitionsAsync = async function(targetContainer = null) {
    const full = !targetContainer;
    // 本文全体の抽出の回の番号。中断された回が、後から始まった回の途中の結果を消さないようにする
    const generation = full ? ++extractGeneration : extractGeneration;
    if (full) {
      ext.definitionMap.clear();
      ext.definitionExtractComplete = false;
    }

    const container = targetContainer || ext.getLawBody();
    if (!container) return;

    let elements = ext.collectLeafBlocks(container, {
      excludedSelector: DEFINITION_UI_EXCLUDE,
      isPartialTarget: !!targetContainer
    });
    if (!elements || elements.length === 0) {
      elements = [container];
    }
    let indexReady = false;
    const scan = createDefinitionScanner();

    const task = await ext.runTaskInChunksPromise('definitionExtract', elements, (el) => {
      // 構造索引は順番待ちの末に作る（横書き変換等が済んだ本文を読むため）
      if (!indexReady) {
        indexReady = true;
        if (!targetContainer && ext.ensureStructureIndex) ext.ensureStructureIndex(container);
      }
      scan(el);
    }, 200);

    // 途中で中断されたら、途中までの定義語を残さない。
    // 中断の判定は、このタスクの状態（runTaskInChunksPromise が返す）で見る。ext.cancelTask は印を付けると同時に
    // ext.activeTasks から外すので、以前のように activeTasks を見ると中断を見落とし、途中までの定義語が
    // そのまま使われていた（本文の描き直しで抽出が中断されると、後半の定義語が欠けたままになった）
    if (!full) return;
    if (generation !== extractGeneration) return; // 後から始まった回がある（その回が結果を持つ）
    if (task && task.cancelled) {
      ext.definitionMap.clear();
      return;
    }
    ext.definitionExtractComplete = true;
    // 親の条例の定義語を読み込み済みなら、抽出し直した定義語に足し直す（parent_definition.js）
    if (ext.mergeParentDefinitions) ext.mergeParentDefinitions();
  };

  /**
   * 本文全体の定義語の抽出が最後まで済んだか（中断されたら false のまま）。
   * content.js が「抽出し直すか」「部分の付け外しで済ませてよいか」の判定に使う
   * @type {boolean}
   */
  ext.definitionExtractComplete = false;

  /**
   * 本文の末端ブロックを1つずつ渡すと、定義の宣言を読んで ext.definitionMap に登録する関数を作る。
   * 本則の始まり・附則での打ち切り・定義の並びの範囲は、作った関数の中に持つ（本文を頭から順に渡すこと）。
   * 構造情報（条・項・号）は ext.structureInfoFor（＝ ext.localRefState.index）で引く。
   * 親の条例の定義語（parent_definition.js）も、この関数で親の条例の本文を読む。
   * @returns {function(HTMLElement): void}
   */
  function createDefinitionScanner() {
    let isBodyStarted = false;
    let isSupplProvisionReached = false;
    // 定義の並び（「次の各号に掲げる用語の意義は」に続く号）の中なら、その範囲（null は全体）。外なら undefined
    let columnScope;

    return (el) => {
      if (isSupplProvisionReached) return;
      // 読替表のセル内の字句（「以下「条例」という。」「以下「運営規程」という。」等）は読替後の置換字句であり、本則の定義宣言ではない
      if (ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(el)) return;

      const text = el.textContent;
      if (!text) return;

      const trimmedText = text.trim();
      if (!trimmedText) return;

      // 本則の開始（第〇条）を検知した後にのみ、附則による早期打ち切りを有効にする
      // ※見出しカッコ（例: (手数料の徴収)第一条 ）が前置されている場合にも対応
      if (!isBodyStarted && !(el.closest && el.closest('td, th')) && /^(?:[\(（].+?[\)）])?\s*第[0-9０-９一二三四五六七八九十百千万]+条/.test(trimmedText)) {
        isBodyStarted = true;
      }

      // 「附則」または「付則」の開始要素に遭遇した場合、本則の終了とみなし、それ以降の定義語抽出を打ち切る
      if (isBodyStarted && !(el.closest && el.closest('td, th')) && /^(?:附|付)[　\s]*則/.test(trimmedText)) {
        isSupplProvisionReached = true;
        return;
      }

      const contextEl = el.closest(ext.LAW_LINE_SELECTOR) || el;
      const info = ext.structureInfoFor ? ext.structureInfoFor(el) : null;

      // 号の並びによる定義（「(１)　実施機関　市長、…をいう。」）
      if (ITEM_LINE_HEAD_REGEX.test(trimmedText)) {
        if (columnScope !== undefined) parseColumnItem(el, trimmedText, contextEl, info, columnScope);
      } else if (!SUBITEM_LINE_HEAD_REGEX.test(trimmedText)) {
        columnScope = COLUMN_LEAD_REGEX.test(trimmedText) ? readDefScope(columnScopePhrase(trimmedText), info) : undefined;
      }

      // 鉤括弧による宣言（以下「X」という／…において「X」という／「X」とは）
      parseQuotedDeclarations(trimmedText, contextEl, info);

      // 鉤括弧の無い「Xとは、…をいう」
      parseUnquotedClauseDefinition(trimmedText, contextEl, info);
    };
  }

  /**
   * 別の本文（親の条例など、このページに表示していない例規）から定義語を読む。
   * その本文の構造索引を作り、ext.definitionMap と ext.localRefState.index を一時的に差し替えて、
   * このページの抽出と同じ規則で読む（同期。読み終えたら元に戻す）。
   * @param {HTMLElement} container - 別の本文の器（DOMParser で読んだ文書の中でよい）
   * @returns {Map<string, Object>} 語 → 定義（範囲の違う定義は variants）
   */
  ext.extractDefinitionsFromContainer = function(container) {
    const result = new Map();
    if (!container || !ext._localRefInternals || !ext.localRefState) return result;
    const savedMap = ext.definitionMap;
    const savedIndex = ext.localRefState.index;
    try {
      // 条の見出しの一覧（`<nav>`）は本文ではない（ここの container は取ってきた例規を読んだ写し）
      container.querySelectorAll(ext.SITE_NAV_SELECTOR).forEach(nav => nav.remove());
      const lines = ext.collectLeafBlocks(container, { excludedSelector: DEFINITION_UI_EXCLUDE, isPartialTarget: true });
      ext.definitionMap = result;
      ext.localRefState.index = ext._localRefInternals.buildIndex(lines);
      const scan = createDefinitionScanner();
      lines.forEach(el => {
        try {
          scan(el);
        } catch (e) {
          console.error('egov-ext: Error scanning definitions:', e);
        }
      });
    } finally {
      ext.definitionMap = savedMap;
      ext.localRefState.index = savedIndex;
    }
    return result;
  };

  /* ------------------------------------------------------------------ */
  /* 本文の中で塗ってよいか                                               */
  /* ------------------------------------------------------------------ */

  const KANJI_REGEX = /[一-鿿々]/;
  const KATAKANA_REGEX = /[ァ-ヶー]/;

  /** 直前が漢字でも塗ってよい接頭辞（定義語を修飾するだけで複合語を作らない語）。 */
  const DEF_PREFIX_ALLOW = ['当該', '同一', '同等', '同種', '共同', '連帯', '第三', '代表', '社外', '同', '本', '各', '前', '次', '新', '旧', '元', '全', '現', '根', '他', '等'];

  /**
   * 定義語が法令の種類そのもの（「以下「法」という」の「法」）。前に漢字が付いた形（「同法」「旧法」「方法」）は
   * 定義の「法」ではない。「同」「旧」を接頭辞として通すと「同法」の「法」を塗ってしまう。
   */
  const LAW_KIND_TERM_REGEX = /^(?:法|法律|令|政令|省令|府令|勅令|規則|条例|規程)$/;

  /** 直後が漢字でも塗ってよい接続詞。 */
  const DEF_SUFFIX_CONJ = ['若しくは', '並びに', '又は', '及び'];

  /** 直後が条の参照（「法第２条」）。略称で呼ぶ法令のあとの条は別の語なので複合語ではない。 */
  const DEF_ARTICLE_AFTER_REGEX = /^第[0-9０-９〇一二三四五六七八九十百千]+条/;

  /**
   * 直後が漢字でも塗ってよい接尾辞（範囲・位置＋汎用の後続名詞）。これらの後ろにさらに漢字が
   * 2字以上続くなら、より長い複合名詞の一部とみなす（「空家等管理活用支援法人」）。
   */
  const DEF_SUFFIX_ALLOW = ['以外', '以上', '以下', '以内', '内', '外', '後', '前', '等', '対策', '対応', '活用', '管理', '整備', '設計', '設置', '関係', '行政', '支援', '推進']
    .sort((a, b) => b.length - a.length);

  /**
   * 定義語の出現 [start, end) を塗ってよいか。
   * - 前後がカタカナ：カタカナ語の途中なので塗らない
   * - 直前が漢字：DEF_PREFIX_ALLOW で終わるときだけ（1文字の語・法令の種類の語は前に漢字が付いたら塗らない）
   * - 直後が漢字：接続詞・条の参照・DEF_SUFFIX_ALLOW で始まるときだけ（1文字の語は「等」「第…条」に限る）
   */
  function isDefUseAllowed(text, start, end) {
    const term = text.slice(start, end);
    const before = start > 0 ? text[start - 1] : '';
    const after = text[end] || '';
    if (KATAKANA_REGEX.test(before) || KATAKANA_REGEX.test(after)) return false;
    if (before && KANJI_REGEX.test(before)) {
      if (term.length === 1 || LAW_KIND_TERM_REGEX.test(term)) return false;
      const head = text.slice(0, start);
      if (!DEF_PREFIX_ALLOW.some(p => head.endsWith(p))) return false;
    }
    if (!after || !KANJI_REGEX.test(after)) return true;
    const rest = text.slice(end);
    if (DEF_SUFFIX_CONJ.some(s => rest.startsWith(s))) return true;
    if (DEF_ARTICLE_AFTER_REGEX.test(rest)) return true;
    if (term.length === 1) return rest.startsWith('等');
    const sfx = DEF_SUFFIX_ALLOW.find(s => rest.startsWith(s));
    if (!sfx) return false;
    let k = 0;
    while (k < 2 && KANJI_REGEX.test(rest[sfx.length + k] || '')) k++;
    return k < 2;
  }
  ext.isDefUseAllowed = isDefUseAllowed;

  /** 定義語を塗らない場所（他の機能の印・リンク・コード等）。 */
  const DEFINITION_SKIP_SELECTOR = '.egov-definition-word, .egov-ext-law-ref, .egov-ext-related-reiki, .egov-ext-local-ref, .egov-ext-deleg, a, script, style, textarea';

  /** 宣言より後にだけ効く定義で、block が宣言の位置以降にあるか。 */
  function isAtOrAfterDeclaration(def, block) {
    const els = def.elements && def.elements.length ? def.elements : [def.element];
    return els.some(el => el && (el === block || el.contains(block) || block.contains(el) ||
      (el.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)));
  }

  /**
   * block に効く定義（語 → 定義）。範囲を限った定義を、全体に効く定義より優先する。
   */
  function activeDefinitionsFor(block) {
    const info = ext.structureInfoFor ? ext.structureInfoFor(block) : null;
    const articleId = info && info.article ? info.article.id : null;
    const active = new Map();
    ext.definitionMap.forEach((primary, word) => {
      const candidates = [primary].concat(primary.variants || [])
        .sort((a, b) => (a.scope ? 0 : 1) - (b.scope ? 0 : 1));
      for (const def of candidates) {
        if (def.scope && !(articleId && def.scope.has(articleId))) continue;
        if (def.after && !isAtOrAfterDeclaration(def, block)) continue;
        active.set(word, def);
        break;
      }
    });
    return active;
  }

  /**
   * 抽出された定義語を安全にハイライト処理する関数（非同期チャンク分割版）
   * @param {HTMLElement|null} [targetContainer=null] - 適用対象のDOMコンテナ
   */
  ext.enableDefinitionHighlighting = function(targetContainer = null) {
    if (!targetContainer) {
      ext.cancelTask('definitionHighlight');
    }
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
    if (ext.definitionMap.size === 0) {
      return;
    }

    const escapeTerm = (term) => term.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
    const allTerms = Array.from(ext.definitionMap.keys());
    const globalRegex = new RegExp(`(${allTerms.sort((a, b) => b.length - a.length).map(escapeTerm).join('|')})`);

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
    const queryWords = ext.getQueryKeywords ? ext.getQueryKeywords() : [];
    const unwrapQuerySpans = (el) => (ext.unwrapQuerySpans ? ext.unwrapQuerySpans(el) : []);
    const reHighlightKeywords = (el, keywords) => {
      if (ext.reHighlightKeywords) ext.reHighlightKeywords(el, keywords);
    };

    // 同じ語の組み合わせの正規表現は使い回す（行ごとに作り直すと長い条例で重い）
    const regexCache = new Map();

    const processHighlight = (block) => {
      if (!globalRegex.test(block.textContent)) {
        return;
      }

      const active = activeDefinitionsFor(block);
      if (active.size === 0) return;

      if (ext.saveOriginalHTML) {
        ext.saveOriginalHTML(block);
      }

      // span.query の平坦化
      const unwrappedWords = unwrapQuerySpans(block);
      const effectiveQueryWords = queryWords.length > 0 ? queryWords : unwrappedWords;

      const terms = Array.from(active.keys()).sort((a, b) => b.length - a.length);
      const cacheKey = terms.join('\u0000');
      let regex = regexCache.get(cacheKey);
      if (!regex) {
        regex = new RegExp(`(${terms.map(escapeTerm).join('|')})`, 'g');
        regexCache.set(cacheKey, regex);
      }

      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null, false);
      const nodes = [];
      // 前後の文字は行全体で見る（他の機能の印でテキストノードが分かれていても、「南風原町」の「町」を
      // 行頭の「町」と取り違えないように）
      const offsets = new Map();
      let fullText = '';
      while (walker.nextNode()) {
        const n = walker.currentNode;
        nodes.push(n);
        offsets.set(n, fullText.length);
        fullText += n.nodeValue || '';
      }

      nodes.forEach(node => {
        const parent = node.parentNode;
        if (!parent || !parent.closest) return;
        if (parent.closest(DEFINITION_SKIP_SELECTOR)) return;
        // アイコンフォントやコード要素はスキップ
        if (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node)) return;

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
          const abs = offsets.get(node) + matchIndex;
          if (!isDefUseAllowed(fullText, abs, abs + matchedText.length)) continue;

          if (matchIndex > lastIndex) {
            frag.appendChild(document.createTextNode(text.substring(lastIndex, matchIndex)));
          }
          const def = active.get(matchedText);
          const span = document.createElement('span');
          span.className = 'egov-definition-word';
          span.textContent = matchedText;
          span.dataset.word = matchedText;
          span.dataset.defKey = def.key;
          frag.appendChild(span);
          hasRealHighlight = true;
          lastIndex = matchIndex + matchedText.length;
        }

        if (hasRealHighlight) {
          if (lastIndex < text.length) {
            frag.appendChild(document.createTextNode(text.substring(lastIndex)));
          }
          node.parentNode.replaceChild(frag, node);
        }
      });

      // 定義語ハイライト完了後に、元の検索キーワードを再適用（黄色ハイライト）
      reHighlightKeywords(block, effectiveQueryWords);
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

  /**
   * 定義語の印（span.egov-definition-word）だけを外す。抽出結果（definitionMap）は残すので、
   * オンに戻すときは enableDefinitionHighlighting で印を付け直すだけでよい
   * （切り替えボタン等で、本文を元に戻して全機能を掛け直さずに済ませる。content.js の applyPartialToggles）。
   * 印の中に入っている要素（検索語の span.query 等）は残す。
   */
  ext.hideDefinitionHighlighting = function() {
    ext.removeDefinitionMarks();
    if (ext.definitionHoverIntent) ext.definitionHoverIntent.cancel();
    else if (ext.definitionTooltipEl) ext.hidePopup(ext.definitionTooltipEl);
    document.body.classList.remove('egov-ext-sidebar-open');
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
  };

  /**
   * 本文の定義語の印だけを外す（吹き出し・定義語一覧・バッジには触れない）。
   * 親の条例の定義語を足したあと（parent_definition.js）は、これで外してから付け直す
   */
  ext.removeDefinitionMarks = function() {
    ext.cancelTask('definitionHighlight');
    const wasObserving = !!ext.globalDOMObserver;
    if (wasObserving) ext.globalDOMObserver.disconnect();
    try {
      const parents = new Set();
      document.querySelectorAll('.egov-definition-word').forEach(span => {
        // 吹き出し・定義語一覧の写しは、閉じる・作り直すときに消えるので触らない
        if (span.closest('.egov-ext-popup, .egov-ext-definition-sidebar')) return;
        const parent = span.parentNode;
        if (!parent) return;
        while (span.firstChild) parent.insertBefore(span.firstChild, span);
        parent.removeChild(span);
        parents.add(parent);
      });
      parents.forEach(p => p.normalize());
    } finally {
      if (wasObserving && ext.reconnectDOMObserver) ext.reconnectDOMObserver();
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
    // 範囲の違う同じ語の定義があるので、塗ったときに選んだ定義の鍵で引く
    const def = getDefinitionByKey(target.dataset.defKey || word);
    if (!def || !def.element) return;

    ext.definitionTooltipEl = ext.ensurePopupEl(ext.definitionTooltipEl, DEFINITION_POPUP_CLASS);

    // 同じ定義語を表示中なら再構築しない（連続ホバー時のちらつきと無駄な再描画を防ぐ）
    if (ext.definitionTooltipEl.dataset.activeKey === def.key && ext.definitionTooltipEl.classList.contains('visible')) {
      return;
    }
    ext.definitionTooltipEl.dataset.activeKey = def.key;

    // ヘッダーには定義の出典（第○条第○項など）を表示する
    const header = document.createElement('div');
    header.className = 'egov-ext-definition-tooltip-header';
    let headerText = def.source || '定義語';
    if (def.formalName && def.formalName !== word) {
      headerText = `${def.formalName} （${def.source || '定義'}）`;
    }
    const headerTitle = document.createElement('span');
    headerTitle.className = 'egov-ext-definition-tooltip-title';
    headerTitle.textContent = headerText;
    header.appendChild(headerTitle);

    // 親の条例の定義語は、このページに定義の箇所が無いので、条例を新しいタブで開く
    if (def.parentReiki && ext.createPopupJumpButton) {
      const open = ext.createPopupJumpButton({
        label: '条例を開く',
        title: `${def.parentReiki.title}を新しいタブで開く`,
        onJump: () => window.open(`/reiki/${encodeURIComponent(def.parentReiki.id)}`, '_blank', 'noopener,noreferrer')
      });
      open.classList.add('egov-ext-popup-open-btn');
      header.appendChild(open);
    }

    // 定義している箇所へ移動するボタン
    if (!def.parentReiki && ext.createPopupJumpButton && ext.jumpToElement && def.element.isConnected) {
      header.appendChild(ext.createPopupJumpButton({
        label: '定義へ',
        title: '定義している箇所へ移動',
        onJump: () => ext.jumpToElement(def.element)
      }));
    }

    const body = document.createElement('div');
    body.className = 'egov-ext-definition-tooltip-body';

    // 定義している行の写し（id を消し、共通成形関数でインライン化・クリーンアップ）
    body.appendChild(copyDefinitionRow(def.element));
    ext.setPopupContent(ext.definitionTooltipEl, header, body);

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

  /** 定義語一覧を閉じる */
  function closeDefinitionSidebar() {
    const sidebar = document.querySelector('.egov-ext-definition-sidebar');
    if (sidebar) sidebar.classList.remove('open');
    document.body.classList.remove('egov-ext-sidebar-open');
  }

  /**
   * 定義語一覧の外（本文など）をクリックしたとき・Esc キーで一覧を閉じる。
   * 開くボタン・吹き出し・「戻る」ボタンの上のクリックと、本文の文字を選んだときの
   * クリック（ドラッグの終わり）では閉じない。
   */
  function setupSidebarDismiss() {
    if (ext.definitionSidebarDismissReady) return;
    ext.definitionSidebarDismissReady = true;
    document.addEventListener('click', (e) => {
      if (!document.body.classList.contains('egov-ext-sidebar-open')) return;
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest('.egov-ext-definition-sidebar, .egov-ext-definition-sidebar-btn, .egov-ext-popup, .egov-ext-return')) return;
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && !sel.isCollapsed) return;
      closeDefinitionSidebar();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.body.classList.contains('egov-ext-sidebar-open')) {
        closeDefinitionSidebar();
      }
    });
  }

  /**
   * 定義語の吹き出し・定義語一覧に出す、定義している行の写し（その時点の本文の行を写す）。
   * 写しの id は消す（本文の行と同じ id がページに2つできると、id で行を引く処理が写しを拾いうる）。
   * 本文の行に付いた参照元の印（「↩3」）は写さない
   * @param {HTMLElement} el - 定義している行
   * @returns {HTMLElement}
   */
  function copyDefinitionRow(el) {
    const clone = el.cloneNode(true);
    [clone, ...clone.querySelectorAll('[id]')].forEach(n => n.removeAttribute('id'));
    clone.querySelectorAll('.egov-ext-backref-btn').forEach(n => n.remove());
    clone.classList.remove('egov-ext-backref-host', 'egov-ext-highlight-flash', 'egov-jump-flash');
    ext.formatInlinePreview(clone);
    return clone;
  }

  /**
   * 定義語一覧サイドパネルとフローティングボタンの構築および同期更新
   */
  ext.updateDefinitionSidebar = function() {
    let btn = document.querySelector('.egov-ext-definition-sidebar-btn');
    let sidebar = document.querySelector('.egov-ext-definition-sidebar');

    // 規則自身に定義語が無くても、親の条例があれば一覧を出す（親の条例の定義語を読むボタンのため）
    const parentCandidate = ext.settings.global && ext.settings.definition && ext.findParentOrdinance ? ext.findParentOrdinance() : null;
    const isEnabled = ext.settings.global && ext.settings.definition && ext.definitionMap && (ext.definitionMap.size > 0 || !!parentCandidate);

    // 右下の「元の位置へ戻る」ボタンは、このボタンが出ているときはその上に置く（css の 3.）
    document.body.classList.toggle('egov-ext-has-definition-btn', !!isEnabled);

    if (!isEnabled) {
      if (btn) btn.style.display = 'none';
      if (sidebar) sidebar.classList.remove('open');
      return;
    }

    // フローティングボタンの生成・更新
    if (!btn) {
      btn = document.createElement('button');
      btn.className = 'egov-ext-definition-sidebar-btn';
      btn.setAttribute('aria-label', '定義語一覧を開く');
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
    ext.setHint(btn, `定義語一覧を開きます（${ext.definitionMap.size}語）\nこの例規で定義された語と意味を一覧で見て、定義している条へ移動できます`);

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
        closeBtn.addEventListener('click', closeDefinitionSidebar);
      }
      document.body.appendChild(sidebar);
    }
    setupSidebarDismiss();

    const totalBadge = sidebar.querySelector('.sidebar-total-count');
    if (totalBadge) {
      totalBadge.textContent = ext.definitionMap.size;
    }

    const body = sidebar.querySelector('.egov-ext-definition-sidebar-body');
    if (body) {
      body.innerHTML = '';
      // 親の条例の定義語を読むボタン・結果（parent_definition.js）
      const parentSection = ext.buildParentDefinitionSection ? ext.buildParentDefinitionSection() : null;
      if (parentSection) body.appendChild(parentSection);
      
      const container = ext.getLawBody();
      const allLines = ext.getLawLines(container);
      const lineIndexMap = new Map();
      allLines.forEach((el, i) => lineIndexMap.set(el, i));

      // 範囲の違う同じ語の定義（variants）も、それぞれ1項目として出す
      const allDefs = [];
      ext.definitionMap.forEach(primary => {
        allDefs.push(primary);
        (primary.variants || []).forEach(v => allDefs.push(v));
      });
      const sortedDefs = allDefs.sort((defA, defB) => {
        if (!defA || !defA.element) return 1;
        if (!defB || !defB.element) return -1;
        const idxA = lineIndexMap.has(defA.element) ? lineIndexMap.get(defA.element) : -1;
        const idxB = lineIndexMap.has(defB.element) ? lineIndexMap.get(defB.element) : -1;
        if (idxA === -1) return 1;
        if (idxB === -1) return -1;
        return idxA - idxB;
      });
      
      sortedDefs.forEach(def => {
        if (!def || !def.element) return;
        const word = def.word;
        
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
        
        if (def.parentReiki) {
          gotoBtn.title = `${def.parentReiki.title}を新しいタブで開く`;
          item.classList.add('is-parent');
        }
        gotoBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();

          // 親の条例の定義語は、このページに定義の箇所が無いので条例を開く
          if (def.parentReiki) {
            window.open(`/reiki/${encodeURIComponent(def.parentReiki.id)}`, '_blank', 'noopener,noreferrer');
            return;
          }
          
          if (def.element) {
            // 戻れるように、移動の前に読んでいた位置を控える
            if (ext.rememberReadingPosition) ext.rememberReadingPosition();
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
        // 条文は項目を開いたときに写す。一覧を作った時点で写すと、全機能を掛け直したときには
        // 定義語の下線・括弧の薄字化等を付ける前（分割処理の前）の行が写り、一覧の条文から印が消えていた
        item.addEventListener('toggle', () => {
          if (!item.open) return;
          contentDiv.replaceChildren(copyDefinitionRow(def.element));
        });
        
        item.appendChild(contentDiv);
        body.appendChild(item);
      });
    }
  };

})(window.egovExt);
