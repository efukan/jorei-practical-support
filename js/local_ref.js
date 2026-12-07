/**
 * local_ref.js
 *
 * 当該例規内参照（「第５条第２項」「前条」「前項各号」「同条」等）の自動検出と、
 * その参照先を条・項・号の単位で引くための構造索引を管理するモジュール。
 *
 * 条例DBの本文は、g-reiki 形式の一部の参照にしかリンク（a[href^="#"]）が張られておらず、
 * d1-law 形式（div[id^="h:"]）には1本も張られていない。リンクの有無に頼らず、
 * 本文を条・項・号の構造に読み、参照の文言からその場で参照先を決める。
 *
 * 吹き出しの生成・位置決め・遅延制御は refer_popup.js（＝utils.js の共通基盤）に任せ、
 * 本モジュールは「どこが参照か」「参照先はどの行か」だけを受け持つ。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  /** 条・項・号の番号に使われる字（漢数字・全角・半角の算用数字）。 */
  const N = '[0-9０-９〇一二三四五六七八九十百千]+';
  /** 条・号の枝番（「第５条の２」「第３号の２」）。 */
  const BR = `(?:の${N})*`;
  const A = `第${N}条${BR}`;
  const P = `第${N}項`;
  const I = `第${N}号${BR}`;

  /**
   * 参照の文言。長い形から並べる（正規表現の選択は先に書いたほうが勝つため）。
   * 「前条第２項」「前項第１号」のように名前で指す語に続く項・号は1つの参照にまとめる。
   * 分けると「第２項」だけが現在の条の第２項に解決されてしまう。
   */
  const REF_REGEX = new RegExp([
    `(?:[附付]則)?${A}(?:${P})?(?:${I})?(?:各号)?`,
    `(?:[附付]則)?${P}(?:${I})?(?:各号)?`,
    `${I}`,
    `(?:前|次|同)条(?:${P})?(?:${I})?(?:各号)?`,
    `前${N}条`,
    `(?:前|次|同)項(?:${I})?(?:各号)?`,
    `前(?:${N}|各)項`,
    `(?:前|次|同)号`,
    `前(?:${N}|各)号`,
    '次の各号',
    '当該各号'
  ].join('|'), 'g');

  /**
   * 参照の直前がこの字なら、参照は他の法令・例規のもの（「施行規則第３条」「要綱第２条」）
   * か、番号の一部（「条例第４号」「告示第３号」「様式第１号」「別記第２号様式」）である。
   */
  const FOREIGN_PREV_CHAR_REGEX = /[法令則例程律約綱領示式記表]$/;

  /** 直前が法令番号の括弧（「地方自治法（昭和22年法律第67号）第180条」）。 */
  const LAW_NUM_PAREN_BEFORE_REGEX = new RegExp(`[（(][^（）()]*(?:法律|政令|勅令|省令|府令|規則|条例|規程|告示|訓令)第${N}号[^（）()]*[）)]\\s*$`);

  /** 直前が「同法」「同令」等（直前に出た他の法令を指す）。 */
  const SAME_LAW_BEFORE_REGEX = /同(?:法|令|規則|条例|省令|府令|規程)$/;

  /** 直前が改正前の版を指す語（今の本文には無い条を指すので引かない）。 */
  const OLD_VERSION_BEFORE_REGEX = /(?:改正前の|廃止前の|旧)$/;

  /**
   * 参照と参照のあいだが連結語だけのとき、後ろの参照は前の参照の続き
   * （「第２条第１項及び第３項」の第３項は第２条の項、「法第５条及び第７条」の第７条は法の条）。
   * 「本文」「ただし書」等は条・項の一部分を指す語なので、列挙はそのまま続く。
   */
  const CHAIN_GAP_REGEX = /^(?:まで|本文|ただし書|但書|前段|後段)?(?:及び|並びに|又は|若しくは|から|[、，・\s　])*$/;

  /**
   * 参照の直後の括弧の中の参照も、前の参照の続き
   * （「第３条（第１項第１号を除く。）」の第１項は第３条の項、「前項（第２号に限る。）」の第２号は前項の号）。
   */
  const PAREN_GAP_REGEX = /^[（(]$/;

  /** つなぎ目の中の括弧書き（「第１号（アを除く。）、第２号」）。列挙の判定では読み飛ばす。 */
  const GAP_PAREN_REGEX = /[（(][^（）()]*[）)]/g;

  /** 条例DBのリンクの文言が、参照の後ろに付けてよい語（「前項ただし書」「第３条第１項前段」「同号ア」）。 */
  const ANCHOR_SUFFIX_REGEX = /^(?:本文|ただし書|但書|前段|後段|[ア-ン])?$/;

  /**
   * 番号で終わる参照の直後に続いてよい漢字始まりの語。これ以外の漢字が続くのは
   * 「第１号被保険者」「第２号様式」「第１号法定受託事務」のような複合語で、参照ではない。
   */
  const REF_TAIL_ALLOW = ['及', '又', '若', '並', '第', '前', '次', '同', '各', '本文', '但書', '前段', '後段', '中', '列記', '以外', '以内', '以上', '以下', '等', '関係', '規定', '各号', '柱書'];

  const KANJI_REGEX = /[一-鿿々]/;

  /**
   * 漢数字・全角・半角の番号を数値にする。読めなければ NaN。
   * @param {string} raw
   * @returns {number}
   */
  function parseNum(raw) {
    if (!raw) return NaN;
    let s = ext.toHalfWidthArabic ? ext.toHalfWidthArabic(raw) : raw;
    if (/[〇一二三四五六七八九十百千]/.test(s)) {
      s = ext.kanjiToArabic ? ext.kanjiToArabic(s) : s;
    }
    return /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
  }

  /**
   * 「５の２」「５」を条・号の鍵（'5-2'、'5'）にする。
   * @param {string} main
   * @param {string} branches - 「の２の３」の形
   * @returns {string|null}
   */
  function numKey(main, branches) {
    const nums = [parseNum(main)];
    if (branches) {
      const re = new RegExp(`の(${N})`, 'g');
      let m;
      while ((m = re.exec(branches)) !== null) nums.push(parseNum(m[1]));
    }
    return nums.some(n => isNaN(n)) ? null : nums.join('-');
  }

  /**
   * 鍵（'5-2'）を表示用の表記にする。枝番は単位の後ろに付く（「第５条の２」「第３号の２」）。
   * @param {string} key
   * @param {string} unit - '条' または '号'
   */
  function keyLabel(key, unit) {
    const parts = String(key).split('-').map(n => ext.toFullWidthArabic(n));
    return `第${parts[0]}${unit}` + parts.slice(1).map(b => `の${b}`).join('');
  }

  /* ------------------------------------------------------------------ */
  /* 構造索引                                                            */
  /* ------------------------------------------------------------------ */

  const ARTICLE_HEAD_REGEX = new RegExp(`^(?:[（(][^）)]{1,60}[）)][\\s　]*)?第(${N})条((?:の${N})*)(?:[\\s　]|$)`);
  /**
   * 「条」の字の無い条（告示・要綱等の「第１　この告示は、…」）。buildIndex の bareArticles のときだけ使う。
   * 「第１号様式」等を拾わないよう、番号の直後に空白を求める
   */
  const BARE_ARTICLE_HEAD_REGEX = new RegExp(`^(?:[（(][^）)]{1,60}[）)][\\s　]*)?第(${N})((?:の${N})*)[\\s　]`);
  const CAPTION_REGEX = /^[（(][^（）()]{1,60}[）)]$/;
  const PARA_HEAD_REGEX = /^([0-9０-９]+)[\s　]/;
  const ITEM_HEAD_REGEX = new RegExp(`^(?:[（(]([0-9０-９]+|[〇一二三四五六七八九十百]+)[）)]|([〇一二三四五六七八九十百]+))((?:の${N})*)(?:[\\s　]|$)`);
  const SUBITEM_HEAD_REGEX = /^(?:[（(][ア-ンイロハニホヘトチリヌルヲ][）)]|[ア-ン](?=[\s　]))/;
  const DIVISION_HEAD_REGEX = new RegExp(`^第(${N})(?:の${N})?(編|章|節|款|目)(?:の${N})?(?:[\\s　]|$)`);
  /** 章立ての単位の大きさ（大きいほど外側）。 */
  const DIVISION_RANK = { '編': 5, '章': 4, '節': 3, '款': 2, '目': 1 };
  const SUPPL_HEAD_REGEX = /^[附付][\s　]*則/;
  const APPENDIX_HEAD_REGEX = /^(?:別表|別記|様式|付表|附表)/;
  /** 改正経過の注記行（「一部改正〔平成30年条例18号〕」「追加〔…〕」）。本文ではないので吹き出しに含めない。 */
  const NOTE_LINE_REGEX = /^(?:[^\s　]{0,12})〔[^〕]*〕$/;

  /**
   * 本文の末端ブロックを条・項・号の構造に読む。
   *
   * 条は「第N条」で始まる行、項は算用数字で始まる行（「２　」）、号は「(１)」「一」で始まる行。
   * 号の細分（ア・イ、(ア)）は号の行に含める。見出し（「（定義）」）は次の条の最初の行にする。
   * 附則は附則ごとに別の並び（realm）にする。附則に条が無いときは、附則全体を1つの条として扱い、
   * その項を「附則第N項」で引けるようにする。
   *
   * @param {HTMLElement[]} lines - 末端ブロック（文書順）
   * @param {Object} [options]
   * @param {boolean} [options.bareArticles=false] - 「条」の字の無い「第１　…」の行を条として読む
   *   （条文比較表が、「第N条」の条が1つも無い例規を読み直すときだけ使う。本文の参照の解決には使わない。
   *   「第N条」への参照が「第N」の条に解決されてしまうため）
   * @returns {Object} 索引
   */
  function buildIndex(lines, options = {}) {
    const articleHead = options.bareArticles ? BARE_ARTICLE_HEAD_REGEX : ARTICLE_HEAD_REGEX;
    const articleUnit = options.bareArticles ? '' : '条';
    const index = {
      realms: new Map(),     // realm -> article[]（文書順）
      articles: new Map(),   // 'realm/key' -> article
      lineInfo: new Map(),   // 末端ブロック -> { article, para, item }
      supplHeads: new Map(), // realm（'s1' 等）-> 附則の見出しのテキスト（「附則（平成２４年６月１３日条例第３２号）」）
      firstArticleLine: -1
    };

    let realm = 'm';
    let supplCount = 0;
    let inAppendix = false;
    let article = null;
    let para = null;
    let item = null;
    let pendingRows = [];
    let divStack = [];     // 現在の章立て（外側から）{ unit, id }
    let divCount = 0;

    const realmList = (r) => {
      if (!index.realms.has(r)) index.realms.set(r, []);
      return index.realms.get(r);
    };

    const startArticle = (key, label, rows) => {
      article = { realm, key, label, id: `${realm}/${key}`, caption: '', rows: [], paras: [], items: [], divs: realm === 'm' ? divStack.map(d => ({ ...d })) : [] };
      para = { num: 1, rows: [], items: [], itemStyle: null };
      article.paras.push(para);
      item = null;
      const list = realmList(realm);
      article.pos = list.length;
      list.push(article);
      // 同じ鍵の条が重なる（改正附則ごとに第1条がある等）ときは、最初のものを正とする
      if (!index.articles.has(article.id)) index.articles.set(article.id, article);
      rows.forEach(r => addRow(r, true));
    };

    const addRow = (line, isHead) => {
      if (!article) return;
      const text = (line.textContent || '').trim();
      const isNote = NOTE_LINE_REGEX.test(text);
      const isCaption = isHead && para.rows.length === 0 && CAPTION_REGEX.test(text);
      const row = { el: line, note: isNote, caption: isCaption };
      article.rows.push(row);
      if (!isCaption) {
        para.rows.push(row);
        if (item) item.rows.push(row);
      }
      index.lineInfo.set(line, { article, para, item });
    };

    lines.forEach((line, i) => {
      const text = (line.textContent || '').replace(/^[\s　]+/, '').trim();
      if (!text) return;

      // 表のセルは条の一部として持つだけで、条・見出し・章・項・号の区切りには使わない
      // （読替表の「第1条」「第4条」のセルや、「1　…」で始まるセルが新しい条・項を始めないようにする）
      if (line.closest('td, th')) {
        if (!inAppendix && article) addRow(line, false);
        return;
      }

      if (SUPPL_HEAD_REGEX.test(text) && text.length <= 60 && !/。/.test(text) && index.firstArticleLine !== -1) {
        supplCount++;
        realm = 's' + supplCount;
        index.supplHeads.set(realm, text.replace(/[\s　]+/g, ''));
        inAppendix = false;
        article = null;
        pendingRows = [];
        // 附則に条が無い場合に備え、附則全体を1つの条として開いておく（「附則第２項」の受け皿）
        startArticle('_', '附則', []);
        article.supplOnly = true;
        index.lineInfo.set(line, { article: null, para: null, item: null });
        return;
      }

      if (index.firstArticleLine !== -1 && APPENDIX_HEAD_REGEX.test(text) && !/。/.test(text)) {
        inAppendix = true;
        article = null;
        pendingRows = [];
        return;
      }
      if (inAppendix) return;

      const divMatch = text.match(DIVISION_HEAD_REGEX);
      if (divMatch) {
        pendingRows = [];
        // 同じか小さい単位の見出しが来たら、そこまでの章立てを閉じる
        // （目次の章立ても積まれるが、本則の最初の章の見出しで入れ替わる）
        const rank = DIVISION_RANK[divMatch[2]];
        divStack = divStack.filter(d => DIVISION_RANK[d.unit] > rank);
        divStack.push({ unit: divMatch[2], id: `d${++divCount}` });
        return;
      }

      const artMatch = text.match(articleHead);
      if (artMatch) {
        const key = numKey(artMatch[1], artMatch[2]);
        if (key) {
          if (index.firstArticleLine === -1) index.firstArticleLine = i;
          const inheritedSupplOnly = article && article.supplOnly && article.realm === realm;
          // 附則の受け皿（条なしの附則）は、条が現れたら使わない
          if (inheritedSupplOnly && article.rows.length === 0) {
            realmList(realm).pop();
            index.articles.delete(article.id);
          }
          startArticle(key, `${realm === 'm' ? '' : '附則'}${keyLabel(key, articleUnit)}`, pendingRows);
          const capMatch = pendingRows.length ? (pendingRows[0].textContent || '').trim().match(CAPTION_REGEX) : null;
          if (capMatch) article.caption = capMatch[0];
          pendingRows = [];
          article.headLine = line;
          addRow(line, true);
          return;
        }
      }

      // 条の見出し（「（目的）」）は次の条の行にする。第１条の見出しも拾うため、最初の条より前でも受ける
      if (CAPTION_REGEX.test(text)) {
        pendingRows.push(line);
        return;
      }

      if (index.firstArticleLine === -1 && !(article && article.supplOnly)) {
        pendingRows = [];
        return;
      }

      if (!article) return;

      const paraMatch = text.match(PARA_HEAD_REGEX);
      if (paraMatch) {
        const num = parseNum(paraMatch[1]);
        if (!isNaN(num)) {
          // 条なしの附則の最初の項が「１」で始まるときは、受け皿の第１項をそのまま使う
          if (!(num === 1 && para.num === 1 && para.rows.length === 0)) {
            para = { num, rows: [], items: [], itemStyle: null };
            article.paras.push(para);
          }
          item = null;
          addRow(line, false);
          return;
        }
      }

      const itemMatch = text.match(ITEM_HEAD_REGEX);
      if (itemMatch && !SUBITEM_HEAD_REGEX.test(text)) {
        const key = numKey(itemMatch[1] || itemMatch[2], itemMatch[3]);
        // 号が漢数字（「一」）の項では、「(1)」は号の細分（イ・ロ）のさらに細分で、号ではない
        const style = itemMatch[2] ? 'kanji' : 'paren';
        if (para.itemStyle === 'kanji' && style === 'paren') {
          addRow(line, false);
          return;
        }
        if (key) {
          if (!para.itemStyle) para.itemStyle = style;
          item = { key, rows: [] };
          para.items.push(item);
          addRow(line, false);
          return;
        }
      }

      addRow(line, false);
    });

    return index;
  }

  /* ------------------------------------------------------------------ */
  /* 参照の解決                                                          */
  /* ------------------------------------------------------------------ */

  function findPara(article, num) {
    return article ? article.paras.find(p => p.num === num) || null : null;
  }

  function findItem(para, key) {
    return para ? para.items.find(it => it.key === key) || null : null;
  }

  /**
   * 「附則第N条」を引く附則。改正条例の附則の中の「附則第２条」は、その改正条例の附則自身の条を指す
   * （例規集には改正附則が抄録で並ぶ）。そこに無ければ、この例規の制定時の附則（最初の附則）。
   */
  function supplRealmFor(index, hereArt, key, chainPrev) {
    // 本則の条に続く「附則第N項」（「新条例第６１条第８項及び附則第４項」）は、その例規の附則
    if (chainPrev && chainPrev.article && chainPrev.article.realm === 'm') return 's1';
    if (hereArt && hereArt.realm !== 'm' && index.articles.has(`${hereArt.realm}/${key}`)) return hereArt.realm;
    return 's1';
  }

  function articleAt(index, realm, pos) {
    const list = index.realms.get(realm);
    return list && pos >= 0 && pos < list.length ? list[pos] : null;
  }

  /**
   * 参照の文言を、現在位置と直前の参照（列挙の続き）から参照先に解決する。
   *
   * @param {string} token - 参照の文言（全体）
   * @param {Object} index - 構造索引
   * @param {{article, para, item}|null} here - 参照のある行の位置
   * @param {Object|null} chainPrev - 連結語だけを挟んで直前にある自例規の参照の解決結果
   * @param {Object|null} lastLocal - 直前に解決した自例規の参照（「同条」「同項」「同号」用）
   * @returns {{targets: Array, label: string, article: Object, para: Object|null}|null}
   */
  function resolveToken(token, index, here, chainPrev, lastLocal, opts) {
    const hereArt = here ? here.article : null;
    const herePara = here ? here.para : null;
    const hereItem = here ? here.item : null;

    let m;
    const unit = (article, para, item, whole) => ({ article, para, item, whole: !!whole });
    const build = (targets, label) => {
      if (!targets.length || targets.some(t => !t.article)) return null;
      const last = targets[targets.length - 1];
      return { targets, label, article: last.article, para: last.para };
    };
    // 項・号まで指定された参照を、条から順にたどる
    const descend = (article, rest, labelHead) => {
      let para = null;
      let item = null;
      let label = labelHead;
      const pm = rest.match(new RegExp(`^第(${N})項`));
      if (pm) {
        para = findPara(article, parseNum(pm[1]));
        if (!para) return null;
        label += `第${ext.toFullWidthArabic(String(para.num))}項`;
        rest = rest.slice(pm[0].length);
      }
      const im = rest.match(new RegExp(`^第(${N})号((?:の${N})*)`));
      if (im) {
        const basePara = para || (article.paras.length === 1 ? article.paras[0] : null);
        item = findItem(basePara, numKey(im[1], im[2]));
        if (!item) return null;
        para = basePara;
        label += keyLabel(item.key, '号');
        rest = rest.slice(im[0].length);
      }
      if (rest === '各号') {
        const basePara = para || article.paras[0];
        if (!basePara || basePara.items.length === 0) return null;
        return build(basePara.items.map(it => unit(article, basePara, it)), label + '各号');
      }
      return build([unit(article, para, item, !para && !item)], label);
    };

    // 1. 条から始まる参照（附則第N条を含む）
    m = token.match(new RegExp(`^([附付]則)?第(${N})条((?:の${N})*)`));
    if (m) {
      const key = numKey(m[2], m[3]);
      if (!key) return null;
      // 「附則第１２条、第１３条」の第１３条は附則の条（附則の列挙の続き）
      const carrySuppl = !m[1] && chainPrev && chainPrev.article && chainPrev.article.realm !== 'm';
      // 改正条例の附則（2つめ以降の附則）の中の「第１条」は、その改正条例自身の条
      // （「第１条の規定による改正後の◯◯条例」）で、この例規の第１条ではない。
      // この例規の条を指すのは「改正後の第５条」「新条例第５条」の形なので、それ以外は引かない
      if (!m[1] && !carrySuppl && !(chainPrev && chainPrev.article) && hereArt && /^s(?!1$)/.test(hereArt.realm) && !(opts && opts.selfPrefixed)) return null;
      let realm = 'm';
      if (carrySuppl) realm = chainPrev.article.realm;
      else if (m[1]) realm = supplRealmFor(index, hereArt, key, chainPrev);
      const article = index.articles.get(`${realm}/${key}`);
      if (!article) return null;
      return descend(article, token.slice(m[0].length), article.label);
    }

    // 2. 附則第N項（条のない附則の項）
    m = token.match(new RegExp(`^[附付]則第(${N})項`));
    if (m) {
      const article = index.articles.get(`${supplRealmFor(index, hereArt, '_', chainPrev)}/_`);
      if (!article) return null;
      return descend(article, token.slice(2), '附則');
    }

    // 3. 条なしの「第N項…」「第N号…」：列挙の続きなら直前の参照の条、そうでなければ現在の条
    if (/^第/.test(token)) {
      const isItemOnly = new RegExp(`^第${N}号`).test(token);
      let baseArt = hereArt;
      let basePara = herePara;
      if (chainPrev && chainPrev.article) {
        baseArt = chainPrev.article;
        // 条だけを指した参照に続く号（「第８条（第３号に係る部分に限る。）」）は、その条の第１項の号
        basePara = chainPrev.para || baseArt.paras[0];
      }
      if (!baseArt) return null;
      if (isItemOnly) {
        const im = token.match(new RegExp(`^第(${N})号((?:の${N})*)$`));
        if (!im || !basePara) return null;
        const item = findItem(basePara, numKey(im[1], im[2]));
        if (!item) return null;
        return build([unit(baseArt, basePara, item)], `${baseArt.label}${paraLabel(baseArt, basePara)}${keyLabel(item.key, '号')}`);
      }
      return descend(baseArt, token, baseArt.label);
    }

    // 4. 前条・次条・同条（＋項・号）
    m = token.match(/^(前|次|同)条/);
    if (m) {
      let article = null;
      if (m[1] === '同') {
        article = lastLocal ? lastLocal.article : null;
      } else if (hereArt) {
        article = articleAt(index, hereArt.realm, hereArt.pos + (m[1] === '前' ? -1 : 1));
      }
      if (!article || article.supplOnly) return null;
      return descend(article, token.slice(2), article.label);
    }

    // 5. 前N条（直前のN個の条）
    m = token.match(new RegExp(`^前(${N})条$`));
    if (m) {
      const n = parseNum(m[1]);
      if (!hereArt || isNaN(n) || n < 1 || hereArt.pos - n < 0) return null;
      const list = index.realms.get(hereArt.realm);
      const arts = list.slice(hereArt.pos - n, hereArt.pos);
      return build(arts.map(a => unit(a, null, null, true)), rangeLabel(arts[0].label, arts[arts.length - 1].label, arts.length));
    }

    // 6. 前項・次項・同項（＋号）
    m = token.match(/^(前|次|同)項/);
    if (m) {
      let article = hereArt;
      let para = null;
      if (m[1] === '同') {
        if (!lastLocal || !lastLocal.para) return null;
        article = lastLocal.article;
        para = lastLocal.para;
      } else if (hereArt && herePara) {
        para = findPara(hereArt, herePara.num + (m[1] === '前' ? -1 : 1));
      }
      if (!article || !para) return null;
      const rest = token.slice(2);
      const head = `${article.label}${paraLabel(article, para, true)}`;
      if (!rest) return build([unit(article, para, null)], head);
      if (rest === '各号') {
        if (para.items.length === 0) return null;
        return build(para.items.map(it => unit(article, para, it)), head + '各号');
      }
      const im = rest.match(new RegExp(`^第(${N})号((?:の${N})*)$`));
      if (!im) return null;
      const item = findItem(para, numKey(im[1], im[2]));
      if (!item) return null;
      return build([unit(article, para, item)], `${head}${keyLabel(item.key, '号')}`);
    }

    // 7. 前N項・前各項（同じ条の前の項すべて／直前のN個）
    m = token.match(new RegExp(`^前(${N}|各)項$`));
    if (m) {
      if (!hereArt || !herePara) return null;
      const n = m[1] === '各' ? herePara.num - 1 : parseNum(m[1]);
      const paras = hereArt.paras.filter(p => p.num < herePara.num && p.num >= herePara.num - n);
      if (!paras.length) return null;
      return build(paras.map(p => unit(hereArt, p, null)), hereArt.label + rangeLabel(`第${ext.toFullWidthArabic(String(paras[0].num))}項`, `第${ext.toFullWidthArabic(String(paras[paras.length - 1].num))}項`, paras.length));
    }

    // 8. 前号・次号・同号
    m = token.match(/^(前|次|同)号$/);
    if (m) {
      let item = null;
      let para = herePara;
      let article = hereArt;
      if (m[1] === '同') {
        if (!lastLocal || !lastLocal.item) return null;
        item = lastLocal.item;
        para = lastLocal.para;
        article = lastLocal.article;
      } else if (hereItem && herePara) {
        const pos = herePara.items.indexOf(hereItem);
        item = herePara.items[pos + (m[1] === '前' ? -1 : 1)] || null;
      }
      if (!item) return null;
      return build([unit(article, para, item)], `${article.label}${paraLabel(article, para)}${keyLabel(item.key, '号')}`);
    }

    // 9. 前N号・前各号
    m = token.match(new RegExp(`^前(${N}|各)号$`));
    if (m) {
      if (!hereItem || !herePara) return null;
      const pos = herePara.items.indexOf(hereItem);
      const n = m[1] === '各' ? pos : parseNum(m[1]);
      const items = herePara.items.slice(Math.max(0, pos - n), pos);
      if (!items.length) return null;
      return build(items.map(it => unit(hereArt, herePara, it)), `${hereArt.label}${paraLabel(hereArt, herePara)}` + rangeLabel(keyLabel(items[0].key, '号'), keyLabel(items[items.length - 1].key, '号'), items.length));
    }

    // 10. 次の各号・当該各号（この項に続く号）
    if (token === '次の各号' || token === '当該各号') {
      if (!herePara || herePara.items.length === 0 || hereItem) return null;
      return build(herePara.items.map(it => unit(hereArt, herePara, it)), `${hereArt.label}${paraLabel(hereArt, herePara)}各号`);
    }

    return null;
  }

  /** 並びの表記（1つなら「A」、2つなら「A及びB」、3つ以上は「AからBまで」）。 */
  function rangeLabel(first, last, count) {
    if (count <= 1) return first;
    return count === 2 ? `${first}及び${last}` : `${first}から${last}まで`;
  }

  /**
   * 見出しに添える項の表記。項が1つしかない条では「第１項」を付けない（法制執務の慣行）。
   * @param {boolean} [always=false] - 前項・同項で名指ししたときは、項が1つでも付ける
   */
  function paraLabel(article, para, always) {
    if (!para) return '';
    if (!always && article.paras.length <= 1) return '';
    return `第${ext.toFullWidthArabic(String(para.num))}項`;
  }

  /* ------------------------------------------------------------------ */
  /* 本文の走査とマークアップ                                              */
  /* ------------------------------------------------------------------ */

  /** 走査しない要素（他の機能が付けた印・自作UI・既存リンク等）。 */
  const SKIP_SELECTOR = '.egov-ext-law-ref, .egov-ext-related-reiki, .egov-ext-local-ref, .egov-ext-popup, a, script, style, textarea, select, button';
  /** 他の法令・例規を指す印（そこから連結語で続く参照も他の法令・例規のもの）。 */
  const FOREIGN_MARK_SELECTOR = '.egov-ext-law-ref, .egov-ext-related-reiki';

  ext.localRefState = {
    index: null,
    carry: null,
    mounted: false
  };

  /**
   * 参照の直後が複合語か（「第１号被保険者」「第２号様式」）。
   * @param {string} text - ブロックの全文
   * @param {number} end - 参照の終端位置
   */
  function isCompoundTail(text, token, end) {
    if (!/[条項号]$/.test(token) && !/の[0-9０-９〇一二三四五六七八九十百千]+$/.test(token)) return false;
    const rest = text.slice(end);
    if (!rest || !KANJI_REGEX.test(rest[0])) return false;
    return !REF_TAIL_ALLOW.some(w => rest.startsWith(w));
  }

  /**
   * 参照の直前が、この例規自身を指す名前か（「新条例第５条」＝この条例による改正後の本文の第５条、
   * 「◯◯町税条例第５条」＝題名）。改正附則の経過措置はこの形で自分の条を引く。
   * @param {string} before
   */
  function selfNameBefore(before) {
    const state = ext.relatedReikiState;
    if (!state) return false;
    const names = [...(state.selfAliases || [])];
    const title = (state.thisReikiTitle || '').replace(/^[○●◎・※＊\s　]+/, '').trim();
    if (title) names.push(title);
    return names.some(n => {
      if (!n || !before.endsWith(n)) return false;
      const head = before.slice(0, before.length - n.length);
      // 「改正前のテスト町税条例」は題名が同じでも改正前の版
      return !/[一-鿿々ァ-ヶー]$/.test(head) && !OLD_VERSION_BEFORE_REGEX.test(head);
    });
  }

  /**
   * 参照の直前の文脈から、他の法令・例規の参照（または番号の一部）かどうかを判定する。
   * @param {string} before - 参照より前のブロックの文字列
   */
  function isForeignByPrefix(before) {
    // 名称の直後の括弧書き（「改正前の◯◯条例（以下「旧条例」という。）第２条」）は読み飛ばして名称を見る
    const beforeName = before.replace(/[（(][^（）()]*[）)][\s　]*$/, '');
    if (selfNameBefore(before) || selfNameBefore(beforeName)) return false;
    if (beforeName !== before && FOREIGN_PREV_CHAR_REGEX.test(beforeName)) return true;
    return FOREIGN_PREV_CHAR_REGEX.test(before) ||
      LAW_NUM_PAREN_BEFORE_REGEX.test(before) ||
      SAME_LAW_BEFORE_REGEX.test(before) ||
      OLD_VERSION_BEFORE_REGEX.test(before);
  }

  /**
   * 1つの末端ブロックの参照を検出し、自例規内の参照を span.egov-ext-local-ref で包む。
   * 既存のリンク（条例DBが張った a[href^="#"]）は包まず、同じ規則で解決した参照先を
   * data 属性に持たせる（吹き出しで条・項・号の単位を正しく出すため）。
   * @param {HTMLElement} block
   */
  function processBlock(block) {
    const index = ext.localRefState.index;
    if (!index || !block || !block.isConnected) return;
    if (block.closest('.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container')) return;
    // 読替表のセル内の字句は他規定または置換字句の引用であり、この例規の参照ではない
    if (ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(block)) return;

    const here = findLineInfo(index, block);
    // 目次・題名など、最初の条より前の行は対象外（目次の「（第１条―第４条）」を拾わない）
    if (!here && !isAfterFirstArticle(index, block)) return;

    // ?keyword= 検索ハイライト（span.query）が条番号等を分断している場合は一時的に平坦化し、処理後に再適用する
    let queryWordsToRestore = null;
    if (ext.unwrapQuerySpans && block.querySelector && block.querySelector('span.query')) {
      if (ext.saveOriginalHTML) ext.saveOriginalHTML(block);
      const unwrapped = ext.unwrapQuerySpans(block);
      const urlWords = ext.getQueryKeywords ? ext.getQueryKeywords() : [];
      queryWordsToRestore = urlWords.length > 0 ? urlWords : unwrapped;
    }

    try {
    // ブロック内のテキストを文書順に並べ、各テキストノードの位置と種類を控える
    const segments = [];
    let fullText = '';
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent) continue;
      const value = node.nodeValue || '';
      const foreign = !!parent.closest(FOREIGN_MARK_SELECTOR);
      const anchor = parent.closest('a');
      const skip = !!parent.closest(SKIP_SELECTOR) || (ext.isExcludedIconOrCodeNode && ext.isExcludedIconOrCodeNode(node));
      segments.push({ node, start: fullText.length, end: fullText.length + value.length, foreign, anchor, skip });
      fullText += value;
    }
    if (!fullText || !/[条項号]/.test(fullText)) return;

    // 他の法令・例規の印の範囲（連結語で続く参照を他の法令のものと見るため）
    const foreignRanges = [];
    segments.forEach(s => {
      if (!s.foreign) return;
      const last = foreignRanges[foreignRanges.length - 1];
      if (last && last.end === s.start) last.end = s.end;
      else foreignRanges.push({ start: s.start, end: s.end });
    });

    // 鉤括弧の中の範囲
    const quoteRanges = [];
    {
      let depth = 0;
      let qStart = 0;
      for (let k = 0; k < fullText.length; k++) {
        const c = fullText[k];
        if (c === '「' || c === '『') {
          if (depth === 0) qStart = k;
          depth++;
        } else if ((c === '」' || c === '』') && depth > 0) {
          depth--;
          if (depth === 0) quoteRanges.push([qStart, k]);
        }
      }
      if (depth > 0) quoteRanges.push([qStart, fullText.length]);
    }
    const inQuote = (pos) => quoteRanges.some(([a, b]) => a < pos && pos < b);
    const before0 = (pos) => fullText.slice(0, pos);

    const wraps = [];
    let prev = null;        // 直前の参照 { end, foreign, result }
    let foreignIdx = 0;

    // 「同条」「同項」「同号」は直前に出た参照を指す。直前の参照は前の行にあることも多いので、
    // 同じ条の中に限って行をまたいで引き継ぐ。直前が他の法令・例規なら「同条」もそちらのもの
    const carry = ext.localRefState.carry;
    const sameArticle = carry && here && carry.article === here.article;
    let lastLocal = sameArticle ? carry.lastLocal : null;
    let lastForeign = sameArticle ? carry.lastForeign : false;
    const noteForeign = (end) => {
      prev = { end, foreign: true, result: null };
      lastForeign = true;
    };

    const bypassWrongDbAnchor = (seg, token) => {
      if (!seg || !seg.anchor) return;
      const href = seg.anchor.getAttribute('href') || '';
      if (!href.startsWith('#')) return;
      const anchorText = (seg.anchor.textContent || '').trim();
      if (anchorText.startsWith(token) && ANCHOR_SUFFIX_REGEX.test(anchorText.slice(token.length))) {
        seg.anchor.dataset.egovBypass = 'true';
        seg.anchor.classList.add('egov-ext-bypassed-link');
      }
    };

    REF_REGEX.lastIndex = 0;
    let m;
    while ((m = REF_REGEX.exec(fullText)) !== null) {
      const token = m[0];
      const start = m.index;
      const end = start + token.length;

      // この参照より前にある他の法令・例規の印を、直前の参照として取り込む
      while (foreignIdx < foreignRanges.length && foreignRanges[foreignIdx].end <= start) {
        const fr = foreignRanges[foreignIdx++];
        if (!prev || fr.end > prev.end) noteForeign(fr.end);
      }

      const seg = segments.find(s => s.start <= start && start < s.end);
      if (!seg || seg.foreign) continue;
      const inOneNode = end <= seg.end;

      // 読替え規定の「」の中は置き換える文言の引用で、この例規の参照ではない
      if (inQuote(start)) continue;
      // 行頭の「第５条」「附則第２条」は条の見出しそのもの（見出しの括弧が前に付くこともある）
      if (here && here.article.headLine === block && /^[\s　]*(?:[（(][^（）()]*[）)][\s　]*)?$/.test(before0(start)) && /^(?:[附付]則)?第[^項号]+条/.test(token)) continue;

      const gap = prev ? fullText.slice(prev.end, start) : null;
      const chained = !!prev && (CHAIN_GAP_REGEX.test(gap.replace(GAP_PAREN_REGEX, '')) || PAREN_GAP_REGEX.test(gap));
      // 直前の文脈（法令名・法令番号の括弧・「同法」）を見るのに十分な長さだけ切り出す
      const before = fullText.slice(Math.max(0, start - 120), start);

      let foreign = false;
      if (chained && prev.foreign) {
        foreign = true;
      } else if (/^同/.test(token)) {
        foreign = lastForeign;
      } else if (!/^(?:前|次)/.test(token) && isForeignByPrefix(before)) {
        foreign = true;
      }
      if (!foreign && isCompoundTail(fullText, token, end)) {
        bypassWrongDbAnchor(seg, token);
        prev = null;
        continue;
      }
      if (foreign) {
        bypassWrongDbAnchor(seg, token);
        noteForeign(end);
        continue;
      }
      // 列挙の前の参照が解決できなかったときは、続きの参照も引かない（どの条の項・号か分からない）
      if (chained && !prev.result && !/^(?:[附付]則)?第[^項号]+条/.test(token)) {
        prev = { end, foreign: false, result: null };
        continue;
      }

      // 「改正後の第５条」「新条例第５条」のように、この例規の今の本文を名指ししているか
      const selfPrefixed = /改正後の$/.test(before) || selfNameBefore(before);
      const result = resolveToken(token, index, here, chained && prev.result ? prev.result : null, lastLocal, { selfPrefixed });
      prev = { end, foreign: false, result };
      if (!result) continue;
      lastLocal = result;
      lastForeign = false;

      if (seg.anchor) {
        // 条例DBのリンク：包まずに解決結果だけ持たせる（リンク文言が参照そのもののときに限る）
        const anchorText = (seg.anchor.textContent || '').trim();
        if (anchorText.startsWith(token) && ANCHOR_SUFFIX_REGEX.test(anchorText.slice(token.length))) {
          seg.anchor.dataset.egovLocalTarget = encodeTargets(result);
          seg.anchor.dataset.egovLocalLabel = result.label;
        }
        continue;
      }
      if (seg.skip || !inOneNode) continue;
      wraps.push({ seg, start, end, token, result });
    }
    if (foreignIdx < foreignRanges.length) lastForeign = true;
    ext.localRefState.carry = { article: here ? here.article : null, lastLocal, lastForeign };

    if (wraps.length === 0) return;
    if (ext.saveOriginalHTML) ext.saveOriginalHTML(block);

    // 同じテキストノード内の複数の参照は、後ろから包む（前の位置がずれないように）
    for (let k = wraps.length - 1; k >= 0; k--) {
      const w = wraps[k];
      const textNode = w.seg.node;
      if (!textNode.parentNode) continue;
      const localStart = w.start - w.seg.start;
      const localEnd = w.end - w.seg.start;
      const after = textNode.splitText(localStart);
      after.splitText(localEnd - localStart);
      const span = document.createElement('span');
      span.className = 'egov-ext-local-ref';
      span.dataset.egovLocalTarget = encodeTargets(w.result);
      span.dataset.egovLocalLabel = w.result.label;
      span.setAttribute('tabindex', '0');
      span.setAttribute('role', 'button');
      after.parentNode.replaceChild(span, after);
      span.appendChild(after);
    }
    } finally {
      if (queryWordsToRestore && queryWordsToRestore.length > 0 && ext.reHighlightKeywords) {
        ext.reHighlightKeywords(block, queryWordsToRestore);
      }
    }
  }

  /** 解決結果を data 属性に持たせる文字列にする（'m/5|2|' のような 条ID|項|号 の並び）。 */
  function encodeTargets(result) {
    return result.targets.map(t => [t.article.id, t.para && !t.whole ? t.para.num : '', t.item ? t.item.key : ''].join('|')).join(',');
  }

  function decodeTargets(str) {
    const index = ext.localRefState.index;
    if (!index || !str) return [];
    return str.split(',').map(part => {
      const [id, paraNum, itemKey] = part.split('|');
      const article = index.articles.get(id);
      if (!article) return null;
      const para = paraNum ? findPara(article, parseInt(paraNum, 10)) : null;
      const item = itemKey ? findItem(para, itemKey) : null;
      return { article, para, item };
    }).filter(Boolean);
  }

  /** 参照の印の data 属性から参照先を読む（逆引きの backref.js でも使う） */
  ext.decodeLocalTargets = decodeTargets;

  function findLineInfo(index, el) {
    let cur = el;
    while (cur && cur !== document.body) {
      const info = index.lineInfo.get(cur);
      if (info) return info.article ? info : null;
      cur = cur.parentElement;
    }
    return null;
  }

  function isAfterFirstArticle(index, block) {
    const firstArt = index.realms.get('m') && index.realms.get('m')[0];
    const firstRow = firstArt && firstArt.rows[0];
    if (!firstRow) return false;
    return !!(firstRow.el.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  /* ------------------------------------------------------------------ */
  /* 吹き出しの中身                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * 参照先の行を吹き出し用に複製する。表の中の行は表ごと1回だけ複製する。
   * @param {Array} targets
   * @returns {HTMLElement}
   */
  function buildTargetBody(targets) {
    const body = document.createElement('div');
    body.className = 'egov-ext-local-ref-body';
    const seen = new Set();
    targets.forEach(t => {
      let rows;
      if (t.item) rows = t.item.rows;
      else if (t.para) rows = t.para.rows;
      else rows = t.article.rows;
      rows.forEach(row => {
        // 改正経過の注記は本文ではない。条の見出しはヘッダーに出している
        if (row.note || (row.caption && targets.length === 1)) return;
        const el = row.el.closest('table') || row.el;
        if (seen.has(el)) return;
        seen.add(el);
        const clone = el.cloneNode(true);
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
        body.appendChild(clone);
      });
    });
    return body;
  }

  /** 吹き出しの「ジャンプ」で光らせる行の上限（長い条を丸ごと光らせない） */
  const JUMP_FLASH_LIMIT = 30;

  /**
   * 参照先の条・項・号へ移動するボタンを見出しに足す。
   * 条なら見出し（キャプション）の行、項・号ならその最初の行を画面の上に置き、参照先の行を光らせる。
   * @param {HTMLElement} header
   * @param {Array} targets
   */
  function appendJumpButton(header, targets) {
    if (!ext.createPopupJumpButton || !ext.jumpToElement) return;
    const rowsOf = (t) => (t.item ? t.item.rows : (t.para ? t.para.rows : t.article.rows)).filter(r => !r.note);
    const first = rowsOf(targets[0])[0];
    if (!first) return;
    header.appendChild(ext.createPopupJumpButton({
      label: 'ジャンプ',
      title: '参照先の条文へ移動',
      onJump: () => {
        const flash = [];
        targets.forEach(t => rowsOf(t).forEach(r => {
          if (flash.length < JUMP_FLASH_LIMIT) flash.push(r.el);
        }));
        ext.jumpToElement(first.el, { flash });
      }
    }));
  }

  /**
   * 参照（span.egov-ext-local-ref または解決済みの条例DBリンク）の吹き出しの中身を作る。
   * @param {HTMLElement} el
   * @returns {HTMLElement|null}
   */
  ext.buildLocalRefPreview = function(el) {
    const targets = decodeTargets(el.dataset.egovLocalTarget);
    if (!targets.length) return null;

    const content = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'egov-ext-reference-tooltip-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-reference-badge';
    badge.textContent = '例規内参照';
    header.appendChild(badge);

    const title = document.createElement('span');
    title.className = 'egov-ext-reference-title';
    const label = el.dataset.egovLocalLabel || '';
    const raw = (el.textContent || '').trim();
    const first = targets[0];
    const caption = targets.length === 1 && first.article.caption && !first.para ? ' ' + first.article.caption : '';
    // 「前条」「同項」のように名前で指す参照は、どこを指すかを添える
    title.textContent = raw && raw !== label && !label.endsWith(raw) ? `${raw}（${label}）${caption}` : `${label}${caption}`;
    header.appendChild(title);
    appendJumpButton(header, targets);
    content.appendChild(header);
    content.appendChild(buildTargetBody(targets));
    ext.formatInlinePreview(content);
    return content;
  };

  /**
   * 参照先の単位（条・項・号）に targetEl が含まれるか。
   * 条例DBのリンクは張られた先を正とし、こちらの解決と食い違うときは使わない。
   */
  ext.localRefContains = function(el, targetEl) {
    const targets = decodeTargets(el.dataset.egovLocalTarget);
    if (!targets.length || !targetEl) return false;
    // リンク先は見出しの span を指すこともあるので、行の器（div[id^="l"] 等）の単位で比べる
    const box = (n) => (n.closest && n.closest('div[id^="l"], div[id^="h:"]')) || n;
    const targetBox = box(targetEl);
    return targets.some(t => {
      const rows = t.item ? t.item.rows : (t.para ? t.para.rows : t.article.rows);
      return rows.some(r => r.el === targetEl || r.el.contains(targetEl) || targetEl.contains(r.el) || box(r.el) === targetBox);
    });
  };

  /* ------------------------------------------------------------------ */
  /* 有効化・無効化                                                      */
  /* ------------------------------------------------------------------ */

  const UI_EXCLUDE = '.egov-ext-popup, #egov-ext-return, .egov-ext-definition-sidebar, #egov-ext-toc-section, #egov-ext-jump-container';

  /**
   * 例規内参照の検出を有効化する。
   * 索引づくりもタスクとして順番待ちに入れる（横書き変換等が済んだ本文を読むため）。
   * @param {HTMLElement|null} [container=null]
   */
  ext.enableLocalRefs = function(container = null) {
    if (!ext.settings || ext.settings.global === false || ext.settings.popup === false) return;
    const target = container || (ext.getLawBody ? ext.getLawBody() : null);
    if (!target) return;

    const lines = ext.collectLeafBlocks(target, { excludedSelector: UI_EXCLUDE });
    if (lines.length === 0) return;

    // 索引は content.js が各回の最初（横書き変換の前）に作っている。無いときだけここで作る
    if (!ext.localRefState.index) ext.buildStructureIndex(target);
    ext.localRefState.carry = null;
    ext.localRefState.mounted = true;

    if (container) {
      lines.forEach(processBlock);
      return;
    }
    ext.runTaskInChunks('localRef', lines, processBlock, 150);
  };

  /**
   * 例規内参照の印をすべて外す。
   */
  ext.disableLocalRefs = function() {
    if (ext.cancelTask) {
      ext.cancelTask('localRef');
    }
    document.querySelectorAll('.egov-ext-local-ref').forEach(span => {
      const parent = span.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(span.textContent), span);
      parent.normalize();
    });
    document.querySelectorAll('a[data-egov-local-target]').forEach(a => {
      delete a.dataset.egovLocalTarget;
      delete a.dataset.egovLocalLabel;
    });
    ext.localRefState.index = null;
    ext.localRefState.mounted = false;
  };

  /**
   * 本文の構造索引を返す（無ければ作る）。定義語の範囲・出典の表示にも使う。
   * 例規内参照を無効にしていても、定義語のために索引だけは作る。
   * @param {HTMLElement|null} [container=null]
   */
  ext.ensureStructureIndex = function(container = null) {
    return ext.localRefState.index || ext.buildStructureIndex(container);
  };

  /**
   * 本文の構造索引を作り直す。
   *
   * 横書き変換の前に呼ぶ（content.js の各回の最初）。変換すると号の「一」が「(1)」になり、
   * 号の細分のさらに細分「(1)」と見分けがつかなくなるため。索引は行の要素を持つだけなので、
   * そのあとの変換や印付けでテキストが変わっても使える。
   * @param {HTMLElement|null} [container=null]
   */
  ext.buildStructureIndex = function(container = null) {
    const target = container || (ext.getLawBody ? ext.getLawBody() : null);
    ext.localRefState.carry = null;
    ext.localRefState.index = target ? buildIndex(ext.collectLeafBlocks(target, { excludedSelector: UI_EXCLUDE })) : null;
    return ext.localRefState.index;
  };

  /**
   * 要素の属する条・項・号（索引の行情報）。見つからなければ null。
   * 条例DBの行の器（div[id^="l"]）のように末端ブロックを含む要素なら、その最初の行で引く。
   */
  ext.structureInfoFor = function(el) {
    const index = ext.localRefState.index;
    if (!index || !el) return null;
    const own = findLineInfo(index, el);
    if (own) return own;
    if (el.querySelectorAll) {
      for (const leaf of el.querySelectorAll(ext.BLOCK_SELECTOR)) {
        const info = index.lineInfo.get(leaf);
        if (info && info.article) return info;
      }
    }
    return null;
  };

  /** 条・項・号の表示用ラベル（「第５条第２項第３号」）。項が1つの条では項を付けない。 */
  ext.structureLabel = function(info) {
    if (!info || !info.article) return '';
    let label = info.article.label;
    if (info.para) label += paraLabel(info.article, info.para);
    if (info.item) label += keyLabel(info.item.key, '号');
    return label;
  };

  // テスト用の公開
  ext._localRefInternals = { buildIndex, resolveToken, processBlock, parseNum, numKey, REF_REGEX };

})(window.egovExt);
