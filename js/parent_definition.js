/**
 * parent_definition.js
 *
 * 親の条例の定義語。規則（施行規則など）を読むとき、親の条例が定義した語（「実施機関」「公文書」等）にも
 * 下線を付け、吹き出しで定義を見られるようにする（e-Gov法令ひもときの「親の法律の定義語」の条例版）。
 *
 * 条例DB（大学の研究プロジェクトのサーバー）の負荷を増やさないよう、親の条例は自動では取りに行かない。
 * 定義語一覧の「親の条例の定義語も読む」を押したときだけ、同一オリジンの Solr（related_reiki.js の
 * ext.fetchReikiInfo。キャッシュ・相乗り付き）で1回取る。取った定義はこのページを開いている間だけ覚え、
 * 全機能を掛け直しても通信せずに足し直す。
 *
 * - 親の条例: 本文で「…条例（…以下「条例」という。）」と名指しした条例。無ければ題名「…条例施行規則」の「…条例」
 * - 足す定義: 親の条例の全体に効く定義だけ（「以下この条において」等の範囲を限った定義は足さない）
 * - この規則自身が定義した語は、規則の定義を優先する（親の定義は足さない）
 */

window.egovExt = window.egovExt || {};

(function(ext) {

  /**
   * 親の条例の定義語の状態（このページの例規ごと）
   * status: 'idle'（まだ読んでいない）/ 'loading' / 'loaded' / 'notfound'（収録なし）/ 'error'（通信の失敗）
   */
  ext.parentDefinitionState = {
    lawId: null,
    candidate: null,     // { title, via: 'alias' | 'title' }
    status: 'idle',
    parent: null,        // { id, title }
    defs: null,          // Map<語, 定義>
    added: 0             // 実際に足した語の数（規則自身が定義した語を除く）
  };

  /** 親を持ちうる例規の題名の末尾 */
  const CHILD_TITLE_REGEX = /(?:規則|規程|細則|要綱|要領)$/;

  function currentLawId() {
    return ext.getLawIdFromUrl ? ext.getLawIdFromUrl(window.location.href) : null;
  }

  /** 別の例規に移ったら、前の例規の状態を捨てる */
  function stateForThisPage() {
    const st = ext.parentDefinitionState;
    const lawId = currentLawId();
    if (st.lawId !== lawId) {
      st.lawId = lawId;
      st.candidate = null;
      st.candidateBasis = null;
      st.aliasScanned = false;
      st.status = 'idle';
      st.parent = null;
      st.defs = null;
      st.added = 0;
    }
    return st;
  }

  function cleanTitle(t) {
    return (t || '').replace(/^[○●◎・※＊\s　]+/, '').trim();
  }

  /**
   * このページの例規の親の条例を見つける（無ければ null）。結果はページごとに覚える
   * @returns {{title: string, via: string}|null}
   */
  ext.findParentOrdinance = function() {
    const st = stateForThisPage();
    const rs = ext.relatedReikiState;
    if (!rs) return null;
    // 別例規の機能がオフだと題名・略称を読んでいないので、ここで読む（略称は1回だけ）
    if (!rs.thisReikiTitle && ext.refreshRelatedReikiContext) ext.refreshRelatedReikiContext(null);
    const self = cleanTitle(rs.thisReikiTitle);
    if (!self) return null;
    if (/条例$/.test(self) || !CHILD_TITLE_REGEX.test(self)) return null;
    if (rs.aliases.size === 0 && !st.aliasScanned && ext.refreshRelatedReikiContext) {
      st.aliasScanned = true;
      const body = ext.getLawBody ? ext.getLawBody() : null;
      if (body) ext.refreshRelatedReikiContext(body);
    }
    // 題名・略称は読み込みの途中で変わることがある（題名がサイトの見出しで取れている等）ので、
    // それに結び付けて覚え、変わったら調べ直す
    const aliased = cleanTitle(rs.aliases && rs.aliases.get('条例'));
    const basis = self + '\u0000' + aliased;
    if (st.candidateBasis === basis) return st.candidate;
    st.candidateBasis = basis;

    // 1. 本文で「…条例（…以下「条例」という。）」と名指しした条例
    if (aliased && /条例$/.test(aliased) && aliased !== self) {
      st.candidate = { title: aliased, via: 'alias' };
      return st.candidate;
    }
    // 2. 題名「…条例施行規則」の「…条例」
    const m = self.match(/^(.+条例)施行(?:規則|規程|細則)$/);
    st.candidate = m ? { title: m[1], via: 'title' } : null;
    return st.candidate;
  };

  /**
   * 親の条例の定義のうち、条例の全体に効くものだけを、出典に条例名を付けて返す
   * @param {Map<string, Object>} map - ext.extractDefinitionsFromContainer の結果
   * @param {{id: string, title: string}} parent
   * @returns {Map<string, Object>}
   */
  function pickWholeScopeDefinitions(map, parent) {
    const out = new Map();
    map.forEach((primary, word) => {
      const def = [primary].concat(primary.variants || []).find(d => !d.scope);
      if (!def) return;
      out.set(word, Object.assign({}, def, {
        word,
        key: word,
        variants: [],
        // 親の条例の宣言の位置はこのページに無いので、宣言より後かどうかでは絞らない
        after: false,
        parentReiki: parent,
        // 吹き出しでは和文の間の半角空白が取り除かれる（半角→全角変換）ので、全角空白で区切る
        source: def.source ? `${parent.title}　${def.source}` : parent.title
      }));
    });
    return out;
  }

  /**
   * 読み込み済みの親の条例の定義語を ext.definitionMap に足す（この規則自身が定義した語は足さない）。
   * 定義語を抽出し直したとき（全機能の掛け直し）にも呼ばれる（definition.js）
   * @returns {number} 足した語の数
   */
  ext.mergeParentDefinitions = function() {
    const st = stateForThisPage();
    if (st.status !== 'loaded' || !st.defs) return 0;
    let added = 0;
    st.defs.forEach((def, word) => {
      if (ext.definitionMap.has(word)) return;
      // 写しを入れる。覚えておいた定義をそのまま入れると、後から同じ語の定義が見つかったとき
      // （definition.js の addDefinition）に、このページの行が覚えておいた定義に書き込まれる
      ext.definitionMap.set(word, Object.assign({}, def, {
        elements: (def.elements || []).slice(),
        variants: []
      }));
      added++;
    });
    st.added = added;
    return added;
  };

  /**
   * 定義語の印を付け直す（足した親の定義語にも下線を付ける）。
   * 参照元の印は行の末尾にあり定義語の前後の字の判定に入らないよう外してから付け直し、印の Tab の止まり方も整え直す
   */
  function rehighlight() {
    if (!ext.settings || !ext.settings.global || !ext.settings.definition) return;
    if (ext.removeBackrefs) ext.removeBackrefs();
    if (ext.removeDefinitionMarks) ext.removeDefinitionMarks();
    ext.enableDefinitionHighlighting();
    if (ext.settings.backref && ext.settings.popup && ext.enableBackrefs) ext.enableBackrefs();
    if (ext.applyKeyNav) ext.applyKeyNav();
  }

  /**
   * 親の条例を取りに行き、その定義語を足す（定義語一覧のボタンから呼ぶ）
   * @returns {Promise<void>}
   */
  ext.loadParentDefinitions = async function() {
    const st = stateForThisPage();
    const candidate = ext.findParentOrdinance();
    if (!candidate || st.status === 'loading' || st.status === 'loaded') return;
    const lawId = st.lawId;
    st.status = 'loading';
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();

    let info = null;
    let failed = false;
    try {
      info = ext.fetchReikiInfo ? await ext.fetchReikiInfo(candidate.title, true) : null;
    } catch (e) {
      failed = true;
      console.debug('egov-ext: 親の条例を取得できませんでした:', e);
    }
    // 取りに行っている間に別の例規へ移っていたら捨てる
    if (stateForThisPage() !== st || st.lawId !== lawId) return;

    const self = cleanTitle(ext.relatedReikiState && ext.relatedReikiState.thisReikiTitle);
    const title = info ? cleanTitle(info.title) : '';
    const content = info ? (Array.isArray(info.content) ? info.content.join('') : info.content) : '';
    // 名前の部分一致で別の例規（この規則自身など）が返ることがあるので、条例であることを確かめる
    if (!info || !content || !/条例$/.test(title) || title === self) {
      st.status = failed || (ext.relatedReikiState && ext.relatedReikiState.failedTitles.has(candidate.title)) ? 'error' : 'notfound';
      if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
      return;
    }

    // 画像などを読み込まない文書として読む（DOMParser の文書は表示されず、画像も取りに行かない）
    const doc = new DOMParser().parseFromString(content, 'text/html');
    doc.querySelectorAll('script, style, img, iframe, object, embed').forEach(el => el.remove());
    const parent = { id: info.id, title };
    st.parent = parent;
    st.defs = pickWholeScopeDefinitions(ext.extractDefinitionsFromContainer(doc.body), parent);
    st.status = 'loaded';
    // このページの定義語の抽出が途中なら、ここでは足さない。抽出の終わりに extractDefinitionsAsync が足し、
    // content.js が印を付ける。途中で足すと、親の定義が先に入り、後から見つかった規則自身の同じ語の定義が
    // 親の定義に吸収されていた（規則の定義を優先するはずが、親の条例の定義が出た）
    if (!ext.activeTasks || !ext.activeTasks.definitionExtract) {
      ext.mergeParentDefinitions();
      rehighlight();
    }
    if (ext.updateDefinitionSidebar) ext.updateDefinitionSidebar();
  };

  /**
   * 定義語一覧の先頭に出す、親の条例の欄（ボタン・読み込み中・結果）を作る。親が無ければ null
   * @returns {HTMLElement|null}
   */
  ext.buildParentDefinitionSection = function() {
    const candidate = ext.findParentOrdinance();
    if (!candidate) return null;
    const st = stateForThisPage();
    const box = document.createElement('div');
    box.className = 'egov-ext-parent-def';
    const note = document.createElement('div');
    note.className = 'egov-ext-parent-def-note';

    if (st.status === 'loaded') {
      box.classList.add('is-loaded');
      const extracting = !!(ext.activeTasks && ext.activeTasks.definitionExtract);
      note.textContent = extracting
        ? `親の条例「${st.parent.title}」を読み込みました。この規則の定義語を読み終えたら加えます。`
        : st.added > 0
        ? `親の条例「${st.parent.title}」の定義語 ${st.added}語を加えました（出典に条例名を付けています）。`
        : `親の条例「${st.parent.title}」には、この規則に加えられる定義語がありませんでした。`;
      box.appendChild(note);
      const open = document.createElement('a');
      open.className = 'egov-ext-parent-def-open';
      open.href = `/reiki/${encodeURIComponent(st.parent.id)}`;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      open.textContent = '条例を開く';
      box.appendChild(open);
      return box;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'egov-ext-parent-def-btn';
    if (st.status === 'loading') {
      btn.disabled = true;
      btn.textContent = '親の条例を読み込み中…';
    } else {
      btn.textContent = st.status === 'error' ? '親の条例の定義語をもう一度読む' : '親の条例の定義語も読む';
    }
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (st.status === 'error' || st.status === 'notfound') st.status = 'idle';
      ext.loadParentDefinitions();
    });
    box.appendChild(btn);

    if (st.status === 'notfound') {
      note.textContent = `条例Webアーカイブに「${candidate.title}」が見つかりませんでした。`;
    } else if (st.status === 'error') {
      note.textContent = '通信に失敗しました。時間をおいて、もう一度お試しください。';
    } else {
      note.textContent = `「${candidate.title}」が定義した語にも下線を付けます。押したときだけ、条例Webアーカイブから条例を1回読み込みます。`;
    }
    box.appendChild(note);
    return box;
  };

  // テスト用の公開
  ext._parentDefinitionInternals = { pickWholeScopeDefinitions };

})(window.egovExt);
