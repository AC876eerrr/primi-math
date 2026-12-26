// Shared Primi Math account merge rules for Primi Tricks app sync.
// Server is source of truth. Stars/XP never go down; settings last-write wins.
function num(v, d=0){ const n=Number(v); return Number.isFinite(n)?n:d; }
function mergeProgress(server={}, client={}){
  const s=server||{}, c=client||{};
  const stars={...(s.stars||{})};
  for(const [k,v] of Object.entries(c.stars||{})) stars[k]=Math.max(num(stars[k]), Math.min(3,Math.max(0,num(v))));
  const cosmetics=[...new Set([...(s.cosmetics||[]),...(c.cosmetics||[])].map(String))];
  const clientNewer = String(c.updatedAt||'') >= String(s.updatedAt||'');
  const pick=(key,fallback)=> clientNewer && c[key]!==undefined ? c[key] : (s[key]!==undefined?s[key]:fallback);
  return {
    level: Math.max(num(s.level,1), num(c.level,1)),
    trick: Math.max(num(s.trick), num(c.trick)),
    stars,
    sparkles: Math.max(num(s.sparkles), num(c.sparkles)),
    // Prime XP is ledger-only on server; client value is display hint, never trusted as balance.
    settings: pick('settings', {}),
    language: pick('language','en'),
    buddy: pick('buddy', null),
    cosmetics,
    equipped: pick('equipped', {}),
    updatedAt: clientNewer ? (c.updatedAt||s.updatedAt||null) : (s.updatedAt||c.updatedAt||null),
  };
}
function validateXpAward(kind, amount){
  const caps={'trick-mastery':1,'level-test':1,'boss-win':2,'final-test':3};
  return Number.isInteger(amount) && amount>0 && amount<=(caps[kind]||0);
}
module.exports={mergeProgress, validateXpAward};
