// Guard: Anderson puzzle set Feb 15 2027 replaces Change Robot / Pixel Postcard.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const root=path.join(__dirname,'..');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'potw215-'));
process.env.DB_PATH=path.join(dir,'test.db'); delete process.env.TURSO_DATABASE_URL; delete process.env.TURSO_AUTH_TOKEN;
(async()=>{
 const data=JSON.parse(fs.readFileSync(path.join(root,'data/potw-puzzle-year.json'),'utf8'));
 const w=data.weeks.find(x=>x.weekStart==='2027-02-15');
 assert.equal(w.division1.title,'The Hungry Bee'); assert.equal(w.division1.answer,107);
 assert.equal(w.division2.title,'The Chocolate Box Lock'); assert.equal(w.division2.answer,943);
 assert.equal(w.division1.replacesTitle,'The Change Robot');
 assert.equal(w.division2.replacesTitle,'The Pixel Postcard');
 for(const f of ['public/diagrams/potw-d1-2027-02-15-hungry-bee.svg','public/diagrams/potw-d2-2027-02-15-chocolate-box.svg']) assert(fs.statSync(path.join(root,f)).size>1000,f);
 const db=require('../db'); await db.ensureReady();
 const d1=await db.getPotwProblemForWeek('2027-02-15','division-1');
 const d2=await db.getPotwProblemForWeek('2027-02-15','division-2');
 assert.equal(d1.title,'The Hungry Bee'); assert.equal(d2.title,'The Chocolate Box Lock');
 assert.equal(JSON.parse(d1.options_json)['ABCDE'.indexOf(d1.correct_answer)],'107');
 assert.equal(JSON.parse(d2.options_json)['ABCDE'.indexOf(d2.correct_answer)],'943');
 console.log('PASS test-potw-2027-02-15');
})().catch(e=>{console.error(e);process.exit(1)});
