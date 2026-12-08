// 下見：拡張を読み込んだ Chrome で例規を開き、画面写真と、式の結果を出す（場面の選び方を決めるため。動画の道具ではない）
//   node explore.mjs <URL> [式（拡張の世界で評価）] [画面写真の保存先]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep, copyExtension } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [url, expr, shot] = process.argv.slice(2);
const EXT = copyExtension(`${HERE}/out/ext`);
const { page, browser } = await launch({ port: 9444, profile: `${HERE}/out/profile-explore`, args: ['--enable-unsafe-extension-debugging', '--window-size=1500,1000'] });
const r = await browser.send('Extensions.loadUnpacked', { path: EXT });
const extId = r.result.id;
let ctx = null;
page.on((m) => {
  if (m.method === 'Runtime.executionContextCreated') {
    const c = m.params.context;
    if (c.origin === `chrome-extension://${extId}` && c.auxData?.isDefault === false) ctx = c.id;
  }
});
await page.send('Page.enable');
await page.send('Runtime.enable');
await page.send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 800, deviceScaleFactor: 1, mobile: false });
await page.send('Page.navigate', { url: url.replace('EXT://', `chrome-extension://${extId}/`) });
await sleep(14000);
if (expr) {
  const v = await page.send('Runtime.evaluate', { expression: expr, contextId: url.startsWith('EXT://') ? undefined : ctx, returnByValue: true, awaitPromise: true });
  console.log(JSON.stringify(v.result.result?.value ?? v.result, null, 1));
  await sleep(2500);
}
if (shot) {
  const s = await page.send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(shot), { recursive: true });
  writeFileSync(shot, Buffer.from(s.result.data, 'base64'));
}
process.exit(0);
