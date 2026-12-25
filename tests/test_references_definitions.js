/**
 * tests/test_references_definitions.js
 *
 * 当該例規内参照（local_ref.js）と定義語（definition.js）の回帰テスト。
 * 条例DBの2つの本文形式（g-reiki 形式の div[id^="l"]、d1-law 形式の div[id^="h:"]）を
 * 実データの形に似せた断片で再現し、参照の検出・参照先の解決・定義語の抽出と塗りを検証する。
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
// content.js（オーケストレーター）は自動で走り出すので読み込まない
const scripts = manifest.content_scripts[0].js.filter(f => !f.endsWith('content.js'));

let totalTests = 0;
let passedTests = 0;

async function runTest(name, fn) {
  totalTests++;
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    throw err;
  }
}

/**
 * 本文HTMLを読み込んだページを作り、content.js と同じ順で各機能を適用する。
 * @param {string} bodyHtml - 本文（#content の中身）
 * @param {Object} [settings] - 設定の上書き
 */
async function setupPage(bodyHtml, settings = {}) {
  const html = `<!DOCTYPE html><html><body>
    <div class="reiki-detail"><div class="columns"><div id="content" class="column">${bodyHtml}</div></div></div>
  </body></html>`;
  const dom = new JSDOM(html, {
    url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-000000-00000000',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const w = dom.window;
  w.chrome = { storage: { sync: { get: async () => ({}), set: async () => {} } }, runtime: { onMessage: { addListener() {} } } };
  w.fetch = async () => ({ ok: false, status: 599, json: async () => ({}), text: async () => '' });
  w.requestIdleCallback = undefined;
  scripts.forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  const ext = w.egovExt;
  Object.assign(ext.settings, settings);

  const container = ext.getLawBody();
  ext.buildStructureIndex(container);
  if (ext.settings.horizontal) ext.applyHorizontalConversion();
  if (ext.settings.halfToFull) ext.applyHalfToFullConversion();
  ext.enableExternalLawPreview();
  ext.enableRelatedReikiPreview();
  ext.enableLocalRefs();
  await ext.extractDefinitionsAsync();
  ext.enableDefinitionHighlighting();
  // 直列化されたタスクがすべて終わるまで待つ
  for (let i = 0; i < 200 && Object.values(ext.activeTasks).some(Boolean); i++) {
    await new Promise(r => setTimeout(r, 5));
  }
  return { w, doc: w.document, ext };
}

/**
 * content.js（オーケストレーター）まで読み込み、ページを開いたときと同じ流れで全機能を適用したページを作る。
 * 設定の変更は、ポップアップ・切り替えボタンと同じく SETTINGS_CHANGED のメッセージで渡せる（send）。
 * @param {string} bodyHtml
 * @param {Object} [options]
 * @param {Object} [options.settings] - 保存済みの設定（読み込んだときの設定）
 * @param {string} [options.url] - ページの URL（?keyword= 付きで開く試験用）
 * @param {Function} [options.onLoad] - スクリプトを読み込んだ直後・最初の適用の前に呼ぶ（ext, sendNow）。
 *   sendNow は設定の変更をその場で渡す（適用の途中に割り込ませる試験用）
 */
async function setupFullPage(bodyHtml, options = {}) {
  const html = `<!DOCTYPE html><html><body>
    <div class="reiki-detail"><div class="columns"><div id="content" class="column">${bodyHtml}</div></div></div>
  </body></html>`;
  const dom = new JSDOM(html, {
    url: options.url || 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-000000-00000000',
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const w = dom.window;
  const listeners = [];
  const saved = options.settings ? { egovSettings: options.settings } : {};
  w.chrome = {
    storage: { sync: { get: async () => saved, set: async () => {} }, onChanged: { addListener() {} } },
    runtime: { onMessage: { addListener(fn) { listeners.push(fn); } } }
  };
  w.fetch = async () => ({ ok: false, status: 599, json: async () => ({}), text: async () => '' });
  w.requestIdleCallback = undefined;
  manifest.content_scripts[0].js.forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  const ext = w.egovExt;
  const sendNow = (patch) => {
    listeners.forEach(fn => fn({ type: 'SETTINGS_CHANGED', settings: Object.assign({}, ext.settings, patch) }));
  };
  if (options.onLoad) options.onLoad(ext, sendNow);
  const idle = async () => {
    for (let i = 0; i < 400; i++) {
      await new Promise(r => setTimeout(r, 5));
      if (!Object.values(ext.activeTasks).some(Boolean) && i > 20) {
        await new Promise(r => setTimeout(r, 20));
        if (!Object.values(ext.activeTasks).some(Boolean)) return;
      }
    }
  };
  await idle();
  const send = async (patch) => {
    sendNow(patch);
    await idle();
  };
  return { w, doc: w.document, ext, send, idle };
}

/**
 * collectLeafBlocks の以前の書き方（候補ごとに closest() で祖先をさかのぼる）。
 * 速い書き方に変えたあとも、集める要素とその順が同じであることを確かめるための参照実装。
 */
  function referenceCollectLeafBlocks(ext, document, container, options = {}) {
    if (!container) return [];

    const {
      includeInlineAsCandidate = false,
      excludedSelector = null,
      isPartialTarget = false
    } = options;

    const candidateSelector = includeInlineAsCandidate
      ? 'div, p, h1, h2, h3, h4, h5, h6, li, td, th, span, a'
      : ext.BLOCK_SELECTOR;

    let candidates = [];
    if (container.matches && container.matches(candidateSelector)) {
      candidates.push(container);
    }
    const queryMatches = ext.deepQuerySelectorAll(container, candidateSelector);
    candidates = candidates.concat(Array.from(queryMatches));

    const titlebar = document.getElementById('titlebar');
    // 吹き出しの中身そのものを対象にした呼び出し（表記の変換）では、吹き出しの中を除外しない
    const containerInPopup = !!(container.closest && container.closest('.egov-ext-popup'));

    return candidates.filter(el => {
      // 拡張機能自作UI内の要素は除外
      if (el.closest && (
        el.closest('.egov-ext-header-container') ||
        el.closest('#egov-ext-return') ||
        (!containerInPopup && el.closest('.egov-ext-popup'))
      )) {
        return false;
      }

      // タイトルバー内の要素は除外
      if (titlebar && (titlebar === el || titlebar.contains(el))) {
        return false;
      }

      // 部分適用（ポップアップ内など）でない場合、目次・サイドバー内の要素を除外
      if (!isPartialTarget && ext.deepClosest(el, '.sidebar, #sidebar, .toc')) {
        return false;
      }

      // 見出しやキャプション等の特定セレクタが指定されている場合の除外
      if (excludedSelector) {
        if (el.matches && el.matches(excludedSelector)) return false;
        if (ext.deepClosest(el, excludedSelector)) return false;
      }

      // アイコンフォント（Material Icons等）やコードブロック要素自体の除外
      if (el.matches && el.matches('.material-icons, [class*="material-icons"], svg, code, pre, script, style')) {
        return false;
      }

      // 末端（leaf）判定: 子要素・子孫にブロック要素が存在しないこと（ネイティブによる高速早期打ち切り）
      return el.querySelector(ext.BLOCK_SELECTOR) === null;
    });
  }

/** 本文中の参照印（span.egov-ext-local-ref）の 文言→参照先ラベル の一覧。 */
function localRefs(doc, root) {
  return Array.from((root || doc).querySelectorAll('.egov-ext-local-ref')).map(el => [el.textContent, el.dataset.egovLocalLabel]);
}

/** d1-law 形式の行。 */
const d1 = (id, text) => `<div id="h:${id}">${text}</div>`;
/** g-reiki 形式の行（見出しは別の p）。 */
const gr = (id, ...ps) => `<div><div id="l${id}">${ps.map(p => `<p>${p}</p>`).join('')}</div></div>`;

const D1_BODY = [
  d1('zA10:::0::1:', '○テスト町施設条例'),
  d1('dH10:::0::1:', '目次'),
  d1('dH52:::0::1:', '第１章　総則（第１条―第３条）'),
  d1('hK20:::1:1', '<b>第１章</b>　総則'),
  d1('hL10:::2:1a', '（目的）'),
  d1('hL20:::2:1', '<b>第１条</b>　この条例は、施設の設置及び管理に関し必要な事項を定めるものとする。'),
  d1('hL10:::2:2a', '（定義）'),
  d1('hL20:::2:2', '<b>第２条</b>　この条例において、次の各号に掲げる用語の意義は、当該各号に定めるところによる。'),
  d1('hL20:::2:2-1', '(１)　利用者　施設を利用する者'),
  d1('hL20:::2:2-2', '(２)　管理者又は運営者　施設の管理を行う者'),
  d1('hL20:::2:2-3', '(３)　個人番号カード　法第２条第７項に規定する個人番号カードをいう。'),
  d1('hL10:::2:3a', '（使用の許可）'),
  d1('hL20:::2:3', '<b>第３条</b>　利用者は、次の各号のいずれかに該当するときは、施設を使用することができない。'),
  d1('hL20:::2:3-1', '(１)　第１条の目的に反するとき。'),
  d1('hL20:::2:3-2', '(２)　前号に掲げるもののほか、管理上支障があるとき。'),
  d1('hL20:::2:3-2p', '２　前項の規定にかかわらず、町長が認めるときは、この限りでない。この場合において、同項第２号の規定は、適用しない。'),
  d1('hL20:::2:3-3p', '３　前２項の規定による許可の申請の手続は、第１条の規定の例により、第２項（第２号に係る部分に限る。）及び第１項第１号の規定によるものとする。'),
  d1('hL10:::2:4a', '（使用料）'),
  d1('hL20:::2:4', '<b>第４条</b>　利用者は、前条の許可を受けたときは、使用料（以下この条において「料金」という。）を納めなければならない。この場合において、料金は、地方自治法（昭和22年法律第67号。以下「法」という。）第225条及び第３項の規定によるほか、第２条第１号の者から徴収する。'),
  d1('hL20:::2:4-2p', '２　料金の額は、次条第１項及び附則第２項の規定による額とし、「第３条第１項」とあるのは「第５条第１項」と読み替えるものとする。'),
  d1('hL10:::2:5a', '（減免）'),
  d1('hL20:::2:5', '<b>第５条</b>　町長は、料金を減免することができる。第１号被保険者については、同法第２条の規定を準用し、同条第１項の例による。'),
  d1('hL20:::2:5-2p', '２　同法及び法の規定にかかわらず、法第１０条の規定は、適用しない。'),
  d1('sO10:::0::1:', '附　則'),
  d1('sL20:::1p', '１　この条例は、公布の日から施行する。'),
  d1('sL20:::2p', '２　前項の規定にかかわらず、第４条の規定は、令和２年４月１日から施行する。'),
  d1('kO10:X::0::1:', '附　則（令和３年条例第１号）'),
  d1('kL20:X:1', '<b>第１条</b>　この条例は、公布の日から施行する。'),
  d1('kL20:X:2', '<b>第２条</b>　附則第１条の規定にかかわらず、改正前の第３条の規定は、なおその効力を有する。')
].join('');

async function main() {
  console.log('\n======================================================');
  console.log('当該例規内参照・定義語 回帰テスト');
  console.log('======================================================');

  console.log('\n--- 1. 当該例規内参照の検出と解決 (local_ref.js) ---');
  const p = await setupPage(D1_BODY);
  const doc = p.doc;
  const byId = (id) => doc.getElementById('h:' + id);

  await runTest('条の見出しの番号は参照にしない（「第１条　この条例は…」）', () => {
    assert.strictEqual(byId('hL20:::2:1').querySelectorAll('.egov-ext-local-ref').length, 0);
  });

  await runTest('目次の「（第１条―第３条）」は参照にしない', () => {
    assert.strictEqual(byId('dH52:::0::1:').querySelectorAll('.egov-ext-local-ref').length, 0);
  });

  await runTest('号の中の「第１条」「前号」を、その条・同じ項の前の号に解決する', () => {
    assert.deepStrictEqual(localRefs(doc, byId('hL20:::2:3-1')), [['第１条', '第１条']]);
    assert.deepStrictEqual(localRefs(doc, byId('hL20:::2:3-2')), [['前号', '第３条第１項第１号']]);
  });

  await runTest('「前項」「同項第２号」を、直前に出た参照から解決する', () => {
    assert.deepStrictEqual(localRefs(doc, byId('hL20:::2:3-2p')), [['前項', '第３条第１項'], ['同項第２号', '第３条第１項第２号']]);
  });

  await runTest('「前２項」、括弧の中の号（「第２項（第２号…）」）、列挙の続き（「及び第１項第１号」）', () => {
    const refs = localRefs(doc, byId('hL20:::2:3-3p'));
    assert.deepStrictEqual(refs, [
      ['前２項', '第３条第１項及び第２項'],
      ['第１条', '第１条'],
      ['第２項', '第３条第２項'],
      ['第１項第１号', '第３条第１項第１号']
    ]);
  });

  await runTest('国の法令（「法第225条及び第３項」）の列挙の続きは自例規の参照にしない', () => {
    const refs = localRefs(doc, byId('hL20:::2:4'));
    assert.deepStrictEqual(refs, [['前条', '第３条'], ['第２条第１号', '第２条第１号']]);
  });

  await runTest('読替え規定の「」の中の文言は参照にしない。「次条第１項」「附則第２項」は解決する', () => {
    const refs = localRefs(doc, byId('hL20:::2:4-2p'));
    assert.deepStrictEqual(refs, [['次条第１項', '第５条第１項'], ['附則第２項', '附則第２項']]);
  });

  await runTest('「第１号被保険者」（複合語）と、「同法」に続く「同条」は参照にしない', () => {
    assert.strictEqual(byId('hL20:::2:5').querySelectorAll('.egov-ext-local-ref').length, 0);
    assert.strictEqual(byId('hL20:::2:5-2p').querySelectorAll('.egov-ext-local-ref').length, 0);
  });

  await runTest('条のない附則の「前項」は附則の項、附則の中の「第４条」は本則の条', () => {
    assert.deepStrictEqual(localRefs(doc, byId('sL20:::2p')), [['前項', '附則第１項'], ['第４条', '第４条']]);
  });

  await runTest('改正附則の中の「附則第１条」はその附則自身の条。「改正前の第３条」は引かない', () => {
    assert.deepStrictEqual(localRefs(doc, byId('kL20:X:2')), [['附則第１条', '附則第１条']]);
  });

  await runTest('吹き出しの中身は参照先の単位（項なら項の行と号）', () => {
    const span = Array.from(byId('hL20:::2:3-2p').querySelectorAll('.egov-ext-local-ref')).find(e => e.textContent === '前項');
    const content = p.ext.buildLocalRefPreview(span);
    const text = content.textContent.replace(/\s+/g, '');
    assert(text.includes('前項（第３条第１項）'), 'ヘッダーに名前で指した参照の行き先が出る');
    assert(text.includes('次の各号のいずれかに該当するとき'), '第１項の本文が出る');
    assert(text.includes('管理上支障があるとき'), '第１項の号も出る');
    assert(!text.includes('町長が認めるとき'), '第２項は出ない');
  });

  await runTest('号が漢数字の項では、細分（イ）の下の「(1)」を号と取り違えない', async () => {
    const body = [
      gr('000000001', '<span>第1条</span>　<span>次の各号に掲げる額とする。</span>'),
      gr('000000002', '一　甲の額'),
      gr('000000003', 'イ　乙の額'),
      gr('000000004', '(1)　丙の額'),
      gr('000000005', '(2)　丁の額'),
      gr('000000006', '二　戊の額'),
      gr('000000007', '三　前号に掲げる額'),
      gr('000000008', '2　前項第2号の額は、別に定める。')
    ].join('');
    const q = await setupPage(`<div id="primaryInner2">${body}</div>`);
    const refs = localRefs(q.doc);
    assert.deepStrictEqual(refs, [['次の各号', '第１条第１項各号'], ['前号', '第１条第１項第２号'], ['前項第２号', '第１条第１項第２号']]);
  });

  await runTest('条例DBのリンク（g-reiki 形式）は包まずに解決結果だけ持たせる', async () => {
    const body = [
      gr('000000001', '<span id="e1">(趣旨)</span>'),
      gr('000000002', '<span>第1条</span>　<span>この条例は、趣旨を定める。</span>'),
      gr('000000003', '<span>第2条</span>　<span><a href="#e1">前条</a>の規定は、第1条第1項に準じる。</span>')
    ].join('');
    const q = await setupPage(`<div id="primaryInner2">${body}</div>`);
    const a = q.doc.querySelector('a[href="#e1"]');
    assert.strictEqual(a.dataset.egovLocalLabel, '第１条');
    assert.strictEqual(a.querySelectorAll('.egov-ext-local-ref').length, 0, 'リンクの中に印を重ねない');
    assert(q.ext.localRefContains(a, q.doc.getElementById('e1')), 'リンク先（見出し）を含む条として解決される');
  });

  await runTest('参照条文プレビュー設定をOFFにすると印を外す', () => {
    p.ext.disableLocalRefs();
    assert.strictEqual(doc.querySelectorAll('.egov-ext-local-ref').length, 0);
  });

  console.log('\n--- 2. 定義語の抽出と塗り (definition.js) ---');
  const defs = p.ext.definitionMap;

  await runTest('定義の並びの号（「をいう」で終わらない号も）から語を読み、「A又はB」は2語にする', () => {
    assert(defs.has('利用者'), '「(１)　利用者　施設を利用する者」');
    assert(defs.has('管理者') && defs.has('運営者'), '「管理者又は運営者」を2語に分ける');
    assert(defs.has('個人番号カード'), '「号」を含む語も定義語になる');
  });

  await runTest('「以下この条において「X」という」はその条にだけ効く', () => {
    const def = defs.get('料金');
    assert(def && def.scope && def.scope.size === 1, '範囲がその条だけ');
    const inArt4 = byId('hL20:::2:4-2p').querySelectorAll('.egov-definition-word[data-word="料金"]').length;
    const inArt5 = byId('hL20:::2:5').querySelectorAll('.egov-definition-word[data-word="料金"]').length;
    assert(inArt4 > 0, '第４条では塗る');
    assert.strictEqual(inArt5, 0, '第５条では塗らない');
  });

  await runTest('括弧の中に別の括弧書きが先にある宣言も読み、正式名称は括弧の直前の語', () => {
    const def = defs.get('法');
    assert(def, '「法」');
    assert.strictEqual(def.formalName, '地方自治法');
  });

  await runTest('「同法」の「法」は塗らず、単独の「法」だけ塗る（「法第１０条」は国の法令の印に任せる）', () => {
    const line = byId('hL20:::2:5-2p');
    const marks = Array.from(line.querySelectorAll('.egov-definition-word'));
    assert.strictEqual(marks.length, 1, '「同法及び法の規定」の2つめの「法」だけ');
    assert.strictEqual(marks[0].previousSibling.textContent.slice(-2), '及び');
  });

  await runTest('「前項」「第１項」のような参照を定義語にしない（鉤括弧の無い形の厳しい判定）', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この条例で文化財とは、有形の文化的所産をいう。'),
      d1('hL20:::2:1-2p', '２　前項の所有者とは、文化財を所有する者をいう。'),
      d1('hL20:::2:1-3p', '３　この条例において、次に掲げる用語の意義は、当該各号に定めるところによる。'),
      d1('hL20:::2:1-3-1', '(１)　前項　前の項をいう。'),
      d1('hL20:::2:1-3-2', '(２)　管理団体　文化財を管理する団体をいう。')
    ].join(''));
    const m = q.ext.definitionMap;
    assert(m.has('文化財'), '「この条例で文化財とは」の前置きを外して「文化財」');
    assert(!m.has('前項の所有者') && !m.has('前項'), '参照を含む語は採らない');
    assert(m.has('管理団体'));
  });

  await runTest('他の機能の印でテキストが分かれていても、前後の字は行全体で見る（「南風原町」の「町」を塗らない）', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この条例は、テスト町（以下「町」という。）の施設について定める。'),
      d1('hL20:::2:2', '<b>第２条</b>　<span>テスト</span><span>町</span>の施設は、町が管理する。')
    ].join(''));
    const words = Array.from(q.doc.getElementById('h:hL20:::2:2').querySelectorAll('.egov-definition-word')).map(e => e.previousSibling ? e.previousSibling.textContent.slice(-1) : '');
    assert.strictEqual(words.length, 1, '「町が」の1か所だけ塗る');
  });

  console.log('\n--- 3. 国の法令・他例規の名称の読み取り (utils.js / external_law.js / related_reiki.js) ---');

  await runTest('前置きの複数字の助詞は1語として外す（「による改正前の地方税法」の先頭に「る」を残さない）', () => {
    assert.strictEqual(p.ext.cleanPrefixFromLawName('による改正前の地方税法'), '地方税法');
    assert.strictEqual(p.ext.cleanPrefixFromLawName('及び一般廃棄物処理条例'), '一般廃棄物処理条例', '「一般」の「一」を番号として外さない');
    assert.strictEqual(p.ext.cleanPrefixFromLawName('百年記念館条例'), '百年記念館条例');
  });

  await runTest('改正前・廃止前の版の国の法令は引かず、改正法は法令番号があるときだけ題名全体で引く', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この条例は、地方税法（昭和25年法律第226号）第１条の規定に基づき定める。'),
      d1('hL20:::2:2', '<b>第２条</b>　前条の規定による改正前の地方税法第３条の規定は、なおその効力を有する。'),
      d1('hL20:::2:3', '<b>第３条</b>　地方税法等の一部を改正する法律（令和６年法律第４号）第２条の規定による。'),
      d1('hL20:::2:4', '<b>第４条</b>　地方税法等の一部を改正する法律第３条の規定による。')
    ].join(''));
    const names = (id) => Array.from(q.doc.getElementById('h:' + id).querySelectorAll('.egov-ext-law-ref')).map(e => e.dataset.lawName);
    assert.deepStrictEqual(names('hL20:::2:2'), [], '「改正前の地方税法第３条」は引かない');
    assert.deepStrictEqual(names('hL20:::2:3'), ['地方税法等の一部を改正する法律']);
    assert.deepStrictEqual(names('hL20:::2:4'), [], '法令番号の無い改正法は特定できないので引かず、題名の中の「地方税法」も引かない');
  });

  await runTest('改正注記（「(令和四条例二六・追加)」）や地の文の切れ端（「規定する条例」）を他例規にしない', () => {
    const excluded = p.ext._relatedReikiInternals.isExcludedReikiTitle;
    assert(excluded('令和四条例', null, null));
    assert(excluded('平成一九条例', null, null));
    assert(excluded('規定する条例', null, '第１条'));
    assert(excluded('きる規則', null, null));
    assert(excluded('行つた改正前の町税条例', null, '第１条'));
    assert(!excluded('テスト町職員の給与に関する条例', null, '第１条'), '正しい例規名は残す');
    assert(!excluded('テスト町の基準を定める条例', null, '第１条'), '「を定める条例」は例規名の定型');
  });

  await runTest('この例規自身を指す略称（「改正後の◯◯条例（以下「新条例」という。）」）は例規内参照として引く', async () => {
    const q = await setupPage([
      d1('zA10:::0::1:', '○テスト町税条例'),
      d1('hL20:::2:1', '<b>第１条</b>　町税の賦課は、この条例の定めるところによる。'),
      d1('hL20:::2:2', '<b>第２条</b>　町税の税率は、別に定める。'),
      d1('sO10:::0::1:', '附　則'),
      d1('sL20:::1p', '１　この条例は、公布の日から施行する。'),
      d1('kO10:X::0::1:', '附　則（令和３年条例第１号）'),
      d1('kL20:X:1p', '１　この条例による改正後のテスト町税条例（以下「新条例」という。）の規定は、令和３年度分から適用する。'),
      d1('kL20:X:2p', '２　新条例第２条の規定は、改正前のテスト町税条例（以下「旧条例」という。）第２条の規定にかかわらず適用する。')
    ].join(''));
    const line = q.doc.getElementById('h:kL20:X:2p');
    assert.deepStrictEqual(localRefs(q.doc, line), [['第２条', '第２条']], '「新条例第２条」だけを自分の第２条として引く（「旧条例第２条」は引かない）');
    assert.strictEqual(line.querySelectorAll('.egov-ext-related-reiki').length, 0, '「新条例」「旧条例」を他例規にしない');
  });

  console.log('\n--- 4. 等幅の字の並び・吹き出しの表記・読点「，」 ---');

  await runTest('号の見出しは「(1) 」（半角の見出し＋空白で全角2字ぶん）にそろえ、行頭の空白があっても変換する', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　次に掲げる額とする。'),
      d1('hL20:::2:1-1', '  (１)　知事　945,000円'),
      d1('hL20:::2:1-2', '(2)　副知事　100分の1.8'),
      d1('hL20:::2:1-3', '  （３）　教育長'),
      d1('hL20:::2:1-4', '(10)　理事'),
      d1('hL20:::2:1-5', '(１)の２　参与'),
      d1('hL20:::2:1-6', '(4) 監事'),
      d1('hL20:::2:2', '<b>第２条</b>　ただし、 <span>テスト町職員給与条例第４条</span> の例によらない。')
    ].join(''));
    const t = (id) => q.doc.getElementById('h:' + id).textContent.trim();
    assert(t('hL20:::2:1-1').startsWith('(1) 知事　９４５，０００円'), t('hL20:::2:1-1'));
    assert(t('hL20:::2:1-2').startsWith('(2) 副知事　１００分の１．８'), t('hL20:::2:1-2'));
    assert(t('hL20:::2:1-3').startsWith('(3) 教育長'), t('hL20:::2:1-3'));
    // 半角4字の「(10)」と「の」を含む「(1)の2」は全角の空白で全角の字の倍数にする
    assert(t('hL20:::2:1-4').startsWith('(10)　理事'), t('hL20:::2:1-4'));
    assert(t('hL20:::2:1-5').startsWith('(1)の2　参与'), t('hL20:::2:1-5'));
    assert(t('hL20:::2:1-6').startsWith('(4) 監事'), '変換済みの形は変えない: ' + t('hL20:::2:1-6'));
    assert(t('hL20:::2:2').includes('ただし、テスト町職員給与条例第４条の例'), '和文の字の間の半角空白を取り除く: ' + t('hL20:::2:2'));

    // 字の幅がまちまちなフォントでも揃うよう、見出しと空白を全角N字ぶんの箱に入れる
    const box = (id) => q.doc.getElementById('h:' + id).querySelector('.egov-ext-item-head');
    assert.strictEqual(box('hL20:::2:1-1').textContent, '(1) ');
    assert.strictEqual(box('hL20:::2:1-1').style.minWidth, '2em');
    assert.strictEqual(box('hL20:::2:1-4').textContent, '(10)　');
    assert.strictEqual(box('hL20:::2:1-4').style.minWidth, '3em');
    assert.strictEqual(box('hL20:::2:1-5').style.minWidth, '4em');
    assert.strictEqual(box('hL20:::2:1-6').textContent, '(4) ', '変換済みの形でも箱に入れる');
    assert.strictEqual(q.doc.getElementById('h:hL20:::2:1-1').querySelectorAll('.egov-ext-item-head').length, 1, '箱を二重にしない');
  });

  await runTest('g-reiki 形式の見出しと空白が別のノードでも「(1) 」にし、行の途中の「(1)」は見出しにしない', async () => {
    const q = await setupPage([
      gr('000000001', '<span>第１条</span>　次に掲げる額とする。'),
      gr('000000002', '<span id="e000000011">(1)</span>　<span>知事の額</span>'),
      gr('000000003', '<span id="e000000012">二</span>　<span>副知事の額</span>'),
      gr('000000004', '<span>２</span>　<span>前項第１号</span>(1)の額は、別に定める。')
    ].join(''));
    const t = (id) => q.doc.getElementById('l' + id).textContent.trim();
    assert(t('000000002').startsWith('(1) 知事の額'), t('000000002'));
    assert(t('000000003').startsWith('(2) 副知事の額'), t('000000003'));
    assert(t('000000004').includes('前項第１号（１）の額'), '行の途中は全角のまま: ' + t('000000004'));
    // 別のノードにあった空白も見出しの箱に入る
    const box = q.doc.getElementById('l000000002').querySelector('.egov-ext-item-head');
    assert(box && box.textContent === '(1) ', box && box.textContent);
    assert(!q.doc.getElementById('l000000004').querySelector('.egov-ext-item-head'), '行の途中は箱に入れない');
  });

  await runTest('吹き出しの中身にも横書き・半角→全角の変換をかける（他例規・国の法令の本文）', () => {
    const el = p.ext.ensurePopupEl(null, 'egov-ext-popup egov-ext-popup--related-reiki');
    const body = p.doc.createElement('div');
    body.innerHTML = '<div style="text-indent:-1.0em;padding-left:1.0em">３　国家公務員退職手当法（昭和28年法律第182号）第二条に規定する者</div>';
    p.ext.setPopupContent(el, body);
    const text = el.textContent;
    assert(text.includes('昭和２８年法律第１８２号'), text);
    assert(text.includes('第２条'), text);
  });

  await runTest('改正条例の附則の「第１条の規定による改正後の」は、この例規の第１条にしない', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この条例は、目的を定める。'),
      d1('hL20:::2:2', '<b>第２条</b>　額は、別に定める。'),
      d1('sO10:::0::1:', '附　則'),
      d1('sL20:::1p', 'この条例は、公布の日から施行する。'),
      d1('kO10:X::0::1:', '附　則（令和３年条例第１号）'),
      d1('kL20:X:1p', '１　この条例は、公布の日から施行する。'),
      d1('kL20:X:2p', '２　第１条の規定による改正後の第２条の規定は、令和３年４月１日から適用する。')
    ].join(''));
    assert.deepStrictEqual(localRefs(q.doc, q.doc.getElementById('h:kL20:X:2p')), [['第２条', '第２条']], '「改正後の第２条」だけを引く');
  });

  await runTest('読点に「，」を使う例規でも定義を読む（「Xとは，…をいう」「において，」）', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この条例において，遺児とは，災害により保護者を失った児童をいう。'),
      d1('hL20:::2:2', '<b>第２条</b>　この条において，「年金」とは，遺児に支給する給付をいう。')
    ].join(''));
    const m = q.ext.definitionMap;
    assert(m.has('遺児'), '「遺児とは，」');
    assert(m.has('年金') && m.get('年金').scope && m.get('年金').scope.size === 1, '「この条において，」の範囲');
  });

  await runTest('定義語の正式名称は略称のときだけ出す（並列の最後の語・別の語を出さない）', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　テスト町運営協議会（以下「協議会」という。）を置く。主幹教諭及び保育教諭（以下「保育教諭等」という。）を置く。宿泊室（以下「個室」という。）を設ける。'),
      d1('hL20:::2:2', '<b>第２条</b>　協議会、保育教諭等及び個室について定める。')
    ].join(''));
    const m = q.ext.definitionMap;
    assert.strictEqual(m.get('協議会').formalName, 'テスト町運営協議会');
    assert.strictEqual(m.get('保育教諭等').formalName, '', '並列の最後の語「保育教諭」は出さない');
    assert.strictEqual(m.get('個室').formalName, '', '略称でない語「宿泊室」は出さない');
  });

  console.log('\n--- 5. 吹き出しからの移動・元の位置へ戻る・定義語一覧を閉じる ---');
  // 前の節で参照の機能を切っているので、ページを作り直す
  const p5 = await setupPage(D1_BODY);
  const doc5 = p5.doc;
  const byId5 = (id) => doc5.getElementById('h:' + id);

  await runTest('例規内参照の吹き出しの「ジャンプ」で参照先へ移動し、画面下のボタンで元の行へ戻れる', () => {
    const w = p5.w;
    const scrolled = [];
    w.Element.prototype.scrollIntoView = function() { scrolled.push(this); };
    let scrolledBy = null;
    w.scrollBy = (opts) => { scrolledBy = opts; };
    // 読んでいた行（画面の上端付近）は第５条の行とする
    const reading = byId5('hL20:::2:5');
    p5.ext.getLawBody().getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 });
    doc5.elementFromPoint = () => reading;

    const span = Array.from(byId5('hL20:::2:3-2p').querySelectorAll('.egov-ext-local-ref')).find(e => e.textContent === '前項');
    const content = p5.ext.buildLocalRefPreview(span);
    const btn = content.querySelector('.egov-ext-popup-jump-btn');
    assert(btn, '見出しにジャンプボタンがある');
    btn.click();
    assert.strictEqual(scrolled[0], byId5('hL20:::2:3'), '第３条第１項の最初の行へ移動する');

    const back = doc5.querySelector('#egov-ext-return .egov-ext-return-btn');
    assert(back, '戻るボタンが出る');
    assert(back.textContent.includes('第５条第１項へ戻る'), back.textContent);
    assert(back.closest('#egov-ext-header-container'), '右下の入れ物の中に出す');
    assert(!doc5.getElementById('egov-ext-status-badge'), '「ひもとき稼働中」の状態バッジは出さない');
    // 設定の反映等で呼び直されても戻るボタンは1つだけ残る
    p5.ext.renderReturnButton();
    assert.strictEqual(doc5.querySelectorAll('#egov-ext-return').length, 1, '呼び直しても1つだけ');
    back.ownerDocument.querySelector('#egov-ext-return .egov-ext-return-btn').click();
    assert(scrolledBy && typeof scrolledBy.top === 'number', '控えた行へ戻る');
    assert(!doc5.getElementById('egov-ext-return'), '戻り先が無くなればボタンを消す');
    assert(!doc5.getElementById('egov-ext-header-container'), '空になった右下の入れ物も消す');
    delete doc5.elementFromPoint;
  });

  await runTest('定義語の吹き出しに「定義へ」ボタンを出し、定義している行へ移動する', async () => {
    const w = p5.w;
    const scrolled = [];
    w.Element.prototype.scrollIntoView = function() { scrolled.push(this); };
    const word = doc5.querySelector('.egov-definition-word[data-word="利用者"]');
    assert(word, '「利用者」が塗られている');
    word.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));
    const tip = p5.ext.definitionTooltipEl;
    assert(tip && tip.classList.contains('visible'), '吹き出しが出る');
    const btn = tip.querySelector('.egov-ext-popup-jump-btn');
    assert(btn && btn.textContent.includes('定義へ'), '「定義へ」ボタンがある');
    btn.click();
    assert.strictEqual(scrolled[0], byId5('hL20:::2:2-1'), '定義している号の行へ移動する');
    assert(!tip.classList.contains('visible'), '移動したら吹き出しを閉じる');
    p5.ext.clearReturnStack();
  });

  await runTest('定義語一覧は、一覧の外をクリックしたとき・Esc キーで閉じる（一覧の中のクリックでは閉じない）', () => {
    const w = p5.w;
    p5.ext.updateDefinitionSidebar();
    const openBtn = doc5.querySelector('.egov-ext-definition-sidebar-btn');
    const sidebar = doc5.querySelector('.egov-ext-definition-sidebar');
    const isOpen = () => sidebar.classList.contains('open') && doc5.body.classList.contains('egov-ext-sidebar-open');
    openBtn.click();
    assert(isOpen(), 'ボタンで開く');
    sidebar.querySelector('.egov-ext-definition-sidebar-body').click();
    assert(isOpen(), '一覧の中のクリックでは閉じない');
    byId5('hL20:::2:1').click();
    assert(!isOpen(), '本文をクリックすると閉じる');
    openBtn.click();
    assert(isOpen());
    doc5.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!isOpen(), 'Esc キーで閉じる');
  });

  await runTest('定義語一覧の条文は開いたときに写す（下線を付ける前に一覧を作っても下線が出る）。写しに id を残さない', async () => {
    // 全機能の掛け直しと同じ順: 定義語の抽出 → 一覧を作る → 下線を付ける（分割処理）
    const q = await setupPage(D1_BODY, { definition: false });
    q.ext.settings.definition = true;
    await q.ext.extractDefinitionsAsync();
    q.ext.updateDefinitionSidebar();
    q.ext.enableDefinitionHighlighting();
    for (let i = 0; i < 200 && Object.values(q.ext.activeTasks).some(Boolean); i++) {
      await new Promise(r => setTimeout(r, 5));
    }
    const items = Array.from(q.doc.querySelectorAll('.egov-ext-definition-sidebar .egov-ext-sidebar-item'));
    assert(items.length > 0, '一覧に項目がある');
    const item = items.find(it => it.querySelector('summary').textContent.includes('利用者'));
    assert(item, '「利用者」の項目がある');
    item.open = true;
    item.dispatchEvent(new q.w.Event('toggle'));
    const content = item.querySelector('.egov-ext-sidebar-content');
    assert(content.textContent.includes('施設を利用する者'), '定義している行を写す');
    assert(content.querySelector('.egov-ext-item-head'), '号の見出しの整形も写る');
    // 定義している行（「(1)　利用者　…」）には下線が1つある。一覧を作った時点で写すと 0 になっていた
    const original = q.doc.getElementById('h:hL20:::2:2-1');
    assert(original.querySelectorAll('.egov-definition-word').length > 0);
    assert.strictEqual(content.querySelectorAll('.egov-definition-word').length, original.querySelectorAll('.egov-definition-word').length);
    assert.strictEqual(q.doc.querySelectorAll('.egov-ext-definition-sidebar [id]').length, 0, '写しに id を残さない');
  });

  console.log('\n--- 6. 読替表・当該各号・章スコープ・省令略称正式名称の回帰テスト ---');

  await runTest('「当該各号」が「次の各号」と同様に当該項の各号へ解決される', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　支給額は、次の各号に掲げる区分に応じ、それぞれ当該各号に定める額とする。'),
      d1('hL20:::2:1-1', '(１)　通所系サービス　10万円'),
      d1('hL20:::2:1-2', '(２)　入所系サービス　20万円')
    ].join(''));
    const spans = Array.from(q.doc.querySelectorAll('.egov-ext-local-ref'));
    const tsugi = spans.find(e => e.textContent === '次の各号');
    const tougai = spans.find(e => e.textContent === '当該各号');
    assert(tsugi, '「次の各号」が検出される');
    assert(tougai, '「当該各号」が検出される');
    assert.strictEqual(tougai.dataset.egovLocalLabel, '第１条各号');
    assert.strictEqual(tougai.dataset.egovLocalTarget, tsugi.dataset.egovLocalTarget);
  });

  await runTest('「この章において」の定義は同じ章の条だけに効き、別の章には効かない', async () => {
    const q = await setupPage([
      d1('hL20:::1', '<b>第１章　総則</b>'),
      d1('hL20:::1:1', '<b>第１条</b>　この章において「対象施設」とは、市立保育所をいう。'),
      d1('hL20:::1:2', '<b>第２条</b>　対象施設の管理は、市長が行う。'),
      d1('hL20:::2', '<b>第２章　雑則</b>'),
      d1('hL20:::2:3', '<b>第３条</b>　対象施設の周辺環境を保全する。')
    ].join(''));
    const def = q.ext.definitionMap.get('対象施設');
    assert(def && def.scope, '章スコープが設定される');
    assert(def.scope.has('m/1') && def.scope.has('m/2'), '第1章の第1条・第2条が含まれる');
    assert(!def.scope.has('m/3'), '第2章の第3条は含まれない');
    const art2Word = q.doc.getElementById('h:hL20:::1:2').querySelector('.egov-definition-word[data-word="対象施設"]');
    const art3Word = q.doc.getElementById('h:hL20:::2:3').querySelector('.egov-definition-word[data-word="対象施設"]');
    assert(art2Word, '同じ章の第2条ではハイライトされる');
    assert(!art3Word, '別の章の第3条ではハイライトされない');
  });

  await runTest('読替表（読み替えられる字句／次の表の…字句に読み替える）内の条番号や定義宣言が本則を汚染しない', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　この要綱は、住宅の管理について定める。'),
      d1('hL20:::2:2', '<b>第２条</b>　前条の規定を準用する。この場合において、次の表の左欄に掲げる規定中同表の中欄に掲げる字句は、それぞれ同表の右欄に掲げる字句に読み替えるものとする。'),
      '<table><tr><th>読み替えられる規定</th><th>読み替えられる字句</th><th>読み替える字句</th></tr>' +
        '<tr><td>第１条</td><td>住宅</td><td>特定公共賃貸住宅（以下「特公賃」という。）</td></tr>' +
        '<tr><td>第４条第１項</td><td>前条</td><td>第１条</td></tr></table>',
      d1('hL20:::2:3', '<b>第３条</b>　前条の規定により特公賃を管理する。')
    ].join(''));
    // 読替表内の「特公賃」が全体定義として登録されないこと
    assert(!q.ext.definitionMap.has('特公賃'), '読替表内の「以下「特公賃」という。」は全体定義にしない');
    // 第3条の「前条」が読替表内の「第4条」に惑わされず第2条を指すこと
    const art3Ref = q.doc.getElementById('h:hL20:::2:3').querySelector('.egov-ext-local-ref');
    assert(art3Ref, '第3条の「前条」が検出される');
    assert.strictEqual(art3Ref.dataset.egovLocalLabel, '第２条');
  });

  await runTest('定義語の正式名称抽出：省令基準略称（サービス省令）・並列後の法令名（法及び介護保険法施行規則）', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　介護保険法（平成９年法律第123号。以下「法」という。）及び介護保険法施行規則（平成11年厚生省令第36号。以下「省令」という。）並びに指定居宅サービス等の事業の人員、設備及び運営に関する基準（平成11年厚生省令第37号。以下「サービス省令」という。）に基づき定める。')
    ].join(''));
    const m = q.ext.definitionMap;
    assert.strictEqual(m.get('法').formalName, '介護保険法');
    assert.strictEqual(m.get('省令').formalName, '介護保険法施行規則');
    assert.strictEqual(m.get('サービス省令').formalName, '指定居宅サービス等の事業の人員、設備及び運営に関する基準');
  });

  await runTest('cleanPrefixFromLawName が実在例規題名（三条市・かすみがうら市・条例、規則及び規程・小、中学校・括弧注記付き等）を破壊しない', async () => {
    const q = await setupPage(d1('hL20:::2:1', '<b>第１条</b>　本文。'));
    const realTitles = [
      '三条市介護保険条例',
      'かすみがうら市営土地改良事業の経費の賦課徴収に関する条例',
      '宇土市条例、規則及び規程の公布等に関する条例',
      '秋田市立小、中学校管理規則施行規程',
      '知名町給水条例施行規程(平成10年3月26日規程第1号)',
      '企業職員に適用される地方公営企業法等の規定の読替えに関する規程',
      '人事記録に関する規則の実施規程',
      '京都府府立学校の教育職員の給与等の特別措置に関する条例施行規則',
      '新庄市新庄都市計画下水道事業受益者負担に関する条例施行規程'
    ];
    for (const title of realTitles) {
      assert.strictEqual(q.ext.cleanPrefixFromLawName(title), title, `実在例規題名が破損しない: ${title}`);
    }
    assert.strictEqual(
      q.ext.cleanPrefixFromLawName('前項の規定により三条市介護保険条例'),
      '三条市介護保険条例'
    );
  });

  console.log('\n--- 7. 実サイト検証で見つかったエッジケースの回帰テスト ---');

  await runTest('国の法令の単独リンク化が「個人情報の保護に関する法律施行条例」等を途中切断しない', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　個人情報の保護に関する法律（平成15年法律第57号）第106条第1項の規定により審議会を置く。'),
      d1('hL20:::2:2', '<b>第２条</b>　個人情報の保護に関する法律施行条例（令和4年兵庫県条例第44号。以下「個人情報保護法施行条例」という。）第3条第1項及び個人情報の保護に関する法律の施行に関する条例第2条の規定に基づく事項を調査審議する。')
    ].join(''));
    const art2 = q.doc.getElementById('h:hL20:::2:2');
    const docLinks = Array.from(art2.querySelectorAll('.egov-ext-law-doc-link'));
    assert.strictEqual(docLinks.length, 0, '自治体施行条例名の一部を国の法令単独リンクに切断しない');
    const related = Array.from(art2.querySelectorAll('.egov-ext-related-reiki'));
    assert(
      related.some(el => el.dataset.reikiTitle === '個人情報の保護に関する法律施行条例'),
      '「個人情報の保護に関する法律施行条例」がフルネームで自治体例規として検出される'
    );
    assert(
      related.some(el => el.dataset.reikiTitle === '個人情報の保護に関する法律の施行に関する条例'),
      '「個人情報の保護に関する法律の施行に関する条例」がフルネームで自治体例規として検出される'
    );
  });

  await runTest('?keyword= 検索ハイライト（span.query）があっても国の法令・他例規・例規内参照が途中切断されない', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<b>第１条</b>　行政機関の保有する情報の<span class="query">公開</span>に関する法律（平成11年法律第42号）第5条第1号及び札幌市情報<span class="query">公開</span>条例（平成11年条例第41号）第2条第1項による。この場合において、<span class="query">第</span>2条の規定を準用する。'),
      d1('hL20:::2:2', '<b>第２条</b>　この条例は、<span class="query">公開</span>請求の手続を定める。')
    ].join(''));
    const art1 = q.doc.getElementById('h:hL20:::2:1');
    const extLaw = art1.querySelector('.egov-ext-law-ref');
    assert(extLaw, '国の引用法令が検出される');
    assert.strictEqual(extLaw.dataset.lawName, '行政機関の保有する情報の公開に関する法律');
    const related = art1.querySelector('.egov-ext-related-reiki');
    assert(related, '同一自治体の別例規が検出される');
    assert.strictEqual(related.dataset.reikiTitle, '札幌市情報公開条例');
    const localRef = art1.querySelector('.egov-ext-local-ref');
    assert(localRef, 'span.query で分断された例規内参照も検出される');
    assert.strictEqual(localRef.dataset.egovLocalLabel, '第２条');
    assert(art1.querySelectorAll('span.query').length >= 3, '処理後に検索キーワードの span.query が再適用される');
  });

  await runTest('字下げ補正 OFF（disableIndentConversion）時に margin-top / margin-bottom が残留しない', async () => {
    const q = await setupPage([
      d1('hL20:::2:1', '<p>第１条　テスト条文です。</p>'),
      d1('hL20:::2:1-1', '<p>(1)　テスト号です。</p>')
    ].join(''));
    const line1 = q.doc.getElementById('h:hL20:::2:1');
    const p1 = line1.querySelector('p');
    q.ext.processIndentForElement(line1);
    assert.strictEqual(p1.style.marginTop, '1em');
    assert.strictEqual(p1.style.marginBottom, '0px');
    q.ext.disableIndentConversion();
    assert.strictEqual(p1.style.marginTop, '', 'margin-top が完全に除去される');
    assert.strictEqual(p1.style.marginBottom, '', 'margin-bottom が完全に除去される');
    assert.strictEqual(p1.style.paddingLeft, '', 'padding-left が完全に除去される');
  });

  await runTest('行間設定の表示・プレビュー・実適用値が 1.85 / 2.1 で一致する', async () => {
    const popupHtml = fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8');
    const optionsHtml = fs.readFileSync(path.join(ROOT, 'options.html'), 'utf8');
    const optionsJs = fs.readFileSync(path.join(ROOT, 'js/options.js'), 'utf8');
    assert(popupHtml.includes('ゆったり (1.85)') && popupHtml.includes('広め (2.1)'), 'popup.html の行間表記が一致');
    assert(optionsHtml.includes('ゆったり (1.85)') && optionsHtml.includes('広め (2.1)'), 'options.html の行間表記が一致');
    assert(optionsJs.includes("relaxed: '1.85'") && optionsJs.includes("loose: '2.1'"), 'options.js のプレビュー行間値が一致');
  });

  console.log('\n--- 検索語ナビ (query_nav.js) ---');
  const QN_BODY = [
    d1('hL20:::1:1', '<b>第１条</b>　この条例は、情報の<span class="query">公開</span>に関し必要な事項を定める。'),
    d1('hL20:::2:1', '<b>第２条</b>　実施機関は、<span class="query">公文書</span>の<span class="query">公開</span>を請求した者に通知する。'),
    d1('hL20:::3:1', '<b>第３条</b>　前条の規定による<span class="query">公開</span>は、無料とする。')
  ].join('');
  const QN_URL = 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-000000-00000000?keyword=%E5%85%AC%E9%96%8B&keyword=%E5%85%AC%E6%96%87%E6%9B%B8%E3%80%80%E5%85%AC%E9%96%8B';

  await runTest('検索語: URL の keyword をすべて読む（語ごとに並ぶ形・空白区切り・重複を除く）', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    assert.deepStrictEqual(Array.from(q.ext.getQueryKeywords()), ['公開', '公文書']);
  });

  await runTest('検索語ナビ: 語ごとの件数・前へ／次へ（端で回る）・語を押すとその語だけ・n と Shift+N', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    const { doc, ext, w } = q;
    const bar = doc.getElementById('egov-ext-query-nav');
    assert(bar, '?keyword= で開くと欄が出る');
    const chips = () => Array.from(bar.querySelectorAll('.egov-ext-query-nav-word'))
      .map(c => `${c.dataset.word}:${c.querySelector('.egov-ext-query-nav-count').textContent}`);
    const pos = () => bar.querySelector('.egov-ext-query-nav-pos').textContent;
    const current = () => {
      const el = doc.querySelector('span.query.egov-ext-query-current');
      return el ? el.closest('[id^="h:"]').id + ':' + el.textContent : null;
    };
    assert.deepStrictEqual(chips(), ['公開:3', '公文書:1']);
    assert.strictEqual(pos(), '– / 4', '初めは何件目でもない');
    bar.querySelector('.egov-ext-query-nav-next').click();
    assert.strictEqual(pos(), '1 / 4');
    assert.strictEqual(current(), 'h:hL20:::1:1:公開');
    bar.querySelector('.egov-ext-query-nav-prev').click();
    assert.strictEqual(pos(), '4 / 4', '最初の前は最後に回る');
    assert.strictEqual(current(), 'h:hL20:::3:1:公開');
    assert.strictEqual(doc.querySelectorAll('.egov-ext-query-current').length, 1, '今の1件の印は1つだけ');

    // 語を押すと、その語だけをたどる
    bar.querySelector('.egov-ext-query-nav-word[data-word="公文書"]').click();
    assert.strictEqual(pos(), '– / 1', '今の1件が別の語なら、その語の何件目でもない');
    assert.strictEqual(current(), null);
    bar.querySelector('.egov-ext-query-nav-next').click();
    assert.strictEqual(current(), 'h:hL20:::2:1:公文書');
    assert.strictEqual(pos(), '1 / 1');
    // もう一度押すと全部に戻り、今の1件から続ける
    bar.querySelector('.egov-ext-query-nav-word[data-word="公文書"]').click();
    assert.strictEqual(pos(), '2 / 4');

    // キー: n で次、Shift+N で前。入力欄で打っているときは横取りしない
    const key = (k, opts = {}, target = doc.body) => target.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, opts)));
    key('n');
    assert.strictEqual(current(), 'h:hL20:::2:1:公開');
    key('N', { shiftKey: true });
    assert.strictEqual(current(), 'h:hL20:::2:1:公文書');
    const input = doc.createElement('input');
    doc.body.appendChild(input);
    key('n', {}, input);
    assert.strictEqual(current(), 'h:hL20:::2:1:公文書', '入力欄の n では動かない');
    key('n', { ctrlKey: true });
    assert.strictEqual(current(), 'h:hL20:::2:1:公文書', 'Ctrl+N では動かない');
  });

  await runTest('検索語ナビ: span.query が付け直されても今の1件を引き継ぐ・吹き出しの写しは数えない', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    const { doc, ext } = q;
    const bar = doc.getElementById('egov-ext-query-nav');
    bar.querySelector('.egov-ext-query-nav-next').click();
    bar.querySelector('.egov-ext-query-nav-next').click();
    // 定義語・参照の検出と同じく、行の span.query を外して付け直す
    const line = doc.getElementById('h:hL20:::2:1');
    const words = ext.unwrapQuerySpans(line);
    ext.reHighlightKeywords(line, words);
    assert.strictEqual(doc.querySelectorAll('.egov-ext-query-current').length, 0, '付け直すと印は外れる');
    // 吹き出しに行を写しても数えない
    const popup = doc.createElement('div');
    popup.className = 'egov-ext-popup';
    popup.appendChild(line.cloneNode(true));
    doc.body.appendChild(popup);
    ext.setupQueryNav();
    await q.idle();
    assert.strictEqual(bar.querySelector('.egov-ext-query-nav-pos').textContent, '2 / 4', '件数は本文だけ・番目を引き継ぐ');
    const cur = doc.querySelector('.egov-ext-query-current');
    assert(cur && cur.closest('#h\\:hL20\\:\\:\\:2\\:1') && !cur.closest('.egov-ext-popup'), '付け直した要素に印を付け直す');
  });

  await runTest('検索語ナビ: 閉じる・検索語の色「消す」・全体オフ・検索語なしでは出さない', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    const { doc, ext } = q;
    const barOf = () => doc.getElementById('egov-ext-query-nav');
    await q.send({ highlightControl: 'none' });
    assert.strictEqual(barOf(), null, '検索語の色を「消す」にすると出さない');
    await q.send({ highlightControl: 'subtle' });
    assert(barOf(), '戻すと出す');
    barOf().querySelector('.egov-ext-query-nav-next').click();
    await q.send({ global: false });
    assert.strictEqual(barOf(), null, '全体オフで取り除く');
    assert.strictEqual(doc.querySelectorAll('.egov-ext-query-current').length, 0, '今の1件の印も外す');
    await q.send({ global: true });
    assert(barOf(), '全体オンで戻る');
    barOf().querySelector('.egov-ext-query-nav-close').click();
    assert.strictEqual(barOf(), null, '×で閉じる');
    await q.send({ dim: false });
    ext.setupQueryNav();
    await q.idle();
    assert.strictEqual(barOf(), null, '閉じたページでは出し直さない');

    const plain = await setupFullPage(QN_BODY);
    assert.strictEqual(plain.doc.getElementById('egov-ext-query-nav'), null, '?keyword= が無ければ出さない');
  });

  await runTest('検索語ナビ: 設定「検索語ナビ」のオン・オフは本文を掛け直さずに付け外しする', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    const { doc } = q;
    const line = doc.getElementById('h:hL20:::2:1');
    await q.send({ queryNav: false });
    assert.strictEqual(doc.getElementById('egov-ext-query-nav'), null, 'オフで取り除く');
    assert.strictEqual(doc.getElementById('h:hL20:::2:1'), line, '本文の行は描き直さない');
    await q.send({ queryNav: true });
    assert(doc.getElementById('egov-ext-query-nav'), 'オンで戻る');
    assert.strictEqual(doc.getElementById('h:hL20:::2:1'), line);

    const off = await setupFullPage(QN_BODY, { url: QN_URL, settings: { queryNav: false } });
    assert.strictEqual(off.doc.getElementById('egov-ext-query-nav'), null, '読み込んだときにオフなら出さない');
  });

  await runTest('検索語ナビ: 下へスクロールで隠れ、上へスクロールで出る（▲▼で移ったときのスクロールでは隠さない）', async () => {
    const q = await setupFullPage(QN_BODY, { url: QN_URL });
    const { doc, ext, w } = q;
    const bar = doc.getElementById('egov-ext-query-nav');
    const scrollTo = (y) => {
      w.scrollY = y;
      w.dispatchEvent(new w.Event('scroll'));
    };
    const { state, OWN_SCROLL_MS } = ext._queryNavInternals;
    state.suppressUntil = 0;
    scrollTo(0);
    scrollTo(300);
    assert(bar.classList.contains('is-hidden'), '下へスクロールすると隠れる');
    scrollTo(296);
    assert(bar.classList.contains('is-hidden'), '小さな揺れ（閾値未満）では変えない');
    scrollTo(200);
    assert(!bar.classList.contains('is-hidden'), '上へスクロールすると出る');
    scrollTo(500);
    assert(bar.classList.contains('is-hidden'));
    // ▲▼で移ると出し、その直後の（自分の）スクロールでは隠さない
    bar.querySelector('.egov-ext-query-nav-next').click();
    assert(!bar.classList.contains('is-hidden'), '移ると出る');
    scrollTo(900);
    assert(!bar.classList.contains('is-hidden'), '移った直後の下へのスクロールでは隠さない');
    await new Promise(r => setTimeout(r, OWN_SCROLL_MS + 50));
    scrollTo(1300);
    assert(bar.classList.contains('is-hidden'), 'その後の利用者のスクロールでは隠れる');
    // 隠れているときに欄の中へフォーカスが来たら出す
    bar.querySelector('.egov-ext-query-nav-next').focus();
    assert(!bar.classList.contains('is-hidden'), 'Tab で来たら出る');
    scrollTo(1800);
    assert(!bar.classList.contains('is-hidden'), '欄の中にフォーカスがあるあいだは隠さない');
  });

  console.log('\n--- 参照元の逆引き (backref.js)・切り替えボタン (quick_toggle.js) ---');
  const waitTasks = async (ext) => {
    for (let i = 0; i < 200 && Object.values(ext.activeTasks).some(Boolean); i++) {
      await new Promise(r => setTimeout(r, 5));
    }
  };
  const br = await setupPage(D1_BODY);
  br.ext.enableBackrefs();
  await waitTasks(br.ext);
  const brLine = (id) => br.doc.getElementById('h:' + id);
  const badgeOf = (id) => brLine(id).querySelector('.egov-ext-backref-btn');
  const listOf = (id) => {
    const content = br.ext._backrefInternals.buildBackrefList(badgeOf(id));
    return Array.from(content.querySelectorAll('.egov-ext-backref-path')).map(e => e.textContent);
  };

  await runTest('参照先の条・項・号の最初の行に、参照元の数の印を付ける', () => {
    assert.deepStrictEqual(listOf('hL20:::2:1'), ['第３条第１項第１号', '第３条第３項']);
    assert.strictEqual(badgeOf('hL20:::2:1').textContent, '↩2');
    // 号への参照（「前号」「第１項第１号」）は号の行に
    assert.deepStrictEqual(listOf('hL20:::2:3-1'), ['第３条第１項第２号', '第３条第３項']);
    // 条全体（「前条」）と第１項（「前項」「前２項」）への参照は、条の頭の行にまとめて数える
    assert.deepStrictEqual(listOf('hL20:::2:3'), ['第３条第２項', '第３条第３項', '第４条第１項']);
    assert.strictEqual(badgeOf('hL20:::2:3').dataset.egovBackrefLabel, '第３条（第１項を含む）');
  });

  await runTest('自分の中を指す参照（「次の各号」「当該各号」）は数えない', () => {
    assert.strictEqual(badgeOf('hL20:::2:2'), null);
    assert.strictEqual(badgeOf('hL20:::2:2-2'), null);
    // 他の条からの参照（第４条の「第２条第１号」）は数える
    assert.deepStrictEqual(listOf('hL20:::2:2-1'), ['第４条第１項']);
  });

  await runTest('附則からの参照は附則の名前で、改正附則は見出しを付けて出す', () => {
    assert.deepStrictEqual(listOf('hL20:::2:4'), ['附則第２項']);
    assert.deepStrictEqual(listOf('kL20:X:1'), ['附則（令和３年条例第１号）第２条']);
  });

  await runTest('一覧の抜き出しは参照の前後で、行頭の番号を省き参照の語を強調する', () => {
    const content = br.ext._backrefInternals.buildBackrefList(badgeOf('hL20:::2:3'));
    const snippet = content.querySelectorAll('.egov-ext-backref-snippet')[2];
    assert.strictEqual(snippet.querySelector('mark').textContent, '前条');
    assert(snippet.textContent.startsWith('利用者は、前条の許可'), snippet.textContent);
  });

  await runTest('一覧の行の横に、参照元を含む条の全文を出す（参照元の項に印、参照している語を色付き、id は消す）', () => {
    const content = br.ext._backrefInternals.buildBackrefList(badgeOf('hL20:::2:3'));
    const items = Array.from(content.querySelectorAll('.egov-ext-backref-item'));
    // 3件目は第４条第１項の「前条」
    const entry = br.ext._backrefInternals.entryByItem.get(items[2]);
    const preview = br.ext._backrefInternals.buildSourcePreview(entry);
    assert(preview.querySelector('.egov-ext-reference-title').textContent.startsWith('第４条第１項'));
    assert(preview.querySelector('.egov-ext-popup-jump-btn'), '「ジャンプ」ボタンがある');
    const rows = preview.querySelectorAll('.egov-ext-backref-preview-body > *');
    assert.strictEqual(rows.length, 2, '第４条の本文の2行（見出し「（使用料）」は除く）');
    const target = preview.querySelectorAll('.egov-ext-backref-preview-target');
    assert.strictEqual(target.length, 1);
    assert(target[0].textContent.includes('前条の許可'), '参照元の項に印');
    assert.strictEqual(preview.querySelector('.egov-ext-backref-preview-ref').textContent, '前条');
    assert.strictEqual(preview.querySelectorAll('[id]').length, 0);
  });

  await runTest('印は行の末尾に足し、行のテキストの頭（「第１条」）を変えない', () => {
    const line = brLine('hL20:::2:1');
    assert(line.lastElementChild.classList.contains('egov-ext-backref-btn'));
    assert(line.classList.contains('egov-ext-backref-host'));
    assert(/^第１条/.test(line.textContent.trim()));
  });

  await runTest('吹き出しに複製した行からは印を取り除く', () => {
    const pop = br.doc.createElement('div');
    br.ext.setPopupContent(pop, brLine('hL20:::2:1').cloneNode(true));
    assert.strictEqual(pop.querySelectorAll('.egov-ext-backref-btn').length, 0);
    assert(pop.textContent.includes('この条例は'));
  });

  await runTest('印を取り除くと、本文の HTML は印を付ける前と一字一句同じに戻る', async () => {
    const fresh = await setupPage(D1_BODY);
    const body = fresh.ext.getLawBody();
    const before = body.innerHTML;
    fresh.ext.enableBackrefs();
    await waitTasks(fresh.ext);
    assert(body.querySelectorAll('.egov-ext-backref-btn').length > 0);
    fresh.ext.removeBackrefs();
    assert.strictEqual(body.innerHTML, before);
  });

  await runTest('参照元の逆引き・参照条文ポップのどちらかがオフなら印を付けない', async () => {
    const off = await setupPage(D1_BODY, { backref: false });
    off.ext.enableBackrefs();
    await waitTasks(off.ext);
    assert.strictEqual(off.doc.querySelectorAll('.egov-ext-backref-btn').length, 0);
    const offPopup = await setupPage(D1_BODY, { popup: false });
    offPopup.ext.enableBackrefs();
    await waitTasks(offPopup.ext);
    assert.strictEqual(offPopup.doc.querySelectorAll('.egov-ext-backref-btn').length, 0);
  });

  await runTest('切り替えボタンは条文ジャンプの左に並び、押すと設定を保存する', async () => {
    const q = await setupPage(D1_BODY);
    const nav = q.doc.createElement('nav');
    nav.className = 'header navbar';
    nav.innerHTML = '<div class="navbar-menu"><div class="navbar-end"><a class="navbar-item">例規集一覧</a></div></div>';
    q.doc.body.prepend(nav);
    let saved = null;
    q.w.chrome.storage.sync.set = async (v) => { saved = v.egovSettings; };
    q.ext.mountJumpBar();
    q.ext.setupQuickToggles();
    const end = q.doc.querySelector('.navbar-end');
    assert.deepStrictEqual(Array.from(end.children).map(c => c.id || c.textContent), ['egov-ext-quick-toggles', 'egov-ext-jump-container', '例規集一覧']);
    const keys = Array.from(q.doc.querySelectorAll('.egov-ext-quick-btn')).map(b => b.dataset.key);
    assert.deepStrictEqual(keys, ['horizontal', 'dim', 'conjunction', 'definition', 'backref']);
    const dimBtn = q.doc.querySelector('.egov-ext-quick-btn[data-key="dim"]');
    assert.strictEqual(dimBtn.getAttribute('aria-pressed'), 'true');
    dimBtn.click();
    for (let i = 0; i < 50 && !saved; i++) await new Promise(r => setTimeout(r, 5));
    assert(saved && saved.dim === false && saved.horizontal === true, '括弧だけをオフにして保存する');
    assert.strictEqual(dimBtn.getAttribute('aria-pressed'), 'false');
    // 一度付けたら付け直しても1組だけ
    q.ext.setupQuickToggles();
    assert.strictEqual(q.doc.querySelectorAll('#egov-ext-quick-toggles').length, 1);
    // 設定でオフにすると取り除く
    q.ext.settings.quickToggle = false;
    q.ext.setupQuickToggles();
    assert.strictEqual(q.doc.getElementById('egov-ext-quick-toggles'), null);

    // 参照条文ポップがオフのときの「参照元」は、使えない表示にして押しても切り替えない
    q.ext.settings.quickToggle = true;
    q.ext.settings.popup = false;
    q.ext.setupQuickToggles();
    const brBtn = q.doc.querySelector('.egov-ext-quick-btn[data-key="backref"]');
    assert(brBtn.classList.contains('is-unavailable'));
    assert.strictEqual(brBtn.getAttribute('aria-disabled'), 'true');
    assert.strictEqual(brBtn.getAttribute('aria-pressed'), 'false');
    assert(brBtn.getAttribute('data-egov-hint').includes('参照条文ポップ'), '理由をボタンの説明に出す');
    assert(!brBtn.hasAttribute('title'), 'ブラウザ標準の説明（title）とは二重に出さない');
    // マウスを乗せると少し待って説明の札が出て、離すと消える
    const dimHintBtn = q.doc.querySelector('.egov-ext-quick-btn[data-key="dim"]');
    assert(dimHintBtn.getAttribute('data-egov-hint').includes('括弧書きを薄い字に'), '何をするボタンかを書く');
    dimHintBtn.dispatchEvent(new q.w.MouseEvent('mouseover', { bubbles: true }));
    assert(!q.doc.querySelector('#egov-ext-hint.is-visible'), 'すぐには出さない');
    await new Promise(r => setTimeout(r, 400));
    const tip = q.doc.querySelector('#egov-ext-hint.is-visible');
    assert(tip && tip.textContent.includes('括弧書きを薄い字に'), '少し待つと説明が出る');
    assert.strictEqual(dimHintBtn.getAttribute('aria-describedby'), 'egov-ext-hint', '支援技術にも説明を伝える');
    dimHintBtn.dispatchEvent(new q.w.MouseEvent('mouseout', { bubbles: true, relatedTarget: q.doc.body }));
    assert(!q.doc.querySelector('#egov-ext-hint.is-visible'), '離すと消える');
    assert(!dimHintBtn.hasAttribute('aria-describedby'));
    saved = null;
    brBtn.click();
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(saved, null, '押しても保存しない');
    q.ext.settings.popup = true;
    q.ext.setupQuickToggles();
    assert(!brBtn.classList.contains('is-unavailable'));
    assert.strictEqual(brBtn.getAttribute('aria-disabled'), null);
    q.ext.settings.quickToggle = false;
    q.ext.setupQuickToggles();

    // 「/」「Ctrl+K」で条文ジャンプの入力欄へ移る。ほかの入力欄で打っているときは横取りしない
    const input = q.doc.getElementById('egov-ext-jump-input');
    const press = (target, init) => target.dispatchEvent(new q.w.KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, init)));
    input.blur();
    press(q.doc.body, { key: '/' });
    assert.strictEqual(q.doc.activeElement, input, '「/」で入力欄へ');
    input.blur();
    press(q.doc.body, { key: 'k', ctrlKey: true });
    assert.strictEqual(q.doc.activeElement, input, '「Ctrl+K」で入力欄へ');
    const other = q.doc.createElement('textarea');
    q.doc.body.appendChild(other);
    other.focus();
    const ev = new q.w.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });
    other.dispatchEvent(ev);
    assert.strictEqual(q.doc.activeElement, other, 'ほかの入力欄では横取りしない');
    assert.strictEqual(ev.defaultPrevented, false);
  });

  console.log('\n--- 親の条例の定義語 (parent_definition.js) ---');

  const PARENT_BODY = [
    d1('zA10:::0::1:', '○テスト町情報公開条例'),
    d1('hL10:::2:1a', '（定義）'),
    d1('hL20:::2:1', '<b>第１条</b>　この条例において、次の各号に掲げる用語の意義は、当該各号に定めるところによる。'),
    d1('hL20:::2:1-1', '(１)　実施機関　町長、教育委員会及び議会をいう。'),
    d1('hL20:::2:1-2', '(２)　公文書　実施機関の職員が職務上作成した文書をいう。'),
    d1('hL20:::2:2', '<b>第２条</b>　実施機関は、公文書の公開を請求しようとする者（以下この条において「請求者」という。）に対し、必要な情報を提供する。'),
    d1('hL20:::2:3', '<b>第３条</b>　何人も、公文書の公開を請求することができる。'),
    d1('sO10:::0::1:', '附　則'),
    d1('sL20:::1p', '１　この条例において「施行日」とは、公布の日をいう。')
  ].join('');
  const CHILD_BODY = [
    d1('zA10:::0::1:', '○テスト町情報公開条例施行規則'),
    d1('hL10:::2:1a', '（趣旨）'),
    d1('hL20:::2:1', '<b>第１条</b>　この規則は、テスト町情報公開条例（令和元年条例第１号。以下「条例」という。）の施行に関し必要な事項を定める。'),
    d1('hL20:::2:2', '<b>第２条</b>　実施機関は、公文書の公開の請求があったときは、請求者に通知する。'),
    d1('hL20:::2:3', '<b>第３条</b>　この規則において「公文書」とは、町長が保有する文書をいう。')
  ].join('');

  await runTest('別の本文（親の条例）の定義語を読み、条例の全体に効く定義だけを足す', async () => {
    const q = await setupPage(CHILD_BODY);
    const parser = new q.w.DOMParser();
    const pdoc = parser.parseFromString(`<div id="primaryInner2">${PARENT_BODY}</div>`, 'text/html');
    const map = q.ext.extractDefinitionsFromContainer(pdoc.body);
    assert(map.has('実施機関') && map.has('公文書') && map.has('請求者'), '親の条例の定義を読む');
    assert(!map.has('施行日'), '附則の定義は読まない');
    const picked = q.ext._parentDefinitionInternals.pickWholeScopeDefinitions(map, { id: 'c2607-000000-11111111', title: 'テスト町情報公開条例' });
    assert(picked.has('実施機関') && picked.has('公文書'));
    assert(!picked.has('請求者'), '「以下この条において」の定義は足さない');
    assert.strictEqual(picked.get('実施機関').source, 'テスト町情報公開条例　第１条第１号');
    assert.strictEqual(picked.get('実施機関').after, false);
    // 読み終えたら、このページの定義語・構造索引は元のまま
    assert(q.ext.definitionMap.has('条例') || q.ext.definitionMap.has('公文書'), 'このページの定義語は残る');
    assert(q.ext.localRefState.index.articles.has('m/3'), 'このページの構造索引は元のまま');
  });

  await runTest('親の条例は押したときだけ1回取り、規則自身の定義を優先して下線を付ける', async () => {
    const q = await setupPage(CHILD_BODY);
    let fetches = 0;
    q.ext.relatedReikiState.thisReikiTitle = 'テスト町情報公開条例施行規則';
    q.ext.relatedReikiState.aliases.set('条例', 'テスト町情報公開条例');
    q.ext.fetchReikiInfo = async (title) => {
      fetches++;
      assert.strictEqual(title, 'テスト町情報公開条例');
      return { id: 'c2607-000000-11111111', title: 'テスト町情報公開条例', content: `<div id="primaryInner2">${PARENT_BODY}</div>` };
    };
    assert.strictEqual(JSON.stringify(q.ext.findParentOrdinance()), JSON.stringify({ title: 'テスト町情報公開条例', via: 'alias' }));
    q.ext.updateDefinitionSidebar();
    const btn = q.doc.querySelector('.egov-ext-parent-def-btn');
    assert(btn, '定義語一覧に親の条例のボタンが出る');
    assert.strictEqual(fetches, 0, '押すまでは取りに行かない');
    const body = q.ext.getLawBody();
    const marked = () => Array.from(body.querySelectorAll('.egov-definition-word')).map(s => s.dataset.word);
    assert(!marked().includes('実施機関'));

    btn.click();
    for (let i = 0; i < 200 && (q.ext.parentDefinitionState.status !== 'loaded' || Object.values(q.ext.activeTasks).some(Boolean)); i++) {
      await new Promise(r => setTimeout(r, 5));
    }
    assert.strictEqual(fetches, 1, '1回だけ取る');
    assert(marked().includes('実施機関'), '親の条例の定義語に下線');
    const word = Array.from(body.querySelectorAll('.egov-definition-word')).find(s => s.dataset.word === '公文書');
    assert(!q.ext.definitionMap.get('公文書').parentReiki, '規則自身が定義した「公文書」は規則の定義のまま');
    assert(word);
    assert(q.ext.definitionMap.get('実施機関').parentReiki, '「実施機関」は親の条例の定義');
    assert(!q.ext.definitionMap.has('請求者'), '範囲を限った定義は足さない');
    assert(q.doc.querySelector('.egov-ext-parent-def').textContent.includes('1語を加えました'));

    // 定義語を抽出し直しても（全機能の掛け直し）、通信せずに足し直す
    await q.ext.extractDefinitionsAsync();
    assert(q.ext.definitionMap.get('実施機関') && q.ext.definitionMap.get('実施機関').parentReiki);
    assert.strictEqual(fetches, 1);
  });

  await runTest('条例そのものや、親の分からない規則には欄を出さない', async () => {
    const q = await setupPage(CHILD_BODY);
    q.ext.relatedReikiState.thisReikiTitle = 'テスト町情報公開条例';
    q.ext.relatedReikiState.aliases.clear();
    assert.strictEqual(q.ext.findParentOrdinance(), null, '条例には親が無い');
    // 本文で条例を名指ししていれば、題名に手がかりが無くても見つける
    q.ext.relatedReikiState.thisReikiTitle = 'テスト町文書管理規則';
    assert.strictEqual(JSON.stringify(q.ext.findParentOrdinance()), JSON.stringify({ title: 'テスト町情報公開条例', via: 'alias' }), '本文の「以下「条例」という」から');
    const r = await setupPage(d1('zA10:::0::1:', '○テスト町文書管理規則') + d1('hL20:::2:1', '<b>第１条</b>　この規則は、文書の管理に関し必要な事項を定める。'));
    r.ext.relatedReikiState.thisReikiTitle = 'テスト町文書管理規則';
    assert.strictEqual(r.ext.findParentOrdinance(), null, '名指しも題名の手がかりも無い規則');
    r.ext.updateDefinitionSidebar();
    assert.strictEqual(r.doc.querySelector('.egov-ext-parent-def'), null, '欄を出さない');
    q.ext.relatedReikiState.aliases.clear();
    q.ext.relatedReikiState.thisReikiTitle = 'テスト町手数料条例施行規則';
    assert.strictEqual(JSON.stringify(q.ext.findParentOrdinance()), JSON.stringify({ title: 'テスト町手数料条例', via: 'title' }), '題名「…条例施行規則」から');
  });

  await runTest('規則の定義語の抽出の途中で親の条例を読んでも、規則自身の定義を優先し、抽出の後で親の定義語に下線を付ける', async () => {
    // 規則自身の「公文書」の定義（第３条）が、抽出の最初の分割より後ろに来る長さにする
    const pad = [];
    for (let i = 0; i < 400; i++) pad.push(d1(`hL20:::2:2-${i}`, `${i + 2}　実施機関は、必要な措置を講ずる。`));
    const longChild = CHILD_BODY.replace('<div id="h:hL20:::2:3">', pad.join('') + '<div id="h:hL20:::2:3">');
    let fired = false;
    let pending = null;
    const f = await setupFullPage(longChild, {
      onLoad(ext) {
        const orig = ext.extractDefinitionsAsync;
        ext.extractDefinitionsAsync = function() {
          const p = orig.apply(this, arguments);
          if (!fired && arguments.length === 0) {
            fired = true;
            ext.relatedReikiState.thisReikiTitle = 'テスト町情報公開条例施行規則';
            ext.relatedReikiState.aliases.set('条例', 'テスト町情報公開条例');
            ext.fetchReikiInfo = async () => ({ id: 'c2607-000000-11111111', title: 'テスト町情報公開条例', content: `<div id="primaryInner2">${PARENT_BODY}</div>` });
            assert(ext.activeTasks.definitionExtract && !ext.definitionMap.has('公文書'), '規則の「公文書」を読む前に押す');
            pending = ext.loadParentDefinitions();
          }
          return p;
        };
      }
    });
    await pending;
    await f.idle();
    assert(fired);
    const map = f.ext.definitionMap;
    assert(!map.get('公文書').parentReiki, '規則自身が定義した「公文書」は規則の定義のまま');
    assert(map.get('実施機関') && map.get('実施機関').parentReiki, '「実施機関」は親の条例の定義');
    const st = f.ext.parentDefinitionState;
    assert.strictEqual(st.defs.get('公文書').elements.filter(e => e.ownerDocument === f.doc).length, 0, '覚えておいた親の定義に、このページの行が入り込まない');
    const marked = Array.from(f.ext.getLawBody().querySelectorAll('.egov-definition-word')).map(s => s.dataset.word);
    assert(marked.includes('実施機関'), '抽出の後で親の条例の定義語に下線');
    f.ext.updateDefinitionSidebar();
    assert(f.doc.querySelector('.egov-ext-parent-def').textContent.includes('1語を加えました'));
  });

  console.log('\n--- 本文の印のキーボード操作 (keynav.js) ---');

  await runTest('Tab で止まるのは条ごとに1か所、← → Home End で条の中の印を動く', async () => {
    const f = await setupFullPage(D1_BODY);
    const body = f.ext.getLawBody();
    const marks = Array.from(body.querySelectorAll(f.ext._keynavInternals.MARK_SELECTOR));
    assert(marks.length > 5, '印がある');
    const tabbable = marks.filter(m => m.getAttribute('tabindex') === '0');
    // 条ごとに1か所（第３条の印は「第１条」「前号」「前項」「同項第２号」「前２項」…と「↩」の印）
    const art3 = marks.filter(m => ['hL20:::2:3', 'hL20:::2:3-1', 'hL20:::2:3-2', 'hL20:::2:3-2p', 'hL20:::2:3-3p'].includes(m.closest('[id^="h:"]').id.slice(2)));
    assert(art3.length >= 6, '第３条に印が6つ以上ある');
    assert.strictEqual(art3.filter(m => m.getAttribute('tabindex') === '0').length, 1, '第３条で Tab が止まるのは1か所');
    assert(tabbable.length < marks.length / 2, `Tab で止まる所が減る（${tabbable.length} / ${marks.length}）`);

    const first = art3.find(m => m.getAttribute('tabindex') === '0');
    first.focus();
    const press = (key) => f.doc.activeElement.dispatchEvent(new f.w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('ArrowRight');
    assert.strictEqual(f.doc.activeElement, art3[1], '→ で次の印へ');
    assert.strictEqual(art3[1].getAttribute('tabindex'), '0', '移った印が Tab で止まる印になる');
    assert.strictEqual(first.getAttribute('tabindex'), '-1');
    press('End');
    assert.strictEqual(f.doc.activeElement, art3[art3.length - 1], 'End で条の最後の印へ');
    press('ArrowRight');
    assert.strictEqual(f.doc.activeElement, art3[art3.length - 1], '条の最後より先へは行かない');
    press('Home');
    assert.strictEqual(f.doc.activeElement, art3[0], 'Home で条の最初の印へ');
    press('ArrowLeft');
    assert.strictEqual(f.doc.activeElement, art3[0]);

    f.ext.removeKeyNav();
    assert.strictEqual(body.querySelectorAll('[data-egov-keynav]').length, 0);
    assert(Array.from(body.querySelectorAll('.egov-ext-local-ref')).every(m => m.getAttribute('tabindex') === '0'), '元の tabindex に戻す');
  });

  await runTest('例規内参照の印にキーボードで移ると吹き出しが出て、Esc で閉じる', async () => {
    const f = await setupFullPage(D1_BODY);
    const ref = f.doc.getElementById('h:hL20:::2:3-2').querySelector('.egov-ext-local-ref');
    ref.focus();
    await new Promise(r => setTimeout(r, 300));
    const tip = f.ext.tooltipEl;
    assert(tip && tip.classList.contains('visible'), '吹き出しが出る');
    assert(tip.textContent.includes('第３条第１項第１号'), '参照先の吹き出し');
    f.doc.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert(!tip.classList.contains('visible'), 'Esc で閉じる');
  });

  console.log('\n--- 分割処理の割り当て (utils.js の runTaskInChunks) ---');

  await runTest('collectLeafBlocks の速い書き方は、以前の書き方と同じ要素を同じ順で集める', async () => {
    const q = await setupPage(D1_BODY + '<div class="toc"><div>目次の行</div></div><div class="ArticleCaption"><p>見出し</p></div><div><span class="material-icons">file_download</span></div>');
    const doc = q.doc;
    doc.body.insertAdjacentHTML('beforeend', '<div id="titlebar"><div>題名</div></div><div class="egov-ext-popup"><div>吹き出し</div><p><span>中</span></p></div><div class="egov-ext-header-container"><div>バッジ</div></div>');
    const body = q.ext.getLawBody();
    const pop = doc.querySelector('.egov-ext-popup');
    const cases = [
      [body, {}],
      [body, { excludedSelector: '[class*="ArticleCaption"], div[id^="h:hL10"]' }],
      [body, { includeInlineAsCandidate: true, isPartialTarget: true }],
      [doc.body, { excludedSelector: '[class*="Caption"]' }],
      [doc.body, { includeInlineAsCandidate: true }],
      [pop, { includeInlineAsCandidate: true, isPartialTarget: true }],
      [doc.querySelector('.toc'), {}]
    ];
    cases.forEach(([container, options], i) => {
      const fast = q.ext.collectLeafBlocks(container, options);
      const ref = referenceCollectLeafBlocks(q.ext, doc, container, options);
      assert(fast.length === ref.length && fast.every((el, k) => el === ref[k]), `case ${i}: ${fast.length} / ${ref.length}`);
    });
  });

  await runTest('列を止めている間は分割処理の続きを待たせ、離すと再開する（最初のチャンクはその場で処理）', async () => {
    const q = await setupPage(D1_BODY);
    const order = [];
    const owner = {};
    q.ext.holdTaskQueue(owner);
    q.ext.runTaskInChunks('testHold', Array.from({ length: 300 }, (_, i) => i), (x) => order.push(x), 100);
    assert.strictEqual(order.length, 100, '最初のチャンクはその場で処理する');
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(order.length, 100, '止めている間は続きを処理しない');
    q.ext.releaseTaskQueue({});
    await new Promise(r => setTimeout(r, 30));
    assert.strictEqual(order.length, 100, '持ち主でない人は離せない');
    q.ext.releaseTaskQueue(owner);
    for (let i = 0; i < 100 && order.length < 300; i++) await new Promise(r => setTimeout(r, 5));
    assert.strictEqual(order.length, 300, '離すと続きを処理する');
  });

  await runTest('参照元の印を付けるときに Range を作らない（Range が残ると本文の書き換えが遅くなる）', async () => {
    const q = await setupPage(D1_BODY);
    let ranges = 0;
    const orig = q.doc.createRange.bind(q.doc);
    q.doc.createRange = () => { ranges++; return orig(); };
    q.ext.enableBackrefs();
    for (let i = 0; i < 200 && Object.values(q.ext.activeTasks).some(Boolean); i++) await new Promise(r => setTimeout(r, 5));
    assert(q.doc.querySelectorAll('.egov-ext-backref-btn').length > 0);
    assert.strictEqual(ranges, 0);
  });

  await runTest('暇な時間が残っている間は続けて処理し、タスクは呼んだ順に1つずつ終える', async () => {
    const q = await setupPage(D1_BODY);
    let idleCalls = 0;
    // 暇な時間が 40ms ずつある環境
    q.w.requestIdleCallback = (cb) => { idleCalls++; return setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 40 }), 0); };
    const order = [];
    const a = Array.from({ length: 1000 }, (_, i) => 'a' + i);
    const b = Array.from({ length: 300 }, (_, i) => 'b' + i);
    q.ext.runTaskInChunks('testA', a, (x) => order.push(x), 100);
    q.ext.runTaskInChunks('testB', b, (x) => order.push(x), 100);
    assert.strictEqual(order.length, 100, '最初のチャンクは呼び出しの中で処理する');
    for (let i = 0; i < 100 && order.length < 1300; i++) await new Promise(r => setTimeout(r, 5));
    assert.strictEqual(order.length, 1300);
    assert.deepStrictEqual(order, a.concat(b), 'A をすべて終えてから B');
    assert.strictEqual(idleCalls, 1, '1回の暇な時間で A の残りと B をまとめて処理する（チャンクごとに待たない）');

    // 暇な時間が無い（期限切れ）ときは1チャンクずつ
    idleCalls = 0;
    order.length = 0;
    q.w.requestIdleCallback = (cb) => { idleCalls++; return setTimeout(() => cb({ didTimeout: true, timeRemaining: () => 0 }), 0); };
    q.ext.runTaskInChunks('testC', a, (x) => order.push(x), 100);
    for (let i = 0; i < 200 && order.length < 1000; i++) await new Promise(r => setTimeout(r, 5));
    assert.strictEqual(order.length, 1000);
    assert.strictEqual(idleCalls, 9, '最初の1チャンクの後、残り9チャンクを1つずつ');
  });

  console.log('\n--- 切り替えの高速化（本文を元に戻さずに付け外し） ---');

  await runTest('括弧・接続詞のオフは印を残して色だけ消し、オンは色を戻す（本文を元に戻さない）', async () => {
    const f = await setupFullPage(D1_BODY + d1('hL20:::2:9', '<b>第９条</b>　町長及び委員会は、前条の規定（第１項を除く。）により、報告又は資料の提出を求めることができる。'));
    const body = f.ext.getLawBody();
    assert(body.querySelector('.egov-ext-dimmed-text') && body.querySelector('.egov-conjunction'), '初めは印が付いている');
    let restored = 0;
    const origRestore = f.ext.restoreAllOriginalHTML;
    f.ext.restoreAllOriginalHTML = function() { restored++; return origRestore.apply(this, arguments); };
    const before = body.innerHTML;

    await f.send({ dim: false });
    assert(!f.doc.body.classList.contains('egov-ext-dim-active'), '括弧の色を消す');
    await f.send({ conjunction: false });
    assert(!f.doc.body.classList.contains('egov-ext-conjunction-active'), '接続詞の色を消す');
    assert.strictEqual(body.innerHTML, before, '本文の印はそのまま');
    await f.send({ dim: true, conjunction: true });
    assert(f.doc.body.classList.contains('egov-ext-dim-active'));
    assert(f.doc.body.classList.contains('egov-ext-conjunction-active'));
    assert.strictEqual(body.innerHTML, before);
    assert.strictEqual(restored, 0, '本文を元に戻して掛け直していない');
  });

  await runTest('定義語のオフは印を外し、オンは抽出結果を使って付け直す（本文は元と同じになる）', async () => {
    const f = await setupFullPage(D1_BODY);
    const body = f.ext.getLawBody();
    const strip = (h) => h.replace(/ data-egov-backref-key="\d+"/g, '');
    const before = strip(body.innerHTML);
    const count = body.querySelectorAll('.egov-definition-word').length;
    assert(count > 0);
    let extracted = 0;
    const origExtract = f.ext.extractDefinitionsAsync;
    f.ext.extractDefinitionsAsync = function() { extracted++; return origExtract.apply(this, arguments); };

    await f.send({ definition: false });
    assert.strictEqual(body.querySelectorAll('.egov-definition-word').length, 0, '印を外す');
    assert(body.querySelector('.egov-ext-local-ref'), '例規内参照の印は残る');
    await f.send({ definition: true });
    assert.strictEqual(body.querySelectorAll('.egov-definition-word').length, count, '同じ数の印を付け直す');
    assert.strictEqual(strip(body.innerHTML), before, '本文は最初と同じ');
    assert.strictEqual(extracted, 0, '定義語を抽出し直していない');
  });

  await runTest('参照元・切り替えボタンも付け外しだけで反映する', async () => {
    const f = await setupFullPage(D1_BODY);
    const body = f.ext.getLawBody();
    const n = body.querySelectorAll('.egov-ext-backref-btn').length;
    assert(n > 0);
    await f.send({ backref: false });
    assert.strictEqual(body.querySelectorAll('.egov-ext-backref-btn').length, 0);
    await f.send({ backref: true });
    assert.strictEqual(body.querySelectorAll('.egov-ext-backref-btn').length, n);
    // 付け直した印も、条ごとに Tab で止まるのは1か所のまま
    const line = f.doc.getElementById('h:hL20:::2:3');
    const tabbableIn3 = Array.from(body.querySelectorAll('[tabindex="0"], button:not([tabindex])'))
      .filter(el => /^h:hL20:::2:3(?:-|$)/.test((el.closest('[id^="h:"]') || {}).id || ''));
    assert(line.querySelector('.egov-ext-backref-btn'));
    assert.strictEqual(tabbableIn3.length, 1, '第３条で Tab が止まるのは1か所');
  });

  await runTest('読み込んだときにオフだった括弧をオンにするときは、全機能を掛け直して付ける', async () => {
    const f = await setupFullPage(D1_BODY + d1('hL20:::2:9', '<b>第９条</b>　町長は、前条の規定（第１項を除く。）により、報告を求めることができる。'));
    await f.send({ dim: false, horizontal: false });
    await f.send({ horizontal: true });  // 全機能の掛け直し（括弧はオフのまま）で印が無くなる
    const body = f.ext.getLawBody();
    assert.strictEqual(body.querySelectorAll('.egov-ext-dimmed-text').length, 0);
    await f.send({ dim: true });
    assert(body.querySelectorAll('.egov-ext-dimmed-text').length > 0, '括弧の印が付く');
    assert(f.doc.body.classList.contains('egov-ext-dim-active'));
  });

  console.log('\n--- 適用の途中の割り込み（全体のオフ・本文の描き直し） ---');

  await runTest('全機能の準備の途中（手番を返している間）に全体をオフにすると、本文は元のまま・印もジャンプ欄も残らない', async () => {
    let fired = false;
    const f = await setupFullPage(D1_BODY, {
      onLoad(ext, sendNow) {
        const orig = ext.buildStructureIndex;
        ext.buildStructureIndex = function() {
          const r = orig.apply(this, arguments);
          if (!fired) {
            fired = true;
            sendNow({ global: false });
          }
          return r;
        };
      }
    });
    assert(fired);
    const body = f.ext.getLawBody();
    assert.strictEqual(body.querySelectorAll('[class*="egov"], [data-egov-local-target]').length, 0, '本文に印が無い');
    assert(!f.doc.getElementById('egov-ext-jump-container'), 'ジャンプ欄が無い');
    assert(!/egov-ext-(dim|conjunction)-active/.test(f.doc.body.className), '括弧・接続詞の色のクラスが無い');
    // 列が止まったままになっていない（オンに戻すと全機能が付く）
    await f.send({ global: true });
    assert(body.querySelectorAll('.egov-definition-word').length > 0, 'オンに戻すと定義語の印が付く');
    assert(body.querySelector('.egov-ext-local-ref'), 'オンに戻すと例規内参照の印が付く');
  });

  // 定義語の抽出が何回かの分割処理にまたがる長さの本文（定義語は最初と最後の条）
  const LONG_DEF_BODY = (() => {
    const rows = ['<div id="l0">（趣旨）</div>', '<div id="l1">第一条　この条例において「甲事業者」とは、事業を行う者をいう。</div>'];
    for (let i = 2; i <= 900; i++) rows.push(`<div id="l${i}">２　前項の規定による措置を講ずる。</div>`);
    rows.push('<div id="l901">第二条　この条例において「乙事業者」とは、販売を行う者をいう。</div>');
    return `<div id="primaryInner2">${rows.join('')}</div>`;
  })();
  const DEFINITION_ONLY = {
    global: true, definition: true, popup: false, dim: false, conjunction: false, horizontal: false, halfToFull: false,
    externalLaw: false, relatedReiki: false, indentCorrection: false, jump: false, toc: false, backref: false, quickToggle: false
  };

  await runTest('定義語の抽出の途中で全体をオフにすると、抽出を打ち切り、定義語の印を付けない', async () => {
    let fired = false;
    const f = await setupFullPage(LONG_DEF_BODY, {
      settings: DEFINITION_ONLY,
      onLoad(ext, sendNow) {
        const orig = ext.extractDefinitionsAsync;
        ext.extractDefinitionsAsync = function() {
          const p = orig.apply(this, arguments);
          if (!fired && arguments.length === 0) {
            fired = true;
            sendNow({ global: false });
          }
          return p;
        };
      }
    });
    assert(fired);
    assert.strictEqual(f.ext.getLawBody().querySelectorAll('.egov-definition-word').length, 0, '定義語の印が無い');
    assert.strictEqual(f.ext.definitionExtractComplete, false, '抽出は済んでいない扱い');
  });

  await runTest('定義語の抽出の途中で本文が描き直されても、後半の定義語が欠けない（途中までの定義語を使わない）', async () => {
    let fired = false;
    const f = await setupFullPage(LONG_DEF_BODY, {
      settings: DEFINITION_ONLY,
      onLoad(ext) {
        // 抽出の分割処理が始まって定義語が入り始めたら、サイトが本文の最初の行を描き直す（同じ例規・同じURL）
        const timer = setInterval(() => {
          if (ext.activeTasks.definitionExtract && ext.definitionMap.size > 0) {
            clearInterval(timer);
            fired = true;
            const first = ext.getLawBody().querySelector('#l0');
            first.replaceWith(first.cloneNode(true));
          }
        }, 1);
        setTimeout(() => clearInterval(timer), 3000);
      }
    });
    // 描き直しを受けた2回目の適用が終わるのを待つ
    await new Promise(r => setTimeout(r, 300));
    await f.idle();
    assert(fired, '抽出の途中で描き直した');
    assert.deepStrictEqual([...f.ext.definitionMap.keys()].sort(), ['乙事業者', '甲事業者'], '両方の定義語がある');
    assert.strictEqual(f.ext.definitionExtractComplete, true);
    assert.strictEqual(f.ext.getLawBody().querySelectorAll('.egov-definition-word').length, 2, '両方に印が付く');
  });

  console.log('\n--- 委任先の規則 (delegation.js) ---');

  // g-reiki 形式の条例と、その施行規則（Solr の content と同じ形）
  const DELEG_ORD = [
    gr('0', '○テスト市景観条例'),
    gr('1', '(目的)', '第1条　この条例は、景観づくりに関し必要な事項を定めるものとする。'),
    gr('2', '(定義)', '第2条　この条例において、次の各号に掲げる用語の意義は、当該各号に定めるところによる。', '(1)　景観　まちの眺め', '(2)　建築物等　建築物及び規則で定める工作物をいう。'),
    gr('3', '(届出)', '第3条　大規模行為をしようとする者は、規則で定めるところにより、行為の種類その他規則で定める事項を市長に届け出なければならない。'),
    gr('4', '(出資団体)', '第4条　市が出資する団体であって規則で定めるもの(以下「出資団体等」という。)は、文書の公開に努めるものとする。財務規則で定める手続によることを妨げない。'),
    gr('5', '(委任)', '第5条　この条例の施行に関し必要な事項は、規則で定める。'),
    gr('6', '附　則'),
    gr('7', 'この条例は、規則で定める日から施行する。')
  ].join('');
  const DELEG_RULE = [
    gr('0', '○テスト市景観条例施行規則'),
    gr('1', '(趣旨)', '第1条　この規則は、テスト市景観条例(令和元年テスト市条例第1号。以下「条例」という。)の施行に関し必要な事項を定めるものとする。'),
    gr('2', '(工作物)', '第2条　条例第2条第2号の規則で定める工作物は、次に掲げるものとする。', '(1)　煙突'),
    gr('3', '(届出)', '第3条　条例第3条の規定による届出は、届出書(様式第1号)により行うものとする。', '2　条例第3条 の規則で定める事項は、氏名及び住所とする。'),
    gr('4', '(出資団体等)', '第4条　条例第4条の出資団体等は、市が資本金の2分の1以上を出資する法人とする。'),
    gr('5', '(仮設の工作物)', '第5条　条例第2条第2号の規則で定める工作物のうち、仮設のものは、存続期間が1年を超えるものに限る。')
  ].join('');
  const DELEG_URL = 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-012345-00000001';

  /** Solr の代わり。一覧（題名だけ）と本文の問い合わせに答え、問い合わせの URL を控える */
  function mockSolr(w, calls) {
    w.fetch = async (url) => {
      calls.push(decodeURIComponent(url));
      const docs = /fl=id,title,content/.test(url)
        ? [{ id: 'c2607-012345-00000002', title: 'テスト市景観条例施行規則', content: DELEG_RULE }]
        : [{ id: 'c2607-012345-00000002', title: 'テスト市景観条例施行規則' }, { id: 'c2607-012345-00000003', title: 'テスト市財務規則' }];
      return { ok: true, status: 200, json: async () => ({ response: { numFound: docs.length, docs } }), text: async () => '' };
    };
  }

  async function setupDelegPage(ordHtml = DELEG_ORD) {
    const html = `<!DOCTYPE html><html><body><div class="reiki-detail"><div class="columns"><div id="content" class="column">${ordHtml}</div></div></div></body></html>`;
    const dom = new JSDOM(html, { url: DELEG_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
    const w = dom.window;
    w.chrome = { storage: { sync: { get: async () => ({}), set: async () => {} } }, runtime: { onMessage: { addListener() {} } } };
    w.requestIdleCallback = undefined;
    const calls = [];
    mockSolr(w, calls);
    scripts.forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const ext = w.egovExt;
    ext.buildStructureIndex(ext.getLawBody());
    ext.applyHorizontalConversion();
    ext.applyHalfToFullConversion();
    ext.enableRelatedReikiPreview();
    ext.enableLocalRefs();
    ext.enableDelegation();
    for (let i = 0; i < 200 && Object.values(ext.activeTasks).some(Boolean); i++) await new Promise(r => setTimeout(r, 5));
    const markAt = (label, n = 0) => Array.from(w.document.querySelectorAll('.egov-ext-deleg'))
      .filter(m => ext.structureLabel(ext.structureInfoFor(m)) === label)[n];
    return { w, doc: w.document, ext, calls, markAt };
  }

  await runTest('委任先の規則: 委任文言の形（委員会の規則・「その他」・特定の規則名と国の委員会は除く）', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: DELEG_URL, runScripts: 'outside-only' });
    dom.window.chrome = { storage: { sync: { get: async () => ({}) } }, runtime: { onMessage: { addListener() {} } } };
    scripts.forEach(f => dom.window.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const ext = dom.window.egovExt;
    const words = (t) => Array.from(ext._delegationInternals.findPhrases(t), p => t.slice(p.start, p.end));
    assert.deepStrictEqual(words('期間は、規則で定める。'), ['規則で定める']);
    assert.deepStrictEqual(words('職員で教育委員会規則で定めるもの'), ['教育委員会規則で定める']);
    assert.deepStrictEqual(words('札幌市教育委員会規則で定める額'), ['教育委員会規則で定める'], '自治体名は印に入れない');
    assert.deepStrictEqual(words('氏名その他規則で定める事項'), ['規則で定める'], '「その他」の「他」は名前ではない');
    assert.deepStrictEqual(words('規則で別に定める。教育委員会規則の定めるところにより'), ['規則で別に定める', '教育委員会規則の定める']);
    assert.deepStrictEqual(words('施行規則で定める様式、財務規則で定める手続、同規則で定める額'), [], '特定の規則の名');
    assert.deepStrictEqual(words('国家公安委員会規則で定める基準'), [], '国の委員会の規則');
  });

  await runTest('委任先の規則: 条例の本則にだけ印を付け、附則（施行期日の規則）と特定の規則名には付けない', async () => {
    const { doc } = await setupDelegPage();
    const marks = Array.from(doc.querySelectorAll('.egov-ext-deleg')).map(m => m.textContent);
    assert.deepStrictEqual(marks, ['規則で定める', '規則で定める', '規則で定める', '規則で定める', '規則で定める'], marks.join('/'));
    // 第２条第２号・第３条（2つ）・第４条・第５条の5つ。第４条の「財務規則で定める」には付けない
    const suppl = Array.from(doc.querySelectorAll('div[id^="l"]')).find(d => /施行する/.test(d.textContent));
    assert.strictEqual(suppl.querySelectorAll('.egov-ext-deleg').length, 0, '附則には付けない');
  });

  await runTest('委任先の規則: 他の機能の印で分かれた行でも、前の字句と続けて読む（「財務｜規則で定める」には付けない）', async () => {
    const { doc } = await setupDelegPage([
      gr('0', '○テスト市景観条例'),
      gr('1', '(手続)', '第1条　<span class="egov-definition-word">財務</span>規則で定める手続によるほか、<span class="egov-definition-word">教育委員会</span>規則で定める額を納める。'),
      gr('2', '(準用)', '第2条　<a href="#x">テスト市教育委員会規則</a>で定める様式によるほか、規則で定める書類を添える。')
    ].join(''));
    const marks = Array.from(doc.querySelectorAll('.egov-ext-deleg'), m => [m.textContent, m.dataset.egovDelegWord]);
    // 「規則」がリンク（特定の規則の名）の中にあるものは、後ろの「で定める」だけに印を付けない
    assert.deepStrictEqual(marks, [['規則で定める', '教育委員会規則'], ['規則で定める', '規則']], JSON.stringify(marks));
  });

  await runTest('委任先の規則: 規則の参照を受け方（名指し・手続・語で受ける形・規則の根拠・引いているだけ）に分ける', () => {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: DELEG_URL, runScripts: 'outside-only' });
    dom.window.chrome = { storage: { sync: { get: async () => ({}) } }, runtime: { onMessage: { addListener() {} } } };
    scripts.forEach(f => dom.window.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const I = dom.window.egovExt._delegationInternals;
    const u = (art, text) => ({ art, para: 1, item: null, text, article: { key: art } });
    const r = I.findReceipts([
      u('2', '第2条　条例第2条第2号の規則で定める工作物は、次に掲げるものとする。'),
      u('3', '第3条　条例第3条第1項ただし書の規定による届出は、届出書により行う。'),
      u('4', '第4条　条例第4条第1項の出資団体等は、次に掲げる法人とする。'),
      u('5', '第5条　条例第33条第1項第3号アの規則で定める額は、別表のとおりとする。'),
      u('1', '第1条　この規則は、テスト市景観条例(以下「条例」という。)第13条第3項の規定に基づき、地域手当に関し必要な事項を定める。'),
      u('6', '第6条　テスト市屋外広告物条例第2条の規定は、適用しない。'),
      u('7', '第7条　条例第5条及び条例第6条の規則で定める書類は、次のとおりとする。'),
      u('8', '第8条　条例第9条の規定は、市長が指定する区域について適用する。'),
      u('9', '第9条　市長は、条例第10条に規定する計画を公表する。'),
      u('10', '第10条　条例第34条第3号ア又はイの規則で定める額は、次のとおりとする。')
    ], ['テスト市景観条例', '条例']);
    const brief = Array.from(r, x => [x.kind, x.term || '', JSON.stringify(Array.from(x.keys, k => [k.art, k.para, k.item, k.sub]))]);
    assert.deepStrictEqual(brief, [
      ['named', '工作物', '[["2",null,"2",null]]'],
      ['procedure', '', '[["3",1,null,null]]'],
      ['term', '出資団体等', '[["4",1,null,null]]'],
      ['named', '額', '[["33",1,"3","ア"]]'],
      ['basis', '', '[["13",3,null,null]]'],
      ['named', '書類', '[["5",null,null,null],["6",null,null,null]]'],
      ['mention', '', '[["10",null,null,null]]'],
      ['named', '額', '[["34",null,"3","ア"],["34",null,"3","イ"]]']
    ], JSON.stringify(brief));
    // 規則で定める語を、規則が文の主語で受ける形（八幡市公の施設指定管理者条例と施行規則）
    const rules = [{ receipts: I.findReceipts([
      u('4', '第4条　条例第3条第2項に規定する申請にあたり申請書に添付しなければならない書類は、次に掲げるとおりとする。'),
      u('7', '第7条　条例第6条第2項の協定で定める事項は、次に掲げるとおりとする。')
    ], ['条例']) }];
    const at = (line, art, para) => {
      const sp = I.findPhrases(line)[0];
      return I.analyzePhrase(line, sp, { art, para, item: null });
    };
    let res = I.matchPhrase(at('２　前項の申請には、事業計画書その他の規則で定める書類を添付しなければならない。', '3', 2), [], rules);
    assert.strictEqual(res.confidence, 'high', '第３条第２項 → 規則第４条（書類は）');
    assert.strictEqual(res.chosen.article.key, '4');
    res = I.matchPhrase(at('２　前項の協定で定める事項は、規則で定める。', '6', 2), [], rules);
    assert.strictEqual(res.confidence, 'high', '第６条第２項 → 規則第７条（事項は）');
    assert.strictEqual(res.chosen.article.key, '7');

    // 位置の合い方
    const fit = (ref, at) => I.positionFit(Object.assign({ para: null, item: null, sub: null }, ref), Object.assign({ para: null, item: null, sub: null }, at));
    assert.strictEqual(fit({ art: '5' }, { art: '5', para: 1 }), 'exact', '項を書かない参照と第１項');
    assert.strictEqual(fit({ art: '5' }, { art: '5', para: 2 }), 'near', '項を書かない参照と第２項');
    assert.strictEqual(fit({ art: '5', para: 2 }, { art: '5', para: 1 }), null);
    assert.strictEqual(fit({ art: '5' }, { art: '5', para: 1, item: '1' }), null, '条の参照を号の文言に当てない');
    assert.strictEqual(fit({ art: '5', item: '3' }, { art: '5', para: 1, item: '3', sub: 'ア' }), 'near', '号までの参照と細分の文言');
    assert.strictEqual(fit({ art: '5', item: '3', sub: 'イ' }, { art: '5', para: 1, item: '3', sub: 'ア' }), null);
  });

  await runTest('委任先の規則: 押すと規則を1回だけ取りに行き、委任を受ける条・項を出す（名詞句・語で受ける形・手続・包括委任）', async () => {
    const { ext, calls, markAt } = await setupDelegPage();
    const I = ext._delegationInternals;
    assert.strictEqual(calls.length, 0, '印を付けるだけでは問い合わせない');

    const popupOf = async (mark) => {
      await I.open(mark, true);
      const el = ext.delegationTooltipEl;
      return {
        title: el.querySelector('.egov-ext-related-reiki-title').textContent,
        guess: !!el.querySelector('.egov-ext-deleg-guess'),
        target: (el.querySelector('.egov-ext-deleg-target') || { textContent: '' }).textContent.replace(/\s+/g, ''),
        note: (el.querySelector('.egov-ext-deleg-note') || { textContent: '' }).textContent
      };
    };

    let p = await popupOf(markAt('第２条第２号'));
    assert.strictEqual(calls.length, 2, '一覧と本文の2回');
    assert(/type:規則/.test(calls[0]) && /municipality_id:012345 AND collection:c2607/.test(calls[0]) && /content:"テスト市景観条例"/.test(calls[0]), calls[0]);
    assert(/id:\("c2607-012345-00000002"\)/.test(calls[1]), '題名で分かる施行規則だけ本文を取る: ' + calls[1]);
    assert(/施行規則　第２条/.test(p.title) && !p.guess, JSON.stringify(p));
    assert(/^第２条条例第２条第２号の規則で定める工作物は/.test(p.target), p.target);

    // 委任を受けている条が2つ（第２条・第５条）。見出しの下に並べ、押すと切り替わる
    const pop = ext.delegationTooltipEl;
    const chips = Array.from(pop.querySelectorAll('.egov-ext-deleg-receivers .egov-ext-deleg-receiver'), b => b.textContent);
    assert.deepStrictEqual(chips, ['第２条', '第５条'], JSON.stringify(chips));
    assert(/[2２]つあります/.test(pop.querySelector('.egov-ext-deleg-receivers-label').textContent));
    pop.querySelectorAll('.egov-ext-deleg-receiver')[1].click();
    assert(/施行規則　第５条/.test(pop.querySelector('.egov-ext-related-reiki-title').textContent), '第５条に切り替わる');
    assert(!pop.querySelector('.egov-ext-deleg-guess'), '第５条も確かな委任先');
    assert.strictEqual(pop.querySelector('.egov-ext-deleg-receiver.is-current').textContent, '第５条');

    p = await popupOf(markAt('第３条', 1));
    assert(/第３条/.test(p.title) && !p.guess && /^２条例第３条の規則で定める事項は/.test(p.target), '「その他規則で定める事項」は事項を受ける項: ' + JSON.stringify(p));
    p = await popupOf(markAt('第３条', 0));
    assert(/第３条/.test(p.title) && p.guess && /規定による届出は/.test(p.target), '「規則で定めるところにより」は手続の受け（推定）: ' + JSON.stringify(p));
    p = await popupOf(markAt('第４条'));
    assert(/第４条/.test(p.title) && !p.guess && /出資団体等は/.test(p.target), '定義の語（出資団体等）で受ける形: ' + JSON.stringify(p));
    p = await popupOf(markAt('第５条'));
    assert(/規則の全体/.test(p.note), '包括委任は規則の全体: ' + JSON.stringify(p));
    assert.strictEqual(calls.length, 2, '2回目からは問い合わせない');
  });

  await runTest('委任先の規則: 設定「委任先の規則」のオフで印を外し（本文は掛け直さない）、オンで付け直す', async () => {
    const f = await setupFullPage(DELEG_ORD, { url: DELEG_URL });
    const original = f.ext.getLawBody().innerHTML;
    assert(f.doc.querySelectorAll('.egov-ext-deleg').length > 0, '全体の流れでも印を付ける');
    const marker = f.ext.getLawBody().querySelector('.egov-definition-word, .egov-ext-local-ref, a[data-egov-local-target]');
    await f.send({ delegation: false });
    assert.strictEqual(f.doc.querySelectorAll('.egov-ext-deleg').length, 0, '印を外す');
    assert(!marker || marker.isConnected, '本文を描き直さない（ほかの印の要素がそのまま）');
    await f.send({ delegation: true });
    assert.strictEqual(f.ext.getLawBody().innerHTML, original, 'オンに戻すと最初に開いたときと同じ本文');
    await f.send({ relatedReiki: false });
    assert(f.doc.querySelectorAll('.egov-ext-deleg').length > 0, '自治体の別例規の設定とは別');
    await f.send({ relatedReiki: true });
    assert(f.doc.querySelectorAll('.egov-ext-deleg').length > 0, 'オンに戻すと付け直す');
    await f.send({ global: false });
    assert.strictEqual(f.doc.querySelectorAll('.egov-ext-deleg').length, 0, '全体オフで外す');
  });

  await runTest('サイトの中で別の例規へ移ったら、前の例規の略称・初出の法令番号・自治体を使わない', async () => {
    const FIRST = [
      d1('zA10:::0::1:', '○テスト町情報公開条例施行規則'),
      d1('hL20:::2:1', '<b>第１条</b>　この規則は、テスト町情報公開条例（令和元年条例第１号。以下「条例」という。）及び地方自治法（昭和２２年法律第６７号。以下「法」という。）の施行に関し必要な事項を定める。')
    ].join('');
    const SECOND = [
      d1('zA10:::0::1:', '○別市手数料条例'),
      d1('hL20:::2:1', '<b>第１条</b>　この条例は、手数料に関し必要な事項を定める。')
    ].join('');
    const f = await setupFullPage(FIRST, { url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-012025-11111111' });
    const rs = f.ext.relatedReikiState;
    assert.strictEqual(rs.aliases.get('条例'), 'テスト町情報公開条例');
    assert.strictEqual(rs.municipalityId, '012025');
    assert(f.ext.externalLawState.aliases.has('法'), '前提: 国の法令の略称を学ぶ');

    // Vue の画面の移り方: URL を変え、本文を描き替える
    f.w.history.pushState({}, '', '/reiki/c2607-342092-22222222');
    f.ext.getLawBody().innerHTML = SECOND;
    await f.idle();
    for (let i = 0; i < 100 && rs.municipalityId !== '342092'; i++) await new Promise(r => setTimeout(r, 10));
    await f.idle();
    assert.strictEqual(rs.municipalityId, '342092', '自治体を読み直していない');
    assert(!rs.aliases.has('条例'), '前の例規の略称「条例」が残っている');
    assert(!f.ext.externalLawState.aliases.has('法'), '前の例規の国の法令の略称「法」が残っている');
    assert(!f.ext.externalLawState.knownLaws.has('地方自治法'), '前の例規の初出の法令番号が残っている');
    assert.strictEqual(rs.thisReikiTitle && rs.thisReikiTitle.replace(/^○/, ''), '別市手数料条例');
  });

  await runTest('国の法令: 同じ名前の法令は、法令番号が違えば別のものとして覚える', async () => {
    const q = await setupPage('<div id="h:x">○テスト</div>');
    const calls = [];
    q.w.fetch = async (url) => {
      const u = decodeURIComponent(String(url));
      calls.push(u);
      const id = u.includes('令和二年法律第一号') ? 'A2020' : (u.includes('令和三年法律第二号') ? 'A2021' : 'A0');
      return { ok: true, status: 200, json: async () => ({ laws: [{ law_info: { law_id: id, law_num: u.split('law_num=')[1] || '' }, revision_info: { law_title: '架空法の一部を改正する法律' } }] }) };
    };
    const fetchLawInfo = q.ext.fetchLawInfo;
    assert(fetchLawInfo, '前提: fetchLawInfo を取り出せる');
    const a = await fetchLawInfo('架空法の一部を改正する法律', '令和2年法律第1号');
    const b = await fetchLawInfo('架空法の一部を改正する法律', '令和3年法律第2号');
    assert.strictEqual(a.lawId, 'A2020');
    assert.strictEqual(b.lawId, 'A2021', '最初に引いた同じ名前の法令に寄っている');
    const again = calls.length;
    assert.strictEqual((await fetchLawInfo('架空法の一部を改正する法律', '令和3年法律第2号')).lawId, 'A2021');
    assert.strictEqual(calls.length, again, '同じ番号は覚えたものを使う');
  });

  /* ---------------- 参照の受け先・別表と様式・「第１」形式・行の id の無い本文 ---------------- */

  /** 印の「文言→参照先」の並び */
  const targetsOf = (doc, sel = '.egov-ext-local-ref') => Array.from(doc.querySelectorAll(sel))
    .filter(e => !e.closest('.egov-ext-popup'))
    .map(e => `${e.textContent}→${e.dataset.egovLocalTarget}`);
  const textLines = (lines) => lines.map((t, i) => `<div id="h:k${i}">${t}</div>`).join('');

  await runTest('例規内参照: 「同条」「同項」「同号」は、条・項・号を最後に名指しした参照を受ける', async () => {
    const { doc } = await setupPage(textLines([
      '○テスト条例',
      '第１条　市長は、次に掲げる者を認定する。',
      '(１)　住所を有する者',
      '(２)　勤務する者',
      '２　前項の認定は、申請による。',
      '第２条　前条第１項第２号に該当する者は、同号の証明を添える。',
      '第３条　証明は、書面による。',
      '２　第１条の規定は、前項の書面について準用する。この場合において、同条第２項の申請は要しない。',
      '第４条　第１条第１項（第２項の規定による場合を含む。）の認定は、同項の者に通知する。'
    ]));
    const t = targetsOf(doc);
    assert(t.includes('同号→m/1|1|2'), t.join(' / '));
    assert(t.includes('同条第２項→m/1|2|'), '間の「前項」の条ではなく、名指しした第１条を受ける: ' + t.join(' / '));
    assert(t.includes('同項→m/1|1|'), '括弧の中の第２項を受けている: ' + t.join(' / '));
  });

  await runTest('例規内参照: この条例（以下「新条例」という。）第２条、かなの接続詞、「第１号ただし書き」', async () => {
    const { doc } = await setupPage(textLines([
      '○テスト条例',
      '第１条　この条例は、使用料を定める。',
      '２　使用料は、納付する。',
      '第２条　第１条第１項または第２項の規定による。',
      '附　則',
      '１　この条例（以下「新条例」という。）第２条の規定は、公布の日から適用する。'
    ]));
    const t = targetsOf(doc);
    assert(t.includes('第２項→m/1|2|'), 'かなの「または」で続く第２項は第１条の項: ' + t.join(' / '));
    assert(t.includes('第２条→m/2||'), t.join(' / '));
  });

  await runTest('例規内参照: 表の中の並びの番号・様式の番号は、この条の号ではない', async () => {
    const { doc } = await setupPage(textLines([
      '○テスト規則',
      '第１条　次に掲げるとおりとする。',
      '(１)　一つ目',
      '(２)　二つ目',
      '２　前項の表課税課の項第１号の事務及び様式第２号による申請は、課長が行う。',
      '３　別表第９第１項の額は、市長が定める。'
    ]));
    const t = targetsOf(doc);
    assert.deepStrictEqual(t.filter(x => !x.startsWith('前項')), [], t.join(' / '));
  });

  await runTest('例規内参照: 同じ番号の条が2つある例規では、後ろの条の「前項」は後ろの条の項を指す', async () => {
    const { doc, ext } = await setupPage(textLines([
      '○テスト規則', '第１条　一つ目の規則。', '２　前項の一つ目。',
      '第１条　二つ目の規則。', '２　前項の二つ目。'
    ]));
    const refs = Array.from(doc.querySelectorAll('.egov-ext-local-ref'));
    assert.strictEqual(refs.length, 2);
    assert(ext.buildLocalRefPreview(refs[1]).textContent.includes('二つ目の規則'));
    assert(!ext.buildLocalRefPreview(refs[1]).textContent.includes('一つ目の規則'));
  });

  const APPENDIX_DOC = textLines([
    '○テスト手数料条例施行規則',
    '第１条　手数料は、別表第１及び別表第２の２に定める額とする。',
    '第２条　申請は、様式第１号により行う。ただし、法別表第１及び条例別表第２の場合は、第３号様式による。',
    '２　規則で定める場合は、別記第２号様式又は様式第４号による。別表第１の２の項の額は、減額する。',
    '附　則',
    'この規則は、公布の日から施行する。'
  ]) + `
    <div id="h:a1">別表第１（第１条関係）</div>
    <div id="h:a2"><table><tbody><tr><td>証明</td><td>300円</td></tr></tbody></table></div>
    <div id="h:a3">別表第２の２（第１条関係）</div>
    <div id="h:a4"><table><tbody>${Array.from({ length: 60 }, (_, i) => `<tr><td>行${i + 1}</td></tr>`).join('')}</tbody></table></div>
    <div id="h:a5"><a href="/resource/c2607/000000/contents/f1.rtf"><nav class="material-icons">file_download</nav></a><b>様式第１号</b>（第２条関係） </div>
    <div id="h:a6"><img src="/resource/c2607/000000/contents/f1-0.gif"></div>
    <div id="h:a7">別記第２号様式（第２条関係）</div>
    <div id="h:a8"><img src="/resource/c2607/000000/contents/f2-0.gif"></div>
    <div id="h:a9">第３号様式（第２条関係）</div>`;

  await runTest('別表・様式: 見出しのある別表・様式への参照に印を付け、ほかの法令・例規のものには付けない', async () => {
    const { doc } = await setupPage(APPENDIX_DOC);
    const t = targetsOf(doc).filter(x => /→x\//.test(x));
    assert.deepStrictEqual(t, [
      '別表第１→x/別表/1', '別表第２の２→x/別表/2-2', '様式第１号→x/様式/1', '第３号様式→x/様式/3',
      '別記第２号様式→x/様式/2', '別表第１→x/別表/1'
    ], t.join(' / '));
  });

  await runTest('別表・様式: 吹き出しに表・様式の画像・ファイルへのリンクを出し、長い表は途中までにする', async () => {
    const { doc, ext } = await setupPage(APPENDIX_DOC);
    const by = (id) => Array.from(doc.querySelectorAll('.egov-ext-local-ref')).find(e => e.dataset.egovLocalTarget === id);
    const table = ext.buildLocalRefPreview(by('x/別表/1'));
    assert(/別表第１.*第１条関係/.test(table.querySelector('.egov-ext-reference-title').textContent));
    assert(table.querySelector('.egov-ext-local-ref-body table').textContent.includes('証明'));
    const long = ext.buildLocalRefPreview(by('x/別表/2-2'));
    assert.strictEqual(long.querySelectorAll('tr').length, 40);
    assert(long.querySelector('.egov-ext-local-ref-note').textContent.includes('途中まで'));
    assert.strictEqual(doc.querySelectorAll('[id="h:a4"] tr').length, 60, '本文の表を削っている');
    const form = ext.buildLocalRefPreview(by('x/様式/1'));
    assert.strictEqual(form.querySelectorAll('img').length, 1, '次の様式の画像まで出している');
    assert(form.querySelector('a[href$="f1.rtf"]'), '様式のファイルへのリンクが無い');
    assert(!form.textContent.includes('file_download'));
    assert(ext.buildLocalRefPreview(by('x/様式/3')).textContent.includes('見出しだけ'));
  });

  await runTest('別表・様式: 同じ名前の別表が離れて2つあるときは、どちらか決まらないので印を付けない', async () => {
    const { doc } = await setupPage(textLines([
      '○テスト条例', '第１条　額は、別表のとおりとする。', '附　則', 'この条例は、公布の日から施行する。', '別表（第１条関係）', '一つ目',
      '附　則（令和３年条例第１号）', 'この条例は、公布の日から施行する。', '別表（附則関係）', '二つ目'
    ]));
    assert.deepStrictEqual(targetsOf(doc).filter(x => /→x\//.test(x)), []);
  });

  await runTest('別表・様式: 参照元の逆引きは、別表の見出しの行にも印を出す', async () => {
    const { doc, ext } = await setupPage(APPENDIX_DOC);
    const index = ext._backrefInternals.buildBackrefIndex(ext.getLawBody());
    const entries = index.get(doc.getElementById('h:a1'));
    assert(entries, '別表第１の見出しに参照元が無い');
    assert.deepStrictEqual(Array.from(entries, e => e.label), ['第１条', '第２条第２項']);
  });

  await runTest('「第１　…」形式の要綱: 条として組み、「第２第２項」「第１及び第２」「第３の１」を引く', async () => {
    const { doc, ext } = await setupPage(textLines([
      '○テスト認定基準',
      '第１　この基準は、認定の基準を定める。',
      '第２　認定は、申請による。',
      '２　前項の申請は、書面で行う。',
      '第３　手続',
      '１　第２第２項の書面は、市長に提出する。',
      '第４　第１及び第２の規定は、措置基準第３第１項及び第５条の場合に準用する。',
      '第５　第３の１に規定する書面は、第１に規定する基準による。まず第１に、第３者の確認を要する。'
    ]));
    assert.strictEqual(ext.localRefState.index.bare, true);
    const t = targetsOf(doc);
    assert.deepStrictEqual(t, ['前項→m/2|1|', '第２第２項→m/2|2|', '第１→m/1||', '第２→m/2||', '第３の１→m/3|1|', '第１→m/1||'], t.join(' / '));
  });

  await runTest('「第１　…」形式: 章ごとに「第１」へ戻る指針・「第N条」のある例規は、条として組まない', async () => {
    const a = await setupPage(textLines(['○テスト指針', '第１　趣旨', '第２　基準', '第１　手続', '第２　第１の規定による。']));
    assert.deepStrictEqual(targetsOf(a.doc), []);
    const b = await setupPage(textLines(['○テスト規則', '第１条　趣旨は、第２のとおりとする。', '第２条　第１の基準による。']));
    assert.strictEqual(b.ext.localRefState.index.bare, false);
    assert.deepStrictEqual(targetsOf(b.doc), []);
  });

  const NO_LINE_ID = `<div><div><div></div></div></div><div>
    <nav><div>テスト規則</div><ul><li><a href="#at1">第1条 趣旨</a></li><li><a href="#at2">第2条 委託</a></li></ul></nav>
    <div><div><div id="name">○テスト規則</div></div>
    <div id="at1"><div>(趣旨)</div></div><div><div id="at1cl1">第1条　この規則は、必要な事項を定める。</div></div>
    <div id="at2"><div>(委託)</div></div><div><div id="at2cl1">第2条　前条の事項は、様式第1号により委託する。</div></div>
    <div>[<a href="#at1">第1条</a>] [<a href="#by1">様式第1号</a>]</div>
    <div><div id="at2cl2">2　前項の委託は、第1条による。</div></div>
    <div><div id="ms">附　則</div></div><div><div id="mscl1">この規則は、公布の日から施行する。</div></div>
    <div><div><div id="by1">様式第1号(第2条関係)<div><div><div>委託書</div></div><div><a href="/resource/x/by1.docx"></a></div></div></div></div></div>
    </div></div>`;

  await runTest('行の id がどちらの形でもない本文: 器を見つけ、見出しの一覧（nav）を読まずに条・参照・様式を引く', async () => {
    const { doc, ext } = await setupPage(NO_LINE_ID);
    assert.strictEqual(ext.getLawBody(), doc.getElementById('content'));
    assert.strictEqual(ext.localRefState.index.realms.get('m').length, 2);
    const t = targetsOf(doc);
    assert.deepStrictEqual(t, ['前条→m/1||', '様式第１号→x/様式/1', '前項→m/2|1|', '第１条→m/1||'], t.join(' / '));
    const prev = ext.buildLocalRefPreview(Array.from(doc.querySelectorAll('.egov-ext-local-ref')).find(e => e.textContent === '前項'));
    assert(!prev.textContent.includes('['), '参照先を並べた行（注記）が吹き出しに出ている');
    const form = ext.buildLocalRefPreview(Array.from(doc.querySelectorAll('.egov-ext-local-ref')).find(e => /様式/.test(e.textContent)));
    assert(form.textContent.includes('委託書') && form.querySelector('a[href$="by1.docx"]'));
    ext.scanArticlesAndTOC();
    assert.strictEqual(ext.jumpState.articles.length, 2, 'nav の見出しを条として数えている');
    assert(!ext.jumpState.articles[0].element.closest('nav'));
  });

  await runTest('行の id がどちらの形でもない本文: 描き終わる前・検索結果では本文とみなさない', async () => {
    const page = (html) => new JSDOM(html, { url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-000000-00000000', runScripts: 'outside-only' }).window;
    const load = (w) => {
      w.chrome = { storage: { sync: { get: async () => ({}), set: async () => {} } }, runtime: { onMessage: { addListener() {} } } };
      w.eval(fs.readFileSync(path.join(ROOT, 'js/utils.js'), 'utf8'));
      return w.egovExt;
    };
    assert.strictEqual(load(page('<div class="reiki-detail"><div id="content"><div>読み込み中</div></div></div>')).getLawBody(), null);
    assert.strictEqual(load(page('<div class="search"><div id="content"><p>○テスト条例</p></div></div>')).getLawBody(), null);
  });

  await runTest('行の id がどちらの形でもない本文: ページを開いたときと同じ流れで動き、全体オフで本文が元に戻る', async () => {
    const f = await setupFullPage(NO_LINE_ID);
    assert(f.doc.querySelectorAll('.egov-ext-local-ref').length >= 4);
    assert(f.doc.querySelector('.egov-ext-backref-btn'), '参照元の印が無い');
    await f.send({ global: false });
    const norm = (s) => s.replace(/\s+/g, ' ');
    const plain = f.doc.createElement('div');
    plain.innerHTML = NO_LINE_ID;
    assert.strictEqual(norm(f.doc.getElementById('content').textContent), norm(plain.textContent));
    assert.strictEqual(f.doc.querySelectorAll('#content .egov-ext-local-ref, #content .egov-ext-backref-btn').length, 0);
  });

  await runTest('例規内参照: 語に付いた括弧の直後の「同項」・次の括弧の頭の「同条」は、括弧の中の参照を受ける', async () => {
    const { doc } = await setupPage(textLines([
      '○テスト条例', '第１条　一つ目。', '２　一つ目の二。', '第２条　二つ目。', '第３条　三つ目。',
      '第４条　第２条の規定は、市民税（第１条第２項の規定により徴収するものを除く。）を同項の規定により徴収する場合に準用する。',
      '第５条　第２条に規定するたばこ（第３条の規定によるものを除く。）と併せて用いるたばこ（同条の規定によるものに限る。）とする。',
      '第６条　市民税（第１条第２項の規定によるものを除く。）及び第２条に規定する額（同条の額をいう。）とする。'
    ]));
    const t = targetsOf(doc);
    assert(t.includes('同項→m/1|2|'), t.join(' / '));
    assert.deepStrictEqual(t.filter(x => x.startsWith('同条')), ['同条→m/3||', '同条→m/2||'], t.join(' / '));
  });

  await runTest('構造索引: 条文の後ろの改正注記「(平15条例11・一部改正)」を、次の条の見出しにしない', async () => {
    const { doc, ext } = await setupPage(textLines([
      '○テスト条例', '(目的)', '第１条　目的を定める。', '(平15条例11・追加、令3規則2・旧第3条繰上)',
      '(定義)', '第２条　用語を定める。', '(平一三条例二・全改)', '第３条　第１条の目的による。'
    ]));
    const arts = ext.localRefState.index.realms.get('m');
    assert.deepStrictEqual(Array.from(arts, a => a.caption), ['(目的)', '(定義)', '']);
    const prev = ext.buildLocalRefPreview(Array.from(doc.querySelectorAll('.egov-ext-local-ref')).find(e => e.textContent === '第１条'));
    assert(!/追加|繰上/.test(prev.textContent), '改正注記が吹き出しに出ている');
    const box = doc.createElement('div');
    box.innerHTML = textLines(['第１条　目的を定める。', '(平15条例11・追加)', '(定義)', '第２条　用語を定める。']);
    const read = ext.compare.readArticles(box);
    assert.strictEqual(read[1].caption, '(定義)');
    assert(!read[0].text.includes('追加'), '改正注記が比べる条文に入っている');
  });

  await runTest('参照元の印は、ぶら下げで1行目が左へはみ出す行では、その分だけ左へ置く', async () => {
    const { doc, ext } = await setupPage(textLines([
      '○テスト条例', '第１条　次による。', '<p style="font-size:16px;margin-left:16px;text-indent:-16px;">２　二つ目。</p>',
      '第２条　第１条第２項の規定による。'
    ]), { indentCorrection: false });
    ext.enableBackrefs();
    for (let i = 0; i < 100 && !doc.querySelector('.egov-ext-backref-btn'); i++) await new Promise(r => setTimeout(r, 5));
    const btn = doc.querySelector('p .egov-ext-backref-btn');
    assert(btn, '印が無い');
    assert(btn.style.marginRight.includes('1em'), btn.outerHTML);
  });

  await runTest('目次: 節のある章（目次でも条の範囲が付かない）を、本則の章と取り違えない', async () => {
    const { ext } = await setupPage(textLines([
      '○テスト規則', '目次', '第１章　総則(第１条)', '第２章　予算', '第１節　調製(第２条)', '第２節　執行(第３条)', '附則',
      '第１章　総則', '第１条　趣旨。', '第２章　予算', '第１節　調製', '第２条　調製する。', '第２節　執行', '第３条　執行する。'
    ]));
    ext.scanArticlesAndTOC();
    assert.deepStrictEqual(Array.from(ext.jumpState.tocItems, t => t.title.replace(/[\s　]+/g, ' ').slice(0, 6)),
      ['第１章 総則', '第１条', '第２章 予算', '第１節 調製', '第２条', '第２節 執行', '第３条']);
  });

  await runTest('目次: 「前文」の行で目次を終わりにせず、章ごとの「第１節」をどれも出す', async () => {
    const { ext } = await setupPage(textLines([
      '○テスト条例', '目次', '前文', '第１章　総則(第１条)', '第２章　管理', '第１節　通則(第２条)', '附則',
      '前の文である。', '第１章　総則', '第１節　通則', '第１条　趣旨。', '第２章　管理', '第１節　通則', '第２条　管理する。'
    ]));
    ext.scanArticlesAndTOC();
    assert.deepStrictEqual(Array.from(ext.jumpState.tocItems, t => t.title.replace(/[\s　]+/g, ' ').slice(0, 6)),
      ['第１章 総則', '第１節 通則', '第１条', '第２章 管理', '第１節 通則', '第２条']);
  });

  console.log(`\n======================================================`);
  console.log(`当該例規内参照・定義語 回帰テスト完了: ${passedTests}/${totalTests} PASS (100%)`);
  console.log(`======================================================\n`);
}

main().catch(err => {
  console.error('Fatal references/definitions test error:', err);
  process.exit(1);
});
