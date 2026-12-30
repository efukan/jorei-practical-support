// 宣伝動画の素材を撮る：拡張を読み込んだ Chrome で条例Webアーカイブを開き、場面ごとに「状態」を高解像度の静止画で撮る
//   node rec.mjs [場面…]      … 場面は tidy law deleg backref compare（省略で全部）。出来は out/rec/{場面}/NN.png と out/rec/{場面}.json
//
// 録画ではなく状態の静止画にした理由：拡張の画面の動き（吹き出しの出入り・色の付き方）は短く、動画の動きの大半は
// カメラの寄り引きとカーソルの移動（compose.html が描く）。静止画なら 2 倍の解像度で撮れ、寄っても字がにじまない。
// **画面の中身はすべて本物の拡張が条例Webアーカイブのページに出したもの**（作り物の画面は使わない）
//
// サムネイル（thumb.mjs）用：DPR=4 REC=rec-thumb node rec.mjs thumb （字を大きく置くので 4 倍で撮る）
//
// 画面は 1360×800（CSS px）を 2 倍で撮る。1240 px 以上でヘッダーの切り替えボタンが全部（参照元も）並ぶ
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep, copyExtension } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const VW = 1360, VH = 800, DPR = Number(process.env.DPR ?? 2);
const ALL = ['tidy', 'law', 'deleg', 'backref', 'compare'];
const want = process.argv.slice(2).length ? process.argv.slice(2) : ALL;

const BASE = 'https://jorei.slis.doshisha.ac.jp/reiki/';
const TOYAMA = 'c2607-162019-55743715';   // 富山市屋外広告物条例（ストアのスクリーンショットと同じ題材）
const MISATO = 'c2607-454311-00486112';   // 美郷町空家等対策の推進及び空家等の活用の促進に関する条例（サムネイル）
const COMPARE_IDS = ['c2607-442038-15342714', 'c2607-442119-13220483', 'c2607-442071-97767380'];   // 中津市・宇佐市・津久見市の空家等対策条例

const EXT = copyExtension(`${HERE}/out/ext`);
const PROFILE = `${HERE}/out/profile-rec`;
rmSync(PROFILE, { recursive: true, force: true });
const { page, browser } = await launch({ port: 9445, profile: PROFILE, args: ['--enable-unsafe-extension-debugging', '--window-size=1500,1000'] });
const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT });
if (!loaded.result) throw new Error('拡張を読み込めません: ' + JSON.stringify(loaded.error));
const extId = loaded.result.id;
let ctx = null;
page.on((m) => {
  if (m.method === 'Runtime.executionContextCreated') {
    const c = m.params.context;
    if (c.origin === `chrome-extension://${extId}` && c.auxData?.isDefault === false && c.auxData?.type === 'isolated') ctx = c.id;
  } else if (m.method === 'Runtime.executionContextsCleared') ctx = null;
});
await page.send('Page.enable');
await page.send('Runtime.enable');
await page.send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: DPR, mobile: false });

let onExtPage = false;   // 比較表は拡張のページ（そのページの既定の世界で評価する）
/** 拡張の世界（content script）で式を評価する。拡張のページではそのページの世界 */
async function ev(expr) {
  if (!onExtPage) for (let i = 0; i < 80 && !ctx; i++) await sleep(250);
  const r = await page.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, ...(onExtPage ? {} : { contextId: ctx }) });
  if (r.result?.exceptionDetails) throw new Error((r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text).slice(0, 400));
  return r.result?.result?.value;
}
async function waitFor(expr, ms = 60000, label = expr) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await ev(expr).catch(() => false)) return;
    await sleep(250);
  }
  throw new Error('待ちきれませんでした: ' + label);
}
/** 拡張の分割処理が終わり、DOM の要素数が落ち着くまで */
async function idle() {
  let quiet = 0, last = '';
  for (let i = 0; i < 180 && quiet < 3; i++) {
    await sleep(600);
    const s = await ev(`(() => { const e = window.egovExt; if (!e || !e.activeTasks) return 'noext:' + document.querySelectorAll('*').length;
      const busy = Object.values(e.activeTasks).some(Boolean);
      return (busy ? 'busy' : 'idle') + ':' + document.querySelectorAll('*').length; })()`).catch(() => 'err');
    if (!s.startsWith('busy') && s === last) quiet++; else quiet = 0;
    last = s;
  }
}
async function setSettings(patch) {
  await ev(`(async () => { const cur = (await chrome.storage.sync.get('egovSettings')).egovSettings || {};
    await chrome.storage.sync.set({ egovSettings: Object.assign({}, cur, ${JSON.stringify(patch)}) }); return true; })()`);
}
const DEFAULTS = { global: true, popup: true, definition: true, dim: true, conjunction: true, horizontal: true, halfToFull: true, indentCorrection: true,
  externalLaw: true, relatedReiki: true, delegation: true, backref: true, quickToggle: true, compare: true, queryNav: true, favorite: true, jump: true, toc: true,
  fontFamily: 'ud-gothic', fontSize: 'default', lineHeight: 'default', highlightControl: 'subtle' };

