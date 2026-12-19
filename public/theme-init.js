/* Apply saved themes and the active holiday before first paint.
   This compact resolver mirrors the holiday engine in app.js so
   switching tabs never flashes the old theme. Preview parameters
   work only on the test site and localhost, matching app.js. */
(function () {
  var root = document.documentElement;
  try {
    var theme = window.localStorage.getItem('primi-theme');
    root.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    var xp = window.localStorage.getItem('primi-xp-theme');
    if (['ocean', 'sunset', 'violet', 'rose', 'gold', 'mint'].indexOf(xp) !== -1) root.setAttribute('data-xp-theme', xp);
    else root.removeAttribute('data-xp-theme');
  } catch (e) { root.setAttribute('data-theme', 'dark'); }

  var TABLE = {
    'lunar-new-year': {2026:'2026-02-17',2027:'2027-02-06',2028:'2028-01-26'},
    easter: {2026:'2026-04-05',2027:'2027-03-28',2028:'2028-04-16'},
    'mid-autumn': {2026:'2026-09-25',2027:'2027-09-15',2028:'2028-10-03'},
    diwali: {2026:'2026-11-08',2027:'2027-10-29',2028:'2028-10-17'},
    hanukkah: {2026:['2026-12-04','2026-12-12'],2027:['2027-12-24','2028-01-01'],2028:['2028-12-12','2028-12-20']}
  };
  /* id, name, level, solemn, date spec, colors, greeting */
  var THEMES = [["new-year","New Year",1,0,"f:1-1:0:1",["#050816","#101735","#FFD166","#C0C8FF","#FF6B9D","rgba(255,209,102,.28)"],"Happy New Year from Primi Math"],["mlk-day","Martin Luther King Jr. Day",2,1,"n:1:1:3",["#0A1020","#141E33","#E8C468","#F5F0DC","#7FB3FF","rgba(232,196,104,.18)"],"Honoring Dr. Martin Luther King Jr."],["groundhog-day","Groundhog Day",2,0,"f:2-2",["#0B1626","#16263D","#8ED8FF","#FFD166","#FFFFFF","rgba(142,216,255,.22)"],"Will the groundhog see a prime shadow?"],["lunar-new-year","Lunar New Year",1,0,"t:lunar-new-year:2:2",["#24060A","#3A0D14","#FFD166","#FF4D4D","#FF9F68","rgba(255,77,77,.30)"],"Happy Lunar New Year"],["valentines-day","Valentine's Day",1,0,"f:2-14:3:1",["#220713","#38101F","#FF5C8A","#FFB3C7","#FFD166","rgba(255,92,138,.30)"],"Primes make the perfect pair"],["presidents-day","Presidents' Day",2,0,"n:2:1:3",["#081226","#12213F","#FF6B6B","#FFFFFF","#5B8CFF","rgba(91,140,255,.24)"],"Happy Presidents' Day"],["pi-day","Pi Day",1,0,"f:3-14:2:1",["#071A1C","#0E2E30","#2DD4BF","#FFD166","#FF8FAB","rgba(45,212,191,.30)"],"Happy Pi Day: 3.1415926535"],["st-patricks-day","St. Patrick's Day",1,0,"f:3-17:3:1",["#041A10","#0B2E1D","#35E08A","#FFD166","#8FF5C0","rgba(53,224,138,.30)"],"Lucky primes and golden answers"],["first-day-spring","First Day of Spring",2,0,"f:3-20:0:2",["#0B1D16","#173326","#7EE787","#FFB7D5","#FFD166","rgba(126,231,135,.26)"],"Spring is here, primes are blooming"],["easter","Easter",1,0,"t:easter:3:1",["#191426","#2A2140","#FFB7D5","#A7F3D0","#FFD166","rgba(255,183,213,.30)"],"Happy Easter and happy problem solving"],["april-fools","April Fools' Day",2,0,"f:4-1",["#160B2E","#26124A","#B388FF","#FFD166","#4DE3FF","rgba(179,136,255,.28)"],"No trick problems today, only playful primes"],["earth-day","Earth Day",2,0,"f:4-22",["#061A1A","#0D2E2A","#35E0B0","#5B8CFF","#B7F36D","rgba(53,224,176,.26)"],"Happy Earth Day"],["cinco-de-mayo","Cinco de Mayo",1,0,"f:5-5:2:1",["#1D0714","#33102A","#FF5C8A","#FFD166","#35E0B0","rgba(255,92,138,.30)"],"Happy Cinco de Mayo"],["mothers-day","Mother's Day",2,0,"n:5:0:2",["#21101E","#351A32","#FF9EC7","#FFD166","#C4B5FD","rgba(255,158,199,.28)"],"Happy Mother's Day"],["memorial-day","Memorial Day",2,1,"l:5:1",["#081226","#12213F","#E8C468","#FFFFFF","#FF6B6B","rgba(91,140,255,.18)"],"Remembering and honoring those who served"],["juneteenth","Juneteenth",2,0,"f:6-19",["#120A0A","#241414","#FFD166","#35E08A","#FF5C5C","rgba(255,209,102,.26)"],"Happy Juneteenth"],["fathers-day","Father's Day",2,0,"n:6:0:3",["#071626","#102A42","#38BDF8","#FFD166","#7EE787","rgba(56,189,248,.26)"],"Happy Father's Day"],["first-day-summer","First Day of Summer",2,0,"f:6-21:0:2",["#062033","#0B3550","#FFD166","#38BDF8","#FF8FAB","rgba(255,209,102,.28)"],"Summer starts with sunshine and primes"],["independence-day","Independence Day",1,0,"f:7-4:3:0",["#050B24","#101C46","#FF5C5C","#FFFFFF","#5B8CFF","rgba(91,140,255,.34)"],"Happy Fourth of July"],["labor-day","Labor Day",2,0,"n:9:1:1",["#0A1428","#172744","#FF8FAB","#FFFFFF","#5B8CFF","rgba(91,140,255,.24)"],"Happy Labor Day"],["patriot-day","Patriot Day",2,1,"f:9-11:0:0",["#0A1020","#151F33","#C9D4E3","#FFFFFF","#7FB3FF","rgba(201,212,227,.14)"],"We remember September 11"],["mid-autumn","Mid-Autumn Festival",1,0,"t:mid-autumn:2:1",["#070D2B","#141B4D","#FFD166","#FF9F68","#C0C8FF","rgba(255,209,102,.32)"],"Happy Mid-Autumn Festival"],["first-day-fall","First Day of Fall",2,0,"f:9-22:0:2",["#1E1006","#33200F","#FF9F43","#FFD166","#E4572E","rgba(255,159,67,.28)"],"Fall leaves and fresh problems"],["yom-kippur","Yom Kippur",2,1,"f:10-11:0:0",["#0B1220","#182238","#C9D4E3","#FFFFFF","#E8C468","rgba(201,212,227,.14)"],"Wishing you an easy fast"],["diwali","Diwali",1,0,"t:diwali:2:1",["#160726","#2A0F45","#FFD166","#FF5C8A","#B388FF","rgba(255,209,102,.34)"],"Happy Diwali, festival of lights"],["halloween","Halloween",1,0,"f:10-31:6:0",["#12051F","#24103D","#FF8A00","#B388FF","#B7F36D","rgba(255,138,0,.34)"],"Happy Halloween, haunted primes are out"],["veterans-day","Veterans Day",2,1,"f:11-11",["#081226","#12213F","#E8C468","#FFFFFF","#FF6B6B","rgba(91,140,255,.18)"],"Thank you to our veterans"],["fibonacci-day","Fibonacci Day",3,0,"f:11-23:0:0",["#171106","#2B1E0B","#FFD166","#B7F36D","#FF9F68","rgba(255,209,102,.26)"],"1, 1, 2, 3, 5, 8, 13"],["thanksgiving","Thanksgiving",1,0,"g",["#1E1006","#38200E","#FF9F43","#FFD166","#C7512C","rgba(255,159,67,.34)"],"Happy Thanksgiving from Primi Math"],["first-day-winter","First Day of Winter",2,0,"f:12-21:0:2",["#071426","#10263F","#8ED8FF","#FFFFFF","#C0C8FF","rgba(142,216,255,.28)"],"Winter is here, snowflake primes and all"],["hanukkah","Hanukkah",1,0,"r:hanukkah",["#06122E","#102452","#8ED8FF","#FFD166","#FFFFFF","rgba(142,216,255,.34)"],"Happy Hanukkah"],["christmas","Christmas",1,0,"w:12-18:12-26",["#061A12","#0E2E20","#FFD166","#FF5C5C","#35E08A","rgba(53,224,138,.34)"],"Merry Christmas from Primi Math"],["kwanzaa","Kwanzaa",2,0,"k",["#120A0A","#241414","#FFD166","#35E08A","#FF5C5C","rgba(255,209,102,.28)"],"Happy Kwanzaa"],["new-years-eve","New Year's Eve",1,0,"f:12-31:0:0",["#050816","#101735","#FFD166","#C0C8FF","#FF6B9D","rgba(255,209,102,.36)"],"Counting down to midnight Central Time"],["winter-blend","Christmas and Hanukkah and Kwanzaa",1,0,"x",["#071426","#12283F","#FFD166","#FF5C5C","#35E08A","rgba(255,209,102,.34)"],"Celebrating Christmas and Hanukkah and Kwanzaa"]];
  function pad(n){return String(n).padStart(2,'0');}
  function key(y,m,d){return y+'-'+pad(m)+'-'+pad(d);}
  function parseKey(k){var p=k.split('-').map(Number);return Date.UTC(p[0],p[1]-1,p[2]);}
  function addDays(k,n){var d=new Date(parseKey(k)+n*86400000);return key(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate());}
  function centralToday(){
    var parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    var o={};parts.forEach(function(p){o[p.type]=p.value;});return o.year+'-'+o.month+'-'+o.day;
  }
  function nthWeekday(y,m,wd,n){var first=new Date(Date.UTC(y,m-1,1));var delta=(wd-first.getUTCDay()+7)%7;return key(y,m,1+delta+(n-1)*7);}
  function lastWeekday(y,m,wd){var last=new Date(Date.UTC(y,m,0));var delta=(last.getUTCDay()-wd+7)%7;return key(y,m,last.getUTCDate()-delta);}
  function occurrence(t,y){
    var p=t[4].split(':'),start,end,d;
    if(p[0]==='x')return null;
    if(p[0]==='r'){var r=TABLE[p[1]][y];if(!r)return null;start=r[0];end=r[1];}
    else if(p[0]==='k'){start=key(y,12,26);end=key(y+1,1,1);}
    else if(p[0]==='w'){start=key(y,12,18);end=key(y,12,26);}
    else{
      if(p[0]==='f'){var md=p[1].split('-').map(Number);d=key(y,md[0],md[1]);}
      else if(p[0]==='n')d=nthWeekday(y,Number(p[1]),Number(p[2]),Number(p[3]));
      else if(p[0]==='l')d=lastWeekday(y,Number(p[1]),Number(p[2]));
      else if(p[0]==='t'){d=TABLE[p[1]][y];if(!d)return null;}
      else if(p[0]==='g')d=nthWeekday(y,11,4,4);
      var before,after;
      if(p[0]==='g'){before=3;after=3;}
      else if(p.length>2&&p[0]!=='n'&&p[0]!=='l'){before=Number(p[2]);after=Number(p[3]);}
      else{before=t[2]===1?3:t[2]===2?1:0;after=t[2]===1?1:t[2]===2?1:0;}
      start=addDays(d,-before);end=addDays(d,after);
    }
    return {theme:t,start:start,end:end};
  }
  function activeFor(dateKey){
    var year=Number(dateKey.slice(0,4)),hits=[];
    THEMES.forEach(function(t){[year-1,year,year+1].forEach(function(y){var o=occurrence(t,y);if(o&&dateKey>=o.start&&dateKey<=o.end)hits.push(o);});});
    if(!hits.length)return null;
    function pick(id){return hits.filter(function(h){return h.theme[0]===id;})[0];}
    var ids=hits.map(function(h){return h.theme[0];});
    var winter=['christmas','hanukkah','kwanzaa'].filter(function(id){return ids.indexOf(id)!==-1;});
    if(ids.indexOf('new-years-eve')!==-1)return pick('new-years-eve');
    if(winter.length>1&&ids.indexOf('new-year')===-1){
      var blend=THEMES.filter(function(t){return t[0]==='winter-blend';})[0].slice();
      var names=winter.map(function(id){return pick(id).theme[1];});
      blend[1]=names.join(' and ');blend[6]='Celebrating '+names.join(' and ');
      return {theme:blend,start:dateKey,end:dateKey};
    }
    hits.sort(function(a,b){
      var as=a.theme[3]?0:1,bs=b.theme[3]?0:1;
      if(as!==bs)return as-bs;
      if(a.theme[2]!==b.theme[2])return a.theme[2]-b.theme[2];
      return (parseKey(a.end)-parseKey(a.start))-(parseKey(b.end)-parseKey(b.start));
    });
    return hits[0];
  }
  try{
    var host=window.location.hostname;
    var previewAllowed=/^(localhost|127\.0\.0\.1)$/.test(host)||/primi-math-test/.test(host);
    var params=new URLSearchParams(window.location.search);
    var previewId=previewAllowed?params.get('holidayPreview'):null;
    var previewDate=previewAllowed?params.get('holidayDate'):null;
    var today=centralToday(),active=null;
    if(previewId){
      var found=THEMES.filter(function(t){return t[0]===previewId;})[0];
      if(found)active={theme:found,start:today,end:today};
    }else if(previewDate&&/^\d{4}-\d{2}-\d{2}$/.test(previewDate))active=activeFor(previewDate);
    else active=activeFor(today);
    var enabled=true;
    try{enabled=window.localStorage.getItem('primi-holiday-theme')!=='off';}catch(e){}
    if(active&&enabled){
      var t=active.theme;
      root.classList.add('holiday-on','holiday-level-'+t[2]);
      if(t[3])root.classList.add('holiday-solemn');
      root.setAttribute('data-holiday',t[0]);
      root.setAttribute('data-holiday-level',String(t[2]));
      root.setAttribute('data-holiday-name',t[1]);
      var vars=['--h-bg','--h-panel','--h-accent','--h-accent-2','--h-accent-3','--h-glow'];
      vars.forEach(function(name,i){root.style.setProperty(name,t[5][i]);});
      root.style.setProperty('--h-early-banner',JSON.stringify(t[1]+': '+t[6]+'.'));
      root.style.setProperty('--h-early-chip',JSON.stringify(t[6]));
      var contestDates=['2027-02-20','2027-05-15','2027-09-11'];
      if((contestDates.indexOf(previewDate||today)!==-1&&!previewId)||/\/organizer\.html$/.test(window.location.pathname))root.classList.add('holiday-calm');
      window.__primiHolidayEarly={id:t[0],name:t[1],level:t[2],date:previewDate||today};
    }else if(active&&!enabled){
      root.classList.add('holiday-off');
    }
  }catch(e){}
})();
