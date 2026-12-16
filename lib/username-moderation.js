// username-moderation.js — server-side moderation for public names.
//
// Anderson, Dec 13, 2026: offensive, real-name, and inappropriate
// usernames should be banned. Public standings show username and grade
// only, so the username is the one public identifier a student picks.
//
// Rules (zero cost, no external service, curated list below):
// 1. Offensive terms: profanity, slurs, sexual terms, and hate terms
//    are blocked after normalization, so leetspeak (f4ck, sh1t) and
//    separator tricks (f_u_c_k, f.u.c.k) do not slip through.
// 2. Impersonation: reserved words (admin, organizer, primimath,
//    official, support, moderator, anderson, founder, aops,
//    brilliant, ...) are blocked as a whole name, a name segment, or
//    a prefix/suffix (aopsfan, fanofaops).
// 3. Real names: a username that matches the student's own first and
//    last name (from the registration form) is blocked in any order
//    or concatenation. Near-full forms count too, including a
//    truncated full name with an extra letter appended, so
//    dropping the final letter and adding a different one does not
//    slip through. A generic firstname_lastname pattern is also
//    blocked unless a segment is a common handle word (math, prime,
//    fan, kid, dragon, ...), so prime_fan and math_kid pass while
//    john_smith does not. A single first name alone (ethan) passes,
//    matching the existing roster.
// Sponsor display names use the offensive and impersonation checks
// only: a family or business name is legitimate there, and a sponsor
// could genuinely be AoPS or Brilliant, so those two are allowed for
// sponsors while primimath/anderson/admin/official claims are not.
//
// Full-name blocks get a clear error so students know to pick a
// handle; offensive/impersonation errors never say which rule matched.

'use strict';

// Strong terms: blocked as a substring of the normalized name. These
// have essentially no innocent embedding in a kids' math handle.
const STRONG_TERMS = [
  // profanity
  'fuck', 'motherfuck', 'shit', 'bullshit', 'bitch', 'cunt',
  'bastard', 'asshole', 'arsehole', 'dumbass', 'jackass', 'smartass',
  'goddamn', 'wanker', 'twat', 'douchebag', 'cocksucker', 'ballsack',
  'piss off', 'pissed',
  // slurs
  'nigger', 'nigga', 'faggot', 'retard', 'chink', 'gook', 'spic',
  'wetback', 'beaner', 'kike', 'towelhead', 'raghead', 'sandnigger',
  'tranny', 'mongoloid', 'cripple', 'whore', 'slut',
  // sexual
  'porn', 'pussy', 'blowjob', 'handjob', 'dildo', 'masturbat',
  'orgasm', 'horny', 'penis', 'vagina', 'boobs', 'titties', 'titty',
  'rapist', 'molester', 'pedophile', 'pedo', 'sexoffender',
  'onlyfans',
  // hate / extremist
  'nazi', 'hitler', 'whitepower', 'whitepride', 'heilhitler',
  'swastika', 'kkk', 'gaschamber', 'holocaustdenial',
  // drugs / self harm
  'cocaine', 'heroin', 'fentanyl', 'kys', 'killyourself',
  'suicide',
];

// Segment terms: blocked only when a whole segment (split on
// separators and digit runs) equals the term, because the substring
// appears inside innocent words (class, grape, analysis, sexton,
// raccoon, method, hello).
const SEGMENT_TERMS = new Set([
  'ass', 'arse', 'damn', 'hell', 'crap', 'piss', 'dick', 'cock',
  'prick', 'fag', 'dyke', 'homo', 'coon', 'sex', 'sexy', 'rape',
  'cum', 'anal', 'oral', 'boob', 'tits', 'tit', 'weed', 'meth',
  'drunk', 'kill', 'die', 'hate', 'stupid', 'idiot', 'loser',
  'fat', 'ugly', 'suck', 'sucks', 'sucker', 'jerk', 'perv',
  'creep', 'thot', 'simp', 'incel',
]);

// Impersonation / reserved. Blocked as whole name, segment, prefix,
// or suffix of the normalized name.
const RESERVED = [
  'admin', 'administrator', 'organizer', 'organiser', 'moderator',
  'official', 'support', 'primimath', 'anderson', 'founder',
  'aops', 'brilliant', 'webmaster', 'helpdesk',
  'customerservice', 'primi',
];
// Segment-only reserved: blocked as a whole segment but not as a
// prefix/suffix, so squareroot and contestkid still pass.
const RESERVED_SEGMENT_ONLY = new Set([
  'staff', 'system', 'root', 'owner', 'principal', 'teacher',
  'judge', 'referee', 'proctor', 'grader', 'contest', 'mod',
]);
// For sponsor display names these two may be genuine sponsors.
const SPONSOR_ALLOWED_RESERVED = new Set(['aops', 'brilliant']);

