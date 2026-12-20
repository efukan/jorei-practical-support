/**
 * compare.js
 *
 * 条文比較表の画面（compare.html）。
 * URL の ?ids=（例規のIDをカンマ区切り）の例規を、条例Webアーカイブの Solr から1回で取り、
 * 条の見出しでそろえた表にする。そろえ方・差分・CSV は compare_core.js。
 *
 * 通信は条例Webアーカイブ（同じ大学のサーバー）への問い合わせ1回だけ。この画面を開いたとき（利用者が
 * 「比較表を開く」を押したとき）にだけ取りに行く。
 */

(function(ext) {
  const C = ext.compare;
  const ORIGIN = 'https://jorei.slis.doshisha.ac.jp';
  const ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
  /**
   * 開いたときに条文を全部開いておく表の大きさの上限。これを超える大きい表は、見出しだけの閉じた状態で開く
   * （2026-12-07 に実データで計測。情報公開条例8件は55行・約6.8万字で開く。市税条例は183行・2件で約10万字、
   * 8件で約60万字あり、全部開くと縦に長すぎて見渡せない。差分の計算は60万字でも約0.6秒）
   */
  const OPEN_ALL_LIMIT = { rows: 80, chars: 80000 };

  const state = {
    docs: [],        // 表の列の元の並び
    baseId: null,
    rows: [],        // 列の並び（基準が先頭）でそろえた行
    columns: [],     // 列の並び（docs の要素）
    open: new Set(), // 開いている行（行の番号）
    diffCache: new Map(), // 'row:col' → 差分（並べ直すまで使い回す。行を開け閉めするたびに計算し直さない）
    allOpen: false,
    largeTable: false, // 大きい表なので閉じた状態で開いた
    // 基準との違いの見せ方。mark: この例規だけの字を緑、基準だけの字は ▾ の印（乗せると出る）、
    // inline: 基準だけの字も赤の取り消し線で条文の中に並べる、off: 出さない
    diffMode: 'mark',
    showMatch: true,  // 一致率の札（オフでも計算はする。「違いのある行」の判定に使う）
    onlyPartial: false,
    onlyDiff: false,  // 違いのある行だけ
    missingNote: ''   // 見つからなかった例規（状態の欄に添える）
  };

  const $ = (id) => document.getElementById(id);

  /* ------------------------------------------------------------------ */
  /* 読み込み                                                            */
  /* ------------------------------------------------------------------ */

  function readIds() {
    const raw = new URLSearchParams(location.search).get('ids') || '';
    const seen = new Set();
    return raw.split(',').map(s => s.trim()).filter(id => {
      if (!ID_REGEX.test(id) || seen.has(id)) return false;
      seen.add(id);
      return true;
    }).slice(0, C.MAX_DOCS);
  }

  function writeIds(ids) {
    const url = new URL(location.href);
    url.searchParams.set('ids', ids.join(','));
    history.replaceState(null, '', url.toString());
  }

  /** 「2015/09/29 条例第36号」→「平成27年9月29日 条例第36号」 */
  function formatReikiNumber(raw) {
    const m = String(raw || '').match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(.*)$/);
    if (!m) return String(raw || '');
    const y = +m[1];
    const mo = +m[2];
    const d = +m[3];
    const ymd = y * 10000 + mo * 100 + d;
    const eras = [[20190501, 2018, '令和'], [19890108, 1988, '平成'], [19261225, 1925, '昭和'], [19120730, 1911, '大正']];
    const era = eras.find(e => ymd >= e[0]);
    const year = era ? `${era[2]}${y - era[1] === 1 ? '元' : y - era[1]}年` : `${y}年`;
    return `${year}${mo}月${d}日 ${m[4]}`.trim();
  }

  async function fetchDocs(ids) {
    const params = new URLSearchParams({
      wt: 'json',
      rows: String(ids.length),
      fl: 'id,title,city,prefecture,municipality_type,reiki_numbers,content',
      q: `id:(${ids.map(id => `"${id}"`).join(' OR ')})`
    });
    // 8件の本文をまとめて取ると大きくなるので、時間切れを長めにする
    const res = await ext.fetchWithRetry(`${ORIGIN}/api/reiki/select?${params.toString()}`, undefined, undefined, FETCH_DOCS_TIMEOUT_MS);
    if (!res.ok) throw new Error(`条例Webアーカイブから応答を得られませんでした（${res.status}）`);
    const data = await res.json();
    return (data && data.response && data.response.docs) || [];
  }

  /** 本文をまとめて取るときの時間切れ（ミリ秒） */
  const FETCH_DOCS_TIMEOUT_MS = 30000;

  /**
   * 取得の失敗を比較表向けの文にする（ext.NETWORK_ERROR_MESSAGE 等は吹き出し向けの「もう一度マウスを当てて」なので使わない）
   * @param {*} e
   * @returns {string}
   */
  function failureText(e) {
    if (e && e.egovTimeout) return '条例Webアーカイブから時間内に返事がありませんでした。';
    if (e && e.egovNetworkError) return '通信に失敗しました。';
    return e && e.message ? e.message : '';
  }

  function toDoc(raw) {
    const content = Array.isArray(raw.content) ? raw.content.join('') : (raw.content || '');
    const parsed = new DOMParser().parseFromString(content, 'text/html');
    parsed.querySelectorAll('script, style, img, iframe, object, embed, link').forEach(el => el.remove());
    const city = raw.city || '';
    const prefecture = raw.prefecture || '';
    const isPrefecture = !city || city === prefecture || /都道府県|^[都道府県]$/.test(raw.municipality_type || '');
    const numbers = Array.isArray(raw.reiki_numbers) ? raw.reiki_numbers : (raw.reiki_numbers ? [raw.reiki_numbers] : []);
    return {
      id: raw.id,
      title: raw.title || raw.id,
      place: [prefecture, city !== prefecture ? city : ''].filter(Boolean).join(' '),
      names: isPrefecture ? [prefecture] : [city],
      number: numbers.length ? formatReikiNumber(numbers[0]) : '',
      articles: C.readArticles(parsed.body)
    };
  }

  /* ------------------------------------------------------------------ */
  /* 表                                                                  */
  /* ------------------------------------------------------------------ */

  function realign() {
    const base = state.docs.find(d => d.id === state.baseId) || state.docs[0];
    state.baseId = base ? base.id : null;
    state.columns = base ? [base].concat(state.docs.filter(d => d !== base)) : [];
    state.rows = C.alignArticles(state.columns, 0);
    state.open = new Set();
    state.diffCache = new Map();
  }

  /** 表の条文の字数の合計 */
  function tableChars(rows) {
    let chars = 0;
    rows.forEach(r => r.cells.forEach(arts => {
      if (arts) arts.forEach(a => { chars += a.text.length; });
    }));
    return chars;
  }

  /**
   * 開いたとき（と例規を外したとき）の開け閉め。普通の表は条文を全部開き、大きい表は閉じておく。
   * 基準を替えたときは、利用者が選んだ開け閉めをそのまま使う
   */
  function applyDefaultOpen() {
    state.largeTable = state.rows.length > OPEN_ALL_LIMIT.rows || tableChars(state.rows) > OPEN_ALL_LIMIT.chars;
    state.allOpen = !state.largeTable;
    state.open = new Set();
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /** 見出しの括弧を全角にそろえて表示する（「(目的)」→「（目的）」） */
  function displayCaption(caption) {
    return String(caption || '').replace(/^\(/, '（').replace(/\)$/, '）');
  }

  /**
   * セルの条文。両方とも1条なら頭の条番号を除いた本文どうしを比べ、条番号は別に太字で出す。
   * どちらかが共通見出しで2条以上なら、条番号ごとの全文どうしを比べる（片方だけ番号を除くと番号が違う字になる）。
   * @param {Object[]} arts
   * @param {boolean} withLabels
   */
  function cellText(arts, withLabels) {
    return withLabels ? arts.map(a => a.text).join('\n') : arts[0].body;
  }

  /** セルの条文を条番号付きで比べるか（どちらかが共通見出しで2条以上） */
  function cellWithLabels(arts, baseArts, colIdx) {
    return arts.length > 1 || (colIdx > 0 && !!baseArts && baseArts.length > 1);
  }

  /**
   * 基準の例規の条と比べた差分（一致率 ratio と、書きぶりが違うか dissimilar を持つ）。並べ直すまで使い回す。
   * 基準の列・どちらかに条が無いセルは null
   */
  function cellDiff(rowIdx, colIdx) {
    const row = state.rows[rowIdx];
    const arts = row && row.cells[colIdx];
    const baseArts = row && row.cells[0];
    if (colIdx === 0 || !arts || !baseArts) return null;
    const key = `${rowIdx}:${colIdx}`;
    let segs = state.diffCache.get(key);
    if (!segs) {
      const withLabels = cellWithLabels(arts, baseArts, colIdx);
      const names = state.columns[0].names.concat(state.columns[colIdx].names);
      segs = C.diffAgainstBase(cellText(baseArts, withLabels), cellText(arts, withLabels), names);
      state.diffCache.set(key, segs);
    }
    return segs;
  }

  /** 行に違いがあるか（どれかの例規に条が無い、または基準と同じでない条がある） */
  function rowDiffers(rowIdx) {
    const row = state.rows[rowIdx];
    if (row.cells.some(c => !c)) return true;
    return row.cells.some((_, colIdx) => {
      const segs = cellDiff(rowIdx, colIdx);
      return segs && segs.ratio !== 1;
    });
  }

  /** 基準との一致率の札（「同じ」「一致 92%」「一致 23%・書きぶりが違う」） */
  function matchBadge(segs) {
    if (!segs) return null;
    const badge = el('span', 'cmp-match');
    if (segs.ratio === null || segs.ratio === undefined) {
      badge.textContent = '長いため比べていません';
      badge.classList.add('is-unknown');
      ext.setHint(badge, '条文が長く計算が重くなるため、基準と比べていません');
      return badge;
    }
    if (segs.ratio === 1) {
      badge.textContent = '基準と同じ';
      badge.classList.add('is-same');
      ext.setHint(badge, '基準の例規と同じ条文です（自治体名・「市」「町」・数字の書き方・読点の違いは数えません）');
      return badge;
    }
    const pct = Math.floor(segs.ratio * 100);
    if (segs.dissimilar) {
      badge.textContent = `一致 ${pct}%・書きぶりが違う`;
      badge.classList.add('is-dissimilar');
      ext.setHint(badge, '基準の例規と同じ字の割合です。\n書きぶりが大きく違う（同じ字が4割未満）ので、違う字の代わりに、基準と共通する部分に下線を引いています');
      return badge;
    }
    badge.textContent = `一致 ${pct}%`;
    ext.setHint(badge, '基準の例規と同じ字の割合です（自治体名・「市」「町」・数字の書き方・読点の違いは数えません）');
    return badge;
  }

  /** 基準にしか無い部分の印（▾）。乗せると基準の字を出す */
  function removedMark(text) {
    const flat = text.replace(/\s+/g, ' ').trim();
    const shown = flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
    const mark = el('span', 'cmp-del-mark', '▾');
    mark.setAttribute('role', 'img');
    mark.setAttribute('aria-label', `基準の例規ではここに「${shown}」`);
    ext.setHint(mark, `基準の例規ではここに\n「${shown}」`);
    return mark;
  }

  /**
   * 基準との違いを条文に付ける。
   * - 書きぶりが大きく違う条（dissimilar）は、違う字の代わりに、基準と共通する部分（COMMON_MIN_CHARS 字以上）に下線を引く
   *   （以前は色を何も付けず、機能が止まったように見えた。2026-12-07、利用者の指摘）
   * - それ以外は、この例規だけの字を緑（ins）に、基準だけの字は印（mark）か赤の取り消し線（inline）にする
   */
  function appendDiff(box, segs) {
    if (segs.dissimilar) {
      segs.forEach(seg => {
        if (seg.type === 'removed') return;
        if (seg.type === 'same' && seg.text.replace(/[\s　、。，．]/g, '').length >= C.COMMON_MIN_CHARS) {
          box.appendChild(el('span', 'cmp-common', seg.text));
        } else {
          box.appendChild(document.createTextNode(seg.text));
        }
      });
      return;
    }
    segs.forEach(seg => {
      if (seg.type === 'same') box.appendChild(document.createTextNode(seg.text));
      else if (seg.type === 'added') box.appendChild(el('ins', null, seg.text));
      else if (state.diffMode === 'inline') box.appendChild(el('del', null, seg.text));
      else box.appendChild(removedMark(seg.text));
    });
  }

  /** 凡例（見せ方ごとに、何に何が付くかを出す） */
  function renderLegend() {
    const legend = $('cmp-legend');
    legend.textContent = '';
    legend.hidden = state.diffMode === 'off';
    if (legend.hidden) return;
    const item = (...nodes) => {
      const span = el('span', 'cmp-legend-item');
      nodes.forEach(n => span.appendChild(typeof n === 'string' ? document.createTextNode(n) : n));
      legend.appendChild(span);
    };
    const legendHint = (node, text) => { ext.setHint(node, text); return node; };
    item(legendHint(el('ins', null, 'この例規だけの字'), 'この例規だけの字\n基準の例規に無い字を緑にします'));
    if (state.diffMode === 'inline') {
      item(legendHint(el('del', null, '基準だけの字'), '基準だけの字\nこの例規に無い基準の例規の字を、赤の取り消し線で条文の中に並べます'));
    } else {
      const markItem = el('span', 'cmp-legend-mark');
      markItem.appendChild(el('span', 'cmp-del-mark', '▾'));
      markItem.appendChild(document.createTextNode('基準だけの字'));
      item(legendHint(markItem, '基準だけの字\nこの例規に無い基準の例規の字がある所に ▾ の印を付けます。印にマウスを乗せると基準の字が出ます'));
    }
    item(legendHint(el('span', 'cmp-common', '共通する部分'), '共通する部分\n書きぶりが大きく違う（同じ字が4割未満の）条では、違う字の代わりに、基準と共通する部分に下線を引きます'));
    const note = el('span', 'cmp-legend-note', '数えない違い');
    note.id = 'cmp-legend-note';
    note.tabIndex = 0;
    ext.setHint(note, '数えない違い\n自治体名・「市」「町」の違い、数字の書き方（「十二」と「１２」）の違い、読点「，」「、」の違いは、違いとして数えません');
    legend.appendChild(note);
  }

  /** セルの条文（一致率の札・この例規の見出しは、buildRow が行ごとの帯に置く） */
  function renderCellBody(td, arts, baseArts, colIdx, rowIdx) {
    const withLabels = cellWithLabels(arts, baseArts, colIdx);
    const box = el('div', 'cmp-art');
    if (!withLabels) {
      box.appendChild(el('span', 'cmp-art-label', arts[0].label));
      box.appendChild(document.createTextNode('　'));
    }
    const text = cellText(arts, withLabels);
    const segs = cellDiff(rowIdx, colIdx);
    if (state.diffMode !== 'off' && segs) {
      appendDiff(box, segs);
    } else {
      box.appendChild(document.createTextNode(text));
    }
    td.appendChild(box);
  }

  function buildHeader() {
    const thead = el('thead');
    const tr = el('tr');
    tr.appendChild(el('th', 'cmp-cap cmp-corner', '見出し'));
    state.columns.forEach((doc, i) => {
      const th = el('th', i === 0 ? 'cmp-doc is-base' : 'cmp-doc');
      th.scope = 'col';
      // 例規の名前の欄は2行（1行目に自治体名・番号・基準のボタン、2行目に題名）。表と一緒に常に見えているので低くする
      const meta = el('div', 'cmp-doc-meta');
      if (doc.place) meta.appendChild(el('span', 'cmp-doc-place', doc.place));
      if (doc.number) meta.appendChild(el('span', 'cmp-doc-number', doc.number));
      th.appendChild(meta);
      const a = el('a', 'cmp-doc-title', doc.title);
      a.href = `${ORIGIN}/reiki/${encodeURIComponent(doc.id)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      const tools = el('span', 'cmp-doc-tools');
      if (i === 0) {
        tools.appendChild(el('span', 'cmp-base-badge', '基準'));
      } else {
        const b = el('button', 'cmp-mini', '基準にする');
        b.type = 'button';
        b.addEventListener('click', () => setBase(doc.id));
        tools.appendChild(b);
      }
      if (state.docs.length > 2) {
        const x = el('button', 'cmp-mini cmp-remove', '外す');
        x.type = 'button';
        x.setAttribute('aria-label', `${doc.title}を比較表から外す`);
        ext.setHint(x, 'この例規を比較表から外します');
        x.addEventListener('click', () => removeDoc(doc.id));
        tools.appendChild(x);
      }
      meta.appendChild(tools);
      th.appendChild(a);
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    return thead;
  }

  function buildRow(row, rowIdx) {
    const tr = el('tr', 'cmp-row');
    const filled = row.cells.filter(Boolean).length;
    const isOpen = state.allOpen || state.open.has(rowIdx);
    if (filled < row.cells.length) tr.classList.add('is-partial');
    if (isOpen) tr.classList.add('is-open');

    const th = el('th', 'cmp-cap');
    th.scope = 'row';
    const btn = el('button', 'cmp-toggle');
    btn.type = 'button';
    btn.setAttribute('aria-expanded', String(isOpen));
    btn.appendChild(el('span', 'cmp-caret', isOpen ? '▾' : '▸'));
    const firstArts = row.cells.find(Boolean);
    const caption = displayCaption(row.caption) || (firstArts ? `${firstArts[0].label}（見出しなし）` : '（見出しなし）');
    btn.appendChild(el('span', 'cmp-cap-text', caption));
    btn.addEventListener('click', () => {
      if (state.allOpen) {
        state.allOpen = false;
        state.rows.forEach((_, k) => { if (k !== rowIdx) state.open.add(k); });
      } else if (state.open.has(rowIdx)) {
        state.open.delete(rowIdx);
      } else {
        state.open.add(rowIdx);
      }
      render();
    });
    th.appendChild(btn);
    th.appendChild(el('span', 'cmp-count', `${filled}/${row.cells.length}`));
    tr.appendChild(th);

    // この例規の条の見出し（行の見出しと違うときだけ）と、一致率の札
    const owns = row.cells.map(arts => (arts && arts[0].caption && row.caption && C.normalizeCaption(arts[0].caption) !== row.captionKey
      ? displayCaption(arts[0].caption) : ''));
    const badges = row.cells.map((arts, colIdx) => (arts && state.showMatch ? matchBadge(cellDiff(rowIdx, colIdx)) : null));
    // 展開した行に札か見出しが1つでもあれば、その行の条文のあるセルすべての上に同じ高さの帯を置く
    // （帯のあるセルだけ条文が下がると、横の列と条文の始まりがそろわない。札を条文の1行目に回り込ませると
    //  1行目だけ短くなって読みにくい。2026-12-07、利用者の指摘）
    const withStrip = isOpen && (owns.some(Boolean) || badges.some(Boolean));

    row.cells.forEach((arts, colIdx) => {
      const td = el('td', colIdx === 0 ? 'cmp-cell is-base' : 'cmp-cell');
      if (!arts) {
        td.classList.add('is-empty');
        td.appendChild(el('span', 'cmp-none', '－'));
        td.title = 'この例規には、この見出しの条がありません';
      } else if (!isOpen) {
        const labels = arts.map(a => a.label).join('・');
        td.appendChild(el('span', 'cmp-label', labels + (owns[colIdx] ? ` ${owns[colIdx]}` : '')));
        if (badges[colIdx]) td.appendChild(badges[colIdx]);
      } else {
        if (withStrip) {
          const strip = el('div', 'cmp-cell-strip');
          if (owns[colIdx]) strip.appendChild(el('span', 'cmp-own-caption', owns[colIdx]));
          if (badges[colIdx]) strip.appendChild(badges[colIdx]);
          td.appendChild(strip);
        }
        renderCellBody(td, arts, row.cells[0], colIdx, rowIdx);
      }
      tr.appendChild(td);
    });
    return tr;
  }

  function render() {
    const scroll = $('cmp-scroll');
    const keepLeft = scroll.scrollLeft;
    scroll.textContent = '';
    if (state.columns.length === 0) return;

    const table = el('table', 'cmp-table');
    table.style.setProperty('--cmp-cols', String(state.columns.length));
    // 印刷では列の数で字の大きさを変える（5件以上は小さく）
    table.dataset.density = state.columns.length >= 5 ? 'dense' : 'normal';
    table.appendChild(buildHeader());
    const tbody = el('tbody');
    let shown = 0;
    let differing = 0;
    state.rows.forEach((row, idx) => {
      const differs = rowDiffers(idx);
      if (differs) differing++;
      if (state.onlyPartial && row.cells.every(Boolean)) return;
      if (state.onlyDiff && !differs) return;
      tbody.appendChild(buildRow(row, idx));
      shown++;
    });
    if (shown === 0) {
      const tr = el('tr');
      const td = el('td', 'cmp-empty-msg', state.onlyDiff && !state.onlyPartial
        ? 'どの行も基準の例規と同じでした。'
        : 'すべての例規にそろっている条だけでした。');
      td.colSpan = state.columns.length + 1;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    scroll.appendChild(table);
    scroll.scrollLeft = keepLeft;

    $('cmp-expand').textContent = state.allOpen ? 'すべて畳む' : 'すべて展開';
    ext.setHint($('cmp-expand'), state.allOpen
      ? 'すべての行の条文を畳んで、条番号だけにします\n1行ずつは、行の見出しを押すと展開・畳むができます'
      : 'すべての行の条文を展開します\n1行ずつは、行の見出しを押すと展開・畳むができます');
    const select = $('cmp-base');
    select.textContent = '';
    state.docs.forEach(d => {
      const opt = el('option', null, (d.place ? `${d.place}　` : '') + d.title);
      opt.value = d.id;
      if (d.id === state.baseId) opt.selected = true;
      select.appendChild(opt);
    });
    document.title = `条文比較表（${state.docs.length}件） - 条例Webアーカイブひもとき`;
    $('cmp-status').textContent = `${state.docs.length}件・${state.rows.length}行（違いのある行は ${differing}行）。` + state.missingNote +
      (state.largeTable && !state.allOpen && state.open.size === 0
        ? '大きい表なので、条文は畳んであります（行の見出しか「すべて展開」で広げられます）。' : '');
  }

  function setBase(id) {
    state.baseId = id;
    realign();
    render();
  }

  function removeDoc(id) {
    state.docs = state.docs.filter(d => d.id !== id);
    writeIds(state.docs.map(d => d.id));
    realign();
    applyDefaultOpen();
    render();
    if (!$('cmp-add').hidden) renderAddList();
  }

  /* ------------------------------------------------------------------ */
  /* 例規を足す（比較表の画面から検索して列に加える）                         */
  /* ------------------------------------------------------------------ */

  /** 検索で出す件数の上限 */
  const SEARCH_ROWS = 30;
  const SEARCH_FIELDS = 'id,reiki_id,title,city,prefecture,municipality_type,type,reiki_numbers';

  /**
   * 例規を題名・自治体名で探す（最新の版だけ）。条例Webアーカイブへの問い合わせは、検索を押したときの1回だけ
   * @param {string} text
   * @returns {Promise<{ numFound: number, docs: Object[] }>}
   */
  async function searchReiki(text) {
    const query = C.buildSearchQuery(text);
    if (!query) return { numFound: 0, docs: [] };
    const params = new URLSearchParams({ wt: 'json', rows: String(SEARCH_ROWS), fl: SEARCH_FIELDS, q: query.q, fq: query.fq });
    const res = await ext.fetchWithRetry(`${ORIGIN}/api/reiki/select?${params.toString()}`);
    if (!res.ok) throw new Error(`条例Webアーカイブから応答を得られませんでした（${res.status}）`);
    const data = await res.json();
    const response = (data && data.response) || {};
    return { numFound: response.numFound || 0, docs: response.docs || [] };
  }

  // pending: 読み込み中の例規の ID（一覧を描き直しても「読み込み中…」のままにし、もう一度押させない）
  const addState = { results: [], numFound: 0, busy: false, searchedFor: '', pending: new Set() };

  /** 表の列と読み込み中の例規で、上限に届いているか */
  function addFull() {
    return state.docs.length + addState.pending.size >= C.MAX_DOCS;
  }

  /** 検索語の初期値: 基準の例規の題名から自治体名を外したもの（同じ題名の他の自治体の例規を探すため） */
  function defaultSearchText() {
    const base = state.columns[0];
    return base ? C.stripMunicipality(base.title, base.names.concat(base.place ? C.namesFromPlace(base.place) : [])) : '';
  }

  function openAddPanel() {
    const panel = $('cmp-add');
    panel.hidden = false;
    $('cmp-add-open').setAttribute('aria-expanded', 'true');
    const input = $('cmp-add-query');
    if (!input.value) input.value = defaultSearchText();
    renderAddList();
    input.focus();
    input.select();
  }

  function closeAddPanel() {
    $('cmp-add').hidden = true;
    $('cmp-add-open').setAttribute('aria-expanded', 'false');
    $('cmp-add-open').focus();
  }

  function setAddStatus(text, isError) {
    const status = $('cmp-add-status');
    status.textContent = text;
    status.classList.toggle('is-error', !!isError);
  }

  async function runSearch() {
    const text = $('cmp-add-query').value.trim();
    if (!text) {
      setAddStatus('題名か自治体名を入れてください。');
      return;
    }
    if (addState.busy) return;
    addState.busy = true;
    setAddStatus('検索しています…');
    try {
      const result = await searchReiki(text);
      addState.results = result.docs;
      addState.numFound = result.numFound;
      addState.searchedFor = text;
      renderAddList();
    } catch (e) {
      console.debug('egov-ext: 例規を検索できませんでした:', e);
      setAddStatus(`検索できませんでした。${failureText(e)} 時間をおいてもう一度お試しください。`, true);
    } finally {
      addState.busy = false;
    }
  }

  /** 検索結果の一覧（表にある例規・上限に達したときは足せない） */
  function renderAddList() {
    const list = $('cmp-add-list');
    list.textContent = '';
    if (!addState.searchedFor) {
      setAddStatus(state.docs.length >= C.MAX_DOCS ? `比べられるのは${C.MAX_DOCS}件までです。列を外すと足せます。` : '');
      return;
    }
    const full = addFull();
    const shown = addState.results.length;
    let status = addState.numFound === 0
      ? `「${addState.searchedFor}」に当たる例規は見つかりませんでした。`
      : `「${addState.searchedFor}」: ${addState.numFound}件${addState.numFound > shown ? `（上位${shown}件を表示。語を足すと絞れます）` : ''}`;
    if (full) status += ` 比べられるのは${C.MAX_DOCS}件までです。列を外すと足せます。`;
    setAddStatus(status);
    const inTable = new Set(state.docs.map(d => d.id));
    addState.results.forEach(raw => {
      const li = el('li', 'cmp-add-item');
      const info = el('div', 'cmp-add-info');
      const place = [raw.prefecture, raw.city !== raw.prefecture ? raw.city : ''].filter(Boolean).join(' ');
      if (place) info.appendChild(el('span', 'cmp-add-place', place));
      const a = el('a', 'cmp-add-title', raw.title || raw.id);
      a.href = `${ORIGIN}/reiki/${encodeURIComponent(raw.id)}`;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      info.appendChild(a);
      const numbers = Array.isArray(raw.reiki_numbers) ? raw.reiki_numbers : (raw.reiki_numbers ? [raw.reiki_numbers] : []);
      if (numbers.length) info.appendChild(el('span', 'cmp-add-number', formatReikiNumber(numbers[0])));
      li.appendChild(info);
      const btn = el('button', 'cmp-mini cmp-add-btn');
      btn.type = 'button';
      if (inTable.has(raw.id)) {
        btn.textContent = '表にあります';
        btn.disabled = true;
      } else if (addState.pending.has(raw.id)) {
        btn.textContent = '読み込み中…';
        btn.disabled = true;
      } else {
        btn.textContent = '＋足す';
        btn.disabled = full;
        btn.setAttribute('aria-label', `${place ? `${place} ` : ''}${raw.title}を比較表に足す`);
        btn.addEventListener('click', () => addDoc(raw.id, btn));
      }
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  /**
   * 例規を1件取って列に加える（条例Webアーカイブへの問い合わせ1回）。基準はそのまま
   * @param {string} id
   * @param {HTMLButtonElement} btn
   */
  async function addDoc(id, btn) {
    if (addFull() || state.docs.some(d => d.id === id) || addState.pending.has(id) || !ID_REGEX.test(id)) return;
    addState.pending.add(id);
    btn.disabled = true;
    btn.textContent = '読み込み中…';
    let added = null;
    let failure = null;
    try {
      const raws = await fetchDocs([id]);
      const raw = raws.find(r => r.id === id);
      if (!raw) throw new Error('見つかりませんでした。');
      const doc = toDoc(raw);
      if (state.docs.length < C.MAX_DOCS && !state.docs.some(d => d.id === id)) {
        state.docs.push(doc);
        added = doc;
      }
    } catch (e) {
      console.debug('egov-ext: 例規を読み込めませんでした:', e);
      failure = e;
    } finally {
      addState.pending.delete(id);
    }
    if (added) {
      writeIds(state.docs.map(d => d.id));
      realign();
      applyDefaultOpen();
      render();
      // 足した列（右端）が見えるようにする
      $('cmp-scroll').scrollLeft = $('cmp-scroll').scrollWidth;
    }
    // 一覧を描き直す（以前は上限に届いたときに描き直さず、ボタンが「読み込み中…」のまま残ることがあった）
    renderAddList();
    if (added) {
      setAddStatus(`${added.place ? `${added.place} ` : ''}${added.title}を表の右端に足しました（${added.articles.length}条）。`);
    } else if (failure) {
      setAddStatus(`読み込めませんでした。${failureText(failure)} もう一度「＋足す」を押してください。`, true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* 印刷・PDF                                                           */
  /* ------------------------------------------------------------------ */

  const PAGE_STYLE_ID = 'cmp-page-style';

  /** 印刷の準備をしている間の、元に戻す関数（準備していなければ null） */
  let restorePrint = null;

  /**
   * 印刷の準備をする（閉じている行も開き、基準だけの字を条文の中に並べ、日付・基準・出典の欄を埋める）。
   * メニューの「縦・横で印刷」と、Ctrl+P（beforeprint）の両方から呼ぶ。
   * 以前はメニューからしか準備しておらず、Ctrl+P では ▾ の印だけで基準の字が紙に残らず、
   * 畳んだ行は畳んだまま、日付・基準・出典の欄も空で刷られていた
   * @param {'portrait'|'landscape'|null} orientation - null なら用紙の向きを決めない（印刷の画面で選ぶ）
   */
  function preparePrint(orientation) {
    if (restorePrint) return;
    let pageStyle = document.getElementById(PAGE_STYLE_ID);
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = PAGE_STYLE_ID;
      document.head.appendChild(pageStyle);
    }
    if (orientation) {
      pageStyle.textContent = `@page { size: A4 ${orientation}; margin: 10mm 8mm 12mm; }`;
      document.documentElement.dataset.print = orientation;
    }

    const now = new Date();
    const base = state.columns[0];
    $('cmp-print-meta').textContent =
      `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 印刷` +
      (base ? `　基準: ${base.place ? `${base.place} ` : ''}${base.title}` : '') +
      '　出典: 条例Webアーカイブデータベース（同志社大学）';

    const before = { allOpen: state.allOpen, open: state.open, diffMode: state.diffMode };
    const reopen = !state.allOpen;
    // 紙では印（▾）に乗せられないので、基準だけの字も条文の中に並べて刷る
    const inlineForPrint = state.diffMode === 'mark';
    if (reopen) state.allOpen = true;
    if (inlineForPrint) state.diffMode = 'inline';
    if (reopen || inlineForPrint) {
      renderLegend();
      render();
    }
    if (ext.hideHint) ext.hideHint();

    restorePrint = () => {
      restorePrint = null;
      pageStyle.textContent = '';
      delete document.documentElement.dataset.print;
      if (reopen || inlineForPrint) {
        state.allOpen = before.allOpen;
        state.open = before.open;
        state.diffMode = before.diffMode;
        renderLegend();
        render();
      }
    };
  }

  /** 印刷の準備を元に戻す（準備していなければ何もしない） */
  function finishPrint() {
    if (restorePrint) restorePrint();
  }

  /**
   * 縦（A4 縦）・横（A4 横）で印刷する。PDF にするときは、印刷の画面で送信先を「PDF に保存」にする。
   * 閉じている行も条文を開いて刷り（絞り込みはそのまま）、刷り終えたら画面を元に戻す。
   * 用紙の向きは @page で決める（Ctrl+P で開いたときは向きを決めず、印刷の画面で選べるようにする）
   * @param {'portrait'|'landscape'} orientation
   */
  function printTable(orientation) {
    finishPrint();
    preparePrint(orientation);
    window.print();
    // Chrome の window.print() は印刷の画面を閉じるまで戻らない。afterprint が来ない環境でも元に戻す
    setTimeout(finishPrint, 0);
  }

  // Ctrl+P・ブラウザのメニューからの印刷でも同じ準備をする（メニューから印刷したときは準備済みなので重ねない）
  window.addEventListener('beforeprint', () => { if (state.docs.length) preparePrint(null); });
  window.addEventListener('afterprint', finishPrint);

  /** 「保存・印刷」の小さなメニュー（details）。項目を選んだとき・外を押したとき・Esc で閉じる */
  function setupMenu() {
    const menu = $('cmp-menu');
    if (!menu) return;
    const close = () => { menu.open = false; };
    menu.querySelectorAll('.cmp-menu-list button').forEach(b => b.addEventListener('click', close));
    document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) close(); });
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.open) {
        close();
        menu.querySelector('summary').focus();
      }
    });
  }

  /** ヘッダーから外した説明を、ボタンの説明（札）に回す */
  function setupHeaderHints() {
    ext.setHint($('cmp-title'), '条文比較表\n選んだ例規の条を、条の見出しでそろえて並べます。行の見出しを押すと、その行の条文を展開したり畳んだりできます。\n並べるのは本則の条だけです（附則・別表は含みません）。条文は条例Webアーカイブデータベースの収録時点のものです');
    ext.setHint($('cmp-base'), '基準にする例規\n行の並びはこの例規の条の順になり、違う字・一致率はこの例規と比べます');
    ext.setHint($('cmp-rows'), '表に出す行\n「違いのある行だけ」は基準と同じ行を隠します（どれかの例規に条が無い行も残ります）。「一部にしかない条」は、どれかの例規に条が無い行だけを出します');
    ext.setHint($('cmp-diff-mode'), '基準との違い\n「表示」：この例規だけの字を緑に、基準だけの字を ▾ の印にします（印にマウスを乗せると基準の字が出ます）\n「基準の字も並べる」：基準だけの字を、赤の取り消し線で条文の中に並べます\n書きぶりが大きく違う条は、違う字の代わりに、基準と共通する部分に下線を引きます');
    ext.setHint($('cmp-match').closest('label'), '一致率の札を出します\n基準の例規と同じ字の割合を、各条の上に「一致 92%」「基準と同じ」のように出します。オフにすると、条文がセルのいちばん上から始まります');
  }

  function downloadCsv() {
    const csv = C.toCsv(state.columns, state.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    a.href = url;
    a.download = `条文比較表_${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /* ------------------------------------------------------------------ */
  /* 起動                                                                */
  /* ------------------------------------------------------------------ */

  async function applyFont() {
    try {
      const got = await chrome.storage.sync.get('egovSettings');
      const ff = got && got.egovSettings && got.egovSettings.fontFamily;
      const family = ext.READING_FONT_FAMILIES[ff || 'ud-gothic'];
      if (family) document.documentElement.style.setProperty('--cmp-font', family);
    } catch (e) {
      // 設定が読めなくても既定のフォントで表示する
    }
  }

  /**
   * @param {string} message
   * @param {boolean} [withRetry] - 「やり直す」ボタン（この画面を読み込み直す）を添える
   */
  function showError(message, withRetry) {
    const status = $('cmp-status');
    status.textContent = message;
    status.classList.add('is-error');
    if (withRetry) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'cmp-mini cmp-status-retry';
      retry.textContent = 'やり直す';
      retry.addEventListener('click', () => window.location.reload());
      status.append(' ', retry);
    }
  }

  async function start() {
    applyFont();
    const ids = readIds();
    if (ids.length < 2) {
      showError('比べる例規が2件以上ありません。検索結果のチェック欄、または例規の画面の「比較に加える」で2件以上選んでから開いてください。');
      return;
    }
    let raws;
    try {
      raws = await fetchDocs(ids);
    } catch (e) {
      console.debug('egov-ext: 比較する例規を取得できませんでした:', e);
      showError(`例規を読み込めませんでした。${failureText(e)} 時間をおいてやり直してください。`, true);
      return;
    }
    const byId = new Map(raws.map(r => [r.id, r]));
    const missing = ids.filter(id => !byId.has(id));
    state.docs = ids.filter(id => byId.has(id)).map(id => toDoc(byId.get(id)));
    if (state.docs.length < 2) {
      showError('比べられる例規が2件未満でした（条例Webアーカイブに見つからない例規がありました）。');
      return;
    }
    state.baseId = state.docs[0].id;
    realign();
    applyDefaultOpen();

    $('cmp-toolbar').hidden = false;
    $('cmp-view').hidden = false;
    if (missing.length) {
      state.missingNote = `見つからなかった例規: ${missing.join('、')}。`;
      $('cmp-note').textContent += ` 見つからなかった例規: ${missing.join('、')}`;
    }
    $('cmp-base').addEventListener('change', (e) => setBase(e.target.value));
    renderLegend();
    $('cmp-diff-mode').addEventListener('change', (e) => { state.diffMode = e.target.value; renderLegend(); render(); });
    $('cmp-match').addEventListener('change', (e) => { state.showMatch = e.target.checked; render(); });
    // 行の絞り込み（「一部にしかない条」は、どれかの例規に条が無い行。違いのある行の一部）
    $('cmp-rows').addEventListener('change', (e) => {
      state.onlyDiff = e.target.value === 'diff';
      state.onlyPartial = e.target.value === 'partial';
      render();
    });
    setupMenu();
    setupHeaderHints();
    $('cmp-expand').addEventListener('click', () => {
      state.allOpen = !state.allOpen;
      state.open = new Set();
      render();
    });
    $('cmp-csv').addEventListener('click', downloadCsv);
    $('cmp-add-open').addEventListener('click', () => ($('cmp-add').hidden ? openAddPanel() : closeAddPanel()));
    $('cmp-add-close').addEventListener('click', closeAddPanel);
    $('cmp-add-form').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
    $('cmp-add').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAddPanel(); });
    ext.setHint($('cmp-add-open'), '題名・自治体名で例規を探して、表の右端に足します\n最初は基準の例規の題名から自治体名を外した語が入っています（同じ題名の他の自治体の例規が見つかります）');
    $('cmp-print-portrait').addEventListener('click', () => printTable('portrait'));
    $('cmp-print-landscape').addEventListener('click', () => printTable('landscape'));
    const printHint = '\n畳んである行も展開して刷ります（「違いのある行だけ」等の絞り込みはそのまま）。PDF にするときは、印刷の画面で送信先を「PDF に保存」にしてください';
    ext.setHint($('cmp-print-portrait'), `A4 縦で印刷します。列が2〜3件の表に向いています${printHint}`);
    ext.setHint($('cmp-print-landscape'), `A4 横で印刷します。列が多い表に向いています${printHint}`);
    render();
  }

  // テスト用の公開
  ext.compareView = { formatReikiNumber, readIds, toDoc, state, realign, applyDefaultOpen, render, printTable, OPEN_ALL_LIMIT, searchReiki, addDoc };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

})(window.egovExt);
