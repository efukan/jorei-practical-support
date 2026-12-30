// Microsoft Edge アドオンストアに載せる画像を assets/ に作る。
//   edge_store_logo_300.png … ストアのロゴ（300×300。icons/icon.svg から）
//   edge_promo_small.png    … プロモーション タイル小（440×280）
//   edge_promo_large.png    … プロモーション タイル大（1400×560）
// タイルは Chrome 用の原本（promo_small.svg・promo_marquee.svg）の「Chrome拡張機能」の字だけを
// 差し替えて作る（Edge のポリシーは、掲載情報で他のブラウザーに触れないよう求めている）。
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT_DIR = path.join(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');

const PRODUCT_LABEL_REGEX = />Chrome ?拡張機能</g;
const EDGE_LABEL = '>Microsoft Edge アドオン<';

const targets = [
  { input: 'icons/icon.svg', output: 'edge_store_logo_300.png', width: 300, height: 300, relabel: false },
  { input: 'assets/promo_small.svg', output: 'edge_promo_small.png', width: 440, height: 280, relabel: true },
  { input: 'assets/promo_marquee.svg', output: 'edge_promo_large.png', width: 1400, height: 560, relabel: true }
];

// 原本の文言が変わって差し替えられなくなったら、Chrome の字を残したまま出さずに止める
function relabelForEdge(svg, name) {
  const replaced = svg.replace(PRODUCT_LABEL_REGEX, EDGE_LABEL);
  const visible = replaced.replace(/<!--[\s\S]*?-->/g, '');
  if (replaced === svg || /chrome/i.test(visible)) {
    throw new Error(`${name} の「Chrome拡張機能」を差し替えられませんでした`);
  }
  return replaced;
}

async function generateEdgeAssets() {
  for (const target of targets) {
    let svg = fs.readFileSync(path.join(ROOT_DIR, target.input), 'utf8');
    if (target.relabel) svg = relabelForEdge(svg, target.input);
    await sharp(Buffer.from(svg))
      .resize(target.width, target.height)
      .png()
      .toFile(path.join(ASSETS_DIR, target.output));
    console.log(`✓ assets/${target.output} (${target.width}x${target.height})`);
  }
}

generateEdgeAssets().catch((error) => {
  console.error('Edge 用の画像を作れませんでした:', error.message);
  process.exit(1);
});
