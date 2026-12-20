/**
 * tests/test_compare.js
 *
 * 条文比較表（compare_core.js・compare.js・compare_entry.js）の回帰テスト。
 * - 見出しの正規化・題名から自治体名を外す処理
 * - 本文を条に分ける（d1-law 形式の「改正注記　条沿革」の行を除く、共通見出しの引き継ぎ）
 * - 条をそろえる（同じ見出し・似た条文・合わない条の差し込み・同じ見出しが2つあるとき）
 * - 基準と違う字（自治体名・「市」「町」・読点の違いを数えない）と CSV
 * - 比較表の画面（compare.html）の表示と、検索結果・本文画面の入口
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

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
    console.error(`    ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));
/** jsdom の窓の中の配列・オブジェクトを、こちらの値と比べられる形にしてから比べる */
const eq = (actual, expected, message) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message);

/** utils.js・local_ref.js・compare_core.js だけを読み込んだ窓 */
function coreWindow() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'https://example.invalid/', runScripts: 'outside-only' });
  const w = dom.window;
  w.chrome = { storage: { sync: { get: async () => ({}) } }, runtime: { onMessage: { addListener() {} } } };
  ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  return w;
}

/** d1-law 形式の行 */
const d1 = (id, text) => `<div id="h:${id}">${text}</div>`;
/** g-reiki 形式の行 */
const gr = (id, ...ps) => `<div><div id="l${id}">${ps.map(p => `<p>${p}</p>`).join('')}</div></div>`;

/** d1-law 形式の例規の本文（条ごとに「改正注記　条沿革」の部品の行がある） */
function d1Body(city, articles) {
  const rows = [d1('zA10:::0::1:', `○${city}空家等対策の推進に関する条例`)];
  articles.forEach(([caption, label, text], i) => {
    if (caption) rows.push(d1(`hL10:::${i}a`, caption));
    rows.push(d1(`hL20:::${i}`, `<b>${label}</b>　${text}`));
    rows.push(`<div><span id="dbase_tag_list_${i}">&nbsp;</span>            改正注記                条沿革       </div>`);
  });
  return `<div id="primaryInner2">${rows.join('')}</div>`;
}

/** g-reiki 形式の例規の本文 */
function grBody(articles) {
  return `<div id="primaryInner2">${articles.map(([caption, label, text], i) =>
    gr(String(i).padStart(8, '0'), ...(caption ? [caption] : []), `${label}　${text}`)).join('')}</div>`;
}

function readDoc(w, html) {
  const doc = new w.DOMParser().parseFromString(html, 'text/html');
  return w.egovExt.compare.readArticles(doc.body);
}

const GOTO = [
  ['（目的）', '第１条', 'この条例は、空家等に関する対策を総合的かつ計画的に実施するため、基本理念及び市の責務を定めることを目的とする。'],
  ['（定義）', '第２条', 'この条例において使用する用語は、法において使用する用語の例による。'],
  ['（市の責務）', '第３条', '市は、空家等に関する対策を総合的かつ計画的に実施するものとする。'],
  ['（緊急安全代行措置）', '第４条', '市長は、空家等が緊急に危険を回避する必要のある状態にあるときは、必要と認める最低限度の応急措置を講ずることができる。'],
  ['（委任）', '第５条', 'この条例の施行に関し必要な事項は、市長が別に定める。']
];
const OJIKA = [
  ['（目的）', '第１条', 'この条例は、空家等に関する対策を総合的かつ計画的に実施するため、基本理念及び町の責務を定めることを目的とする。'],
  ['（定義）', '第２条', 'この条例において使用する用語は、法において使用する用語の例による。'],
  ['（町の責務）', '第３条', '町は、空家等に関する対策を総合的かつ計画的に実施するものとする。'],
  ['（協力要請）', '第４条', '町長は、必要があると認めるときは、関係機関に対し、必要な協力を要請することができる。'],
  ['（緊急安全措置）', '第５条', '町長は、空家等が緊急に危険を回避する必要のある状態にあるときは、必要と認める最低限度の応急措置を講ずることができる。'],
  ['（委任）', '第６条', 'この条例の施行に関し必要な事項は、町長が別に定める。']
];
// 協議会の章に「（委任）」があり、条例の終わりにも「（委任）」がある例規
const YAWATAHAMA = [
  ['(目的)', '第１条', 'この条例は、空家等に関する対策を推進するため、必要な事項を定めることを目的とする。'],
  ['(設置)', '第２条', '空家等対策協議会を置く。'],
  ['(委任)', '第３条', '協議会の組織及び運営に関し必要な事項は、規則で定める。'],
  ['(委任)', '第４条', 'この条例の施行に関し必要な事項は、市長が別に定める。']
];