async function open(url, { ext = true } = {}) {
  onExtPage = false;
  await page.send('Page.navigate', { url: 'about:blank' });
  await sleep(300);
  ctx = null;
  await page.send('Page.navigate', { url });
  await waitFor(`!!(document.querySelector('div.title h1') && /第[0-9０-９]+条/.test(document.body.innerText))`, 90000, '本文');
  if (ext) await waitFor(`!!document.querySelector('.egov-ext-header-container, .egov-ext-quick-toggles, [data-key]')`, 60000, '拡張の部品');
  await sleep(1500);
  await idle();
  // 注意の帯（「本データは…に取得した内容であり…」）は閉じておく（毎回出る。本文を見せる場面に要らない）
  await ev(`(() => { const x = [...document.querySelectorAll('button, .delete, [aria-label]')].find(b => /close|閉じる|delete/i.test(b.className + ' ' + (b.getAttribute('aria-label') || '')) && b.closest('.message, .notification, article')); if (x) x.click(); return !!x; })()`).catch(() => false);
  await sleep(500);
}

/** 本文の中で、テキストが text を含む（短い）段落の頭を、画面の上から top px の位置に置く */
async function alignText(text, top) {
  for (let k = 0; k < 3; k++) {
    const r = await ev(`(() => { const norm = (x) => x.replace(/[（(]/g, '(').replace(/[）)]/g, ')').replace(/\\s/g, '');
      const want = norm(${JSON.stringify(text)});
      const el = [...document.querySelectorAll('p, div')].filter(e => !e.querySelector('p, div') && norm(e.textContent).includes(want) && norm(e.textContent).length < 80)[0];
      if (!el) return null; window.scrollBy(0, el.getBoundingClientRect().top - ${top}); return Math.round(window.scrollY); })()`);
    if (r === null) throw new Error('見つかりません: ' + text);
    await sleep(600);
  }
  await idle();
  await sleep(400);
}

async function top() {
  await ev('(window.scrollTo(0, 0), true)');
  await sleep(600);
  await idle();
}

