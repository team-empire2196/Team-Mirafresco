#!/usr/bin/env node
/* Build data/dashboard.json from the Excel file, using the SAME code the browser uses.
   Usage: node scripts/build-data.js <workbook.xlsx> [password] [out.json]
   The password is only used in memory; it is never written anywhere. */
const fs = require('fs'), path = require('path');
globalThis.XLSX = require('xlsx');
globalThis.fflate = require('fflate');
// Works both in the dev layout (site/ folder) and in the published repo (site files at the root).
const ROOT = fs.existsSync(path.join(__dirname, '..', 'site', 'assets')) ? path.join(__dirname, '..', 'site') : path.join(__dirname, '..');
const { decryptWorkbook } = require(path.join(ROOT, 'assets', 'js', 'decrypt.js'));
const { parseWorkbookBytes } = require(path.join(ROOT, 'assets', 'js', 'parser.js'));
(async () => {
  const [file, password, outArg] = process.argv.slice(2);
  if (!file) { console.error('Usage: node scripts/build-data.js <workbook.xlsx> [password] [out.json]'); process.exit(1); }
  const out = outArg || path.join(ROOT, 'data', 'dashboard.json');
  const t0 = Date.now();
  const plain = await decryptWorkbook(fs.readFileSync(file), password || '', m => console.log(' ', m));
  const data = parseWorkbookBytes(plain, { fileName: path.basename(file), log: m => console.log(' ', m), now: process.env.FIXED_NOW });
  fs.writeFileSync(out, JSON.stringify(data));
  console.log(`Wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB) in ${Date.now() - t0} ms`);
  console.log(`Month: ${data.meta.monthLabel}, data up to ${data.meta.dataUpTo}, agents: ${data.agents.length}`);
  data.meta.warnings.forEach(w => console.log('  WARNING:', w));
})().catch(e => { console.error('ERROR:', e.code || '', e.message); process.exit(2); });
