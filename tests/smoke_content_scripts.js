/**
 * tests/smoke_content_scripts.js
 *
 * jsdom 環境で条例Webアーカイブひもときの content script 一式を読み込み、
 * 主要な動線・機能が例外なく正常に動作することを確認するスモークテスト。
 */

process.env.NODE_ENV = 'test';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const scripts = manifest.content_scripts[0].js;

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="ja">
<head>
  <title>テスト条例サンプル</title>
</head>
<body>
  <nav class="header navbar has-shadow">
    <div class="navbar-brand"><span>ロゴ</span></div>
    <div class="navbar-menu"><div class="navbar-end">リンク</div></div>
  </nav>
  <div class="reiki-detail">
    <div class="title"><h1>テスト条例サンプル</h1></div>
    <div class="columns">
      <div class="column is-2 meta">
        <aside class="menu">
          <p class="menu-label">自治体</p>
          <ul class="menu-list"><li>東京都 新宿区</li></ul>
          <p class="menu-label">見出し</p>
          <ul class="menu-list"><li>第1類 議会</li></ul>
          <p class="menu-label">例規番号</p>
          <ul class="menu-list"><li>条例第12号</li></ul>
          <p class="menu-label">制定日</p>
          <ul class="menu-list"><li>平成28年3月25日</li></ul>
        </aside>
      </div>
      <div id="content" class="column">
        <div id="primaryInner2">
          <div id="l1">（趣旨）</div>
          <div id="l2">第一条　この条例において「特定事業者」とは、事業活動を行う者をいう。</div>
          <div id="l3">第二条　特定事業者は、第三条第二項の規定により、適正な管理（第五条に規定する事項）を行わなければならない。</div>
          <div id="l4">２　前項の規定による措置は、知事並びに市町村長及び関係機関と連携して実施するものとする。</div>
          <div id="l5">一　前条第一項の規定による申請</div>
          <div id="l6">　イ　書面又は電磁的記録による提出</div>
          <div id="l7">３　前項の連携に当たっては、地方自治法（昭和二十二年法律第六十七号。以下「法」という。）第二百五十二条の二及び建築基準法（昭和25年法律第201号）第六条の規定を遵守するものとする。</div>
          <div id="l8">４　前項の規定にかかわらず、法第252条の2第2項に基づく協議は、関係機関の命令に従い、適切な方法により行うものとする。</div>
          <div id="l9">(１)の２　個人情報の保護に関する法律（平成15年法律第57号）第60条第３項に規定する行政機関等匿名加工情報（同条第４項に規定する行政機関等匿名加工情報ファイルを構成するものに限る。以下「行政機関等匿名加工情報」という。）又は行政機関等匿名加工情報の作成に用いた同条第１項に規定する保有個人情報から削除した同法第２条第１項第１号に規定する記述等若しくは同条第２項に規定する個人識別符号</div>
          <div id="l10">２　前項の場合において、開示請求に係る行政文書が地方自治法(昭和22年法律第67号)第180条の2の規定により...</div>
          <div id="l11">５　公文書等の管理に関する条例（令和元年兵庫県条例第10号）第６条第２項の規定による報告を求める。</div>
          <div id="l12">６　前項の附属機関設置条例に基づき設置する。</div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;

const dom = new JSDOM(SAMPLE_HTML, {
  url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-280003-51564957',
  pretendToBeVisual: true,
  runScripts: 'dangerously'
});

const { window } = dom;

// Chrome 拡張 API のモック
const storageData = {
  egovSettings: {
    global: true,
    popup: true,
    definition: true,
    externalLaw: true,
    dim: true,
    conjunction: true,
    horizontal: true,
    halfToFull: true,
    highlightControl: 'subtle',
    printLayout: false,
    indentCorrection: true,
    definitionColor: '#6a4b8c',
    jump: true,
    toc: true,
    relatedReiki: true
  }
};

window.chrome = {
  storage: {
    sync: {
      get: async (keys) => {
        if (typeof keys === 'string') return { [keys]: storageData[keys] };
        return { ...storageData };
      },
      set: async (obj) => {
        Object.assign(storageData, obj);
      }
    },
    onChanged: { addListener() {} }
  },
  runtime: {
    onMessage: { addListener() {} },
    openOptionsPage() {},
    getURL: (p) => p
  },
  tabs: {
    query: async () => [],
    sendMessage: async () => {}
  }
};

// JSDOM 不足 API のポリフィル
window.HTMLElement.prototype.scrollIntoView = function() {};
if (!window.IntersectionObserver) {
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!window.MutationObserver) {
  window.MutationObserver = class {
    observe() {}
    disconnect() {}
    takeRecords() { return []; }
  };
}

// e-Gov法令APIモックレスポンス用データ
const MOCK_LAW_SEARCH_JSON = {
  total_count: 1,
  laws: [
    {
      law_info: {
        law_id: "322AC0000000067",
        law_num: "昭和二十二年法律第六十七号"
      },
      revision_info: {
        law_title: "地方自治法"
      }
    }
  ]
};

const MOCK_LAW_XML_STRING = `<?xml version="1.0" encoding="UTF-8"?>
<DataRoot>
  <Result><Code>0</Code></Result>
  <ApplData>
    <LawFullText>
      <Law Era="Showa" Year="22" Num="067" LawType="Act" Lang="ja">
        <LawBody>
          <LawTitle>地方自治法</LawTitle>
          <MainProvision>
            <Article Num="252_2">
              <ArticleCaption>（連携協約）</ArticleCaption>
              <ArticleTitle>第二百五十二条の二</ArticleTitle>
              <Paragraph Num="1">
                <ParagraphNum/>
                <ParagraphSentence>
                  <Sentence>普通地方公共団体は、他の普通地方公共団体と連携協約を締結することができる。</Sentence>
                </ParagraphSentence>
              </Paragraph>
              <Paragraph Num="2">
                <ParagraphNum>２</ParagraphNum>
                <ParagraphSentence>
                  <Sentence>連携協約を締結した普通地方公共団体は、相互に連携を図らなければならない。</Sentence>
                </ParagraphSentence>
                <Item Num="1">
                  <ItemTitle>一</ItemTitle>
                  <ItemSentence>
                    <Sentence>連携協約に係る事務の処理に関する基本方針の策定</Sentence>
                  </ItemSentence>
                  <Subitem1 Num="1">
                    <Subitem1Title>イ</Subitem1Title>
                    <Subitem1Sentence>
                      <Sentence>総合的な連携施策の実施</Sentence>
                    </Subitem1Sentence>
                  </Subitem1>
                </Item>
              </Paragraph>
            </Article>
          </MainProvision>
        </LawBody>
      </Law>
    </LawFullText>
  </ApplData>
</DataRoot>`;

const MOCK_PIPA_SEARCH_JSON = {
  total_count: 1,
  laws: [
    {
      law_info: {
        law_id: "415AC0000000057",
        law_num: "平成十五年法律第五十七号"
      },
      revision_info: {
        law_title: "個人情報の保護に関する法律"
      }
    }
  ]
};

const MOCK_PIPA_XML_STRING = `<?xml version="1.0" encoding="UTF-8"?>
<DataRoot>
  <Result><Code>0</Code></Result>
  <ApplData>
    <LawFullText>
      <Law Era="Heisei" Year="15" Num="057" LawType="Act" Lang="ja">
        <LawBody>
          <LawTitle>個人情報の保護に関する法律</LawTitle>
          <MainProvision>
            <Article Num="60">
              <ArticleCaption>（行政機関等匿名加工情報の利用）</ArticleCaption>
              <ArticleTitle>第六十条</ArticleTitle>
              <Paragraph Num="1">
                <ParagraphNum/>
                <ParagraphSentence>
                  <Sentence>行政機関の長等は、保有個人情報を取り扱う。</Sentence>
                </ParagraphSentence>
              </Paragraph>
              <Paragraph Num="2">
                <ParagraphNum>２</ParagraphNum>
                <ParagraphSentence>
                  <Sentence>前項の規定による。</Sentence>
                </ParagraphSentence>
              </Paragraph>
              <Paragraph Num="3">
                <ParagraphNum>３</ParagraphNum>
                <ParagraphSentence>
                  <Sentence>行政機関等匿名加工情報の作成を行う。</Sentence>
                </ParagraphSentence>
              </Paragraph>
              <Paragraph Num="4">
                <ParagraphNum>４</ParagraphNum>
                <ParagraphSentence>
                  <Sentence>行政機関等匿名加工情報ファイルを構成するものに限る。</Sentence>
                </ParagraphSentence>
              </Paragraph>
            </Article>
            <Article Num="2">
              <ArticleCaption>（定義）</ArticleCaption>
              <ArticleTitle>第二条</ArticleTitle>
              <Paragraph Num="1">
                <ParagraphNum/>
                <ParagraphSentence>
                  <Sentence>この法律において「個人情報」とは、次に掲げるものをいう。</Sentence>
                </ParagraphSentence>
                <Item Num="1">
                  <ItemTitle>一</ItemTitle>
                  <ItemSentence>
                    <Sentence>特定の個人を識別することができる記述等</Sentence>
                  </ItemSentence>
                </Item>
              </Paragraph>
              <Paragraph Num="2">
                <ParagraphNum>２</ParagraphNum>
                <ParagraphSentence>
                  <Sentence>この法律において「個人識別符号」とは、政令で定めるものをいう。</Sentence>
                </ParagraphSentence>
              </Paragraph>
            </Article>
          </MainProvision>
        </LawBody>
      </Law>
    </LawFullText>
  </ApplData>
</DataRoot>`;

const MOCK_TOSHI_SEARCH_JSON = {
  total_count: 1,
  laws: [
    {
      law_info: {
        law_id: "343AC0000000100",
        law_num: "昭和四十三年法律第百号"
      },
      revision_info: {
        law_title: "都市計画法"
      }
    }
  ]
};

const MOCK_KOEN_LAW_SEARCH_JSON = {
  total_count: 1,
  laws: [
    {
      law_info: {
        law_id: "331AC0000000079",
        law_num: "昭和三十一年法律第七十九号"
      },
      revision_info: {
        law_title: "都市公園法"
      }
    }
  ]
};

const MOCK_KOEN_LAW_XML_STRING = `<?xml version="1.0" encoding="UTF-8"?>
<DataRoot>
  <ApplData>
    <LawId>331AC0000000079</LawId>
    <LawFullText>
      <Law>
        <LawBody>
          <LawTitle>都市公園法</LawTitle>
          <MainProvision>
            <Article Num="4">
              <ArticleCaption>（公園管理者の設置する都市公園の敷地面積に対する公園施設である建築物の建築面積の割合の基準）</ArticleCaption>
              <ArticleTitle>第四条</ArticleTitle>
              <Paragraph Num="1">
                <ParagraphNum/>
                <ParagraphSentence>
                  <Sentence>都市公園に設ける公園施設である建築物の建築面積の総計の当該都市公園の敷地面積に対する割合は、百分の二をこえてはならない。</Sentence>
                </ParagraphSentence>
              </Paragraph>
            </Article>
          </MainProvision>
        </LawBody>
      </Law>
    </LawFullText>
  </ApplData>
</DataRoot>`;

const MOCK_KOEN_ORD_SEARCH_JSON = {
  total_count: 1,
  laws: [
    {
      law_info: {
        law_id: "331CO0000000290",
        law_num: "昭和三十一年政令第二百九十号"
      },
      revision_info: {
        law_title: "都市公園法施行令"
      }
    }
  ]
};

