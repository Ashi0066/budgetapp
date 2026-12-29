/* Pure money logic. Amounts in the ledger are integer pence; negative = money out. */
(function (root) {
'use strict';
const RATES = {
  year: '2026/27', allowance: 12570, taperFrom: 100000,
  ruk: [[37700,.20],[125140,.40],[Infinity,.45]],
  scot: [[3967,.19],[16956,.20],[31092,.21],[62430,.42],[125140,.45],[Infinity,.48]],
  flat: { ruk:{BR:.20,D0:.40,D1:.45}, scot:{BR:.20,D0:.21,D1:.42,D2:.45,D3:.48} },
  ni: { pt:1048, uel:4189, main:.08, upper:.02 },
  loan: { plan1:26900, plan2:29385, plan4:33795, plan5:25000 }, pgLoan: 21000
};
function bandTax(taxable, bands, frac) {
  let tax = 0, lower = 0;
  for (const [limit, rate] of bands) {
    const upper = limit * frac;
    if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * rate;
    lower = upper;
  }
  return tax;
}
function parseCode(raw, region) {
  let c = String(raw || '').toUpperCase().replace(/\s+/g, '');
  const nonCum = /.(W1|M1|X)$/.test(c);
  c = c.replace(/(W1|M1|X)$/, '');
  const pre = c.match(/^([SC])(?=.)/);
  if (pre) c = c.slice(1);
  const reg = pre && pre[1] === 'S' ? 'scot' : (region || 'ruk');
  let m;
  if (c === 'NT') return { kind:'nt', region:reg, nonCum };
  if (RATES.flat[reg][c] != null) return { kind:'flat', rate:RATES.flat[reg][c], region:reg, nonCum };
  if (c === '0T') return { kind:'cum', allowance:0, region:reg, nonCum };
  if ((m = c.match(/^(\d{1,5})[LMNT]$/))) return { kind:'cum', allowance:+m[1]*10, region:reg, nonCum };
  if ((m = c.match(/^K(\d{1,5})$/))) return { kind:'cum', allowance:-m[1]*10, region:reg, nonCum };
  return { kind:'cum', allowance:RATES.allowance, region:reg, nonCum, invalid:true };
}
const num = v => { const n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; };
/* s: {salary,hours,rate,code,region,taxMonth,pensionPct,pensionType,loan,pg,overtime:[{hours,mult}],ooh:[{qty,rate}],expenses:[{amount}]} in pounds */
function calcMonth(s, withExtras) {
  const salary = num(s.salary), basic = salary / 12;
  const hourly = num(s.rate) || (num(s.hours) ? salary / 52 / num(s.hours) : 0);
  const sum = (a, f) => withExtras ? (a || []).reduce((t, r) => t + f(r), 0) : 0;
  const overtime = sum(s.overtime, r => num(r.hours) * (num(r.mult) || 1) * hourly);
  const ooh = sum(s.ooh, r => num(r.qty) * num(r.rate));
  const expenses = sum(s.expenses, r => num(r.amount));
  const gross = basic + overtime + ooh;
  const deductions = sum(s.deductions, r => num(r.amount));   // taken after tax
  const p = num(s.pensionPct) / 100, type = s.pensionType || 'sacrifice';
  const pension = gross * p * (type === 'ras' ? .8 : 1);
  const payOf = g => type === 'ras' ? g : g * (1 - p);      // taxable pay
  const niPay = type === 'sacrifice' ? gross * (1 - p) : gross;
  const code = parseCode(s.code, s.region);
  let allowance = code.allowance;
  if (code.kind === 'cum' && allowance === RATES.allowance && salary > RATES.taperFrom)
    allowance = Math.max(0, RATES.allowance - Math.floor((salary - RATES.taperFrom) / 2));
  let tax = 0;
  const pay = payOf(gross), normalPay = payOf(basic);
  if (code.kind === 'flat') tax = pay * code.rate;
  else if (code.kind === 'cum' && code.nonCum) tax = bandTax(Math.max(0, pay - allowance/12), RATES[code.region], 1/12);
  else if (code.kind === 'cum') {
    const m = Math.min(Math.max(s.taxMonth || 1, 1), 12);
    const toDate = (paid, n) => n === 0 ? 0 : bandTax(Math.max(0, paid - allowance*n/12), RATES[code.region], n/12);
    tax = toDate((m-1)*normalPay + pay, m) - toDate((m-1)*normalPay, m-1);
  }
  const n = RATES.ni;
  const ni = Math.max(0, Math.min(niPay, n.uel) - n.pt) * n.main + Math.max(0, niPay - n.uel) * n.upper;
  let loan = 0;
  if (RATES.loan[s.loan]) loan += Math.floor(Math.max(0, niPay - RATES.loan[s.loan]/12) * .09);
  if (s.pg) loan += Math.floor(Math.max(0, niPay - RATES.pgLoan/12) * .06);
  const net = gross - tax - ni - pension - loan - deductions + expenses;
  return { basic, overtime, ooh, expenses, gross, tax, ni, pension, loan, deductions, net, hourly, code };
}

/* ---------- dates ---------- */
const taxMonth = ym => ((+ym.slice(5,7) - 4 + 12) % 12) + 1;
const taxYear = ym => { const y = +ym.slice(0,4), a = +ym.slice(5,7) >= 4 ? y : y - 1; return a + '/' + String(a+1).slice(2); };
const addMonths = (ym, k) => { const d = new Date(Date.UTC(+ym.slice(0,4), +ym.slice(5,7)-1+k, 1)); return d.toISOString().slice(0,7); };

/* ---------- CSV import ---------- */
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i+1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i+1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
function guessColumns(header) {
  const find = (...res) => { for (const re of res) { const i = header.findIndex(h => re.test(h.trim())); if (i >= 0) return i; } return -1; };
  return {
    date: find(/^transaction date$/i, /date/i),
    desc: find(/transaction description/i, /description|narrative|merchant|details/i),
    debit: find(/debit amount/i, /^debit|paid out|money out/i),
    credit: find(/credit amount/i, /^credit$|paid in|money in/i),
    amount: find(/^amount/i),
    type: find(/transaction type/i, /^type$/i)
  };
}
const MONTH3 = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
function parseDate(s) {
  s = String(s).trim(); let y, mo, d, m;
  if ((m = s.match(/^(\d{4})-(\d\d)-(\d\d)/))) [, y, mo, d] = m;
  else if ((m = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{2}|\d{4})$/))) [, d, mo, y] = m;
  else if ((m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -](\d{2}|\d{4})$/))) { d = m[1]; mo = MONTH3.indexOf(m[2].toLowerCase()) + 1; y = m[3]; }
  else return null;
  y = +y < 100 ? 2000 + +y : +y; mo = +mo; d = +d;
  const t = new Date(Date.UTC(y, mo-1, d));
  if (t.getUTCMonth() !== mo-1 || t.getUTCDate() !== d) return null;
  return t.toISOString().slice(0,10);
}
function parsePence(s) {
  let t = String(s == null ? '' : s).replace(/[£,\s]/g, ''); if (!t) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(t)) { sign = -1; t = t.slice(1,-1); }
  if (/CR$/i.test(t)) t = t.slice(0,-2);
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  return sign * Math.round(parseFloat(t) * 100);
}
/* Hide sort codes, card and account numbers, emails. */
function mask(s) {
  return String(s || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '••••')
    .replace(/\b\d\d-\d\d-\d\d\b/g, '••••')
    .replace(/(?:[\dXx*][ -]?){5,}\d/g, '••••')
    .replace(/\s+/g, ' ').trim();
}
const merchantKey = d => String(d).toUpperCase().replace(/••••/g, ' ').replace(/[^A-Z& ]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0,3).join(' ');
const KEYWORDS = [
  ['Groceries', /TESCO|SAINSBURY|ASDA|ALDI|LIDL|MORRISON|WAITROSE|CO-?OP|ICELAND/],
  ['Eating out', /MCDONALD|KFC|NANDO|COSTA|STARBUCKS|GREGGS|PRET|DELIVEROO|UBER ?EATS|JUST ?EAT|CAFE|RESTAURANT|PIZZA/],
  ['Transport', /TFL|TRAINLINE|RAILWAY|UBER|BOLT|SHELL|\bBP\b|ESSO|PETROL|PARKING|\bBUS\b/],
  ['Bills', /COUNCIL|WATER|ENERGY|OCTOPUS|BRITISH GAS|EDF|E\.ON|BROADBAND|VODAFONE|\bO2\b|\bEE\b|THREE|VIRGIN MEDIA|\bSKY\b|INSURANCE|TV LICEN/],
  ['Rent or mortgage', /\bRENT\b|MORTGAGE|LETTING/],
  ['Subscriptions', /NETFLIX|SPOTIFY|DISNEY|PRIME|APPLE\.COM|GOOGLE|YOUTUBE|GYM/],
  ['Shopping', /AMAZON|EBAY|ARGOS|PRIMARK|\bNEXT\b|IKEA|CURRYS/],
  ['Health', /PHARMACY|BOOTS|SUPERDRUG|DENTAL|OPTIC/],
  ['Cash', /\bATM\b|CASH ?POINT|\bCPT\b|WITHDRAWAL/]
];
function classify(desc, amount, account, rules) {
  const up = String(desc).toUpperCase(), r = rules && rules[merchantKey(desc) + (amount < 0 ? '-' : '+')];
  if (r) return { ...r };
  if (account === 'lloyds' && amount < 0 && /AQUA|NEWDAY/.test(up)) return { type:'transfer', cat:'Card payment' };
  if (account === 'aqua' && amount > 0 && /PAYMENT|DIRECT DEBIT|THANK YOU/.test(up)) return { type:'transfer', cat:'Card payment' };
  if (amount > 0 && account === 'lloyds') return { type:'income', cat: /SALARY|PAYROLL|WAGES/.test(up) ? 'Salary' : 'Other income' };
  const hit = KEYWORDS.find(k => k[1].test(up));
  return { type:'spend', cat: hit ? hit[0] : 'Other' };
}
/* Turns CSV rows into clean transactions. Only date, description and amount are read. */
function rowsToTxns(rows, cols, account, rules, flip) {
  const out = [], bad = [];
  for (const r of rows.slice(1)) {
    const date = parseDate(r[cols.date] || '');
    let amount = null;
    if (cols.debit >= 0 || cols.credit >= 0) {
      const d = parsePence(r[cols.debit]), c = parsePence(r[cols.credit]);
      if (d != null || c != null) amount = Math.abs(c || 0) - Math.abs(d || 0);
    } else amount = parsePence(r[cols.amount]);
    if (!date || amount == null || amount === 0) { bad.push(r); continue; }
    if (flip) amount = -amount;
    const desc = mask(r[cols.desc] || '') || 'No description';
    out.push({ date, desc, amount, account, ...classify(desc, amount, account, rules) });
  }
  return { txns: out, skipped: bad.length };
}
/* Drops rows already saved, while keeping genuine repeats within one file. */
const dupKey = t => [t.account, t.date, t.amount, t.imp || t.desc].join('|');
function newOnly(existing, incoming) {
  const have = {};
  for (const t of existing) have[dupKey(t)] = (have[dupKey(t)] || 0) + 1;
  return incoming.filter(t => { const k = dupKey(t); if (have[k] > 0) { have[k]--; return false; } return true; });
}

