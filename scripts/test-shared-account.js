// Shared Primi Math account test: temp DB, capture mail, no live mutation.
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const {spawn}=require('child_process');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'primi-shared-'));
const port=18766;
Object.assign(process.env,{DB_PATH:path.join(tmp,'test.db'),PORT:String(port),BASE_URL:'http://127.0.0.1:18766'});
delete process.env.TEST_SITE_MODE;delete process.env.TURSO_DATABASE_URL;delete process.env.TURSO_AUTH_TOKEN;
delete process.env.SENDGRID_API_KEY;delete process.env.GMAIL_USER;delete process.env.GMAIL_APP_PASSWORD;
const base=`http://127.0.0.1:${port}`;
async function req(method,url,body,headers={}){
 const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json',...headers},body:body?JSON.stringify(body):undefined});
 const j=await r.json().catch(()=>({}));return{status:r.status,j,cookie:r.headers.get('set-cookie')};
}
(async()=>{
 const child=spawn(process.execPath,['server.js'],{cwd:path.join(__dirname,'..'),env:process.env,stdio:['ignore','pipe','pipe']});
 let log='';child.stdout.on('data',d=>log+=d);child.stderr.on('data',d=>log+=d);
 try{
  for(let i=0;i<80;i++){try{const r=await fetch(base+'/api/time');if(r.ok)break;}catch(_){}await new Promise(r=>setTimeout(r,250));}
  let r=await req('POST','/api/app/account/create',{parentEmail:'parent@example.com',password:'password123',parentConsent:true,
    child:{nickname:'Sam',grade:6},deviceName:'Test Phone',guestProgress:{level:1,trick:2,stars:{'1-1':3},sparkles:50,language:'es',updatedAt:'2026-12-25T00:00:00Z'}});
  assert.strictEqual(r.status,201,JSON.stringify(r.j));assert.strictEqual(r.j.registeredForContest,false);
  assert.strictEqual(r.j.profile.registeredForContest,false);assert.strictEqual(r.j.profile.progress.stars['1-1'],3);
  console.log('ok account created, guest merged, NOT contest registered');
  const auth={Authorization:'Bearer '+r.j.accessToken};const refresh=r.j.refreshToken;
  r=await req('POST','/api/app/sync',{events:[{eventId:'evt-1',type:'trick-mastery',progress:{level:1,trick:3,stars:{'1-1':1,'1-2':2},sparkles:40,updatedAt:'2026-12-25T01:00:00Z'},xpAward:{kind:'trick-mastery',amount:1}}]},auth);
  assert.strictEqual(r.j.results[0].applied,true);assert.strictEqual(r.j.progress.stars['1-1'],3,'stars never go down');
  assert.strictEqual(r.j.progress.sparkles,50);assert.strictEqual(r.j.xp.lifetime,1);
  r=await req('POST','/api/app/sync',{events:[{eventId:'evt-1',type:'trick-mastery',xpAward:{kind:'trick-mastery',amount:1}}]},auth);
  assert.strictEqual(r.j.results[0].duplicate,true);assert.strictEqual(r.j.xp.lifetime,1,'XP idempotent');
  console.log('ok sync merge max + XP ledger idempotent');
  r=await req('POST','/api/app/contest/register',{parentConsent:true},auth);
  assert.strictEqual(r.status,403,'unconfirmed parent blocked');
  const db=require('../db');await db.ensureReady();
  const user=await db.findUserByParentEmail('parent@example.com');await db.setParentEmailConfirmed(user.id);
  r=await req('POST','/api/app/contest/register',{parentConsent:true},auth);
  assert.strictEqual(r.j.registered,true);console.log('ok contest registration separate + explicit + confirmed');
  r=await req('POST','/api/app/token/refresh',{refreshToken:refresh});assert(r.j.accessToken);
  const old=await req('POST','/api/app/token/refresh',{refreshToken:refresh});assert.strictEqual(old.status,401);
  console.log('ok refresh rotates, old refresh dead');
  // Web connect flow
  r=await req('POST','/api/app/connect/parent-login',{parentEmail:'parent@example.com',password:'password123'});
  assert.strictEqual(r.j.children.length,1);const cookie=r.cookie.split(';')[0];
  r=await req('POST','/api/app/connect/approve',{userId:user.id,deviceName:'Tablet'},{Cookie:cookie});
  assert(r.j.code&&r.j.deepLink.startsWith('primi-tricks://'));
  const code=r.j.code;
  r=await req('POST','/api/app/connect/exchange',{code,deviceName:'Tablet'});assert(r.j.accessToken);
  const reused=await req('POST','/api/app/connect/exchange',{code});assert.strictEqual(reused.status,401);
  console.log('ok web connect code one-time exchange');
  const tabletAuth={Authorization:'Bearer '+r.j.accessToken};
  r=await req('POST','/api/app/parent/disconnect',{userId:user.id},{Cookie:cookie});assert.strictEqual(r.j.ok,true);
  r=await req('GET','/api/app/me',null,tabletAuth);assert.strictEqual(r.status,401);
  console.log('ok parent disconnect revokes app devices');
  console.log('ALL SHARED ACCOUNT TESTS PASSED');
 }catch(e){console.error(log);throw e;}finally{child.kill();}
})().catch(e=>{console.error(e);process.exit(1);});
