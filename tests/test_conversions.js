/**
 * tests/test_conversions.js
 *
 * 各種テキスト変換・抽出ロジックの単体テストスイート。
 * 以下のモジュールを網羅的に検証します：
 *   1. 漢数字・アラビア数字変換 (utils.js)
 *   2. 全角・半角正規化 (half_to_full.js)
 *   3. 横書き表記変換 (horizontal.js)
 *   4. 接続詞ハイライト解析 (conjunction.js)
 *   5. 括弧書き深さ解析・薄字化 (dim.js)
 *   6. 条・項・号インデント判定 (indent.js)
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');

// JSDOM環境の作成
const dom = new JSDOM(`<!DOCTYPE html><html><body></body></html>`, { pretendToBeVisual: true });
const { window } = dom;

global.window = window;
global.document = window.document;
global.Node = window.Node;
global.NodeFilter = window.NodeFilter;
global.DOMParser = window.DOMParser;

// 必要なスクリプトをロード
['utils.js', 'horizontal.js', 'half_to_full.js', 'dim.js', 'conjunction.js', 'indent.js', 'external_law.js', 'related_reiki.js', 'local_ref.js', 'refer_popup.js', 'jump_toc.js'].forEach(file => {
  const code = fs.readFileSync(path.join(ROOT, 'js', file), 'utf8');
  window.eval(code);
});

const ext = window.egovExt;

let totalTests = 0;
let passedTests = 0;

/**
 * 非同期テスト用。runTest は fn() を await しないため、
 * Promise を返すテストはこちらを await して実行する
 * （await し忘れると失敗が握り潰されて素通りする）。
 */
async function runTestAsync(name, fn) {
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

function runTest(name, fn) {
  totalTests++;
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    throw err;
  }
}

