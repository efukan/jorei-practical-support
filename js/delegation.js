/**
 * delegation.js
 *
 * 委任先の規則。条例の「規則で定める」「教育委員会規則で定めるところにより」に印を付け、押すと、
 * その委任を受けている規則の条（「条例第５条第２項の規則で定める事項は、…」）を吹き出しに出す。
 *
 * 考え方:
 *  1. 条例側: 委任文言ごとに、条・項・号（細分）の位置と「受けの語」を集める。受けの語は、規則がその委任を
 *     受けるときに主語に立てそうな語（「規則で定める工作物」の工作物、「…であって規則で定めるもの」の◯◯、
 *     「（以下「出資団体等」という。）」の出資団体等、「…の様式は、規則で定める。」の様式）
 *  2. 規則側: 条例への参照（「条例第５条第２項」）の後ろの字句で受け方を分ける（名指しの受け・語で受ける形・
 *     規則の根拠・手続・単に引いているだけ）
 *  3. 位置が合う参照を、受け方と受けの語の合い方で段に分け、いちばん上の段の規則の条を出す。
 *     名指しで受けていないものは「推定」、引いているだけのものは委任先にしない
 *
 * 通信は押したときだけ（条例DBは大学の研究プロジェクトのサーバー）。1回目に押したとき、同一オリジンの Solr に
 * 「この条例の題名を本文に含む規則」の一覧（本文なし）と、選んだ規則の本文を1回ずつ問い合わせ、
 * ページを開いている間は覚えておく。印を付けるだけなら通信しない。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  'use strict';

  const MARK_CLASS = 'egov-ext-deleg';
  const POPUP_CLASS = 'egov-ext-popup egov-ext-popup--deleg';
  const NUM = '[0-9０-９〇一二三四五六七八九十百千]+';

  /**
   * 国の委員会（「国家公安委員会規則」は国の命令で、条例の委任先ではない）
   */
  const NATIONAL_COMMITTEES = /(?:国家公安|公正取引|中央労働|原子力規制|個人情報保護|運輸安全|公害等調整|中央選挙管理)委員会$/;

  /** 委任文言。「規則で定める」「規則で別に定める」「規則の定める（ところにより）」 */
  const DELEG_RE = /規則(?:で(?:別に)?|の)定める/g;

  /** 規則を受け手とする委任の語（規則側の「…の規則で定める」「…の教育委員会規則で定める」） */
  const RULE_WORD = '((?:[一-鿿々]{0,12}委員会)?規則)';

  /** 規則の候補の一覧の件数（題名だけ。本文は取らない） */
  const CANDIDATE_ROWS = 40;
  /** 「ほかの規則も探す」1回で本文を取る規則の数 */
  const MORE_LIMIT = 5;

  ext.delegationState = {
    lawId: null,
    candidates: null,    // 規則の候補（{ id, title, rank, loaded }。loaded は本文を取ったか）
    status: 'idle',      // 'idle' | 'loading' | 'loaded' | 'notfound' | 'error'
    promise: null,
    rules: [],           // 読んだ規則（parseRule の結果）
    mounted: false,
    listenerAttached: false
  };

  /* ------------------------------------------------------------------ */
  /* 字の下ごしらえ                                                      */
  /* ------------------------------------------------------------------ */

  /** 半角の括弧を全角にそろえる（字の数は変えない。位置を取り違えないため） */
  function normalizeText(s) {
    return String(s || '').replace(/\(/g, '（').replace(/\)/g, '）');
  }

  /** 括弧書きを外す（入れ子は内側から） */
  function stripParens(s) {
    let prev;
    let out = normalizeText(s);
    do {
      prev = out;
      out = out.replace(/（[^（）]*）/g, '');
    } while (out !== prev);
    return out;
  }

  function parseNum(raw) {
    return ext._localRefInternals ? ext._localRefInternals.parseNum(raw) : parseInt(raw, 10);
  }

  function numKey(main, branches) {
    return ext._localRefInternals ? ext._localRefInternals.numKey(main, branches) : String(parseNum(main));
  }

  /* ------------------------------------------------------------------ */
  /* 条例側: 委任文言                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * 行のテキストから委任文言の位置を返す（印を付ける範囲）。
   * 「規則」の前が漢字なら、委員会の名（「教育委員会規則」）のときだけ含める。
   * それ以外の漢字（「施行規則」「財務規則」「同規則」）は特定の規則の名で、委任ではない
   * @param {string} text
   * @returns {{start: number, end: number, word: string}[]}
   */
  function findPhrases(text) {
    const out = [];
    if (!text || text.indexOf('規則') === -1) return out;
    DELEG_RE.lastIndex = 0;
    let m;
    while ((m = DELEG_RE.exec(text)) !== null) {
      const before = text.slice(0, m.index);
      // 「その他規則で定める事項」の「他」は名前の字ではない
      const run = /その他$/.test(before) ? '' : (before.match(/[一-鿿々]+$/) || [''])[0];
      let start = m.index;
      if (run) {
        const committee = run.match(/[一-鿿々]{0,12}委員会$/);
        if (!committee || NATIONAL_COMMITTEES.test(committee[0])) continue;
        // 「札幌市教育委員会」の自治体名は印に入れない（委員会の名だけ）
        const name = committee[0].replace(/^.*?(?:都|道|府|県|市|区|町|村)(?=[一-鿿々]*委員会$)/, '');
        start = m.index - name.length;
      }
      out.push({ start, end: m.index + m[0].length, word: text.slice(start, m.index) + '規則' });
    }
    return out;
  }

  /** 語の後ろに付いて語の一部ではない字句（「規模未満」の未満、「建築物又は」の又） */
  const WORD_CUT_RE = /未満|以上|以下|以外|超|又|若|及|並/;
  /** 字句の末尾の、漢字・カタカナの続き */
  const WORD_TAIL_RE = /[一-鿿々ァ-ヶー]+$/;

  /**
   * 文言の後ろの語（「規則で定める工作物」の工作物、「規則で定めるもの」のもの）。
   * 「規則で定めるところにより」は語を委ねず、手続を委ねる形
   * @param {string} rest - 文言より後ろの字句
   * @returns {{word: string|null, procedure: boolean}}
   */
  function wordAfter(rest) {
    if (rest.startsWith('ところ')) return { word: null, procedure: true };
    if (rest.startsWith('もの')) return { word: 'もの', procedure: false };
    const run = (rest.match(/^[一-鿿々ァ-ヶー]+/) || [''])[0];
    const word = run.split(WORD_CUT_RE)[0].slice(0, 10);
    return { word: word || null, procedure: false };
  }

  /** 「◯◯であって規則で定めるもの」「◯◯として…」「◯◯のうち…」の◯◯ */
  function wordBeforeMono(before) {
    const trimmed = before.replace(/(?:であって|であつて|として|のうち|で|（)$/, '');
    if (trimmed === before) return null;
    const run = (trimmed.match(/[一-鿿々]+$/) || [''])[0];
    return run ? run.slice(-10) : null;
  }

  /** 文末で委ねる形（「…通知書の様式は、規則で定める。」）の主語の語 */
  function subjectWord(before) {
    const sentence = before.slice(before.lastIndexOf('。') + 1).replace(/[、，\s　]+$/, '');
    const tail = /については$/.test(sentence) ? 'については' : /は$/.test(sentence) ? 'は' : null;
    if (!tail) return null;
    const run = (sentence.slice(0, -tail.length).match(/[一-鿿々]+$/) || [''])[0];
    return run.length >= 2 ? run.slice(-8) : null;
  }

  /**
   * 文言の語を名前で呼び直す語。後ろの「（以下「出資団体等」という。）」、
   * または文言を包む括弧の前の語（「建築物等（…規則で定める工作物をいう。）」の建築物等）
   * @param {string} text
   * @param {number} start - 文言の頭
   * @param {number} wordEnd - 文言の後ろの語の終わり
   */
  function definedWordAround(text, start, wordEnd) {
    const after = text.slice(wordEnd);
    const named = after.match(/^（以下[^「」（）]{0,20}「([^」]{1,15})」という/);
    if (named) return named[1];
    // 語を定義する括弧（「…をいう。」「…に限る。」）の中の文言だけ
    if (!/^(?:をいう|に限る)/.test(after)) return null;
    let depth = 0;
    for (let i = start - 1; i >= 0; i--) {
      if (text[i] === '）') depth++;
      else if (text[i] === '（' && depth-- === 0) {
        const run = (text.slice(0, i).match(WORD_TAIL_RE) || [''])[0];
        return run ? run.slice(-12) : null;
      }
    }
    return null;
  }

  /**
   * 委任文言1つを、照合に使う形に読む
   * @param {string} rawText - 行のテキスト
   * @param {{start: number, end: number, word: string}} span - findPhrases の1件
   * @param {{art: string, para: number|null, item: string|null, sub?: string|null}} here - 文言のある位置
   * @returns {Object} { art, para, item, sub, word, terms, procedure, final, index, text }
   */
  function analyzePhrase(rawText, span, here) {
    const text = normalizeText(rawText);
    const before = text.slice(0, span.start);
    const rest = text.slice(span.end);
    const { word, procedure } = wordAfter(rest);
    const final = !word && !procedure && /^(?:ところによる)?(?:。|$)/.test(rest.trim());
    const terms = new Set();
    if (word) {
      terms.add(word);
      if (word === 'もの') {
        const w = wordBeforeMono(before);
        if (w) terms.add(w);
      }
      const d = definedWordAround(text, span.start, span.end + word.length);
      if (d) terms.add(d);
    }
    if (final) {
      const w = subjectWord(before);
      if (w) terms.add(w);
    }
    return {
      art: here.art,
      para: here.para,
      item: here.item,
      sub: here.sub || null,
      word: span.word,
      terms: [...terms],
      procedure,
      final,
      index: span.start,
      text
    };
  }

  /**
   * 文言の直前の、この条例の中の参照（「第５条第１項の規則で定める」「前項の規則で定める」）。
   * 文言そのものの委任先が見つからないとき、その参照先で探し直す
   * @param {string} before - 文言より前の行のテキスト
   * @param {Object} ctx - { art, para, item, prevArt, nextArt, prevItem }
   * @returns {{art: string, para: number|null, item: string|null}|null}
   */
  function trailingSelfRef(before, ctx) {
    const b = stripParens(before);
    const tail = '(?:の|に規定する)$';
    let m = new RegExp(`(?<![一-鿿々])第(${NUM})条((?:の${NUM})*)(?:第(${NUM})項)?(?:第(${NUM})号((?:の${NUM})*))?${tail}`).exec(b);
    if (m) {
      // 「条例第５条」「法第５条」等の他の法令・例規の参照は除く（直前が字）
      const art = numKey(m[1], m[2]);
      if (!art) return null;
      return { art, para: m[3] ? parseNum(m[3]) : null, item: m[4] ? numKey(m[4], m[5]) : null };
    }
    m = new RegExp(`(?<![一-鿿々])第(${NUM})項(?:第(${NUM})号((?:の${NUM})*))?${tail}`).exec(b);
    if (m) return { art: ctx.art, para: parseNum(m[1]), item: m[2] ? numKey(m[2], m[3]) : null };
    m = new RegExp(`(前|次|同)条(?:第(${NUM})項)?(?:第(${NUM})号((?:の${NUM})*))?${tail}`).exec(b);
    if (m) {
      const art = m[1] === '前' ? ctx.prevArt : m[1] === '次' ? ctx.nextArt : ctx.art;
      if (!art) return null;
      return { art, para: m[2] ? parseNum(m[2]) : null, item: m[3] ? numKey(m[3], m[4]) : null };
    }
    m = new RegExp(`(前|同)項(?:第(${NUM})号((?:の${NUM})*))?${tail}`).exec(b);
    if (m) {
      const para = m[1] === '前' ? (ctx.para || 1) - 1 : (ctx.para || 1);
      if (para < 1) return null;
      return { art: ctx.art, para, item: m[2] ? numKey(m[2], m[3]) : null };
    }
    // 同じ項の号（「（第１号の規則で定める変更を除く。）」）
    m = new RegExp(`(?<![一-鿿々])第(${NUM})号((?:の${NUM})*)${tail}`).exec(b);
    if (m) return { art: ctx.art, para: ctx.para, item: numKey(m[1], m[2]) };
    m = /(前|同)号(?:の|に規定する)$/.exec(b);
    if (m && ctx.item) {
      const item = m[1] === '前' ? ctx.prevItem : ctx.item;
      return item ? { art: ctx.art, para: ctx.para, item } : null;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* 規則側: 受け参照                                                     */
  /* ------------------------------------------------------------------ */

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * 規則の本文で、この条例を指す語（題名と、「以下「条例」という。」の略称）
   * @param {string} text - 規則の本文
   * @param {string} ordTitle - 条例の題名
   * @param {boolean} assumeShort - 題名が「◯◯条例施行規則」等で、略称の宣言が無くても「条例」をこの条例とみなす
   * @returns {string[]}
   */
  function findOrdinanceAliases(text, ordTitle, assumeShort) {
    const aliases = new Set([ordTitle]);
    const t = normalizeText(text);
    const re = new RegExp(`${escapeRe(ordTitle)}[\\s　]*（[^（）]*?以下(?:[^「」。（）]{0,30}?において)?(?:単に)?「([^」]{1,20})」と(?:いう|いい|称する)`, 'g');
    let m;
    while ((m = re.exec(t)) !== null) aliases.add(m[1]);
    if (assumeShort) aliases.add('条例');
    return [...aliases].sort((a, b) => b.length - a.length);
  }

  const TOKEN_RE = new RegExp(`^(?:第(${NUM})条((?:の${NUM})*))?(?:第(${NUM})項)?(?:第(${NUM})号((?:の${NUM})*))?`);
  const JOIN_RE = /^(?:まで)?(?:、|，|及び|並びに|又は|若しくは|から)(?=第)/;
  /** 号の細分（「第３号ア」）。後ろにカタカナが続くもの（「第３号アパート」）は語の一部 */
  const SUB_RE = /^([アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン])(?![ァ-ヶー])/;
  /** 細分の並びの続き（「第３号ア又はイ」のイ） */
  const SUB_JOIN_RE = /^(?:、|，|及び|並びに|又は|若しくは)([アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン])(?![ァ-ヶー])/;
  /** 参照の後ろに付く語（「第42条ただし書の規定により」） */
  const REF_SUFFIX_RE = /^(?:各号|ただし書|但書|本文|前段|後段|柱書)/;

  /**
   * 「第５条第１項及び第３項、第６条」の並びを鍵（条・項・号）にする
   * @param {string} text
   * @param {number} pos - 「第」の位置
   * @param {string} [aliasAlt] - 条例を指す語の選択肢（並びの途中で名を繰り返す「条例第５条及び条例第６条」）
   * @returns {{keys: Object[], end: number}}
   */
  function parseChain(text, pos, aliasAlt) {
    const keys = [];
    const join = aliasAlt
      ? new RegExp(`^(?:まで)?(?:、|，|及び|並びに|又は|若しくは|から)(?:${aliasAlt})?(?=第)`)
      : JOIN_RE;
    let at = pos;
    let prev = null;
    for (;;) {
      const m = TOKEN_RE.exec(text.slice(at));
      if (!m || !m[0]) break;
      let art = m[1] ? numKey(m[1], m[2]) : (prev ? prev.art : null);
      if (!art) break;
      const para = m[3] ? parseNum(m[3]) : (!m[1] && m[4] && prev ? prev.para : null);
      const item = m[4] ? numKey(m[4], m[5]) : null;
      at += m[0].length;
      const subM = item ? SUB_RE.exec(text.slice(at)) : null;
      if (subM) at += subM[0].length;
      prev = { art, para, item, sub: subM ? subM[1] : null };
      keys.push(prev);
      // 細分の並び（「第３号ア又はイ」）
      if (subM) {
        let more;
        while ((more = SUB_JOIN_RE.exec(text.slice(at))) !== null) {
          at += more[0].length;
          keys.push({ art, para, item, sub: more[1] });
        }
      }
      const tailM = REF_SUFFIX_RE.exec(text.slice(at));
      if (tailM) at += tailM[0].length;
      const j = join.exec(text.slice(at));
      if (!j) {
        if (text.startsWith('まで', at)) at += 2;
        break;
      }
      at += j[0].length;
    }
    return { keys, end: at };
  }

  /* 受け方（参照の後ろの字句）。上から順に見る */
  const AFTER_NAMED_RE = new RegExp(`^(?:の|に規定する)${RULE_WORD}で(?:別に)?定める`);
  const AFTER_APPLIED_RE = /^の規定は[^。]{0,100}(?:適用する|読み替える|例による)/;
  const AFTER_BASED_RE = /^の規定に基づ/;
  const AFTER_PROCEDURE_RE = /^の(?:規定に(?:より|よる|基づ)|(?:許可|認可|届出|承認|確認|申請|勧告|命令|通知|報告|請求|指定|公表|書面))/;
  const AFTER_TERM_RE = /^(?:の|に規定する)([一-鿿々ァ-ヶー]{1,12})(?:は|とは|については|のうち)/;
  /**
   * 文の頭の参照に続く文の主語（最初の「…は、」「…とは、」の前の語）。規則は委任の語を主語に立てて受けることが多い
   * （「条例第３条第２項に規定する申請にあたり申請書に添付しなければならない書類は、」の書類、
   * 「条例第６条第２項の協定で定める事項は、」の事項）
   */
  const SENTENCE_SUBJECT_RE = /^[^。]{0,80}?([一-鿿々ァ-ヶー]{1,12})(?:とは|は)、/;
  /** 行の頭の番号（「第10条　」「２　」「一　」）。語で受ける形が文の頭かを見るために外す */
  const ROW_HEAD_RE = /^(?:第[^\s　]{1,12}[\s　]+|[0-9０-９]+[\s　]+|[〇一二三四五六七八九十百]+[\s　]+)/;

  /**
   * 参照の受け方
   *  - named:     「条例第５条の規則で定める事項は」（名指しで受ける。term は事項）
   *  - term:      「条例第22条第１項の出資団体等は」（文の頭で語を受ける。term は出資団体等）
   *  - basis:     「この規則は、条例第13条第３項の規定に基づき」（規則の全体がその規定を受ける）
   *  - procedure: 「条例第５条第１項の規定による届出は」（手続を受ける）
   *  - applied:   「条例第８条の規定は、…に適用する」（委任ではない。数えない）
   *  - mention:   それ以外（引いているだけ）
   */
  function receiptKind(after, unitText, atSentenceHead, isCaption) {
    let m = AFTER_NAMED_RE.exec(after);
    if (m) return { kind: 'named', issuer: m[1], term: wordAfter(after.slice(m[0].length)).word };
    if (AFTER_APPLIED_RE.test(after)) return { kind: 'applied' };
    if (AFTER_BASED_RE.test(after) && /^この規則は/.test(unitText.replace(ROW_HEAD_RE, ''))) return { kind: 'basis' };
    if (AFTER_PROCEDURE_RE.test(after)) return { kind: 'procedure' };
    m = AFTER_TERM_RE.exec(after);
    if (m && m[1] !== '規定' && (atSentenceHead || isCaption)) return { kind: 'term', term: m[1] };
    return { kind: 'mention' };
  }

  /**
   * 規則の単位（条・項・号の行）から、この条例への参照と受け方を取り出す
   * @param {Object[]} units - { art, para, item, text, caption, rowEl, article }
   * @param {string[]} aliases - この条例を指す語
   * @returns {Object[]} { unit, keys, kind, issuer?, term?, subject?, lead }
   */
  function findReceipts(units, aliases) {
    const aliasAlt = aliases.map(escapeRe).join('|');
    const aliasRe = new RegExp(`(?<![一-鿿々ァ-ヶー])(?:${aliasAlt})(?=第${NUM}条)`, 'g');
    const out = [];
    units.forEach(u => {
      // d1-law 形式の本文はリンクの前後に半角の空白・改行が入る（「条例第18条第３項 に規定する」）。
      // 全角の空白（条番号の後ろの区切り）は残す
      const text = stripParens(u.text).replace(/[ \t\r\n\u00a0]+/g, '');
      aliasRe.lastIndex = 0;
      let m;
      while ((m = aliasRe.exec(text)) !== null) {
        const chain = parseChain(text, m.index + m[0].length, aliasAlt);
        if (!chain.keys.length) continue;
        aliasRe.lastIndex = chain.end;
        const before = text.slice(0, m.index);
        // 「条例第17条第４項において準用する条例第13条第１項」の後ろは、準用を通して引いているだけ
        if (/において(?:読み替えて)?準用する$/.test(before)) continue;
        const head = before.replace(ROW_HEAD_RE, '');
        const atHead = head === '' || head.endsWith('。');
        const after = text.slice(chain.end, chain.end + 120);
        const kind = receiptKind(after, text, atHead, !!u.caption);
        if (kind.kind === 'applied') continue;
        const r = Object.assign({ unit: u, keys: chain.keys, lead: (u.para || 1) === 1 && !u.item }, kind);
        if (atHead || u.caption) {
          const sm = SENTENCE_SUBJECT_RE.exec(after);
          if (sm && sm[1] !== '規定') r.subject = sm[1];
        }
        out.push(r);
      }
    });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 突き合わせ                                                           */
  /* ------------------------------------------------------------------ */

  /**
   * 参照の位置と文言の位置の合い方
   * @returns {'exact'|'near'|null} near は、項を書かない参照で文言が第２項以下にあるとき、
   *   号までの参照で文言が号の細分にあるとき
   */
  function positionFit(ref, at) {
    if (ref.art !== at.art) return null;
    const refPara = ref.para || 1;
    const atPara = at.para || 1;
    if (ref.item == null) {
      // 条・項の参照を、号の中の文言には当てない
      if (at.item != null) return null;
      if (refPara === atPara) return 'exact';
      return ref.para == null ? 'near' : null;
    }
    if (ref.item !== at.item || refPara !== atPara) return null;
    const refSub = ref.sub || null;
    const atSub = at.sub || null;
    if (refSub === atSub) return 'exact';
    return refSub ? null : 'near';
  }

  /**
   * 受けの語の合い方。2=同じ語、1=一方の語の末尾がもう一方（「期日」と「日」。和語の名詞は末尾が中心の語）、
   * または2字以上の語がもう一方に含まれる、0=合わない
   */
  function termFit(term, terms) {
    if (!term) return 0;
    if (terms.includes(term)) return 2;
    return terms.some(t => t !== 'もの' && term !== 'もの' &&
      (t.endsWith(term) || term.endsWith(t) || (Math.min(t.length, term.length) >= 2 && (t.includes(term) || term.includes(t))))) ? 1 : 0;
  }

  /** 委員会の名が両方にあって違えば、別の委任（教育委員会規則への委任を、市長の規則が受けることはない） */
  function sameIssuer(a, b) {
    const ca = (a || '').replace(/規則$/, '');
    const cb = (b || '').replace(/規則$/, '');
    return !ca || !cb || ca === cb || ca.endsWith(cb) || cb.endsWith(ca);
  }

  /**
   * 照合の段。4=確かな受け（名指しで語も合う・語で受ける・規則の根拠）、3=名指しだが語が合わない、
   * 2=手続の受け、1=引いているだけ（同じ行のほかの文言を名指しで受けているものも）
   * @returns {number} 0 は相手にしない
   */
  function tierOf(r, ph, siblings) {
    // 文の主語が文言の受けの語と同じなら、名指ししていなくても確かな受け（「…添付しなければならない書類は」）。
    // 委員会の規則を名指ししていて委員会が違うものは除く
    if (r.subject && termFit(r.subject, ph.terms) === 2 && (r.kind !== 'named' || sameIssuer(r.issuer, ph.word))) return 4;
    switch (r.kind) {
      case 'named':
        if (!sameIssuer(r.issuer, ph.word)) return 0;
        if (termFit(r.term, ph.terms)) return 4;
        // 「規則で定めるところにより、…その他規則で定める事項を」の事項は、同じ行のもう1つの文言の受け
        return siblings.some(s => termFit(r.term, s.terms) === 2) ? 1 : 3;
      case 'term':
        return termFit(r.term, ph.terms) === 2 ? 4 : 1;
      case 'basis':
        return 4;
      case 'procedure':
        return 2;
      default:
        return 1;
    }
  }

  /** 確かな委任先か（段が4で、位置もそのもの） */
  function isSure(m) {
    return m.tier === 4 && m.fit === 'exact';
  }

  /**
   * 委任文言1つを、読んだ規則の参照と突き合わせる
   * @param {Object} ph - analyzePhrase の結果
   * @param {Object[]} siblings - 同じ行のほかの委任文言
   * @param {Object[]} rules - 読んだ規則（{ id, title, receipts }）
   * @returns {{matches: Object[], chosen: Object|null, confidence: string, receivers: Object[]}}
   *   matches は規則の条ごと（{ rule, article, top, all }）。receivers は確かな委任先の条
   */
  function matchPhrase(ph, siblings, rules) {
    const at = { art: ph.art, para: ph.para, item: ph.item, sub: ph.sub };
    const found = [];
    rules.forEach(rule => {
      rule.receipts.forEach(r => {
        const fits = r.keys.map(k => positionFit(k, at)).filter(Boolean);
        if (!fits.length) return;
        const fit = fits.includes('exact') ? 'exact' : 'near';
        const tier = tierOf(r, ph, siblings);
        if (!tier) return;
        const tf = r.term ? termFit(r.term, ph.terms) : 0;
        const m = { rule, receipt: r, tier, fit, order: found.length };
        // 並べる順: 確か → 段 → 位置がそのもの → 語の合い方 → 条・項の頭の行 → 規則の中の順
        m.score = (isSure(m) ? 100000 : 0) + tier * 10000 + (fit === 'exact' ? 2000 : 1000) + tf * 100 + (r.lead ? 10 : 0);
        found.push(m);
      });
    });
    found.sort((a, b) => b.score - a.score || a.order - b.order);
    const byArticle = [];
    found.forEach(m => {
      const same = byArticle.find(x => x.rule === m.rule && x.article === m.receipt.unit.article);
      if (same) same.all.push(m);
      else byArticle.push({ rule: m.rule, article: m.receipt.unit.article, top: m, all: [m] });
    });
    const chosen = byArticle[0] || null;
    // 確かな委任先が2つ以上なら、どれも委任先として並べる。規則の根拠は、名指しで受ける条があればそちらに譲る
    const sure = byArticle.filter(a => isSure(a.top));
    const named = sure.filter(a => a.top.receipt.kind !== 'basis');
    return { matches: byArticle, chosen, confidence: chosen && isSure(chosen.top) ? 'high' : chosen ? 'medium' : 'none', receivers: named.length ? named : sure };
  }

  /**
   * 委任先を決める。確かな委任先が無ければ、文言の直前の参照（「第５条第１項の規則で定める」）の先で探し直す
   * @returns {{matches: Object[], chosen: Object|null, confidence: string, receivers: Object[], xref?: Object}}
   */
  function resolveDelegation(ph, siblings, rules, ctx) {
    const own = matchPhrase(ph, siblings, rules);
    if (own.confidence === 'high') return own;
    const ref = trailingSelfRef(ph.text.slice(0, ph.index), ctx);
    if (!ref || (ref.art === ph.art && ref.para === ph.para && ref.item === ph.item)) return own;
    const there = matchPhrase(Object.assign({}, ph, ref, { sub: null }), [], rules);
    return there.confidence === 'high' || (!own.chosen && there.chosen) ? Object.assign({}, there, { xref: ref }) : own;
  }

  /** 「この条例の施行に関し必要な事項は、規則で定める」（包括的な委任。規則の全体が受ける） */
  function isGeneralDelegation(ph) {
    return ph.final && /(?:この条例の施行に関し|この条例に定めるもののほか|この条例の実施に関し)/.test(ph.text.slice(0, ph.index));
  }

  /* ------------------------------------------------------------------ */
  /* 規則を読む                                                           */
  /* ------------------------------------------------------------------ */

  function cleanTitle(t) {
    return String(t || '').replace(/^[○●◎・※＊\s　]+/, '').trim();
  }

  function rowText(el) {
    return String(el.textContent || '').replace(/[\r\n\t]+/g, '').trim();
  }

  /**
   * Solr から取った規則の本文を、条・項・号の単位と受け参照に読む
   * @param {{id: string, title: string, content: string|string[]}} doc
   * @param {string} ordTitle - 条例の題名
   */
  function parseRule(doc, ordTitle) {
    const html = Array.isArray(doc.content) ? doc.content.join('') : (doc.content || '');
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    parsed.querySelectorAll('script, style, img, iframe, object, embed').forEach(el => el.remove());
    if (ext.compare && ext.compare.removeSiteWidgets) ext.compare.removeSiteWidgets(parsed.body);
    const lines = ext.collectLeafBlocks(parsed.body, { isPartialTarget: true });
    const index = ext._localRefInternals.buildIndex(lines);
    const title = cleanTitle(doc.title);
    const assumeShort = title.startsWith(ordTitle);
    const aliases = findOrdinanceAliases(parsed.body.textContent || '', ordTitle, assumeShort);
    const units = [];
    (index.realms.get('m') || []).forEach(article => {
      article.rows.forEach(row => {
        if (row.note) return;
        const info = index.lineInfo.get(row.el) || {};
        let text = rowText(row.el);
        // 見出し（「（条例第５条の規則で定める者）」）は括弧を外して条の頭の単位として読む
        if (row.caption) text = normalizeText(text).replace(/^（/, '').replace(/）$/, '');
        units.push({
          art: article.key,
          para: row.caption ? null : (info.para ? info.para.num : 1),
          item: row.caption ? null : (info.item ? info.item.key : null),
          text,
          caption: row.caption,
          rowEl: row.el,
          article
        });
      });
    });
    return { id: doc.id, title, index, aliases, receipts: findReceipts(units, aliases) };
  }

  /* ------------------------------------------------------------------ */
  /* 通信                                                                 */
  /* ------------------------------------------------------------------ */

  function currentLawId() {
    return ext.getLawIdFromUrl ? ext.getLawIdFromUrl(window.location.href) : null;
  }

  function stateForThisPage() {
    const st = ext.delegationState;
    const lawId = currentLawId();
    if (st.lawId !== lawId) {
      st.lawId = lawId;
      st.status = 'idle';
      st.promise = null;
      st.rules = [];
      st.candidates = null;
    }
    return st;
  }

  function ordinanceTitle() {
    const rs = ext.relatedReikiState;
    if (!rs) return '';
    if (!rs.thisReikiTitle && ext.refreshRelatedReikiContext) ext.refreshRelatedReikiContext(null);
    return cleanTitle(rs.thisReikiTitle);
  }

  async function solr(params) {
    const res = await ext.fetchWithRetry(`/api/reiki/select?wt=json&${params}`);
    if (ext.isTemporaryHttpStatus(res.status)) {
      const err = new Error(`条例Webアーカイブから応答を得られませんでした（${res.status}）`);
      err.egovTemporaryError = true;
      throw err;
    }
    if (!res.ok) return [];
    const data = await res.json();
    return (data && data.response && data.response.docs) || [];
  }

  /**
   * 規則の候補の並べ方。題名が「この条例の題名＋施行規則」がいちばん、題名がこの条例の題名で始まるものが次。
   * 委員会の規則への委任があれば、その委員会の名を含む題名も上げる
   */
  function rankCandidate(title, ordTitle, committees) {
    let rank = 0;
    if (title === `${ordTitle}施行規則` || title === `${ordTitle}施行細則`) rank = 3;
    else if (title.startsWith(ordTitle)) rank = 2;
    if (committees.some(c => title.includes(c))) rank += 1;
    return rank;
  }

  /** 規則が、この条例の施行のための規則であると本文で名乗っているか */
  function declaresParent(content, ordTitle) {
    const t = normalizeText(content.replace(/<[^>]+>/g, ''));
    return new RegExp(`${escapeRe(ordTitle)}[\\s　]*(?:（[^（）]*(?:（[^（）]*）[^（）]*)*）)?(?:の施行|第${NUM}条)`).test(t) ||
      new RegExp(`${escapeRe(ordTitle)}[\\s　]*（[^（）]*以下「条例」という`).test(t);
  }

  /** 規則の本文（content）を、候補の並びで取って読む。条例の施行のための規則と名乗らないものは捨てる */
  async function fetchRuleDocs(cands, ordTitle, trustTitle) {
    if (!cands.length) return [];
    const idQ = encodeURIComponent(`id:(${cands.map(d => `"${d.id}"`).join(' OR ')})`);
    const docs = await solr(`rows=${cands.length}&fl=id,title,content&q=${idQ}`);
    const byId = new Map(docs.map(d => [d.id, d]));
    cands.forEach(c => { c.loaded = true; });
    return cands
      .map(c => byId.get(c.id))
      .filter(d => d && d.content)
      .filter(d => (trustTitle && cleanTitle(d.title).startsWith(ordTitle)) || declaresParent(Array.isArray(d.content) ? d.content.join('') : d.content, ordTitle))
      .map(d => parseRule(d, ordTitle));
  }

  /**
   * この条例の委任を受ける規則を探して読む（ページごとに1回）。
   * 一覧（題名だけ）を1回、本文を1回。本文を取るのは題名で分かる規則（「◯◯条例施行規則」等）だけで、
   * 無ければ本文検索の上位3件から、この条例の施行のための規則と名乗るものを使う。
   * 残りの候補は覚えておき、委任先が見つからないときに読む（loadMoreRules）
   * @param {string[]} committees - 本文の委任文言にある委員会の名（「教育委員会」）
   */
  async function loadRules(committees) {
    const st = stateForThisPage();
    if (st.status === 'loaded' || st.status === 'notfound') return st;
    if (st.promise) return st.promise;
    const lawId = st.lawId;
    st.status = 'loading';
    st.promise = (async () => {
      try {
        const ordTitle = ordinanceTitle();
        const rs = ext.relatedReikiState || {};
        if (!rs.municipalityId && ext.refreshRelatedReikiContext) ext.refreshRelatedReikiContext(null);
        const muni = rs.municipalityId;
        if (!ordTitle || !muni) throw Object.assign(new Error('題名・自治体が分かりません'), { notFound: true });
        const quoted = ordTitle.replace(/[\\"]/g, '\\$&');
        const q = encodeURIComponent(`content:"${quoted}" AND type:規則`);
        const fqOf = (collection) => encodeURIComponent(`municipality_id:${muni}${collection ? ` AND collection:${collection}` : ''}`);
        let list = await solr(`rows=${CANDIDATE_ROWS}&fl=id,title&q=${q}&fq=${fqOf(rs.collection)}`);
        if (!list.length && rs.collection !== 'latest') list = await solr(`rows=${CANDIDATE_ROWS}&fl=id,title&q=${q}&fq=${fqOf('latest')}`);
        const seen = new Set();
        const ranked = list
          .map((d, i) => ({ id: d.id, title: cleanTitle(d.title), i, loaded: false }))
          .filter(d => d.title && d.title !== ordTitle && !seen.has(d.title) && seen.add(d.title))
          .map(d => Object.assign(d, { rank: rankCandidate(d.title, ordTitle, committees) }))
          .sort((a, b) => b.rank - a.rank || a.i - b.i);
        if (!ranked.length) throw Object.assign(new Error('規則が見つかりません'), { notFound: true });
        const strong = ranked.filter(d => d.rank >= 2);
        const rules = await fetchRuleDocs((strong.length ? strong : ranked).slice(0, 3), ordTitle, true);
        if (stateForThisPage() !== st || st.lawId !== lawId) return st;
        st.candidates = ranked;
        st.rules = rules;
        st.status = rules.length || ranked.some(c => !c.loaded) ? 'loaded' : 'notfound';
      } catch (err) {
        if (stateForThisPage() !== st || st.lawId !== lawId) return st;
        if (err.notFound) {
          st.status = 'notfound';
        } else {
          st.status = 'error';
          console.debug('egov-ext: 委任先の規則を取得できませんでした:', err);
        }
      } finally {
        st.promise = null;
      }
      return st;
    })();
    return st.promise;
  }

  /**
   * まだ読んでいない候補の規則を読む（押した委任文言の委任先が見つからなかったときだけ）
   * @param {Object[]} cands - st.candidates の一部
   * @returns {Promise<boolean>} 読めたか（通信に失敗したら false）
   */
  async function loadMoreRules(cands) {
    const st = stateForThisPage();
    const lawId = st.lawId;
    const todo = cands.filter(c => !c.loaded).slice(0, MORE_LIMIT);
    if (!todo.length) return true;
    try {
      const rules = await fetchRuleDocs(todo, ordinanceTitle(), false);
      if (stateForThisPage() !== st || st.lawId !== lawId) return false;
      st.rules = st.rules.concat(rules);
      return true;
    } catch (err) {
      todo.forEach(c => { c.loaded = false; });
      console.debug('egov-ext: 委任先の規則を取得できませんでした:', err);
      return false;
    }
  }

  /**
   * 押した委任文言の条の見出し（「（地域手当）」）を題名に含む、まだ読んでいない規則。
   * 給与条例のように、手当ごとに別の規則（「◯◯の地域手当に関する規則」）へ委任する例規がある
   */
  function captionCandidates(article) {
    const st = stateForThisPage();
    const cap = (article && article.caption ? article.caption : '').replace(/^[（(]|[）)]$/g, '').replace(/等$/, '');
    if (cap.length < 2 || !st.candidates) return [];
    return st.candidates.filter(c => !c.loaded && c.title.includes(cap));
  }

  /* ------------------------------------------------------------------ */
  /* 本文に印を付ける                                                      */
  /* ------------------------------------------------------------------ */

  const SKIP_SELECTOR = '.egov-ext-law-ref, .egov-ext-related-reiki, .egov-ext-local-ref, .egov-definition-word, .egov-ext-popup, .' + MARK_CLASS + ', a, script, style, textarea, select, button';

  /** この例規が条例か（規則・要綱の「規則で定める」は委任先を引けない） */
  function isOrdinancePage() {
    return /条例$/.test(ordinanceTitle());
  }

  function processBlock(block) {
    if (!block || !block.isConnected) return;
    if ((block.textContent || '').indexOf('規則') === -1) return;
    if (block.closest(SKIP_SELECTOR)) return;
    if (ext.isInReadingReplacementTable && ext.isInReadingReplacementTable(block)) return;
    const info = ext.structureInfoFor ? ext.structureInfoFor(block) : null;
    // 本則だけ。附則の「規則で定める日から施行する」は施行期日の規則で、条例の施行規則は受けない
    if (!info || !info.article || info.article.realm !== 'm') return;

    // 行のテキストノードを順にたどり、印を付けるノードには、その前の行の字句（最大20字）も添えて読む。
    // ノードだけで読むと、他の機能の印で「財務｜規則で定める」と分かれた特定の規則名に印を付けてしまう
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let lineText = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const value = node.nodeValue || '';
      const parent = node.parentElement;
      if (parent && parent.closest('.egov-ext-backref-btn')) continue;
      if (value.indexOf('規則') !== -1 && parent && !parent.closest(SKIP_SELECTOR)) {
        nodes.push({ node, before: lineText.slice(-20) });
      }
      lineText += value;
    }
    let saved = false;
    nodes.forEach(({ node, before }) => {
      const text = node.nodeValue;
      // 前の字句と続けて読み、このノードの中の範囲に切り詰める（委員会の名が前のノードにあれば、その分は印に入れない）
      // 「規則」の字はこのノードの中にあるものだけ（「規則」が前のリンク・印の中なら、そちらの例規名の一部）
      const spans = findPhrases(before + text)
        .filter(sp => sp.start + sp.word.length - 2 >= before.length)
        .map(sp => ({ start: Math.max(0, sp.start - before.length), end: sp.end - before.length, word: sp.word }));
      if (!spans.length) return;
      if (!saved) {
        ext.saveOriginalHTML(block);
        saved = true;
      }
      const frag = document.createDocumentFragment();
      let last = 0;
      spans.forEach(s => {
        if (s.start > last) frag.appendChild(document.createTextNode(text.slice(last, s.start)));
        const span = document.createElement('span');
        span.className = MARK_CLASS;
        span.setAttribute('role', 'button');
        span.setAttribute('aria-haspopup', 'dialog');
        span.setAttribute('aria-label', `${text.slice(s.start, s.end)}（委任先の規則の条を見る）`);
        span.dataset.egovDelegWord = s.word;
        span.textContent = text.slice(s.start, s.end);
        frag.appendChild(span);
        last = s.end;
      });
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  /**
   * 条例の本文の委任文言に印を付ける（通信しない）
   * @param {HTMLElement|null} [container=null]
   */
  ext.enableDelegation = function(container = null) {
    if (!ext.settings || ext.settings.delegation === false) return;
    stateForThisPage();
    setupListeners();
    if (!isOrdinancePage()) return;
    const target = container || (ext.getLawBody ? ext.getLawBody() : null);
    if (!target) return;
    const blocks = ext.collectLeafBlocks(target);
    ext.runTaskInChunks('delegation', blocks, processBlock);
    ext.delegationState.mounted = true;
  };

  /** 印を外し、吹き出しを閉じる */
  ext.disableDelegation = function() {
    if (ext.cancelTask) ext.cancelTask('delegation');
    hidePopup();
    document.querySelectorAll('.' + MARK_CLASS).forEach(el => {
      const parent = el.parentNode;
      if (!parent || (el.closest && el.closest('.egov-ext-popup'))) return;
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    });
    ext.delegationState.mounted = false;
  };

  /* ------------------------------------------------------------------ */
  /* 吹き出し                                                             */
  /* ------------------------------------------------------------------ */

  let popupEl = null;
  let activeMark = null;
  let pinned = false;
  let hoverIntent = null;

  function hidePopup() {
    activeMark = null;
    pinned = false;
    if (hoverIntent) hoverIntent.cancel();
    else if (popupEl) ext.hidePopup(popupEl);
  }

  /** 印のある行（構造索引の行）と、その行の中の文言より前のテキスト */
  function locate(mark) {
    const index = ext.localRefState && ext.localRefState.index;
    if (!index) return null;
    let row = mark.parentElement;
    while (row && !index.lineInfo.has(row)) row = row.parentElement;
    if (!row) return null;
    const info = index.lineInfo.get(row);
    if (!info || !info.article) return null;
    // 行の中で、印より前の字数を数える（Range は作らない。ルール「document.createRange を使わない」）
    let offset = 0;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (mark.contains(n)) break;
      // 行の中に紛れた参照元の印・吹き出しは数えない
      if (n.parentElement && n.parentElement.closest('.egov-ext-backref-btn')) continue;
      offset += n.nodeValue.length;
    }
    let text = '';
    const all = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (all.nextNode()) {
      const n = all.currentNode;
      if (n.parentElement && n.parentElement.closest('.egov-ext-backref-btn')) continue;
      text += n.nodeValue;
    }
    return { row, info, offset, text, index };
  }

  function contextOf(loc) {
    const { info, index } = loc;
    const list = index.realms.get(info.article.realm) || [];
    const pos = list.indexOf(info.article);
    const items = info.para ? info.para.items : [];
    const itemPos = info.item ? items.indexOf(info.item) : -1;
    return {
      art: info.article.key,
      para: info.para ? info.para.num : null,
      item: info.item ? info.item.key : null,
      prevArt: pos > 0 ? list[pos - 1].key : null,
      nextArt: pos >= 0 && pos + 1 < list.length ? list[pos + 1].key : null,
      prevItem: itemPos > 0 ? items[itemPos - 1].key : null
    };
  }

  /** 押した印の委任文言を読み、同じ行のほかの委任文言と一緒に返す */
  function phraseOf(mark) {
    const loc = locate(mark);
    if (!loc) return null;
    const ctx = contextOf(loc);
    // 号の細分の行（「ア　…」「（ア）…」）なら、その細分も位置に持つ
    const subM = ctx.item ? /^[\s　]*(?:[（(]([ア-ン])[）)]|([ア-ン])[\s　])/.exec(loc.text) : null;
    const here = { art: ctx.art, para: ctx.para, item: ctx.item, sub: subM ? (subM[1] || subM[2]) : null };
    const spans = findPhrases(normalizeText(loc.text));
    const all = spans.map(s => analyzePhrase(loc.text, s, here));
    const ph = all.find(p => p.index === loc.offset) || all.find(p => Math.abs(p.index - loc.offset) <= 12);
    if (!ph) return null;
    return { ph, siblings: all.filter(p => p !== ph), ctx, loc };
  }

  /** 鍵（'5-2'）を「第５条の２」の形にする */
  function keyText(key, unit) {
    const parts = String(key).split('-').map(n => ext.toFullWidthArabic(n));
    return `第${parts[0]}${unit}` + parts.slice(1).map(b => `の${b}`).join('');
  }

  function refLabel(r) {
    return keyText(r.art, '条') + (r.para ? keyText(String(r.para), '項') : '') + (r.item ? keyText(r.item, '号') : '');
  }

  function header(badgeText, titleText) {
    const head = document.createElement('div');
    head.className = 'egov-ext-related-reiki-header egov-ext-deleg-header';
    const badge = document.createElement('span');
    badge.className = 'egov-ext-deleg-badge';
    badge.textContent = badgeText;
    head.appendChild(badge);
    const title = document.createElement('span');
    title.className = 'egov-ext-related-reiki-title';
    title.textContent = titleText;
    head.appendChild(title);
    return head;
  }

  function footerLink(href, text) {
    const footer = document.createElement('div');
    footer.className = 'egov-ext-related-reiki-footer';
    const a = document.createElement('a');
    a.className = 'egov-ext-related-reiki-link-btn egov-ext-deleg-link';
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
    footer.appendChild(a);
    return footer;
  }

  function message(text) {
    const p = document.createElement('div');
    p.className = 'egov-ext-related-reiki-body egov-ext-related-reiki-not-found';
    p.textContent = text;
    return p;
  }

  /**
   * 条の見出し。改正経過の注記（「(平21規則37・旧第19条繰下)」）が見出しの位置にあるときは出さない
   * @returns {string} 頭に空白を付けた見出し、または空
   */
  function captionOf(article) {
    const c = article.caption || '';
    if (!c || /(?:明|大|昭|平|令)[0-9０-９元]+|繰[上下]|追加|改正|削除/.test(c)) return '';
    return ' ' + c;
  }

  /** 規則の条の行を写す（受けの行に印） */
  function articleBody(article, targetRows) {
    const body = document.createElement('div');
    body.className = 'egov-ext-related-reiki-body egov-ext-deleg-body';
    const seen = new Set();
    article.rows.forEach(row => {
      if (row.note || row.caption) return;
      const src = row.el.closest('table') || row.el;
      if (seen.has(src)) return;
      seen.add(src);
      const clone = document.importNode(src, true);
      clone.removeAttribute('id');
      clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
      // 本文の HTML に付いていることのあるイベントの属性（onclick 等）は写さない
      [clone, ...clone.querySelectorAll('*')].forEach(n => {
        Array.from(n.attributes).forEach(a => { if (/^on/i.test(a.name)) n.removeAttribute(a.name); });
      });
      // 規則の中のページ内リンク（「条例第２条第２号」→ 規則のページの #l000…）は、このページでは別の行へ飛ぶので字にする
      clone.querySelectorAll('a[href^="#"], a:not([href])').forEach(a => a.replaceWith(document.createTextNode(a.textContent)));
      if (targetRows.has(row.el)) clone.classList.add('egov-ext-deleg-target');
      body.appendChild(clone);
    });
    return body;
  }

  /** 札の中身（委任先の条を1つ出す。ほかの候補は下に並べて切り替えられる） */
  function buildResult(mark, resolved, ph, choiceIndex) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    const choice = resolved.matches[choiceIndex] || resolved.chosen;
    const rule = choice.rule;
    const article = choice.article;
    const label = `${rule.title}　${article.label}${captionOf(article)}`;
    const head = header('委任先の規則', label);
    const isTop = choice === resolved.chosen;
    const sure = isSure(choice.top);
    if (!sure) {
      const chip = document.createElement('span');
      chip.className = 'egov-ext-deleg-guess';
      chip.textContent = '推定';
      // 吹き出しの中には説明の札（ext.setHint）を付けない（ルール16の4）。ブラウザ標準の title にする
      chip.title = '規則のこの条は、この規定を名指しで受けていません（「条例第◯条の規則で定める…」の形でない）。条・項・号が合う条を出しています。';
      head.appendChild(chip);
    }
    wrap.appendChild(head);
    // 確かな委任先が2つ以上: 見出しのすぐ下に並べ、どれも委任先であることを示す
    const receivers = resolved.receivers || [];
    const multiRule = new Set(resolved.matches.map(m => m.rule)).size > 1;
    const chipFor = (m, cls) => {
      const i = resolved.matches.indexOf(m);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = cls + (i === choiceIndex ? ' is-current' : '');
      btn.textContent = multiRule ? `${m.rule.title} ${m.article.label}` : m.article.label;
      btn.setAttribute('aria-pressed', i === choiceIndex ? 'true' : 'false');
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        render(mark, buildResult(mark, resolved, ph, i));
      });
      return btn;
    };
    if (receivers.length >= 2) {
      const box = document.createElement('div');
      box.className = 'egov-ext-deleg-receivers';
      const cap = document.createElement('span');
      cap.className = 'egov-ext-deleg-receivers-label';
      cap.textContent = `この委任を受けている条が${receivers.length}つあります`;
      box.appendChild(cap);
      receivers.forEach(m => box.appendChild(chipFor(m, 'egov-ext-deleg-choice egov-ext-deleg-receiver')));
      wrap.appendChild(box);
    }
    if (resolved.xref && isTop) {
      const note = document.createElement('div');
      note.className = 'egov-ext-deleg-note';
      note.textContent = `この文言が指す${refLabel(resolved.xref)}の委任を受けている条です。`;
      wrap.appendChild(note);
    }
    if (choice.top.receipt.kind === 'basis') {
      const note = document.createElement('div');
      note.className = 'egov-ext-deleg-note';
      note.textContent = `「${rule.title}」は、この規定に基づいて定められた規則です（規則の全体が委任を受けています）。`;
      wrap.appendChild(note);
    }
    // 印を付けるのは、いちばん点の高い受けの行だけ（同じ条の手続の項などは印を付けない）
    const targetRows = new Set(choice.all.filter(m => m.score === choice.top.score).map(m => m.receipt.unit.rowEl));
    wrap.appendChild(articleBody(article, targetRows));

    // 確かな委任先として上に並べたもの以外（推定・手続の条など）は「ほかの候補」に
    const rest = resolved.matches.filter(m => receivers.length < 2 || !receivers.includes(m)).slice(0, 6);
    if (resolved.matches.length > 1 && rest.length) {
      const others = document.createElement('div');
      others.className = 'egov-ext-deleg-others';
      const cap = document.createElement('span');
      cap.className = 'egov-ext-deleg-others-label';
      cap.textContent = receivers.length >= 2 ? 'ほかの候補（推定）' : 'ほかの候補';
      others.appendChild(cap);
      rest.forEach(m => others.appendChild(chipFor(m, 'egov-ext-deleg-choice')));
      wrap.appendChild(others);
    }
    if (!sure) appendMoreButton(wrap, mark);
    wrap.appendChild(footerLink(`/reiki/${encodeURIComponent(rule.id)}`, `「${rule.title}」の全文を開く（別タブ） ↗`));
    return wrap;
  }

  /**
   * まだ読んでいない候補の規則があれば、「ほかの規則も探す」ボタンを足す（押したときだけ読む）
   * @param {HTMLElement} wrap
   * @param {HTMLElement} mark
   */
  function appendMoreButton(wrap, mark) {
    const st = stateForThisPage();
    const rest = (st.candidates || []).filter(c => !c.loaded);
    if (!rest.length) return;
    const box = document.createElement('div');
    box.className = 'egov-ext-deleg-more';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'egov-ext-deleg-more-btn';
    btn.textContent = `ほかの規則も探す（あと${rest.length}件）`;
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      render(mark, buildLoading());
      const ok = await loadMoreRules(rest);
      if (activeMark !== mark) return;
      render(mark, ok ? buildFor(mark) : buildError());
    });
    box.appendChild(btn);
    const note = document.createElement('span');
    note.className = 'egov-ext-deleg-more-note';
    note.textContent = `この条例を引いている規則を、${Math.min(MORE_LIMIT, rest.length)}件ずつ読み込みます。`;
    box.appendChild(note);
    wrap.appendChild(box);
  }

  /** 包括的な委任（「この条例の施行に関し必要な事項は、規則で定める」）は規則の全体が受ける。規則の第１条（趣旨）を出す */
  function buildGeneral(rule) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    const first = (rule.index.realms.get('m') || [])[0];
    wrap.appendChild(header('委任先の規則', rule.title));
    const note = document.createElement('div');
    note.className = 'egov-ext-deleg-note';
    note.textContent = 'この条例の施行に必要な事項の全体を委ねる規定です。規則の全体がこの委任を受けています。';
    wrap.appendChild(note);
    if (first) wrap.appendChild(articleBody(first, new Set()));
    wrap.appendChild(footerLink(`/reiki/${encodeURIComponent(rule.id)}`, `「${rule.title}」の全文を開く（別タブ） ↗`));
    return wrap;
  }

  /**
   * @param {Object[]} rules - 読んだ規則
   * @param {HTMLElement} mark
   * @param {Object|null} [weak] - この条を引いているだけの規則の条（resolveDelegation の結果）
   * @param {Object} [ph]
   */
  function buildNotMatched(rules, mark, weak, ph) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    wrap.appendChild(header('委任先の規則', rules.map(r => r.title).join('・') || ordinanceTitle()));
    wrap.appendChild(message(rules.length
      ? `読み込んだ規則の中に、この「${mark.textContent}」を受ける条を見つけられませんでした。`
      : `この条例の施行のための規則を見つけられませんでした。`));
    if (weak && weak.matches.length) {
      const others = document.createElement('div');
      others.className = 'egov-ext-deleg-others';
      const cap = document.createElement('span');
      cap.className = 'egov-ext-deleg-others-label';
      cap.textContent = 'この条を引いている規則の条';
      others.appendChild(cap);
      const multiRule = new Set(weak.matches.map(m => m.rule)).size > 1;
      weak.matches.slice(0, 6).forEach((m, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'egov-ext-deleg-choice';
        btn.textContent = multiRule ? `${m.rule.title} ${m.article.label}` : m.article.label;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          render(mark, buildResult(mark, weak, ph, i));
        });
        others.appendChild(btn);
      });
      wrap.appendChild(others);
    }
    appendMoreButton(wrap, mark);
    rules.slice(0, 2).forEach(r => wrap.appendChild(footerLink(`/reiki/${encodeURIComponent(r.id)}`, `「${r.title}」の全文を開く（別タブ） ↗`)));
    return wrap;
  }

  function buildNotFound(ordTitle) {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    wrap.appendChild(header('委任先の規則', ordTitle));
    wrap.appendChild(message('条例Webアーカイブに、この条例の委任を受ける規則が見つかりませんでした（規則が収録されていない、または告示・要綱で定めている場合があります）。'));
    const muni = ext.relatedReikiState && ext.relatedReikiState.municipalityId;
    const kw = `${ordTitle}施行規則`;
    wrap.appendChild(footerLink(muni ? `/?keyword=${encodeURIComponent(kw)}&municipality_id=${muni}` : `/?keyword=${encodeURIComponent(kw)}`, `条例Webアーカイブで「${kw}」を検索 ↗`));
    return wrap;
  }

  function buildLoading() {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    wrap.appendChild(header('委任先の規則', ordinanceTitle()));
    const body = document.createElement('div');
    body.className = 'egov-ext-related-reiki-body egov-ext-related-reiki-loading';
    body.innerHTML = '<span class="egov-ext-spinner"></span> 条例Webアーカイブから規則を読み込み中…';
    wrap.appendChild(body);
    return wrap;
  }

  function buildError() {
    const wrap = document.createElement('div');
    wrap.className = 'egov-ext-deleg-preview';
    wrap.appendChild(header('委任先の規則', ordinanceTitle()));
    wrap.appendChild(message('通信に失敗しました。少し待ってから、もう一度押してください。'));
    return wrap;
  }

  function render(mark, content) {
    popupEl = ext.ensurePopupEl(popupEl, POPUP_CLASS);
    ext.delegationTooltipEl = popupEl;
    const scroll = ext.setPopupContent(popupEl, content);
    ext.positionPopup(popupEl, mark);
    ext.showPopup(popupEl);
    // 長い条では、受けの行が見える所まで送る
    const target = scroll.querySelector('.egov-ext-deleg-target');
    const head = scroll.querySelector('.egov-ext-deleg-header');
    if (target) {
      const offset = target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - (head ? head.offsetHeight : 0) - 8;
      if (offset > 0) scroll.scrollTop += offset;
    }
  }

  /** 読み込んだ規則で、印の委任先の吹き出しの中身を作る */
  function buildFor(mark) {
    const st = stateForThisPage();
    if (st.status === 'notfound') return buildNotFound(ordinanceTitle());
    if (st.status === 'error') return buildError();
    const found = phraseOf(mark);
    if (!found) return buildNotMatched(st.rules, mark);
    const { ph, siblings, ctx } = found;
    const resolved = resolveDelegation(ph, siblings, st.rules, ctx);
    // 規則の条がこの条を引いているだけ（「条例第５条に規定する…」の単純参照）なら、委任先とは言えない。
    // 見つからない扱いにし、引いている条を候補として並べる
    const weak = resolved.chosen && resolved.chosen.top.tier <= 1;
    if (resolved.chosen && !weak && (resolved.confidence === 'high' || !isGeneralDelegation(ph))) return buildResult(mark, resolved, ph, 0);
    if (isGeneralDelegation(ph)) {
      const rule = st.rules.find(r => r.title.startsWith(ordinanceTitle())) || st.rules[0];
      if (rule) return buildGeneral(rule);
    }
    return buildNotMatched(st.rules, mark, weak ? resolved : null, ph);
  }

  /**
   * 印の吹き出しを出す（規則をまだ読んでいなければ、ここで1回だけ取りに行く）
   * @param {HTMLElement} mark
   * @param {boolean} pin - 押して開いた（外を押す・Esc まで閉じない）
   */
  async function open(mark, pin) {
    if (!mark || !mark.isConnected || !isEnabled()) return;
    activeMark = mark;
    if (pin) pinned = true;
    const st = stateForThisPage();
    if (st.status === 'idle' || st.status === 'error' || st.status === 'loading') {
      if (st.status !== 'loading' && !pin) return;
      render(mark, buildLoading());
      const committees = [...new Set([...document.querySelectorAll('.' + MARK_CLASS)]
        .map(m => (m.dataset.egovDelegWord || '').replace(/規則$/, ''))
        .filter(Boolean))];
      await loadRules(committees);
      if (activeMark !== mark) return;
    }
    // 委任先が見つからなければ、条の見出し（「（地域手当）」）を題名に含む規則も読む（押したときだけ）
    if (pin && stateForThisPage().status === 'loaded') {
      const found = phraseOf(mark);
      if (found && !isGeneralDelegation(found.ph)) {
        const resolved = resolveDelegation(found.ph, found.siblings, stateForThisPage().rules, found.ctx);
        const extra = resolved.confidence === 'high' ? [] : captionCandidates(found.loc.info.article);
        if (extra.length) {
          render(mark, buildLoading());
          await loadMoreRules(extra);
          if (activeMark !== mark) return;
        }
      }
    }
    render(mark, buildFor(mark));
  }

  function isEnabled() {
    return !!(ext.settings && ext.settings.global && ext.settings.delegation !== false);
  }

  function setupListeners() {
    const st = ext.delegationState;
    if (st.listenerAttached || typeof document === 'undefined') return;
    st.listenerAttached = true;
    hoverIntent = ext.createHoverIntent({
      getEl: () => popupEl,
      enterDelay: 250,
      leaveDelay: 200,
      onShow: (mark) => open(mark, false)
    });
    ext.delegationHoverIntent = hoverIntent;

    // 吹き出し・定義語一覧に写した本文の行の印は、本文の構造索引に無いので相手にしない
    const markOf = (e) => {
      const mark = e.target && e.target.closest ? e.target.closest('.' + MARK_CLASS) : null;
      return mark && !mark.closest('.egov-ext-popup, .egov-ext-definition-sidebar') ? mark : null;
    };
    const inPopup = (n) => !!(popupEl && n && (n === popupEl || popupEl.contains(n)));

    document.addEventListener('click', (e) => {
      const mark = markOf(e);
      if (mark) {
        if (!isEnabled()) return;
        e.preventDefault();
        e.stopPropagation();
        hoverIntent.hold();
        open(mark, true);
        return;
      }
      // 吹き出しの外を押したら閉じる
      if (popupEl && popupEl.classList.contains('visible') && !inPopup(e.target)) hidePopup();
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && popupEl && popupEl.classList.contains('visible')) {
        hidePopup();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && !e.isComposing) {
        const mark = markOf(e);
        if (!mark || !isEnabled()) return;
        e.preventDefault();
        hoverIntent.hold();
        open(mark, true);
      }
    });

    // 規則を読み込み済みなら、マウスを乗せるだけでも出す（通信しない）。読む前は押したときだけ
    document.addEventListener('mouseover', (e) => {
      const mark = markOf(e);
      if (mark) {
        if (!isEnabled() || (pinned && activeMark === mark)) return;
        if (stateForThisPage().status !== 'loaded' && stateForThisPage().status !== 'notfound') return;
        if (pinned) return;
        hoverIntent.enter(mark);
        return;
      }
      if (inPopup(e.target)) hoverIntent.hold();
    });
    document.addEventListener('mouseout', (e) => {
      if (!popupEl || pinned) return;
      const from = markOf(e) || (inPopup(e.target) ? popupEl : null);
      if (!from) return;
      const to = e.relatedTarget;
      if (to && (inPopup(to) || (to.closest && to.closest('.' + MARK_CLASS)))) return;
      hoverIntent.leave();
    });
  }

  // テスト用の公開
  ext._delegationInternals = {
    findPhrases,
    analyzePhrase,
    trailingSelfRef,
    findOrdinanceAliases,
    parseChain,
    findReceipts,
    positionFit,
    termFit,
    matchPhrase,
    resolveDelegation,
    isGeneralDelegation,
    parseRule,
    rankCandidate,
    declaresParent,
    loadRules,
    buildFor,
    open,
    stripParens
  };

})(window.egovExt);
