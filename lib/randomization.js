'use strict';
const crypto = require('crypto');
function shuffled(values, randomInt = crypto.randomInt) {
  const out = values.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function positionalChoice(options) {
  return (options || []).some((o) => /\b(all|none) of the above\b|\b(both|either)\s+[A-E]\s+(and|or)\s+[A-E]\b|\b(choice|option)\s+[A-E]\b/i.test(String(o)));
}
function makeOrder(problems, randomInt = crypto.randomInt) {
  const sorted = problems.slice().sort((a,b)=>a.problemNumber-b.problemNumber);
  const questionOrder = [];
  for (let start = 0; start < sorted.length; start += 5) {
    questionOrder.push(...shuffled(sorted.slice(start, start + 5).map(p=>p.problemNumber), randomInt));
  }
  const choiceOrder = {};
  for (const p of sorted) {
    const options = JSON.parse(p.optionsJson || '[]');
    const indices = options.map((_,i)=>i);
    choiceOrder[String(p.problemNumber)] = positionalChoice(options) ? indices : shuffled(indices, randomInt);
  }
  return { version: 1, questionOrder, choiceOrder };
}
function validOrder(raw, problems) {
  let order;
  try { order = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw; } catch { return null; }
  if (!order || !Array.isArray(order.questionOrder) || !order.choiceOrder) return null;
  const nums = problems.map(p=>p.problemNumber).sort((a,b)=>a-b);
  if (order.questionOrder.length !== nums.length) return null;
  if (nums.some(n=>!order.questionOrder.includes(n))) return null;
  for (let start=0; start<nums.length; start+=5) {
    const block = new Set(nums.slice(start,start+5));
    if (!order.questionOrder.slice(start,start+5).every(n=>block.has(n))) return null;
  }
  for (const p of problems) {
    const options = JSON.parse(p.optionsJson || '[]');
    const idx = order.choiceOrder[String(p.problemNumber)];
    if (!Array.isArray(idx) || idx.length !== options.length || options.some((_,i)=>!idx.includes(i))) return null;
  }
  return order;
}
function identityOrder(problems) {
  const sorted = problems.slice().sort((a,b)=>a.problemNumber-b.problemNumber);
  return { version:1, questionOrder:sorted.map(p=>p.problemNumber), choiceOrder:Object.fromEntries(sorted.map(p=>[String(p.problemNumber), JSON.parse(p.optionsJson||'[]').map((_,i)=>i)])) };
}
function orderedProblems(problems, rawOrder) {
  const order = validOrder(rawOrder, problems) || identityOrder(problems);
  const byNumber = new Map(problems.map(p=>[p.problemNumber,p]));
  return order.questionOrder.map((originalNumber, i) => {
    const p = byNumber.get(originalNumber);
    const options = JSON.parse(p.optionsJson || '[]');
    return { ...p, displayNumber:i+1, originalNumber, options:order.choiceOrder[String(originalNumber)].map(idx=>options[idx]) };
  });
}
module.exports = { makeOrder, validOrder, identityOrder, orderedProblems, positionalChoice };