async function runAsyncTest(name, fn) {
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

async function main() {
  console.log('=== 条例Webアーカイブひもとき: 単体ロジック変換テスト ===\n');

  // =============================================================================
  // 1. 漢数字・アラビア数字変換 (utils.js)
  // =============================================================================
  console.log('--- 1. 漢数字・アラビア数字変換 (utils.js) ---');

  runTest('1桁漢数字の変換', () => {
    assert.strictEqual(ext.kanjiToArabic('一'), '1');
    assert.strictEqual(ext.kanjiToArabic('五'), '5');
    assert.strictEqual(ext.kanjiToArabic('九'), '9');
    assert.strictEqual(ext.kanjiToArabic('〇'), '0');
  });

  runTest('十〜千の位を含む漢数字の変換', () => {
    assert.strictEqual(ext.kanjiToArabic('十'), '10');
    assert.strictEqual(ext.kanjiToArabic('十五'), '15');
    assert.strictEqual(ext.kanjiToArabic('二十'), '20');
    assert.strictEqual(ext.kanjiToArabic('二十五'), '25');
    assert.strictEqual(ext.kanjiToArabic('百'), '100');
    assert.strictEqual(ext.kanjiToArabic('百二十三'), '123');
    assert.strictEqual(ext.kanjiToArabic('一千四十四'), '1044');
    assert.strictEqual(ext.kanjiToArabic('二千五百'), '2500');
  });

  runTest('万以上の単位を含む漢数字の変換', () => {
    assert.strictEqual(ext.kanjiToArabic('一万'), '10000');
    assert.strictEqual(ext.kanjiToArabic('一万二千三百四十五'), '12345');
    assert.strictEqual(ext.kanjiToArabic('十万'), '100000');
  });

  runTest('全角・半角数字相互変換', () => {
    assert.strictEqual(ext.toFullWidthArabic('123'), '１２３');
    assert.strictEqual(ext.toFullWidthArabic('4567890'), '４５６７８９０');
    assert.strictEqual(ext.toHalfWidthArabic('１２３'), '123');
    assert.strictEqual(ext.toHalfWidthArabic('４５６７８９０'), '4567890');
  });

  runTest('法令番号（公布番号）の相互正規化 (normalizeLawNum)', () => {
    // 漢数字表記と算用数字表記の同一化
    const num1 = ext.normalizeLawNum('昭和二十二年法律第六十七号');
    const num2 = ext.normalizeLawNum('昭和22年法律第67号');
    assert.strictEqual(num1, '昭和-22-法律-67');
    assert.strictEqual(num2, '昭和-22-法律-67');
    assert.strictEqual(num1, num2);

    // 政令・枝番・百の位
    const ord1 = ext.normalizeLawNum('昭和二十五年政令第三百三十八号');
    const ord2 = ext.normalizeLawNum('昭和25年政令第338号');
    assert.strictEqual(ord1, '昭和-25-政令-338');
    assert.strictEqual(ord2, '昭和-25-政令-338');
    assert.strictEqual(ord1, ord2);

    // 令和元年と令和1年
    const reiwa1 = ext.normalizeLawNum('令和元年法律第1号');
    const reiwa2 = ext.normalizeLawNum('令和1年法律第一号');
    assert.strictEqual(reiwa1, '令和-1-法律-1');
    assert.strictEqual(reiwa2, '令和-1-法律-1');
    assert.strictEqual(reiwa1, reiwa2);

    // 省令
    const min1 = ext.normalizeLawNum('平成十二年厚生省令第百七号');
    const min2 = ext.normalizeLawNum('平成12年厚生省令第107号');
    assert.strictEqual(min1, '平成-12-厚生省令-107');
    assert.strictEqual(min2, '平成-12-厚生省令-107');
    assert.strictEqual(min1, min2);
  });

  runTest('算用数字から漢数字公布番号への変換 (toKanjiLawNum / arabicToKanji)', () => {
    // 1. arabicToKanji
    assert.strictEqual(ext.arabicToKanji(1), '一');
    assert.strictEqual(ext.arabicToKanji(22), '二十二');
    assert.strictEqual(ext.arabicToKanji(67), '六十七');
    assert.strictEqual(ext.arabicToKanji(100), '百');
    assert.strictEqual(ext.arabicToKanji(338), '三百三十八');
    assert.strictEqual(ext.arabicToKanji(1044), '千四十四');

    // 2. toKanjiLawNum
    assert.strictEqual(ext.toKanjiLawNum('昭和22年法律第67号'), '昭和二十二年法律第六十七号');
    assert.strictEqual(ext.toKanjiLawNum('平成15年法律第57号'), '平成十五年法律第五十七号');
    assert.strictEqual(ext.toKanjiLawNum('令和元年政令第1号'), '令和元年政令第一号');
    assert.strictEqual(ext.toKanjiLawNum('昭和２２年法律第６７号'), '昭和二十二年法律第六十七号');
    assert.strictEqual(ext.toKanjiLawNum('昭和二十二年法律第六十七号'), '昭和二十二年法律第六十七号');
  });

  // =============================================================================
  // 2. 半角→全角変換 (half_to_full.js)
  // =============================================================================
  console.log('\n--- 2. 半角→全角変換 (half_to_full.js) ---');

  runTest('本文内の半角英数字の全角化（号見出し以外）', () => {
    const container = document.createElement('div');
    container.innerHTML = '<div id="l1">第1条 本文中の123とABCを全角にする</div>';
    document.body.appendChild(container);

    ext.applyHalfToFullConversion(container);
    const text = container.querySelector('#l1').textContent;
    assert(text.includes('１２３'), '123 が １２３ に変換されている');
    assert(text.includes('ＡＢＣ'), 'ABC が ＡＢＣ に変換されている');
    container.remove();
  });

  runTest('アイコンフォント（Material Icons「file_download」等）やコードタグ内のテキストが全角変換から保護されること', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="h:yT10:::3:様式第１号:1:">
        <a href="/resource/test.rtf"><nav class="material-icons">   file_download  </nav></a>
        <b>様式第1号</b>（第3条関係）
      </div>
      <div id="code-test"><code>const abc = 123;</code></div>
      <div id="icon-span"><span class="material-icons notranslate">search</span>検索</div>
    `;
    document.body.appendChild(container);

    ext.applyHalfToFullConversion(container);

    const navIcon = container.querySelector('nav.material-icons');
    assert.strictEqual(navIcon.textContent, '   file_download  ', 'nav.material-icons 内の file_download は全角化されず半角のまま維持される');

    const spanIcon = container.querySelector('span.material-icons');
    assert.strictEqual(spanIcon.textContent, 'search', 'span.material-icons 内の search は半角のまま維持される');

    const codeEl = container.querySelector('code');
    assert.strictEqual(codeEl.textContent, 'const abc = 123;', 'code タグ内の半角英数字・記号は全角化されず維持される');

    const headerText = container.querySelector('b').textContent;
    assert.strictEqual(headerText, '様式第１号', 'アイコン外の本文は通常通り全角化される');

    container.remove();
  });

  // =============================================================================
  // 3. 横書き表記変換 (horizontal.js)
  // =============================================================================
  console.log('\n--- 3. 横書き表記変換 (horizontal.js) ---');

  runTest('条番号・項番号の横書き算用数字変換', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="l1">第一条　この条例は、第二条第三項の規定に基づき...</div>
      <div id="l2">２　前項の規定による申請は、第十条の二第一項により行う。</div>
    `;
    document.body.appendChild(container);

    ext.applyHorizontalConversion(container);
    const text1 = container.querySelector('#l1').textContent;
    const text2 = container.querySelector('#l2').textContent;

    assert(text1.includes('第1条'), '第一条 が 第1条（半角）に変換されている');
    assert(text1.includes('第2条第3項'), '第二条第三項 が 第2条第3項（半角）に変換されている');
    assert(text2.includes('第10条の2第1項'), '枝番付き条項が変換されている');

    ext.applyHalfToFullConversion(container);
    const fullText1 = container.querySelector('#l1').textContent;
    assert(fullText1.includes('第１条'), '全角変換後に 第１条 になること');
    container.remove();
  });

  // =============================================================================
  // 4. 接続詞色分けハイライト (conjunction.js)
  // =============================================================================
  console.log('\n--- 4. 接続詞色分けハイライト (conjunction.js) ---');

  await runAsyncTest('並列・選択接続詞の抽出と階層別クラス付与', async () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="l1">知事並びに市町村長及び関係機関</div>
      <div id="l2">書面又は電磁的記録若しくは口頭</div>
    `;
    document.body.appendChild(container);

    ext.enableConjunctionHighlight(container);
    await new Promise(r => setTimeout(r, 60));

    const majorAnd = container.querySelectorAll('.egov-conjunction-and-major');
    const minorAnd = container.querySelectorAll('.egov-conjunction-and-minor');
    const majorOr = container.querySelectorAll('.egov-conjunction-or-major');
    const minorOr = container.querySelectorAll('.egov-conjunction-or-minor');

    assert.strictEqual(majorAnd.length, 1, '「並びに」に major-and クラスが付与されている');
    assert.strictEqual(majorAnd[0].textContent, '並びに');
    assert.strictEqual(minorAnd.length, 1, '「及び」に minor-and クラスが付与されている');
    assert.strictEqual(minorAnd[0].textContent, '及び');

    assert.strictEqual(majorOr.length, 1, '「又は」に major-or クラスが付与されている');
    assert.strictEqual(majorOr[0].textContent, '又は');
    assert.strictEqual(minorOr.length, 1, '「若しくは」に minor-or クラスが付与されている');
    assert.strictEqual(minorOr[0].textContent, '若しくは');

    ext.disableConjunctionHighlight();
    container.remove();
  });

  // =============================================================================
  // 5. 括弧書き薄字化 (dim.js)
  // =============================================================================
  console.log('\n--- 5. 括弧書き薄字化 (dim.js) ---');

  await runAsyncTest('入れ子括弧の深さ別解析とクラス付与', async () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="l1">特定管理区域（以下「区域（特別区を含む。）」という。）において</div>
    `;
    document.body.appendChild(container);

    ext.enableDimParentheses(container);
    await new Promise(r => setTimeout(r, 60));

    const dimmed = container.querySelectorAll('.egov-ext-dimmed-text');
    assert(dimmed.length >= 2, '外側括弧と内側入れ子括弧がそれぞれ薄字化対象になっている');

    const brackets = container.querySelectorAll('.egov-ext-bracket');
    assert(brackets.length >= 2, '括弧記号が装飾されている');

    ext.disableDimParentheses();
    container.remove();
  });

  await runAsyncTest('法令番号・条関係括弧の除外と文末句点「。」・定型挿入句の薄字化検証', async () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="d1">都市計画法（昭和４３年法律第１００号）第４条</div>
      <div id="d2">様式第１号（第３条関係）</div>
      <div id="d3">附　則（平成17年４月１日公営企業管理規程第10号）</div>
      <div id="d4">都市公園法（昭和31年法律第79号。以下「法」という。）第２条</div>
      <div id="d5">職員（非常勤職員を除く。）は、書類（以下「通知書」という。）を提出しなければならない。</div>
    `;
    document.body.appendChild(container);

    ext.enableDimParentheses(container);
    await new Promise(r => setTimeout(r, 60));

    // d1: 法令番号単体 -> 薄字化されない
    const d1Dimmed = container.querySelector('#d1').querySelectorAll('.egov-ext-dimmed-text, .egov-ext-bracket');
    assert.strictEqual(d1Dimmed.length, 0, '法令番号単体（昭和４３年法律第１００号）は薄字化されないこと');

    // d2: 条関係 -> 薄字化されない
    const d2Dimmed = container.querySelector('#d2').querySelectorAll('.egov-ext-dimmed-text, .egov-ext-bracket');
    assert.strictEqual(d2Dimmed.length, 0, '様式の条関係（第３条関係）は薄字化されないこと');

    // d3: 附則の公布番号 -> 薄字化されない
    const d3Dimmed = container.querySelector('#d3').querySelectorAll('.egov-ext-dimmed-text, .egov-ext-bracket');
    assert.strictEqual(d3Dimmed.length, 0, '附則の公布番号は薄字化されないこと');

    // d4: 法令番号＋略称定義 -> 「。」と定義句を含むため薄字化される
    const d4Dimmed = container.querySelector('#d4').querySelectorAll('.egov-ext-dimmed-text');
    assert(d4Dimmed.length > 0, '法令番号＋略称定義は薄字化されること');
    assert.strictEqual(d4Dimmed[0].textContent, '昭和31年法律第79号。以下「法」という。');

    // d5: 除外規定と定義句 -> 句点付き挿入句なので両方薄字化される
    const d5Dimmed = container.querySelector('#d5').querySelectorAll('.egov-ext-dimmed-text');
    assert.strictEqual(d5Dimmed.length, 2, '除外規定と定義句の2箇所が薄字化されること');
    assert.strictEqual(d5Dimmed[0].textContent, '非常勤職員を除く。');
    assert.strictEqual(d5Dimmed[1].textContent, '以下「通知書」という。');

    ext.disableDimParentheses();
    container.remove();
  });

  // =============================================================================
  // 6. 字下げレイアウト判定 (indent.js)
  // =============================================================================
  console.log('\n--- 6. 字下げレイアウト判定 (indent.js) ---');

  runTest('各行の字下げ種別（条・項・号・号細分）判定', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="l1">（目的）</div>
      <div id="l2">第一条　この条例は...</div>
      <div id="l3">２　前項の措置は...</div>
      <div id="l4">一　申請書の提出</div>
      <div id="l5">　ア　住民票の写し</div>
    `;
    document.body.appendChild(container);

    ext.enableIndentConversion(container);

    const captionEl = container.querySelector('#l1');
    const articleEl = container.querySelector('#l2');
    const itemEl = container.querySelector('#l4');
    const subitemEl = container.querySelector('#l5');

    assert(captionEl.classList.contains('egov-ext-indent-caption'), '見出し（目的）に caption クラスが付与');
    assert(articleEl.classList.contains('egov-ext-indent-article'), '条文に article クラスが付与');
    assert(itemEl.classList.contains('egov-ext-indent-item'), '号（一　...）に item クラスが付与');
    assert(subitemEl.classList.contains('egov-ext-indent-subitem'), '号細分（ア　...）に subitem クラスが付与');

    ext.disableIndentConversion();
    container.remove();
  });

  // =============================================================================
  // 7. 国の引用法令（条・項・号）抽出・プレビュー生成 (external_law.js)
  // =============================================================================
  console.log('\n--- 7. 国の引用法令（条・項・号）抽出・プレビュー生成 (external_law.js) ---');

  runTest('条・項・号の一体検出と正規化', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="c1">建築基準法第6条第1項第1号の規定による。</div>
      <div id="c2">地方自治法（昭和22年法律第67号。以下「自治法」という。）第252条の2第2項に基づく協議。</div>
      <div id="c3">自治法第252条の2第2項による。</div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    const refs = container.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(refs.length, 3, '3箇所の法令引用がマークアップされている');

    // 1. 建築基準法第6条第1項第1号
    const ref1 = refs[0];
    assert.strictEqual(ref1.dataset.lawName, '建築基準法');
    assert.strictEqual(ref1.dataset.rawClause, '第6条第1項第1号');
    assert.strictEqual(ref1.dataset.rawArticle, '第6条');
    assert.strictEqual(ref1.dataset.articleNum, '6');
    assert.strictEqual(ref1.dataset.paraNum, '1');
    assert.strictEqual(ref1.dataset.itemNum, '1');

    // 2. 初回 自治法定義と引用
    const ref2 = refs[1];
    assert.strictEqual(ref2.dataset.lawName, '地方自治法');
    assert.strictEqual(ref2.dataset.rawClause, '第252条の2第2項');
    assert.strictEqual(ref2.dataset.rawArticle, '第252条の2');
    assert.strictEqual(ref2.dataset.articleNum, '252_2');
    assert.strictEqual(ref2.dataset.paraNum, '2');

    // 3. 略称 自治法第252条の2第2項
    const ref3 = refs[2];
    assert.strictEqual(ref3.dataset.lawName, '地方自治法');
    assert.strictEqual(ref3.dataset.rawLaw, '自治法');
    assert.strictEqual(ref3.dataset.paraNum, '2');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('buildLawPreviewDOM による第1項（第◯条＋全角スペース）、号・号細分（Subitem1〜3）再帰生成', () => {
    const xmlStr = `
      <Article Num="10">
        <ArticleCaption>（特定事務の処理）</ArticleCaption>
        <ArticleTitle>第十条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>第1項の規定による措置を講ずる。</Sentence></ParagraphSentence>
        </Paragraph>
        <Paragraph Num="2">
          <ParagraphNum>２</ParagraphNum>
          <ParagraphSentence><Sentence>前項の規定にかかわらず、次の各号に掲げる基準による。</Sentence></ParagraphSentence>
          <Item Num="1">
            <ItemTitle>一</ItemTitle>
            <ItemSentence><Sentence>関係機関との連携</Sentence></ItemSentence>
            <Subitem1 Num="1">
              <Subitem1Title>イ</Subitem1Title>
              <Subitem1Sentence><Sentence>計画の策定</Sentence></Subitem1Sentence>
              <Subitem2 Num="1">
                <Subitem2Title>（１）</Subitem2Title>
                <Subitem2Sentence><Sentence>協議会の開催</Sentence></Subitem2Sentence>
                <Subitem3 Num="1">
                  <Subitem3Title>（ｉ）</Subitem3Title>
                  <Subitem3Sentence><Sentence>幹事会の報告</Sentence></Subitem3Sentence>
                </Subitem3>
              </Subitem2>
            </Subitem1>
          </Item>
        </Paragraph>
      </Article>
    `;

    const parser = new window.DOMParser();
    const doc = parser.parseFromString(xmlStr, 'application/xml');
    const articleEl = doc.querySelector('Article');

    const dom = ext.buildLawPreviewDOM(
      'テスト法',
      '999AC0000000001',
      '第十条第二項',
      '10',
      articleEl,
      '法',
      '2',
      '1',
      '第十条',
      '特定事務連携推進法'
    );

    assert(dom, 'DOM要素が生成されている');

    // 1. ヘッダー部の検証（API正式名称・条項表記・号補完、括弧および本文表記なし）
    const headerTitle = dom.querySelector('.egov-ext-law-preview-title');
    assert(headerTitle, 'ヘッダータイトルが存在する');
    assert.strictEqual(headerTitle.textContent, '特定事務連携推進法 第十条第二項 第1号 （特定事務の処理）');

    // 2. 第1項の検証: 「第十条　」（第◯条＋全角スペース）であり「１」が付いていない
    const paras = dom.querySelectorAll('.egov-ext-law-preview-paragraph');
    assert.strictEqual(paras.length, 2, '2つの項が生成されている');

    const p1Num = paras[0].querySelector('.egov-ext-law-preview-num.egov-ext-law-preview-art-num');
    assert(p1Num, '第1項に見出し用クラス .egov-ext-law-preview-art-num が付与されている');
    assert.strictEqual(p1Num.textContent, '第十条　', '第1項の番号表示は「第十条　」である');
    assert(!paras[0].textContent.includes('１　'), '第1項に項番号「１」が含まれない');
    assert(!paras[0].classList.contains('is-target-clause'), '第1項はハイライト対象外');

    // 3. 第2項の検証: 「２　」（全角算用数字＋全角スペース）かつ targetClause
    const p2Num = paras[1].querySelector('.egov-ext-law-preview-num:not(.egov-ext-law-preview-art-num)');
    assert(p2Num, '第2項に項番号要素が存在する');
    assert.strictEqual(p2Num.textContent, '２　', '第2項の番号表示は「２　」である');
    assert(paras[1].classList.contains('is-target-clause'), '第2項に .is-target-clause が付与されている');

    // 4. 号（Item）の検証: 「一　」かつ targetClause 継承
    const item = dom.querySelector('.egov-ext-law-preview-item:not([class*="subitem"])');
    assert(item, '号（Item）要素が生成されている');
    assert.strictEqual(item.querySelector('.egov-ext-law-preview-item-num').textContent, '一　');
    assert(item.textContent.includes('関係機関との連携'));
    assert(item.classList.contains('is-target-clause'), '号に .is-target-clause が継承されている');

    // 5. 号細分（Subitem1〜3）の再帰生成検証
    const sub1 = dom.querySelector('.egov-ext-law-preview-subitem1');
    assert(sub1, 'Subitem1（イ）が生成されている');
    assert.strictEqual(sub1.querySelector('.egov-ext-law-preview-item-num').textContent, 'イ　');
    assert(sub1.textContent.includes('計画の策定'));
    assert(sub1.classList.contains('is-target-clause'), 'Subitem1に .is-target-clause が継承されている');

    const sub2 = dom.querySelector('.egov-ext-law-preview-subitem2');
    assert(sub2, 'Subitem2（（１））が生成されている');
    assert.strictEqual(sub2.querySelector('.egov-ext-law-preview-item-num').textContent, '（１）　');
    assert(sub2.textContent.includes('協議会の開催'));

    const sub3 = dom.querySelector('.egov-ext-law-preview-subitem3');
    assert(sub3, 'Subitem3（（ｉ））が生成されている');
    assert.strictEqual(sub3.querySelector('.egov-ext-law-preview-item-num').textContent, '（ｉ）　');
    assert(sub3.textContent.includes('幹事会の報告'));
  });

  runTest('「〜に関する法律」および「同条」「同法」の文脈参照解決', () => {
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div class="jorei-article">
        <p class="jorei-item">
          (１)の２　個人情報の保護に関する法律（平成15年法律第57号）第60条第３項に規定する行政機関等匿名加工情報（同条第４項に規定する行政機関等匿名加工情報ファイルを構成するものに限る。以下「行政機関等匿名加工情報」という。）又は行政機関等匿名加工情報の作成に用いた同条第１項に規定する保有個人情報から削除した同法第２条第１項第１号に規定する記述等若しくは同条第２項に規定する個人識別符号
        </p>
      </div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    const refs = container.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(refs.length, 5, '5箇所の他法令参照がマークアップされていること');

    // 1. 初回: 個人情報の保護に関する法律（平成15年法律第57号）第60条第３項
    assert.strictEqual(refs[0].textContent, '個人情報の保護に関する法律（平成15年法律第57号）第60条第３項');
    assert.strictEqual(refs[0].dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refs[0].dataset.rawArticle, '第60条');
    assert.strictEqual(refs[0].dataset.articleNum, '60');
    assert.strictEqual(refs[0].dataset.paraNum, '3');

    // 2. 同条第４項
    assert.strictEqual(refs[1].textContent, '同条第４項');
    assert.strictEqual(refs[1].dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refs[1].dataset.rawArticle, '第60条');
    assert.strictEqual(refs[1].dataset.articleNum, '60');
    assert.strictEqual(refs[1].dataset.paraNum, '4');

    // 3. 同条第１項
    assert.strictEqual(refs[2].textContent, '同条第１項');
    assert.strictEqual(refs[2].dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refs[2].dataset.rawArticle, '第60条');
    assert.strictEqual(refs[2].dataset.articleNum, '60');
    assert.strictEqual(refs[2].dataset.paraNum, '1');

    // 4. 同法第２条第１項第１号
    assert.strictEqual(refs[3].textContent, '同法第２条第１項第１号');
    assert.strictEqual(refs[3].dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refs[3].dataset.rawArticle, '第２条');
    assert.strictEqual(refs[3].dataset.articleNum, '2');
    assert.strictEqual(refs[3].dataset.paraNum, '1');
    assert.strictEqual(refs[3].dataset.itemNum, '1');

    // 5. 同条第２項
    assert.strictEqual(refs[4].textContent, '同条第２項');
    assert.strictEqual(refs[4].dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refs[4].dataset.rawArticle, '第２条');
    assert.strictEqual(refs[4].dataset.articleNum, '2');
    assert.strictEqual(refs[4].dataset.paraNum, '2');

    // 学習された knownLaws の検証
    assert(ext.externalLawState.knownLaws.has('個人情報の保護に関する法律'), 'knownLaws に登録されていること');
    const kl = ext.externalLawState.knownLaws.get('個人情報の保護に関する法律');
    assert.strictEqual(kl.rawLawNum, '平成15年法律第57号');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('自条例の条文参照による国の法令コンテキストのリセット（誤爆防止）', () => {
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div>
        <p>地方自治法第252条の2第2項に規定する事務</p>
        <p>第6条第2項の規定により適用する同条第3項の規定</p>
      </div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    const refs = container.querySelectorAll('.egov-ext-law-ref');
    // 地方自治法第252条の2第2項 のみがマークアップされ、「同条第3項」は自条例第6条を指すため国の法令としてはマークアップされない
    assert.strictEqual(refs.length, 1, '地方自治法のみがマークアップされ、自条例の「同条」は誤爆しないこと');
    assert.strictEqual(refs[0].textContent, '地方自治法第252条の2第2項');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('法令名前置テキストの削ぎ落とし (cleanPrefixFromLawName)', () => {
    assert.strictEqual(ext.cleanPrefixFromLawName('開示請求に係る行政文書が地方自治法'), '地方自治法');
    assert.strictEqual(ext.cleanPrefixFromLawName('前項の規定による地方自治法'), '地方自治法');
    assert.strictEqual(ext.cleanPrefixFromLawName('審査請求についての行政不服審査法'), '行政不服審査法');
    assert.strictEqual(ext.cleanPrefixFromLawName('個人情報の保護に関する法律'), '個人情報の保護に関する法律');
    assert.strictEqual(ext.cleanPrefixFromLawName('請求に係る個人情報の保護に関する法律'), '個人情報の保護に関する法律');
    assert.strictEqual(ext.cleanPrefixFromLawName('に掲げる場合に関する地方自治法'), '地方自治法');

    // 登録略称（法、令）を指定した場合の削ぎ落とし
    const aliasMap = new Map([['法', '都市公園法'], ['令', '都市公園法施行令']]);
    assert.strictEqual(ext.cleanPrefixFromLawName('に掲げる場合に関する法', aliasMap), '法');
    assert.strictEqual(ext.cleanPrefixFromLawName('前項の規定による令', aliasMap), '令');
  });

  runTest('略称（法、令等）前置テキストの自動削ぎ落としと正式法令名解決', () => {
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="art2">第２条　都市公園の設置は、都市公園法（昭和31年法律第79号。以下「法」という。）第２条の２の規定による。</div>
      <div id="art2_2">第２条の２　法第３条第１項の条例で定める基準は、次条に定めるところによる。</div>
      <div id="art2_6">第２条の６　都市公園法施行令（昭和31年政令第290号。以下「令」という。）第６条第１項第１号に掲げる場合に関する法第４条第１項ただし書の条例で定める範囲は...</div>
      <div id="art2_6_2">２　令第６条第１項第２号に掲げる場合に関する法第４条第１項ただし書...</div>
      <div id="art_other">地方自治法第244条の２第３項の規定により行う。</div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    // 1. art2: 都市公園法
    const art2Refs = container.querySelector('#art2').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(art2Refs.length, 1);
    assert.strictEqual(art2Refs[0].dataset.lawName, '都市公園法');

    // 2. art2_2: 法第３条第１項 -> 都市公園法
    const art2_2Refs = container.querySelector('#art2_2').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(art2_2Refs.length, 1);
    assert.strictEqual(art2_2Refs[0].textContent, '法第３条第１項');
    assert.strictEqual(art2_2Refs[0].dataset.lawName, '都市公園法');
    assert.strictEqual(art2_2Refs[0].dataset.rawLaw, '法');

    // 3. art2_6: 「令第６条第１項第１号」と「法第４条第１項」が綺麗に分離・解決されること
    const art2_6Refs = container.querySelector('#art2_6').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(art2_6Refs.length, 2, '令と法の2つの引用が検出されること');
    assert.strictEqual(art2_6Refs[0].dataset.lawName, '都市公園法施行令');
    assert.strictEqual(art2_6Refs[1].textContent, '法第４条第１項', '前置の「に掲げる場合に関する」が巻き込まれず法第４条第１項のみマークアップされること');
    assert.strictEqual(art2_6Refs[1].dataset.lawName, '都市公園法');
    assert.strictEqual(art2_6Refs[1].dataset.rawLaw, '法');

    // 4. art2_6_2: 第2項でも「令第６条第１項第２号」と「法第４条第１項」が解決されること
    const art2_6_2Refs = container.querySelector('#art2_6_2').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(art2_6_2Refs.length, 2);
    assert.strictEqual(art2_6_2Refs[0].textContent, '令第６条第１項第２号');
    assert.strictEqual(art2_6_2Refs[0].dataset.lawName, '都市公園法施行令');
    assert.strictEqual(art2_6_2Refs[1].textContent, '法第４条第１項');
    assert.strictEqual(art2_6_2Refs[1].dataset.lawName, '都市公園法');

    // 5. art_other: 「地方自治法」が略称「法」に誤縮小されないこと
    const otherRefs = container.querySelector('#art_other').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(otherRefs.length, 1);
    assert.strictEqual(otherRefs[0].textContent, '地方自治法第244条の２第３項');
    assert.strictEqual(otherRefs[0].dataset.lawName, '地方自治法');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('初出時の前置混入テキスト自動削ぎ落としとマークアップ範囲補正', () => {
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="target">
        前項の場合において、開示請求に係る行政文書が地方自治法(昭和22年法律第67号)第180条の2の規定により...
      </div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    const refs = container.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(refs.length, 1, '地方自治法の引用1箇所のみがマークアップされること');

    const ref = refs[0];
    // 余計な「開示請求に係る行政文書が」が巻き込まれず、「地方自治法(昭和22年法律第67号)第180条の2」のみがハイライトされること
    assert.strictEqual(ref.textContent, '地方自治法(昭和22年法律第67号)第180条の2');
    assert.strictEqual(ref.dataset.lawName, '地方自治法');
    assert.strictEqual(ref.dataset.rawLaw, '地方自治法');
    assert.strictEqual(ref.dataset.rawArticle, '第180条の2');
    assert.strictEqual(ref.dataset.articleNum, '180_2');
    assert.strictEqual(ref.dataset.lawNum, '昭和22年法律第67号');

    // 親要素のテキスト全体で、前方の地の文がプレーンテキストとして保持されていること
    const fullText = container.querySelector('#target').textContent;
    assert(fullText.includes('開示請求に係る行政文書が地方自治法(昭和22年法律第67号)第180条の2'), '文全体の文脈が崩れていないこと');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('条番号なし単独法令名（都市計画法（昭和43年法律第100号）等）のe-Gov直接ジャンプリンク化と非干渉検証', () => {
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="p1">都市計画法（昭和43年法律第100号）の規定に基づく都市計画の決定。</div>
      <div id="p2">都市計画法（昭和43年法律第100号）第6条の規定による都市計画区域の指定。</div>
      <div id="p3">前項の都市計画法に基づき定める方針。</div>
      <div id="p4">建築基準法（昭和25年法律第201号）を適用する。同法第6条の規定による確認。</div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    // 1. p1: 都市計画法（昭和43年法律第100号）の規定に基づく
    // 「都市計画法」部分のみが a.egov-ext-law-doc-link としてマークアップされ、公布番号はそのまま残る
    const p1 = container.querySelector('#p1');
    const p1Links = p1.querySelectorAll('a.egov-ext-law-doc-link');
    assert.strictEqual(p1Links.length, 1, 'p1に1つの単独法令名リンクが生成される');
    const link1 = p1Links[0];
    assert.strictEqual(link1.textContent, '都市計画法');
    assert.strictEqual(link1.dataset.lawName, '都市計画法');
    assert.strictEqual(link1.dataset.lawNum, '昭和43年法律第100号');
    assert.strictEqual(link1.getAttribute('target'), '_blank');
    assert.strictEqual(link1.getAttribute('rel'), 'noopener noreferrer');
    assert.strictEqual(link1.getAttribute('title'), 'e-Gov法令検索で「都市計画法」を開く（外部サイト）');
    assert(p1.textContent.includes('都市計画法（昭和43年法律第100号）の規定に基づく'), '文全体の文脈が維持されていること');

    // 2. p2: 都市計画法（昭和43年法律第100号）第6条
    // 条番号付き引用なので、docLink ではなく span.egov-ext-law-ref (条文プレビュー用) が生成される
    const p2 = container.querySelector('#p2');
    const p2DocLinks = p2.querySelectorAll('a.egov-ext-law-doc-link');
    assert.strictEqual(p2DocLinks.length, 0, '条番号付き引用には単独リンクが混入しないこと');
    const p2Refs = p2.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(p2Refs.length, 1, '条文プレビュー用の法令引用が1つ生成される');
    assert.strictEqual(p2Refs[0].tagName.toLowerCase(), 'span');
    assert.strictEqual(p2Refs[0].dataset.lawName, '都市計画法');
    assert.strictEqual(p2Refs[0].dataset.rawArticle, '第6条');
    assert.strictEqual(p2Refs[0].dataset.articleNum, '6');

    // 3. p3: 前項の都市計画法に基づき定める方針
    // 2回目以降の既知法令名の単独出現も a.egov-ext-law-doc-link としてリンク化される
    const p3 = container.querySelector('#p3');
    const p3Links = p3.querySelectorAll('a.egov-ext-law-doc-link');
    assert.strictEqual(p3Links.length, 1, '既知法令名の単独出現がリンク化される');
    assert.strictEqual(p3Links[0].textContent, '都市計画法');
    assert.strictEqual(p3Links[0].dataset.lawName, '都市計画法');

    // 4. p4: 建築基準法（昭和25年法律第201号）を適用する。同法第6条の規定による確認。
    // 単独法令名リンク後に続く「同法第6条」が正常に文脈解決されること
    const p4 = container.querySelector('#p4');
    const p4DocLink = p4.querySelector('a.egov-ext-law-doc-link');
    assert(p4DocLink, '建築基準法が単独リンク化されている');
    assert.strictEqual(p4DocLink.textContent, '建築基準法');

    const p4Refs = p4.querySelectorAll('.egov-ext-law-ref');
    // 建築基準法(link) + 同法第6条(span)
    assert.strictEqual(p4Refs.length, 2, '建築基準法と同法第6条の2つがマークアップされる');
    const sameLawRef = p4Refs[1];
    assert.strictEqual(sameLawRef.textContent, '同法第6条');
    assert.strictEqual(sameLawRef.dataset.lawName, '建築基準法', '直前の建築基準法コンテキストが引き継がれていること');
    assert.strictEqual(sameLawRef.dataset.articleNum, '6');

    ext.disableExternalLawPreview();
    container.remove();
  });

  runTest('国の法令判定と自治体例規判定の境界検証（isLocalReikiOrExcludedLaw・自治体規則の除外）', () => {
    // 1. isLocalReikiOrExcludedLaw ロジックの直接検証
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('地方税法施行規則', '昭和29年号外総理府令第23号'), false, '国の府令・施行規則は除外されない');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('租税特別措置法施行規則', '昭和32年号外大蔵省令第15号'), false, '国の省令・施行規則は除外されない');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('都市公園法', '昭和31年法律第79号'), false, '国の法律は除外されない');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('都市公園法施行令', '昭和31年政令第290号'), false, '国の政令は除外されない');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('労働安全衛生規則', '昭和47年労働省令第32号'), false, '国の省令規則は除外されない');

    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('帯広市木造住宅耐震改修補助金交付等に関する規則', '平成20年規則第36号'), true, '自治体規則（市名冠・規則第◯号）は国の法令から除外される');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('帯広市木造住宅耐震改修補助金交付等に関する規則', null), true, '自治体規則は公布番号なしでも除外される');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('帯広市手数料条例', '平成12年条例第７号'), true, '自治体条例は除外される');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('文京区立図書館館則', null), true, '自治体館則は除外される');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('兵庫県公文書等の管理に関する条例', '平成11年12月14日兵庫県条例第41号'), true, '自治体条例は除外される');
    assert.strictEqual(ext.isLocalReikiOrExcludedLaw('教育委員会規則', '昭和63年教育委員会規則第6号'), true, '教育委員会規則は除外される');

    // 2. DOM パースにおける国の法令と自治体例規の自動棲み分け検証
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="c1">地方税法施行規則（昭和29年号外総理府令第23号）附則第７条第６項の規定に基づく証明書</div>
      <div id="c2">帯広市木造住宅耐震改修補助金交付等に関する規則（平成20年規則第36号）に基づく耐震改修補助</div>
      <div id="c3">帯広市手数料条例（平成12年条例第７号）別表第７の１の項に定める手数料</div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);

    // c1: 地方税法施行規則は国の法令としてマークアップされること
    const c1Refs = container.querySelector('#c1').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(c1Refs.length, 1, '地方税法施行規則は国の法令としてマークアップされること');
    assert.strictEqual(c1Refs[0].dataset.lawName, '地方税法施行規則');

    // c2: 帯広市木造住宅耐震改修補助金交付等に関する規則は国の法令として一切マークアップされないこと
    const c2Refs = container.querySelector('#c2').querySelectorAll('.egov-ext-law-ref, .egov-ext-law-doc-link');
    assert.strictEqual(c2Refs.length, 0, '帯広市規則は国の法令としてマークアップされないこと');
    assert(!ext.externalLawState.knownLaws.has('帯広市木造住宅耐震改修補助金交付等に関する規則'), 'knownLaws に登録されていないこと');

    // c3: 帯広市手数料条例も国の法令として一切マークアップされないこと
    const c3Refs = container.querySelector('#c3').querySelectorAll('.egov-ext-law-ref, .egov-ext-law-doc-link');
    assert.strictEqual(c3Refs.length, 0, '帯広市手数料条例は国の法令としてマークアップされないこと');

    ext.disableExternalLawPreview();
    container.remove();
  });

  // =========================================================================
  // 8. 同一自治体の別例規（他条例・規則）検出・パース・プレビュー生成 (related_reiki.js)
  // =========================================================================
  console.log(`\n--- 8. 同一自治体の別例規検出・パース・プレビュー (related_reiki.js) ---`);

  runTest('他例規検出正規表現と除外判定', () => {
    const internals = ext._relatedReikiInternals;
    assert(internals, '内部関数がエクスポートされていること');

    // 1. 自条例タイトル設定と除外判定
    ext.relatedReikiState.thisReikiTitle = '兵庫県個人情報の保護等に関する条例';
    assert.strictEqual(internals.isExcludedReikiTitle('兵庫県個人情報の保護等に関する条例'), true, '自条例完全一致は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('個人情報の保護等に関する条例'), true, '冠名なしの自条例一致も除外');
    assert.strictEqual(internals.isExcludedReikiTitle('改正前の条例'), true, '改正前表現は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('この条例'), true, 'この条例は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('規則で定める'), true, '包括委任表現は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('実施機関の規則'), true, '実施機関の規則は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('地方自治法'), true, '国の法律は除外');
    assert.strictEqual(internals.isExcludedReikiTitle('公文書管理法'), true, '国の法律は除外');

    // 有効な別例規
    assert.strictEqual(internals.isExcludedReikiTitle('附属機関設置条例'), false, '別例規は除外されない');
    assert.strictEqual(internals.isExcludedReikiTitle('公文書等の管理に関する条例'), false, '別例規は除外されない');

    // 2. 正規表現テスト
    const regex = internals.getRelatedReikiRegex();
    const testText = '附属機関設置条例（昭和32年兵庫県条例第23号）第２条第１項第１号に基づき、公文書等の管理に関する条例第６条の規定を準用する。';
    const matches = [];
    let m;
    while ((m = regex.exec(testText)) !== null) {
      matches.push({ title: m[1], num: m[2], clause: m[3], art: m[4] });
    }
    assert.strictEqual(matches.length, 2, '2つの別例規が検出されること');
    assert.strictEqual(matches[0].title, '附属機関設置条例');
    assert(matches[0].num.includes('昭和32年兵庫県条例第23号'));
    assert(matches[0].clause.includes('第２条第１項第１号'));
    assert.strictEqual(matches[1].title, '公文書等の管理に関する条例');
    assert(matches[1].clause.includes('第６条'));

    // 3. 助詞「の」を挟んだ条番号接続パターンの検証
    const testWithNo = '公文書等の管理に関する条例（令和元年条例第10号）の第６条第２項、及び職員給与条例の第４条の規定による。ただし、附属機関設置条例の規定は除く。';
    regex.lastIndex = 0;
    const matchesWithNo = [];
    while ((m = regex.exec(testWithNo)) !== null) {
      matchesWithNo.push({
        matchedText: m[0],
        title: m[1],
        num: m[2],
        clause: m[3],
        art: m[4]
      });
    }
    assert.strictEqual(matchesWithNo.length, 3, '3つの別例規が検出されること');
    // 1件目: 括弧＋「の」＋条番号
    assert.strictEqual(matchesWithNo[0].title, '公文書等の管理に関する条例');
    assert.strictEqual(matchesWithNo[0].matchedText, '公文書等の管理に関する条例（令和元年条例第10号）の第６条第２項');
    assert.strictEqual(matchesWithNo[0].clause, '第６条第２項', '助詞「の」はキャプチャから除外されて第6条第2項となる');
    // 2件目: 例規名＋「の」＋条番号
    const clean2 = ext.cleanPrefixFromLawName ? ext.cleanPrefixFromLawName(matchesWithNo[1].title) : matchesWithNo[1].title;
    assert.strictEqual(clean2, '職員給与条例', '前置詞「及び」が削ぎ落とされて職員給与条例となること');
    assert.strictEqual(matchesWithNo[1].clause, '第４条');
    // 3件目: 条番号なし（「の規定は除く」の「の」を巻き込まず、単独名として検出）
    assert.strictEqual(matchesWithNo[2].title, '附属機関設置条例');
    assert.strictEqual(matchesWithNo[2].matchedText, '附属機関設置条例', '条番号がない場合は「の」を巻き込まず例規名のみマッチする');
    assert.strictEqual(matchesWithNo[2].clause, undefined, '条番号なし');

    // 4. 本文インライン略称定義のスキャンと学習（scanRelatedReikiAliases）
    const aliasContainer = document.createElement('div');
    aliasContainer.textContent = '神戸市職員の勤務時間、休日及び休暇に関する条例（平成７年条例第４号。以下「勤務時間条例」という。）第４条の規定を適用する。';
    ext.relatedReikiState.aliases.clear();
    // スキャン実行
    ext.enableRelatedReikiPreview(aliasContainer);
    assert(ext.relatedReikiState.aliases.has('勤務時間条例'), '「勤務時間条例」が略称マップに登録されていること');
    assert.strictEqual(ext.relatedReikiState.aliases.get('勤務時間条例'), '神戸市職員の勤務時間、休日及び休暇に関する条例', '正式名称にマッピングされていること');
    ext.disableRelatedReikiPreview();
    assert.strictEqual(ext.relatedReikiState.aliases.size, 0, 'クリーンアップ後に略称マップがクリアされていること');
  });



  runTest('前置テキスト削ぎ落としとマークアップ分岐（単独リンク vs 条文プレビュー）', () => {
    const internals = ext._relatedReikiInternals;
    ext.relatedReikiState.thisReikiTitle = '兵庫県情報公開条例';
    ext.relatedReikiState.municipalityId = '280003';
    ext.relatedReikiState.collection = 'c2607';

    const container = document.createElement('div');
    container.innerHTML = `
      <p id="t1">開示請求に係る公文書等の管理に関する条例（令和元年兵庫県条例第10号）第６条の規定による。</p>
      <p id="t2">別表に掲げる附属機関設置条例に基づき設置する。</p>
    `;
    document.body.appendChild(container);

    // ブロック処理
    internals.processBlockForRelatedReiki(container.querySelector('#t1'));
    internals.processBlockForRelatedReiki(container.querySelector('#t2'));

    // t1: 条番号あり ➔ span.egov-ext-related-reiki-preview
    const t1 = container.querySelector('#t1');
    const t1Preview = t1.querySelector('span.egov-ext-related-reiki-preview');
    assert(t1Preview, 't1に条文プレビュー要素が生成されること');
    assert.strictEqual(t1Preview.dataset.reikiTitle, '公文書等の管理に関する条例', '前置詞「開示請求に係る」が削ぎ落とされていること');
    assert.strictEqual(t1Preview.dataset.articleNum, '6');
    assert(t1.textContent.startsWith('開示請求に係る'), '前置詞はプレーンテキストとして保持されること');

    // t2: 条番号なし ➔ a.egov-ext-related-reiki-link
    const t2 = container.querySelector('#t2');
    const t2Link = t2.querySelector('a.egov-ext-related-reiki-link');
    assert(t2Link, 't2に直接ジャンプリンク要素が生成されること');
    assert.strictEqual(t2Link.dataset.reikiTitle, '附属機関設置条例');
    assert.strictEqual(t2Link.tagName.toLowerCase(), 'a');
    assert(t2Link.getAttribute('target'), '_blank');

    ext.disableRelatedReikiPreview();
    container.remove();
  });

  runTest('extractArticleFromContent による条文抽出と buildRelatedReikiPreviewDOM 生成', () => {
    const internals = ext._relatedReikiInternals;

    const sampleContentHtml = `
      <div id="primaryInner2">
        <div id="l1">（所掌事務）</div>
        <div id="l2">第二条　審査会は、知事の諮問に応じて調査審議する。</div>
        <div id="l3">２　審査会は、前項の調査審議を行うため必要があると認めるときは、関係職員に出席を求めることができる。</div>
        <div id="l4">一　関係書類の提出</div>
        <div id="l5">（組織）</div>
        <div id="l6">第三条　審査会は、委員５人以内で組織する。</div>
      </div>
    `;

    // 第2条を抽出
    const extracted = internals.extractArticleFromContent(sampleContentHtml, '2', '2', '1');
    assert(extracted, '第2条が正常に抽出されること');
    assert(extracted.textContent.includes('（所掌事務）'), 'キャプションが含まれること');
    assert(extracted.textContent.includes('審査会は、知事の諮問に応じて'), '第1項が含まれること');
    assert(extracted.textContent.includes('関係職員に出席を求めることができる'), '第2項が含まれること');
    assert(!extracted.textContent.includes('第三条'), '次の第3条は含まれないこと');

    // 第2項第1号の特定ハイライト（号の行だけ）
    const targetClauses = [...extracted.querySelectorAll('.egov-ext-related-reiki-target-clause')].map(e => e.textContent.trim());
    assert.deepStrictEqual(targetClauses, ['一　関係書類の提出'], '第2項第1号の行だけに色が付くこと');

    // プレビューDOMの構築
    const mockInfo = {
      id: 'c2607-280003-10547037',
      title: '兵庫県附属機関設置条例',
      municipality_id: '280003',
      content: sampleContentHtml
    };

    const previewDOM = internals.buildRelatedReikiPreviewDOM(mockInfo, '2', '第２条第２項', '2', '1');
    assert(previewDOM, 'プレビューDOMが生成されること');

    const badge = previewDOM.querySelector('.egov-ext-related-reiki-badge');
    assert(badge, '自治体例規バッジが存在すること');
    assert.strictEqual(badge.textContent, '自治体例規');

    const title = previewDOM.querySelector('.egov-ext-related-reiki-title');
    assert(title.textContent.includes('兵庫県附属機関設置条例 第２条第２項'));

    const linkBtn = previewDOM.querySelector('.egov-ext-related-reiki-link-btn');
    assert(linkBtn, '例規全文を開くボタンが存在すること');
    assert.strictEqual(linkBtn.getAttribute('href'), '/reiki/c2607-280003-10547037');
  });

  runTest('別例規の吹き出しで、引用された項・号の行に色を付ける（「第１項」の字を含む行ではない）', () => {
    const internals = ext._relatedReikiInternals;
    // 富山県景観条例 第18条の形（第4項が「第１項の規定による申出」を含む）
    const html = `
      <div id="primaryInner2">
        <p>（ふるさとの記念物の指定）</p>
        <p>第１８条　知事は、地域の住民に親しまれ、…ふるさとの記念物として指定することができる。</p>
        <p>２　知事は、ふるさとの記念物を指定しようとするときは、あらかじめ、富山県景観審議会の意見を聴かなければならない。</p>
        <p>３　知事は、…当該建造物、遺跡、名勝地等の所有者又は権原に基づく占有者の同意を得なければならない。</p>
        <p>４　知事は、ふるさとの記念物を指定したときは、第１項の規定による申出をした市町村長及び…に通知するとともに、その旨を告示しなければならない。</p>
        <p>第１９条　次の条</p>
      </div>`;
    const marked = (para, item) => [...internals.extractArticleFromContent(html, '18', para, item)
      .querySelectorAll('.egov-ext-related-reiki-target-clause')].map(e => e.textContent.trim().slice(0, 4));
    assert.deepStrictEqual(marked('1', null), ['第１８条'], '第1項は条の頭の行');
    assert.deepStrictEqual(marked('4', null), ['４　知事'], '第4項');
    assert.deepStrictEqual(marked(null, null), [], '条だけの引用は色を付けない');
    assert.deepStrictEqual(marked('5', null), [], '無い項は色を付けない');

    // 号（第1項の号・第2項の号・号の細分）
    const html2 = `
      <div id="primaryInner2">
        <p>第５条　次の各号に掲げる者は、…</p>
        <p>(1)　第１号の者</p>
        <p>(2)　第２号の者</p>
        <p>ア　第２号の細分</p>
        <p>２　前項第１号の者は、…</p>
        <p>(1)　第２項第１号の者</p>
      </div>`;
    const marked2 = (para, item) => [...internals.extractArticleFromContent(html2, '5', para, item)
      .querySelectorAll('.egov-ext-related-reiki-target-clause')].map(e => e.textContent.trim());
    assert.deepStrictEqual(marked2(null, '2'), ['(2)　第２号の者', 'ア　第２号の細分'], '項の無い号の引用は第1項の号（細分を含む）');
    assert.deepStrictEqual(marked2('2', '1'), ['(1)　第２項第１号の者'], '第2項第1号');
    assert.deepStrictEqual(marked2('1', null).length, 4, '第1項は号を含む');
  });

  runTest('実自治体データに基づく他例規除外パターンの検証（公布日・改正注記・一般的言及・動詞連体形）', () => {
    const internals = ext._relatedReikiInternals;
    const isExcluded = internals.isExcludedReikiTitle;

    // 自条例自身（「○渋谷区条例の題名等を統一する条例」）
    ext.relatedReikiState.thisReikiTitle = '○渋谷区条例の題名等を統一する条例';

    // 1. 公布日付・沿革表記
    assert.strictEqual(isExcluded('平成１１年１２月１４日条例'), true, '元号年公布日は除外');
    assert.strictEqual(isExcluded('令和４年条例'), true, '元号年条例は除外');
    assert.strictEqual(isExcluded('昭和３１年９月条例'), true, '昭和公布日は除外');

    // 2. 改正注記・括弧記号混入
    assert.strictEqual(isExcluded('部改正〔令和４年条例'), true, 'ブラケット混入は除外');

    // 3. 自条例自身（先頭記号の正規化一致）
    assert.strictEqual(isExcluded('渋谷区条例の題名等を統一する条例'), true, '自条例自身は除外');
    assert.strictEqual(isExcluded('○渋谷区条例の題名等を統一する条例'), true, '記号付き自条例自身は除外');

    // 4. 自治体名＋条例/規則/規程 の総称言及
    assert.strictEqual(isExcluded('渋谷区の条例'), true, '「渋谷区の条例」は除外');
    assert.strictEqual(isExcluded('兵庫県の規則'), true, '「兵庫県の規則」は除外');
    assert.strictEqual(isExcluded('渋谷区条例'), true, '「渋谷区条例」単体は除外');

    // 5. 動詞連体形＋条例/規則/規程、並立語句
    assert.strictEqual(isExcluded('条例その他の規程'), true, '「条例その他の規程」は除外');
    assert.strictEqual(isExcluded('いる団体であって規則'), true, '「〜であって規則」は除外');
    assert.strictEqual(isExcluded('有しない条例'), true, '「有しない条例」は除外');
    assert.strictEqual(isExcluded('公布した渋谷区条例'), true, '前置動詞は除外');

    // 6. 正式な他例規名は通過すること（条例・規則・規程のほか、館則・規約等も通過）
    assert.strictEqual(isExcluded('附属機関設置条例'), false, '附属機関設置条例は通過');
    assert.strictEqual(isExcluded('公文書等の管理に関する条例'), false, '公文書等の管理に関する条例は通過');
    assert.strictEqual(isExcluded('田原本町役場の位置に関する条例'), false, '田原本町役場の位置に関する条例は通過');
    assert.strictEqual(isExcluded('札幌市個人情報保護条例'), false, '札幌市個人情報保護条例は通過');
    assert.strictEqual(isExcluded('文京区立図書館館則'), false, '文京区立図書館館則は通過');
    assert.strictEqual(isExcluded('一部事務組合規約'), false, '一部事務組合規約は通過');
    assert.strictEqual(isExcluded('文京区の館則'), true, '「文京区の館則」は除外');
    assert.strictEqual(isExcluded('有する規約'), true, '「有する規約」は除外');
  });

  runTest('extractArticleFromContent における目次（第六節、第一章等）および様式の除外と本物の条文（第六条）抽出検証', () => {
    const internals = ext._relatedReikiInternals;

    // 文京区物品管理規則と同等の構造（目次に第一章、第六節、様式に第六号様式を含む）
    const bunkyoSampleHtml = `
      <div id="primaryInner2">
        <div><p>○文京区物品管理規則</p></div>
        <div><p>昭和三十九年四月一日</p></div>
        <div><p>規則第十号</p></div>
        <div><p>目次</p></div>
        <div><p>第一章　総則(第一条―第十三条)</p></div>
        <div><p>第二章　物品の管理(第十四条―第四十三条)</p></div>
        <div><p>第六節　組替え及び不用品の処分(第二十八条―第三十条)</p></div>
        <div><p>第七節　その他の処理(第三十一条―第三十六条の二)</p></div>
        <div><p>第一章　総則</p></div>
        <div><p>(通則)</p></div>
        <div><p>第一条　文京区の物品管理事務に関しては、別に定めるものを除くほか、この規則の定めるところによる。</p></div>
        <div><p>(物品の区分等)</p></div>
        <div><p>第六条　物品は、次の各号に掲げる区分に従い、品名別に整理しなければならない。</p></div>
        <div><p>一　備品</p></div>
        <div><p>二　消耗品</p></div>
        <div><p>三　材料品</p></div>
        <div><p>(物品の分類)</p></div>
        <div><p>第七条　物品の分類は、別表第一に定めるところによる。</p></div>
        <div><p>第六節　組替え及び不用品の処分</p></div>
        <div><p>第二十八条　物品の組替えは...</p></div>
        <div><p>第六号様式(第十六条)</p></div>
      </div>
    `;

    // 第6条を抽出
    const extracted = internals.extractArticleFromContent(bunkyoSampleHtml, '6', null, null);
    assert(extracted, '第6条が正常に抽出されること');
    assert(extracted.textContent.includes('第六条　物品は、次の各号に掲げる区分に従い'), '本物の第六条が抽出されること');
    assert(extracted.textContent.includes('(物品の区分等)'), '直前のキャプションが含まれること');
    assert(extracted.textContent.includes('一　備品'), '第一号が含まれること');
    assert(extracted.textContent.includes('二　消耗品'), '第二号が含まれること');
    assert(extracted.textContent.includes('三　材料品'), '第三号が含まれること');
    assert(!extracted.textContent.includes('組替え及び不用品の処分'), '目次や本則の「第六節」は含まれないこと');
    assert(!extracted.textContent.includes('第六号様式'), '「第六号様式」は含まれないこと');
    assert(!extracted.textContent.includes('第七条'), '次の第七条は含まれないこと');
  });

  runTest('他例規のインライン略称定義（「条例」「規則」等）解決と前置修飾句削ぎ落とし', () => {
    const internals = ext._relatedReikiInternals;
    assert(internals, '内部関数がエクスポートされていること');

    // 1. 本文コンテナの準備
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="art1"><b>第１条</b>　この規程は、帯広市排水設備改造資金貸付条例（昭和43年条例第18号。以下「条例」という。）の施行について必要な事項を定めるものとする。</div>
      <div id="art2"><b>第２条</b>　条例第２条に規定する連帯保証人は１名とする。</div>
      <div id="art2_2"><b>第２条の２</b>　前条の規定による条例第２条の２第１号に規定する工事を行うものとする。</div>
      <div id="art_plain">この規程の施行について、条例を遵守しなければならない。</div>
    `;
    document.body.appendChild(container);

    ext.relatedReikiState.thisReikiTitle = '帯広市排水設備改造資金貸付条例施行規程';
    ext.enableRelatedReikiPreview(container);

    // 2. 略称マップの学習確認
    assert(ext.relatedReikiState.aliases.has('条例'), '「条例」が略称マップに登録されていること');
    assert.strictEqual(ext.relatedReikiState.aliases.get('条例'), '帯広市排水設備改造資金貸付条例');

    // 3. art1: 初回登場の正式例規名（帯広市排水設備改造資金貸付条例）の単体リンク化
    const art1Links = container.querySelector('#art1').querySelectorAll('.egov-ext-related-reiki');
    assert.strictEqual(art1Links.length, 1);
    assert.strictEqual(art1Links[0].dataset.reikiTitle, '帯広市排水設備改造資金貸付条例');

    // 4. art2: 「条例第２条」のプレビューマークアップ確認
    const art2Refs = container.querySelector('#art2').querySelectorAll('.egov-ext-related-reiki-preview');
    assert.strictEqual(art2Refs.length, 1, '条例第２条がプレビュー要素としてマークアップされること');
    assert.strictEqual(art2Refs[0].textContent, '条例第２条');
    assert.strictEqual(art2Refs[0].dataset.reikiTitle, '条例');
    assert.strictEqual(art2Refs[0].dataset.articleNum, '2');
    assert.strictEqual(art2Refs[0].dataset.rawClause, '第２条');

    // 5. art2_2: 「前条の規定による条例第２条の２第１号」の前置削ぎ落とし確認
    const art2_2Refs = container.querySelector('#art2_2').querySelectorAll('.egov-ext-related-reiki-preview');
    assert.strictEqual(art2_2Refs.length, 1);
    assert.strictEqual(art2_2Refs[0].textContent, '条例第２条の２第１号', '前置の「前条の規定による」が巻き込まれないこと');
    assert.strictEqual(art2_2Refs[0].dataset.reikiTitle, '条例');
    assert.strictEqual(art2_2Refs[0].dataset.articleNum, '2-2');

    // 6. art_plain: 条番号のない「この規程」「条例」はマークアップされないこと（誤爆防止）
    const plainRefs = container.querySelector('#art_plain').querySelectorAll('.egov-ext-related-reiki');
    assert.strictEqual(plainRefs.length, 0, '条番号のない地の文の「この規程」「条例」はリンク化・プレビュー化されないこと');

    ext.disableRelatedReikiPreview();
    container.remove();
  });

  console.log('\n--- 9. 例規内参照ポップアップの条名・条項号名解決 (refer_popup.js) ---');

  runTest('resolveReferenceTitle による条名・条項名・条項号名および相対指定の解決検証', () => {
    const testDocHtml = `
      <div id="primaryInner2">
        <div id="l1">
          <p><span id="cap3">(データ管理)</span></p>
          <p><span id="art3">第三条</span>　図書館資料のデータを管理する。</p>
        </div>
        <div id="l2">
          <p><span id="cap4">(除籍)</span></p>
          <p><span id="art4">第四条</span>　<span id="p4_1">館長は、<a id="link_goh" href="#item4_1">次の各号</a>に該当するときは除籍できる。</span></p>
        </div>
        <div id="l3">
          <p><span id="item4_1">一</span>　亡失のあったとき。</p>
        </div>
        <div id="l4">
          <p><span id="item4_4">四</span>　破損のあったとき。</p>
        </div>
        <div id="l5">
          <p><span id="item4_5">五</span>　不用になったとき。</p>
        </div>
        <div id="l6">
          <p><span id="p4_2">2</span>　<span id="p4_2_txt">前項の承認を受けなければならない。</span></p>
        </div>
        <div id="l7">
          <p id="sp_head">附　則</p>
        </div>
        <div id="l8">
          <p><span id="sp_art1">1</span>　この規程は、公布の日から施行する。</p>
        </div>
      </div>
    `;

    const sampleDom = new JSDOM(testDocHtml);
    const doc = sampleDom.window.document;

    const resolve = ext.resolveReferenceTitle;
    assert(typeof resolve === 'function', 'ext.resolveReferenceTitle が関数として公開されていること');

    // 1. 完全直接指定リンク
    const aDirectFull = doc.createElement('a');
    aDirectFull.textContent = '第６条第２項第１号';
    assert.strictEqual(resolve(aDirectFull, doc.getElementById('art3')), '第６条第２項第１号');

    const aDirectArt = doc.createElement('a');
    aDirectArt.textContent = '第12条の2';
    assert.strictEqual(resolve(aDirectArt, doc.getElementById('art3')), '第12条の2');

    // 2. 条単体
    const aArt3 = doc.createElement('a');
    aArt3.textContent = '第三条';
    assert.strictEqual(resolve(aArt3, doc.getElementById('art3')), '第三条');

    // 3. 相対指定「次の各号」-> 第四条各号
    const aGoh = doc.getElementById('link_goh');
    assert.strictEqual(resolve(aGoh, doc.getElementById('item4_1')), '第四条各号');

    // 4. 相対指定「第一項」-> 第四条第一項
    const aPara1 = doc.createElement('a');
    aPara1.textContent = '第一項';
    assert.strictEqual(resolve(aPara1, doc.getElementById('p4_1')), '第四条第一項');

    // 5. 相対指定「前項」-> 第四条第2項
    const aPrevPara = doc.createElement('a');
    aPrevPara.textContent = '前項';
    assert.strictEqual(resolve(aPrevPara, doc.getElementById('p4_2')), '第四条第2項');

    // 6. 相対指定「第一項第四号」-> 第四条第一項第四号
    const aPara1Item4 = doc.createElement('a');
    aPara1Item4.textContent = '第一項第四号';
    assert.strictEqual(resolve(aPara1Item4, doc.getElementById('item4_4')), '第四条第一項第四号');

    // 7. 号単独指定「第五号」-> 第四条第五号
    const aItem5 = doc.createElement('a');
    aItem5.textContent = '第五号';
    assert.strictEqual(resolve(aItem5, doc.getElementById('item4_5')), '第四条第五号');

    // 8. 附則の指定
    const aSp = doc.createElement('a');
    aSp.textContent = '付則';
    assert.strictEqual(resolve(aSp, doc.getElementById('sp_art1')), '附則第1項');
    assert.strictEqual(resolve(aSp, doc.getElementById('sp_head')), '附則');

    // 9. 様式・別表の指定
    const aForm = doc.createElement('a');
    aForm.textContent = '第一号様式';
    assert.strictEqual(resolve(aForm, doc.getElementById('art3')), '第一号様式');

    const aTable = doc.createElement('a');
    aTable.textContent = '別表第１';
    assert.strictEqual(resolve(aTable, doc.getElementById('art3')), '別表第１');
  });

  console.log('\n--- 10. スマート目次機能・条文ジャンプ解析 (jump_toc.js) ---');

  runTest('normalizeArticleKey による条番号・附則・別表・様式キーの正規化', () => {
    // 1. 条番号
    assert.strictEqual(ext.normalizeArticleKey('1'), '1');
    assert.strictEqual(ext.normalizeArticleKey('第１２条'), '12');
    assert.strictEqual(ext.normalizeArticleKey('第２条の６'), '2-6');
    assert.strictEqual(ext.normalizeArticleKey('十二'), '12');

    // 2. 附則
    assert.strictEqual(ext.normalizeArticleKey('附則'), 'suppl');
    assert.strictEqual(ext.normalizeArticleKey('附　則'), 'suppl');
    assert.strictEqual(ext.normalizeArticleKey('ふそく'), 'suppl');
    assert.strictEqual(ext.normalizeArticleKey('suppl'), 'suppl');
    assert.strictEqual(ext.normalizeArticleKey('附則2'), 'suppl-2');
    assert.strictEqual(ext.normalizeArticleKey('suppl-3'), 'suppl-3');

    // 3. 別表
    assert.strictEqual(ext.normalizeArticleKey('別表'), 'table-1');
    assert.strictEqual(ext.normalizeArticleKey('別表1'), 'table-1');
    assert.strictEqual(ext.normalizeArticleKey('別表第１'), 'table-1');
    assert.strictEqual(ext.normalizeArticleKey('別表第２の３'), 'table-2-3');
    assert.strictEqual(ext.normalizeArticleKey('table-1'), 'table-1');

    // 4. 様式
    assert.strictEqual(ext.normalizeArticleKey('様式'), 'form-1');
    assert.strictEqual(ext.normalizeArticleKey('様式1'), 'form-1');
    assert.strictEqual(ext.normalizeArticleKey('様式第１号'), 'form-1');
    assert.strictEqual(ext.normalizeArticleKey('第２号様式'), 'form-2');
    assert.strictEqual(ext.normalizeArticleKey('form-3'), 'form-3');
  });

  runTest('附則の公示番号抽出と先読み結合 (scanArticlesAndTOC)', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="art1">第１条（趣旨）　この規則は...</div>
      <div id="sp1">附　則</div>
      <div id="sp1_body">この規則は、公布の日から施行する。</div>
      <div id="sp2">附　則（平成22年３月29日規則第22号）</div>
      <div id="sp2_body">この規則は、平成22年４月１日から施行する。</div>
      <div id="sp3_head">附　則</div>
      <div id="sp3_num">（令和８年３月31日規則第15号）</div>
      <div id="sp3_body">この規則は、令和８年４月１日から施行する。</div>
    `;

    ext.scanArticlesAndTOC(container);

    assert.strictEqual(ext.jumpState.supplements.length, 3, '3件の附則が検出されること');
    // 1件目: 制定時附則（括弧なし）
    assert.strictEqual(ext.jumpState.supplements[0].title, '附則');
    assert.strictEqual(ext.jumpState.supplements[0].key, 'suppl');

    // 2件目: 改正附則（インライン括弧）
    assert.strictEqual(ext.jumpState.supplements[1].title, '附則（平成22年３月29日規則第22号）');
    assert.strictEqual(ext.jumpState.supplements[1].key, 'suppl-2');

    // 3件目: 改正附則（次行の独立括弧から先読み結合）
    assert.strictEqual(ext.jumpState.supplements[2].title, '附則（令和８年３月31日規則第15号）');
    assert.strictEqual(ext.jumpState.supplements[2].key, 'suppl-3');
  });

  runTest('別表および様式の見出しスキャンと本文文章除外ガード (scanArticlesAndTOC)', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <div id="art1">第１条　別表第１に掲げる基準及び様式第１号による申請書を提出しなければならない。</div>
      <div id="art2">第２条　別表２で定める額を交付する。</div>
      <div id="tbl1">別表１（第３条関係）</div>
      <div id="tbl1_desc">補助対象経費及び限度額</div>
      <div id="tbl2_head">別表第２</div>
      <div id="tbl2_rel">（第12条関係）</div>
      <div id="form1">file_download  様式第１号（第３条関係）</div>
      <div id="form2">第２号様式（第６条関係）</div>
      <div id="form_exclude">様式第３号により届け出ること。</div>
    `;

    ext.scanArticlesAndTOC(container);

    // 本文の「別表第１に掲げる...」「別表２で定める...」は除外され、見出しのみ検出されること
    assert.strictEqual(ext.jumpState.tables.length, 2, '2件の別表見出しが検出されること');
    assert.strictEqual(ext.jumpState.tables[0].title, '別表１（第３条関係）');
    assert.strictEqual(ext.jumpState.tables[0].key, 'table-1');
    assert.strictEqual(ext.jumpState.tables[1].title, '別表第２（第12条関係）');
    assert.strictEqual(ext.jumpState.tables[1].key, 'table-2');

    // 様式: アイコン「file_download」が削ぎ落とされ、第２号様式も検出され、「様式第３号により...」は除外されること
    assert.strictEqual(ext.jumpState.forms.length, 2, '2件の様式見出しが検出されること');
    assert.strictEqual(ext.jumpState.forms[0].title, '様式第１号（第３条関係）');
    assert.strictEqual(ext.jumpState.forms[0].key, 'form-1');
    assert.strictEqual(ext.jumpState.forms[1].title, '第２号様式（第６条関係）');
    assert.strictEqual(ext.jumpState.forms[1].key, 'form-2');

    // articleMap にエイリアスが登録されていること
    assert(ext.jumpState.articleMap.has('table-1'));
    assert(ext.jumpState.articleMap.has('別表1'));
    assert(ext.jumpState.articleMap.has('form-1'));
    assert(ext.jumpState.articleMap.has('様式1'));
    assert(ext.jumpState.articleMap.has('第2号様式'));
  });

  runTest('冒頭の目次ブロックを目次項目から除外し、章見出しの重複と枝番割れを解消する', () => {
    // 松山市都市公園条例（c2607-382019-09488231）の実DOM構造を再現。
    // 条例DBは 1行を div > div[id^="l"] > div > p と入れ子で包むため、
    // 同じ見出しテキストが複数の祖先要素から重複検出される。
    const line = (id, inner) =>
      `<div><div id="${id}"><div><p>${inner}</p></div></div></div>`;

    const container = window.document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML =
      line('l000000000', '<span>○松山市都市公園条例</span>') +
      line('l000000003', '<span>目次</span>') +
      // ここから冒頭の目次ブロック（章見出し＋条範囲）
      line('l000000004', '<span>第1章</span>　<span>総則</span><span>(第1条・第2条)</span>') +
      line('l000000005', '<span>第1章の2</span>　<span>都市公園の設置</span><span>(第3条―第3条の3)</span>') +
      line('l000000006', '<span>第2章</span>　<span>都市公園の管理</span><span>(第4条―第24条)</span>') +
      line('l000000009', '<span>付則</span>') +
      // ここから本則（章見出しに条範囲は付かない）
      line('l000000010', '<span>第1章</span>　<span>総則</span>') +
      line('l000000011', '<span>(目的)</span></p><p><span>第1条</span>　<span>この条例は、都市公園法に基づき定める。</span>') +
      line('l000000012', '<span>(定義)</span></p><p><span>第2条</span>　<span>この条例において次のとおりとする。</span>') +
      line('l000000013', '<span>第1章の2</span>　<span>都市公園の設置</span>') +
      line('l000000014', '<span>(配置の基準)</span></p><p><span>第3条</span>　<span>配置の基準は次による。</span>') +
      line('l000000015', '<span>第2章</span>　<span>都市公園の管理</span>') +
      line('l000000016', '<span>(管理)</span></p><p><span>第4条</span>　<span>市長が管理する。</span>');

    window.document.body.appendChild(container);
    try {
      ext.scanArticlesAndTOC(container);

      const toc = ext.jumpState.tocItems;
      const chapters = toc.filter(t => t.type === 'chapter');
      const articles = toc.filter(t => t.type === 'article');

      // 目次ブロック由来の章（条範囲付き）は1件も拾わない
      toc.forEach(t => {
        assert(!/[（(]第[0-9０-９一二三四五六七八九十]+条/.test(t.title),
          `目次ブロックの項目を拾っている: ${t.title}`);
      });

      // 入れ子の祖先要素による重複がないこと（本則の章は3件）
      assert.strictEqual(chapters.length, 3, `章見出しが重複している: ${chapters.map(c => c.title).join(' / ')}`);
      assert.strictEqual(chapters[0].title, '第１章 総則');
      // 「第1章」＋「の2　都市公園の設置」に割れず、枝番まで見出し語として扱うこと
      assert.strictEqual(chapters[1].title, '第１章の２ 都市公園の設置');
      assert.strictEqual(chapters[2].title, '第２章 都市公園の管理');

      // 条見出しは本則から正しく作られ、条数と一致すること
      assert.strictEqual(ext.jumpState.articles.length, 4);
      assert.deepStrictEqual(articles.map(a => a.title),
        ['第１条 （目的）', '第２条 （定義）', '第３条 （配置の基準）', '第４条 （管理）']);

      // 章には件数表示用の単位が入っていること
      assert.strictEqual(chapters[0].unit, '章');
    } finally {
      container.remove();
    }
  });

  runTest('目次ブロックのない例規は従来どおり条見出しのみを拾う（回帰防止）', () => {
    // 富山市屋外広告物条例・高松市港湾管理条例のように目次も章立てもない構造
    const line = (id, inner) => `<div><div id="${id}">${inner}</div></div>`;
    const container = window.document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML =
      line('l000000000', '<p><span>○富山市屋外広告物条例</span></p>') +
      line('l000000003', '<p><span>(目的)</span></p><p><span>第1条</span>　<span>この条例は、屋外広告物法の規定に基づき定める。</span></p>') +
      line('l000000004', '<p><span>(広告物等の在り方)</span></p><p><span>第2条</span>　<span>広告物は、良好な景観に調和するものでなければならない。</span></p>');

    window.document.body.appendChild(container);
    try {
      ext.scanArticlesAndTOC(container);
      const toc = ext.jumpState.tocItems;
      assert.strictEqual(toc.filter(t => t.type === 'chapter').length, 0);
      assert.strictEqual(ext.jumpState.articles.length, 2);
      assert.deepStrictEqual(toc.map(t => t.title),
        ['第１条 （目的）', '第２条 （広告物等の在り方）']);
    } finally {
      container.remove();
    }
  });

  runTest('入れ子の親要素による附則・別表・様式の重複検出を抑止する', () => {
    // 条例DBは1行を div > div[id^="l"] > div > p と入れ子で包むため、
    // 同じ見出しが複数の祖先要素から検出され、附則・別表が3〜4件ずつ並んでいた。
    const line = (id, inner) => `<div><div id="${id}"><div><p>${inner}</p></div></div></div>`;

    const container = window.document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML =
      line('l1', '<span>(目的)</span></p><p><span>第1条</span>　<span>この条例は、屋外広告物法に基づき定める。</span>') +
      line('l2', '<span>附則</span>') +
      line('l3', '<span>附則</span><span>（平成17年12月22日富山市条例第376号）</span>') +
      line('l4', '<span>別表</span><span>(第36条関係)</span>') +
      line('l5', '<span>様式第1号</span><span>(第3条関係)</span>');

    window.document.body.appendChild(container);
    try {
      ext.scanArticlesAndTOC(container);
      const s = ext.jumpState;

      // 入れ子の祖先による重複がないこと（各1件ずつ）
      assert.strictEqual(s.supplements.length, 2,
        `附則が重複している: ${s.supplements.map(x => x.title).join(' / ')}`);
      assert.strictEqual(s.tables.length, 1,
        `別表が重複している: ${s.tables.map(x => x.title).join(' / ')}`);
      assert.strictEqual(s.forms.length, 1,
        `様式が重複している: ${s.forms.map(x => x.title).join(' / ')}`);

      // 別物の附則は取りこぼさずに両方拾えていること
      assert.deepStrictEqual(s.supplements.map(x => x.title),
        ['附則', '附則（平成17年12月22日富山市条例第376号）']);

      // 重複がなくなったことで、連番キーも正しく振られること
      assert.strictEqual(s.supplements[0].key, 'suppl');
      assert.strictEqual(s.supplements[1].key, 'suppl-2');
      assert(ext.jumpState.articleMap.has('附則'));
    } finally {
      container.remove();
    }
  });

  console.log('\n--- 11. 地の文の誤検知防止・都道府県条例の解決 (related_reiki.js) ---');

  runTest('地の文「…に規則で定める」を例規名として拾わない', () => {
    const { isExcludedReikiTitle } = ext._relatedReikiInternals;

    // 富山市屋外広告物条例 第9条の号にある地の文
    // 「地方公共団体が設置する公共掲示板に規則で定めるところにより表示する広告物」から
    // 「設置する公共掲示板に規則」が例規名として拾われていた回帰の防止
    assert.strictEqual(isExcludedReikiTitle('設置する公共掲示板に規則'), true);
    assert.strictEqual(isExcludedReikiTitle('公共掲示板に規則'), true);

    // 助詞直後の裸のサフィックスは条例・規程でも同様に除外する
    assert.strictEqual(isExcludedReikiTitle('市長が別に定める場所に条例'), true);
    assert.strictEqual(isExcludedReikiTitle('申請書に規程'), true);
  });

  runTest('正しい例規名は従来どおり検出する（誤検知防止の巻き添えがないこと）', () => {
    const { isExcludedReikiTitle } = ext._relatedReikiInternals;

    assert.strictEqual(isExcludedReikiTitle('富山市景観まちづくり条例'), false);
    assert.strictEqual(isExcludedReikiTitle('富山県景観条例'), false);
    assert.strictEqual(isExcludedReikiTitle('富山市文化財保護条例'), false);
    assert.strictEqual(isExcludedReikiTitle('公文書等の管理に関する条例'), false);
    assert.strictEqual(isExcludedReikiTitle('屋外広告物条例施行規則'), false);

    // 「も」を地の文の助詞に含めると実在例規名を巻き添えにするため、除外されないこと
    assert.strictEqual(isExcludedReikiTitle('富山市子ども条例'), false);
  });

  runTest('指示代名詞を含む地の文を例規名として拾わない', () => {
    const { isExcludedReikiTitle } = ext._relatedReikiInternals;

    // EXCLUDED_TERMS は完全一致のため、貪欲一致が前後の地の文を巻き込むとすり抜けていた。
    // 「同日以後におけるこの条例の適用については」→「おけるこの条例」
    assert.strictEqual(isExcludedReikiTitle('おけるこの条例'), true);
    // 「この条例又はこの条例に基づく規則の規定により」→「この条例に基づく規則」
    assert.strictEqual(isExcludedReikiTitle('この条例に基づく規則'), true);
    assert.strictEqual(isExcludedReikiTitle('その規則の規定'), true);
    assert.strictEqual(isExcludedReikiTitle('準用する当該条例'), true);

    // 「その他の条例」は「その」と「条例」が隣接しないため巻き添えにならないこと
    assert.strictEqual(isExcludedReikiTitle('富山市景観まちづくり条例'), false);
  });

  runTest('総称語＋連体修飾句＋裸のサフィックスの一般的言及を拾わない', () => {
    const { isExcludedReikiTitle } = ext._relatedReikiInternals;

    // 「法に基づく条例又はこれに基づく処分に違反して」→「法に基づく条例」
    assert.strictEqual(isExcludedReikiTitle('法に基づく条例'), true);
    assert.strictEqual(isExcludedReikiTitle('これに基づく規則'), true);
    assert.strictEqual(isExcludedReikiTitle('政令による規程'), true);

    // 実在例規名「◯◯条例附則第◯項から第◯項までの規定に基づく規則」を
    // 巻き添えにしないこと（連体修飾句＋サフィックスだけで除外してはならない）
    assert.strictEqual(
      isExcludedReikiTitle('増毛町職員の給与に関する条例附則第２５項から第２８項までの規定に基づく規則'), false);
    assert.strictEqual(
      isExcludedReikiTitle('職員の給与に関する条例附則第１２項及び第１３項の規定に基づく規則'), false);
    // 「〜に関する条例」は実在例規名の定型であり除外してはならない
    assert.strictEqual(isExcludedReikiTitle('公文書等の管理に関する条例'), false);
  });

  runTest('「廃止前の条例」等の従前表現を拾わず、「合併前の条例」は残す', () => {
    const { isExcludedReikiTitle } = ext._relatedReikiInternals;

    // 「改正前若しくは廃止前の条例の規定の例による」→「廃止前の条例」
    assert.strictEqual(isExcludedReikiTitle('廃止前の条例'), true);
    assert.strictEqual(isExcludedReikiTitle('廃止後の規則'), true);
    assert.strictEqual(isExcludedReikiTitle('改正前の条例'), true);

    // 自治体が定義する略称「合併前の条例」を巻き添えにしないこと
    // （一般化した「◯◯前の」ではなく「改正／廃止」に限定している理由）
    assert.strictEqual(isExcludedReikiTitle('合併前の条例'), false);
    assert.strictEqual(isExcludedReikiTitle('編入前の北条市立都市公園条例'), false);
  });

  runTest('全角カンマ「，」を読点と同じ区切りとして扱う', () => {
    const { getRelatedReikiRegex } = ext._relatedReikiInternals;

    // 松山市等は読点に「，」を用いる。区切りに含めないと
    // 「…の期間は14日間，規則で定める…」の「14日間，規則」を例規名として拾ってしまう。
    const collect = (text) => {
      const re = getRelatedReikiRegex();
      const out = [];
      let m;
      while ((m = re.exec(text)) !== null) out.push(m[1]);
      return out;
    };

    // 読点をまたいで例規名を組み立てていないこと
    const comma = collect('市長が必要と認める期間は14日間，規則で定めるところにより行う。');
    assert.deepStrictEqual(comma.filter(t => t.includes('，')), [],
      `全角カンマをまたいで拾っている: ${comma.join(' / ')}`);

    // 「、」を区切りとして扱う既存挙動と一致すること
    const ten = collect('市長が必要と認める期間は14日間、規則で定めるところにより行う。');
    assert.deepStrictEqual(ten.filter(t => t.includes('、')), []);
    assert.deepStrictEqual(comma, ten, '「，」と「、」で挙動が異なる');

    // 区切りを追加しても正規の例規名は従来どおり拾えること
    const ok = collect('松山市道路占用料徴収条例(昭和28年条例第51号)第3条の規定により算定する。');
    assert(ok.includes('松山市道路占用料徴収条例'), `正規の例規名を拾えていない: ${ok.join(' / ')}`);
  });

  await runTestAsync('サイトへの問い合わせを抑える（非ヒットの記憶・content省略・重複排除）', async () => {
    const { fetchReikiInfo, updateContext } = ext._relatedReikiInternals;

    const calls = [];
    const origWindowFetch = window.fetch;
    const origGlobalFetch = global.fetch;
    // このテストハーネスではスクリプトが global の fetch を参照するため両方を差し替える
    const mock = async (url) => {
      calls.push(String(url));
      return { ok: true, json: async () => ({ response: { numFound: 0, docs: [] } }) };
    };
    window.fetch = mock;
    global.fetch = mock;
    // 問い合わせ結果のキャッシュを引き継がないよう初期化する
    ext.relatedReikiState.reikiInfoCache.clear();
    ext.relatedReikiState.inFlightFetches.clear();
    ext.relatedReikiState.municipalityId = '162019';
    ext.relatedReikiState.collection = 'c2607';

    try {
      // 収録のない例規に3回ホバーしても、問い合わせは最初の1回分だけであること
      await fetchReikiInfo('架空例規アルファ条例');
      const afterFirst = calls.length;
      assert(afterFirst > 0, '初回は問い合わせが発生すること');
      await fetchReikiInfo('架空例規アルファ条例');
      await fetchReikiInfo('架空例規アルファ条例');
      assert.strictEqual(calls.length, afterFirst,
        `非ヒットを記憶せず再問い合わせしている（${calls.length - afterFirst}回）`);

      // ID しか使わない用途では条文本文（content）を要求しないこと
      calls.length = 0;
      await fetchReikiInfo('架空例規ベータ条例', false);
      assert(calls.length > 0);
      calls.forEach(u => {
        assert(!/[?&]fl=[^&]*content/.test(u),
          `IDのみ必要な場面で content を要求している: ${u}`);
      });

      // 同時に走った同一問い合わせは1本にまとめられること
      calls.length = 0;
      await Promise.all([
        fetchReikiInfo('架空例規ガンマ条例'),
        fetchReikiInfo('架空例規ガンマ条例'),
        fetchReikiInfo('架空例規ガンマ条例')
      ]);
      const once = calls.length;
      calls.length = 0;
      await fetchReikiInfo('架空例規デルタ条例');
      assert.strictEqual(once, calls.length, '同時実行が1本にまとめられていない');
    } finally {
      window.fetch = origWindowFetch;
      global.fetch = origGlobalFetch;
      ext.relatedReikiState.reikiInfoCache.clear();
      ext.relatedReikiState.inFlightFetches.clear();
    }
  });

  await runTestAsync('通信の一時的な失敗は1回取り直し、「見つからない」と記憶しない', async () => {
    const origWindowFetch = window.fetch;
    const origGlobalFetch = global.fetch;
    const setFetch = (fn) => { window.fetch = fn; global.fetch = fn; };
    const netFail = () => { throw new TypeError('Failed to fetch'); };

    try {
      // 1回目だけ通信が失敗 → 取り直して成功する
      let n = 0;
      setFetch(async () => { n++; if (n === 1) netFail(); return { ok: true, status: 200 }; });
      const res = await ext.fetchWithRetry('https://example.invalid/a', undefined, 0);
      assert.strictEqual(res.status, 200);
      assert.strictEqual(n, 2, '1回だけ取り直すこと');

      // 2回とも失敗 → 案内文付きのエラー
      n = 0;
      setFetch(async () => { n++; netFail(); });
      await assert.rejects(ext.fetchWithRetry('https://example.invalid/b', undefined, 0),
        err => err.egovNetworkError === true && err.message === ext.NETWORK_ERROR_MESSAGE);
      assert.strictEqual(n, 2);

      // サーバーが応答した失敗（404等）は取り直さない
      n = 0;
      setFetch(async () => { n++; return { ok: false, status: 404 }; });
      await ext.fetchWithRetry('https://example.invalid/c', undefined, 0);
      assert.strictEqual(n, 1);

      // 他例規: サーバーの一時的な不調（503）を「収録なし」と記憶せず、次のホバーで取り直す
      const { fetchReikiInfo } = ext._relatedReikiInternals;
      ext.relatedReikiState.reikiInfoCache.clear();
      ext.relatedReikiState.inFlightFetches.clear();
      ext.relatedReikiState.failedTitles.clear();
      ext.relatedReikiState.municipalityId = '162019';
      ext.relatedReikiState.collection = null;
      setFetch(async () => ({ ok: false, status: 503, json: async () => { throw new SyntaxError('not json'); } }));
      assert.strictEqual(await fetchReikiInfo('架空例規イプシロン条例', false), null);
      assert(![...ext.relatedReikiState.reikiInfoCache.keys()].some(k => k.endsWith('|架空例規イプシロン条例')), '一時的な不調を記憶している');
      assert(ext.relatedReikiState.failedTitles.has('架空例規イプシロン条例'), '通信の失敗として控えていない');
      setFetch(async () => ({ ok: true, status: 200, json: async () => ({ response: { numFound: 1, docs: [{ id: 'x1', title: '架空例規イプシロン条例' }] } }) }));
      const info = await fetchReikiInfo('架空例規イプシロン条例', false);
      assert.strictEqual(info && info.id, 'x1', '復旧後に取り直せていない');
      assert(!ext.relatedReikiState.failedTitles.has('架空例規イプシロン条例'));
    } finally {
      window.fetch = origWindowFetch;
      global.fetch = origGlobalFetch;
      ext.relatedReikiState.reikiInfoCache.clear();
      ext.relatedReikiState.inFlightFetches.clear();
      ext.relatedReikiState.failedTitles.clear();
    }
  });

  runTest('例規名の冒頭の都道府県名から都道府県の municipality_id を解決する', () => {
    const { getPrefectureMunicipalityId } = ext._relatedReikiInternals;

    // 実APIで疎通確認済みの全国地方公共団体コード
    assert.strictEqual(getPrefectureMunicipalityId('富山県景観条例'), '160008');
    assert.strictEqual(getPrefectureMunicipalityId('東京都個人情報の保護に関する条例'), '130001');
    assert.strictEqual(getPrefectureMunicipalityId('北海道文化財保護条例'), '010006');
    assert.strictEqual(getPrefectureMunicipalityId('京都府景観条例'), '260002');
    assert.strictEqual(getPrefectureMunicipalityId('沖縄県屋外広告物条例'), '470007');

    // 検査数字が 11-余り=10,11 となる県（1位の数を採る規則）が正しいこと
    assert.strictEqual(getPrefectureMunicipalityId('埼玉県景観条例'), '110001');
    assert.strictEqual(getPrefectureMunicipalityId('静岡県景観条例'), '220001');

    // 市区町村の例規や都道府県名で始まらない例規は null
    assert.strictEqual(getPrefectureMunicipalityId('富山市景観まちづくり条例'), null);
    assert.strictEqual(getPrefectureMunicipalityId('公文書等の管理に関する条例'), null);

    // 「京都府」と「京都市」を取り違えないこと
    assert.strictEqual(getPrefectureMunicipalityId('京都市屋外広告物条例'), null);
  });

  runTest('全47都道府県の municipality_id が登録されている', () => {
    const { getPrefectureMunicipalityId } = ext._relatedReikiInternals;
    const names = ['北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県',
      '茨城県', '栃木県', '群馬県', '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県',
      '富山県', '石川県', '福井県', '山梨県', '長野県', '岐阜県', '静岡県', '愛知県',
      '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県', '鳥取県',
      '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県',
      '福岡県', '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県'];
    assert.strictEqual(names.length, 47);
    const ids = new Set();
    names.forEach(n => {
      const id = getPrefectureMunicipalityId(n + 'テスト条例');
      assert(/^[0-9]{6}$/.test(id || ''), `${n} の municipality_id が不正: ${id}`);
      ids.add(id);
    });
    assert.strictEqual(ids.size, 47, '都道府県 municipality_id に重複がある');
  });

  runTest('中黒・並列読点を含む法令・例規名、省令基準、及び「算定方法」「運営規程」等の除外・フルネーム保護', () => {
    // 1. cleanPrefixFromLawName の境界検証
    assert.strictEqual(
      ext.cleanPrefixFromLawName('子ども・子育て支援法'),
      '子ども・子育て支援法',
      '「子育て」の「て」で誤分割しないこと'
    );
    assert.strictEqual(
      ext.cleanPrefixFromLawName('介護老人保健施設の人員、施設及び設備並びに運営に関する基準'),
      '介護老人保健施設の人員、施設及び設備並びに運営に関する基準',
      '並列読点「、」や「並びに」の「に」で誤分割しないこと'
    );
    assert.strictEqual(
      ext.cleanPrefixFromLawName('新型インフルエンザ等対策特別措置法'),
      '新型インフルエンザ等対策特別措置法',
      '先頭の「新」を誤除去しないこと'
    );
    assert.strictEqual(
      ext.cleanPrefixFromLawName('ア　介護福祉施設サービス（介護保険法'),
      '介護保険法',
      '未閉じ括弧や全角空白の前の語句を切り落とすこと'
    );

    // 2. 国の法令・他例規のDOM検出と非法令語の除外検証
    const container = document.createElement('div');
    container.id = 'primaryInner2';
    container.innerHTML = `
      <div id="law1">子ども・子育て支援法（平成24年法律第65号。以下「法」という。）第27条第1項及び指定居宅サービス等の事業の人員、設備及び運営に関する基準（平成11年厚生省令第37号）第82条第1項の規定による算定方法第1条</div>
      <div id="reiki1">この規則は、久留米市指定居宅サービス等の事業の人員、設備及び運営等の基準に関する条例（平成24年久留米市条例第39号。以下「条例」という。）の施行に関し、多摩市子どものための教育・保育給付の認定に関する規則第6条及び久留米市手数料条例第3条並びに第32条に規定する運営規程について定める。</div>
    `;
    document.body.appendChild(container);

    ext.enableExternalLawPreview(container);
    ext.enableRelatedReikiPreview(container);

    const extRefs = Array.from(container.querySelectorAll('#law1 .egov-ext-law-ref'));
    assert.strictEqual(extRefs.length, 2, '子ども・子育て支援法と省令基準の2件が検出され、「算定方法第1条」は除外されること');
    assert.strictEqual(extRefs[0].dataset.lawName, '子ども・子育て支援法');
    assert.strictEqual(extRefs[1].dataset.lawName, '指定居宅サービス等の事業の人員、設備及び運営に関する基準');

    const reikiRefs = Array.from(container.querySelectorAll('#reiki1 .egov-ext-related-reiki'));
    const reikiTitles = reikiRefs.map(el => el.dataset.reikiTitle);
    assert(reikiTitles.includes('久留米市指定居宅サービス等の事業の人員、設備及び運営等の基準に関する条例'), '読点を含む条例名が保持されること');
    assert(reikiTitles.includes('多摩市子どものための教育・保育給付の認定に関する規則'), '中黒を含む規則名が保持されること');
    assert(reikiTitles.includes('久留米市手数料条例'), '単体略称「条例」登録時でも「久留米市手数料条例」が「条例」に誤縮小されないこと');
    assert(!reikiTitles.some(t => t.includes('運営規程')), '施設の内部規程である「運営規程」は除外されること');

    ext.disableRelatedReikiPreview();
    ext.disableExternalLawPreview();
    container.remove();
  });

  // ---- 2026-12-20 の不具合の一覧の回帰テスト ----

  runTest('国の法令: 本則に無い条番号は、附則の同じ番号や最初の段落で代わりに出さない', () => {
    const parse = (xml) => new window.DOMParser().parseFromString(xml, 'text/xml');
    const law = parse(`<Law><LawBody><LawTitle>架空法</LawTitle><MainProvision>
      <Article Num="1"><ArticleTitle>第一条</ArticleTitle><Paragraph Num="1"><ParagraphSentence><Sentence>目的</Sentence></ParagraphSentence></Paragraph></Article>
      <Article Num="2"><ArticleTitle>第二条</ArticleTitle><Paragraph Num="1"><ParagraphSentence><Sentence>定義</Sentence></ParagraphSentence></Paragraph></Article>
      <Article Num="5:7"><ArticleTitle>第五条から第七条まで</ArticleTitle><Paragraph Num="1"><ParagraphSentence><Sentence>削除</Sentence></ParagraphSentence></Paragraph></Article>
      <Article Num="8"><ArticleTitle>第八条</ArticleTitle><Paragraph Num="1"><ParagraphSentence><Sentence>雑則</Sentence></ParagraphSentence></Paragraph></Article>
    </MainProvision><SupplProvision><Article Num="3"><ArticleTitle>第三条</ArticleTitle><Paragraph Num="1"><ParagraphSentence><Sentence>附則の経過措置</Sentence></ParagraphSentence></Paragraph></Article></SupplProvision></LawBody></Law>`);
    const find = ext.findArticleElementInXml;
    assert.strictEqual(find(law, '2', '第二条').getAttribute('Num'), '2');
    assert.strictEqual(find(law, '3', '第三条'), null, '本則に無い第３条を附則の第３条で出している');
    assert.strictEqual(find(law, '99', '第九十九条'), null, '見つからない条を最初の段落で出している');
    assert.strictEqual(find(law, '6', '第六条').getAttribute('Num'), '5:7', '範囲で削られた条を見つけられない');
    assert.strictEqual(find(law, '7', '第七条').getAttribute('Num'), '5:7');
    assert.strictEqual(find(law, '7_2', '第七条の二'), null, '範囲の外の枝番を範囲に含めている');
    assert.strictEqual(find(law, '4', '第四条'), null);

    // 条の無い法令（本則が段落だけ）は、その段落を出す
    const single = parse('<Law><LawBody><MainProvision><Paragraph Num="1"><ParagraphSentence><Sentence>単文</Sentence></ParagraphSentence></Paragraph></MainProvision></LawBody></Law>');
    assert.strictEqual(find(single, '1', '第一条').tagName, 'Paragraph');
  });

  await runTestAsync('別の例規: 題名が違う例規・時期の決まらない版・全国の同じ題名を出さない', async () => {
    const { fetchReikiInfo, pickReikiDoc } = ext._relatedReikiInternals;
    const st = ext.relatedReikiState;
    const origWindowFetch = window.fetch;
    const origGlobalFetch = global.fetch;
    const calls = [];
    let respond = () => [];
    const mock = async (url) => {
      const u = decodeURIComponent(String(url));
      calls.push(u);
      return { ok: true, status: 200, json: async () => ({ response: { docs: respond(u) } }) };
    };
    window.fetch = mock;
    global.fetch = mock;
    const reset = () => { st.reikiInfoCache.clear(); st.inFlightFetches.clear(); st.failedTitles.clear(); calls.length = 0; };
    try {
      // 題名の選び方
      assert.strictEqual(pickReikiDoc([{ title: '職員の給与に関する条例施行規則' }, { title: '職員の給与に関する条例' }], '職員の給与に関する条例').title, '職員の給与に関する条例');
      assert.strictEqual(pickReikiDoc([{ title: '一般職の職員の給与に関する条例' }], '職員の給与に関する条例'), null, '部分一致の別の例規を選んでいる');
      assert.strictEqual(pickReikiDoc([{ title: '札幌市職員の給与に関する条例' }], '職員の給与に関する条例').title, '札幌市職員の給与に関する条例');
      assert.strictEqual(pickReikiDoc([{ title: '手数料　条例' }], '手数料条例').title, '手数料　条例');

      // 部分一致の別の例規だけが返ったら「収録なし」とし、最新の版でも探す
      reset();
      st.municipalityId = '162019';
      st.collection = 'c2607';
      respond = (u) => u.includes('collection:c2607') ? [{ id: 'c2607-162019-1', title: '架空手数料条例施行規則' }] : [];
      assert.strictEqual(await fetchReikiInfo('架空手数料条例', false), null, '題名の違う例規を出している');
      assert(calls.some(u => u.includes('collection:latest')), '最新の版で探し直していない');
      assert(!calls.some(u => /fq=municipality_id:162019$/.test(u)), '収録の時期を外して（版を決めずに）探している');
      assert(calls.every(u => u.includes('rows=5')));

      // 今の時期に無ければ最新の版から出す
      reset();
      respond = (u) => u.includes('collection:latest') ? [{ id: 'c2612-162019-2', title: '架空公園条例' }] : [];
      assert.strictEqual((await fetchReikiInfo('架空公園条例', false)).id, 'c2612-162019-2');

      // 自治体が分からなければ問い合わせない（都道府県名で始まる題名は都道府県の例規集で探す）
      reset();
      st.municipalityId = null;
      st.collection = null;
      assert.strictEqual(await fetchReikiInfo('架空景観条例', false), null);
      assert.strictEqual(calls.length, 0, '自治体が分からないのに全国で探している');
      respond = (u) => u.includes('municipality_id:160008') ? [{ id: 'c2607-160008-3', title: '富山県景観条例' }] : [];
      assert.strictEqual((await fetchReikiInfo('富山県景観条例', false)).id, 'c2607-160008-3');
      assert(calls.every(u => u.includes('municipality_id:160008')));

      // 覚えは自治体ごと: 別の自治体へ移ったら、前の自治体の同じ題名を使わない
      reset();
      st.municipalityId = '011002';
      st.collection = 'c2607';
      respond = (u) => [{ id: u.includes('011002') ? 'c2607-011002-9' : 'c2607-012076-9', title: '架空情報公開条例' }];
      assert.strictEqual((await fetchReikiInfo('架空情報公開条例', false)).id, 'c2607-011002-9');
      st.municipalityId = '012076';
      assert.strictEqual((await fetchReikiInfo('架空情報公開条例', false)).id, 'c2607-012076-9', '前の自治体の覚えを使っている');
    } finally {
      window.fetch = origWindowFetch;
      global.fetch = origGlobalFetch;
      reset();
    }
  });

  await runTestAsync('別の例規: 廃止された例規は、廃止前の最後の版を、廃止と添えて出す（問い合わせは増やさない）', async () => {
    const { fetchReikiInfo, pickReikiDoc, buildRelatedReikiPreviewDOM } = ext._relatedReikiInternals;
    const st = ext.relatedReikiState;
    const origWindowFetch = window.fetch;
    const origGlobalFetch = global.fetch;
    const calls = [];
    const ABOLISHED = { id: 'c2301-011002-28881978', title: '架空個人情報保護条例', collection: ['c2301', 'c2207', 'deleted'],
      content: '<div id="l1"><div id="l2">第１条　この条例は、個人情報の保護を目的とする。</div></div>' };
    const mock = async (url) => {
      const u = decodeURIComponent(String(url));
      calls.push(u);
      // 今の時期（c2607）には無く、最新の版か廃止された例規の問い合わせで、廃止前の最後の版が返る
      const docs = u.includes('collection:deleted') ? [ABOLISHED] : [];
      return { ok: true, status: 200, json: async () => ({ response: { docs } }) };
    };
    window.fetch = mock;
    global.fetch = mock;
    st.reikiInfoCache.clear(); st.inFlightFetches.clear(); st.failedTitles.clear();
    st.municipalityId = '011002';
    st.collection = 'c2607';
    try {
      const info = await fetchReikiInfo('架空個人情報保護条例', true);
      assert.strictEqual(info && info.id, 'c2301-011002-28881978', '廃止前の版を出していない');
      assert.strictEqual(calls.length, 2, '問い合わせは今の時期と、最新の版か廃止された例規の2回まで');
      assert(calls[1].includes('(collection:latest OR collection:deleted)'), calls[1]);
      assert(calls[1].includes('{!collapse field=reiki_id sort="id desc"}'), '版をまとめて最後の版だけにしていない');
      assert(calls.every(u => /fl=[^&]*collection/.test(u)), '版の印（collection）を取っていない');
      assert.strictEqual(ext.isAbolishedReiki(info), true);
      assert.strictEqual(ext.reikiVersionLabel(info.id), '2023年1月');

      const dom = buildRelatedReikiPreviewDOM(info, '1', '第１条');
      const note = dom.querySelector('.egov-ext-related-reiki-abolished');
      assert(note && note.textContent.includes('廃止された例規です') && note.textContent.includes('2023年1月収録'), '廃止を添えていない');
      assert(dom.textContent.includes('個人情報の保護を目的とする'));
      assert(dom.querySelector('.egov-ext-related-reiki-link-btn').textContent.includes('廃止前の版'));

      // 今も生きている例規には添えない。同じ題名の今の例規と廃止された例規があれば、今の例規を選ぶ
      const alive = { id: 'c2607-011002-1', title: '架空個人情報保護条例', collection: ['c2607', 'latest'] };
      assert.strictEqual(ext.isAbolishedReiki(alive), false);
      assert.strictEqual(pickReikiDoc([ABOLISHED, alive], '架空個人情報保護条例'), alive);
      assert.strictEqual(buildRelatedReikiPreviewDOM(Object.assign({ content: ABOLISHED.content }, alive), '1', '第１条').querySelector('.egov-ext-related-reiki-abolished'), null);
    } finally {
      window.fetch = origWindowFetch;
      global.fetch = origGlobalFetch;
      st.reikiInfoCache.clear(); st.inFlightFetches.clear(); st.failedTitles.clear();
    }
  });

  await runTestAsync('通信: 時間切れで止まらない・時間切れは取り直さない・届いたデータの読み違いを通信の失敗にしない', async () => {
    const origWindowFetch = window.fetch;
    const origGlobalFetch = global.fetch;
    const setFetch = (fn) => { window.fetch = fn; global.fetch = fn; };
    try {
      // 返事が来ない → 時間切れ（取り直さない）
      let n = 0;
      setFetch((url, init) => { n++; return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new window.DOMException('aborted', 'AbortError')));
      }); });
      const started = Date.now();
      await assert.rejects(ext.fetchWithRetry('https://example.invalid/slow', undefined, 0, 40),
        err => err.egovTimeout === true && err.message === ext.TIMEOUT_MESSAGE && ext.isNetworkError(err));
      assert.strictEqual(n, 1, '時間切れを取り直している');
      assert(Date.now() - started < 1000);

      // 返事の頭は来たが本文が来ない → 本文を読むところで時間切れ
      setFetch(async (url, init) => ({ ok: true, status: 200, json: () => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new window.DOMException('aborted', 'AbortError')));
      }) }));
      const res = await ext.fetchWithRetry('https://example.invalid/body', undefined, 0, 40);
      await assert.rejects(res.json(), err => err.egovTimeout === true);

      // 届いたデータを読む処理の TypeError は通信の失敗ではない（取り直さず、そのまま投げる）
      n = 0;
      setFetch(async () => { n++; return { ok: true, status: 200, json: async () => null }; });
      const res2 = await ext.fetchWithRetry('https://example.invalid/ok', undefined, 0, 40);
      const data = await res2.json();
      let codeErr = null;
      try { data.response.docs; } catch (e) { codeErr = e; }
      assert(codeErr instanceof TypeError || codeErr.name === 'TypeError');
      assert.strictEqual(ext.isNetworkError(codeErr), false, 'コードの不具合を通信の失敗とみなしている');
      assert.strictEqual(n, 1);

      // 通信の失敗（fetch が投げた TypeError）は今までどおり1回取り直す
      n = 0;
      setFetch(async () => { n++; throw new TypeError('Failed to fetch'); });
      await assert.rejects(ext.fetchWithRetry('https://example.invalid/net', undefined, 0, 40),
        err => err.egovNetworkError === true && ext.isNetworkError(err));
      assert.strictEqual(n, 2);

      // 別の例規の吹き出し: 時間切れは覚えず、時間切れの案内を控える
      const { fetchReikiInfo } = ext._relatedReikiInternals;
      const st = ext.relatedReikiState;
      st.reikiInfoCache.clear(); st.inFlightFetches.clear(); st.failedTitles.clear();
      st.municipalityId = '162019'; st.collection = 'c2607';
      const origTimeout = ext.FETCH_TIMEOUT_MS;
      ext.FETCH_TIMEOUT_MS = 40;
      setFetch((url, init) => new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new window.DOMException('aborted', 'AbortError')));
      }));
      try {
        assert.strictEqual(await fetchReikiInfo('架空時間切れ条例', false), null);
      } finally {
        ext.FETCH_TIMEOUT_MS = origTimeout;
      }
      assert.strictEqual(st.failedTitles.get('架空時間切れ条例'), ext.TIMEOUT_MESSAGE);
      assert.strictEqual(st.reikiInfoCache.size, 0, '時間切れを「収録なし」と覚えている');
      assert.strictEqual(st.inFlightFetches.size, 0, '止まった問い合わせが相乗りの列に残っている');
      st.failedTitles.clear();
    } finally {
      window.fetch = origWindowFetch;
      global.fetch = origGlobalFetch;
    }
  });

  console.log(`\n======================================================`);
  console.log(`全変換ロジック単体テスト完了: ${passedTests}/${totalTests} PASS (100%)`);
  console.log(`======================================================\n`);
}

main().catch(err => {
  console.error('Fatal conversions test error:', err);
  process.exit(1);
});
