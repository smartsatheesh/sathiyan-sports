#!/usr/bin/env node
/**
 * Seed the shop catalogue: upserts the products in src/scripts/shop-catalog.json into the
 * Inventory collection, keyed by brand + name.
 *
 * New products start at 0 stock as "order on request" items (shown in the shop, ordered from
 * the supplier once enough parents ask). Existing products keep their stock, visibility and
 * on-request flag; only the catalogue fields (description, price, sizes, link, category,
 * photo) are refreshed.
 *
 *   npm run shop:catalog:dry      # downloads photos, prints the plan, writes nothing
 *   npm run shop:catalog:apply    # writes to the database
 *   options: --only=Yonex   --cache=/dir/for/downloaded/photos   --no-images
 *
 * Reads MONGODB_URI / MONGODB_DB from .env.local, then .env (a value already set in the
 * environment wins). THIS MUTATES THE DATABASE — run the dry run first.
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT, '.env.local') });
require('dotenv').config({ path: path.join(ROOT, '.env') });

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const NO_IMAGES = args.includes('--no-images');
const only = (args.find((a) => a.startsWith('--only=')) || '').slice(7).toLowerCase();
const cacheDir = (args.find((a) => a.startsWith('--cache=')) || '').slice(8);

const MAX_IMAGE_CHARS = 400_000; // same limit as the admin photo upload
const CATEGORIES = ['Badminton', 'Football', 'Cricket', 'Training'];
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 80);

function validate(item, i) {
  const problems = [];
  if (!item.brand || item.brand.length > 40) problems.push('brand');
  if (!item.name || item.name.length > 80) problems.push('name (max 80 chars)');
  if (!CATEGORIES.includes(item.category)) problems.push(`category (${CATEGORIES.join('/')})`);
  if (!(Number(item.price) > 0 && Number(item.price) < 1_000_000)) problems.push('price');
  if (item.description && item.description.length > 400) problems.push('description (max 400)');
  if (item.sizes && item.sizes.length > 60) problems.push('sizes (max 60)');
  if (item.link && !/^https?:\/\/\S+$/i.test(item.link)) problems.push('link');
  if (problems.length) throw new Error(`catalog item #${i + 1} (${item.name || '?'}): invalid ${problems.join(', ')}`);
}

async function download(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
    redirect: 'follow',
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (!/image|octet-stream/.test(type)) throw new Error(`not an image (${type.split(';')[0]})`);
  return Buffer.from(await res.arrayBuffer());
}

// Product photo as a small JPEG: ≤640px, white background (transparent PNGs), like the admin upload
async function getImage(item) {
  const cached = cacheDir ? path.join(cacheDir, `${slug(`${item.brand}-${item.name}`)}.jpg`) : null;
  let jpeg;
  if (cached && fs.existsSync(cached)) {
    jpeg = fs.readFileSync(cached);
  } else {
    const raw = await download(item.imageUrl);
    jpeg = await sharp(raw)
      .resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80, mozjpeg: true })
      .toBuffer();
    if (cached) {
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(cached, jpeg);
    }
  }
  const dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  if (dataUrl.length > MAX_IMAGE_CHARS) throw new Error('photo still too large after resizing');
  return { dataUrl, bytes: jpeg.length };
}

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'shop-catalog.json'), 'utf8'));
  catalog.forEach(validate);
  const seen = new Set();
  for (const item of catalog) {
    const key = `${item.brand}|${item.name}`.toLowerCase();
    if (seen.has(key)) throw new Error(`duplicate catalog item: ${item.brand} ${item.name}`);
    seen.add(key);
  }

  await mongoose.connect(uri, { dbName: process.env.MONGODB_DB || 'SathiyanSports' });
  const Inventory = mongoose.model(
    'Inventory',
    new mongoose.Schema({}, { strict: false, timestamps: true, collection: 'inventories' })
  );
  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} · database ${mongoose.connection.name} · ${catalog.length} catalogue items${only ? ` (only ${only})` : ''}`);

  if (APPLY) {
    // The old inventory schema left unique indexes (itemName_1 …) that reject new documents
    for (const idx of await Inventory.collection.indexes()) {
      if (idx.unique && idx.name !== '_id_') {
        await Inventory.collection.dropIndex(idx.name);
        console.log(`dropped legacy unique index ${idx.name}`);
      }
    }
  }

  let inserted = 0;
  let updated = 0;
  const noPhoto = [];
  for (const item of catalog) {
    if (only && item.brand.toLowerCase() !== only) continue;
    let image = null;
    if (!NO_IMAGES && item.imageUrl) {
      try {
        image = await getImage(item);
      } catch (e) {
        noPhoto.push(`${item.brand} ${item.name}: ${e.message}`);
      }
    }
    const fields = {
      name: item.name,
      brand: item.brand,
      category: item.category,
      description: item.description || '',
      price: Math.round(Number(item.price)),
      unit: item.unit || 'pcs',
      sizes: item.sizes || '',
      link: item.link || '',
    };
    if (image) {
      fields.image = image.dataUrl;
      fields.hasImage = true;
    }
    const existing = await Inventory.findOne({
      brand: new RegExp(`^${item.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
      name: new RegExp(`^${item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
    })
      .select('_id stock')
      .lean();

    if (existing) {
      if (APPLY) await Inventory.updateOne({ _id: existing._id }, { $set: fields });
      updated++;
    } else {
      if (APPLY) {
        await Inventory.create({ ...fields, hasImage: Boolean(image), stock: 0, lowStockAt: 5, onRequest: true, showInShop: true, history: [] });
      }
      inserted++;
    }
    console.log(
      `${existing ? 'update' : 'insert'}  ${item.category.padEnd(9)} ${item.brand.padEnd(8)} ${item.name.padEnd(62)} ₹${String(fields.price).padStart(6)}  ${image ? `photo ${Math.round(image.bytes / 1024)} KB` : 'no photo'}`
    );
  }

  console.log(`\n${inserted} to insert, ${updated} to update, ${noPhoto.length} without a photo`);
  if (noPhoto.length) console.log('No photo:\n  ' + noPhoto.join('\n  '));
  if (!APPLY) console.log('\nDry run — nothing was written. Re-run with --apply to write.');
  await mongoose.disconnect();
})().catch((e) => {
  console.error('seed-shop-catalog failed:', e.message);
  process.exit(1);
});
