/**
 * tests/test_extension_integrity.js
 *
 * 「条例Webアーカイブひもとき」拡張機能の総合健全性（Integrity）検証テストスイート。
 * 以下の項目を網羅的にテストします：
 *   1. manifest.json と各リソースファイルの実在性
 *   2. popup.html / options.html / popup.js / options.js / utils.js 間の設定キー整合性
 *   3. 印刷スタイル (@media print) の定義検証
 *   4. 配布ZIPパッケージ健全性（存在時：全必須リソースの内包、開発ファイルの除外）
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT_DIR = path.resolve(__dirname, '..');

let totalTests = 0;
let passedTests = 0;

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
  console.log('=== 条例Webアーカイブひもとき: 拡張機能総合健全性 (Integrity) 検証 ===\n');

  // =============================================================================
  // 1. manifest.json とリソース実在性
  // =============================================================================
  console.log('--- 1. manifest.json & リソース実在性 ---');

  const manifestPath = path.join(ROOT_DIR, 'manifest.json');
  assert(fs.existsSync(manifestPath), 'manifest.json がルートに存在する');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  runTest('manifest.json の必須メタデータ検証', () => {
    assert.strictEqual(manifest.manifest_version, 3, 'Manifest V3 であること');
    // 名前・説明は _locales に置く（直書きだと、Edge のパートナー センターが掲載言語を英語とみなす）
    assert.strictEqual(manifest.default_locale, 'ja', 'default_locale が ja であること');
    const messages = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, '_locales', 'ja', 'messages.json'), 'utf8'));
    assert.strictEqual(manifest.name, '__MSG_extName__', '名称が _locales を参照していること');
    assert.strictEqual(manifest.description, '__MSG_extDesc__', '説明が _locales を参照していること');
    assert.strictEqual(messages.extName.message, '条例Webアーカイブひもとき', '名称が「条例Webアーカイブひもとき」であること');
    assert(manifest.version, 'version が定義されていること');
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    assert.strictEqual(manifest.version, pkg.version, `manifest.json と package.json のバージョンが一致していること (${manifest.version})`);
    const description = messages.extDesc.message;
    assert(description && description.length <= 132, `説明が132文字以内であること (${description.length}文字)`);
    assert.strictEqual(description, pkg.description, '説明が package.json と一致していること');
    assert(Array.isArray(manifest.host_permissions), 'host_permissions が配列として定義されていること');
    assert(manifest.host_permissions.includes('https://laws.e-gov.go.jp/*'), 'e-Gov法令APIのホスト権限が含まれていること');
  });

  runTest('content_scripts の登録ファイルがすべて実在すること', () => {
    assert(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0, 'content_scripts が定義されている');
    const cs = manifest.content_scripts[0];
    
    cs.css.forEach(cssFile => {
      const p = path.join(ROOT_DIR, cssFile);
      assert(fs.existsSync(p), `CSSファイル '${cssFile}' が実在する`);
    });

    cs.js.forEach(jsFile => {
      const p = path.join(ROOT_DIR, jsFile);
      assert(fs.existsSync(p), `JSファイル '${jsFile}' が実在する`);
    });
  });

  runTest('アイコンファイル（16, 48, 128）が実在すること', () => {
    ['16', '48', '128'].forEach(size => {
      const iconRel = manifest.icons[size];
      assert(iconRel, `manifest.icons['${size}'] が定義されている`);
      assert(fs.existsSync(path.join(ROOT_DIR, iconRel)), `アイコンファイル '${iconRel}' が実在する`);
    });
  });

  runTest('popup, options, background リソースが実在すること', () => {
    const popupPath = path.join(ROOT_DIR, manifest.action.default_popup);
    assert(fs.existsSync(popupPath), `default_popup '${manifest.action.default_popup}' が実在する`);

    const optionsPath = path.join(ROOT_DIR, manifest.options_ui.page);
    assert(fs.existsSync(optionsPath), `options_ui.page '${manifest.options_ui.page}' が実在する`);

    const bgPath = path.join(ROOT_DIR, manifest.background.service_worker);
    assert(fs.existsSync(bgPath), `background service_worker '${manifest.background.service_worker}' が実在する`);
  });

  // =============================================================================
  // 2. 設定UI & トグルキー整合性テスト
  // =============================================================================
  console.log('\n--- 2. 設定UI & トグルキー整合性 ---');

  const popupHtml = fs.readFileSync(path.join(ROOT_DIR, 'popup.html'), 'utf8');
  const optionsHtml = fs.readFileSync(path.join(ROOT_DIR, 'options.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(ROOT_DIR, 'js', 'popup.js'), 'utf8');
  const optionsJs = fs.readFileSync(path.join(ROOT_DIR, 'js', 'options.js'), 'utf8');
  const utilsJs = fs.readFileSync(path.join(ROOT_DIR, 'js', 'utils.js'), 'utf8');

  // popup.html のトグルID・セレクトIDを抽出
  const popupDom = new JSDOM(popupHtml);
  const popupDoc = popupDom.window.document;
  const popupToggles = Array.from(popupDoc.querySelectorAll('input[type="checkbox"][id^="feature-"]')).map(el => el.id.replace('feature-', ''));
  const popupSelects = Array.from(popupDoc.querySelectorAll('select[id^="feature-"]')).map(el => el.id.replace('feature-', ''));

  // options.html のトグルID・セレクトIDを抽出
  const optionsDom = new JSDOM(optionsHtml);
  const optionsDoc = optionsDom.window.document;
  const optionsToggles = Array.from(optionsDoc.querySelectorAll('input[type="checkbox"][id^="feature-"]')).map(el => el.id.replace('feature-', ''));
  const optionsSelects = Array.from(optionsDoc.querySelectorAll('select[id^="feature-"]')).map(el => el.id.replace('feature-', ''));

  runTest('popup.html と options.html のトグル設定項目が完全一致すること', () => {
    assert.deepStrictEqual(popupToggles.sort(), optionsToggles.sort(), 'popup と options の checkbox 設定キーが一致する');
    assert.deepStrictEqual(popupSelects.sort(), optionsSelects.sort(), 'popup と options の select 設定キーが一致する');
  });

  await runAsyncTest('ポップアップのお気に入り: 一覧・絞り込み・開いている例規の登録・最新の版で開く・条例Webアーカイブの検索', async () => {
    const sync = {
      egovSettings: { global: true },
      'joreiFav:011002-71650058': { i: 'c2401-011002-71650058', t: '札幌市情報公開条例', p: '北海道 札幌市', a: 2000 },
      'joreiFav:342092-03230958': { i: 'c2607-342092-03230958', t: '三次市空家等対策の推進に関する条例', p: '広島県 三次市', a: 1000 }
    };
    const created = [];
    const fetched = [];
    const dom = new JSDOM(popupHtml, {
      runScripts: 'dangerously',
      url: 'chrome-extension://ext/popup.html',
      beforeParse(window) {
        window.chrome = {
          storage: {
            sync: {
              get: async (keys) => {
                if (keys === null || keys === undefined) return { ...sync };
                if (typeof keys === 'string') return sync[keys] === undefined ? {} : { [keys]: sync[keys] };
                return {};
              },
              set: async (obj) => { Object.assign(sync, obj); },
              remove: async (key) => { delete sync[key]; }
            },
            onChanged: { addListener() {} }
          },
          tabs: {
            query: async () => [{ id: 10, url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-012025-11111111' }],
            sendMessage: async (tabId, msg) => (msg.type === 'EGOV_GET_REIKI_INFO'
              ? { reiki: { id: 'c2607-012025-11111111', title: '旭川市景観条例', place: '北海道 旭川市' } }
              : undefined),
            create: (opts) => { created.push(opts.url); }
          },
          runtime: { openOptionsPage: () => {}, getManifest: () => ({ version: '9.9.9' }) }
        };
        window.fetch = async (url) => {
          fetched.push(String(url));
          const latest = String(url).includes('011002-71650058') ? [{ id: 'c2607-011002-71650058' }] : [];
          return { ok: true, json: async () => ({ response: { docs: latest } }) };
        };
        window.close = () => {};
      }
    });
    const window = dom.window;
    const document = window.document;
    window.eval(fs.readFileSync(path.join(ROOT_DIR, 'js/favorites.js'), 'utf8'));
    window.eval(popupJs);
    await new Promise(r => setTimeout(r, 60));

    const titles = () => Array.from(document.querySelectorAll('#favorite-list .law-title')).map(el => el.textContent);
    assert.deepStrictEqual(titles(), ['札幌市情報公開条例', '三次市空家等対策の推進に関する条例'], '登録の新しい順');
    assert.strictEqual(document.getElementById('favorite-count').textContent, '（2）');

    // 題名・自治体名で絞り込む（全角・半角・空白の違いは気にしない）
    const input = document.getElementById('fav-search');
    input.value = '広島　空家';
    input.dispatchEvent(new window.Event('input'));
    assert.deepStrictEqual(titles(), ['三次市空家等対策の推進に関する条例']);
    assert.strictEqual(document.getElementById('favorite-count').textContent, '（1／2）');
    assert(!document.getElementById('site-search').hidden, '入力があれば条例Webアーカイブの検索ボタンを出す');
    input.value = '該当なし';
    input.dispatchEvent(new window.Event('input'));
    assert(!document.getElementById('favorite-nomatch').hidden, '一致しなければそう書く');
    // Enter で条例Webアーカイブの検索を新しいタブで開く
    input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
    assert.strictEqual(created.pop(), 'https://jorei.slis.doshisha.ac.jp/search?simple=' + encodeURIComponent('該当なし'));
    input.value = '';
    input.dispatchEvent(new window.Event('input'));

    // 開いている例規を ☆ で登録すると、版を除いた ID の鍵で保存し、一覧の先頭にも出す
    const current = document.getElementById('current-section');
    assert(!current.hidden, '本文画面のタブなら開いている例規を出す');
    current.querySelector('.fav-toggle').click();
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(sync['joreiFav:012025-11111111'].i, 'c2607-012025-11111111');
    assert.strictEqual(sync['joreiFav:012025-11111111'].t, '旭川市景観条例');
    assert.strictEqual(titles()[0], '旭川市景観条例');
    assert(current.querySelector('.fav-toggle').classList.contains('is-favorite'));
    assert(document.querySelector('#favorite-list .fav-toggle[data-key="012025-11111111"]').classList.contains('is-favorite'), '一覧の ☆ もそろえる');

    // 一覧の ☆ で外しても行は残し、☆ だけ白抜きにする
    document.querySelector('#favorite-list .fav-toggle[data-key="342092-03230958"]').click();
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(sync['joreiFav:342092-03230958'], undefined);
    assert(titles().includes('三次市空家等対策の推進に関する条例'), '外した行はその場では消さない');

    // 開くときは最新の版を問い合わせる（登録したのは c2401 の版）
    Array.from(document.querySelectorAll('#favorite-list .law-open')).find(b => b.textContent.includes('札幌市')).click();
    await new Promise(r => setTimeout(r, 20));
    assert(fetched.some(u => u.includes('/api/reiki/select') && u.includes(encodeURIComponent('reiki_id:"011002-71650058"')) && u.includes('collection%3Alatest')), fetched.join('\n'));
    assert.strictEqual(created.pop(), 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-011002-71650058');
    // 最新の版に無ければ、黙って登録した版を開かず、理由と「登録した版を開く」を出す
    const before = created.length;
    const mioshi = () => Array.from(document.querySelectorAll('#favorite-list .law-item')).find(li => li.textContent.includes('三次市'));
    mioshi().querySelector('.law-open').click();
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(created.length, before, '最新の版に無いのに黙って登録した版を開いている');
    const warning = mioshi().querySelector('.law-warning');
    assert(warning && warning.textContent.includes('最新の収録にありません'), '理由を出していない');
    const openOld = warning.querySelector('.law-warning-open');
    assert.strictEqual(openOld.textContent, '登録した版（2026年7月収録）を開く');
    openOld.click();
    assert.strictEqual(created.pop(), 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-342092-03230958');

    // 確かめられなかった（時間切れ・通信の失敗）ときも、その旨を出す
    window.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const sapporo = () => Array.from(document.querySelectorAll('#favorite-list .law-item')).find(li => li.textContent.includes('札幌市'));
    const before2 = created.length;
    sapporo().querySelector('.law-open').click();
    await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(created.length, before2);
    assert(sapporo().querySelector('.law-warning').textContent.includes('確かめられませんでした'));
    assert.strictEqual(sapporo().querySelector('.law-warning-open').textContent, '登録した版（2024年1月収録）を開く');
  });

  await runAsyncTest('設定の保存: 失敗したら画面を保存済みの設定に戻して一言出し、色はドラッグ中に保存しない', async () => {
    // 同期の書き込みの上限に届いた状態（set が失敗する）
    const makeChrome = (sync, writes, sent, failSet) => ({
      storage: {
        sync: {
          get: async (keys) => (typeof keys === 'string' ? (sync[keys] === undefined ? {} : { [keys]: sync[keys] }) : { ...sync }),
          set: async (obj) => {
            writes.push(obj);
            if (failSet()) throw new Error('MAX_WRITE_OPERATIONS_PER_MINUTE quota exceeded');
            // 本物の保存と同じく、写しを持つ（画面の settings と同じものを持たない）
            Object.assign(sync, JSON.parse(JSON.stringify(obj)));
          },
          remove: async () => {}
        },
        onChanged: { addListener() {} }
      },
      tabs: {
        query: async () => [{ id: 10, url: 'https://jorei.slis.doshisha.ac.jp/reiki/c2607-012025-11111111' }],
        sendMessage: async (tabId, msg) => { sent.push(msg); return undefined; },
        create: () => {}
      },
      runtime: { openOptionsPage: () => {}, getManifest: () => ({ version: '9.9.9' }) }
    });

    // ポップアップ
    {
      const sync = { egovSettings: { global: true, dim: true } };
      const writes = [];
      const sent = [];
      let fail = true;
      const dom = new JSDOM(popupHtml, {
        runScripts: 'dangerously',
        url: 'chrome-extension://ext/popup.html',
        beforeParse(window) {
          window.chrome = makeChrome(sync, writes, sent, () => fail);
          window.fetch = async () => ({ ok: true, json: async () => ({ response: { docs: [] } }) });
          window.close = () => {};
        }
      });
      const w = dom.window;
      w.eval(fs.readFileSync(path.join(ROOT_DIR, 'js/favorites.js'), 'utf8'));
      w.eval(popupJs);
      await new Promise(r => setTimeout(r, 40));
      const dim = w.document.getElementById('feature-dim');
      assert.strictEqual(dim.checked, true);
      dim.checked = false;
      dim.dispatchEvent(new w.Event('change'));
      await new Promise(r => setTimeout(r, 20));
      assert.strictEqual(dim.checked, true, '保存できなかったのにスイッチが切り替わって見える');
      const notice = w.document.getElementById('settings-notice');
      assert(!notice.hidden && notice.textContent.includes('保存できませんでした'), '保存の失敗を出していない');
      assert(!sent.some(m => m.type === 'SETTINGS_CHANGED'), '保存できなかった設定をタブに伝えている');
      fail = false;
      dim.checked = false;
      dim.dispatchEvent(new w.Event('change'));
      await new Promise(r => setTimeout(r, 20));
      assert.strictEqual(sync.egovSettings.dim, false);
      assert(sent.some(m => m.type === 'SETTINGS_CHANGED'));
    }

    // 詳細設定画面
    {
      const sync = { egovSettings: { global: true, definitionColor: '#6a4b8c' } };
      const writes = [];
      const sent = [];
      let fail = false;
      const dom = new JSDOM(optionsHtml, {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        url: 'chrome-extension://ext/options.html',
        beforeParse(window) {
          window.chrome = makeChrome(sync, writes, sent, () => fail);
        }
      });
      const w = dom.window;
      w.eval(fs.readFileSync(path.join(ROOT_DIR, 'js/options.js'), 'utf8'));
      await new Promise(r => setTimeout(r, 40));
      const picker = w.document.getElementById('def-color-picker');
      ['#112233', '#223344', '#334455', '#445566'].forEach(c => {
        picker.value = c;
        picker.dispatchEvent(new w.Event('input'));
      });
      await new Promise(r => setTimeout(r, 60));
      assert.strictEqual(writes.length, 0, '色を選んでいる間（input）に保存している');
      assert(sent.some(m => m.settings && m.settings.definitionColor === '#445566'), '選んでいる色をタブに伝えていない');
      picker.dispatchEvent(new w.Event('change'));
      await new Promise(r => setTimeout(r, 20));
      assert.strictEqual(writes.length, 1, `色を決めたときに1回だけ保存する（${writes.length}回）`);
      assert.strictEqual(sync.egovSettings.definitionColor, '#445566');

      // 保存に失敗したら、画面とタブを保存済みの色に戻し、一言出す
      fail = true;
      sent.length = 0;
      picker.value = '#998877';
      picker.dispatchEvent(new w.Event('change'));
      await new Promise(r => setTimeout(r, 30));
      assert.strictEqual(picker.value, '#445566', '保存できなかった色のまま');
      assert(sent.some(m => m.settings && m.settings.definitionColor === '#445566'), 'タブを保存済みの色に戻していない');
      const err = w.document.getElementById('save-error');
      assert(!err.hidden && err.textContent.includes('保存できませんでした'));
    }
  });

  runTest('popup.html が 2段グリッド (settings-grid) 構造を採用していること', () => {
    const grids = popupDoc.querySelectorAll('.settings-grid');
    assert(grids.length >= 2, 'popup.html に settings-grid が2セクション以上存在する');
  });

  runTest('popup.html は「機能の設定」の折りたたみ（先頭が読書環境）の下に、絞り込み欄とお気に入りの一覧を置くこと', () => {
    const panel = popupDoc.getElementById('settings-panel');
    assert(panel && panel.tagName === 'DETAILS', '機能の設定は折りたたみ');
    assert(!panel.hasAttribute('open'), '開くたびに閉じた状態から始める');
    const sections = Array.from(panel.querySelectorAll('.section-group'));
    assert(sections[0] && sections[0].querySelector('#feature-fontFamily'), '折りたたみの最初のセクションにフォントの選択がある');
    assert(panel.querySelector('#open-options'), '詳細設定のボタンも折りたたみの中');
    // 折りたたみ → 絞り込み欄 → お気に入りの順
    const order = ['settings-panel', 'fav-search', 'favorites-section'].map(id => popupDoc.getElementById(id));
    order.forEach((el, i) => assert(el, `#${['settings-panel', 'fav-search', 'favorites-section'][i]} がある`));
    const DOC_POS = 4; // Node.DOCUMENT_POSITION_FOLLOWING
    assert(order[0].compareDocumentPosition(order[1]) & DOC_POS, '絞り込み欄は折りたたみの下');
    assert(order[1].compareDocumentPosition(order[2]) & DOC_POS, 'お気に入りは絞り込み欄の下');
    assert(popupHtml.indexOf('js/favorites.js') < popupHtml.indexOf('js/popup.js'), 'favorites.js を popup.js より先に読む');
    // 全体のオン・オフはヘッダーの中（1段ぶん高さを節約）
    assert(popupDoc.querySelector('header #feature-global'), '#feature-global がヘッダーにある');
    // 版の表示は manifest から入れる（手書きすると古いまま残る）
    assert.strictEqual(popupDoc.getElementById('version-tag').textContent.trim(), '', '版を手書きしない');
  });

  runTest('options.html に定義語カラー設定UI（ピッカー・スウォッチ・プレビュー）が存在すること', () => {
    const colorPicker = optionsDoc.getElementById('def-color-picker');
    assert(colorPicker, 'options.html に #def-color-picker が存在する');
    assert.strictEqual(colorPicker.type, 'color', '#def-color-picker は input[type=color] である');
    const swatches = optionsDoc.querySelectorAll('.def-color-swatch');
    assert(swatches.length >= 5, 'options.html に 5個以上のカラースウォッチが存在する');
    const preview = optionsDoc.getElementById('def-color-preview-sample');
    assert(preview, 'options.html に #def-color-preview-sample が存在する');
  });

  // utils.js から ext.settings を抽出
  const settingsMatch = utilsJs.match(/ext\.settings\s*=\s*\{([\s\S]*?)\};/);
  assert(settingsMatch, 'utils.js に ext.settings が定義されている');
  const utilsSettingsKeys = [];
  settingsMatch[1].split('\n').forEach(line => {
    const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*:/);
    if (m) utilsSettingsKeys.push(m[1]);
  });

  runTest('utils.js の ext.settings が全設定項目（トグル＋セレクト＋definitionColor）を網羅していること', () => {
    const allExpectedKeys = [...popupToggles, ...popupSelects, 'definitionColor'].sort();
    assert.deepStrictEqual(utilsSettingsKeys.sort(), allExpectedKeys, 'utils.js の設定キーと期待設定キーが完全一致する');
    assert(utilsJs.includes("definitionColor: '#6a4b8c'"), 'デフォルト定義語カラーが #6a4b8c である');
  });

  runTest('popup.js と options.js の defaultSettings が一致していること', () => {
    const extractDefaultSettings = (jsCode) => {
      const match = jsCode.match(/const\s+defaultSettings\s*=\s*\{([\s\S]*?)\};/);
      assert(match, 'defaultSettings が定義されている');
      const keys = [];
      match[1].split('\n').forEach(line => {
        const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*:/);
        if (m) keys.push(m[1]);
      });
      return keys.sort();
    };

    const popupKeys = extractDefaultSettings(popupJs);
    const optionsKeys = extractDefaultSettings(optionsJs);
    assert.deepStrictEqual(popupKeys, optionsKeys, 'popup.js と options.js の defaultSettings キーが完全一致する');
    assert.deepStrictEqual(popupKeys, utilsSettingsKeys.sort(), 'defaultSettings と utils.js ext.settings が完全一致する');
  });

  runTest('初回インストール時デフォルト設定値の厳格検証 (printLayout: false, highlightControl: subtle, 読書環境: default, 他: true)', () => {
    const utilsSettings = new Function(`return {${settingsMatch[1]}};`)();

    const parseSettings = (jsCode) => {
      const match = jsCode.match(/const\s+defaultSettings\s*=\s*(\{[\s\S]*?\});/);
      assert(match, 'defaultSettings オブジェクトが抽出できること');
      return new Function(`return ${match[1]};`)();
    };

    const popupSettings = parseSettings(popupJs);
    const optionsSettings = parseSettings(optionsJs);

    // 3者ですべてのキーと値が完全一致すること
    assert.deepStrictEqual(popupSettings, optionsSettings, 'popup.js と options.js のデフォルト値が完全一致すること');
    assert.deepStrictEqual(popupSettings, utilsSettings, 'popup.js と utils.js のデフォルト値が完全一致すること');

    // ユーザー指定要件の個別検証
    assert.strictEqual(popupSettings.printLayout, false, 'printLayout は false (OFF) であること');
    assert.strictEqual(popupSettings.highlightControl, 'subtle', 'highlightControl は subtle (目立たなくする) であること');
    assert.strictEqual(popupSettings.fontSize, 'default', 'fontSize は default であること');
    assert.strictEqual(popupSettings.lineHeight, 'default', 'lineHeight は default であること');
    assert.strictEqual(popupSettings.fontFamily, 'ud-gothic', 'fontFamily は ud-gothic (UD等幅ゴシック) であること');
    assert.strictEqual(popupSettings.definitionColor, '#6a4b8c', 'definitionColor は #6a4b8c であること');

    const booleanTrueKeys = [
      'global', 'popup', 'definition', 'externalLaw', 'dim',
      'conjunction', 'horizontal', 'halfToFull', 'indentCorrection',
      'jump', 'toc', 'relatedReiki', 'delegation'
    ];
    for (const key of booleanTrueKeys) {
      assert.strictEqual(popupSettings[key], true, `${key} は true (ON) であること`);
    }

    // HTML初期状態の selected 属性検証
    const popupHighlightSelect = popupDoc.getElementById('feature-highlightControl');
    const popupSelectedOpt = popupHighlightSelect.querySelector('option[selected]');
    assert(popupSelectedOpt && popupSelectedOpt.value === 'subtle', 'popup.html の selected option が subtle であること');

    const optionsHighlightSelect = optionsDoc.getElementById('feature-highlightControl');
    const optionsSelectedOpt = optionsHighlightSelect.querySelector('option[selected]');
    assert(optionsSelectedOpt && optionsSelectedOpt.value === 'subtle', 'options.html の selected option が subtle であること');
  });

  await runAsyncTest('popup.js のストレージ保存・メッセージ通知シミュレーション', async () => {
    let savedStorage = null;
    const sentMessages = [];

    const dom = new JSDOM(popupHtml, {
      runScripts: 'dangerously',
      beforeParse(window) {
        window.chrome = {
          storage: {
            sync: {
              get: async () => ({ egovSettings: { global: true, conjunction: true } }),
              set: async (obj) => { savedStorage = obj; }
            }
          },
          tabs: {
            query: async () => [{ id: 10, url: 'https://jorei.slis.doshisha.ac.jp/detail/123' }],
            sendMessage: async (tabId, msg) => { sentMessages.push({ tabId, msg }); }
          },
          runtime: { openOptionsPage: () => {} }
        };
      }
    });

    const window = dom.window;
    const document = window.document;

    // popup.js を実行
    window.eval(popupJs);

    await new Promise(r => setTimeout(r, 40));

    // トグルを切り替えてみる
    const conjToggle = document.getElementById('feature-conjunction');
    assert(conjToggle, '#feature-conjunction が存在する');
    conjToggle.checked = false;
    conjToggle.dispatchEvent(new window.Event('change'));

    await new Promise(r => setTimeout(r, 40));

    assert(savedStorage && savedStorage.egovSettings, 'chrome.storage.sync.set が呼ばれた');
    assert.strictEqual(savedStorage.egovSettings.conjunction, false, 'conjunction が false で保存された');
    assert.strictEqual(sentMessages.length, 1, 'タブにメッセージが送信された');
    assert.strictEqual(sentMessages[0].msg.type, 'SETTINGS_CHANGED', 'メッセージ種別が SETTINGS_CHANGED である');
    assert.strictEqual(sentMessages[0].msg.settings.conjunction, false, '送信メッセージの conjunction が false である');

    // 参照条文ポップをオフにすると、それを材料にする「参照元の逆引き」のカードを薄くし、理由を出す
    const backrefCard = document.getElementById('feature-backref').closest('.setting-card');
    assert(!backrefCard.classList.contains('is-unavailable'), '初めは使える');
    const popupToggle = document.getElementById('feature-popup');
    popupToggle.checked = false;
    popupToggle.dispatchEvent(new window.Event('change'));
    await new Promise(r => setTimeout(r, 20));
    assert(backrefCard.classList.contains('is-unavailable'), '参照条文ポップがオフなら薄くする');
    assert(backrefCard.title.includes('参照条文ポップ'), '理由を title に出す');
    popupToggle.checked = true;
    popupToggle.dispatchEvent(new window.Event('change'));
    await new Promise(r => setTimeout(r, 20));
    assert(!backrefCard.classList.contains('is-unavailable'), 'オンに戻すと元どおり');
    assert(!backrefCard.title.includes('使えません'), '元の title に戻す');
  });

  // =============================================================================
  // 3. 印刷スタイル (@media print) 検証
  // =============================================================================
  console.log('\n--- 3. 印刷スタイル (@media print) ---');

  const styleCss = fs.readFileSync(path.join(ROOT_DIR, 'css', 'style.css'), 'utf8');

  runTest('印刷メディアクエリと拡張機能UIの非表示ルール', () => {
    assert(styleCss.includes('@media print'), 'css/style.css に @media print が存在する');
    assert(styleCss.includes('#egov-ext-return'), '元の位置へ戻るボタンの印刷時非表示指定が存在する');
    assert(styleCss.includes('.egov-ext-definition-sidebar'), '定義語サイドバーの印刷時非表示指定が存在する');
    assert(styleCss.includes('display: none !important'), 'display: none !important が適用されている');
  });

  // =============================================================================
  // 4. 配布ZIPパッケージ健全性検証（ZIPが存在する場合）
  // =============================================================================
  console.log('\n--- 4. 配布ZIPパッケージ健全性 ---');

  const zipPath = path.join(ROOT_DIR, 'jorei-layout-changes.zip');
  if (fs.existsSync(zipPath)) {
    runTest('配布パッケージ jorei-layout-changes.zip のサイズ確認', () => {
      const stats = fs.statSync(zipPath);
      assert(stats.size > 20000, `ZIPサイズが妥当である (${Math.round(stats.size / 1024)} KB)`);
      assert(stats.size < 5000000, `ZIPサイズが過大でない (${Math.round(stats.size / 1024)} KB)`);
    });

    runTest('manifest.json に記載されたすべてのファイルがZIPに含まれていること', () => {
      const zipFileList = execSync(`unzip -l "${zipPath}"`, { encoding: 'utf8' });

      const requiredFiles = [
        'manifest.json',
        '_locales/ja/messages.json',
        'popup.html',
        'options.html',
        'icons/icon16.png',
        'icons/icon48.png',
        'icons/icon128.png',
        'css/style.css',
        'css/popup.css',
        'css/options.css',
        'js/popup.js',
        'js/options.js',
        'js/background.js',
        'compare.html',
        'css/compare.css',
        'js/compare.js',
        'icons/icon.svg'
      ];

      manifest.content_scripts.forEach(cs => {
        cs.js.forEach(f => requiredFiles.push(f));
        cs.css.forEach(f => requiredFiles.push(f));
      });

      requiredFiles.forEach(file => {
        assert(zipFileList.includes(file), `ZIP内に必須ファイル '${file}' が存在する`);
      });
    });

    runTest('不要な開発用ファイルがZIPアーカイブに混入していないこと', () => {
      const zipFileList = execSync(`unzip -l "${zipPath}"`, { encoding: 'utf8' });
      const forbiddenPatterns = [
        'node_modules',
        '.git',
        '.agents',
        'tests/',
        'package.json',
        'package-lock.json',
        'scripts/',
        'promo/',
        'CHROMEWEBSTORE.md',
        'EDGE_ADDONS.md',
        '.claude/'
      ];

      forbiddenPatterns.forEach(pat => {
        assert(!zipFileList.includes(pat), `ZIP内に不要開発用パス '${pat}' が混入していないこと`);
      });
    });
  } else {
    console.log('  ⚠ jorei-layout-changes.zip が未生成のためZIP検証はスキップ（ビルド後に検証）');
  }

  console.log(`\n======================================================`);
  console.log(`全総合健全性テスト完了: ${passedTests}/${totalTests} PASS (100%)`);
  console.log(`======================================================\n`);
}

main().catch(err => {
  console.error('Fatal integrity test error:', err);
  process.exit(1);
});