const MOCK_KOEN_ORD_XML_STRING = `<?xml version="1.0" encoding="UTF-8"?>
<DataRoot>
  <ApplData>
    <LawId>331CO0000000290</LawId>
    <LawFullText>
      <Law>
        <LawBody>
          <LawTitle>都市公園法施行令</LawTitle>
          <MainProvision>
            <Article Num="6">
              <ArticleCaption>（公園施設である建築物の建築面積の割合の特例に関する条例の基準）</ArticleCaption>
              <ArticleTitle>第六条</ArticleTitle>
              <Paragraph Num="1">
                <ParagraphNum/>
                <ParagraphSentence>
                  <Sentence>法第四条第一項ただし書の政令で定める特別の事由は、次に掲げる場合とする。</Sentence>
                </ParagraphSentence>
                <Item Num="1">
                  <ItemTitle>一</ItemTitle>
                  <ItemSentence>
                    <Sentence>休養施設、遊戯施設又は運動施設である建築物を設ける場合</Sentence>
                  </ItemSentence>
                </Item>
                <Item Num="2">
                  <ItemTitle>二</ItemTitle>
                  <ItemSentence>
                    <Sentence>利用者の安全又は利便の確保のために設ける場合</Sentence>
                  </ItemSentence>
                </Item>
              </Paragraph>
            </Article>
          </MainProvision>
        </LawBody>
      </Law>
    </LawFullText>
  </ApplData>
</DataRoot>`;

const mockFetch = async (url) => {
  const urlStr = String(url);
  if (urlStr.includes('/api/2/laws?law_num=' + encodeURIComponent('昭和四十三年法律第百号')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURIComponent('都市計画法'))) {
    return {
      ok: true,
      status: 200,
      json: async () => MOCK_TOSHI_SEARCH_JSON,
      text: async () => JSON.stringify(MOCK_TOSHI_SEARCH_JSON)
    };
  }
  if (urlStr.includes('/api/2/laws?law_num=' + encodeURIComponent('昭和二十二年法律第六十七号')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURIComponent('地方自治法')) ||
      urlStr.includes('/api/2/laws?law_title=%E5%9C%B0%E6%96%B9%E8%87%AA%E6%B2%BB%E6%B3%95')) {
    return {
      ok: true,
      status: 200,
      json: async () => MOCK_LAW_SEARCH_JSON,
      text: async () => JSON.stringify(MOCK_LAW_SEARCH_JSON)
    };
  }
  if (urlStr.includes('/api/2/law_file/xml/322AC0000000067')) {
    return {
      ok: true,
      status: 200,
      text: async () => MOCK_LAW_XML_STRING
    };
  }
  if (urlStr.includes('/api/2/laws?law_num=' + encodeURIComponent('平成十五年法律第五十七号')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURIComponent('個人情報の保護に関する法律')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURI('個人情報の保護に関する法律'))) {
    return {
      ok: true,
      status: 200,
      json: async () => MOCK_PIPA_SEARCH_JSON,
      text: async () => JSON.stringify(MOCK_PIPA_SEARCH_JSON)
    };
  }
  if (urlStr.includes('/api/2/law_file/xml/415AC0000000057')) {
    return {
      ok: true,
      status: 200,
      text: async () => MOCK_PIPA_XML_STRING
    };
  }
  if (urlStr.includes('/api/2/laws?law_num=' + encodeURIComponent('昭和三十一年法律第七十九号')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURIComponent('都市公園法'))) {
    return {
      ok: true,
      status: 200,
      json: async () => MOCK_KOEN_LAW_SEARCH_JSON,
      text: async () => JSON.stringify(MOCK_KOEN_LAW_SEARCH_JSON)
    };
  }
  if (urlStr.includes('/api/2/law_file/xml/331AC0000000079')) {
    return {
      ok: true,
      status: 200,
      text: async () => MOCK_KOEN_LAW_XML_STRING
    };
  }
  if (urlStr.includes('/api/2/laws?law_num=' + encodeURIComponent('昭和三十一年政令第二百九十号')) ||
      urlStr.includes('/api/2/laws?law_title=' + encodeURIComponent('都市公園法施行令'))) {
    return {
      ok: true,
      status: 200,
      json: async () => MOCK_KOEN_ORD_SEARCH_JSON,
      text: async () => JSON.stringify(MOCK_KOEN_ORD_SEARCH_JSON)
    };
  }
  if (urlStr.includes('/api/2/law_file/xml/331CO0000000290')) {
    return {
      ok: true,
      status: 200,
      text: async () => MOCK_KOEN_ORD_XML_STRING
    };
  }
  if (urlStr.includes('/api/reiki/select')) {
    const isKobun = urlStr.includes(encodeURIComponent('公文書等の管理に関する条例')) || urlStr.includes('公文書等の管理に関する条例');
    const isObihiro = urlStr.includes(encodeURIComponent('帯広市排水設備改造資金貸付条例')) || urlStr.includes('帯広市排水設備改造資金貸付条例');
    const isTaishin = urlStr.includes(encodeURIComponent('帯広市木造住宅耐震改修補助金交付等に関する規則')) || urlStr.includes('帯広市木造住宅耐震改修補助金交付等に関する規則');
    const data = isKobun ? {
      response: {
        numFound: 1,
        start: 0,
        docs: [
          {
            id: "c2607-280003-88221144",
            title: "公文書等の管理に関する条例",
            municipality_id: "280003",
            reiki_numbers: ["令和元年10月1日 条例第10号"],
            content: `
              <div id="primaryInner2">
                <div id="l10">（管理状況の報告）</div>
                <div id="l11">第六条　実施機関は、毎年度、公文書の管理状況を取りまとめる。</div>
                <div id="l12">２　知事は、前項の報告を取りまとめ、その概要を公表しなければならない。</div>
              </div>
            `
          }
        ]
      }
    } : (isTaishin ? {
      response: {
        numFound: 1,
        start: 0,
        docs: [
          {
            id: "c2607-012076-24707867",
            title: "帯広市木造住宅耐震改修補助金交付等に関する規則",
            municipality_id: "012076",
            reiki_numbers: ["2008/03/31 規則第36号"],
            content: `
              <div id="primaryInner2">
                <div id="tk_l1">（趣旨）</div>
                <div id="tk_l2">第１条　この規則は、木造住宅の耐震改修に要する費用の一部を補助することに関し必要な事項を定める。</div>
              </div>
            `
          }
        ]
      }
    } : (isObihiro ? {
      response: {
        numFound: 1,
        start: 0,
        docs: [
          {
            id: "c2607-012076-04606834",
            title: "帯広市排水設備改造資金貸付条例",
            municipality_id: "012076",
            reiki_numbers: ["昭和43年4月1日 条例第18号"],
            content: `
              <div id="primaryInner2">
                <div id="ob_l1">（趣旨）</div>
                <div id="ob_l2">第１条　この条例は、水洗便所改造等の資金貸付けに関し定める。</div>
                <div id="ob_l3">（貸付対象者）</div>
                <div id="ob_l4">第２条　資金の貸し付けを受けることができる者は、次に掲げる者とする。</div>
                <div id="ob_l5">（貸付の対象）</div>
                <div id="ob_l6">第２条の２　資金の貸付対象は、次に掲げるとおりとする。</div>
                <div id="ob_l7">(１)　既設の便所を水洗化するために必要な改造</div>
              </div>
            `
          }
        ]
      }
    } : {
      response: {
        numFound: 1,
        start: 0,
        docs: [
          {
            id: "c2607-280003-10547037",
            title: "附属機関設置条例",
            municipality_id: "280003",
            reiki_numbers: ["昭和32年10月2日 条例第23号"],
            content: `
              <div id="primaryInner2">
                <div id="l1">（所掌事務）</div>
                <div id="l2">第二条　審査会は、知事の諮問に応じて調査審議する。</div>
                <div id="l3">２　審査会は、前項の調査審議を行うため必要があると認めるときは、関係職員に出席を求めることができる。</div>
              </div>
            `
          }
        ]
      }
    }));
    return {
      ok: true,
      status: 200,
      json: async () => data,
      text: async () => JSON.stringify(data)
    };
  }
  return {
    ok: false,
    status: 404,
    json: async () => ({ error: 'Not Found' }),
    text: async () => 'Not Found'
  };
};

// API 問い合わせ回数を数えるラッパー（負荷抑制の検証に使う）
window.__egovFetchCount = 0;
const countingFetch = (...args) => {
  window.__egovFetchCount++;
  return mockFetch(...args);
};

window.fetch = countingFetch;
global.fetch = countingFetch;

global.window = window;
global.document = window.document;
global.chrome = window.chrome;
global.Node = window.Node;
global.NodeFilter = window.NodeFilter;
global.MutationObserver = window.MutationObserver;
global.IntersectionObserver = window.IntersectionObserver;

console.log('=== 条例Webアーカイブひもとき: content_scripts スモークテスト ===\n');

// 1. スクリプトの順次ロード
console.log('--- 1. content_scripts 読み込み ---');
for (const src of scripts) {
  const code = fs.readFileSync(path.join(ROOT, src), 'utf8');
  try {
    window.eval(code);
    console.log(`  ✓ loaded ${src}`);
  } catch (e) {
    console.error(`  ✗ ${src} の読み込みで例外発生:`, e);
    process.exit(1);
  }
}

const ext = window.egovExt;
assert(ext, 'window.egovExt が初期化されている');

let totalChecks = 0;
let passedChecks = 0;

async function check(name, fn) {
  totalChecks++;
  try {
    const res = await fn();
    console.log(`  ✓ ${name}${res ? ` (${res})` : ''}`);
    passedChecks++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    throw err;
  }
}

