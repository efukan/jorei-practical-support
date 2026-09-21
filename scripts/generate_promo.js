const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const assetsDir = path.join(__dirname, '../assets');

const targets = [
  {
    input: path.join(assetsDir, 'promo_small.svg'),
    output: path.join(assetsDir, 'promo_small.png'),
    width: 440,
    height: 280,
    name: 'Small Promotion Tile'
  },
  {
    input: path.join(assetsDir, 'promo_marquee.svg'),
    output: path.join(assetsDir, 'promo_marquee.png'),
    width: 1400,
    height: 560,
    name: 'Marquee Promotion Tile'
  }
];

async function generatePromos() {
  try {
    console.log('Starting Web Store promotion tiles generation...');

    for (const target of targets) {
      if (!fs.existsSync(target.input)) {
        throw new Error(`Input SVG file not found at ${target.input}`);
      }

      console.log(`Processing: ${target.name} (${target.width}x${target.height})`);
      
      await sharp(target.input)
        .resize(target.width, target.height)
        .png()
        .toFile(target.output);

      console.log(`✓ Generated: ${target.output}`);
    }

    console.log('\nAll promotion tiles generated successfully!');
  } catch (error) {
    console.error('Error generating promotion tiles:', error);
    process.exit(1);
  }
}

generatePromos();