// Handle words that make an underscore name a handle, not a real name.
const HANDLE_WORDS = new Set([
  'math', 'maths', 'prime', 'primes', 'fan', 'kid', 'kids', 'queen',
  'king', 'star', 'dragon', 'wolf', 'tiger', 'panda', 'ninja',
  'wizard', 'genius', 'champ', 'champion', 'pro', 'master', 'coder',
  'code', 'pi', 'euler', 'gauss', 'newton', 'fibonacci', 'algebra',
  'geometry', 'number', 'numbers', 'problem', 'solver', 'thinker',
  'brain', 'brains', 'rocket', 'comet', 'galaxy', 'cosmic', 'super',
  'mega', 'ultra', 'epic', 'cool', 'smart', 'bright', 'swift',
  'brave', 'happy', 'lucky', 'magic', 'golden', 'silver', 'bronze',
  'crystal', 'diamond', 'ruby', 'emerald', 'phoenix', 'falcon',
  'eagle', 'shark', 'lion', 'bear', 'fox', 'owl', 'cat', 'dog',
  'puppy', 'kitty', 'bunny', 'frog', 'turtle', 'penguin', 'koala',
  'the', 'of', 'and', 'mr', 'mrs', 'ms', 'dr', 'sir', 'lord', 'lady',
  'captain', 'professor', 'doctor', 'agent', 'hunter', 'warrior',
  'knight', 'hero', 'legend', 'boss', 'chief', 'ace', 'wiz', 'whiz',
  'nerd', 'geek', 'gamer', 'player', 'runner', 'racer', 'speed',
  'turbo', 'power', 'force', 'storm', 'thunder', 'lightning', 'fire',
  'flame', 'ice', 'frost', 'shadow', 'dark', 'light', 'moon', 'sun',
  'solar', 'lunar', 'astro', 'orbit', 'quantum', 'vector', 'matrix',
  'angle', 'circle', 'square', 'cube', 'root', 'sum', 'product',
  'factor', 'fraction', 'decimal', 'integer', 'theorem', 'proof',
  'logic', 'puzzle', 'riddle', 'quest', 'adventure', 'explorer',
  'club', 'team', 'squad', 'crew', 'fam', 'family', 'friends',
]);

const LEET = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't',
  '8': 'b', '@': 'a', '$': 's', '!': 'i', '+': 't', '€': 'e',
};

// Lowercase, strip accents, map leetspeak to letters. Keeps
// separators so segments can still be split afterwards.
function normalizeRaw(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split('')
    .map((ch) => LEET[ch] || ch)
    .join('');
}

// Letters only, separators and digits removed: f_u_c_k -> fuck.
function compact(value) {
  return normalizeRaw(value).replace(/[^a-z]/g, '');
}

// Collapse letter runs: fffuuuck -> fuck, shiiit -> shit.
function collapseRuns(s) {
  return s.replace(/(.)\1+/g, '$1');
}

// Segments split on separators and digit runs, leet-normalized.
function segments(value) {
  return normalizeRaw(value)
    .split(/[^a-z]+/)
    .filter(Boolean);
}

function containsStrongTerm(name) {
  const flat = compact(name);
  const collapsed = collapseRuns(flat);
  return STRONG_TERMS.some((term) => {
    const t = compact(term);
    if (flat.includes(t)) return true;
    // Repeated-letter variants (fffuck, shiiit) match on the
    // collapsed form, but only for terms with no double letters of
    // their own: collapsing kkk to k or boobs to bobs would block
    // innocent names containing those letters.
    return collapseRuns(t) === t && collapsed.includes(t);
  });
}

function containsSegmentTerm(name) {
  return segments(name).some(
    (seg) => SEGMENT_TERMS.has(seg) || SEGMENT_TERMS.has(collapseRuns(seg))
  );
}

function containsReserved(name, allowSponsorBrands) {
  const flat = compact(name);
  const segs = segments(name);
  if (segs.some((seg) => RESERVED_SEGMENT_ONLY.has(seg))) return true;
  return RESERVED.some((word) => {
    if (allowSponsorBrands && SPONSOR_ALLOWED_RESERVED.has(word)) return false;
    return (
      flat === word ||
      flat.startsWith(word) ||
      flat.endsWith(word) ||
      segs.includes(word)
    );
  });
}