async function main() {
  console.log('条文比較表のテスト');

  await runTest('比較表の画面と入口のファイル: compare.html に直書きの script が無く（拡張機能の CSP）、読み込むファイルがそろっている', () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'src の無い script を置かない');
    (html.match(/(?:src|href)="([^"#:]+)"/g) || []).map(m => m.replace(/^(?:src|href)="|"$/g, '')).forEach(f => {
      assert.ok(fs.existsSync(path.join(ROOT, f)), `${f} がある`);
    });
    const js = manifest.content_scripts[0].js;
    assert.ok(js.indexOf('js/compare_core.js') > js.indexOf('js/utils.js'));
    assert.ok(js.indexOf('js/compare_entry.js') > js.indexOf('js/compare_core.js'));
    assert.strictEqual(js[js.length - 1], 'js/content.js');
    const bg = fs.readFileSync(path.join(ROOT, 'js/background.js'), 'utf8');
    assert.ok(bg.includes("'EGOV_OPEN_COMPARE'") && bg.includes('chrome.tabs.create'), '背景処理が比較表を開く');
  });

  /* ---------------------------------------------------------------- */
  await runTest('見出しの正規化: 「市」「町」・首長・括弧の全角半角・末尾の「等」をそろえる', () => {
    const C = coreWindow().egovExt.compare;
    assert.strictEqual(C.normalizeCaption('（市の責務）'), C.normalizeCaption('（町の責務）'));
    assert.strictEqual(C.normalizeCaption('（市民、所有者等及び事業者の役割）'), C.normalizeCaption('（町民、所有者等及び事業者の役割）'));
    assert.strictEqual(C.normalizeCaption('(立入調査等)'), C.normalizeCaption('（立入調査）'));
    assert.strictEqual(C.normalizeCaption('（県の責務）'), C.normalizeCaption('（村の責務）'));
    assert.strictEqual(C.normalizeCaption('（市長への届出）'), C.normalizeCaption('（知事への届出）'));
    // 地名の一部の字（「都市」「地区」）は自治体にしない
    assert.notStrictEqual(C.normalizeCaption('（都市計画との調和）'), C.normalizeCaption('（都自治体計画との調和）'));
    assert.strictEqual(C.normalizeCaption('（地区の指定）'), '地区の指定');
  });

  await runTest('題名から頭の自治体名を外す（他の自治体の同じ題名を探す語）', () => {
    const C = coreWindow().egovExt.compare;
    assert.strictEqual(C.stripMunicipality('萩市空家等対策の推進に関する条例', C.namesFromPlace('山口県 萩市')), '空家等対策の推進に関する条例');
    assert.strictEqual(C.stripMunicipality('富山県景観条例', C.namesFromPlace('富山県')), '景観条例');
    assert.strictEqual(C.stripMunicipality('空家等対策の推進に関する特別措置法施行細則', ['北見市']), '空家等対策の推進に関する特別措置法施行細則');
    eq(C.namesFromPlace('広島県 三次市'), ['広島県', '三次市']);
  });

  /* ---------------------------------------------------------------- */
  await runTest('本文を条に分ける: d1-law 形式の「改正注記　条沿革」の行と改正注記を条文に入れない', () => {
    const w = coreWindow();
    const body = d1Body('五島市', GOTO.slice(0, 2)).replace('</div><div><span id="dbase_tag_list_0"',
      '</div><div id="h:hW10:::0n" style="color:#999">一部改正〔令和６年条例20号〕</div><div><span id="dbase_tag_list_0"');
    const arts = readDoc(w, body);
    assert.strictEqual(arts.length, 2);
    assert.strictEqual(arts[0].label, '第１条');
    assert.strictEqual(arts[0].caption, '（目的）');
    assert.ok(!/改正注記|条沿革|一部改正/.test(arts[0].text), arts[0].text);
    assert.ok(arts[0].body.startsWith('この条例は'), '本文から頭の「第１条」を外す');
  });

  await runTest('本文を条に分ける: 多くの条に見出しがある例規では、見出しの無い条は前の見出し（共通見出し）を引き継ぐ', () => {
    const w = coreWindow();
    const arts = readDoc(w, grBody([
      ['（目的）', '第１条', 'この条例は、目的を定める。'],
      ['（協議会）', '第２条', '協議会を置く。'],
      [null, '第３条', '協議会は、委員10人以内で組織する。'],
      ['（委任）', '第４条', '必要な事項は、規則で定める。']
    ]));
    eq(arts.map(a => a.caption), ['（目的）', '（協議会）', '（協議会）', '（委任）']);
    assert.strictEqual(arts[2].inheritedCaption, true);
    // 見出しの少ない例規では引き継がない
    const bare = readDoc(w, grBody([
      ['（目的）', '第１条', 'この条例は、目的を定める。'],
      [null, '第２条', '協議会を置く。'],
      [null, '第３条', '必要な事項は、規則で定める。']
    ]));
    eq(bare.map(a => a.caption), ['（目的）', '', '']);
  });

  await runTest('本文を条に分ける: 「条」の字の無い告示・要綱（「第１　この告示は、…」）も条に分け、「第N条」の例規とそろえる', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    // 一関市特定空家等及び管理不全空家等認定基準（告示）の形。以前は条が0件で、比較表の列が全部「—」になっていた
    const notice = readDoc(w, grBody([
      ['(趣旨)', '第1', 'この告示は、空家等に認定するための基準及び手続に関し必要な事項を定めるものとする。'],
      ['(定義)', '第2', 'この告示において、次の各号に掲げる用語の意義は、当該各号に定めるところによる。'],
      ['(立入調査)', '第3', '市長は、法第9条第2項の規定により、当該職員に立入調査をさせることができる。']
    ]));
    eq(notice.map(a => [a.label, a.caption]), [['第１', '(趣旨)'], ['第２', '(定義)'], ['第３', '(立入調査)']]);
    assert(notice[0].body.startsWith('この告示は'), '頭の「第1」を除いた条文で比べる');
    // 「第N条」の例規では「第1号様式」等を条にしない（今までどおり「第N条」だけを条にする）
    const mixed = readDoc(w, grBody([
      ['（趣旨）', '第１条', 'この規則は、様式を定める。'],
      [null, '第2　', '（この行は条ではない）']
    ]));
    eq(mixed.map(a => a.label), ['第１条']);
    // 「第N条」の例規と、見出しでそろう
    const rule = readDoc(w, grBody([
      ['(趣旨)', '第1条', 'この基準は、空家等に認定するための基準を定めるものとする。'],
      ['(定義)', '第2条', 'この基準において使用する用語の意義は、条例の例による。']
    ]));
    const rows = C.alignArticles([{ articles: notice }, { articles: rule }], 0);
    eq(rows.map(r => r.cells.map(c => (c ? c.map(a => a.label).join('+') : '－'))),
      [['第１', '第１条'], ['第２', '第２条'], ['第３', '－']]);
  });

  await runTest('本文の参照の解決では、「条」の字の無い「第１」を条にしない（「第１条」への参照が「第１」に解決されないように）', () => {
    const w = coreWindow();
    const doc = new w.DOMParser().parseFromString(grBody([['(趣旨)', '第1', 'この告示は、必要な事項を定めるものとする。']]), 'text/html');
    const lines = Array.from(doc.querySelectorAll('p'));
    const index = w.egovExt._localRefInternals.buildIndex(lines);
    assert.strictEqual((index.realms.get('m') || []).length, 0);
  });

  /* ---------------------------------------------------------------- */
  await runTest('条をそろえる: 同じ見出し（市・町の違いを含む）、似た条文、合わない条は前の条の次に差し込む', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    const docs = [{ articles: readDoc(w, d1Body('五島市', GOTO)) }, { articles: readDoc(w, grBody(OJIKA)) }];
    const rows = C.alignArticles(docs, 0);
    const table = rows.map(r => [r.caption, r.cells.map(c => (c ? c.map(a => a.label).join('+') : '－'))]);
    eq(table, [
      ['（目的）', ['第１条', '第１条']],
      ['（定義）', ['第２条', '第２条']],
      ['（市の責務）', ['第３条', '第３条']],
      ['（協力要請）', ['－', '第４条']],
      // 見出しは違う（緊急安全代行措置／緊急安全措置）が、条文が似ているので同じ行
      ['（緊急安全代行措置）', ['第４条', '第５条']],
      ['（委任）', ['第５条', '第６条']]
    ]);
  });

  await runTest('条をそろえる: 1つの例規に同じ見出しが2つあるときは、条文が似ているほうを同じ行にする', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    const docs = [{ articles: readDoc(w, d1Body('五島市', GOTO)) }, { articles: readDoc(w, grBody(YAWATAHAMA)) }];
    const rows = C.alignArticles(docs, 0);
    const inin = rows.filter(r => C.normalizeCaption(r.caption) === '委任');
    assert.strictEqual(inin.length, 2);
    const shared = inin.find(r => r.cells[0]);
    assert.strictEqual(shared.cells[1][0].label, '第４条', '条例の施行の委任どうしを同じ行に');
    const own = inin.find(r => !r.cells[0]);
    assert.strictEqual(own.cells[1][0].label, '第３条');
    // 協議会の委任（第３条）は八幡浜市の設置（第２条）の次の行
    assert.strictEqual(rows.indexOf(own), rows.findIndex(r => r.caption === '(設置)') + 1);
  });

  await runTest('条をそろえる: 基準を替えると、その例規の条の順に並ぶ', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    const a = { articles: readDoc(w, d1Body('五島市', GOTO)) };
    const b = { articles: readDoc(w, grBody(OJIKA)) };
    const rows = C.alignArticles([b, a], 0);
    eq(rows.map(r => r.cells[0] ? r.cells[0][0].label : '－'),
      ['第１条', '第２条', '第３条', '第４条', '第５条', '第６条']);
  });

  /* ---------------------------------------------------------------- */
  await runTest('違う字: 自治体名・「市」「町」・読点「，」の違いは数えず、足りない字と多い字を分ける', () => {
    const C = coreWindow().egovExt.compare;
    const segs = C.diffAgainstBase(
      '五島市は、法第４条第１項に基づき、市の責務を定める。',
      '小値賀町は，法第４条に基づき，町の責務を定める。',
      ['五島市', '小値賀町']);
    eq(segs.map(s => [s.type, s.text]), [
      ['same', '小値賀町は，法第４条'],
      ['removed', '第１項'],
      ['same', 'に基づき，町の責務を定める。']
    ]);
    const add = C.diffAgainstBase('市長は、措置を講ずる。', '市長は、直ちに措置を講ずる。', []);
    eq(add.filter(s => s.type !== 'same').map(s => [s.type, s.text]), [['added', '直ちに']]);
  });

  await runTest('違う字: 漢数字と算用数字（「十二」と「１２」「三千」と「３，０００」）の違いは数えず、一致率を持つ', () => {
    const C = coreWindow().egovExt.compare;
    eq(['十二', '１２', '三千', '３，０００', '1万5千', '一万五千', '二〇二四', '百二十三'].map(C._numberKey),
      ['12', '12', '3000', '3000', '15000', '15000', '2024', '123']);
    const segs = C.diffAgainstBase('第十二条　委員は、二十四人以内とし、任期は三年とする。', '第１２条　委員は、２４人以内とし、任期は２年とする。', []);
    eq(segs.filter(x => x.type !== 'same').map(x => [x.type, x.text]), [['removed', '三'], ['added', '２']], '任期の年数だけが違う');
    assert.ok(segs.ratio > 0.9 && segs.ratio < 1, String(segs.ratio));
    assert.strictEqual(C.diffAgainstBase('過料は、三千円とする。', '過料は、３，０００円とする。', []).ratio, 1, '数字の書き方だけの違いは同じ');
    // 「，」を読点に使う自治体の列挙（「第１項，第２項」）は1つの数にしない
    assert.strictEqual(C.diffAgainstBase('第１項、第２項', '第１項，第２項', []).ratio, 1);
  });

  await runTest('条をそろえる: 見出しがほぼ同じ（「又は」と「及び」の違いだけ）なら、条文の書きぶりが違っても同じ行にする', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    const notice = readDoc(w, grBody([
      ['(趣旨)', '第1', 'この告示は、空家等に認定するための基準を定めるものとする。'],
      ['(特定空家等又は管理不全空家等の認定)', '第2', '市長は、立入調査の結果及び協議会委員の意見を参考に認定するものとする。'],
      ['(委員の任期)', '第3', '委員の任期は、2年とする。']
    ]));
    const rule = readDoc(w, grBody([
      ['(趣旨)', '第1条', 'この基準は、空家等を認定する判断基準を定めるものとする。'],
      ['(特定空家等及び管理不全空家等の認定)', '第2条', '認定方法は次のとおりとする。調査票の点数の合計が100点以上のものとする。'],
      ['(委員の任命)', '第3条', '会長が指名する者をもって充てる。']
    ]));
    const rows = C.alignArticles([{ articles: notice }, { articles: rule }], 0);
    eq(rows.map(r => r.cells.map(c => (c ? c[0].label : '－'))),
      [['第１', '第１条'], ['第２', '第２条'], ['－', '第３条'], ['第３', '－']], '「委員の任期」と「委員の任命」は別の行（合わない条は、その例規の前の条の行の次）');
  });

  await runTest('違う字: 書きぶりが大きく違う条（dissimilar）も、共通する部分を同じ部分として返す', () => {
    const C = coreWindow().egovExt.compare;
    const segs = C.diffAgainstBase('この条例の施行に関し必要な事項は、市長が別に定める。',
      '協議会の運営に関し必要な事項は、会長が協議会に諮って定めるものとする。', []);
    assert.strictEqual(segs.dissimilar, undefined, '4割以上同じなら書きぶりが違うとはしない');
    const far = C.diffAgainstBase('この条例の施行に関し必要な事項は、市長が別に定める。',
      '罰則については、別表に掲げるとおりとし、必要な事項は会長が協議会に諮る。', []);
    assert.strictEqual(far.dissimilar, true);
    assert.ok(far.some(s => s.type === 'same' && s.text.includes('必要な事項は')), JSON.stringify(far));
    assert.strictEqual(far.filter(s => s.type !== 'removed').map(s => s.text).join(''), '罰則については、別表に掲げるとおりとし、必要な事項は会長が協議会に諮る。', 'この例規の文はそのまま');
  });

  await runTest('違う字: 1字ずつではなく語のまとまりで比べ、項・号（行）を対応させてから比べる', () => {
    const C = coreWindow().egovExt.compare;
    eq(C._tokenize('五島市は、法第４条第１項に基づき、空家等対策の推進に関する', ['五島市']),
      ['五島市', 'は', '、', '法', '第', '４', '条', '第', '１', '項', 'に', '基', 'づき', '、', '空家等対策', 'の', '推進', 'に', '関', 'する']);
    // 「の」「を」が偶然そろって細切れにならない
    const segs = C.diffAgainstBase('所有者は、適切に管理しなければならない。', '管理者は、適正に維持管理するよう努めなければならない。', []);
    assert.ok(segs.filter(s => s.type === 'added').every(s => s.text.length >= 2), JSON.stringify(segs));
    // 2つめの項が増えても、3つめの項は基準の2つめの項と組になる（後ろが全部ずれない）
    const lines = C.diffAgainstBase('第１項の本文である。\n２　市長は、計画を定める。',
      '第１項の本文である。\n２　町長は、毎年度、調査を行う。\n３　町長は、計画を定める。', []);
    eq(lines.map(s => [s.type, s.text]), [
      ['same', '第１項の本文である。\n'],
      ['added', '２　町長は、毎年度、調査を行う。'],
      ['same', '\n'],
      ['removed', '２'],
      ['added', '３'],
      ['same', '　町長は、計画を定める。']
    ]);
  });

  await runTest('CSV: 先頭に BOM、見出しと各例規の条文、改行と引用符をくくる', () => {
    const w = coreWindow();
    const C = w.egovExt.compare;
    const docs = [{ title: '五島市空家条例', place: '長崎県 五島市', articles: readDoc(w, d1Body('五島市', GOTO)) },
      { title: '小値賀町空家条例', place: '長崎県 小値賀町', articles: readDoc(w, grBody(OJIKA)) }];
    const csv = C.toCsv(docs, C.alignArticles(docs, 0));
    assert.ok(csv.startsWith('﻿見出し,長崎県 五島市 五島市空家条例,長崎県 小値賀町 小値賀町空家条例\r\n'));
    assert.ok(csv.includes('\r\n（協力要請）,,第４条　町長は、'), csv);
    const quoted = C.toCsv([{ title: 'A' }], [{ caption: 'x', cells: [[{ text: '第１条　"引用"\n２　次の項' }]] }]);
    assert.ok(quoted.includes('x,"第１条　""引用""\n２　次の項"'), quoted);
  });

  /* ---------------------------------------------------------------- */
  await runTest('比較表の画面: ?ids= の例規を1回の問い合わせで取り、そろえた表・基準の切り替え・列を外すが動く', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b,c1-c,bad%20id', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const fetched = [];
    const SAMPLE = {
      'c1-a': { id: 'c1-a', title: '五島市空家等対策の推進に関する条例', city: '五島市', prefecture: '長崎県', municipality_type: '市', reiki_numbers: ['2015/10/01 条例第41号'], content: d1Body('五島市', GOTO) },
      'c1-b': { id: 'c1-b', title: '小値賀町空家等対策の推進に関する条例', city: '小値賀町', prefecture: '長崎県', municipality_type: '町', reiki_numbers: ['2016/03/22 条例第24号'], content: [grBody(OJIKA)] },
      'c1-c': { id: 'c1-c', title: '八幡浜市空家等対策の推進に関する条例', city: '八幡浜市', prefecture: '愛媛県', municipality_type: '市', reiki_numbers: ['2019/05/01 条例第1号'], content: grBody(YAWATAHAMA) }
    };
    w.chrome = { storage: { sync: { get: async () => ({ egovSettings: { fontFamily: 'mincho' } }) } } };
    w.fetch = async (url) => {
      fetched.push(String(url));
      const q = decodeURIComponent(String(url));
      const docs = Object.values(SAMPLE).filter(d => q.includes(`"${d.id}"`));
      return { ok: true, status: 200, json: async () => ({ response: { numFound: docs.length, docs } }) };
    };
    w.history.replaceState = () => {};
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;

    assert.strictEqual(fetched.length, 1, '問い合わせは1回');
    assert.ok(fetched[0].startsWith('https://jorei.slis.doshisha.ac.jp/api/reiki/select?'), fetched[0]);
    assert.ok(!decodeURIComponent(fetched[0]).includes('bad id'), '形の違うIDは問い合わせない');
    const heads = Array.from(doc.querySelectorAll('thead .cmp-doc-title')).map(a => a.textContent);
    eq(heads, ['五島市空家等対策の推進に関する条例', '小値賀町空家等対策の推進に関する条例', '八幡浜市空家等対策の推進に関する条例']);
    assert.strictEqual(doc.querySelector('thead .cmp-doc-number').textContent, '平成27年10月1日 条例第41号');
    assert.strictEqual(doc.querySelectorAll('thead .cmp-doc-number')[2].textContent, '令和元年5月1日 条例第1号');
    assert.ok(doc.documentElement.style.getPropertyValue('--cmp-font').includes('BIZ UDMincho'), '設定のフォントを使う');
    // 見出しの括弧を全角にそろえて表示する
    const caps = Array.from(doc.querySelectorAll('tbody .cmp-cap-text')).map(s => s.textContent);
    assert.ok(caps.includes('（設置）'), caps.join(' '));

    // 普通の大きさの表は、開いたときに条文を全部開いておき、違う字の印も出す
    assert.ok(Array.from(doc.querySelectorAll('tbody .cmp-row')).every(tr => tr.classList.contains('is-open')), '最初から全部開く');
    assert.strictEqual(doc.getElementById('cmp-expand').textContent, 'すべて畳む');
    assert.ok(!doc.getElementById('cmp-status').textContent.includes('大きい表'));
    const opened = Array.from(doc.querySelectorAll('tbody .cmp-row')).find(tr => tr.textContent.includes('（目的）'));
    assert.ok(opened.classList.contains('is-open'));
    assert.ok(opened.querySelectorAll('.cmp-art').length === 3);
    assert.strictEqual(opened.querySelectorAll('td')[1].querySelectorAll('ins, del').length, 0, '市と町の違いだけなら印を付けない');

    // 一部の例規にしかない条だけ
    const rowsSel = doc.getElementById('cmp-rows');
    rowsSel.value = 'partial';
    rowsSel.dispatchEvent(new w.Event('change'));
    assert.ok(Array.from(doc.querySelectorAll('tbody .cmp-row')).every(tr => tr.classList.contains('is-partial')));
    rowsSel.value = 'all';
    rowsSel.dispatchEvent(new w.Event('change'));

    // 基準を替える
    const select = doc.getElementById('cmp-base');
    select.value = 'c1-b';
    select.dispatchEvent(new w.Event('change'));
    assert.strictEqual(doc.querySelector('thead .cmp-doc.is-base .cmp-doc-title').textContent, '小値賀町空家等対策の推進に関する条例');

    // 列を外す
    const removeBtn = Array.from(doc.querySelectorAll('thead .cmp-doc')).find(th => th.textContent.includes('八幡浜市')).querySelector('.cmp-remove');
    removeBtn.click();
    assert.strictEqual(doc.querySelectorAll('thead .cmp-doc').length, 2);
    assert.strictEqual(fetched.length, 1, '列を外しても取り直さない');
  });

  await runTest('比較表の画面: 通信に失敗したら比較表向けの文と「やり直す」を出す（吹き出し向けの文を出さない）', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only' });
    const w = dom.window;
    let calls = 0;
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => { calls++; throw new TypeError('Failed to fetch'); };
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const status = w.document.getElementById('cmp-status');
    for (let i = 0; i < 200 && !status.classList.contains('is-error'); i++) await wait(10);
    assert.ok(status.classList.contains('is-error'));
    assert.ok(status.textContent.includes('通信に失敗しました。'), status.textContent);
    assert.ok(!status.textContent.includes('マウス'), `吹き出し向けの文を出している: ${status.textContent}`);
    assert.ok(status.querySelector('.cmp-status-retry'), '「やり直す」ボタンが無い');
    assert.strictEqual(calls, 2, '通信の失敗は1回だけ取り直す');
  });

  await runTest('比較表の画面: 「＋足す」の読み込み中に一覧を描き直しても、もう一度押せない', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const ALL = {
      'c1-a': { id: 'c1-a', title: '五島市空家等対策の推進に関する条例', city: '五島市', prefecture: '長崎県', content: d1Body('五島市', GOTO) },
      'c1-b': { id: 'c1-b', title: '小値賀町空家等対策の推進に関する条例', city: '小値賀町', prefecture: '長崎県', content: grBody(OJIKA) },
      'c1-c': { id: 'c1-c', title: '八幡浜市空家等対策の推進に関する条例', city: '八幡浜市', prefecture: '愛媛県', content: grBody(YAWATAHAMA) },
      'c1-d': { id: 'c1-d', title: '八幡浜市空家等対策の推進に関する規則', city: '八幡浜市', prefecture: '愛媛県', content: grBody(YAWATAHAMA) }
    };
    const calls = [];
    const held = [];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.history.replaceState = () => {};
    w.fetch = async (url) => {
      const q = new URL(String(url)).searchParams.get('q');
      calls.push(q);
      const body = q.startsWith('id:')
        ? Object.values(ALL).filter(d => q.includes(`"${d.id}"`))
        : Object.values(ALL).map(d => ({ id: d.id, title: d.title, city: d.city, prefecture: d.prefecture }));
      const res = { ok: true, status: 200, json: async () => ({ response: { numFound: body.length, docs: body } }) };
      // 足すときの問い合わせは、テストが離すまで返さない
      if (q.startsWith('id:') && calls.length > 1) return new Promise(resolve => held.push(() => resolve(res)));
      return res;
    };
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const doc = w.document;
    for (let i = 0; i < 50 && !doc.querySelector('.cmp-table'); i++) await wait(10);
    doc.getElementById('cmp-add-open').click();
    doc.getElementById('cmp-add-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    for (let i = 0; i < 50 && !doc.querySelector('.cmp-add-item'); i++) await wait(10);
    const btnOf = (text) => Array.from(doc.querySelectorAll('.cmp-add-item')).find(li => li.textContent.includes(text)).querySelector('.cmp-add-btn');

    btnOf('八幡浜市空家等対策の推進に関する条例').click();
    btnOf('八幡浜市空家等対策の推進に関する規則').click();
    for (let i = 0; i < 50 && held.length < 2; i++) await wait(10);
    assert.strictEqual(held.length, 2);
    // 1件目が先に終わって一覧を描き直しても、2件目のボタンは「読み込み中…」のまま
    held[0]();
    for (let i = 0; i < 50 && doc.querySelectorAll('thead .cmp-doc').length < 3; i++) await wait(10);
    const second = btnOf('八幡浜市空家等対策の推進に関する規則');
    assert.strictEqual(second.textContent, '読み込み中…');
    assert.strictEqual(second.disabled, true);
    const before = calls.length;
    second.click();
    assert.strictEqual(calls.length, before, '読み込み中の例規をもう一度問い合わせている');
    held[1]();
    for (let i = 0; i < 50 && doc.querySelectorAll('thead .cmp-doc').length < 4; i++) await wait(10);
    assert.strictEqual(doc.querySelectorAll('thead .cmp-doc').length, 4);
    assert.strictEqual(btnOf('八幡浜市空家等対策の推進に関する規則').textContent, '表にあります');
  });

  await runTest('比較表の画面: 例規が2件未満なら問い合わせず、理由を出す', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a', runScripts: 'outside-only' });
    const w = dom.window;
    let calls = 0;
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => { calls++; return { ok: true, json: async () => ({}) }; };
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    await wait(20);
    assert.strictEqual(calls, 0);
    assert.ok(w.document.getElementById('cmp-status').classList.contains('is-error'));
  });

  await runTest('CSV: 「=」「+」「-」「@」で始まる値は、表計算ソフトが数式として読まないよう頭に \' を付ける', () => {
    const C = coreWindow().egovExt.compare;
    const csv = C.toCsv([{ title: '=HYPERLINK("x")' }], [{ caption: '-1', cells: [[{ text: '@SUM(A1)' }]] }]);
    assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), csv);
    assert.ok(csv.includes("'-1,'@SUM(A1)"), csv);
  });

  await runTest('比較表の画面: 差分は並べ直すまで使い回し、行を開け閉めしても計算し直さない', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const SAMPLE = [
      { id: 'c1-a', title: '五島市空家条例', city: '五島市', prefecture: '長崎県', content: d1Body('五島市', GOTO) },
      { id: 'c1-b', title: '小値賀町空家条例', city: '小値賀町', prefecture: '長崎県', content: grBody(OJIKA) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    const C = w.egovExt.compare;
    const original = C.diffAgainstBase;
    let calls = 0;
    C.diffAgainstBase = function() { calls++; return original.apply(this, arguments); };
    w.eval(fs.readFileSync(path.join(ROOT, 'js/compare.js'), 'utf8'));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    const first = calls;
    assert.ok(first > 0, '最初から全部開いているので、開いたときに計算する');
    const toggle = () => Array.from(doc.querySelectorAll('.cmp-toggle')).find(b => b.textContent.includes('（目的）'));
    toggle().click(); // 閉じる（すべて開くを解く）
    toggle().click(); // 開く
    assert.strictEqual(calls, first, '開け閉めでは計算し直さない');
    const sel = doc.getElementById('cmp-base');
    sel.value = 'c1-b';
    sel.dispatchEvent(new w.Event('change'));
    doc.getElementById('cmp-expand').click(); // 開く（「目的」の行の開け閉めで「すべて開く」は解けている）
    assert.ok(calls > first, '基準を替えたら計算し直す');
  });

  await runTest('比較表の画面: 大きい表（80行・8万字を超える）は、条文を閉じた状態で開き、そのことを書く', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const many = (n) => Array.from({ length: n }, (_, i) => [`（見出し${i + 1}）`, `第${i + 1}条`, `第${i + 1}条の本文である。`]);
    const SAMPLE = [
      { id: 'c1-a', title: '甲市大きい条例', city: '甲市', prefecture: '某県', content: grBody(many(90)) },
      { id: 'c1-b', title: '乙市大きい条例', city: '乙市', prefecture: '某県', content: grBody(many(90)) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row').length, 90);
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, 0, '大きい表は閉じておく');
    assert.ok(doc.getElementById('cmp-status').textContent.includes('大きい表なので、条文は畳んであります'));
    assert.strictEqual(doc.getElementById('cmp-expand').textContent, 'すべて展開');
    assert.ok(doc.getElementById('cmp-expand').getAttribute('data-egov-hint').includes('展開します'));
    doc.getElementById('cmp-expand').click();
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, 90, '「すべて展開」で開ける');
    assert.ok(!doc.getElementById('cmp-status').textContent.includes('大きい表'), '開いたら断り書きを消す');
  });

  await runTest('比較表の画面: 条ごとに基準との一致率の札を出し、「違いのある行だけ」で同じ行を隠す', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const SAMPLE = [
      { id: 'c1-a', title: '甲市条例', city: '甲市', prefecture: '某県', content: grBody([
        ['（目的）', '第１条', 'この条例は、甲市の空家等の対策を定める。'],
        ['（委員）', '第２条', '委員は、十二人以内とする。'],
        ['（委任）', '第３条', 'この条例の施行に関し必要な事項は、市長が別に定める。']]) },
      { id: 'c1-b', title: '乙町条例', city: '乙町', prefecture: '某県', content: grBody([
        ['（目的）', '第１条', 'この条例は、乙町の空家等の対策を定める。'],
        ['（委員）', '第２条', '委員は、１５人以内とする。'],
        ['（委任）', '第３条', '罰則については、別表に掲げるとおりとし、過料を科す。']]) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    assert.ok(html.includes('href="css/hint.css"'), '比較表の画面でも札の説明（ext.setHint）の見た目を読む');
    const badgeOf = (cap) => Array.from(doc.querySelectorAll('tbody .cmp-row')).find(tr => tr.textContent.includes(cap)).querySelectorAll('td')[1].querySelector('.cmp-match');
    assert.strictEqual(badgeOf('（目的）').textContent, '基準と同じ', '自治体名・市町の違いだけなら同じ');
    assert.ok(/^一致 \d+%$/.test(badgeOf('（委員）').textContent), badgeOf('（委員）').textContent);
    assert.ok(badgeOf('（委任）').textContent.includes('書きぶりが違う'), '書きぶりが違う条は札で控えめに知らせる');
    assert.ok(badgeOf('（委任）').getAttribute('data-egov-hint').includes('共通する部分に下線'), '理由は札の説明に');
    assert.strictEqual(doc.querySelector('.cmp-dissimilar'), null, '以前のオレンジの文は出さない');
    // 札は条文の上の帯に置く。帯は基準の列にも置き（空）、どの列も条文の始まりの高さをそろえる
    const rowOf = (cap) => Array.from(doc.querySelectorAll('tbody .cmp-row')).find(tr => tr.textContent.includes(cap));
    const cellsOf = (cap) => Array.from(rowOf(cap).querySelectorAll('td'));
    eq(cellsOf('（委員）').map(td => td.firstElementChild.className), ['cmp-cell-strip', 'cmp-cell-strip'], '基準の列にも同じ帯');
    assert.strictEqual(cellsOf('（委員）')[0].querySelector('.cmp-cell-strip').children.length, 0, '基準の列の帯は空');
    assert.ok(cellsOf('（委員）')[1].querySelector('.cmp-cell-strip .cmp-match'));
    // 一致率をオフにすると帯が消え、条文がセルのいちばん上から始まる
    const matchBox = doc.getElementById('cmp-match');
    matchBox.checked = false;
    matchBox.dispatchEvent(new w.Event('change'));
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-match').length, 0, '一致率をオフにすると札を出さない');
    eq(cellsOf('（委員）').map(td => td.firstElementChild.className), ['cmp-art', 'cmp-art'], '帯も出さない');
    assert.ok(doc.getElementById('cmp-status').textContent.includes('違いのある行は 2行'), 'オフでも違いのある行は数える');
    matchBox.checked = true;
    matchBox.dispatchEvent(new w.Event('change'));
    assert.strictEqual(doc.querySelectorAll('tbody td.is-base .cmp-match').length, 0, '基準の列には札を出さない');
    assert.ok(doc.getElementById('cmp-status').textContent.includes('違いのある行は 2行'), doc.getElementById('cmp-status').textContent);
    // 違いのある行だけ
    const only = doc.getElementById('cmp-rows');
    only.value = 'diff';
    only.dispatchEvent(new w.Event('change'));
    eq(Array.from(doc.querySelectorAll('tbody .cmp-cap-text')).map(e => e.textContent), ['（委員）', '（委任）']);
    // 閉じた行にも札を出す
    doc.getElementById('cmp-expand').click();
    assert.ok(/^一致 \d+%$/.test(badgeOf('（委員）').textContent), '閉じた行にも一致率');
  });

  await runTest('比較表の画面: 縦・横で印刷するときは用紙の向きを決め、閉じた行も開いて刷り、刷り終えたら元に戻す', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    assert.ok(html.includes('href="css/hint.css"'), '比較表の画面でもボタンの説明の見た目を読む');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const SAMPLE = [
      { id: 'c1-a', title: '五島市空家条例', city: '五島市', prefecture: '長崎県', content: d1Body('五島市', GOTO) },
      { id: 'c1-b', title: '小値賀町空家条例', city: '小値賀町', prefecture: '長崎県', content: grBody(OJIKA) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    doc.getElementById('cmp-expand').click(); // すべて閉じる
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, 0);
    const seen = [];
    w.print = () => {
      seen.push({
        page: doc.getElementById('cmp-page-style').textContent,
        mode: doc.documentElement.dataset.print,
        open: doc.querySelectorAll('tbody .cmp-row.is-open').length,
        rows: doc.querySelectorAll('tbody .cmp-row').length,
        meta: doc.getElementById('cmp-print-meta').textContent
      });
    };
    doc.getElementById('cmp-print-landscape').click();
    assert.strictEqual(seen.length, 1);
    assert.ok(seen[0].page.includes('size: A4 landscape'), seen[0].page);
    assert.strictEqual(seen[0].mode, 'landscape');
    assert.strictEqual(seen[0].open, seen[0].rows, '閉じた行も開いて刷る');
    assert.ok(seen[0].meta.includes('印刷') && seen[0].meta.includes('基準: 長崎県 五島市 五島市空家条例') && seen[0].meta.includes('出典'), seen[0].meta);
    await wait(10);
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, 0, '刷り終えたら閉じた状態に戻す');
    assert.strictEqual(doc.documentElement.dataset.print, undefined);
    assert.strictEqual(doc.getElementById('cmp-page-style').textContent, '', 'Ctrl+P では向きを決めない');
    doc.getElementById('cmp-print-portrait').click();
    assert.ok(seen[1].page.includes('size: A4 portrait'));
    assert.ok(doc.getElementById('cmp-print-portrait').getAttribute('data-egov-hint').includes('PDF に保存'));
    await wait(10);

    // Ctrl+P（ブラウザの印刷）でも同じ準備をする。向きは決めない
    doc.getElementById('cmp-print-meta').textContent = '';
    w.dispatchEvent(new w.Event('beforeprint'));
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, doc.querySelectorAll('tbody .cmp-row').length, 'Ctrl+P で畳んだ行を開いていない');
    assert.ok(doc.getElementById('cmp-print-meta').textContent.includes('出典'), 'Ctrl+P で日付・基準・出典の欄が空');
    assert.strictEqual(doc.getElementById('cmp-page-style').textContent, '', 'Ctrl+P では向きを決めない');
    assert.strictEqual(doc.documentElement.dataset.print, undefined);
    w.dispatchEvent(new w.Event('afterprint'));
    assert.strictEqual(doc.querySelectorAll('tbody .cmp-row.is-open').length, 0, '刷り終えたら畳んだ状態に戻す');
  });

  await runTest('例規を足す: 検索語は語ごとに題名・自治体名のどれかに含むものを、最新の版だけ探す', () => {
    const C = coreWindow().egovExt.compare;
    const q = C.buildSearchQuery('空家等　萩市');
    assert.strictEqual(q.fq, 'collection:latest');
    assert.strictEqual(q.q, '(title:"空家等" OR city:"空家等" OR prefecture:"空家等") AND (title:"萩市" OR city:"萩市" OR prefecture:"萩市")');
    assert.ok(!C.buildSearchQuery('a"b\\c').q.includes('\\'), '引用符・円記号は問い合わせを壊さないよう外す');
    assert.strictEqual(C.buildSearchQuery('   '), null);
  });

  await runTest('比較表の画面: 「＋例規を足す」で題名を検索し、選んだ例規を1回の問い合わせで取って右端の列に足す', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const ALL = {
      'c1-a': { id: 'c1-a', title: '五島市空家等対策の推進に関する条例', city: '五島市', prefecture: '長崎県', content: d1Body('五島市', GOTO) },
      'c1-b': { id: 'c1-b', title: '小値賀町空家等対策の推進に関する条例', city: '小値賀町', prefecture: '長崎県', content: grBody(OJIKA) },
      'c1-c': { id: 'c1-c', title: '八幡浜市空家等対策の推進に関する条例', city: '八幡浜市', prefecture: '愛媛県', reiki_numbers: ['2019/05/01 条例第1号'], content: grBody(YAWATAHAMA) }
    };
    const calls = [];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.history.replaceState = (a, b, url) => { w.__lastUrl = url; };
    w.fetch = async (url) => {
      const params = new URL(String(url)).searchParams;
      calls.push({ q: params.get('q'), fq: params.get('fq'), fl: params.get('fl') });
      const q = params.get('q');
      let docs;
      if (q.startsWith('id:')) docs = Object.values(ALL).filter(d => q.includes(`"${d.id}"`));
      else docs = Object.values(ALL).map(d => ({ id: d.id, title: d.title, city: d.city, prefecture: d.prefecture, reiki_numbers: d.reiki_numbers }));
      return { ok: true, status: 200, json: async () => ({ response: { numFound: docs.length, docs } }) };
    };
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    assert.strictEqual(calls.length, 1, '開いたときの問い合わせは1回だけ');

    doc.getElementById('cmp-add-open').click();
    assert.strictEqual(doc.getElementById('cmp-add').hidden, false);
    assert.strictEqual(doc.getElementById('cmp-add-query').value, '空家等対策の推進に関する条例', '基準の題名から自治体名を外した語が入る');
    assert.strictEqual(calls.length, 1, '欄を開いただけでは問い合わせない');

    doc.getElementById('cmp-add-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    for (let i = 0; i < 50 && !doc.querySelector('.cmp-add-item'); i++) await wait(10);
    assert.strictEqual(calls.length, 2);
    assert.ok(calls[1].q.includes('title:"空家等対策の推進に関する条例"'), calls[1].q);
    assert.strictEqual(calls[1].fq, 'collection:latest', '最新の版だけ');
    assert.ok(!calls[1].fl.includes('content'), '検索では本文を取らない');
    const items = Array.from(doc.querySelectorAll('.cmp-add-item'));
    assert.strictEqual(items.length, 3);
    const btnOf = (city) => items.find(li => li.textContent.includes(city)).querySelector('.cmp-add-btn');
    assert.strictEqual(btnOf('五島市').textContent, '表にあります');
    assert.strictEqual(btnOf('五島市').disabled, true);

    btnOf('八幡浜市').click();
    for (let i = 0; i < 50 && doc.querySelectorAll('thead .cmp-doc').length < 3; i++) await wait(10);
    assert.strictEqual(calls.length, 3, '足すときの問い合わせは1回');
    assert.strictEqual(calls[2].q, 'id:("c1-c")');
    const heads = Array.from(doc.querySelectorAll('thead .cmp-doc-title')).map(a => a.textContent);
    eq(heads, ['五島市空家等対策の推進に関する条例', '小値賀町空家等対策の推進に関する条例', '八幡浜市空家等対策の推進に関する条例'], '基準はそのまま、右端に足す');
    assert.ok(String(w.__lastUrl).includes('ids=c1-a%2Cc1-b%2Cc1-c'), 'URL の ids にも足す（読み込み直しても残る）');
    assert.ok(doc.title.startsWith('条文比較表（3件）'), 'タブの名前の件数も変える');
    const after = Array.from(doc.querySelectorAll('.cmp-add-item')).find(li => li.textContent.includes('八幡浜市')).querySelector('.cmp-add-btn');
    assert.strictEqual(after.textContent, '表にあります');
    assert.ok(doc.getElementById('cmp-add-status').textContent.includes('足しました'));
  });

  await runTest('比較表の画面: ヘッダーは1行に収める（行の絞り込みは1つの選択欄、保存・印刷はメニュー、説明は札）', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b,c1-zz', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const SAMPLE = [
      { id: 'c1-a', title: '五島市空家条例', city: '五島市', prefecture: '長崎県', content: d1Body('五島市', GOTO) },
      { id: 'c1-b', title: '小値賀町空家条例', city: '小値賀町', prefecture: '長崎県', content: grBody(OJIKA) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    assert.strictEqual(doc.querySelector('.cmp-sub'), null, '説明文の行は置かない');
    assert.ok(doc.getElementById('cmp-title').getAttribute('data-egov-hint').includes('本則の条だけ'), '説明は題名の札に');
    assert.ok(doc.getElementById('cmp-legend-note').getAttribute('data-egov-hint').includes('数字の書き方'));
    assert.strictEqual(doc.querySelectorAll('#cmp-toolbar input[type="checkbox"]').length, 0, 'ヘッダーにチェック欄は置かない');
    eq(Array.from(doc.querySelectorAll('#cmp-view select, #cmp-view input[type="checkbox"]')).map(i => i.id), ['cmp-diff-mode', 'cmp-match'], '表示の切り替えは凡例の行に');
    assert.ok(doc.getElementById('cmp-match').closest('.cmp-pill'), '一致率は条文ページの切り替えボタンと同じ形（中身はチェック欄）');
    eq(Array.from(doc.querySelectorAll('#cmp-rows option')).map(o => o.value), ['all', 'diff', 'partial']);
    assert.ok(doc.getElementById('cmp-status').textContent.includes('見つからなかった例規: c1-zz'), '見つからなかった例規は件数の行に');
    // 保存・印刷のメニュー: 項目を押すと閉じる
    const menu = doc.getElementById('cmp-menu');
    menu.open = true;
    w.URL.createObjectURL = () => 'blob:x';
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function() {};
    doc.getElementById('cmp-csv').click();
    assert.strictEqual(menu.open, false, '選んだら閉じる');
    menu.open = true;
    doc.body.click();
    assert.strictEqual(menu.open, false, '外を押したら閉じる');
  });

  await runTest('比較表の画面: 基準との違いは「表示」（基準だけの字は ▾ の印）・「基準の字も並べる」・「出さない」、書きぶりが違う条は共通する部分に下線', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'compare.html'), 'utf8').replace(/<script src="[^"]+"><\/script>/g, '');
    const dom = new JSDOM(html, { url: 'chrome-extension://abc/compare.html?ids=c1-a,c1-b', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const SAMPLE = [
      { id: 'c1-a', title: '甲市条例', city: '甲市', prefecture: '某県', content: grBody([
        ['（委員）', '第１条', '委員は、学識経験を有する者のうちから市長が委嘱する。'],
        ['（委任）', '第２条', 'この条例の施行に関し必要な事項は、市長が別に定める。']]) },
      { id: 'c1-b', title: '乙町条例', city: '乙町', prefecture: '某県', content: grBody([
        ['（委員）', '第１条', '委員は、町長が委嘱する。'],
        ['（委任）', '第２条', '罰則については、別表に掲げるとおりとし、必要な事項は会長が協議会に諮る。']]) }
    ];
    w.chrome = { storage: { sync: { get: async () => ({}) } } };
    w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ response: { docs: SAMPLE } }) });
    ['js/utils.js', 'js/local_ref.js', 'js/compare_core.js', 'js/compare.js'].forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    for (let i = 0; i < 50 && !w.document.querySelector('.cmp-table'); i++) await wait(10);
    const doc = w.document;
    const cell = (cap) => Array.from(doc.querySelectorAll('tbody .cmp-row')).find(tr => tr.textContent.includes(cap)).querySelectorAll('td')[1];
    const mode = doc.getElementById('cmp-diff-mode');
    const setMode = (v) => { mode.value = v; mode.dispatchEvent(new w.Event('change')); };

    // 表示: 基準だけの字は条文に入れず、▾ の印に（乗せると基準の字が出る）
    const marks = cell('（委員）').querySelectorAll('.cmp-del-mark');
    assert.ok(marks.length >= 1);
    assert.ok(marks[0].getAttribute('data-egov-hint').includes('学識経験を有する者のうちから'), marks[0].getAttribute('data-egov-hint'));
    assert.strictEqual(cell('（委員）').querySelector('del'), null);
    assert.ok(cell('（委員）').querySelector('.cmp-art').textContent.replace(/▾/g, '').includes('委員は、町長が委嘱する。'), 'この例規の条文はそのまま読める');
    assert.ok(doc.getElementById('cmp-legend').textContent.includes('▾基準だけの字'));
    assert.ok(doc.querySelector('#cmp-legend .cmp-legend-mark').getAttribute('data-egov-hint').includes('マウスを乗せると'));
    // 書きぶりが違う条: 違う字の色の代わりに、共通する部分に下線
    const far = cell('（委任）');
    assert.strictEqual(far.querySelector('ins'), null, '書きぶりが違う条は緑にしない');
    assert.ok(Array.from(far.querySelectorAll('.cmp-common')).some(e => e.textContent.includes('必要な事項は')), far.innerHTML);
    // 基準の字も並べる
    setMode('inline');
    assert.ok(cell('（委員）').querySelector('del'));
    assert.strictEqual(cell('（委員）').querySelector('.cmp-del-mark'), null);
    assert.ok(doc.getElementById('cmp-legend').textContent.includes('基準だけの字'));
    // 出さない
    setMode('off');
    assert.strictEqual(doc.querySelectorAll('tbody ins, tbody del, tbody .cmp-del-mark, tbody .cmp-common').length, 0);
    assert.strictEqual(doc.getElementById('cmp-legend').hidden, true);
    // 印刷では印に乗せられないので、基準の字も並べて刷り、刷り終えたら戻す
    setMode('mark');
    let printed = null;
    w.print = () => { printed = { del: doc.querySelectorAll('tbody del').length, marks: doc.querySelectorAll('tbody .cmp-del-mark').length }; };
    doc.getElementById('cmp-print-landscape').click();
    assert.ok(printed.del > 0 && printed.marks === 0, JSON.stringify(printed));
    await wait(10);
    assert.ok(doc.querySelectorAll('tbody .cmp-del-mark').length > 0, '刷り終えたら印に戻す');
    // Ctrl+P でも基準の字を並べて刷る
    w.dispatchEvent(new w.Event('beforeprint'));
    assert.ok(doc.querySelectorAll('tbody del').length > 0 && doc.querySelectorAll('tbody .cmp-del-mark').length === 0, 'Ctrl+P で基準の字が紙に残らない');
    w.dispatchEvent(new w.Event('afterprint'));
    assert.ok(doc.querySelectorAll('tbody .cmp-del-mark').length > 0, 'Ctrl+P の後に印に戻す');
    assert.strictEqual(mode.value, 'mark');
  });

  await runTest('背景処理: 比較表を押したタブと同じウィンドウの右隣に開き、送り元に返事をする', () => {
    const created = [];
    const responses = [];
    let listener = null;
    const chrome = {
      runtime: { id: 'ext', getURL: (p) => `chrome-extension://ext/${p}`, onStartup: { addListener() {} }, onInstalled: { addListener() {} }, onMessage: { addListener: (fn) => { listener = fn; } } },
      storage: { sync: { get() {} }, onChanged: { addListener() {} } },
      action: { setIcon: () => Promise.resolve() },
      tabs: { create: (opts) => { created.push(opts); return Promise.resolve({}); } }
    };
    new Function('chrome', fs.readFileSync(path.join(ROOT, 'js/background.js'), 'utf8'))(chrome);
    const tab = { id: 7, index: 3, windowId: 2 };
    listener({ type: 'EGOV_OPEN_COMPARE', ids: ['c1-a', 'c1-b', 'bad id'] }, { id: 'ext', tab }, (r) => responses.push(r));
    eq(created, [{ url: 'chrome-extension://ext/compare.html?ids=c1-a,c1-b', windowId: 2, index: 4, openerTabId: 7 }]);
    eq(responses, [{ ok: true }]);
    // 他の拡張機能からのメッセージは受けない
    listener({ type: 'EGOV_OPEN_COMPARE', ids: ['c1-a', 'c1-b'] }, { id: 'other', tab }, (r) => responses.push(r));
    assert.strictEqual(created.length, 1);
    // 1件だけなら開かない
    listener({ type: 'EGOV_OPEN_COMPARE', ids: ['c1-a'] }, { id: 'ext', tab }, (r) => responses.push(r));
    assert.strictEqual(created.length, 1);
    eq(responses, [{ ok: true }, { ok: false }]);
  });

  /* ---------------------------------------------------------------- */
  /** content_scripts を読み込んだ対象サイトの窓（入口のテスト用） */
  async function entryWindow(url, bodyHtml, stored = [], syncData = {}) {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>${bodyHtml}</body></html>`, { url, runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const local = { egovCompareBasket: stored };
    const sync = { ...syncData };
    const sent = [];
    const listeners = [];
    const messageListeners = [];
    w.chrome = {
      storage: {
        sync: {
          get: async (keys) => {
            if (keys === null || keys === undefined) return { ...sync };
            if (typeof keys === 'string') return sync[keys] === undefined ? {} : { [keys]: sync[keys] };
            return {};
          },
          set: async (obj) => {
            Object.assign(sync, obj);
            const changes = {};
            Object.keys(obj).forEach(k => { changes[k] = { newValue: obj[k] }; });
            listeners.forEach(fn => fn(changes, 'sync'));
          },
          remove: async (key) => {
            delete sync[key];
            listeners.forEach(fn => fn({ [key]: { oldValue: true } }, 'sync'));
          }
        },
        local: {
          get: async () => ({ ...local }),
          set: async (obj) => {
            const old = local.egovCompareBasket;
            Object.assign(local, obj);
            listeners.forEach(fn => fn({ egovCompareBasket: { oldValue: old, newValue: obj.egovCompareBasket } }, 'local'));
          }
        },
        onChanged: { addListener: (fn) => listeners.push(fn) }
      },
      runtime: { onMessage: { addListener: (fn) => messageListeners.push(fn) }, sendMessage: (msg) => sent.push(msg) }
    };
    w.fetch = async () => ({ ok: false, status: 599, json: async () => ({}) });
    w.requestIdleCallback = undefined;
    manifest.content_scripts[0].js.forEach(f => w.eval(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    await wait(30);
    return { w, doc: w.document, local, sent, sync, messageListeners };
  }

  const card = (id, title, place) => `<div class="reiki"><div class="columns reiki-title"><div class="column is-narrow is-7"><h1><a href="/reiki/${id}?keyword=x" target="_blank">${title}</a></h1></div><div class="column has-text-right"> 第10編：建設 </div></div><div class="reiki-content"><div>${place} <span>&nbsp;令和5年12月15日 条例第38号</span></div></div></div>`;

  await runTest('入口（検索結果）: 各例規に「比較」のチェック欄を置き、選ぶとかごに入り、左下の欄から比較表を開く', async () => {
    const { w, doc, local, sent } = await entryWindow('https://jorei.slis.doshisha.ac.jp/search?simple=x',
      `<div class="result-list">${card('c2607-1-a', '萩市空家等対策の推進に関する条例', '山口県 萩市')}${card('c2607-2-b', '三次市空家等対策の推進に関する条例', '広島県&nbsp;三次市')}</div>`);
    const checks = doc.querySelectorAll('.egov-ext-compare-check input');
    assert.strictEqual(checks.length, 2);
    assert.ok(!doc.getElementById('egov-ext-compare-bar'), 'かごが空なら欄を出さない');
    checks[0].checked = true;
    checks[0].dispatchEvent(new w.Event('change'));
    checks[1].checked = true;
    checks[1].dispatchEvent(new w.Event('change'));
    await wait(10);
    eq(local.egovCompareBasket, [
      { id: 'c2607-1-a', title: '萩市空家等対策の推進に関する条例', place: '山口県 萩市' },
      { id: 'c2607-2-b', title: '三次市空家等対策の推進に関する条例', place: '広島県 三次市' }
    ]);
    const bar = doc.getElementById('egov-ext-compare-bar');
    assert.ok(bar && bar.textContent.includes('条文比較 2件'));
    const open = bar.querySelector('.egov-ext-compare-bar-open');
    assert.strictEqual(open.disabled, false);
    open.click();
    eq(sent, [{ type: 'EGOV_OPEN_COMPARE', ids: ['c2607-1-a', 'c2607-2-b'] }]);

    // ページ送りで同じ要素の中身が別の例規に入れ替わったら、チェックも合わせ直す
    const link = doc.querySelector('.reiki a');
    link.setAttribute('href', '/reiki/c2607-9-z');
    link.textContent = '別の例規';
    await wait(250);
    const first = doc.querySelector('.egov-ext-compare-check');
    assert.strictEqual(first.dataset.id, 'c2607-9-z');
    assert.strictEqual(first.querySelector('input').checked, false);
  });

  await runTest('入口（検索結果）: 8件選ぶと残りのチェック欄は選べない', async () => {
    const stored = Array.from({ length: 8 }, (_, i) => ({ id: `c2607-0-${i}`, title: `例規${i}`, place: '' }));
    const { doc } = await entryWindow('https://jorei.slis.doshisha.ac.jp/search?simple=x',
      `<div class="result-list">${card('c2607-0-1', '例規1', 'A県 B市')}${card('c2607-9-9', '例規9', 'A県 C市')}</div>`, stored);
    const [inBasket, other] = doc.querySelectorAll('.egov-ext-compare-check input');
    assert.strictEqual(inBasket.checked, true);
    assert.strictEqual(inBasket.disabled, false, '入っている例規は外せる');
    assert.strictEqual(other.disabled, true);
  });

  await runTest('入口（本文）: 題名の下に「比較に加える」と、自治体名を外した題名で探すリンクを置く', async () => {
    const page = `<div class="reiki-detail"><div class="title"><h1>三次市空家等対策の推進に関する条例</h1></div>
      <div class="columns"><div class="column is-2 meta"><aside class="menu"><p class="menu-label"> 自治体 </p><ul class="menu-list"><li>広島県&nbsp;三次市</li></ul></aside></div>
      <div id="content" class="column">${grBody(GOTO)}</div></div></div>`;
    const { w, doc, local } = await entryWindow('https://jorei.slis.doshisha.ac.jp/reiki/c2607-342092-03230958', page,
      [{ id: 'c2607-1-a', title: '萩市空家等対策の推進に関する条例', place: '山口県 萩市' }]);
    const box = doc.querySelector('div.title > h1 + .egov-ext-title-tools > .egov-ext-compare-entry');
    assert.ok(box, '題名の下の道具の行に置く');
    const find = box.querySelector('.egov-ext-compare-find');
    assert.strictEqual(find.getAttribute('href'), `/search?simple=${encodeURIComponent('空家等対策の推進に関する条例')}`);
    const add = box.querySelector('.egov-ext-compare-add');
    assert.ok(add.textContent.includes('比較に加える'));
    add.click();
    await wait(10);
    eq(local.egovCompareBasket[1], { id: 'c2607-342092-03230958', title: '三次市空家等対策の推進に関する条例', place: '広島県 三次市' });
    assert.ok(box.querySelector('.egov-ext-compare-add').textContent.includes('比較に加えた'));
    // 本文の処理（構造索引）は入口のボタンを行として拾わない
    assert.ok(!doc.querySelector('#content .egov-ext-compare-entry'));
    // 機能をオフにすると入口を消す
    await w.egovExt.setupCompareEntry({ global: true, compare: false });
    assert.ok(!doc.querySelector('.egov-ext-compare-entry'));
    assert.ok(!doc.getElementById('egov-ext-compare-bar'));
  });

  await runTest('お気に入り（本文）: 題名の下の行の先頭に「☆ お気に入り」を置き、版を除いた ID の鍵で登録・解除する', async () => {
    const page = `<div class="reiki-detail"><div class="title"><h1>三次市空家等対策の推進に関する条例</h1></div>
      <div class="columns"><div class="column is-2 meta"><aside class="menu"><p class="menu-label"> 自治体 </p><ul class="menu-list"><li>広島県&nbsp;三次市</li></ul></aside></div>
      <div id="content" class="column">${grBody(GOTO)}</div></div></div>`;
    const { w, doc, sync, messageListeners } = await entryWindow('https://jorei.slis.doshisha.ac.jp/reiki/c2607-342092-03230958', page, [],
      { 'joreiFav:011002-71650058': { i: 'c2607-011002-71650058', t: '札幌市情報公開条例', p: '北海道 札幌市', a: 1 } });
    const row = doc.querySelector('div.title > h1 + .egov-ext-title-tools');
    assert.ok(row, '題名の直後に道具の行');
    const btn = row.firstElementChild;
    assert.ok(btn.classList.contains('egov-ext-fav-btn'), 'お気に入りは行の先頭（比較に加えるの前）');
    assert.ok(btn.nextElementSibling.classList.contains('egov-ext-compare-entry'));
    assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');
    assert.ok(btn.getAttribute('data-egov-hint'), '説明の札を付ける');
    assert.ok(!btn.hasAttribute('title'));
    btn.click();
    await wait(20);
    eq(Object.keys(sync).sort(), ['joreiFav:011002-71650058', 'joreiFav:342092-03230958']);
    const saved = sync['joreiFav:342092-03230958'];
    assert.strictEqual(saved.i, 'c2607-342092-03230958');
    assert.strictEqual(saved.t, '三次市空家等対策の推進に関する条例');
    assert.strictEqual(saved.p, '広島県 三次市');
    assert.ok(btn.classList.contains('is-favorite'));
    assert.strictEqual(btn.textContent, 'お気に入り済み');
    // 本文の処理（構造索引）は道具の行を拾わない
    assert.ok(!doc.querySelector('#content .egov-ext-title-tools'));

    // ポップアップの「開いている例規」への返事
    const replies = [];
    messageListeners.forEach(fn => fn({ type: 'EGOV_GET_REIKI_INFO' }, {}, (r) => replies.push(r)));
    eq(replies, [{ reiki: { id: 'c2607-342092-03230958', title: '三次市空家等対策の推進に関する条例', place: '広島県 三次市' } }]);

    // ほかの画面（ポップアップ等）で外されたら見た目を合わせる
    await w.chrome.storage.sync.remove('joreiFav:342092-03230958');
    await wait(200);
    assert.ok(!btn.classList.contains('is-favorite'));
    // もう一度押すと登録、もう一度で解除
    btn.click();
    await wait(20);
    assert.ok(sync['joreiFav:342092-03230958']);
    btn.click();
    await wait(20);
    assert.strictEqual(sync['joreiFav:342092-03230958'], undefined);

    // 設定でオフにするとボタンを消す（比較の入口は残る）。両方オフなら行ごと消す
    await w.egovExt.setupFavoriteButton({ global: true, favorite: false });
    assert.ok(!doc.querySelector('.egov-ext-fav-btn'));
    assert.ok(doc.querySelector('.egov-ext-title-tools > .egov-ext-compare-entry'));
    await w.egovExt.setupCompareEntry({ global: true, compare: false });
    assert.ok(!doc.querySelector('.egov-ext-title-tools'));
  });

  await runTest('お気に入り（本文）: 条文比較表がオフでもボタンを題名の下に出し、行を作り直し続けない', async () => {
    const page = `<div class="reiki-detail"><div class="title"><h1>三次市空家等対策の推進に関する条例</h1></div>
      <div class="columns"><div id="content" class="column">${grBody(GOTO)}</div></div></div>`;
    const { w, doc } = await entryWindow('https://jorei.slis.doshisha.ac.jp/reiki/c2607-342092-03230958', page);
    // 両方を一度消し、比較の入口はオフのままお気に入りだけを出す（行を新しく作る道すじ）
    await w.egovExt.setupFavoriteButton({ global: true, favorite: false });
    await w.egovExt.setupCompareEntry({ global: true, compare: false });
    assert.ok(!doc.querySelector('.egov-ext-title-tools'));
    await w.egovExt.setupFavoriteButton({ global: true, favorite: true });
    await wait(400);
    const btn = doc.querySelector('div.title > h1 + .egov-ext-title-tools > .egov-ext-fav-btn');
    assert.ok(btn, '比較の入口が無くてもボタンを出す');
    // 落ち着いたあとは道具の行を作り直さない
    let mutations = 0;
    new w.MutationObserver((list) => { mutations += list.length; }).observe(doc.querySelector('div.title'), { childList: true, subtree: true });
    await wait(500);
    assert.strictEqual(mutations, 0);
    assert.strictEqual(doc.querySelector('.egov-ext-fav-btn'), btn);
  });

  await runTest('お気に入り: 版を除いた鍵の作り方', async () => {
    const { w } = await entryWindow('https://jorei.slis.doshisha.ac.jp/search?simple=x', '');
    const ext = w.egovExt;
    assert.strictEqual(ext.favoriteKeyOf('c2607-011002-71650058'), '011002-71650058');
    assert.strictEqual(ext.favoriteKeyOf('c1807-011002-71650058'), '011002-71650058', '版が違っても同じ鍵');
    assert.strictEqual(ext.favoriteKeyOf('abc-123'), 'abc-123', '版の付かない形はそのまま');
    assert.strictEqual(ext.favoriteKeyOf('a/b'), null);
    assert.strictEqual(ext.favoriteKeyOf(''), null);
  });

  console.log(`\n${passedTests}/${totalTests} 件成功`);
  if (passedTests !== totalTests) process.exitCode = 1;
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