const REST = [1345, 150];   // カーソルの居場所（題名の右の、何も無い余白。右下は定義語一覧のボタンで、説明の札が出る）
let cursor = [...REST];
async function move(x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  cursor = [x, y];
}
async function click(x, y) {
  await move(x, y);
  await sleep(120);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
const popupReady = `(() => { const t = [...document.querySelectorAll('.egov-ext-popup.visible')]; return t.length > 0 && !t.some(x => /読み込み中|取得中/.test(x.innerText)); })()`;
const box = (js) => `(() => { const el = ${js}; if (!el) return null; const b = (el.getClientRects ? el.getClientRects()[0] : null) || el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`;
/** 要素の箱（行をまたぐ印は、全部の行を囲む箱） */
const boxAll = (js) => `(() => { const el = ${js}; if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`;
/** 本文の中で text が n 番目に出る所の箱（within は本文の行を含む要素を探す CSS。行をまたぐときは最初の行の分） */
const textRect = (text, nth = 0, minTop = 60) => `(() => { const root = window.egovExt.getLawBody();
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const nodes = []; let all = '';
  while (tw.nextNode()) { const nd = tw.currentNode; if (nd.parentElement.closest('.egov-ext-popup, .egov-ext-backref-btn')) continue; nodes.push([nd, all.length]); all += nd.nodeValue; }
  const at = (pos) => { let k = nodes.length - 1; while (k > 0 && nodes[k][1] > pos) k--; return [nodes[k][0], pos - nodes[k][1]]; };
  const want = ${JSON.stringify(text)}; let n = 0; let i = all.indexOf(want);
  while (i >= 0) { const rg = document.createRange(); rg.setStart(...at(i)); const [en, eo] = at(i + want.length - 1); rg.setEnd(en, eo + 1);
    const b = rg.getClientRects()[0]; if (b && b.top > ${minTop} && b.bottom < ${VH}) { if (n++ === ${nth}) { const rs = [...rg.getClientRects()].filter(r => Math.abs(r.top - b.top) < 4 && r.width > 0);
      const x0 = Math.min(...rs.map(r => r.left)), x1 = Math.max(...rs.map(r => r.right)); return { x: x0, y: b.top, w: x1 - x0, h: b.height }; } }
    i = all.indexOf(want, i + 1); }
  return null; })()`;
/** 本文の行（字が prefix で始まる末端の段落）の箱 */
const blockBox = (prefix) => boxAll(`[...window.egovExt.getLawBody().querySelectorAll('p, div')].find(e => !e.querySelector('p, div') && e.textContent.replace(/^[\\s↩0-9]+/, '').startsWith(${JSON.stringify(prefix)}))`);
/** いちばん上に出ている吹き出しの見出しの帯の箱 */
const popupHead = `(() => { const t = [...document.querySelectorAll('.egov-ext-popup.visible')].pop(); if (!t) return null;
  const h = t.querySelector('.egov-ext-law-preview-header, .egov-ext-deleg-header, .egov-ext-related-reiki-header, .egov-ext-reference-tooltip-header, .egov-ext-definition-tooltip-header') || t.firstElementChild;
  const b = h.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`;

// ------------------------------------------------------------------
const REC = process.env.REC ?? 'rec';   // 置き場所（out/ の中の名前）。サムネイル用に撮るときに替えて、動画の素材を上書きしない
const OUT = `${HERE}/out/${REC}`;
async function scene(key, fn) {
  const dir = `${OUT}/${key}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const shots = [];
  const marks = {};
  cursor = [...REST];
  const shot = async (note) => {
    await sleep(700);   // 吹き出しの出入り（透明度の移り）が終わるまで
    const s = await page.send('Page.captureScreenshot', { format: 'png' });
    const file = `${REC}/${key}/${String(shots.length).padStart(2, '0')}.png`;
    writeFileSync(`${HERE}/out/${file}`, Buffer.from(s.result.data, 'base64'));
    shots.push({ file, cursor: [...cursor], note });
    console.log(`  ${key} ${shots.length - 1}: ${note}（カーソル ${cursor.map(Math.round).join(',')}）`);
  };
  await fn({ shot, marks });
  writeFileSync(`${OUT}/${key}.json`, JSON.stringify({ key, VW, VH, DPR, shots, marks }, null, 1));
}

const ANCHOR = '(禁止地域等)';   // 第3条の見出し。最初の場面と国の法令の場面はここを同じ高さに置く
const ANCHOR_TOP = 150;

const SCENES = {
  // 1. 画面はそのままで、読みやすく：拡張なし → 字下げ・全角 → 括弧 → 接続詞 → 定義語 → 参照の印、と 1 つずつ入れる
  async tidy({ shot, marks }) {
    await open(BASE + TOYAMA);
    await setSettings({ ...DEFAULTS, global: false });
    await open(BASE + TOYAMA, { ext: false });
    await top();
    await move(...cursor);
    await shot('拡張なし（条例Webアーカイブのまま）');
    // 入れていく順。各段で、本文で変わった所の一例を控える（動画では本文に寄ったまま、そこを紺の線で囲む）
    const off = { dim: false, conjunction: false, definition: false, popup: false, externalLaw: false, relatedReiki: false, delegation: false, backref: false };
    const steps = [
      ['layout', { ...DEFAULTS, ...off }, () => blockBox('第１条')],
      ['dim', { dim: true }, () => textRect('（昭和２４年法律第１８９号。以下「法」という。）')],
      ['conjunction', { conjunction: true }, () => textRect('若しくは', 0)],
      ['definition', { definition: true }, () => box(`[...window.egovExt.getLawBody().querySelectorAll('.egov-definition-word')].find(e => e.getBoundingClientRect().top > 430 && e.textContent.length >= 2)`)],
      ['refs', { popup: true, externalLaw: true, relatedReiki: true, delegation: true, backref: true }, () => boxAll(`[...document.querySelectorAll('.egov-ext-law-ref')].find(e => e.textContent.startsWith('屋外広告物法'))`)],
    ];
    for (const [k, patch, ex] of steps) {
      await setSettings(patch);
      await sleep(1500);
      if (k === 'layout') await waitFor(`!!document.querySelector('.egov-ext-item-head')`, 60000, '字下げ');
      await idle();
      await top();   // ページの頭（ヘッダーの切り替えボタンも入る。最後に引いて示す）
      const r = await ev(ex());
      if (!r) throw new Error(`${k} の例が本文に見つかりません`);
      marks[k] = r;
      await shot(`${k} を入れた`);
    }
    marks.toggles = await ev(boxAll(`document.querySelector('[data-key="horizontal"]').parentElement`));
  },
  // 2. 引用された国の法令を、その場で：第3条第2号の「市民農園整備促進法…第２条第２項」にマウスを乗せる
  async law({ shot, marks }) {
    await setSettings(DEFAULTS);
    await open(BASE + TOYAMA);
    await alignText(ANCHOR, ANCHOR_TOP);
    await move(...cursor);
    await shot('乗せる前');
    const r = await ev(box(`[...document.querySelectorAll('.egov-ext-law-ref')].find(e => e.textContent.startsWith('市民農園整備促進法'))`));
    marks.word = r;
    await move(r.x + Math.min(r.w * 0.4, 90), r.y + r.h * 0.6);
    await waitFor(popupReady, 30000, '国の法令の吹き出し');
    await sleep(800);
    marks.head = await ev(popupHead);
    marks.popup = await ev(boxAll(`[...document.querySelectorAll('.egov-ext-popup.visible')].pop()`));
    await shot('国の法令の条文が出た');
  },
  // サムネイル（thumb.html）：美郷町の空家等対策条例 第4条の頭の「所有者等」にマウスを乗せる → 第2条第4号の定義。
  // 動画の富山市屋外広告物条例は、定義も国の法令も吹き出しが縦に長く、サムネイルの枠では途中で切れる
  async thumb({ shot, marks }) {
    await setSettings({ ...DEFAULTS, backref: false });   // 左の余白の「↩3」を出さない（切り出しの縁にかかる）
    await open(BASE + MISATO);
    const art = `[...window.egovExt.getLawBody().querySelectorAll('p, div')].find(e => !e.querySelector('p, div') && /^第４条\\s*所有者等は/.test(e.textContent.trim()))`;
    if (!await ev(`(() => { const el = ${art}; if (!el) return false; window.scrollBy(0, el.getBoundingClientRect().top - 200); return true; })()`)) throw new Error('第4条が見つかりません');
    await sleep(800);
    await idle();
    marks.article = await ev(textRect('第４条'));
    const r = await ev(box(`[...${art}.querySelectorAll('.egov-definition-word')].find(e => e.textContent === '所有者等')`));
    if (!r) throw new Error('「所有者等」の印が見つかりません');
    marks.word = r;
    await move(r.x + r.w * 0.5, r.y + r.h * 0.6);
    await waitFor(popupReady, 30000, '定義語の吹き出し');
    marks.popup = await ev(boxAll(`[...document.querySelectorAll('.egov-ext-popup.visible')].pop()`));
    await shot('定義が出た');
    await setSettings(DEFAULTS);
  },
  // 3. 委任先の規則：第14条「許可の基準は、規則で定める。」を押す → 施行規則 第11条
  async deleg({ shot, marks }) {
    await setSettings(DEFAULTS);
    await open(BASE + TOYAMA);
    await alignText('(許可の基準)', 470);
    await move(...cursor);
    await shot('押す前');
    const r = await ev(box(`[...document.querySelectorAll('.egov-ext-deleg')].find(e => { const p = e.closest('p, div'); return p && /第１４条/.test(p.textContent) && /許可の基準は/.test(p.textContent); })`));
    if (!r) throw new Error('第14条の「規則で定める」が見つかりません');
    marks.word = r;
    await click(r.x + r.w * 0.5, r.y + r.h * 0.6);
    await waitFor(popupReady, 90000, '委任先の吹き出し');
    await sleep(800);
    marks.head = await ev(popupHead);
    await shot('委任先の規則が出た');
  },
  // 4. 参照元：第14条の左の「↩3」に乗せて一覧 → 一覧の行に乗せて参照元の条文
  async backref({ shot, marks }) {
    await setSettings(DEFAULTS);
    await open(BASE + TOYAMA);
    await alignText('(許可の基準)', 330);
    await move(...cursor);
    await shot('乗せる前');
    const b = await ev(box(`[...document.querySelectorAll('.egov-ext-backref-btn')].find(b => (b.closest('p, div')?.textContent || '').trim().replace(/^↩\\d+/, '').startsWith('第１４条'))`));
    if (!b) throw new Error('第14条の参照元の印が見つかりません');
    marks.button = b;
    await move(b.x + b.w / 2, b.y + b.h / 2);
    await waitFor(`!!document.querySelector('.egov-ext-popup.visible .egov-ext-backref-item')`, 30000, '参照元の一覧');
    await shot('一覧が出た');
    marks.list = await ev(boxAll(`document.querySelector('.egov-ext-popup.visible .egov-ext-backref-list')`));
    const it = await ev(boxAll(`document.querySelector('.egov-ext-popup.visible .egov-ext-backref-item')`));
    marks.item = it;
    await move(it.x + Math.min(it.w * 0.3, 80), it.y + it.h * 0.5);
    await sleep(1800);
    const pv = `[...document.querySelectorAll('.egov-ext-popup.visible')].find(p => p.querySelector('.egov-ext-backref-preview-target, .egov-ext-backref-preview-body'))`;
    marks.preview = await ev(boxAll(pv));
    // 横に出た条文の見出しの帯（「参照元　第７条第２項（…）」）
    marks.head = await ev(boxAll(`(() => { const p = ${pv}; return p && p.querySelector('.egov-ext-reference-tooltip-header'); })()`));
    await shot('参照元の条文が横に出た');
  },
  // 5. 条文比較表：空家等対策条例 3 件。畳んだ表から「すべて展開」を押す
  async compare({ shot, marks }) {
    await setSettings(DEFAULTS);
    onExtPage = true;
    await page.send('Page.navigate', { url: 'about:blank' });
    await sleep(300);
    await page.send('Page.navigate', { url: `chrome-extension://${extId}/compare.html?ids=${COMPARE_IDS.join(',')}` });
    await waitFor(`document.querySelectorAll('.cmp-row').length > 5`, 60000, '比較表');
    await sleep(2000);
    const btn = (label) => `[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    await ev(`${btn('すべて畳む')}.click()`);
    await sleep(800);
    await move(...cursor);
    await shot('畳んだ表');
    const e = await ev(box(btn('すべて展開')));
    marks.expand = e;
    await click(e.x + e.w / 2, e.y + e.h * 0.55);
    await sleep(1500);
    await move(e.x + e.w / 2, e.y + e.h * 0.55);
    await shot('展開した表');
    // 番号が違っても見出しでそろう行（空家等の所有者等の責務：第３条・第３条・第４条）の、右の列の条番号と一致率の札
    marks.label = await ev(box(`[...document.querySelectorAll('.cmp-art-label')].find(l => /第４条/.test(l.textContent) && l.getBoundingClientRect().left > 900 && l.getBoundingClientRect().top < 700)`));
    marks.match = await ev(box(`[...document.querySelectorAll('.cmp-match')].find(m => /68%/.test(m.textContent))`));
    // 基準と違う字（緑の <ins>）のうち、画面の中でいちばん長いかたまり（行をまたぐときは全部の行を囲む）
    marks.diff = await ev(boxAll(`[...document.querySelectorAll('.cmp-cell ins')].filter(x => { const b = x.getBoundingClientRect(); return b.top > 150 && b.bottom < 560; }).sort((a, b) => b.textContent.length - a.textContent.length)[0]`));
    if (!marks.diff) throw new Error('違う字（ins）が見つかりません');
    onExtPage = false;
  },
};

for (const k of want) {
  console.log(`== ${k}`);
  await scene(k, SCENES[k]);
}
process.exit(0);
