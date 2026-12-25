/**
 * compare_core.js
 *
 * 条文比較表の中身を作る処理（画面を持たない）。
 * 比較表の画面（compare.html / compare.js）と、検索結果・本文画面の入口（compare_entry.js）の両方から使う。
 *
 * 複数の自治体の例規を、条の見出し（「（目的）」「（市の責務）」）でそろえて1つの表にする。
 * 1. 本文を構造索引（local_ref.js の buildIndex）で条に分ける。
 * 2. 見出しを比べられる形にする（「市の責務」と「町の責務」、「市民等の役割」と「町民等の役割」を同じにする）。
 * 3. 基準の例規の条の並びを行にし、他の例規の条を、見出しが同じ行 → 見出し・条文が似ている行 → 前の条の次、の順に置く。
 * 4. 開いた行では、基準の例規と違う字に色を付ける（自治体名や「市」「町」の違いは数えない）。
 */

window.egovExt = window.egovExt || {};

(function(ext) {
  const compare = ext.compare = ext.compare || {};

  /** 一度に比べる例規の数の上限（条例DBへの問い合わせと表の幅を抑える） */
  compare.MAX_DOCS = 8;

  /** 見出しの似ている度合い・条文の似ている度合いが、この値以上なら同じ行に置く */
  compare.SIMILARITY_THRESHOLD = 0.5;

  /**
   * 見出しだけでこの値以上似ていれば、条文の書きぶりが違っても同じ行に置く
   * （「特定空家等又は管理不全空家等の認定」と「特定空家等及び管理不全空家等の認定」で約0.8。
   * 「市の責務」と「市民の責務」は約0.7で、別の行のまま）
   */
  compare.CAPTION_MATCH_THRESHOLD = 0.8;

  /** 条文の差分を取る字数の上限（字数の積）。これを超える条は色を付けない（計算が重くなるため） */
  const DIFF_CELL_LIMIT = 4000000;

  /* ------------------------------------------------------------------ */
  /* 題名・自治体名                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * 題名から頭の自治体名を外す（「萩市空家等対策の推進に関する条例」→「空家等対策の推進に関する条例」）。
   * 他の自治体の同じ題名の例規を探すときに使う。外せなければ題名のまま。
   * @param {string} title
   * @param {string[]} names - 自治体名の候補（「萩市」「山口県」）
   * @returns {string}
   */
  compare.stripMunicipality = function(title, names) {
    const t = String(title || '').replace(/^[○◯〇\s　]+/, '').trim();
    const sorted = (names || []).filter(Boolean).map(n => String(n).trim()).filter(Boolean).sort((a, b) => b.length - a.length);
    for (const name of sorted) {
      if (t.startsWith(name) && t.length - name.length >= 2) return t.slice(name.length);
    }
    return t;
  };

  /**
   * 条例DBの「広島県 三次市」のような所在の表示から、自治体名の候補を取る。
   * @param {string} place
   * @returns {string[]}
   */
  compare.namesFromPlace = function(place) {
    return String(place || '').split(/[\s　]+/).map(s => s.trim()).filter(Boolean);
  };

  /**
   * 比較表の画面の「例規を足す」の検索語を、条例Webアーカイブの Solr の問い合わせにする。
   * 空白で区切った語ごとに「題名・市区町村名・都道府県名のどれかに含む」とし、すべての語を満たすものを探す
   * （「空家等 萩市」）。最新の版だけにする（同じ例規の古い版が並ばないように）。
   * @param {string} text
   * @returns {{ q: string, fq: string }|null} 語が無ければ null
   */
  compare.buildSearchQuery = function(text) {
    const words = String(text || '').normalize('NFKC')
      .replace(/["\\]/g, ' ')
      .split(/\s+/).map(w => w.trim()).filter(Boolean).slice(0, 5);
    if (!words.length) return null;
    const q = words.map(w => `(title:"${w}" OR city:"${w}" OR prefecture:"${w}")`).join(' AND ');
    return { q, fq: 'collection:latest' };
  };

  /* ------------------------------------------------------------------ */
  /* 見出しの正規化                                                       */
  /* ------------------------------------------------------------------ */

  /** 自治体そのものを指す1字（「市の責務」の「市」）。都道府県は頭にあるときだけ */
  const SELF_CITY_REGEX = /(?<=^|の|と|、|，|・|及び|並びに)(市|町|村|区)(?=長|民|議会|の|が|は|等|及び|並びに|、|，|・|$)/g;
  const SELF_PREF_REGEX = /^(都|道|府|県)(?=民|議会|の|が|は|等|及び|並びに|、|，|・|$)/;

  /**
   * 見出しを比べるための鍵にする。括弧・空白を外し、全角・半角をそろえ、自治体を指す字を「自治体」にそろえ、
   * 末尾の「等」を外す（「立入調査」と「立入調査等」を同じにする）。
   * @param {string} caption - 「（市の責務）」
   * @returns {string}
   */
  compare.normalizeCaption = function(caption) {
    let s = String(caption || '').normalize('NFKC');
    s = s.replace(/[\s　]+/g, '');
    s = s.replace(/^[(（]/, '').replace(/[)）]$/, '');
    s = s.replace(/知事|市長|町長|村長|区長/g, '首長');
    s = s.replace(SELF_PREF_REGEX, '自治体');
    s = s.replace(SELF_CITY_REGEX, '自治体');
    s = s.replace(/(?:について|に関すること|等)$/, '');
    return s;
  };

  /* ------------------------------------------------------------------ */
  /* 似ている度合い（2字の組の一致率）                                     */
  /* ------------------------------------------------------------------ */

  function bigrams(text, limit) {
    const s = String(text || '').normalize('NFKC').replace(/[\s　、。，．,.「」（）()]/g, '').slice(0, limit || 600);
    const set = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.substr(i, 2);
      set.set(g, (set.get(g) || 0) + 1);
    }
    return { set, size: Math.max(0, s.length - 1) };
  }

  /**
   * 2つの文の似ている度合い（Dice 係数。0〜1）。
   * @param {string|Object} a - 文、または bigrams() の結果
   * @param {string|Object} b
   * @returns {number}
   */
  compare.similarity = function(a, b) {
    const A = typeof a === 'string' ? bigrams(a) : a;
    const B = typeof b === 'string' ? bigrams(b) : b;
    if (!A || !B || A.size === 0 || B.size === 0) return 0;
    let common = 0;
    A.set.forEach((n, g) => {
      const m = B.set.get(g);
      if (m) common += Math.min(n, m);
    });
    return (2 * common) / (A.size + B.size);
  };

  /* ------------------------------------------------------------------ */
  /* 本文を条に分ける                                                     */
  /* ------------------------------------------------------------------ */

  /** 行の文字列（前後の空白を除き、行の中の改行・タブを詰める） */
  function rowText(el) {
    return String(el.textContent || '').replace(/[\r\n\t]+/g, '').trim();
  }

  /**
   * 例規集のシステムの部品（d1-law 形式の条ごとの「改正注記　条沿革」の行。`span#dbase_tag_list_N` を含む div）を取り除く。
   * 条例DBの画面では見えないが、Solr の本文にはそのまま入っていて、条文に字が混ざる。
   * @param {Element} container
   */
  function removeSiteWidgets(container) {
    // 条の見出しの一覧（`<nav>` の「第1条　趣旨」）は条文ではない
    if (ext.SITE_NAV_SELECTOR) container.querySelectorAll(ext.SITE_NAV_SELECTOR).forEach(nav => nav.remove());
    container.querySelectorAll('span[id^="dbase_tag_list"]').forEach(span => {
      const holder = span.parentElement;
      if (holder && holder !== container && holder.tagName === 'DIV' && !/^[hl]/.test(holder.id || '')) holder.remove();
      else span.remove();
    });
  }

  // 委任先の規則（delegation.js）も、Solr から取った規則の本文を読む前に使う
  compare.removeSiteWidgets = removeSiteWidgets;

  /** 条の頭の「第５条」「第５条の２」と、その後ろの空白 */
  // 頭の条番号。「条」の字の無い条（告示・要綱等の「第１　…」）も外す
  const ARTICLE_LABEL_HEAD = /^(?:第[0-9０-９〇一二三四五六七八九十百千]+条?(?:の[0-9０-９〇一二三四五六七八九十百千]+)*)[\s　]*/;

  /**
   * 例規の本文を条の並びにする（本則の条だけ。附則・別表は含めない）。
   * 見出しが無い条は、例規の多くの条に見出しがあるなら前の条の見出しを引き継ぐ（共通見出し）。
   * そうでなければ見出しなしとして扱う。
   * @param {Element} container - 本文の器（DOMParser で読んだ文書の body でよい）
   * @returns {{ label: string, key: string, caption: string, captionKey: string, text: string, body: string }[]}
   */
  compare.readArticles = function(container) {
    if (!container || !ext._localRefInternals || !ext.collectLeafBlocks) return [];
    removeSiteWidgets(container);
    const lines = ext.collectLeafBlocks(container, { isPartialTarget: true });
    let index = ext._localRefInternals.buildIndex(lines);
    // 「第N条」の条が1つも無い例規（告示・要綱等で「第１　この告示は、…」と書くもの）は、
    // 「第１」の行を条として読み直す（2026-12-07、一関市の認定基準が全部「—」になっていた）
    if (!(index.realms.get('m') || []).length) {
      index = ext._localRefInternals.buildIndex(lines, { bareArticles: true });
    }
    const list = index.realms.get('m') || [];
    const captioned = list.filter(a => a.caption).length;
    const inheritCaptions = list.length > 0 && captioned / list.length >= 0.5;

    let lastCaption = '';
    return list.map(article => {
      let caption = article.caption || '';
      let inherited = false;
      if (!caption && inheritCaptions && lastCaption) {
        caption = lastCaption;
        inherited = true;
      }
      if (article.caption) lastCaption = article.caption;
      const texts = article.rows.filter(r => !r.caption && !r.note).map(r => rowText(r.el)).filter(Boolean);
      const text = texts.join('\n');
      return {
        label: article.label,
        key: article.key,
        caption,
        inheritedCaption: inherited,
        captionKey: caption ? compare.normalizeCaption(caption) : '',
        text,
        // 差分・似ている度合いに使う、頭の「第５条」を除いた条文
        body: text.replace(ARTICLE_LABEL_HEAD, '')
      };
    });
  };

  /* ------------------------------------------------------------------ */
  /* 条をそろえる                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * 1つの例規の条を「行の単位」にまとめる。同じ見出しが続く条（共通見出しの条）は1つの単位にする。
   * @param {Object[]} articles - readArticles() の結果
   * @returns {{ captionKey: string, caption: string, articles: Object[], grams: Object }[]}
   */
  function groupArticles(articles) {
    const groups = [];
    articles.forEach(a => {
      const last = groups[groups.length - 1];
      if (last && a.captionKey && last.captionKey === a.captionKey && a.inheritedCaption) {
        last.articles.push(a);
      } else {
        groups.push({ captionKey: a.captionKey, caption: a.caption, articles: [a] });
      }
    });
    groups.forEach(g => {
      g.grams = bigrams(g.articles.map(a => a.body).join(''));
      g.captionGrams = g.captionKey ? bigrams(g.captionKey) : null;
    });
    return groups;
  }

  /**
   * 複数の例規の条を、見出しでそろえた行にする。
   * @param {{ articles: Object[] }[]} docs - 例規の並び（表の列の順）
   * @param {number} [baseIndex=0] - 基準の例規（行の並びをこの例規の条の順にする）
   * @returns {{ caption: string, captionKey: string, cells: (Object[]|null)[] }[]} 行。cells[i] は docs[i] の条（無ければ null）
   */
  compare.alignArticles = function(docs, baseIndex = 0) {
    const n = docs.length;
    const rows = [];
    if (n === 0) return rows;
    const base = Math.min(Math.max(0, baseIndex), n - 1);
    const order = [base].concat(docs.map((_, i) => i).filter(i => i !== base));
    const groupsOf = docs.map(d => groupArticles(d.articles || []));

    const newRow = (g, docIdx) => {
      const row = { caption: g.caption, captionKey: g.captionKey, captionGrams: g.captionGrams, grams: g.grams, cells: new Array(n).fill(null) };
      row.cells[docIdx] = g.articles;
      return row;
    };

    order.forEach((docIdx, orderPos) => {
      const groups = groupsOf[docIdx];
      if (orderPos === 0) {
        groups.forEach(g => rows.push(newRow(g, docIdx)));
        return;
      }
      const placed = new Array(groups.length).fill(null); // 置いた行

      // 1. 見出しが同じ行。同じ見出しが行・条のどちらかに2つ以上ある（「（委任）」が章ごとにある等）ときは、
      //    条文がより似ている組から順に決める
      const byKey = new Map();
      groups.forEach((g, gi) => {
        if (!g.captionKey) return;
        if (!byKey.has(g.captionKey)) byKey.set(g.captionKey, []);
        byKey.get(g.captionKey).push(gi);
      });
      byKey.forEach((gis, key) => {
        const free = rows.filter(r => r.captionKey === key && !r.cells[docIdx]);
        if (free.length === 0) return;
        if (gis.length === 1 && free.length === 1) {
          free[0].cells[docIdx] = groups[gis[0]].articles;
          placed[gis[0]] = free[0];
          return;
        }
        const pairs = [];
        gis.forEach(gi => free.forEach(r => pairs.push({ gi, r, sim: compare.similarity(groups[gi].grams, r.grams) })));
        pairs.sort((x, y) => y.sim - x.sim);
        pairs.forEach(({ gi, r }) => {
          if (placed[gi] || r.cells[docIdx]) return;
          r.cells[docIdx] = groups[gi].articles;
          placed[gi] = r;
        });
      });

      // 2. 見出し・条文が似ている行（いちばん似ている行。基準の値以上のときだけ）
      groups.forEach((g, gi) => {
        if (placed[gi]) return;
        let best = null;
        let bestScore = compare.SIMILARITY_THRESHOLD;
        rows.forEach(r => {
          if (r.cells[docIdx]) return;
          const textSim = compare.similarity(g.grams, r.grams);
          const capSim = g.captionGrams && r.captionGrams ? compare.similarity(g.captionGrams, r.captionGrams) : null;
          // 見出しが両方にあれば見出しと条文を半々で、どちらかに無ければ条文だけで見る。
          // 見出しがほぼ同じ（「又は」と「及び」の違いだけ等）なら、条文が違っても見出しの似ている度合いで置く
          let score = capSim === null ? textSim : (capSim + textSim) / 2;
          if (capSim !== null && capSim >= compare.CAPTION_MATCH_THRESHOLD) score = Math.max(score, capSim);
          if (score >= bestScore) {
            best = r;
            bestScore = score;
          }
        });
        if (best) {
          best.cells[docIdx] = g.articles;
          placed[gi] = best;
        }
      });

      // 3. どこにも合わない条は、この例規の前の条の行の次に新しい行を作る（前が無ければ次の条の行の前）
      groups.forEach((g, gi) => {
        if (placed[gi]) return;
        const row = newRow(g, docIdx);
        let at = -1;
        for (let k = gi - 1; k >= 0; k--) {
          if (placed[k]) { at = rows.indexOf(placed[k]) + 1; break; }
        }
        if (at === -1) {
          for (let k = gi + 1; k < groups.length; k++) {
            if (placed[k]) { at = rows.indexOf(placed[k]); break; }
          }
        }
        if (at === -1) at = rows.length;
        rows.splice(at, 0, row);
        placed[gi] = row;
      });
    });

    return rows.map(r => ({ caption: r.caption, captionKey: r.captionKey, cells: r.cells }));
  };

  /* ------------------------------------------------------------------ */
  /* 違う字（基準の例規と比べる）                                           */
  /* ------------------------------------------------------------------ */

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** 数の並び（算用数字・漢数字。「1,000」「１，０００」の桁区切りを含む） */
  const NUMBER_RUN_REGEX = /(?:[0-9０-９]{1,3}(?:[,，][0-9０-９]{3})+|[0-9０-９〇一二三四五六七八九十百千万億兆])+/g;
  const DIGIT_VALUE = { '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  const SMALL_UNIT = { '十': 10, '百': 100, '千': 1000 };
  const LARGE_UNIT = { '万': 1e4, '億': 1e8, '兆': 1e12 };

  /**
   * 数の並びを、比べるための値にする。漢数字・算用数字・その混ざったもの（「1万5千」）を同じ値にそろえる。
   * 単位（十・百・千・万）の無い並びは、1字ずつの数字（「二〇二四」→ 2024、「一二」→ 12）。
   * @param {string} run
   * @returns {string}
   */
  function numberKey(run) {
    const s = run.normalize('NFKC').replace(/,/g, '');
    const digit = (ch) => (/[0-9]/.test(ch) ? Number(ch) : DIGIT_VALUE[ch]);
    if (!/[十百千万億兆]/.test(s)) return Array.from(s).map(digit).join('');
    let total = 0;
    let section = 0;
    let cur = null;
    for (const ch of s) {
      const d = digit(ch);
      if (d !== undefined) {
        cur = (cur || 0) * 10 + d;
      } else if (SMALL_UNIT[ch]) {
        section += (cur === null ? 1 : cur) * SMALL_UNIT[ch];
        cur = null;
      } else if (LARGE_UNIT[ch]) {
        section += cur || 0;
        total += (section || 1) * LARGE_UNIT[ch];
        section = 0;
        cur = null;
      }
    }
    return String(total + section + (cur || 0));
  }
  compare._numberKey = numberKey;

  /**
   * 語のまとまり（差分の単位）。1字ずつ比べると「の」「を」「する」が偶然そろい、色が細切れになるので、
   * 字の種類の続きを1つの単位にする（2026-12-07）。
   * - 条・項・号などの番号の字（第・条・項・号・章・節・款・目・編）は1字ずつ（「第４条第１項」の「第１項」だけを違いにする）
   * - 漢字の続き・カタカナの続き・ひらがなの続き・英字の続きは、それぞれ1つ
   * - それ以外（句読点・括弧・空白）は1字ずつ
   */
  const WORD_REGEX = /[第条項号章節款目編]|(?:(?![第条項号章節款目編])[㐀-䶿一-鿿豈-﫿々〆ヶ])+|[゠-ヿー]+|[ぁ-ゟ]+|[A-Za-zＡ-Ｚａ-ｚ]+|[\s\S]/g;

  /** 単位を比べるための鍵。全角・半角をそろえ、「市」「町」「村」「区」を同じに、「，」「．」を「、」「。」に */
  function wordKey(t) {
    let k = t.normalize('NFKC').replace(/[市町村区]/g, '〓');
    if (k === ',') k = '、';
    else if (k === '.') k = '。';
    return k;
  }

  /**
   * 差分の単位に分ける。自治体名は1つの単位（どの自治体名も同じとみなす）、数の並びも1つの単位
   * （「十二」と「１２」、「三千」と「３，０００」を同じとみなす）、それ以外は語のまとまり（WORD_REGEX）。
   */
  function tokenize(text, names) {
    const tokens = [];
    const list = (names || []).filter(s => s && s.length >= 2).sort((a, b) => b.length - a.length);
    const re = list.length ? new RegExp(list.map(escapeRegExp).join('|'), 'g') : null;
    const s = String(text || '');
    let pos = 0;
    const pushWords = (str) => {
      WORD_REGEX.lastIndex = 0;
      let m;
      while ((m = WORD_REGEX.exec(str)) !== null) tokens.push({ t: m[0], k: wordKey(m[0]) });
    };
    const pushChars = (str) => {
      let at = 0;
      NUMBER_RUN_REGEX.lastIndex = 0;
      let m;
      while ((m = NUMBER_RUN_REGEX.exec(str)) !== null) {
        pushWords(str.slice(at, m.index));
        tokens.push({ t: m[0], k: `〓数${numberKey(m[0])}` });
        at = m.index + m[0].length;
      }
      pushWords(str.slice(at));
    };
    if (re) {
      let m;
      while ((m = re.exec(s)) !== null) {
        pushChars(s.slice(pos, m.index));
        tokens.push({ t: m[0], k: '〓自治体名' });
        pos = m.index + m[0].length;
      }
    }
    pushChars(s.slice(pos));
    return tokens;
  }
  compare._tokenize = (text, names) => tokenize(text, names).map(x => x.t);

  /** 単位の並びの字数（一致率は単位の数ではなく字数で数える） */
  const charCount = (tokens) => tokens.reduce((n, x) => n + x.t.length, 0);

  /**
   * 1つの行（項・号）どうしの差分（最長共通部分列）。
   * @returns {{ segs: Object[], common: number }|null} common は同じ部分の字数。長すぎて比べないときは null
   */
  function diffTokens(a, b) {
    const n = a.length;
    const m = b.length;
    if (n * m > DIFF_CELL_LIMIT) return null;
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = a[i].k === b[j].k
          ? dp[(i + 1) * w + j + 1] + b[j].t.length
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    const segs = [];
    const push = (text, type) => {
      const last = segs[segs.length - 1];
      if (last && last.type === type) last.text += text;
      else segs.push({ text, type });
    };
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i].k === b[j].k) {
        push(b[j].t, 'same');
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        push(a[i].t, 'removed');
        i++;
      } else {
        push(b[j].t, 'added');
        j++;
      }
    }
    while (i < n) push(a[i++].t, 'removed');
    while (j < m) push(b[j++].t, 'added');
    return { segs: tidyDiff(segs), common: dp[0] };
  }

  /** 行（項・号）どうしを対応させる下限の似ている度合い。これ未満の行は、基準にしか無い行・この例規にしか無い行にする */
  const LINE_MATCH_MIN = 0.3;

  /**
   * 項・号（条文の行）を対応させる。似ている度合いの合計がいちばん大きくなるように、順序を保って組にする
   * （1つの項が増えただけで、後ろの項が全部ずれて比べられるのを防ぐ）。
   * @returns {{ op: 'pair'|'del'|'ins', i?: number, j?: number }[]}
   */
  function alignLines(aLines, bLines) {
    const n = aLines.length;
    const m = bLines.length;
    const ag = aLines.map(l => bigrams(l, 400));
    const bg = bLines.map(l => bigrams(l, 400));
    const sim = [];
    for (let i = 0; i < n; i++) {
      sim.push(new Float32Array(m));
      for (let j = 0; j < m; j++) {
        const v = aLines[i] === bLines[j] ? 1 : compare.similarity(ag[i], bg[j]);
        sim[i][j] = v >= LINE_MATCH_MIN ? v : -1;
      }
    }
    const w = m + 1;
    const dp = new Float32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        let best = Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
        if (sim[i][j] > 0) best = Math.max(best, sim[i][j] + dp[(i + 1) * w + j + 1]);
        dp[i * w + j] = best;
      }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (sim[i][j] > 0 && dp[i * w + j] === sim[i][j] + dp[(i + 1) * w + j + 1]) {
        ops.push({ op: 'pair', i, j });
        i++;
        j++;
      } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
        ops.push({ op: 'del', i });
        i++;
      } else {
        ops.push({ op: 'ins', j });
        j++;
      }
    }
    while (i < n) ops.push({ op: 'del', i: i++ });
    while (j < m) ops.push({ op: 'ins', j: j++ });
    return ops;
  }

  /**
   * other の文を、base の文と比べて「同じ部分」「違う部分」に分ける。
   * 先に項・号（行）を対応させ、対応した行どうしを語のまとまりで比べる（最長共通部分列）。
   * 自治体名・「市」「町」・数字の書き方・読点の違いは同じとみなす。
   * @param {string} base
   * @param {string} other
   * @param {string[]} [names] - 自治体名（両方の例規の分）
   * @returns {{ text: string, type: 'same'|'added'|'removed' }[]} other の文の並びに、base にしか無い部分（removed）を挟んだもの。
   *   配列の ratio に一致率（0〜1。同じ部分の字数 ÷ 長いほうの字数。長すぎて比べなかったときは null）、
   *   dissimilar に書きぶりが大きく違うか（同じ字が DIFF_MIN_COMMON 未満。画面では違う字の代わりに共通する部分に印を付ける）を持つ
   */
  compare.diffAgainstBase = function(base, other, names) {
    const aLines = String(base || '').split('\n');
    const bLines = String(other || '').split('\n');
    const aTok = aLines.map(l => tokenize(l, names));
    const bTok = bLines.map(l => tokenize(l, names));
    const aChars = aTok.reduce((n, t) => n + charCount(t), 0);
    const bChars = bTok.reduce((n, t) => n + charCount(t), 0);
    if (bChars === 0) {
      const empty = [];
      empty.ratio = aChars === 0 ? 1 : 0;
      return empty;
    }
    if (aChars === 0) {
      const all = [{ text: String(other || ''), type: 'added' }];
      all.ratio = 0;
      return all;
    }

    const ops = aLines.length === 1 && bLines.length === 1 ? [{ op: 'pair', i: 0, j: 0 }] : alignLines(aLines, bLines);
    // この例規の行ごとの差分。基準にしか無い行は、次の行の頭（無ければ前の行の終わり）に「基準にしか無い部分」として付ける
    const units = [];
    let pendingRemoved = '';
    let common = 0;
    for (const o of ops) {
      if (o.op === 'del') {
        pendingRemoved += aLines[o.i] + '\n';
        continue;
      }
      let segs;
      if (o.op === 'pair') {
        const d = diffTokens(aTok[o.i], bTok[o.j]);
        if (!d) {
          const unknown = [{ text: String(other || ''), type: 'same' }];
          unknown.ratio = null;
          return unknown;
        }
        segs = d.segs;
        common += d.common;
      } else {
        segs = bLines[o.j] ? [{ text: bLines[o.j], type: 'added' }] : [];
      }
      if (pendingRemoved) {
        segs = [{ text: pendingRemoved, type: 'removed' }].concat(segs);
        pendingRemoved = '';
      }
      units.push(segs);
    }
    if (pendingRemoved) {
      const tail = '\n' + pendingRemoved.replace(/\n$/, '');
      if (units.length) units[units.length - 1].push({ text: tail, type: 'removed' });
      else units.push([{ text: tail, type: 'removed' }]);
    }

    const out = [];
    const push = (seg) => {
      const last = out[out.length - 1];
      if (last && last.type === seg.type) last.text += seg.text;
      else out.push({ text: seg.text, type: seg.type });
    };
    units.forEach((segs, k) => {
      if (k > 0) push({ text: '\n', type: 'same' });
      segs.forEach(push);
    });
    const ratio = common / Math.max(aChars, bChars);
    out.ratio = ratio;
    // 同じ字が少ない（書きぶりが大きく違う）ときは、違う字に色を付けてもほぼ全体に付くだけで読めない。
    // 画面では、違う字の代わりに共通する部分（COMMON_MIN_CHARS 字以上の同じ部分）に印を付ける
    if (ratio < compare.DIFF_MIN_COMMON) out.dissimilar = true;
    return out;
  };

  /** 基準と同じ字がこの割合より少ない条は、違う字の代わりに共通する部分に印を付ける */
  compare.DIFF_MIN_COMMON = 0.4;

  /** 書きぶりが大きく違う条で「共通する部分」とみなす同じ部分の最短の字数（「の」「を」等の偶然の一致を除く） */
  compare.COMMON_MIN_CHARS = 4;

  /**
   * 違う部分の間に偶然同じ短い部分（「の」「を」）が挟まって細切れになるのを防ぐ。
   * 違う部分に挟まれた2字以下の同じ部分は違う部分に含め、違う部分の並びごとに「基準にしか無い部分 → この例規にしか無い部分」にまとめる。
   */
  function tidyDiff(segs) {
    const isChange = s => s && s.type !== 'same';
    const out = [];
    let removed = '';
    let added = '';
    const flush = () => {
      if (removed) out.push({ text: removed, type: 'removed' });
      if (added) out.push({ text: added, type: 'added' });
      removed = '';
      added = '';
    };
    segs.forEach((s, k) => {
      if (s.type === 'removed') removed += s.text;
      else if (s.type === 'added') added += s.text;
      else if (s.text.length <= 2 && (removed || added) && isChange(segs[k + 1])) {
        removed += s.text;
        added += s.text;
      } else {
        flush();
        out.push({ text: s.text, type: 'same' });
      }
    });
    flush();
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* CSV                                                                 */
  /* ------------------------------------------------------------------ */

  function csvField(value) {
    let s = String(value == null ? '' : value);
    // 表計算ソフトが数式として読む頭の字（=, +, -, @）は、頭に ' を付けて文字として読ませる
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  /**
   * 比較表を CSV にする（1列目が見出し、2列目から各例規の条文。Excel で開けるよう先頭に BOM を付ける）。
   * @param {{ title: string, place?: string }[]} docs - 表の列の順
   * @param {Object[]} rows - alignArticles() の結果
   * @returns {string}
   */
  compare.toCsv = function(docs, rows) {
    const lines = [];
    lines.push(['見出し'].concat(docs.map(d => (d.place ? `${d.place} ` : '') + d.title)).map(csvField).join(','));
    rows.forEach(r => {
      const cells = r.cells.map(arts => (arts ? arts.map(a => a.text).join('\n') : ''));
      lines.push([r.caption || ''].concat(cells).map(csvField).join(','));
    });
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  };

  // テスト用の公開
  compare._internals = { bigrams, groupArticles, tokenize };

})(window.egovExt);