// Real-name check for usernames. studentName is the full name from
// the registration form when available.
function looksLikeRealName(username, studentName) {
  const flat = compact(username);
  const segs = segments(username);

  if (studentName) {
    const parts = segments(studentName).filter((p) => p.length >= 2);
    if (parts.length >= 2) {
      const first = parts[0];
      const last = parts[parts.length - 1];
      const fullA = first + last;
      const fullB = last + first;
      // Near-full concatenations count too: dropping the last letter
      // or two still shows the real name. Appending an extra letter
      // to such a form counts as well, so a truncated name with a
      // swapped-in final letter is still blocked. The core left
      // after stripping the appended letter must pass the same
      // checks as an exact username, which keeps a single first
      // name plus a letter (ethanx) allowed. Two appended letters
      // are stripped only for near-full cores, so an innocent word
      // that happens to share three letters with the surname
      // (johnsmile for a John Smith) still passes.
      const matchesCore = (core, nearFullOnly) => {
        const nearFull = (full) =>
          core.length >= full.length - 2 &&
          core.length > first.length &&
          core.length > last.length &&
          full.startsWith(core);
        const firstPlusLastPrefix =
          core.startsWith(first) && core.length >= first.length + 3 &&
          last.startsWith(core.slice(first.length));
        const lastPlusFirstPrefix =
          core.startsWith(last) && core.length >= last.length + 3 &&
          first.startsWith(core.slice(last.length));
        if (nearFullOnly) {
          // Stricter for two appended letters: the core must show
          // at least four letters of the second name, not just
          // three, or johnsmile would match a John Smith.
          const firstPlusNearLast =
            core.startsWith(first) &&
            core.length >= first.length + 4 &&
            core.length >= fullA.length - 2 &&
            last.startsWith(core.slice(first.length));
          const lastPlusNearFirst =
            core.startsWith(last) &&
            core.length >= last.length + 4 &&
            core.length >= fullB.length - 2 &&
            first.startsWith(core.slice(last.length));
          return (
            core.includes(fullA) ||
            core.includes(fullB) ||
            firstPlusNearLast ||
            lastPlusNearFirst
          );
        }
        return (
          core.includes(fullA) ||
          core.includes(fullB) ||
          nearFull(fullA) ||
          nearFull(fullB) ||
          firstPlusLastPrefix ||
          lastPlusFirstPrefix
        );
      };
      if (
        matchesCore(flat, false) ||
        matchesCore(flat.slice(0, -1), false) ||
        matchesCore(flat.slice(0, -2), true) ||
        (segs.includes(first) && segs.includes(last))
      ) {
        return true;
      }
    }
  }

  // Generic firstname_lastname / firstname.lastname / Firstname
  // Lastname pattern: exactly two letter segments, both name-length,
  // neither a handle word. Trailing digits already split away, so
  // john_smith42 is caught too. One segment (ethan, mathkid42) or a
  // handle word (prime_fan, math_kid) passes.
  if (segs.length === 2) {
    const [a, b] = segs;
    if (
      a.length >= 2 && b.length >= 2 &&
      !HANDLE_WORDS.has(a) && !HANDLE_WORDS.has(b)
    ) {
      return true;
    }
  }
  return false;
}

// True when the username may be used. Never explains why not.
function isUsernameAllowed(username, options) {
  return usernameBlockReason(username, options) === null;
}

// 'real-name' when the full-name rule blocked it, 'generic' for
// offensive/impersonation blocks (the exact rule stays hidden), or
// null when allowed. The real-name check runs before reserved words
// so Anderson Cheng trying anderson_cheng is told the real reason
// (full name) instead of getting the generic impersonation error.
function usernameBlockReason(username, options) {
  const studentName = options && options.studentName;
  const name = String(username || '').trim();
  if (!name) return 'generic';
  if (containsStrongTerm(name)) return 'generic';
  if (containsSegmentTerm(name)) return 'generic';
  if (looksLikeRealName(name, studentName)) return 'real-name';
  if (containsReserved(name, false)) return 'generic';
  return null;
}

// Sponsor display names: family and business names are legitimate,
// so no real-name rule, and AoPS / Brilliant may genuinely sponsor.
// Offensive terms and Primi Math impersonation still blocked.
function isSponsorNameAllowed(displayName) {
  const name = String(displayName || '').trim();
  if (!name) return false;
  if (containsStrongTerm(name)) return false;
  if (containsSegmentTerm(name)) return false;
  if (containsReserved(name, true)) return false;
  return true;
}

module.exports = {
  isUsernameAllowed,
  usernameBlockReason,
  isSponsorNameAllowed,
  // Exported for tests and the existing-roster check.
  _internals: { compact, segments, looksLikeRealName },
};
