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
  const REF_FORMS = [
    `(?:[附付]則)?${A}(?:${P})?(?:${I})?(?:各[号項])?`,
    `(?:[附付]則)?${P}(?:${I})?(?:各号)?`,
    `${I}`,
    `(?:前|次|同)条(?:${P})?(?:${I})?(?:各[号項])?`,
    `前${N}条`,
    `(?:前|次|同)項(?:${I})?(?:各号)?`,
    `前(?:${N}|各)項`,
    `(?:前|次|同)号`,
    `前(?:${N}|各)号`,
    '次の各号',
    '当該各号'
  ];
  const REF_REGEX = new RegExp(REF_FORMS.join('|'), 'g');

  /**
   * 「条」の字の無い条（「第３第２項」「第３の２」「第２（２）」）への参照。条の無い告示・要綱だけで使う。
   * 「第１に」（まず）・「第３者」「第２回」等を拾わないよう、番号の後ろに来てよい語を決めておく
   */
  const BARE_REF_FORM = `第${N}${BR}(?:[（(][0-9０-９]+[）)]|(?:${P})?(?:${I})?(?:各[号項])?)` +
    '(?=$|[\\s　、，。・（(）)「」『』]|の|中|及び|並びに|又は|若しくは|および|ならびに|または|もしくは|から|まで|各|本文|ただし書|に(?:規定|定め|掲げ|該当|基づ|従|よ|おいて|係|関))';
  const BARE_REF_REGEX = new RegExp([...REF_FORMS, BARE_REF_FORM].join('|'), 'g');
  /** 「条」の字の無い条を名指しする参照か（「第３第２項」「第３」。「第３条」「第３項」「第３号」は違う） */
  const BARE_NAME_REGEX = new RegExp(`^第(${N})((?:の${N})*)(?![0-9０-９〇一二三四五六七八九十百千条項号])`);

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
   * 「本文」「ただし書」「各号」「ア」等は条・項・号の一部分を指す語なので、列挙はそのまま続く
   * （「第１号ア又はイ、第２号」）。「第２条中第４１号」の第４１号も第２条の号。
   */
  const CHAIN_GAP_REGEX = /^中?(?:まで|本文|ただし書|但書|前段|後段|各号|及び|並びに|又は|若しくは|および|ならびに|または|もしくは|から|[ア-ン](?![ァ-ヶー])|[\[\]［］、，・\s　])*$/;

  /** 読替え規定の並び（「同条第２項中「前項」とあるのは「…」と、第３項中…」）。鉤括弧の中は先に取り除いて見る。 */
  const REPLACE_GAP_REGEX = /^中(?:とあり、?及び)?とあるのは、?と、$/;

  /**
   * 参照の直後の括弧の中の参照も、前の参照の続き
   * （「第３条（第１項第１号を除く。）」の第１項は第３条の項、「前項（第２号に限る。）」の第２号は前項の号）。
   */
  const PAREN_GAP_REGEX = /^[（(]$/;

  /**
   * つなぎ目の中の括弧書き（「第１号（アを除く。）、第２号」）を取り除く。列挙の判定では読み飛ばす。
   * 括弧の中の括弧も、内側から順に外す。
   */
  function stripParens(gap) {
    let s = gap;
    let before;
    do {
      before = s;
      s = s.replace(/[（(][^（）()]*[）)]/g, '');
    } while (s !== before);
    return s;
  }

  /** 条例DBのリンクの文言が、参照の後ろに付けてよい語（「前項ただし書」「第３条第１項前段」「同号ア」「第２項の表」）。 */
  const ANCHOR_SUFFIX_REGEX = /^(?:本文|ただし書き?|但書|前段|後段|の?[ア-ン]|の表)?$/;

  /**
   * 参照の直前がこれなら、番号は表の中の並びのもの（「第２項の表課税部の部個人課税課の項第１号」）で、
   * この条の号ではない。「第２項第１号」の「項」（前が番号）とは分ける。
   */
  const TABLE_ROW_BEFORE_REGEX = /[^0-9０-９〇一二三四五六七八九十百千前次同各][部款項目]$/;

  /** 番号の直前がこれなら、様式・別表等の番号（「様式第１号」「別記第２号」）。 */
  const FORM_BEFORE_REGEX = /(?:様式|書式|別記|別紙|別図|別表|付表|附表)$/;

  /** 直前が、この例規自身を名指しする語（「この条例第５条」「本則第３条」）。 */
  const THIS_REIKI_BEFORE_REGEX = /(?:この(?:条例|規則|規程|要綱|要領|告示|訓令|細則)|本則)$/;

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
   * 「第１号様式」等を拾わないよう、番号の直後は空白・見出しの括弧（「第１（目的）」）・行末のどれかに限る
   */
  const BARE_ARTICLE_HEAD_REGEX = new RegExp(`^(?:[（(][^）)]{1,60}[）)][\\s　]*)?第(${N})((?:の${N})*)(?=[\\s　]|$|[（(][^0-9０-９])`);
  const CAPTION_REGEX = /^[（(][^（）()]{1,60}[）)]$/;
  const PARA_HEAD_REGEX = /^([0-9０-９]+)[\s　]/;
  const ITEM_HEAD_REGEX = new RegExp(`^(?:[（(]([0-9０-９]+|[〇一二三四五六七八九十百]+)[）)]|([〇一二三四五六七八九十百]+))((?:の${N})*)(?:[\\s　]|$)`);
  const SUBITEM_HEAD_REGEX = /^(?:[（(][ア-ンイロハニホヘトチリヌルヲ][）)]|[ア-ン](?=[\s　]))/;
  const DIVISION_HEAD_REGEX = new RegExp(`^第(${N})(?:の${N})?(編|章|節|款|目)(?:の${N})?(?:[\\s　]|$)`);
  /** 章立ての単位の大きさ（大きいほど外側）。 */
  const DIVISION_RANK = { '編': 5, '章': 4, '節': 3, '款': 2, '目': 1 };
  const SUPPL_HEAD_REGEX = /^[附付][\s　]*則/;
  const APPENDIX_HEAD_REGEX = /^(?:別表|別記|様式|付表|附表)(?![にのをはがでとかへも及])/;

  /* 別表・様式等の名前。見出し（「別表第１（第２条関係）」）と、本文からの参照（「別表第１に掲げる」）の両方を読む */
  const APPENDIX_NAME_FORMS = [
    // 「第１号様式」「別記第１号様式の２」
    { kind: '様式', re: new RegExp(`^(?:別記|別紙)?第(${N})号(${BR})様式(${BR})`) },
    // 「様式第１号」「別記様式第１号の２」「様式第１」「様式１」「別記様式」
    { kind: '様式', re: new RegExp(`^(?:別記|別紙)?様式(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別表', re: new RegExp(`^別表(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '付表', re: new RegExp(`^[付附]表(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別図', re: new RegExp(`^別図(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別紙', re: new RegExp(`^別紙(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別記', re: new RegExp(`^別記(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別掲', re: new RegExp(`^別掲(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true },
    { kind: '別添', re: new RegExp(`^別添(?:第(${N})(?:号)?(${BR})|(${N})(?:号)?(${BR}))?`), plain: true }
  ];

  /** 本文から別表・様式等への参照。番号の無い「様式」だけの語は、様式一般を言うことが多いので拾わない */
  const APPENDIX_REF_REGEX = new RegExp([
    `(?:別記|別紙)?第${N}号${BR}様式${BR}`,
    `(?:別記|別紙)様式(?:第?${N}号?${BR})?`,
    `様式第${N}号?${BR}`,
    `(?:別表|[付附]表|別図|別紙|別記|別掲|別添)(?:第?${N}号?${BR})?`
  ].join('|'), 'g');

  /**
   * 別表・様式等の名前を、種類と番号に読む。
   * @param {string} text - 名前で始まる文字列
   * @returns {{kind: string, key: string, name: string}|null} key は番号（'1-2'）。番号が無ければ ''
   */
  function parseAppendixName(text) {
    for (const form of APPENDIX_NAME_FORMS) {
      const m = text.match(form.re);
      if (!m) continue;
      const main = m[1] || (form.plain ? m[3] : '');
      if (!main) return { kind: form.kind, key: '', name: m[0] };
      const branches = form.plain ? (m[1] ? m[2] : m[4]) : `${m[2] || ''}${m[3] || ''}`;
      const key = numKey(main, branches);
      return key ? { kind: form.kind, key, name: m[0] } : null;
    }
    return null;
  }

  /** ダウンロードのアイコン（d1-law 形式は見出しの頭に「file_download」の字が入る）を除いた、見出しの文字列 */
  function appendixHeadText(text) {
    return text.replace(/^(?:file_download|[\s　]|[（(](?=(?:別記)?様式第))+/, '');
  }

  /**
   * 行が別表・様式等の見出しなら、その名前を読む。
   * @returns {{kind, key, name, caption: string}|{closes: true}|null} closes は、名前は読めないが、そこから附属の部分に入る行
   */
  function readAppendixHead(raw) {
    const text = appendixHeadText(raw);
    if (text.length > 120 || /。/.test(text)) return null;
    const name = parseAppendixName(text);
    if (name) {
      const rest = text.slice(name.name.length);
      if (/^(?:$|[\s　（(〔［\[）)])/.test(rest)) {
        return { ...name, caption: rest.replace(/^[）)]/, '').replace(/[\s　]+/g, '') };
      }
      // 「様式第２号から様式第４号まで　削除」
      if (/削除/.test(rest)) return { closes: true };
    }
    return APPENDIX_HEAD_REGEX.test(text) ? { closes: true } : null;
  }
  /** 改正経過の注記行（「一部改正〔平成30年条例18号〕」「追加〔…〕」）。本文ではないので吹き出しに含めない。 */
  const NOTE_LINE_REGEX = /^(?:[^\s　]{0,12})〔[^〕]*〕$/;
  /** 角括弧だけの行（改正経過の番号「［３］［５］」、参照先を並べた「[第８条] [別表第１]」）。これも本文ではない */
  const BRACKET_LINE_REGEX = /^(?:[\[［][^\[\]［］]{1,60}[\]］][\s　]*)+$/;
  const BRACKET_NOTE_REGEX = /^(?:[\[［](?:第[0-9０-９]|別表|別記|様式|附則|[0-9０-９]+[\]］])[^\[\]［］]*[\]］]?[\s　]*)+$/;

  /**
   * 丸括弧の改正経過の行（「（平１５条例１１・一部改正）」「(昭55規則4・追加、平2規則7・旧第3条繰下)」）。
   * 条文の後ろに付くので、次の条の見出し（「（定義）」）と取り違えない
   */
  const HISTORY_LINE_REGEX = /^[（(](?:明治?|大正?|昭和?|平成?|令和?)[元0-9０-９〇一二三四五六七八九十]+[^（）()。]*(?:改正|追加|全改|繰下|繰上|改|削除)[）)]$/;

  /** 本文ではない注記の行か */
  function isNoteLine(line, text) {
    if (NOTE_LINE_REGEX.test(text) || HISTORY_LINE_REGEX.test(text)) return true;
    return BRACKET_LINE_REGEX.test(text) && (BRACKET_NOTE_REGEX.test(text) || !!line.querySelector('a[href]'));
  }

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
   *   （「第N条」の条が1つも無い例規を読み直すときだけ使う）
   * @param {boolean} [options.looseHeads=false] - 別表・様式の見出しが末端ブロックにならない形式
   *   （`<div>様式第1号<div>…</div></div>`）で、器の頭の文字列も見出しとして読む
   * @returns {Object} 索引
   */
  function buildIndex(lines, options = {}) {
    const articleHead = options.bareArticles ? BARE_ARTICLE_HEAD_REGEX : ARTICLE_HEAD_REGEX;
    const articleUnit = options.bareArticles ? '' : '条';
    const index = {
      realms: new Map(),     // realm -> article[]（文書順）
      articles: new Map(),   // 'realm/key' -> article
      lineInfo: new Map(),   // 末端ブロック -> { article, para, item }
      appendices: new Map(), // 'x/別表/1' -> 別表・様式等 { id, kind, key, label, caption, rows, headEl, ambiguous }
      appendixHeads: new Map(), // 見出しの要素 -> 別表・様式等
      bare: !!options.bareArticles, // 「条」の字の無い条（「第１　…」）で組んだか
      supplHeads: new Map(), // realm（'s1' 等）-> 附則の見出しのテキスト（「附則（平成２４年６月１３日条例第３２号）」）
      firstArticleLine: -1
    };

    let realm = 'm';
    let supplCount = 0;
    let inAppendix = false;
    let appendix = null;   // いま行を集めている別表・様式
    let lastAppendix = null;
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
      // 同じ番号の条が重なる例規（2つの規則が1つの本文に入っている等）では、2つめから鍵を分ける。
      // 同じ鍵のままだと、後ろの条の「前項」の吹き出しに、前の条の項が出る
      const baseId = `${realm}/${key}`;
      let id = baseId;
      for (let n = 2; index.articles.has(id); n++) id = `${baseId}~${n}`;
      article = { realm, key, label, id, caption: '', rows: [], paras: [], items: [], divs: realm === 'm' ? divStack.map(d => ({ ...d })) : [] };
      para = { num: 1, rows: [], items: [], itemStyle: null };
      article.paras.push(para);
      item = null;
      const list = realmList(realm);
      article.pos = list.length;
      list.push(article);
      // 番号で引いたとき（index.articles.get('m/5')）は、最初のものが当たる
      index.articles.set(article.id, article);
      rows.forEach(r => addRow(r, true));
    };

    const addRow = (line, isHead) => {
      if (!article) return;
      const text = (line.textContent || '').trim();
      const isNote = isNoteLine(line, text);
      const isCaption = isHead && para.rows.length === 0 && CAPTION_REGEX.test(text);
      const row = { el: line, note: isNote, caption: isCaption };
      article.rows.push(row);
      if (!isCaption) {
        para.rows.push(row);
        if (item) item.rows.push(row);
      }
      index.lineInfo.set(line, { article, para, item });
    };

    /** 別表・様式の見出しから始まる部分を開く。同じ名前の見出しが続くとき（「（その２）」等）は1つにまとめる */
    const openAppendix = (head, el, wholeBox) => {
      inAppendix = true;
      article = null;
      pendingRows = [];
      appendix = null;
      if (head.closes) return;
      const baseId = `x/${head.kind}/${head.key}`;
      if (lastAppendix && lastAppendix.baseId === baseId) {
        appendix = lastAppendix;
      } else {
        const first = index.appendices.get(baseId);
        let id = baseId;
        for (let n = 2; index.appendices.has(id); n++) id = `${baseId}~${n}`;
        // 同じ名前の別表が離れて2つある（改正附則の別表等）と、どちらを指すのか文言からは決まらない
        if (first) first.ambiguous = true;
        appendix = { id, baseId, kind: head.kind, key: head.key, label: ext.toFullWidthArabic ? ext.toFullWidthArabic(head.name) : head.name, caption: head.caption, rows: [], headEl: el, ambiguous: !!first };
        index.appendices.set(id, appendix);
      }
      lastAppendix = appendix;
      appendix.rows.push({ el, head: true, box: !!wholeBox, note: false });
      index.appendixHeads.set(el, appendix);
    };
    const seenBoxes = new Set();
    /** 末端ブロックを包む器の頭に直に書かれた見出し（`<div>様式第1号(第2条関係)<div>…`）を探す */
    const looseHeadOf = (line) => {
      let box = line.parentElement;
      for (let up = 0; box && up < 6; up++, box = box.parentElement) {
        const first = box.firstChild;
        if (!first || first.nodeType !== 3 || !first.nodeValue.trim() || seenBoxes.has(box)) continue;
        seenBoxes.add(box);
        const head = readAppendixHead(first.nodeValue.trim());
        if (head) return { head, box };
      }
      return null;
    };

    lines.forEach((line, i) => {
      if (options.looseHeads && index.firstArticleLine !== -1) {
        if (appendix && appendix.rows[0].box && appendix.headEl.contains(line)) return;
        const loose = looseHeadOf(line);
        if (loose) {
          openAppendix(loose.head, loose.box, true);
          return;
        }
      }
      const text = (line.textContent || '').replace(/^[\s　]+/, '').trim();
      if (!text) {
        // 様式は画像だけの行で入っていることが多い
        if (inAppendix && appendix && line.querySelector('img')) appendix.rows.push({ el: line, note: false });
        return;
      }

      // 表のセルは条の一部として持つだけで、条・見出し・章・項・号の区切りには使わない
      // （読替表の「第1条」「第4条」のセルや、「1　…」で始まるセルが新しい条・項を始めないようにする）
      if (line.closest('td, th')) {
        if (!inAppendix && article) addRow(line, false);
        else if (inAppendix && appendix) appendix.rows.push({ el: line, note: false });
        return;
      }

      if (SUPPL_HEAD_REGEX.test(text) && text.length <= 60 && !/。/.test(text) && index.firstArticleLine !== -1) {
        supplCount++;
        realm = 's' + supplCount;
        index.supplHeads.set(realm, text.replace(/[\s　]+/g, ''));
        inAppendix = false;
        appendix = null;
        lastAppendix = null;
        article = null;
        pendingRows = [];
        // 附則に条が無い場合に備え、附則全体を1つの条として開いておく（「附則第２項」の受け皿）
        startArticle('_', '附則', []);
        article.supplOnly = true;
        index.lineInfo.set(line, { article: null, para: null, item: null });
        return;
      }

      const appendixHead = index.firstArticleLine !== -1 ? readAppendixHead(text) : null;
      if (appendixHead) {
        openAppendix(appendixHead, line, false);
        return;
      }
      if (inAppendix) {
        if (appendix) appendix.rows.push({ el: line, note: isNoteLine(line, text) });
        return;
      }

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

      // 改正経過の注記は、見出しの形でも見出しではない。今の条の注記の行にする
      if (isNoteLine(line, text)) {
        if (article) addRow(line, false);
        return;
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
          // 「第２　具体的な対応」の次の行の「１　…」は、その条の第１項
          const isFirstOfBare = index.bare && num === 1 && para.num === 1 && !para.numbered;
          if (isFirstOfBare) {
            para.numbered = true;
          } else if (!(num === 1 && para.num === 1 && para.rows.length === 0)) {
            para = { num, rows: [], items: [], itemStyle: null, numbered: true };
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

  /**
   * 「条」の字の無い条（「第１　…」）で組んだ索引。番号が第１から順に増える例規だけを受ける
   * （章ごとに「第１」へ戻る指針では、「第３」がどれを指すのか文言から決まらない）。
   * @returns {Object|null}
   */
  function buildBareIndex(lines, options) {
    const index = buildIndex(lines, { ...options, bareArticles: true });
    const list = index.realms.get('m') || [];
    if (list.length < 2 || list[0].key !== '1') return null;
    const nums = list.map(a => a.key.split('-').map(Number));
    for (let i = 1; i < nums.length; i++) {
      const [a, b] = [nums[i - 1], nums[i]];
      const next = b.length === 1 ? b[0] === a[0] + 1 : (b[0] === a[0] && b[1] === (a[1] || 1) + 1);
      if (!next) return null;
    }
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
   * @param {{art, para, item}} last - 「同条」「同項」「同号」が受ける参照の解決結果（無ければ null）
   * @returns {{targets: Array, label: string, article: Object, para: Object|null}|null}
   */
  function resolveToken(token, index, here, chainPrev, last, opts) {
    const hereArt = here ? here.article : null;
    const herePara = here ? here.para : null;
    const hereItem = here ? here.item : null;

    let m;
    const unit = (article, para, item, whole) => ({ article, para, item, whole: !!whole });
    const build = (targets, label) => {
      if (!targets.length || targets.some(t => !t.article)) return null;
      const last = targets[targets.length - 1];
      return { targets, label, article: last.article, para: last.para, item: last.item };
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
        // 項を書かない「第６条第１号」は、第１項の号（第１項に号が無ければ、その号を持つただ1つの項）
        const itemKey = numKey(im[1], im[2]);
        let basePara = para || article.paras[0];
        if (!para && basePara && basePara.items.length === 0) {
          const having = article.paras.filter(p => p.items.length > 0);
          basePara = having.length === 1 ? having[0] : null;
        }
        item = findItem(basePara, itemKey);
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
      if (rest === '各項') return build([unit(article, null, null, true)], label);
      return build([unit(article, para, item, !para && !item)], label);
    };

    // 0. 「条」の字の無い条（「第３第２項」「第２の１」「第２（２）」）
    if (index.bare) {
      m = token.match(BARE_NAME_REGEX);
      if (m) {
        const rest = token.slice(m[0].length);
        const whole = index.articles.get(`m/${numKey(m[1], m[2])}`);
        const paren = rest.match(/^[（(]([0-9０-９]+)[）)]$/);
        if (whole) {
          if (!paren) return descend(whole, rest, whole.label);
          const item = findItem(whole.paras[0], numKey(paren[1], ''));
          return item ? build([unit(whole, whole.paras[0], item)], `${whole.label}${keyLabel(item.key, '号')}`) : null;
        }
        // 「第２の１」は、第２の２（枝番の条）が無ければ、第２の「１」の項
        const article = m[2] && !rest ? index.articles.get(`m/${numKey(m[1], '')}`) : null;
        const sub = m[2].match(new RegExp(`^の(${N})$`));
        const para = article && sub ? findPara(article, parseNum(sub[1])) : null;
        return para && para.numbered ? build([unit(article, para, null)], `${article.label}の${ext.toFullWidthArabic(String(para.num))}`) : null;
      }
    }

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
        article = last && last.art ? last.art.article : null;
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
        if (!last || !last.para || !last.para.para) return null;
        article = last.para.article;
        para = last.para.para;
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
        if (!last || !last.item || !last.item.item) return null;
        item = last.item.item;
        para = last.item.para;
        article = last.item.article;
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
    // 「この条例（以下「新条例」という。）第４条第２項」
    if (THIS_REIKI_BEFORE_REGEX.test(before) || THIS_REIKI_BEFORE_REGEX.test(beforeName)) return false;
    if (beforeName !== before && FOREIGN_PREV_CHAR_REGEX.test(beforeName)) return true;
    return FOREIGN_PREV_CHAR_REGEX.test(before) ||
      LAW_NUM_PAREN_BEFORE_REGEX.test(before) ||
      SAME_LAW_BEFORE_REGEX.test(before) ||
      OLD_VERSION_BEFORE_REGEX.test(before);
  }

  /** 他の法令・例規の参照（または引けなかった参照）を受けていることの印 */
  const FOREIGN = Object.freeze({ foreign: true });

  /**
   * 「同条」「同項」「同号」の受け先を、解決に渡す形にする。条を名指しした参照がまだ無い「同条」は、
   * 直前の参照の条とする（「第２項の規定は…、同条」のように、条を書かない例規がある）。
   */
  function heirs(last) {
    const own = (v) => (v && v !== FOREIGN ? v : null);
    return { art: own(last.art || last.any), para: own(last.para), item: own(last.item) };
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
    if (!fullText || !(index.bare ? /[条項号第]|別[表記紙図掲添]|[付附]表/ : /[条項号]|別[表記紙図掲添]|[付附]表/).test(fullText)) return;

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
    const appendixRefs = collectAppendixRefs(index, block, here, fullText, foreignRanges, inQuote);
    let appendixIdx = 0;
    let prev = null;        // 直前の参照 { end, foreign, result }
    let foreignIdx = 0;

    // 「同条」は最後に条を名指しした参照、「同項」は最後に項を名指しした参照、「同号」は最後に号を
    // 名指しした参照を受ける。「第１７条の規定は、前項の入居者の収入について準用する。この場合において、
    // 同条第３項中」の同条は第１７条で、間の「前項」ではない。
    // 前の行の参照を受けることも多いので、同じ条の中に限って行をまたいで引き継ぐ。
    // 値は解決結果。FOREIGN は他の法令・例規（または引けなかった参照）で、これを受ける「同条」も引かない
    const carry = ext.localRefState.carry;
    const sameArticle = carry && here && carry.article === here.article;
    let last = sameArticle ? { ...carry.last } : { art: null, para: null, item: null, any: null };
    /** 参照の文言が名指ししている単位に、解決結果（引けなければ FOREIGN）を控える */
    const remember = (token, value) => {
      last.any = value;
      if (/条/.test(token) || (index.bare && BARE_NAME_REGEX.test(token))) last.art = value;
      if (/項/.test(token)) last.para = value;
      if (/号/.test(token) && !/各号/.test(token)) last.item = value;
    };
    const noteForeign = (end, text) => {
      prev = { end, foreign: true, result: null };
      remember(text, FOREIGN);
    };

    // 括弧の中の参照は、括弧の外の「同項」「及び第３項」の受け先にならない
    // （「第３２条第１項（第４項の規定により期限を延長した場合を含む。）…同項」の同項は第３２条第１項）。
    // 括弧に入るときの状態を控え、出るときに戻す。外に受け先が無いときだけ、括弧の中のものを残す。
    // 例外は、語に付いた括弧の直後の「市民税（第４７条第１項の規定により徴収されるものを除く。）を同項の規定により」と、
    // 次の括弧の頭の「たばこ（第９３条の２の規定による…）と…たばこ（同条の規定による…」。括弧の中のものを受ける
    const parenStack = [];
    let closedParen = null; // 直前に閉じた、語に付いた括弧 { end, last, depth }
    let parenPos = 0;
    const passParens = (pos) => {
      for (; parenPos < pos; parenPos++) {
        const c = fullText[parenPos];
        if (c === '（' || c === '(') {
          const onRef = !!prev && CHAIN_GAP_REGEX.test(stripParens(fullText.slice(prev.end, parenPos)));
          parenStack.push({ last: { ...last }, prev, onRef });
        } else if ((c === '）' || c === ')') && parenStack.length) {
          const outer = parenStack.pop();
          closedParen = outer.onRef ? null : { end: parenPos + 1, last: { ...last }, depth: parenStack.length };
          ['art', 'para', 'item', 'any'].forEach(k => { if (outer.last[k]) last[k] = outer.last[k]; });
          if (outer.prev) prev = outer.prev;
        }
      }
    };

    /** start の「同条」「同項」「同号」が受ける参照（ふだんは last。直前の括弧の中を受ける形なら、その中のもの） */
    const heirsAt = (start, token) => {
      if (!closedParen || !/^同/.test(token)) return last;
      // 括弧を閉じた後に別の参照が出ていれば、そちらを受ける
      if (prev && prev.end > closedParen.end) return last;
      const atParenHead = /[（(]$/.test(fullText.slice(0, start)) && parenStack.length === closedParen.depth + 1;
      if (!atParenHead && !(parenStack.length === closedParen.depth && start - closedParen.end <= 1)) return last;
      const key = /^同条/.test(token) ? 'art' : (/^同項/.test(token) ? 'para' : 'item');
      const inner = closedParen.last[key];
      return inner && inner !== FOREIGN ? closedParen.last : last;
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

    const refRegex = index.bare ? BARE_REF_REGEX : REF_REGEX;
    refRegex.lastIndex = 0;
    let m;
    while ((m = refRegex.exec(fullText)) !== null) {
      const token = m[0];
      const start = m.index;
      const end = start + token.length;

      // この参照より前にある他の法令・例規の印を、直前の参照として取り込む
      while (foreignIdx < foreignRanges.length && foreignRanges[foreignIdx].end <= start) {
        const fr = foreignRanges[foreignIdx++];
        passParens(fr.start);
        if (!prev || fr.end > prev.end) noteForeign(fr.end, fullText.slice(fr.start, fr.end));
      }
      // 別表・様式への参照の番号（「第１号様式」の第１号）は、ここでは読まない
      while (appendixIdx < appendixRefs.length && appendixRefs[appendixIdx].end <= start) {
        const ar = appendixRefs[appendixIdx++];
        passParens(ar.start);
        if (!prev || ar.end > prev.end) prev = { end: ar.end, foreign: true, form: true, appendix: ar, result: null };
      }
      if (appendixIdx < appendixRefs.length && appendixRefs[appendixIdx].start <= start) continue;
      passParens(start);

      const seg = segments.find(s => s.start <= start && start < s.end);
      if (!seg || seg.foreign) continue;
      const inOneNode = end <= seg.end;

      // 読替え規定の「」の中は置き換える文言の引用で、この例規の参照ではない
      if (inQuote(start)) continue;
      // 行頭の「第５条」「附則第２条」は条の見出しそのもの（見出しの括弧が前に付くこともある）
      if (here && here.article.headLine === block && /^[\s　]*(?:[（(][^（）()]*[）)][\s　]*)?$/.test(before0(start)) && (/^(?:[附付]則)?第[^項号]+条/.test(token) || (index.bare && BARE_NAME_REGEX.test(token)))) continue;
      // 「第１　趣旨」の形の行は、索引に入っていない見出し（別表の中の要領等）でも、参照ではない
      if (index.bare && BARE_NAME_REGEX.test(token) && !before0(start).trim() && /^(?:[\s　]|$)/.test(fullText.slice(end))) continue;

      const gap = prev ? fullText.slice(prev.end, start) : null;
      const flatGap = gap === null ? '' : stripParens(gap);
      const inParen = !!prev && PAREN_GAP_REGEX.test(gap);
      const namesBare = index.bare && BARE_NAME_REGEX.test(token);
      const namesArticle = namesBare || /^(?:[附付]則)?第[^項号]+条/.test(token);
      let chained = !!prev && (CHAIN_GAP_REGEX.test(flatGap) || inParen ||
        (!namesArticle && REPLACE_GAP_REGEX.test(flatGap.replace(/[「『][^「」『』]*[」』]/g, ''))));
      // 「別表第１及び第３項」の第３項はこの条の項。「別表第１第４項」「様式第１号又は第２号」はその続き
      if (chained && prev.appendix && !/^(?:の|中)?$/.test(flatGap) && !(prev.appendix.kind === '様式' && /号$/.test(token))) chained = false;
      // 直前の文脈（法令名・法令番号の括弧・「同法」）を見るのに十分な長さだけ切り出す
      const before = fullText.slice(Math.max(0, start - 120), start);

      const receive = heirsAt(start, token);
      let foreign = false;
      if (/^(?:前|次|当該)/.test(token)) {
        // 「前条」「次項」は、他の法令の列挙に続いていても、いつもこの例規のもの（「法第５条及び前条」）
        foreign = false;
      } else if (chained && prev.foreign && !(prev.form && namesArticle)) {
        foreign = true;
      } else if (/^同/.test(token)) {
        const heir = /^同条/.test(token) ? receive.art : (/^同項/.test(token) ? receive.para : receive.item);
        foreign = heir === FOREIGN;
      } else if (!/^(?:前|次)/.test(token) && isForeignByPrefix(before)) {
        foreign = true;
      } else if (namesBare ? /[一-鿿々ァ-ヶー]$/.test(before) && !/(?:又は|若しくは|及び|並びに|前記|上記)$/.test(before) : index.bare && /条/.test(token) && !/^附|^付/.test(token)) {
        // 「措置基準第４第２項」は、ほかの文書の第４。「条」の字の無い例規の「第５条」は、この例規の条ではない
        foreign = true;
      }
      if (!foreign && !namesBare && isCompoundTail(fullText, token, end)) {
        bypassWrongDbAnchor(seg, token);
        prev = null;
        continue;
      }
      if (foreign) {
        bypassWrongDbAnchor(seg, token);
        if (/^第[^条項]+号/.test(token) && FORM_BEFORE_REGEX.test(before)) {
          // 「様式第２９号（第１７条関係）」の番号は法令の参照ではない。続く「第３０号」は様式の番号だが、
          // 「第１７条」はこの例規の条
          prev = { end, foreign: true, form: true, result: null };
        } else {
          noteForeign(end, token);
        }
        continue;
      }
      // 「前条及び第１項の規定」の第１項は、前条の項ではなく、この条の項。
      // 括弧の中（「第８条（第３号に係る部分に限る。）」）と「第２条中第４１号」は、その条のもの
      if (chained && !inParen && /^(?:及び|並びに|又は|若しくは|および|ならびに|または|もしくは|[、，])/.test(flatGap) && /^第[^条項号]+項/.test(token) &&
          prev.result && !prev.result.para && /条(?:の[^条項号]+)?$/.test(prev.token || '')) chained = false;
      // 列挙の前の参照が解決できなかったときは、続きの項・号も引かない（どの条のものか分からない）。
      // 表の中の並びの番号（「個人課税課の項第１号」）も、この条の号ではない
      if ((chained && !prev.result && /^第/.test(token) && !namesArticle) ||
          (/^第[^条項]+号/.test(token) && TABLE_ROW_BEFORE_REGEX.test(before))) {
        prev = { end, foreign: false, result: null, token };
        remember('項' + token, FOREIGN);
        continue;
      }

      // 「改正後の第５条」「新条例第５条」のように、この例規の今の本文を名指ししているか
      const selfPrefixed = /改正後の$/.test(before) || selfNameBefore(before);
      const result = resolveToken(token, index, here, chained && prev.result ? prev.result : null, heirs(receive), { selfPrefixed });
      prev = { end, foreign: false, result, token };
      if (!result) {
        // 引けなかった参照を受ける「同条」「同項」は、もっと前の参照のものではない
        if (/^(?:第|[附付]則)/.test(token)) remember(token, FOREIGN);
        continue;
      }
      // 「次の各号」「当該各号」はこの項の号の全体を言うだけで、「同項」の受け先にならない
      if (!/^(?:次の|当該)各号$/.test(token)) remember(token, result);

      if (seg.anchor) {
        // 条例DBのリンク：包まずに解決結果だけ持たせる（リンク文言が参照そのもののときに限る）
        const anchorText = (seg.anchor.textContent || '').trim();
        const at = anchorText.indexOf(token);
        // 「新条例第５条」のように、この例規の名前から張られたリンクもある
        if (at >= 0 && (at === 0 || selfNameBefore(anchorText.slice(0, at))) && ANCHOR_SUFFIX_REGEX.test(anchorText.slice(at + token.length))) {
          seg.anchor.dataset.egovLocalTarget = encodeTargets(result);
          seg.anchor.dataset.egovLocalLabel = result.label;
        }
        continue;
      }
      if (seg.skip || !inOneNode) continue;
      wraps.push({ seg, start, end, token, result });
    }
    while (foreignIdx < foreignRanges.length) {
      const fr = foreignRanges[foreignIdx++];
      passParens(fr.start);
      noteForeign(fr.end, fullText.slice(fr.start, fr.end));
    }
    passParens(fullText.length);
    // 注記の行（参照先を並べた「[第８条]」等）の参照は、次の行の「同条」の受け先にならない
    if (!isNoteLine(block, fullText.trim())) ext.localRefState.carry = { article: here ? here.article : null, last };

    appendixRefs.forEach(ar => {
      if (!ar.result) return;
      const seg = segments.find(s => s.start <= ar.start && ar.start < s.end);
      if (!seg || seg.foreign) return;
      if (seg.anchor) {
        if ((seg.anchor.textContent || '').trim() === ar.token) {
          seg.anchor.dataset.egovLocalTarget = encodeTargets(ar.result);
          seg.anchor.dataset.egovLocalLabel = ar.result.label;
        }
        return;
      }
      if (!seg.skip && ar.end <= seg.end) wraps.push({ seg, start: ar.start, end: ar.end, token: ar.token, result: ar.result });
    });

    if (wraps.length === 0) return;
    wraps.sort((a, b) => a.start - b.start);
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

  /**
   * 1行の中の、別表・様式等への参照を読む。引けない・ほかの例規のものは result を null にして返す
   * （後ろに続く「第２項」等を、この条の項と取り違えないため）。
   * @returns {{start: number, end: number, token: string, kind: string, result: Object|null}[]}
   */
  function collectAppendixRefs(index, block, here, fullText, foreignRanges, inQuote) {
    const refs = [];
    if (index.appendices.size === 0 && !/別表|様式/.test(fullText)) return refs;
    const ownHead = index.appendixHeads.has(block);
    let prev = null;
    APPENDIX_REF_REGEX.lastIndex = 0;
    let m;
    while ((m = APPENDIX_REF_REGEX.exec(fullText)) !== null) {
      const start = m.index;
      let token = m[0];
      // 「別表２の項」「別表第１の２の項」の「２」は、別表の中の項の番号
      const rowNum = fullText.slice(start + token.length).match(/^の?[項部款]/) ? token.match(new RegExp(`(?:の|(?<=表))${N}$`)) : null;
      if (rowNum) token = token.slice(0, rowNum.index);
      let found = null;
      // 枝番まで読んで見つからなければ、枝番を外して引く（「別表第１の２」が別表第１の「２」のとき）
      for (let t = token; t; t = /の[^の]+$/.test(t) && /^別表|^[付附]表/.test(t) ? t.replace(/の[^の]+$/, '') : '') {
        const name = parseAppendixName(t);
        const hit = name && name.name === t ? index.appendices.get(`x/${name.kind}/${name.key}`) : null;
        if (hit) {
          found = hit;
          token = t;
          break;
        }
      }
      const end = start + token.length;
      APPENDIX_REF_REGEX.lastIndex = Math.max(end, start + 1);
      const name = parseAppendixName(token);
      const before = fullText.slice(Math.max(0, start - 120), start);
      const gap = prev ? stripParens(fullText.slice(prev.end, start)) : null;
      const chainedForeign = !!prev && prev.foreign && /^(?:及び|並びに|又は|若しくは|および|ならびに|または|もしくは|から|まで|[、，・\s　])*$/.test(gap);
      const foreign = chainedForeign || isForeignAppendix(before, start, fullText, foreignRanges);
      // 改正附則の中の「別表第１」は、その改正条例の別表のことがある
      const inAmending = !!(here && here.article && /^s(?!1$)/.test(here.article.realm)) &&
        !/改正後の$/.test(before) && !selfNameBefore(before.replace(/の$/, ''));
      const isOwnHead = ownHead && !/[^\s　（(a-z_]/.test(fullText.slice(0, start));
      const usable = found && !found.ambiguous && !foreign && !inAmending && !isOwnHead && !inQuote(start);
      const ref = {
        start, end, token, foreign, kind: name ? name.kind : '',
        result: usable ? { targets: [{ appendix: found }], label: found.label, article: null, para: null, item: null } : null
      };
      refs.push(ref);
      prev = ref;
    }
    return refs;
  }

  /** 別表・様式の名前の直前から、ほかの法令・例規の別表・様式か（「規則様式第３号」「法第５条の別表第１」）を見る */
  function isForeignAppendix(before, start, fullText, foreignRanges) {
    const mark = foreignRanges.filter(r => r.end <= start).pop();
    const refTail = new RegExp(`(?:第${N}[条項号]${BR})+$`);
    const trim = (s) => s.replace(/の$/, '').replace(refTail, '').replace(/[（(][^（）()]*[）)][\s　]*$/, '').replace(refTail, '');
    if (mark && trim(fullText.slice(mark.end, start)) === '') return true;
    const head = trim(before);
    if (selfNameBefore(before) || selfNameBefore(head)) return false;
    if (THIS_REIKI_BEFORE_REGEX.test(before) || THIS_REIKI_BEFORE_REGEX.test(head)) return false;
    return /[法令則例程律綱領]$/.test(head) || /同$/.test(before) || OLD_VERSION_BEFORE_REGEX.test(before) ||
      LAW_NUM_PAREN_BEFORE_REGEX.test(before);
  }

  /** 解決結果を data 属性に持たせる文字列にする（'m/5|2|' のような 条ID|項|号 の並び）。 */
  function encodeTargets(result) {
    return result.targets.map(t => t.appendix ? t.appendix.id : [t.article.id, t.para && !t.whole ? t.para.num : '', t.item ? t.item.key : ''].join('|')).join(',');
  }

  function decodeTargets(str) {
    const index = ext.localRefState.index;
    if (!index || !str) return [];
    return str.split(',').map(part => {
      const [id, paraNum, itemKey] = part.split('|');
      const appendix = index.appendices.get(id);
      if (appendix) return { article: null, para: null, item: null, appendix };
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

  /** 参照先の単位（条・項・号、別表・様式）の行 */
  function unitRows(t) {
    if (t.appendix) return t.appendix.rows;
    return t.item ? t.item.rows : (t.para ? t.para.rows : t.article.rows);
  }

  /** 別表・様式の吹き出しに写す上限（行の要素の数と、1つの表の行の数）。残りは「ジャンプ」で読む */
  const APPENDIX_ROW_LIMIT = 40;
  const APPENDIX_TABLE_ROW_LIMIT = 40;

  /**
   * 別表・様式の中身を吹き出しに写す。様式は画像で入っていることが多く、画像はこのページで読み込み済みのものを使う。
   * @param {HTMLElement} body
   * @param {Object} appendix
   */
  function appendAppendixBody(body, appendix) {
    const seen = new Set();
    let count = 0;
    let truncated = false;
    let fileHref = '';
    appendix.rows.forEach(row => {
      const link = row.el.querySelector('a[href*="/resource/"]');
      if (!fileHref && link) fileHref = link.getAttribute('href');
      // 見出しは吹き出しの頭に出している
      if (row.note || (row.head && !row.box)) return;
      const el = row.el.closest('table') || row.el;
      if (seen.has(el)) return;
      seen.add(el);
      if (++count > APPENDIX_ROW_LIMIT) {
        truncated = true;
        return;
      }
      const clone = el.cloneNode(true);
      if (row.box && clone.firstChild && clone.firstChild.nodeType === 3) clone.firstChild.remove();
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      // 画像の寸法を先に決めておく（写した画像は描かれるまで高さが0で、吹き出しの置き場所がずれる）
      const images = Array.from(el.querySelectorAll('img'));
      Array.from(clone.querySelectorAll('img')).forEach((img, i) => {
        const source = images[i];
        if (source && source.naturalWidth) {
          img.width = source.naturalWidth;
          img.height = source.naturalHeight;
        }
      });
      const tables = clone.matches('table') ? [clone] : Array.from(clone.querySelectorAll('table'));
      tables.forEach(table => {
        Array.from(table.querySelectorAll('tr')).slice(APPENDIX_TABLE_ROW_LIMIT).forEach(tr => {
          tr.remove();
          truncated = true;
        });
      });
      if (!clone.textContent.trim() && !clone.querySelector('img') && !clone.matches('img')) return;
      body.appendChild(clone);
    });

    const addNote = (text) => {
      const note = document.createElement('p');
      note.className = 'egov-ext-local-ref-note';
      note.textContent = text;
      body.appendChild(note);
      return note;
    };
    if (truncated) addNote('長いので途中まで出しています。続きは「ジャンプ」で移動して読めます。');
    if (!body.firstChild && !fileHref) addNote('本文には見出しだけが載っています。');
    if (fileHref) {
      const a = document.createElement('a');
      a.href = fileHref;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `${appendix.kind === '様式' ? '様式' : '別表等'}のファイルを開く`;
      addNote('').appendChild(a);
    }
  }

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
      if (t.appendix) {
        appendAppendixBody(body, t.appendix);
        return;
      }
      unitRows(t).forEach(row => {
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
    const rowsOf = (t) => unitRows(t).filter(r => !r.note);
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
    let caption = '';
    if (first.appendix) caption = first.appendix.caption;
    else if (targets.length === 1 && first.article.caption && !first.para) caption = ' ' + first.article.caption;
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
      return unitRows(t).some(r => r.el === targetEl || r.el.contains(targetEl) || targetEl.contains(r.el) || box(r.el) === targetBox);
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
    ext.localRefState.index = target ? readStructure(target) : null;
    return ext.localRefState.index;
  };

  /**
   * 本文の器を構造索引に読む。「第N条」の条が1つも無い例規（告示・要綱等）は「第１　…」の行を条とする。
   * @param {HTMLElement} target
   */
  function readStructure(target) {
    const lines = ext.collectLeafBlocks(target, { excludedSelector: UI_EXCLUDE });
    const options = { looseHeads: !target.querySelector(ext.LAW_LINE_SELECTOR) };
    const index = buildIndex(lines, options);
    if ((index.realms.get('m') || []).length > 0) return index;
    return buildBareIndex(lines, options) || index;
  }

  /** 要素が別表・様式の見出しなら、その別表・様式（逆引きの印の名前に使う） */
  ext.appendixOf = function(el) {
    const index = ext.localRefState.index;
    return (index && index.appendixHeads.get(el)) || null;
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
