const fs=require('fs');const path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','public','drill-pack.html'),'utf8');
function label(solved,total,next,lockedLeft,freeSignup){return next?'Next: Problem '+next:(solved>=total?'Pack complete!':(lockedLeft?(freeSignup?'Next: claim free pack':'Next: unlock full pack'):'Keep going: '+solved+' of '+total+' solved'))}
const cases=[[1,50,null,true,false,'Next: unlock full pack'],[1,40,null,true,true,'Next: claim free pack'],[1,50,2,true,false,'Next: Problem 2'],[50,50,null,false,false,'Pack complete!'],[49,50,null,false,false,'Keep going: 49 of 50 solved']];
for(const [s,t,n,l,f,want] of cases){const got=label(s,t,n,l,f);if(got!==want)throw new Error(got+' !== '+want)}
if(!html.includes("solved>=total?'Pack complete!'"))throw new Error('Pack complete is not guarded by all solved');
if(html.includes("next?'Next: Problem '+next.n:'Pack complete!'"))throw new Error('old one-solved pack complete wording remains');
console.log('drill progress wording PASS');