/* ---------- totals ---------- */
const inMonth = (t, ym) => t.date.slice(0,7) === ym;
function totals(txns, filter) {
  let income = 0, spend = 0; const cats = {};
  for (const t of txns) {
    if (filter && !filter(t)) continue;
    if (t.type === 'income') income += t.amount;
    else if (t.type === 'spend') { spend -= t.amount; cats[t.cat] = (cats[t.cat] || 0) - t.amount; }
  }
  return { income, spend, cats };
}
/* A month's totals. The salary ledger counts as money in until the bank payment is recorded. */
function monthSummary(d, ym) {
  const t = totals(d.txns, x => inMonth(x, ym));
  const rec = (d.salary || []).find(r => r.id === ym);
  const banked = d.txns.some(x => x.type === 'income' && x.cat === 'Salary' && inMonth(x, ym));
  t.fromLedger = rec && !banked ? rec.actual || rec.expected : 0;
  t.income += t.fromLedger;
  /* Cash view: what actually left your bank or pocket this month. */
  const own = d.txns.filter(x => inMonth(x, ym));
  t.cashSpend = own.reduce((s, x) => x.type === 'spend' && x.account !== 'aqua' ? s - x.amount : s, 0);
  t.cardPaid = cardPayments(d.txns).filter(x => x.date.startsWith(ym)).reduce((s, x) => s + x.amount, 0);
  const repaid = (d.loans || []).filter(l => l.dir === 'owe').flatMap(l => l.payments || []);
  const unmatched = [...repaid];
  let otherOut = 0; t.lendingIn = 0;
  for (const x of d.txns) {
    if (x.type !== 'lending') continue;
    if (x.amount > 0) { if (inMonth(x, ym)) t.lendingIn += x.amount; continue; }
    const i = unmatched.findIndex(p => p.amount === -x.amount && near(p.date, x.date));
    if (i >= 0) unmatched.splice(i, 1); else if (inMonth(x, ym)) otherOut -= x.amount;
  }
  t.debtPaid = otherOut + repaid.filter(p => p.date.startsWith(ym)).reduce((s, p) => s + p.amount, 0);
  t.cashLeft = t.income + t.lendingIn - t.cashSpend - t.cardPaid - t.debtPaid;
  return t;
}
const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 5 * 864e5;
/* Card payments from either statement; one seen on both counts once. */
function cardPayments(txns) {
  const onCard = txns.filter(t => t.account === 'aqua' && t.type === 'transfer' && t.amount > 0);
  const out = [];
  for (const t of txns) {
    if (t.account === 'aqua' || t.type !== 'transfer' || t.cat !== 'Card payment' || t.amount >= 0) continue;
    const i = onCard.findIndex(c => c.amount === -t.amount && near(c.date, t.date));
    if (i >= 0) onCard.splice(i, 1);
    out.push({ date:t.date, amount:-t.amount });
  }
  return out.concat(onCard.map(c => ({ date:c.date, amount:c.amount })));
}
function cardOwed(d) {
  const card = d.txns.filter(t => t.account === 'aqua');
  let owed = (d.cardOpening || 0) - card.reduce((s, t) => s + t.amount, 0);
  // A payment seen only in the bank account still counts; one also on the card statement counts once.
  const onCard = card.filter(t => t.type === 'transfer' && t.amount > 0);
  for (const t of d.txns) {
    if (t.account === 'aqua' || t.type !== 'transfer' || t.cat !== 'Card payment' || t.amount >= 0) continue;
    const i = onCard.findIndex(c => c.amount === -t.amount && Math.abs(Date.parse(c.date) - Date.parse(t.date)) <= 5 * 864e5);
    if (i >= 0) onCard.splice(i, 1); else owed += t.amount;
  }
  return owed;
}
const paidOn = l => (l.payments || []).reduce((s, p) => s + p.amount, 0);
function monthlyNeeded(goal, today) {
  const left = goal.target - (goal.adds || []).reduce((s, a) => s + a.amount, 0);
  if (left <= 0) return 0;
  if (!goal.date) return null;
  const months = (+goal.date.slice(0,4) - +today.slice(0,4))*12 + (+goal.date.slice(5,7) - +today.slice(5,7));
  return Math.ceil(left / Math.max(months, 1));
}
/* Same merchant, similar amount, in 3 or more different months. */
function recurring(txns) {
  const g = {};
  for (const t of txns) if (t.type === 'spend' && t.amount < 0) (g[merchantKey(t.desc)] = g[merchantKey(t.desc)] || []).push(t);
  return Object.entries(g).map(([k, list]) => {
    const a = list.map(t => -t.amount).sort((x,y) => x-y), mid = a[a.length >> 1];
    const months = new Set(list.filter(t => Math.abs(-t.amount - mid) <= mid * .1).map(t => t.date.slice(0,7)));
    return { name: k, amount: mid, months: months.size };
  }).filter(x => x.name && x.months >= 3).sort((a,b) => b.amount - a.amount);
}

/* ---------- backup merge: newest edit of each record wins, deletions stick ---------- */
const LISTS = ['txns','salary','loans','goals'];
function merge(a, b) {
  const out = { ...a, del: { ...(a.del || {}) } };
  for (const [id, at] of Object.entries(b.del || {})) out.del[id] = Math.max(at, out.del[id] || 0);
  for (const k of LISTS) {
    const by = {};
    for (const x of [...(a[k] || []), ...(b[k] || [])]) if (!by[x.id] || (x.u || 0) > (by[x.id].u || 0)) by[x.id] = x;
    out[k] = Object.values(by).filter(x => !(out.del[x.id] >= (x.u || 0)));
  }
  const newer = (b.settingsAt || 0) > (a.settingsAt || 0);
  for (const k of ['budgets','rules','cardOpening','calc','settingsAt']) if (newer && b[k] !== undefined) out[k] = b[k];
  return out;
}
const api = { RATES, parseCode, calcMonth, taxMonth, taxYear, addMonths, parseCSV, guessColumns, parseDate, parsePence,
  mask, merchantKey, classify, rowsToTxns, newOnly, totals, inMonth, monthSummary, cardOwed, paidOn, monthlyNeeded, recurring, merge };
if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
