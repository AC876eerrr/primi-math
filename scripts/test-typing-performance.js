const fs = require('fs');
const assert = require('assert');
const app = fs.readFileSync('public/app.js', 'utf8');
const css = fs.readFileSync('public/styles.css', 'utf8');
assert(app.includes('typedVisible') && app.includes('setTimeout(typedStep, delay)'), 'hero typing timer/offscreen');
assert(app.includes('ci = Math.min(phrase.length, ci + 1)'), 'types exactly one character');
assert(app.includes('ci = Math.max(0, ci - 1)'), 'deletes exactly one character');
assert(app.includes('delay = 68') && app.includes('delay = 36') && app.includes('delay = 1900') && app.includes('delay = 480'), 'readable type/delete/pause timing');
assert(css.includes('.typed-text{display:inline-block;flex:0 1 38ch;width:min(92vw,38ch);min-height:1.7em;text-align:left'), 'fixed left-aligned typing box');
assert(css.includes('.typed-wrap{min-height:2.7em}'), 'mobile reserved typing height');
// Sequence simulation with the shipped timing constants: every visible
// change differs by one character, full phrase pauses, blank pauses.
const phrases=['Free math contests for grades 4 to 8','15 problems. 30 minutes. Pure speed.'];
let pi=0,ci=0,deleting=false,last='',delays=[];
for(let step=0;step<220;step++){
  const phrase=phrases[pi]; let delay;
  if(!deleting){ci=Math.min(phrase.length,ci+1); if(ci===phrase.length){deleting=true;delay=1900;}else delay=68;}
  else{ci=Math.max(0,ci-1); if(ci===0){deleting=false;pi=(pi+1)%phrases.length;delay=480;}else delay=36;}
  const text=phrases[pi===0&&deleting?0:pi].slice(0,ci);
  if(step>0 && text!==last) assert(Math.abs(text.length-last.length)===1,'one-char visible change');
  delays.push(delay); last=text;
}
assert(delays.includes(1900)&&delays.includes(480),'full and blank pauses occur');
assert(app.includes('now - lastFrame >= 33'), 'holiday canvas 30fps cap');
assert(!app.includes('ctx.shadowBlur'), 'no per-particle canvas shadow blur');
assert(app.includes('mobile ? 20 : 36'), 'reduced holiday particles');
assert(app.includes("window.innerWidth < 640 ? 34 : 44"), 'reduced snow globe flakes');
assert(css.includes('.typed-wrap{contain:layout style'), 'typing layout containment');
assert(css.includes('@media(max-width:900px),(pointer:coarse)'), 'mobile paint reductions');
assert(!css.includes('.float-symbol{position:absolute;font-family:"Bricolage Grotesque",sans-serif;font-weight:800;font-variant-numeric:tabular-nums;opacity:.11;animation:floaty linear infinite;will-change:transform}') || css.includes('.float-symbol{will-change:auto}'), 'floating primes no permanent will-change');
console.log('typing performance tests passed');
