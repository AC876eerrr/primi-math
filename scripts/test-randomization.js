'use strict';
const assert=require('assert'); const fs=require('fs'); const os=require('os'); const path=require('path');
const {spawn}=require('child_process'); const randomization=require('../lib/randomization');
const root=path.join(__dirname,'..');
const problems=Array.from({length:15},(_,i)=>({problemNumber:i+1,prompt:'P'+(i+1),optionsJson:JSON.stringify(['a'+i,'b'+i,'c'+i,'d'+i,'e'+i]),diagram:'d'+i}));
let seed=7; const rand=(n)=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
const order=randomization.makeOrder(problems,rand);
for(let s=0;s<15;s+=5) assert.deepStrictEqual(order.questionOrder.slice(s,s+5).sort((a,b)=>a-b),[s+1,s+2,s+3,s+4,s+5]);
assert.ok(randomization.validOrder(order,problems));
const ordered=randomization.orderedProblems(problems,JSON.stringify(order));
assert.deepStrictEqual(ordered.map(p=>p.displayNumber),Array.from({length:15},(_,i)=>i+1));
assert.ok(ordered.every(p=>p.options.length===5&&p.diagram==='d'+(p.originalNumber-1)));
const css=fs.readFileSync(path.join(root,'public/styles.css'),'utf8');
assert.ok(css.includes('.test-timer-block{text-align:right;order:3;margin-left:auto}'),'timer right side sticky panel');
assert.ok(css.includes('.test-topbar{\n  position:sticky'),'sticky panel');
const portal=fs.readFileSync(path.join(root,'public/portal.html'),'utf8');
assert.ok(portal.includes('/app.js?v=20261219-holidayart1'),'cache bust');
async function waitFor(url){for(let i=0;i<80;i++){try{const r=await fetch(url);if(r.ok)return;}catch(_){} await new Promise(r=>setTimeout(r,250));}throw new Error('no server');}
function jar(){const m=new Map();return{async fetch(url,o={}){const h={...(o.headers||{})};if(m.size)h.cookie=[...m].map(([k,v])=>k+'='+v).join('; ');const r=await fetch(url,{...o,headers:h,redirect:'manual'});for(const line of (r.headers.getSetCookie?r.headers.getSetCookie():[])){const pair=line.split(';')[0],eq=pair.indexOf('=');if(eq>0)m.set(pair.slice(0,eq),pair.slice(eq+1));}return r;}};}
(async()=>{
 const port=3217,dbPath=path.join(os.tmpdir(),'primi-random-'+Date.now()+'.db');
 const child=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,DB_PATH:dbPath,PORT:String(port),BASE_URL:'http://localhost:'+port,ORGANIZER_PASSWORD:'org',TEST_SITE_MODE:'1',TEST_SITE_PASSWORD:'gate'},stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
 const base='http://localhost:'+port, j=jar();
 const post=(url,body)=>j.fetch(base+url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body||{})});
 try{
  await waitFor(base+'/health');
  let res=await j.fetch(base+'/__test-login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'password=gate'});assert.strictEqual(res.status,303);
  await j.fetch(base+'/api/portal/me');
  // Mock start, resume exact order, answer by original id, review same order.
  res=await post('/api/mock-tests/d1-m1/start',{timingMode:'timed'});let data=await res.json();assert.strictEqual(data.ok,true,JSON.stringify(data));
  const first=data.problems;assert.strictEqual(first.length,15);
  for(let s=0;s<15;s+=5)assert.deepStrictEqual(first.slice(s,s+5).map(p=>p.originalNumber).sort((a,b)=>a-b),[s+1,s+2,s+3,s+4,s+5]);
  res=await post('/api/mock-tests/d1-m1/start',{timingMode:'timed'});data=await res.json();
  assert.deepStrictEqual(data.problems,first,'mock resume order persisted');
  const answers={}; first.forEach(p=>answers[p.id]=p.options[0]);
  res=await post('/api/mock-tests/d1-m1/submit',{answers,flags:{},problemTimes:{}});data=await res.json();
  assert.deepStrictEqual(data.review.map(p=>p.originalNumber),first.map(p=>p.originalNumber),'mock review order');
  assert.deepStrictEqual(data.review.map(p=>p.options),first.map(p=>p.options),'mock review choices');
  assert.ok(Number.isFinite(data.score));
  // Contest start/resume/review.
  res=await post('/api/test/start',{paperReady:true,aloneAgreement:true,rulesAgreement:true});data=await res.json();assert.strictEqual(data.ok,true,JSON.stringify(data));
  const cfirst=data.problems;assert.strictEqual(cfirst.length,15);
  for(let s=0;s<15;s+=5)assert.deepStrictEqual(cfirst.slice(s,s+5).map(p=>p.originalNumber).sort((a,b)=>a-b),[s+1,s+2,s+3,s+4,s+5]);
  res=await post('/api/test/start',{});data=await res.json();assert.deepStrictEqual(data.problems,cfirst,'contest resume order persisted');
  const canswers={};cfirst.forEach(p=>canswers[p.id]=p.options[0]);
  res=await post('/api/test/submit',{answers:canswers,flags:{},problemTimes:{}});data=await res.json();assert.ok(Number.isFinite(data.score));
  res=await j.fetch(base+'/api/test/review');data=await res.json();
  assert.deepStrictEqual(data.problems.map(p=>p.originalNumber),cfirst.map(p=>p.originalNumber),'contest review order');
  assert.deepStrictEqual(data.problems.map(p=>p.options),cfirst.map(p=>p.options),'contest review choices');
 }catch(e){e.message+='\n'+log.slice(-3000);throw e;}finally{child.kill('SIGTERM');try{fs.unlinkSync(dbPath);}catch(_){}}
 console.log('randomization checks passed');
})().catch(e=>{console.error(e);process.exit(1);});
