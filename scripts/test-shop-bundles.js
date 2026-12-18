// Drill bundle catalog + wiring checks (no server, no Stripe).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const products = JSON.parse(fs.readFileSync(path.join(root, 'data/shop-products.json'), 'utf8')).products;
const byId = new Map(products.map((p) => [p.id, p]));
const current = products.filter((p) => !p.retired);
assert.equal(current.filter((p) => p.category === 'drill').length, 8, 'exactly 8 current drill packs');
const bundles = current.filter((p) => p.category === 'drill-bundle');
assert.deepEqual(bundles.map((b) => b.id).sort(), ['drill-amc10-bundle', 'drill-amc8-bundle']);
for (const bundle of bundles) {
  assert.equal(bundle.priceCents, 1699, bundle.id + ' is $16.99');
  assert.equal(bundle.bundleProductIds.length, 4, bundle.id + ' includes 4 packs');
  assert.equal(bundle.files.length, 4, bundle.id + ' downloads 4 PDFs');
  const packFiles = bundle.bundleProductIds.map((id) => {
    const pack = byId.get(id);
    assert(pack && !pack.retired && pack.category === 'drill' && pack.level === bundle.level && pack.priceCents === 499, id + ' current $4.99 pack at bundle level');
    return pack.files[0].file;
  });
  assert.deepEqual(bundle.files.map((f) => f.file).sort(), packFiles.sort(), bundle.id + ' files match included packs');
  for (const f of bundle.files) assert(fs.existsSync(path.join(root, 'public/shop-files', f.file)), f.file + ' exists');
  assert(!/[—–]/.test(bundle.title + bundle.description), 'no em/en dashes in bundle copy');
}
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
assert(app.includes("p.category === 'drill-bundle'"), 'shop UI renders bundles');
const example = fs.readFileSync(path.join(root, 'data/shop-payment-links.example.json'), 'utf8');
for (const b of bundles) assert(example.includes('"' + b.id + '"'), 'example links include ' + b.id);
const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
assert(server.includes('recordShopBundlePurchase'), 'webhook expands bundle entitlement');
assert(server.includes('expandedShopOwnedIds'), 'ownership expansion present');
console.log('shop bundle tests passed');
