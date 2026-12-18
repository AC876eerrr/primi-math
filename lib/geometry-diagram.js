'use strict';
/* Annotated geometry solution diagrams.
   Structured spec in, SVG out. inferGeometryDiagram builds a spec from
   prompt + solution text only for post-submit/review rendering, so a
   generated annotation can never leak an answer before submission.
   Stored workingDiagram SVG always wins over a generated diagram. */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const GEO = /\b(triangle|square|rectangle|circle|polygon|angle|perimeter|area|radius|diameter|chord|tangent|sector|arc|parallel|perpendicular|coordinate|graph|grid|diagonal|hypotenuse|trapezoid|parallelogram|rhombus|hexagon|pentagon|octagon|cube|prism|cylinder|cone|sphere|volume|surface area|length|width|height|distance|point|line|segment|vertex|vertices)\b/i;
function isGeometry(p) {
  const t = String((p && (p.topic || p.skill)) || '');
  if (/geometry/i.test(t)) return true;
  return GEO.test(String((p && p.prompt) || '') + ' ' + String((p && (p.working || p.solution)) || ''));
}
function nums(text) {
  return [...String(text || '').replace(/\$[^$]*\$/g, ' ').matchAll(/(?<![\w.])(\d+(?:\.\d+)?)(?![\w.])/g)].map(m => m[1]).filter((v,i,a)=>a.indexOf(v)===i).slice(0,4);
}
function labels(text) {
  const m = String(text || '').match(/\b([A-Z]{3,5})\b/);
  return m ? [...m[1]] : ['A','B','C','D'];
}
function text(x,y,s,size=13,anchor='middle',fill='#1e3a5f',weight='') {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" font-family="sans-serif" fill="${fill}"${weight?` font-weight="${weight}"`:''}>${esc(s)}</text>`;
}
function ticks(x,y,n=1,vertical=false) {
  let out='';
  for(let i=0;i<n;i++){ const o=(i-(n-1)/2)*7;
    out += vertical ? `<line x1="${x-5}" y1="${y+o}" x2="${x+5}" y2="${y+o}" stroke="#dc2626" stroke-width="2"/>`
                    : `<line x1="${x+o}" y1="${y-5}" x2="${x+o}" y2="${y+5}" stroke="#dc2626" stroke-width="2"/>`;
  } return out;
}
function rightMark(x,y,dx=1,dy=-1){ return `<polyline points="${x+dx*16},${y} ${x+dx*16},${y+dy*16} ${x},${y+dy*16}" fill="none" stroke="#dc2626" stroke-width="2"/>`; }
function angleArc(x,y,r,a1,a2,label){
  const p=a=>[x+r*Math.cos(a*Math.PI/180),y+r*Math.sin(a*Math.PI/180)];
  const [x1,y1]=p(a1),[x2,y2]=p(a2),[lx,ly]=p((a1+a2)/2);
  return `<path d="M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="#dc2626" stroke-width="2"/>`+(label?text(x+(lx-x)*1.7,y+(ly-y)*1.7+4,label,12):'');
}
function svg(body,caption,w=300,h=215){
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px" role="img" aria-label="${esc(caption)}"><rect x="1" y="1" width="${w-2}" height="${h-2}" rx="10" fill="#eff6ff" stroke="#bfdbfe"/>${body}${text(w/2,h-10,caption,12)}</svg>`;
}
/* spec: {kind, labels, lengths, angles, caption, points} */
function renderGeometryDiagram(spec) {
  const s = spec || {}, L = s.labels && s.labels.length ? s.labels : ['A','B','C','D'];
  const n = s.lengths || [], cap = s.caption || 'Marked diagram for the solution';
  const ink='#1e3a5f', red='#dc2626', fill='#dbeafe';
  switch(s.kind){
    case 'coordinate': {
      let g='';
      for(let i=0;i<=6;i++){ g+=`<line x1="${55+i*35}" y1="25" x2="${55+i*35}" y2="165" stroke="#bfdbfe"/><line x1="55" y1="${25+i*23.3}" x2="265" y2="${25+i*23.3}" stroke="#bfdbfe"/>`; }
      const pts=(s.points&&s.points.length?s.points:[[0,0],[4,1],[2,5]]).slice(0,5);
      const xy=pts.map(p=>[55+Math.max(0,Math.min(6,p[0]))*35,165-Math.max(0,Math.min(6,p[1]))*23.3]);
      g+=`<polyline points="${xy.map(p=>p.join(',')).join(' ')}" fill="rgba(59,130,246,.18)" stroke="${ink}" stroke-width="2"/>`;
      xy.forEach((p,i)=>{ g+=`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${red}"/>`+text(p[0]+10,p[1]-8,(L[i]||'')+` (${pts[i][0]}, ${pts[i][1]})`,11,'start'); });
      g+=`<line x1="45" y1="165" x2="275" y2="165" stroke="${ink}" stroke-width="2"/><line x1="55" y1="175" x2="55" y2="15" stroke="${ink}" stroke-width="2"/>`+text(278,180,'x',13)+text(42,20,'y',13);
      return svg(g,cap);
    }
    case 'circle': {
      let g=`<circle cx="150" cy="100" r="72" fill="${fill}" stroke="${ink}" stroke-width="2"/><line x1="150" y1="100" x2="222" y2="100" stroke="${red}" stroke-width="2" stroke-dasharray="5 4"/><circle cx="150" cy="100" r="4" fill="${red}"/>`+text(150,92,'O',13)+text(186,90,n[0]?('r = '+n[0]):'radius',12)+text(222,92,L[0]||'A',13)+text(78,92,L[1]||'B',13)+`<line x1="78" y1="100" x2="222" y2="100" stroke="${ink}" stroke-width="1.5"/>`;
      if(/tangent/i.test(cap+s.note||'')) g+=`<line x1="222" y1="30" x2="222" y2="170" stroke="${ink}" stroke-width="2"/>`+rightMark(222,100,-1,-1);
      return svg(g,cap);
    }
    case 'triangle': {
      const right=/right|hypotenuse|pythag/i.test(cap+(s.note||''));
      let g= right
        ? `<polygon points="70,160 235,160 70,45" fill="${fill}" stroke="${ink}" stroke-width="2"/>`+rightMark(70,160,1,-1)
        : `<polygon points="150,35 55,165 245,165" fill="${fill}" stroke="${ink}" stroke-width="2"/>`;
      const pts=right?[[70,160],[235,160],[70,45]]:[[150,35],[55,165],[245,165]];
      pts.forEach((p,i)=>{ g+=`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${red}"/>`+text(p[0]+(i===1?12:-10),p[1]+(i===2?-8:16),L[i]||'',14); });
      if(n[0]) g+=text(152,182,n[0],13);
      if(n[1]) g+=text(right?52:92,right?105:105,n[1],13);
      if(n[2]) g+=text(right?168:205,right?92:105,n[2],13);
      if(s.angles&&s.angles[0]) g+=text(150,150,s.angles[0],12);
      return svg(g,cap);
    }
    case 'parallel': {
      let g=`<line x1="45" y1="70" x2="255" y2="70" stroke="${ink}" stroke-width="2"/><line x1="45" y1="145" x2="255" y2="145" stroke="${ink}" stroke-width="2"/><line x1="105" y1="185" x2="195" y2="30" stroke="${red}" stroke-width="2"/>`;
      g+=`<path d="M130 62 l10 8 l-10 8" fill="none" stroke="${red}" stroke-width="2"/><path d="M130 137 l10 8 l-10 8" fill="none" stroke="${red}" stroke-width="2"/>`;
      g+=text(258,74,L[0]||'A',13,'start')+text(258,149,L[1]||'B',13,'start')+text(150,58,'parallel lines',12)+angleArc(153,70,24,0,120,(s.angles||[])[0]||'');
      return svg(g,cap);
    }
    case 'solid': {
      let g=`<polygon points="85,65 190,65 225,35 120,35" fill="#bfdbfe" stroke="${ink}" stroke-width="2"/><rect x="85" y="65" width="105" height="95" fill="${fill}" stroke="${ink}" stroke-width="2"/><polygon points="190,65 225,35 225,130 190,160" fill="#93c5fd" stroke="${ink}" stroke-width="2"/><line x1="85" y1="160" x2="190" y2="65" stroke="${red}" stroke-width="2" stroke-dasharray="5 4"/>`;
      g+=text(137,180,n[0]||'length',12)+text(68,115,n[1]||'height',12)+text(218,92,n[2]||'width',12)+text(85,178,L[0]||'A',13)+text(190,178,L[1]||'B',13)+text(190,58,L[2]||'C',13);
      return svg(g,cap);
    }
    case 'grid': {
      let g='';
      for(let i=0;i<=6;i++){ g+=`<line x1="${60+i*30}" y1="30" x2="${60+i*30}" y2="150" stroke="${ink}"/><line x1="60" y1="${30+i*20}" x2="240" y2="${30+i*20}" stroke="${ink}"/>`; }
      g+=`<polyline points="60,150 150,150 150,90 240,90 240,30" fill="none" stroke="${red}" stroke-width="3"/><circle cx="60" cy="150" r="5" fill="${red}"/><circle cx="240" cy="30" r="5" fill="${red}"/>`+text(48,168,'start',12)+text(248,28,'end',12);
      return svg(g,cap);
    }
    default: { /* rectangle, square, polygon, trapezoid, parallelogram */
      const trap=/trapezoid/i.test(cap+(s.note||'')), para=/parallelogram|rhombus/i.test(cap+(s.note||''));
      const pts=trap?'95,45 205,45 245,160 55,160':para?'95,45 245,45 205,160 55,160':'65,45 235,45 235,160 65,160';
      let g=`<polygon points="${pts}" fill="${fill}" stroke="${ink}" stroke-width="2"/>`;
      if(!trap&&!para) g+=rightMark(65,160,1,-1)+rightMark(235,160,-1,-1);
      if(para) g+=ticks(150,45,1)+ticks(130,160,1)+ticks(75,102,2,true)+ticks(225,102,2,true);
      const corners=pts.split(' ').map(p=>p.split(',').map(Number));
      corners.forEach((p,i)=>{ g+=`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${red}"/>`+text(p[0]+(p[0]<150?-12:12),p[1]+(p[1]<100?-8:18),L[i]||'',14); });
      if(n[0]) g+=text(150,182,n[0],13);
      if(n[1]) g+=text(42,105,n[1],13);
      if(/diagonal/i.test(cap+(s.note||''))) g+=`<line x1="${corners[3][0]}" y1="${corners[3][1]}" x2="${corners[1][0]}" y2="${corners[1][1]}" stroke="${red}" stroke-width="2" stroke-dasharray="5 4"/>`;
      return svg(g,cap);
    }
  }
}
function inferSpec(p) {
  const prompt=String((p&&p.prompt)||''), sol=String((p&&(p.working||p.solution))||'');
  const all=prompt+' '+sol, low=all.toLowerCase();
  let kind='rectangle';
  if(/coordinate|graph|\( *-?\d+ *, *-?\d+ *\)|slope|midpoint/.test(low)) kind='coordinate';
  else if(/parallel|transversal/.test(low)) kind='parallel';
  else if(/circle|radius|diameter|chord|tangent|sector|arc\b/.test(low)) kind='circle';
  else if(/cube|prism|cylinder|cone|sphere|volume|surface area|solid/.test(low)) kind='solid';
  else if(/grid|dots|path|route/.test(low)) kind='grid';
  else if(/triangle|hypotenuse/.test(low)) kind='triangle';
  const pts=[...all.matchAll(/\( *(-?\d+(?:\.\d+)?) *, *(-?\d+(?:\.\d+)?) *\)/g)].map(m=>[Number(m[1]),Number(m[2])]);
  const angs=[...all.matchAll(/(\d+(?:\.\d+)?)\s*(?:°|degrees)/g)].map(m=>m[1]+'°');
  const shape=(low.match(/right triangle|triangle|square|rectangle|circle|trapezoid|parallelogram|polygon|hexagon|pentagon|cube|prism|cylinder|cone|sphere|coordinate grid|grid/)||['geometry figure'])[0];
  return {kind,labels:labels(all),lengths:nums(prompt).length?nums(prompt):nums(sol),angles:angs,points:pts,
    note:all,caption:'Marked '+shape+' diagram for the solution'};
}
/* Returns stored SVG if present, else a generated annotated diagram
   for geometry, else ''. Call only in post-submit/review payloads. */
function solutionDiagram(p) {
  if(p && p.workingDiagram) return p.workingDiagram;
  if(!isGeometry(p||{})) return '';
  return renderGeometryDiagram(inferSpec(p||{}));
}
module.exports={renderGeometryDiagram,inferSpec,isGeometry,solutionDiagram};