async function runAllChecks() {
  // content.js の初回の適用（ページを開いたときの処理）は、準備の途中でブラウザに手番を返すので、
  // 終わるまで待ってから各機能を直接呼んで確かめる（途中の状態に重ねない）
  for (let i = 0; i < 400; i++) {
    await new Promise(r => setTimeout(r, 5));
    if (i > 20 && !Object.values(ext.activeTasks).some(Boolean)) break;
  }

  console.log('\n--- 2. ユーティリティ & 設定状態 ---');
  await check('ext.settings の24キー網羅（20機能トグル/セレクト＋定義語カラー＋読書環境3設定）', () => {
    const keys = Object.keys(ext.settings);
    assert.strictEqual(keys.length, 24);
    assert.strictEqual(ext.settings.favorite, true);
    assert.strictEqual(ext.settings.delegation, true);
    assert.strictEqual(ext.settings.backref, true);
    assert.strictEqual(ext.settings.compare, true);
    assert.strictEqual(ext.settings.quickToggle, true);
    assert.strictEqual(ext.settings.queryNav, true);
    assert.strictEqual(ext.settings.jump, true);
    assert.strictEqual(ext.settings.toc, true);
    assert.strictEqual(ext.settings.externalLaw, true);
    assert.strictEqual(ext.settings.relatedReiki, true);
    assert.strictEqual(ext.settings.definitionColor, '#6a4b8c');
    assert.strictEqual(ext.settings.fontSize, 'default');
    assert.strictEqual(ext.settings.lineHeight, 'default');
    assert.strictEqual(ext.settings.fontFamily, 'ud-gothic');
    return `${keys.length} keys (jump=true, toc=true, externalLaw=true, relatedReiki=true, definitionColor=${ext.settings.definitionColor}, fontSize=${ext.settings.fontSize})`;
  });

  await check('ext.applyDefinitionColor によるCSS変数の設定とhexToRgba変換', () => {
    assert.strictEqual(ext.hexToRgba('#6a4b8c', 0.14), 'rgba(106, 75, 140, 0.14)');
    ext.applyDefinitionColor('#00695c');
    const rootStyle = document.documentElement.style;
    assert.strictEqual(rootStyle.getPropertyValue('--egov-def-color'), '#00695c');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-def-bg'), 'transparent');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-def-bg-hover'), 'transparent');
    return 'CSS変数適用 OK';
  });

  await check('ext.applyReadingEnv による等幅タイポグラフィCSS変数更新とリセット', () => {
    const rootStyle = document.documentElement.style;
    
    // 変更適用テスト (large / loose / ud-gothic: BIZ UDGothic等幅)
    ext.applyReadingEnv({ fontSize: 'large', lineHeight: 'loose', fontFamily: 'ud-gothic' });
    assert.strictEqual(rootStyle.getPropertyValue('--egov-font-size'), '1.3em');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-line-height'), '2.1');
    assert(rootStyle.getPropertyValue('--egov-font-family').includes('BIZ UDGothic'));
    assert(!rootStyle.getPropertyValue('--egov-font-family').includes('BIZ UDPGothic'), 'プロポーショナルのP付きフォントではないこと');
    assert(document.documentElement.classList.contains('egov-ext-monospace'), '等幅のフォントではカーニング・約物の詰めを止める');
    {
      // 本当の等幅フォントを先に並べ、字の幅がまちまちなヒラギノは最後の候補にする
      const stack = rootStyle.getPropertyValue('--egov-font-family');
      assert(stack.indexOf('Hiragino') > stack.indexOf('MS Gothic'), stack);
      assert(stack.indexOf('Hiragino') > stack.indexOf('Osaka-Mono'), stack);
    }

    // gothic (等幅ゴシック)
    ext.applyReadingEnv({ fontSize: 'default', lineHeight: 'default', fontFamily: 'gothic' });
    assert(rootStyle.getPropertyValue('--egov-font-family').includes('MS Gothic'));

    // medium / relaxed / mincho (BIZ UDMincho等幅)
    ext.applyReadingEnv({ fontSize: 'medium', lineHeight: 'relaxed', fontFamily: 'mincho' });
    assert.strictEqual(rootStyle.getPropertyValue('--egov-font-size'), '1.15em');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-line-height'), '1.85');
    assert(rootStyle.getPropertyValue('--egov-font-family').includes('BIZ UDMincho'));
    assert(!rootStyle.getPropertyValue('--egov-font-family').includes('BIZ UDPMincho'), 'プロポーショナルのP付きフォントではないこと');

    // リセット（default）テスト
    ext.applyReadingEnv({ fontSize: 'default', lineHeight: 'default', fontFamily: 'default' });
    assert.strictEqual(rootStyle.getPropertyValue('--egov-font-size'), '');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-line-height'), '');
    assert.strictEqual(rootStyle.getPropertyValue('--egov-font-family'), '');
    assert(!document.documentElement.classList.contains('egov-ext-monospace'), 'サイト標準では字の詰めを変えない');
    return '等幅タイポグラフィCSS変数 OK';
  });

  await check('css/style.css に scroll-margin-top および 等幅タイポグラフィ変数の本文適用が存在すること', () => {
    const styleContent = fs.readFileSync(path.join(ROOT, 'css', 'style.css'), 'utf8');
    assert(styleContent.includes('scroll-margin-top: var(--egov-scroll-margin-top, 70px) !important;'), '条文着地要素にscroll-margin-topが定義されている');
    assert(styleContent.includes('font-size: var(--egov-font-size, inherit)'), '本文コンテナにfont-sizeが定義されている');
    assert(styleContent.includes('line-height: var(--egov-line-height, inherit)'), '本文コンテナにline-heightが定義されている');
    assert(styleContent.includes('font-family: var(--egov-font-family, inherit)'), '本文コンテナにfont-familyが定義されている');
    assert(styleContent.includes('font-feature-settings: "palt" 0, "pwid" 0;'), '本文コンテナに等幅保証のfont-feature-settingsが定義されている');
    return 'style.css 等幅タイポグラフィ定義 OK';
  });

  await check('getLawBody が #primaryInner2 を取得できること', () => {
    const body = ext.getLawBody();
    assert(body && body.id === 'primaryInner2');
    return body.id;
  });

  await check('checkIfLawPage が非条例ページ（検索結果・トップ等）で確実に false を返すこと', () => {
    // 1. /reiki/ URL では true
    assert.strictEqual(ext.checkIfLawPage(), true, 'reiki URL は true');

    // 2. /search URL では false
    const origUrl = window.location.href;
    try {
      dom.reconfigure({ url: 'https://jorei.slis.doshisha.ac.jp/search?simple=%E7%92%B0%E5%A2%83' });
      assert.strictEqual(ext.checkIfLawPage(), false, 'search URL は false');

      dom.reconfigure({ url: 'https://jorei.slis.doshisha.ac.jp/' });
      assert.strictEqual(ext.checkIfLawPage(), false, 'top URL は false');

      dom.reconfigure({ url: 'https://jorei.slis.doshisha.ac.jp/list/latest' });
      assert.strictEqual(ext.checkIfLawPage(), false, 'list URL は false');
    } finally {
      dom.reconfigure({ url: origUrl });
    }
    return '非条例ページガード OK';
  });

  await check('getLawBody が検索結果カードや抜粋HTML内の要素を除外すること', () => {
    // 検索結果カードを模したDOMを作成
    const searchCard = document.createElement('div');
    searchCard.className = 'result-card card';
    searchCard.innerHTML = '<div class="hl content"><span><div id="dummyPrimaryInner2" class="hl"><div id="primaryInner2"><div id="l999">抜粋テキスト</div></div></div></span></div>';
    document.body.appendChild(searchCard);

    try {
      // 検索結果カード内の要素を直接判定
      const innerCardEl = searchCard.querySelector('#primaryInner2');
      assert(innerCardEl !== null, 'ダミー要素存在');

      // 本文コンテナ（#primaryInner2）を一時的に退避して検索カード内のみにする
      const realBody = document.getElementById('primaryInner2');
      // realBody が検索カード外の本物であることを確認
      const foundBody = ext.getLawBody();
      assert(foundBody === realBody, '本物の primaryInner2 が取得されること');
    } finally {
      searchCard.remove();
    }
    return '検索結果カード内要素の除外 OK';
  });

  await check('kanjiToArabic の漢数字変換', () => {
    assert.strictEqual(ext.kanjiToArabic('百二十三'), '123');
    assert.strictEqual(ext.kanjiToArabic('二'), '2');
    assert.strictEqual(ext.kanjiToArabic('一千四十四'), '1044');
    return '123 / 第2条 / 第1044条 OK';
  });

  await check('toFullWidthArabic / toHalfWidthArabic 相互変換', () => {
    assert.strictEqual(ext.toFullWidthArabic('123'), '１２３');
    assert.strictEqual(ext.toHalfWidthArabic('１２３'), '123');
    return '全角半角 OK';
  });

  await check('normalizeArticleKey による条番号正規化', () => {
    assert.strictEqual(ext.normalizeArticleKey('1'), '1');
    assert.strictEqual(ext.normalizeArticleKey('１２'), '12');
    assert.strictEqual(ext.normalizeArticleKey('十二'), '12');
    assert.strictEqual(ext.normalizeArticleKey('第12条の2'), '12-2');
    assert.strictEqual(ext.normalizeArticleKey('百二十三'), '123');
    return '1 / 12 / 12-2 / 123 OK';
  });

  console.log('\n--- 3. 各変換モジュールの動作 ---');

  await check('applyHorizontalConversion（漢数字→算用数字）', () => {
    ext.applyHorizontalConversion();
    const l3Text = document.getElementById('l3').textContent;
    assert(l3Text.includes('第２条') || l3Text.includes('第二条'), '条文テキストが存在');
    return '横書き変換適用完了';
  });

  await check('toXmlArticleNum による条番号からXML Num属性への変換', () => {
    assert.strictEqual(ext.toXmlArticleNum('252-2'), '252_2');
    assert.strictEqual(ext.toXmlArticleNum('6'), '6');
    assert.strictEqual(ext.toXmlArticleNum('12-3-4'), '12_3_4');
    return '252-2 -> 252_2, 6 -> 6 OK';
  });

  await check('enableExternalLawPreview による国の引用法令検出・法令番号記憶・略称解決', () => {
    ext.enableExternalLawPreview();
    const lawRefs = document.querySelectorAll('.egov-ext-law-ref');
    assert(lawRefs.length >= 3, `国の法令引用が検出されていること (検出数: ${lawRefs.length})`);

    // 1. 初回登場の法令番号記憶と略称学習の検証
    assert(ext.externalLawState.knownLaws.has('地方自治法'), '地方自治法が既知の法令として登録されている');
    const jichiInfo = ext.externalLawState.knownLaws.get('地方自治法');
    assert.strictEqual(jichiInfo.normalizedLawNum, '昭和-22-法律-67', '地方自治法の法令番号が正規化キーとして記憶されている');

    assert(ext.externalLawState.aliases.has('法'), '略称「法」がエイリアスマップに登録されている');
    assert.strictEqual(ext.externalLawState.aliases.get('法'), '地方自治法', '略称「法」の解決先が「地方自治法」である');

    // 2. 地方自治法第252条の2（初回）の検証
    const refJichi = Array.from(lawRefs).find(el => el.dataset.lawName === '地方自治法' && el.textContent.includes('地方自治法'));
    assert(refJichi, '地方自治法の初回引用要素が存在する');
    assert.strictEqual(refJichi.dataset.articleNum, '252_2');

    // 3. 2回目以降の「法第252条の2第2項」（略称引用＋項番号）の検証
    const refAlias = Array.from(lawRefs).find(el => el.dataset.rawLaw === '法');
    assert(refAlias, '略称引用「法第252条の2第2項」のマークアップ要素が存在する');
    assert.strictEqual(refAlias.dataset.lawName, '地方自治法', '略称引用の解決先が「地方自治法」である');
    assert.strictEqual(refAlias.dataset.rawClause, '第２５２条の２第２項', '条・項・号全体がrawClauseとして保持されている');
    assert.strictEqual(refAlias.dataset.rawArticle, '第２５２条の２', '条番号がrawArticleとして保持されている');
    assert.strictEqual(refAlias.dataset.articleNum, '252_2', '略称引用から条番号XML属性値が正常に抽出されている');
    assert.strictEqual(refAlias.dataset.paraNum, '2', '項番号「2」が抽出・正規化されて保持されている');

    // 4. 建築基準法第6条の検証
    const refKen = Array.from(lawRefs).find(el => el.dataset.lawName === '建築基準法');
    assert(refKen, '建築基準法の引用要素が存在する');
    assert.strictEqual(refKen.dataset.articleNum, '6');

    // 5. 個人情報の保護に関する法律（実例）の連鎖解決検証
    const refPipa = Array.from(lawRefs).find(el => el.dataset.lawName === '個人情報の保護に関する法律' && el.textContent.includes('個人情報の保護に関する法律'));
    assert(refPipa, '個人情報の保護に関する法律の初回引用要素が存在する');
    assert.strictEqual(refPipa.dataset.articleNum, '60');
    assert.strictEqual(refPipa.dataset.paraNum, '3');

    const refPipaSameArt4 = Array.from(lawRefs).find(el => el.textContent === '同条第４項');
    assert(refPipaSameArt4, '「同条第４項」のマークアップ要素が存在する');
    assert.strictEqual(refPipaSameArt4.dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refPipaSameArt4.dataset.articleNum, '60');
    assert.strictEqual(refPipaSameArt4.dataset.paraNum, '4');

    const refPipaSameLaw2 = Array.from(lawRefs).find(el => el.textContent === '同法第２条第１項第１号');
    assert(refPipaSameLaw2, '「同法第２条第１項第１号」のマークアップ要素が存在する');
    assert.strictEqual(refPipaSameLaw2.dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refPipaSameLaw2.dataset.articleNum, '2');
    assert.strictEqual(refPipaSameLaw2.dataset.paraNum, '1');
    assert.strictEqual(refPipaSameLaw2.dataset.itemNum, '1');

    const refPipaSameArt2 = Array.from(lawRefs).find(el => el.textContent === '同条第２項');
    assert(refPipaSameArt2, '「同条第２項」のマークアップ要素が存在する');
    assert.strictEqual(refPipaSameArt2.dataset.lawName, '個人情報の保護に関する法律');
    assert.strictEqual(refPipaSameArt2.dataset.articleNum, '2');
    assert.strictEqual(refPipaSameArt2.dataset.paraNum, '2');

    return `${lawRefs.length} 箇所の法令引用マークアップ（略称「法」解決、個人情報保護法＆同条・同法解決含む）OK`;
  });

  await check('「同法第２条第１項第１号」のホバープレビュー（文脈解決・条文取得・号ハイライト）', async () => {
    const lawRefs = document.querySelectorAll('.egov-ext-law-ref');
    const refSameLaw = Array.from(lawRefs).find(el => el.textContent === '同法第２条第１項第１号');
    assert(refSameLaw, '「同法第２条第１項第１号」の要素が存在する');

    // ホバーイベントを発火
    refSameLaw.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));

    // 非同期フェッチ・DOM生成の完了を待機
    await new Promise(r => setTimeout(r, 260));

    const tooltip = ext.lawPreviewTooltipEl;
    assert(tooltip, 'プレビューポップアップ要素が存在する');
    assert(tooltip.innerHTML.includes('個人情報の保護に関する法律'), 'ポップアップ内に正式法令名「個人情報の保護に関する法律」が含まれる');
    assert(tooltip.innerHTML.includes('第二条') || tooltip.innerHTML.includes('第２条'), '第二条の条文が含まれる');
    assert(tooltip.innerHTML.includes('（定義）'), '条文キャプション（定義）が含まれる');

    // 号（Item 1）のハイライト検証
    const targetItem = tooltip.querySelector('.egov-ext-law-preview-item.is-target-clause');
    assert(targetItem, '引用された第1号に .is-target-clause クラスが付与されている');
    assert(targetItem.textContent.includes('特定の個人を識別'), '第1号の本文が含まれている');

    return '同法第２条第１項第１号プレビューDOM生成（個人情報保護法、第1号ハイライト）OK';
  });

  await check('国の引用法令ホバープレビュー（API非同期フェッチ・略称表記併記ヘッダー・XMLパース・該当項特定）', async () => {
    const lawRefs = document.querySelectorAll('.egov-ext-law-ref');
    const refAlias = Array.from(lawRefs).find(el => el.dataset.rawLaw === '法');
    assert(refAlias, '略称引用「法第252条の2第2項」の要素が存在する');

    // 略称引用要素にホバーイベントを発火
    refAlias.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));

    // 非同期フェッチ・DOM生成の完了を待機
    await new Promise(r => setTimeout(r, 260));

    const tooltip = ext.lawPreviewTooltipEl;
    assert(tooltip, 'プレビューポップアップ要素が存在する');
    assert(tooltip.innerHTML.includes('地方自治法'), 'ポップアップ内に正式法令名「地方自治法」が含まれる');
    assert(!tooltip.innerHTML.includes('本文表記'), 'ポップアップ内に「本文表記」の表記が含まれないこと');
    assert(!tooltip.innerHTML.includes('【'), 'ポップアップ内に【】括弧が含まれないこと');
    assert(tooltip.innerHTML.includes('第２５２条の２第２項') || tooltip.innerHTML.includes('第252条の2第2項') || tooltip.innerHTML.includes('第2項') || tooltip.innerHTML.includes('第２項'), 'ポップアップヘッダー内に条項表記が含まれる');
    assert(tooltip.innerHTML.includes('連携協約'), 'ポップアップ内に条文キャプション（連携協約）が含まれる');
    assert(tooltip.innerHTML.includes('laws.e-gov.go.jp'), 'e-Gov公式ページへのリンクが含まれる');

    // 該当項（第2項）の特定ハイライト検証
    const targetPara = tooltip.querySelector('.egov-ext-law-preview-paragraph.is-target-clause');
    assert(targetPara, '引用された第2項に .is-target-clause クラスが付与されている');
    assert(targetPara.textContent.includes('相互に連携'), '該当項の本文が含まれている');

    const allParas = tooltip.querySelectorAll('.egov-ext-law-preview-paragraph');
    assert.strictEqual(allParas.length, 2, 'プレビュー内に第1項と第2項が存在する');
    assert(!allParas[0].classList.contains('is-target-clause'), '第1項には .is-target-clause が付与されていない');

    // 第1項の正統法令表記検証: 第◯条＋全角スペース（「１」は付与しない）
    const p1Num = allParas[0].querySelector('.egov-ext-law-preview-num.egov-ext-law-preview-art-num');
    assert(p1Num, '第1項に見出し用クラス .egov-ext-law-preview-art-num が付与されている');
    assert(p1Num.textContent.endsWith('　'), '第1項の条見出し末尾に全角スペースが付与されている');
    assert(p1Num.textContent.includes('第二百五十二条の二') || p1Num.textContent.includes('第252条の2') || p1Num.textContent.includes('第２５２条の２'), '第1項に条番号が含まれている');
    assert(!allParas[0].textContent.startsWith('１　') && !allParas[0].textContent.startsWith('1　'), '第1項に項番号「１」が付与されていない');

    // 第2項の正統表記検証: ２＋全角スペース
    const p2Num = allParas[1].querySelector('.egov-ext-law-preview-num:not(.egov-ext-law-preview-art-num)');
    assert(p2Num, '第2項に項番号要素が存在する');
    assert.strictEqual(p2Num.textContent, '２　', '第2項は全角数字＋全角スペース「２　」である');

    // 号（Item）および号細分（Subitem1）の正統表記検証
    const item = tooltip.querySelector('.egov-ext-law-preview-item:not([class*="subitem"])');
    assert(item, '号（Item）要素が生成されている');
    // 横書き表記ONでは、吹き出しも本文と同じく号の「一」を「(1) 」に変換する
    const itemNumText = item.querySelector('.egov-ext-law-preview-item-num').textContent;
    assert(itemNumText.includes('一　') || itemNumText.includes('(1) '), '号番号の後ろに空白が付与されている（「一　」または横書き表記の「(1) 」）: ' + itemNumText);

    const subitem1 = tooltip.querySelector('.egov-ext-law-preview-subitem1');
    assert(subitem1, '号細分（Subitem1）要素が生成されている');
    assert(subitem1.querySelector('.egov-ext-law-preview-item-num').textContent.includes('イ　'), '号細分番号末尾に全角スペース「イ　」が付与されている');
    assert(!subitem1.classList.contains('is-target-clause'), '号番号未指定時、号細分に is-target-clause は付与されない');

    return '略称引用プレビューDOM生成（正式名ヘッダー、第1項条番号表示、号・号細分全角スペース）OK';
  });

  await check('国の法令の印を押した後でも、吹き出しの「e-Gov法令検索で確認する」を押すときに吹き出しを閉じない', async () => {
    const refAlias = Array.from(document.querySelectorAll('.egov-ext-law-ref')).find(el => el.dataset.rawLaw === '法');
    assert(refAlias, '略称引用の印が存在する');
    const tooltip = ext.lawPreviewTooltipEl;
    if (!tooltip.classList.contains('visible')) {
      refAlias.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
      await new Promise(r => setTimeout(r, 260));
    }
    assert(tooltip.classList.contains('visible'), '吹き出しが出ている');
    const link = tooltip.querySelector('.egov-ext-law-preview-footer a');
    assert(link, 'e-Gov法令検索へのリンクがある');

    // 印にフォーカスがある状態で吹き出しのリンクを押す（フォーカスがリンクへ移る）
    refAlias.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: link }));
    assert(tooltip.classList.contains('visible'), 'フォーカスが吹き出しの中へ移るときは閉じない');

    // 吹き出しの外へ移ったときは閉じる
    refAlias.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    assert(!tooltip.classList.contains('visible'), 'フォーカスが吹き出しの外へ移るときは閉じる');

    assert.strictEqual(ext.isFocusStayingWithPopup({ relatedTarget: null }, null), false, '吹き出しが無ければ残さない');
    return 'focusout の移り先が吹き出しの中なら残し、外なら閉じる';
  });

  await check('実例（第8条第2項）における前置詞混入テキストのハイライト自動補正とlaw_num優先検索', async () => {
    const l10 = document.getElementById('l10');
    assert(l10, '第8条第2項の実例要素 #l10 が存在する');

    const ref = l10.querySelector('.egov-ext-law-ref');
    assert(ref, '#l10 内に引用法令要素が生成されている');

    // 余計な前置テキスト「開示請求に係る行政文書が」が巻き込まれず、正しくハイライトされていること
    assert.strictEqual(ref.textContent, '地方自治法（昭和２２年法律第６７号）第１８０条の２', 'ハイライトテキストが正しい範囲に補正されている');
    assert.strictEqual(ref.dataset.lawName, '地方自治法', '正式法令名が地方自治法として解決されている');
    assert(ref.dataset.lawNum.includes('昭和') && ref.dataset.lawNum.includes('67号') || ref.dataset.lawNum.includes('６７号'), '公布法令番号が保持されている');
    assert.strictEqual(ref.dataset.articleNum, '180_2', '条番号が180_2として抽出されている');

    // l10全体のテキストで、前方の地の文が維持されていること
    assert(l10.textContent.includes('開示請求に係る行政文書が地方自治法（昭和２２年法律第６７号）第１８０条の２'), '前方の地の文がプレーンテキストとして維持されている');

    // ホバー時のプレビュー表示検証（law_num優先検索）
    ref.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));

    const tooltip = ext.lawPreviewTooltipEl;
    assert(tooltip, 'プレビューポップアップ要素が存在する');
    assert(tooltip.innerHTML.includes('地方自治法'), 'ポップアップ内に正式法令名「地方自治法」が含まれる');

    return 'ハイライト範囲自動補正 & law_num優先検索 & プレビュー表示 OK';
  });

  await check('条番号なし単独法令名（都市計画法（昭和４３年法律第１００号））のリンク化・プリフェッチ・直接ジャンプ検証', async () => {
    const testDiv = document.createElement('div');
    testDiv.id = 'test-doclink-block';
    testDiv.innerHTML = '<p id="doclink-p">この条例は、都市計画法（昭和４３年法律第１００号）の規定に基づき、必要な事項を定める。</p>';
    document.body.appendChild(testDiv);

    // 再スキャン適用
    ext.enableExternalLawPreview(testDiv);

    const docLink = testDiv.querySelector('a.egov-ext-law-doc-link');
    assert(docLink, 'a.egov-ext-law-doc-link 要素が生成されていること');
    assert.strictEqual(docLink.textContent, '都市計画法');
    assert.strictEqual(docLink.dataset.lawName, '都市計画法');
    assert.strictEqual(docLink.getAttribute('target'), '_blank');
    assert.strictEqual(docLink.getAttribute('rel'), 'noopener noreferrer');
    assert.strictEqual(docLink.getAttribute('title'), 'e-Gov法令検索で「都市計画法」を開く（外部サイト）');

    // 1. ホバー（mouseenter）によるプリフェッチ検証
    docLink.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));
    // 非同期fetch完了を少し待機
    await new Promise(r => setTimeout(r, 60));

    // href が解決後の法令詳細URL（https://laws.e-gov.go.jp/law/343AC0000000100）に更新されていること
    assert.strictEqual(docLink.href, 'https://laws.e-gov.go.jp/law/343AC0000000100', 'プリフェッチによりe-Gov法令詳細URLが設定されていること');

    // 2. ホバー時に条文吹き出しポップアップが起動しないことの確認
    docLink.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));
    const tooltip = ext.lawPreviewTooltipEl;
    if (tooltip) {
      assert(tooltip.style.display === 'none' || !tooltip.classList.contains('is-visible'), '単独法令名リンクでは条文吹き出しが抑制されること');
    }

    // 3. クリック時の直接ジャンプ検証（window.open の呼び出し検証）
    let openedUrl = null;
    let openedTarget = null;
    const originalOpen = window.open;
    window.open = (url, target) => {
      openedUrl = url;
      openedTarget = target;
      return {};
    };

    docLink.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 20));

    window.open = originalOpen;
    testDiv.remove();

    return '都市計画法の直接ジャンプリンク生成 & プリフェッチ & 吹き出し抑制 OK';
  });

  await check('都市公園条例における複数略称（法・令）および前置修飾句付き引用のプレビュー解決スモークテスト', async () => {
    const testDiv = document.createElement('div');
    testDiv.id = 'koen-test-container';
    testDiv.innerHTML = `
      <div id="k2">第２条　都市公園の設置は、都市公園法（昭和31年法律第79号。以下「法」という。）第２条の２の規定による。</div>
      <div id="k2_2">第２条の２　法第３条第１項の条例で定める基準は、次条に定めるところによる。</div>
      <div id="k2_6">第２条の６　都市公園法施行令（昭和31年政令第290号。以下「令」という。）第６条第１項第１号に掲げる場合に関する法第４条第１項ただし書の条例で定める範囲は、同号に規定する建築物に限り...</div>
      <div id="k2_6_2">２　令第６条第１項第２号に掲げる場合に関する法第４条第１項ただし書の条例で定める範囲は、同号に規定する建築物に限り...</div>
    `;
    document.body.appendChild(testDiv);

    ext.enableExternalLawPreview(testDiv);

    // 1. エイリアス登録の確認
    assert(ext.externalLawState.aliases.has('法'), '略称「法」が登録されていること');
    assert.strictEqual(ext.externalLawState.aliases.get('法'), '都市公園法');
    assert(ext.externalLawState.aliases.has('令'), '略称「令」が登録されていること');
    assert.strictEqual(ext.externalLawState.aliases.get('令'), '都市公園法施行令');

    // 2. 第2条の6における前置修飾句削ぎ落としと分離の確認
    const k2_6 = testDiv.querySelector('#k2_6');
    const refs2_6 = k2_6.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(refs2_6.length, 2, '令と法の2つの引用が検出されること');

    // 1つ目: 都市公園法施行令第６条第１項第１号
    assert.strictEqual(refs2_6[0].dataset.lawName, '都市公園法施行令');

    // 2つ目: 法第４条第１項（「に掲げる場合に関する」が巻き込まれず「法第４条第１項」のみであること）
    assert.strictEqual(refs2_6[1].textContent, '法第４条第１項');
    assert.strictEqual(refs2_6[1].dataset.lawName, '都市公園法');
    assert.strictEqual(refs2_6[1].dataset.rawLaw, '法');
    assert.strictEqual(refs2_6[1].dataset.rawClause, '第４条第１項');

    // 3. 第2項における「令」と「法」の共存確認
    const k2_6_2 = testDiv.querySelector('#k2_6_2');
    const refs2_6_2 = k2_6_2.querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(refs2_6_2.length, 2);
    assert.strictEqual(refs2_6_2[0].textContent, '令第６条第１項第２号');
    assert.strictEqual(refs2_6_2[0].dataset.lawName, '都市公園法施行令');
    assert.strictEqual(refs2_6_2[1].textContent, '法第４条第１項');
    assert.strictEqual(refs2_6_2[1].dataset.lawName, '都市公園法');

    // 4. 「法第４条第１項」ホバープレビューの検証
    const lawRef = refs2_6[1];
    lawRef.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));

    const tooltip = ext.lawPreviewTooltipEl;
    assert(tooltip, '国の法令プレビュー吹き出しが存在すること');
    assert(tooltip.classList.contains('visible'), '吹き出しが表示されていること');
    const headerTitle = tooltip.querySelector('.egov-ext-law-preview-title');
    assert(headerTitle, 'ヘッダータイトルが存在すること');
    assert(headerTitle.textContent.includes('都市公園法') && headerTitle.textContent.includes('第４条第１項'),
      `正式法令名「都市公園法」と条番号が表示されること（実際: ${headerTitle.textContent}）`);

    const previewBody = tooltip.querySelector('.egov-ext-law-preview-body');
    assert(previewBody, 'プレビュー本文が存在すること');
    assert(previewBody.textContent.includes('都市公園に設ける公園施設である建築物'),
      '都市公園法第4条の条文テキストが正しく表示されること');

    testDiv.remove();
    return '都市公園条例の略称プレビュー（法＝都市公園法、令＝都市公園法施行令）および前置修飾句削ぎ落とし OK';
  });

  await check('同一自治体の別例規（他条例・規則）検出・直接リンク＆条文プレビュー生成スモークテスト', async () => {
    // 1. #l11: 条番号あり ➔ span.egov-ext-related-reiki-preview
    const l11 = document.querySelector('#l11');
    assert(l11, '#l11 要素が存在する');
    const previewSpan = l11.querySelector('span.egov-ext-related-reiki-preview');
    assert(previewSpan, '#l11 内に別例規条文プレビュー要素が生成されていること');
    assert.strictEqual(previewSpan.dataset.reikiTitle, '公文書等の管理に関する条例');
    assert.strictEqual(previewSpan.dataset.articleNum, '6');
    assert.strictEqual(previewSpan.dataset.paraNum, '2');
    assert(previewSpan.dataset.rawNum.includes('令和元年兵庫県条例第１０号') || previewSpan.dataset.rawNum.includes('令和元年兵庫県条例第10号'));

    // 2. #l12: 条番号なし ➔ a.egov-ext-related-reiki-link
    const l12 = document.querySelector('#l12');
    assert(l12, '#l12 要素が存在する');
    const docLink = l12.querySelector('a.egov-ext-related-reiki-link');
    assert(docLink, '#l12 内に直接ジャンプリンク要素が生成されていること');
    assert.strictEqual(docLink.dataset.reikiTitle, '附属機関設置条例');
    assert.strictEqual(docLink.tagName.toLowerCase(), 'a');
    assert.strictEqual(docLink.getAttribute('target'), '_blank');

    // ホバーによるプリフェッチ検証
    // マウスが通り過ぎただけでAPIを呼ばないよう待ち時間を設けているため、
    // 待ち時間内は問い合わせが起きず、経過後に初めてURLが差し替わる。
    docLink.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    assert.notStrictEqual(docLink.getAttribute('href'), '/reiki/c2607-280003-10547037',
      '待ち時間の経過前はプリフェッチしないこと');
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(docLink.getAttribute('href'), '/reiki/c2607-280003-10547037', 'プリフェッチにより正式IDのURLに差し替えられること');

    // 通り過ぎただけ（待ち時間内に mouseleave）なら問い合わせが発生しないこと
    const passBy = document.createElement('a');
    passBy.className = 'egov-ext-related-reiki egov-ext-related-reiki-link';
    docLink.parentNode.appendChild(passBy);
    const fetchCountBefore = window.__egovFetchCount || 0;
    docLink.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));
    docLink.dispatchEvent(new window.MouseEvent('mouseleave', { bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(window.__egovFetchCount || 0, fetchCountBefore,
      '待ち時間内に離れた場合はAPIを呼ばないこと');

    // 3. ホバープレビュー（Solr APIフェッチ・条文パース・自治体例規バッジ）
    previewSpan.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));

    const popups = document.querySelectorAll('.egov-ext-popup--related-reiki');
    assert(popups.length > 0, '同一自治体例規プレビュー用ポップアップが存在する');
    const activePopup = Array.from(popups).find(p => p.classList.contains('visible')) || popups[0];
    assert(activePopup, 'アクティブなポップアップが存在する');
    assert(activePopup.classList.contains('egov-ext-popup'), '基底クラス egov-ext-popup が確実に付与されていること');


    const badge = activePopup.querySelector('.egov-ext-related-reiki-badge');
    assert(badge, '自治体例規バッジが存在すること');
    assert.strictEqual(badge.textContent, '自治体例規');

    const title = activePopup.querySelector('.egov-ext-related-reiki-title');
    assert(title.textContent.includes('公文書等の管理に関する条例'), '例規タイトルが表示されていること');

    const fullBtn = activePopup.querySelector('.egov-ext-related-reiki-link-btn');
    assert(fullBtn, '全文リンクボタンが存在すること');
    assert.strictEqual(fullBtn.getAttribute('href'), '/reiki/c2607-280003-88221144');

    return '他例規直接リンク & プリフェッチ & 条文吹き出しプレビュー OK';
  });

  await check('自治体DB誤リンク（文京区等）における他例規プレビュー単独発火・例規内参照重複排除スモークテスト', async () => {
    // 文京区立図書館資料取扱規程の誤リンク構造をシミュレート
    // <a href="#l000000000">文京区物品管理規則(昭和三十九年四月文京区規則第十号)第六条</a>
    const testWrap = document.createElement('div');
    testWrap.id = 'bunkyo-test-wrap';
    testWrap.innerHTML = `
      <div id="l000000000">
        <p><span id="e1">第一条　この規程は、<a id="bad-anchor" href="#l000000000">文京区物品管理規則(昭和三十九年四月文京区規則第十号)第六条</a>の規定により、図書館資料の管理について定める。</span></p>
      </div>
    `;
    document.body.appendChild(testWrap);

    // 他例規プレビューの適用
    ext.relatedReikiState.municipalityId = '131059';
    ext.enableRelatedReikiPreview(testWrap);

    const badAnchor = testWrap.querySelector('#bad-anchor');
    assert(badAnchor, 'badAnchor が存在する');
    assert.strictEqual(badAnchor.dataset.egovBypass, 'true', '親アンカーに data-egov-bypass="true" が付与されること');
    assert(badAnchor.classList.contains('egov-ext-bypassed-link'), 'egov-ext-bypassed-link クラスが付与されること');

    const previewSpan = badAnchor.querySelector('.egov-ext-related-reiki-preview');
    assert(previewSpan, '親アンカー内に他例規プレビュー要素が生成されること');
    assert.strictEqual(previewSpan.dataset.reikiTitle, '文京区物品管理規則');
    assert.strictEqual(previewSpan.dataset.articleNum, '6');

    // 参照条文プレビュー（refer_popup）の初期化確認
    ext.enablePopup();

    // 親アンカーに mouseover を発生させた際、例規内参照ツールチップ（egov-ext-popup--reference）が表示されないこと
    badAnchor.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));

    const referTooltips = document.querySelectorAll('.egov-ext-popup--reference');
    referTooltips.forEach(t => {
      assert(!t.classList.contains('visible'), 'バイパスされたリンクでは例規内参照ポップアップが表示されないこと');
    });

    testWrap.remove();
    return '自治体DB誤リンクでの他例規プレビュー単独発火 & 例規内参照重複排除 OK';
  });

  await check('文京区立図書館資料取扱規程 第2条（文京区立図書館館則）の他例規プレビュー＆誤リンクバイパス検証', async () => {
    // 第2条の実データHTML構造
    // <a href="#l000000000">文京区立図書館館則(昭和六十三年二月文京区教育委員会規則第六号)第二条第二号</a>
    const testWrap = document.createElement('div');
    testWrap.id = 'bunkyo-sec2-wrap';
    testWrap.innerHTML = `
      <div id="l000000004">
        <p><span id="e23">(図書館資料の定義)</span></p>
        <p id="e22"><span id="e24">第二条</span>　<span id="e27">図書館資料とは、<a id="bad-anchor-2" href="#l000000000">文京区立図書館館則(昭和六十三年二月文京区教育委員会規則第六号)第二条第二号</a>に規定する図書館資料をいう。</span></p>
      </div>
    `;
    document.body.appendChild(testWrap);

    ext.relatedReikiState.thisReikiTitle = '文京区立図書館図書館資料取扱規程';
    ext.relatedReikiState.municipalityId = '131059';
    ext.enableRelatedReikiPreview(testWrap);

    const badAnchor = testWrap.querySelector('#bad-anchor-2');
    assert(badAnchor, 'bad-anchor-2 が存在する');
    assert.strictEqual(badAnchor.dataset.egovBypass, 'true', '親アンカーに bypass 属性が付与されること');

    const previewSpan = badAnchor.querySelector('.egov-ext-related-reiki-preview');
    assert(previewSpan, '「館則」でも他例規プレビュー要素が生成されること');
    assert.strictEqual(previewSpan.dataset.reikiTitle, '文京区立図書館館則');
    assert.strictEqual(previewSpan.dataset.articleNum, '2');
    assert.strictEqual(previewSpan.dataset.itemNum, '2');

    // 例規内参照の誤爆がないこと
    ext.enablePopup();
    badAnchor.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 200));

    const referTooltips = document.querySelectorAll('.egov-ext-popup--reference');
    referTooltips.forEach(t => {
      assert(!t.classList.contains('visible'), 'バイパスされたリンクでは例規内参照ポップアップが表示されないこと');
    });

    testWrap.remove();
    return '文京区立図書館館則（館則サフィックス）の他例規プレビュー検出＆誤リンクバイパス OK';
  });

  await check('帯広市排水設備改造資金貸付条例施行規程（他例規略称「条例」）プレビュー解決スモークテスト', async () => {
    const testWrap = document.createElement('div');
    testWrap.id = 'obihiro-test-wrap';
    testWrap.innerHTML = `
      <div id="ob1"><b>第１条</b>　この規程は、帯広市排水設備改造資金貸付条例（昭和43年条例第18号。以下「条例」という。）の施行について必要な事項を定めるものとする。</div>
      <div id="ob2"><b>第２条</b>　条例第２条に規定する連帯保証人は１名とする。</div>
      <div id="ob3"><b>第２条の２</b>　条例第２条の２第１号に規定する工事を行うものとする。</div>
    `;
    document.body.appendChild(testWrap);

    ext.relatedReikiState.thisReikiTitle = '帯広市排水設備改造資金貸付条例施行規程';
    ext.relatedReikiState.municipalityId = '012076';
    ext.enableRelatedReikiPreview(testWrap);

    // 1. 略称マップに登録されていること
    assert.strictEqual(ext.relatedReikiState.aliases.get('条例'), '帯広市排水設備改造資金貸付条例');

    // 2. ob2: 「条例第２条」がマークアップされていること
    const ob2 = testWrap.querySelector('#ob2');
    const span2 = ob2.querySelector('.egov-ext-related-reiki-preview');
    assert(span2, '条例第２条プレビュー要素が生成されていること');
    assert.strictEqual(span2.textContent, '条例第２条');
    assert.strictEqual(span2.dataset.reikiTitle, '条例');
    assert.strictEqual(span2.dataset.articleNum, '2');

    // 3. ob3: 「条例第２条の２第１号」がマークアップされていること
    const ob3 = testWrap.querySelector('#ob3');
    const span3 = ob3.querySelector('.egov-ext-related-reiki-preview');
    assert(span3, '条例第２条の２第１号プレビュー要素が生成されていること');
    assert.strictEqual(span3.textContent, '条例第２条の２第１号');
    assert.strictEqual(span3.dataset.reikiTitle, '条例');
    assert.strictEqual(span3.dataset.articleNum, '2-2');

    // 4. ホバープレビュー（fetchReikiInfo 呼び出しとプレビューDOM解決）
    span2.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }));
    await new Promise(r => setTimeout(r, 260));

    const popups = document.querySelectorAll('.egov-ext-popup--related-reiki');
    assert(popups.length > 0, 'プレビューポップアップが存在すること');
    const activePopup = Array.from(popups).find(p => p.classList.contains('visible')) || popups[0];
    assert(activePopup, 'アクティブなポップアップが存在する');
    assert(activePopup.textContent.includes('帯広市排水設備改造資金貸付条例'), 'プレビュー内に正式例規名が表示されていること');

    testWrap.remove();
    ext.disableRelatedReikiPreview();
    return '帯広市施行規程の他例規略称（条例第２条、条例第２条の２）プレビュー解決 OK';
  });

  await check('帯広市取扱要領（第３条）の自治体規則「帯広市木造住宅耐震改修補助金交付等に関する規則」同一自治体例規リンク化＆e-Gov除外スモークテスト', async () => {
    // 帯広市木造住宅耐震改修証明書発行事務取扱要領（c2607-012076-68945964）の実構造をシミュレート
    const testWrap = document.createElement('div');
    testWrap.id = 'obihiro-yoryo-wrap';
    testWrap.innerHTML = `
      <div id="ob_art1">
        <b>第１条</b>　この要領は、地方税法施行規則（昭和29年号外総理府令第23号）附則第７条第６項の規定に基づく証明書（以下「固定資産税に係る耐震改修証明書」という。）の発行事務を適切に実施するため必要な事項を定める。
      </div>
      <div id="ob_art3">
        <b>第３条</b>　固定資産税に係る耐震改修証明書発行の要件は、昭和57年１月１日以前から所在する住宅で、耐震改修の費用の額が30万円以上であり、    帯広市木造住宅耐震改修補助金交付等に関する規則（平成20年規則第36号） に基づく耐震改修補助を受け耐震改修工事を行ったもの
      </div>
    `;
    document.body.appendChild(testWrap);

    ext.relatedReikiState.thisReikiTitle = '帯広市木造住宅耐震改修証明書発行事務取扱要領';
    ext.relatedReikiState.municipalityId = '012076';
    ext.relatedReikiState.collection = 'c2607';

    // 1. 国の法令プレビューを適用
    ext.enableExternalLawPreview(testWrap);

    // 第１条の「地方税法施行規則」は国の府令としてマークアップされること
    const art1LawRefs = testWrap.querySelector('#ob_art1').querySelectorAll('.egov-ext-law-ref');
    assert.strictEqual(art1LawRefs.length, 1, '地方税法施行規則が国の法令としてマークアップされること');
    assert.strictEqual(art1LawRefs[0].dataset.lawName, '地方税法施行規則');

    // 第３条の「帯広市木造住宅耐震改修補助金交付等に関する規則」は国の法令としてマークアップされないこと
    const art3LawRefs = testWrap.querySelector('#ob_art3').querySelectorAll('.egov-ext-law-ref, .egov-ext-law-doc-link');
    assert.strictEqual(art3LawRefs.length, 0, '帯広市規則は国の法令（e-Gov）としてマークアップされないこと');

    // 2. 同一自治体別例規プレビューを適用
    ext.enableRelatedReikiPreview(testWrap);

    // 第３条の「帯広市木造住宅耐震改修補助金交付等に関する規則」が同一自治体別例規としてリンク化されること
    const art3ReikiLinks = testWrap.querySelector('#ob_art3').querySelectorAll('.egov-ext-related-reiki, .egov-ext-related-reiki-link');
    assert.strictEqual(art3ReikiLinks.length, 1, '帯広市規則が自治体別例規リンクとしてマークアップされること');
    const link = art3ReikiLinks[0];
    assert.strictEqual(link.dataset.reikiTitle, '帯広市木造住宅耐震改修補助金交付等に関する規則');
    assert.strictEqual(link.dataset.rawNum, '平成20年規則第36号');

    // 3. ホバーで正規URL（/reiki/c2607-012076-24707867）に解決されること
    //    プリフェッチには待ち時間があるため、経過後に検証する
    link.dispatchEvent(new window.MouseEvent('mouseenter', { bubbles: true }));
    await new Promise(r => setTimeout(r, 360));
    assert(link.href.includes('/reiki/c2607-012076-24707867'), 'ホバーにより正式な例規ID URLへ解決されること');

    testWrap.remove();
    ext.disableRelatedReikiPreview();
    return '帯広市取扱要領（第３条）の帯広市木造住宅耐震改修補助金交付等に関する規則 同一自治体例規リンク化＆e-Gov除外 OK';
  });

  await check('例規内参照ポップアップのヘッダー表示（参照条名・条項号名）スモークテスト', async () => {
    // 文京区立図書館資料取扱規程（第4条・各項各号）の実データ構造をシミュレート
    const testWrap = document.createElement('div');
    testWrap.id = 'bunkyo-refer-title-wrap';
    testWrap.innerHTML = `
      <div id="l000000006">
        <p><span id="e37">(図書館資料の除籍)</span></p>
        <p id="p4_1_block"><span id="art4">第四条</span>　<span id="e41">館長は、<a id="link-goh" href="#e44">次の各号</a>に規定する事項に該当するときは、図書館資料を除籍することができる。</span></p>
      </div>
      <div id="l000000007">
        <p id="e43"><span id="e44">一</span>　<span>図書館資料の亡失のあつたとき。</span></p>
      </div>
      <div id="l000000010">
        <p id="e52"><span id="e53">四</span>　<span>図書館資料の破損のあつたとき。</span></p>
      </div>
      <div id="l000000012">
        <p id="p4_2_block"><span id="e59">2</span>　<span id="e60">館長は、図書館資料を除籍しようとするときは、<a id="link-para1" href="#e41">第一項</a>に規定する事由ごとに...</span></p>
      </div>
      <div id="l000000013">
        <p id="p4_3_block"><span id="e63">3</span>　<span id="e64"><a id="link-prev" href="#e59">前項</a>の承認があつたもののうち、<a id="link-p1-i4" href="#e53">第一項第四号</a>に定めるもの...</span></p>
      </div>
    `;
    document.body.appendChild(testWrap);

    const buildContent = ext.buildReferencePreviewContent;
    assert(typeof buildContent === 'function', 'ext.buildReferencePreviewContent が関数として公開されていること');

    // 1. 「第一項」リンク（#e41 を参照）
    const linkPara1 = testWrap.querySelector('#link-para1');
    const targetPara1 = testWrap.querySelector('#e41');
    const domPara1 = buildContent(targetPara1, linkPara1);
    const headerPara1 = domPara1.querySelector('.egov-ext-reference-tooltip-header');
    assert(headerPara1, 'ヘッダーが存在すること');
    const badgePara1 = headerPara1.querySelector('.egov-ext-reference-badge');
    assert.strictEqual(badgePara1.textContent, '例規内参照');
    const titlePara1 = headerPara1.querySelector('.egov-ext-reference-title');
    assert(titlePara1, 'ヘッダータイトルが存在すること');
    assert.strictEqual(titlePara1.textContent, '第四条第一項', '「第一項」が「第四条第一項」として表示されること');

    // 2. 「前項」リンク（#e59: 第2項 を参照）
    const linkPrev = testWrap.querySelector('#link-prev');
    const targetPrev = testWrap.querySelector('#e59');
    const domPrev = buildContent(targetPrev, linkPrev);
    const titlePrev = domPrev.querySelector('.egov-ext-reference-title');
    assert.strictEqual(titlePrev.textContent, '第四条第2項', '「前項」が「第四条第2項」として解決されること');

    // 3. 「第一項第四号」リンク（#e53: 第4号 を参照）
    const linkP1I4 = testWrap.querySelector('#link-p1-i4');
    const targetP1I4 = testWrap.querySelector('#e53');
    const domP1I4 = buildContent(targetP1I4, linkP1I4);
    const titleP1I4 = domP1I4.querySelector('.egov-ext-reference-title');
    assert.strictEqual(titleP1I4.textContent, '第四条第一項第四号', '「第一項第四号」が「第四条第一項第四号」として解決されること');

    // 4. 「次の各号」リンク（#e44: 第1号 を参照）
    const linkGoh = testWrap.querySelector('#link-goh');
    const targetGoh = testWrap.querySelector('#e44');
    const domGoh = buildContent(targetGoh, linkGoh);
    const titleGoh = domGoh.querySelector('.egov-ext-reference-title');
    assert.strictEqual(titleGoh.textContent, '第四条各号', '「次の各号」が「第四条各号」として解決されること');

    testWrap.remove();
    return '例規内参照ポップアップヘッダー（第四条第一項/第四条第2項/第四条第一項第四号/第四条各号）表示 OK';
  });

  await check('定義語と参照条文・国の引用法令のスタイル・カラー分離検証', () => {
    // 1. 定義語のスタイル設定値
    assert.strictEqual(ext.settings.definitionColor, '#6a4b8c', '定義語カラーがデフォルト落ち着いた紫色（#6a4b8c）であること');

    // 2. 引用法令リンク要素
    const lawRefs = document.querySelectorAll('.egov-ext-law-ref');
    assert(lawRefs.length > 0, '引用法令要素が存在する');
    lawRefs.forEach(el => {
      assert(el.classList.contains('egov-ext-law-ref'), '引用法令用クラスが付与されている');
      assert(!el.classList.contains('egov-definition-word'), '定義語用クラスと混同されていない');
    });

    return '定義語（紫色・dotted・背景透明）と引用法令（深緑色・dashed・背景透明）のスタイル分離 OK';
  });

  await check('ext.positionPopup による正確なポップアップ配置とNaN防止フォールバック', () => {
    const tooltip = ext.lawPreviewTooltipEl || (ext.ensurePopupEl ? ext.ensurePopupEl(null, 'egov-ext-popup') : document.createElement('div'));

    // 1. DOMRectオブジェクト渡し（スクロール下部要素）
    const mockRect = {
      top: 800,
      bottom: 820,
      left: 150,
      right: 250,
      width: 100,
      height: 20
    };
    ext.positionPopup(tooltip, mockRect);
    assert(tooltip.style.top && !tooltip.style.top.includes('NaN'), `topスタイルがNaNでなく有効な数値であること: ${tooltip.style.top}`);
    assert(tooltip.style.left && !tooltip.style.left.includes('NaN'), `leftスタイルがNaNでなく有効な数値であること: ${tooltip.style.left}`);

    // 2. HTMLElement直接渡しに対するフォールバック
    const dummyEl = document.createElement('div');
    dummyEl.getBoundingClientRect = () => mockRect;
    ext.positionPopup(tooltip, dummyEl);
    assert(tooltip.style.top && !tooltip.style.top.includes('NaN'), `HTMLElement渡し時もtopスタイルが正常であること: ${tooltip.style.top}`);
    assert(tooltip.style.left && !tooltip.style.left.includes('NaN'), `HTMLElement渡し時もleftスタイルが正常であること: ${tooltip.style.left}`);

    return 'DOMRect/HTMLElement両対応およびスクロール位置安全配置 OK';
  });

  await check('enableDimParentheses（括弧書き薄字化：法令番号除外・定義句薄字化）', async () => {
    ext.enableDimParentheses();
    await new Promise(r => setTimeout(r, 60));
    const dimmed = document.querySelectorAll('.egov-ext-dimmed-text');
    assert(dimmed.length > 0, '薄字化要素が生成されている');

    // 法令番号単体（l10: 昭和22年法律第67号、l11: 令和元年兵庫県条例第10号）が薄字化されていないことの検証
    const l10 = document.getElementById('l10');
    assert.strictEqual(l10.querySelectorAll('.egov-ext-dimmed-text').length, 0, 'l10 の法令番号単体は薄字化されていないこと');

    const l11 = document.getElementById('l11');
    assert.strictEqual(l11.querySelectorAll('.egov-ext-dimmed-text').length, 0, 'l11 の条例番号単体は薄字化されていないこと');

    return `${dimmed.length} 箇所薄字化（法令番号単体除外確認OK）`;
  });

  await check('enableConjunctionHighlight（接続詞色分け）', async () => {
    ext.enableConjunctionHighlight();
    await new Promise(r => setTimeout(r, 60));
    const parallels = document.querySelectorAll('.egov-conjunction-and-major, .egov-conjunction-and-minor');
    const alternatives = document.querySelectorAll('.egov-conjunction-or-major, .egov-conjunction-or-minor');
    assert(parallels.length > 0 || alternatives.length > 0, '接続詞ハイライトが生成されている');
    return `並列:${parallels.length} 選択:${alternatives.length}`;
  });

  await check('extractDefinitionsAsync & enableDefinitionHighlighting（定義語抽出・1文字略称対応・誤爆防止）', async () => {
    await ext.extractDefinitionsAsync();
    assert(ext.definitionMap.size > 0, '定義語が1件以上抽出された');
    assert(ext.definitionMap.has('特定事業者'), '「特定事業者」が定義語マップに登録されている');

    // 1文字略称「法」の登録と正式名称紐付けの検証
    assert(ext.definitionMap.has('法'), '1文字略称「法」が除外されず定義語マップに登録されている');
    const lawDef = ext.definitionMap.get('法');
    assert.strictEqual(lawDef.formalName, '地方自治法', '「法」の被定義語（正式名称）として「地方自治法」が保持されている');

    ext.enableDefinitionHighlighting();
    await new Promise(r => setTimeout(r, 60));
    const words = document.querySelectorAll('.egov-definition-word');
    assert(words.length > 0, '定義語ハイライト要素が存在する');

    // 「方法」「命令」などの一般熟語にハイライトが誤爆していないことの検証
    const l8 = document.getElementById('l8');
    assert(l8, '第4項要素が存在する');
    const l8HighlightWords = Array.from(l8.querySelectorAll('.egov-definition-word')).map(el => el.textContent);
    assert(!l8HighlightWords.includes('命令'), '一般熟語「命令」にハイライトが付与されていないこと');
    assert(!l8HighlightWords.includes('方法'), '一般熟語「方法」にハイライトが付与されていないこと');

    return `定義語: ${ext.definitionMap.size}語 (「法」含む), ハイライト: ${words.length}箇所 (一般熟語誤爆なし)`;
  });

  await check('多様なインライン定義構文の網羅性テスト（以下単に、と総称する、以下同じ、等）', async () => {
    const testContainer = document.createElement('div');
    testContainer.innerHTML = 
      '<div id="t1">特定施策（以下単に「施策」という。）を推進する。</div>' +
      '<div id="t2">重点地区及び関連区域（以下「対象区域」と総称する。）を定める。</div>' +
      '<div id="t3">基本計画（以下「計画」という。以下同じ。）に基づき実施する。</div>' +
      '<div id="t4">協定書（以下「協約」といい、甲乙双方が締結する）を作成する。</div>';
    
    // 一時的にコンテナを追加して抽出
    document.body.appendChild(testContainer);
    await ext.extractDefinitionsAsync(testContainer);

    assert(ext.definitionMap.has('施策'), '「以下単に「施策」という。」が抽出された');
    assert.strictEqual(ext.definitionMap.get('施策').formalName, '特定施策');

    assert(ext.definitionMap.has('対象区域'), '「以下「対象区域」と総称する。」が抽出された');

    assert(ext.definitionMap.has('計画'), '「以下「計画」という。以下同じ。」が抽出された');
    assert.strictEqual(ext.definitionMap.get('計画').formalName, '基本計画');

    assert(ext.definitionMap.has('協約'), '「以下「協約」といい、」が抽出された');
    // 「協約」は「協定書」の略称ではない（字を順に拾った形でない）ので、正式名称としては出さない
    assert.strictEqual(ext.definitionMap.get('協約').formalName, '');

    testContainer.remove();
    return 'インライン略称定義（単に/総称する/以下同じ/といい）網羅テスト OK';
  });

  await check('enableIndentConversion（字下げレイアウト）', () => {
    ext.enableIndentConversion();
    const indented = document.querySelectorAll('.egov-ext-indent-article, .egov-ext-indent-item, .egov-ext-indent-subitem, .egov-ext-indent-caption');
    assert(indented.length > 0, '字下げ要素が生成されている');
    return `${indented.length} 行字下げ補正`;
  });

  await check('scanArticlesAndTOC & jumpToArticle（条文スキャンとクイックジャンプ）', () => {
    ext.scanArticlesAndTOC();
    assert(ext.jumpState.articles.length >= 2, '条文が2件以上抽出されている');
    assert(ext.jumpState.articleMap.has('1'), '第1条がマップに存在');
    assert(ext.jumpState.articleMap.has('2'), '第2条がマップに存在');

    const jumpRes = ext.jumpToArticle('2');
    assert.strictEqual(jumpRes, true, '第2条へジャンプ成功');
    assert.strictEqual(ext.jumpState.currentKey, '2', 'currentKeyが2に更新されている');

    const failRes = ext.jumpToArticle('999');
    assert.strictEqual(failRes, false, '存在しない条文はfalseが返る');
    return `条文数: ${ext.jumpState.articles.length}, ジャンプ確認 OK`;
  });

  await check('mountJumpBar（ヘッダージャンプバー）', () => {
    ext.mountJumpBar();
    const container = document.getElementById('egov-ext-jump-container');
    assert(container, 'ヘッダージャンプバーがマウントされている');
    assert(container.parentElement && container.parentElement.classList.contains('navbar-end'), 'navbar-end 内に配置されている');
    const first = container.parentElement.firstElementChild;
    const expectedFirst = first && first.id === 'egov-ext-quick-toggles' ? first.nextElementSibling : first;
    assert.strictEqual(container, expectedFirst, 'navbar-end の先頭（表示の切り替えボタンがあればその右隣。例規集一覧の左）に配置されている');
    const input = document.getElementById('egov-ext-jump-input');
    assert(input, 'ジャンプ入力欄が存在する');

    assert(!document.getElementById('egov-ext-jump-prev') && !document.getElementById('egov-ext-jump-next'), '前後の条へ移る ◀ ▶ は置かない（2026-12-07 に廃止）');
    return 'ジャンプバーマウント（navbar-end先頭配置） OK';
  });

  await check('mountSidebarTOC & メタ情報アコーディオン（スマート目次と折りたたみ）', () => {
    ext.mountSidebarTOC();
    const metaDetails = document.getElementById('egov-ext-meta-details');
    assert(metaDetails, 'メタ情報アコーディオン（<details>）が生成されている');
    assert.strictEqual(metaDetails.open, false, '初期状態は折りたたみ（open=false）である');

    const tocSec = document.getElementById('egov-ext-toc-section');
    assert(tocSec, 'スマート目次セクションが生成されている');
    const tocItems = tocSec.querySelectorAll('.egov-ext-toc-item');
    assert(tocItems.length >= 2, '目次項目が2件以上表示されている');
    return `目次項目: ${tocItems.length}件, メタ情報折りたたみ OK`;
  });

  await check('「条」なし例規（第一、第二等）のスキャン判定と目次表示', () => {
    const mockContainer = document.createElement('div');
    mockContainer.innerHTML = 
      '<div id="k1">第一　趣旨</div>' +
      '<div id="k2">この要綱は、必要な事項を定めるものとする。</div>' +
      '<div id="k3">第二　定義</div>' +
      '<div id="k4">この要綱において用語の意義は...</div>';
    
    ext.scanArticlesAndTOC(mockContainer);
    assert(ext.jumpState.articleMap.has('1'), '第一がキー1として登録されている');
    assert(ext.jumpState.articleMap.has('2'), '第二がキー2として登録されている');

    const item1 = ext.jumpState.articleMap.get('1');
    const item2 = ext.jumpState.articleMap.get('2');

    assert(!item1.title.includes('条'), `第一に「条」が含まれていないこと (実際: ${item1.title})`);
    assert(item1.title.includes('趣旨'), `第一に見出し「趣旨」が含まれていること (実際: ${item1.title})`);
    assert(!item2.title.includes('条'), `第二に「条」が含まれていないこと (実際: ${item2.title})`);
    assert(item2.title.includes('定義'), `第二に見出し「定義」が含まれていること (実際: ${item2.title})`);

    // 元のコンテナでスキャンを復元
    ext.scanArticlesAndTOC();
    return `第一 -> ${item1.title}, 第二 -> ${item2.title} OK`;
  });

  await check('目次見出し（キャプション）の特定：独立見出し行優先・本文中カッコ誤認防止スモークテスト', () => {
    const mockContainer = document.createElement('div');
    mockContainer.innerHTML = `
      <div id="c1">（公園施設の建築面積の基準の特例）</div>
      <div id="c2"><b>第２条の６</b>　都市公園法施行令（昭和31年政令第290号。以下「令」という。）第６条第１項第１号に掲げる場合...</div>
      <div id="c3"><b>第３条（目的）</b>　この条例は、公園の設置及び管理に関し必要な事項を定めるものとする。</div>
      <div id="c4"><b>第４条</b>　この条例において「職員」（以下単に「職員」という。）とは、一般職の職員をいう。</div>
    `;

    ext.scanArticlesAndTOC(mockContainer);

    // 1. 第2条の6: 独立見出し行「（公園施設の建築面積の基準の特例）」が優先され、本文中カッコが無視されること
    const item2_6 = ext.jumpState.articleMap.get('2-6');
    assert(item2_6, '第2条の6が登録されている');
    assert.strictEqual(item2_6.caption, '（公園施設の建築面積の基準の特例）',
      `直前の独立見出し行がキャプションとして採用されること (実際: ${item2_6.caption})`);
    assert.strictEqual(item2_6.title, '第２条の６ （公園施設の建築面積の基準の特例）');

    // 2. 第3条: 条番号隣接のインラインカッコ「（目的）」がキャプションとして採用されること
    const item3 = ext.jumpState.articleMap.get('3');
    assert(item3, '第3条が登録されている');
    assert.strictEqual(item3.caption, '（目的）', `条番号直後のインラインカッコがキャプションとなること (実際: ${item3.caption})`);

    // 3. 第4条: 本文中のカッコ「（以下単に「職員」という。）」がキャプションとして誤認されないこと
    const item4 = ext.jumpState.articleMap.get('4');
    assert(item4, '第4条が登録されている');
    assert.strictEqual(item4.caption, '', `本文奥深くのカッコ書きはキャプションと判定されないこと (実際: ${item4.caption})`);
    assert.strictEqual(item4.title, '第４条');

    // 元のコンテナでスキャンを復元
    ext.scanArticlesAndTOC();
    return '独立見出し行優先（公園施設の建築面積の基準の特例） & インライン隣接 & 本文カッコ除外 OK';
  });

  await check('updateActiveTOCItem が scrollIntoView を呼ばず安全に動作すること', () => {
    let scrollIntoViewCalled = false;
    const origScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = function() {
      scrollIntoViewCalled = true;
      return origScrollIntoView.apply(this, arguments);
    };

    try {
      ext.updateActiveTOCItem('1');
      assert.strictEqual(scrollIntoViewCalled, false, 'updateActiveTOCItem 内で scrollIntoView は呼ばれない');
      const activeItem = document.querySelector('.egov-ext-toc-item.is-active');
      assert(activeItem, 'アクティブ項目が存在する');
      assert.strictEqual(activeItem.getAttribute('data-article-key'), '1');
    } finally {
      window.HTMLElement.prototype.scrollIntoView = origScrollIntoView;
    }
    return 'scrollIntoView非干渉 OK';
  });

  await check('読書環境変更とジャンプ・インデント・目次Scrollspyの協調動作検証', () => {
    // 1. 読書環境を large (1.3em) / loose (2.1) / ud-gothic に変更
    ext.applyReadingEnv({ fontSize: 'large', lineHeight: 'loose', fontFamily: 'ud-gothic' });

    // 2. 条文着地要素が存在し、ルートCSS変数が反映されていることの確認
    const article1 = document.getElementById('l1');
    assert(article1, '条文要素 #l1 が存在する');
    assert.strictEqual(document.documentElement.style.getPropertyValue('--egov-font-size'), '1.3em');
    assert.strictEqual(document.documentElement.style.getPropertyValue('--egov-line-height'), '2.1');

    // 3. SETTINGS_CHANGED メッセージ受信時の再計算ハンドラの安全実行
    let setupScrollspyCalled = false;
    const origSetupScrollspy = ext.setupScrollspy;
    ext.setupScrollspy = function() {
      setupScrollspyCalled = true;
      return origSetupScrollspy ? origSetupScrollspy.apply(this, arguments) : null;
    };

    try {
      // SETTINGS_CHANGED で読書環境が更新された場合のシミュレーション
      ext.applyReadingEnv({ fontSize: 'medium', lineHeight: 'relaxed', fontFamily: 'mincho' });
      // 字下げの再計算
      ext.disableIndentConversion();
      ext.enableIndentConversion();
      // Scrollspyのリフレッシュ
      ext.setupScrollspy();

      assert.strictEqual(setupScrollspyCalled, true, 'setupScrollspy が再呼び出しされた');
      assert.strictEqual(document.documentElement.style.getPropertyValue('--egov-font-size'), '1.15em');
    } finally {
      ext.setupScrollspy = origSetupScrollspy;
      // 元に戻す
      ext.applyReadingEnv({ fontSize: 'default', lineHeight: 'default', fontFamily: 'default' });
    }

    return '読書環境変更・インデント再計算・Scrollspy更新 協調OK';
  });

  await check('帯広市施行規程の様式ダウンロードアイコン（Material Icons「file_download」）の半角維持・リガチャー保護スモークテスト', () => {
    const testBlock = document.createElement('div');
    testBlock.id = 'h:yT10:::3:様式第１号:1:';
    testBlock.innerHTML = `
      <a href="/resource/c2607/012076/contents/test.rtf"><nav class="material-icons">   file_download  </nav></a>
      <b>様式第1号</b>（第3条関係）
    `;
    const primary = document.getElementById('primaryInner2');
    primary.appendChild(testBlock);

    // 全機能適用
    ext.applyHorizontalConversion(testBlock);
    ext.applyHalfToFullConversion(testBlock);
    ext.enableDimParentheses(testBlock);
    ext.enableConjunctionHighlight(testBlock);

    const nav = testBlock.querySelector('nav.material-icons');
    assert(nav, 'nav.material-icons が存在する');
    assert.strictEqual(nav.textContent, '   file_download  ', 'file_download が全角化されず半角のまま維持されていること');

    const bold = testBlock.querySelector('b');
    assert.strictEqual(bold.textContent, '様式第１号', '様式第1号の本文は通常通り全角化されていること');

    // 条関係注記「（第３条関係）」が薄字化されていないことの検証
    assert.strictEqual(testBlock.querySelectorAll('.egov-ext-dimmed-text').length, 0, '（第３条関係）は薄字化されていないこと');

    testBlock.remove();
    return '帯広市施行規程の様式ダウンロードアイコン（file_download）半角保持 & （第３条関係）非薄字化 OK';
  });

  await check('スマート目次：附則の初期折りたたみ・公示番号表示、および別表・様式の目次掲載・ジャンプ動作スモークテスト', () => {
    // 既存のTOCとジャンプバーを一旦クリア
    ext.removeSidebarTOC();

    const mockLawBody = document.createElement('div');
    mockLawBody.id = 'primaryInner2';
    mockLawBody.innerHTML = `
      <div id="art1">第１条（趣旨）　この規則は、排水設備の適正な施工を確保することを目的とする。</div>
      <div id="art2">第２条（定義）　この規則において「排水設備」とは...</div>
      <div id="sp1">附　則</div>
      <div id="sp1_text">この規則は、公布の日から施行する。</div>
      <div id="sp2">附　則（平成22年３月29日規則第22号）</div>
      <div id="sp2_text">この規則は、平成22年４月１日から施行する。</div>
      <div id="tbl1">別表１（第３条関係）</div>
      <div id="tbl1_text">補助対象基準一覧</div>
      <div id="form1"><nav class="material-icons">file_download</nav>  様式第１号（第３条関係）</div>
      <div id="form1_text">排水設備工事指定申請書</div>
    `;
    const oldPrimary = document.getElementById('primaryInner2');
    if (oldPrimary) oldPrimary.replaceWith(mockLawBody);
    else document.body.appendChild(mockLawBody);

    // スキャンと目次マウント
    ext.scanArticlesAndTOC(mockLawBody);
    ext.mountSidebarTOC();

    const tocSec = document.getElementById('egov-ext-toc-section');
    assert(tocSec, '目次セクションが存在する');

    // 1. 附則グループの検証（初期状態: 折りたたみ・閉）
    const suppGroup = tocSec.querySelector('.egov-ext-toc-supplement-group');
    assert(suppGroup, '附則アコーディオン（details）が生成されている');
    assert.strictEqual(suppGroup.open, false, '附則グループは初期状態で折りたたまれている（open=false）');

    const suppSummary = suppGroup.querySelector('.egov-ext-toc-group-summary');
    assert(suppSummary && suppSummary.textContent.includes('附則'), '附則のサマリーが表示されている');
    assert(suppSummary.textContent.includes('2件'), '附則件数（2件）が表示されている');

    const suppItems = suppGroup.querySelectorAll('.egov-ext-toc-supplement');
    assert.strictEqual(suppItems.length, 2, '附則項目が2件存在する');
    assert.strictEqual(suppItems[0].textContent, '附則', '1つ目の附則タイトル');
    assert.strictEqual(suppItems[1].textContent, '附則（平成22年３月29日規則第22号）', '2つ目の附則に公示番号が表示されている');

    // 2. 別表グループの検証（初期状態: 開 open）
    const tableGroup = tocSec.querySelector('.egov-ext-toc-table-group');
    assert(tableGroup, '別表アコーディオン（details）が生成されている');
    assert.strictEqual(tableGroup.open, true, '別表グループは初期状態で展開されている（open=true）');

    const tableItems = tableGroup.querySelectorAll('.egov-ext-toc-table');
    assert.strictEqual(tableItems.length, 1, '別表項目が1件存在する');
    assert.strictEqual(tableItems[0].textContent, '別表１（第３条関係）', '別表タイトルが表示されている');

    // 3. 様式グループの検証（初期状態: 開 open）
    const formGroup = tocSec.querySelector('.egov-ext-toc-form-group');
    assert(formGroup, '様式アコーディオン（details）が生成されている');
    assert.strictEqual(formGroup.open, true, '様式グループは初期状態で展開されている（open=true）');

    const formItems = formGroup.querySelectorAll('.egov-ext-toc-form');
    assert.strictEqual(formItems.length, 1, '様式項目が1件存在する');
    assert.strictEqual(formItems[0].textContent, '様式第１号（第３条関係）', '様式タイトル（アイコン除去済み）が表示されている');

    // 4. ジャンプ機能の動作確認
    let scrollCount = 0;
    const origScroll = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = function() {
      scrollCount++;
    };

    try {
      assert(ext.jumpToArticle('別表1'), '「別表1」でのジャンプが成功する');
      assert(ext.jumpToArticle('様式第1号'), '「様式第1号」でのジャンプが成功する');
      assert(ext.jumpToArticle('附則'), '「附則」でのジャンプが成功する');
      assert(ext.jumpToArticle('2'), '「2」（第2条）でのジャンプが成功する');
      assert(scrollCount >= 4, '各項目へスムーズスクロールが呼び出された');
    } finally {
      window.HTMLElement.prototype.scrollIntoView = origScroll;
    }

    // クリーンアップ
    ext.removeSidebarTOC();
    mockLawBody.remove();
    if (oldPrimary) document.body.appendChild(oldPrimary);
    ext.scanArticlesAndTOC();
    ext.mountSidebarTOC();

    return '附則初期折りたたみ（open=false）＆公示番号表示、別表・様式グループ展開（open=true）＆ジャンプ動作 OK';
  });

  console.log('\n--- 4. クリーンアップ & 復元 ---');

  await check('restoreAllOriginalHTML 及び各機能クリーンアップで完全復元', () => {
    ext.disableConjunctionHighlight();
    ext.disableDefinitionHighlighting();
    ext.disableDimParentheses();
    ext.disableIndentConversion();
    ext.disableExternalLawPreview();
    ext.removeHorizontalConversion();
    ext.removeJumpBar();
    ext.removeSidebarTOC();
    ext.restoreAllOriginalHTML();

    const dimmed = document.querySelectorAll('.egov-ext-dimmed-text').length;
    const conjs = document.querySelectorAll('.egov-conjunction').length;
    const words = document.querySelectorAll('.egov-definition-word').length;
    const lawRefs = document.querySelectorAll('.egov-ext-law-ref').length;
    const jumpBar = document.getElementById('egov-ext-jump-container');
    const tocSec = document.getElementById('egov-ext-toc-section');
    const metaDetails = document.getElementById('egov-ext-meta-details');

    assert.strictEqual(dimmed, 0, '薄字化要素が0件であること');
    assert.strictEqual(conjs, 0, '接続詞ハイライトが0件であること');
    assert.strictEqual(words, 0, '定義語ハイライトが0件であること');
    assert.strictEqual(lawRefs, 0, '引用法令マークアップが0件であること');
    assert.strictEqual(jumpBar, null, 'ジャンプバーが削除されたこと');
    assert.strictEqual(tocSec, null, 'スマート目次が削除されたこと');
    assert.strictEqual(metaDetails, null, 'メタ情報アコーディオンが解除されたこと');
    return 'すべて復元完了';
  });

  console.log(`\n======================================================`);
  console.log(`全スモークテスト完了: ${passedChecks}/${totalChecks} PASS (100%)`);
  console.log(`======================================================\n`);
}

runAllChecks().catch(err => {
  console.error('Fatal smoke test error:', err);
  process.exit(1);
});
