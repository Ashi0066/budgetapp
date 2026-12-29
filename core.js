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
  if (fromPayer(desc, amount, account, rules)) return { type:'income', cat:'Salary' };
  if (r) return { ...r };
  // Money moved from the card to the bank is borrowed, not earned.
  if ((account === 'lloyds' && amount > 0 && /AQUA|NEWDAY/.test(up)) || (account === 'aqua' && amount < 0 && /MONEY TRANSFER/.test(up))) return { type:'cardcash', cat:'From credit card' };
  if (account === 'lloyds' && amount < 0 && /AQUA|NEWDAY/.test(up)) return { type:'transfer', cat:'Card payment' };
  if (account === 'aqua' && amount > 0 && /PAYMENT|DIRECT DEBIT|THANK YOU/.test(up)) return { type:'transfer', cat:'Card payment' };
  if (amount > 0 && account === 'lloyds') return { type:'income', cat: /SALARY|PAYROLL|WAGES/.test(up) ? 'Salary' : 'Other income' };
  const hit = KEYWORDS.find(k => k[1].test(up));
  return { type:'spend', cat: hit ? hit[0] : 'Other' };
}
/* Money in from the employer named on this device is always salary. */
function fromPayer(desc, amount, account, rules) {
  const payer = String((rules && rules.payer) || '').toUpperCase();
  return !!payer && amount > 0 && account !== 'aqua' && String(desc).toUpperCase().includes(payer);
}
/* Pay arriving in the second half of a month is next month's salary, paid early. */
const payMonth = t => Number(t.date.slice(8,10)) >= 15 ? addMonths(t.date.slice(0,7), 1) : t.date.slice(0,7);
const isSalary = t => t.type === 'income' && t.cat === 'Salary';
/* A budget month starts the day its salary arrives. Without one, it starts on the 1st. */
function periodStarts(d) {
  const best = {};
  for (const t of d.txns) if (isSalary(t)) { const m = payMonth(t); if (!best[m] || t.amount > best[m].amount) best[m] = t; }
  return Object.fromEntries(Object.entries(best).map(([m, t]) => [m, t.date]));
}
function periodOf(starts, date) {
  const month = date.slice(0,7), next = addMonths(month, 1);
  if (starts[next] && date >= starts[next]) return next;
  return !starts[month] || date >= starts[month] ? month : addMonths(month, -1);
}
const payerName = desc => nameFrom(desc).toUpperCase().split(/ (?:LTD|LIMITED|PLC|LLP)\b/)[0];
/* Who has paid money in, largest payment first, for choosing the salary payer once. */
function payerChoices(d) {
  const by = {};
  for (const t of d.txns) {
    if (t.amount <= 0 || t.account === 'aqua' || t.mark || t.type === 'cardcash') continue;
    const name = payerName(t.imp || t.desc);
    if (name.length >= 3 && (!by[name] || t.amount > by[name].amount)) by[name] = { name, amount:t.amount, date:t.date };
  }
  return Object.values(by).sort((a, b) => b.amount - a.amount).slice(0, 6);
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
/* ---------- PDF statements ---------- */
/* lines: [[{x, w, str}]] in reading order. Only lines that start with a date and carry an amount are kept. */
const DATE_RE = /^(\d{1,2}[\/.]\d{1,2}[\/.](?:\d{4}|\d{2})|\d{4}-\d\d-\d\d|\d{1,2}(?:st|nd|rd|th)?[ -]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[ -](?:20\d\d|\d\d(?![.,\d]|\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))))?)(?![a-z0-9])/i;
const MONEY_RE = /(?<![\d.,])([-+−]\s?)?£?\s?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d\d(\s?(?:CR|DR)\b|-(?!\d))?(?![\d%])/gi;
function statementDate(text) {
  let best = null;
  const re = /\b(\d{1,2})(?:st|nd|rd|th)?[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ -](20\d\d)\b|\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/gi;
  for (const m of text.matchAll(re)) {
    const d = m[1] ? parseDate(`${m[1]} ${m[2]} ${m[3]}`) : parseDate(`${m[4]}/${m[5]}/${m[6]}`);
    if (d && (!best || d > best)) best = d;
  }
  return best;
}
function lineDate(raw, ref) {
  let s = raw.replace(/(\d)(st|nd|rd|th)/i, '$1').replace('.', m => /[a-z]/i.test(raw) ? '' : m)
    .replace(/^(\d{1,2})[ -]?([a-z]{3})[a-z]*/i, '$1 $2').replace(/-/g, m => /^\d{4}-/.test(raw) ? m : ' ');
  if (/^\d{1,2} [a-z]{3}$/i.test(s)) {
    let d = parseDate(`${s} ${ref.slice(0,4)}`);
    if (d && Date.parse(d) - Date.parse(ref) > 45 * 864e5) d = parseDate(`${s} ${ref.slice(0,4) - 1}`);
    return d;
  }
  return parseDate(s);
}
function findColumns(line) {
  let text = ''; const at = [];
  for (const it of line) { at.push([text.length, it.x]); text += it.str + ' '; }
  const xAt = i => at.filter(a => a[0] <= i).pop()[1];
  const find = re => { const m = text.match(re); return m ? xAt(m.index) : null; };
  const cols = { in: find(/money in|paid in|\bcredits?\b|deposits?\b/i), out: find(/money out|paid out|\bdebits?\b|withdrawals?\b|withdrawn/i), bal: find(/balance/i), amt: find(/\bamount\b/i) };
  return cols.in != null && cols.out != null ? cols : null;
}
function pdfToTxns(lines, account, rules, today) {
  const all = lines.map(l => l.map(i => i.str).join(' ')).join('\n');
  const ref = statementDate(all) || today;
  const out = []; let cols = null, prevBal = null, skipped = 0;
  for (const line of lines) {
    const found = findColumns(line);
    if (found) { cols = found; continue; }
    const items = line.filter(i => !/^blank\.?$/i.test(i.str.trim()));
    let text = ''; const spans = [];
    for (const it of items) { const s = it.str.trim(); if (!s) continue; spans.push({ from:text.length, to:text.length + s.length, x:it.x, w:it.w }); text += s + ' '; }
    text = text.trim();
    const opening = /(brought|carried) forward|(opening|closing|start|end|previous|new) balance|balance (on|at) /i.test(text);
    const dm = text.match(DATE_RE);
    const money = [...text.matchAll(MONEY_RE)].map(m => {
      const end = m.index + m[0].length, sp = spans.find(s => end > s.from && end <= s.to) || spans[spans.length - 1];
      const right = sp.x + sp.w * (end - sp.from) / Math.max(1, sp.to - sp.from);
      const cr = /CR$/i.test(m[0]), neg = /^[-−]|-$|DR$/i.test(m[0].trim());
      return { index:m.index, right, cr, neg, pence:Math.abs(parsePence(m[0].replace(/[−-]|\+|DR$|CR$|\s/gi, ''))) };
    });
    if (opening) { if (money.length) prevBal = money[money.length - 1].pence * (money[money.length - 1].neg ? -1 : 1); continue; }
    if (!dm) continue;
    const date = lineDate(dm[1], ref);
    if (!date || !money.length) continue;
    let amount = null, bal = null, sure = true;
    if (cols) {
      const order = Object.entries(cols).filter(c => c[1] != null).sort((a,b) => a[1] - b[1]);
      for (const m of money) {
        const col = order.filter(c => c[1] <= m.right).pop();
        const name = col ? col[0] : null;
        if (name === 'bal') bal = m.pence * (m.neg ? -1 : 1);
        else if (name === 'in') amount = m.pence;
        else if (name === 'out') amount = -m.pence;
      }
    }
    if (amount == null) {
      const m = money.length > 1 ? money[money.length - 2] : money[0];
      if (money.length > 1) { const b = money[money.length - 1]; bal = b.pence * (b.neg ? -1 : 1); }
      if (account === 'aqua') amount = m.cr || m.neg ? m.pence : -m.pence;
      else if (bal != null && prevBal != null && Math.abs(bal - prevBal) === m.pence) amount = bal - prevBal;
      else { amount = m.cr || /\b(BGC|FPI|DEP|salary|refund|credit from)\b/i.test(text) ? m.pence : -m.pence; sure = !!(m.cr || m.neg); }
    }
    if (bal != null) prevBal = bal;
    let desc = text.slice(dm[0].length, money[0].index).trim();
    for (let next; (next = desc.match(DATE_RE)); ) desc = desc.slice(next[0].length).trim();
    desc = mask(desc.replace(/[£|]+/g, ' ').replace(/\s+(DEB|DD|BGC|FPI|FPO|SO|CPT|TFR|BP)\s*$/, '')) || 'No description';
    if (!amount) { skipped++; continue; }
    out.push({ date, desc, amount, account, unsure:!sure, ...classify(desc, amount, account, rules) });
  }
  return { txns: out, skipped };
}

/* Drops rows already saved, while keeping genuine repeats within one file. */
const dupKey = t => [t.account, t.date, t.amount, t.imp || t.desc].join('|');
function newOnly(existing, incoming) {
  const have = {};
  for (const t of existing) have[dupKey(t)] = (have[dupKey(t)] || 0) + 1;
  return incoming.filter(t => { const k = dupKey(t); if (have[k] > 0) { have[k]--; return false; } return true; });
}

/* For each new row, the saved transaction it is probably the same as, or null.
   Same account and direction, within £2 and 3 days. Imported entries must also share the name;
   typed ones have free-text notes, so their wording is ignored. */
function findSimilar(existing, incoming, fresh) {
  const exact = {};
  for (const t of incoming) if (!fresh.includes(t)) exact[dupKey(t)] = (exact[dupKey(t)] || 0) + 1;
  const free = existing.filter(t => { const k = dupKey(t); if (exact[k] > 0) { exact[k]--; return false; } return true; });
  const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
  const sameName = (a, b) => { const x = merchantKey(a), y = merchantKey(b); return !!x && !!y && (x === y || x.startsWith(y + ' ') || y.startsWith(x + ' ')); };
  const pairs = [];
  fresh.forEach((t, i) => free.forEach(o => {
    const gap = Math.abs(o.amount - t.amount), apart = days(o.date, t.date);
    if (o.account === t.account && Math.sign(o.amount) === Math.sign(t.amount) && gap <= 200 && apart <= 3 && (!o.imp || sameName(o.imp, t.desc))) pairs.push({ i, o, gap, apart });
  }));
  const out = fresh.map(() => null), used = new Set();
  for (const p of pairs.sort((a, b) => a.gap - b.gap || a.apart - b.apart)) if (!out[p.i] && !used.has(p.o)) { out[p.i] = p.o; used.add(p.o); }
  return out;
}

/* ---------- people: lent and paid back ---------- */
const BUSINESS = /\b(LTD|LIMITED|PLC|LLP|INC|STORES?|SHOP|BANK|CARD|COUNCIL|PAYMENT|DIRECT|MARKET|SERVICES?|ONLINE|UK|CO|CLUB|GARAGE|CENTRE|AQUA|NEWDAY|PAYPAL|KLARNA|SALARY|PAYROLL|WAGES|TRANSFER|SAVINGS?|FINANCE|INSURANCE|MOTORS|FOODS?)\b/;
/* A guess: short, only letters, and nothing that looks like a business. */
function looksLikePerson(desc, imported) {
  const s = String(desc || '').replace(/••••/g, ' ').replace(/\b(FPO|FPI|BGC|TFR|SO|DD|DEB)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const words = s.split(' ');
  if (isRemittance(s) || !words.every(w => /\p{L}/u.test(w))) return false;
  if (!s || words.length > 4 || (imported && words.length < 2) || !/^[\p{L}.' -]+$/u.test(s)) return false;
  const up = s.toUpperCase();
  return !BUSINESS.test(up) && !KEYWORDS.some(k => k[1].test(up));
}
const samePerson = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
/* Lending records after linking or unlinking one marked transaction. Returns { changed, removed }. */
function linkMark(loans, txn, on) {
  const key = 'tx-' + txn.id, changed = new Map(), removed = [];
  const copy = l => { if (!changed.has(l.id)) changed.set(l.id, { ...l, payments:[...(l.payments || [])] }); return changed.get(l.id); };
  const now = () => loans.map(l => changed.get(l.id) || l).filter(l => !removed.includes(l.id));
  for (const l of loans) {
    if ((l.payments || []).some(p => p.id === key)) { const n = copy(l); n.payments = n.payments.filter(p => p.id !== key); }
    if (l.id === key) { if ((changed.get(l.id) || l).payments?.length) continue; removed.push(l.id); changed.delete(l.id); }
    else if (l.auto === key) { removed.push(l.id); changed.delete(l.id); }
  }
  const m = on && txn.mark;
  if (!m || m.kind === 'sent') return { changed:[...changed.values()], removed };
  const amount = Math.abs(txn.amount), person = m.person.trim();
  const make = (dir, extra) => {
    const id = extra.id || key, i = removed.indexOf(id); if (i >= 0) removed.splice(i, 1);
    changed.set(id, { id, person, dir, amount, due:'', note:'From a transaction', payments:[], ...extra });
  };
  if (m.kind === 'lent' || m.kind === 'borrowed') {
    const dir = m.kind === 'lent' ? 'lent' : 'owe', old = loans.find(l => l.id === key);
    if (old && (old.payments || []).length) { removed.splice(0, removed.length, ...removed.filter(x => x !== key)); Object.assign(copy(old), { person, dir, amount }); }
    else if (!now().some(l => l.dir === dir && samePerson(l.person, person) && l.amount === amount && l.id !== key && l.note !== 'From a transaction')) make(dir, {});
  } else {
    const dir = m.kind === 'paidback' ? 'owe' : 'lent';
    const theirs = now().filter(l => l.dir === dir && samePerson(l.person, person));
    const typed = theirs.find(l => (l.payments || []).some(p => !p.id.startsWith('tx-') && p.amount === amount && near(p.date, txn.date)));
    if (typed) { const n = copy(typed), i = n.payments.findIndex(p => !p.id.startsWith('tx-') && p.amount === amount && near(p.date, txn.date)); n.payments[i] = { ...n.payments[i], id:key }; }
    else {
      let rest = amount;
      for (const l of theirs) {
        const due = l.amount - paidOn(changed.get(l.id) || l);
        if (rest > 0 && due > 0) { const part = Math.min(due, rest); copy(l).payments.push({ id:key, date:txn.date, amount:part }); rest -= part; }
      }
      if (rest > 0) make(dir, { id:key + '-x', auto:key, amount:rest, payments:[{ id:key, date:txn.date, amount:rest }] });
    }
  }
  return { changed:[...changed.values()], removed };
}

/* Cells that a spreadsheet would run as formulas are kept as text. */
function toCSV(rows) {
  const cell = v => {
    let s = v == null ? '' : String(v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/* ---------- asking about payments to people ---------- */
const low = s => String(s || '').trim().toLowerCase();
const nameFrom = desc => String(desc || '').replace(/••••/g, ' ').replace(/\b(FPO|FPI|BGC|TFR|SO|DD|DEB)\b/gi, ' ').split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).join(' ');
/* Services used to send money abroad. */
const REMIT = /ACE ?MONEY|MONEY ?TRANSFER|REMITLY|TAPTAP|WORLDREMIT|WESTERN UNION|MONEYGRAM|SENDWAVE|LEMFI/i;
const isRemittance = desc => REMIT.test(String(desc || ''));
/* The name used last time for this statement wording, or the wording itself. */
const personFor = (d, t) => (d.people || {})['a:' + low(nameFrom(t.imp || t.desc))] || (isRemittance(t.imp || t.desc) ? 'Family' : nameFrom(t.desc));
/* Saved choice first, then the same surname as someone already under Family. */
function guessGroup(people, name) {
  if (people['p:' + low(name)]) return people['p:' + low(name)];
  const words = low(name).split(/\s+/), last = words[words.length - 1];
  const family = words.length > 1 && Object.entries(people).some(([k, v]) => { const w = k.slice(2).split(/\s+/); return k.startsWith('p:') && v === 'Family' && w.length > 1 && w[w.length - 1] === last; });
  return family ? 'Family' : 'Personal';
}
/* Imported bank payments that look like a person and have not been answered. */
function toReview(d) {
  const people = d.people || {};
  return d.txns.filter(t => {
    if (!t.imp || t.mark || t.checked || t.account === 'aqua' || !['spend','income','lending'].includes(t.type) || t.cat === 'Salary') return false;
    const name = personFor(d, t);
    if (people['x:' + low(nameFrom(t.imp))]) return false;
    return (t.amount < 0 && isRemittance(t.imp)) || people['a:' + low(nameFrom(t.imp))] != null || (d.loans || []).some(l => low(l.person) === low(name)) || looksLikePerson(t.imp, true);
  }).sort((a, b) => b.date.localeCompare(a.date));
}
/* The likely answer, from what is still outstanding and what was chosen before. */
function suggestMark(d, t, name) {
  const open = dir => (d.loans || []).some(l => l.dir === dir && low(l.person) === low(name) && l.amount > paidOn(l));
  const out = t.amount < 0;
  if (open(out ? 'owe' : 'lent')) return out ? 'paidback' : 'gotback';
  const before = d.txns.filter(x => x.mark && low(x.mark.person) === low(name) && (x.amount < 0) === out).sort((a, b) => b.date.localeCompare(a.date))[0];
  return before ? before.mark.kind : out ? (isRemittance(t.imp || t.desc) ? 'sent' : 'lent') : null;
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
  const starts = periodStarts(d), of = date => periodOf(starts, date), here = x => of(x.date) === ym;
  const t = totals(d.txns, here);
  const rec = (d.salary || []).find(r => r.id === ym);
  const paid = d.txns.filter(x => isSalary(x) && payMonth(x) === ym);
  t.otherIn = t.income - d.txns.filter(x => isSalary(x) && here(x)).reduce((s, x) => s + x.amount, 0);
  t.fromLedger = rec && !paid.length ? rec.actual || rec.expected : 0;
  t.salary = paid.reduce((s, x) => s + x.amount, 0) + t.fromLedger;
  t.income = t.otherIn + t.salary;
  /* Cash view: what actually left your bank or pocket this month. */
  const own = d.txns.filter(here);
  t.cashSpend = own.reduce((s, x) => x.type === 'spend' && x.account !== 'aqua' ? s - x.amount : s, 0);
  t.familySent = own.reduce((s, x) => x.type === 'spend' && x.cat === 'Family' && x.account !== 'aqua' ? s - x.amount : s, 0);
  t.cardPaid = cardPayments(d.txns).filter(x => of(x.date) === ym).reduce((s, x) => s + x.amount, 0);
  const linked = new Set(d.txns.filter(x => x.mark).map(x => 'tx-' + x.id));
  const repaid = (d.loans || []).filter(l => l.dir === 'owe').flatMap(l => l.payments || []).filter(p => !linked.has(p.id));
  const unmatched = [...repaid];
  let otherOut = 0; t.lendingIn = 0; t.lentOut = 0; const others = [];
  for (const x of d.txns) {
    if (x.type !== 'lending') continue;
    if (x.amount > 0) { if (here(x)) t.lendingIn += x.amount; continue; }
    if (x.mark && x.mark.kind === 'lent') { if (here(x)) t.lentOut -= x.amount; continue; }
    if (x.mark) { if (here(x)) { otherOut -= x.amount; others.push(x); } continue; }
    const i = unmatched.findIndex(p => p.amount === -x.amount && near(p.date, x.date));
    if (i >= 0) unmatched.splice(i, 1); else if (here(x)) { otherOut -= x.amount; others.push(x); }
  }
  t.debtPaid = otherOut + repaid.filter(p => of(p.date) === ym).reduce((s, p) => s + p.amount, 0);
  /* The entries behind each line, so any figure can be checked. */
  const entry = x => ({ id:x.id, date:x.date, amount:Math.abs(x.amount), label:x.desc });
  const mine = d.txns.filter(here), bank = mine.filter(x => x.type === 'spend' && x.account !== 'aqua');
  t.lines = {
    salary: t.fromLedger ? [{ date:ym + '-01', amount:t.fromLedger, label:'From your salary ledger', ledger:true }] : paid.map(entry),
    otherIn: mine.filter(x => x.type === 'income' && !isSalary(x)).map(entry),
    lendingIn: mine.filter(x => x.type === 'lending' && x.amount > 0).map(entry),
    cashSpend: bank.filter(x => x.cat !== 'Family').map(entry),
    familySent: bank.filter(x => x.cat === 'Family').map(entry),
    cardPaid: cardPayments(d.txns).filter(x => of(x.date) === ym).map(x => ({ id:x.id, date:x.date, amount:x.amount, label:x.desc })),
    debtPaid: others.map(entry).concat((d.loans || []).filter(l => l.dir === 'owe').flatMap(l => (l.payments || []).filter(p => !linked.has(p.id) && of(p.date) === ym)
      .map(p => ({ loan:l.id, id:p.id, date:p.date, amount:p.amount, label:l.person, typed:true })))),
    lentOut: mine.filter(x => x.type === 'lending' && x.amount < 0 && x.mark && x.mark.kind === 'lent').map(entry)
  };
  /* The same money going out twice: typed in as a repayment and also in the bank list, or two identical rows. */
  const out = ['cashSpend','familySent','cardPaid','debtPaid','lentOut'].flatMap(k => t.lines[k]);
  for (const e of out) e.twice = out.some(o => o !== e && o.amount === e.amount && (((o.typed || e.typed) && near(o.date, e.date)) || (o.date === e.date && o.label === e.label)));
  const moved = cardCash(d.txns).filter(x => of(x.date) === ym);
  t.fromCard = moved.reduce((s, x) => s + x.amount, 0);
  t.lines.fromCard = moved.map(x => ({ id:x.id, date:x.date, amount:x.amount, label:x.desc }));
  t.cashLeft = t.fromCard + t.income + t.lendingIn - t.cashSpend - t.cardPaid - t.debtPaid - t.lentOut;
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
    out.push({ date:t.date, amount:-t.amount, id:t.id, desc:t.desc });
  }
  return out.concat(onCard.map(c => ({ date:c.date, amount:c.amount, id:c.id, desc:c.desc })));
}
/* Card money transfers from either statement; one seen on both counts once. */
function cardCash(txns) {
  const onCard = txns.filter(t => t.account === 'aqua' && t.type === 'cardcash');
  const bank = txns.filter(t => t.account !== 'aqua' && t.type === 'cardcash').map(t => {
    const i = onCard.findIndex(c => -c.amount === t.amount && near(c.date, t.date));
    if (i >= 0) onCard.splice(i, 1);
    return { id:t.id, date:t.date, amount:t.amount, desc:t.desc, onStatement:i >= 0 };
  });
  return bank.concat(onCard.map(c => ({ id:c.id, date:c.date, amount:-c.amount, desc:c.desc, onStatement:true })));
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
  for (const c of cardCash(d.txns)) if (!c.onStatement) owed += c.amount;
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
  for (const k of ['budgets','rules','people','cardOpening','calc','settingsAt']) if (newer && b[k] !== undefined) out[k] = b[k];
  return out;
}
const api = { RATES, parseCode, calcMonth, taxMonth, taxYear, addMonths, parseCSV, guessColumns, parseDate, parsePence,
  mask, merchantKey, classify, rowsToTxns, pdfToTxns, looksLikePerson, linkMark, nameFrom, personFor, guessGroup, toReview, suggestMark, toCSV, newOnly, findSimilar, periodStarts, periodOf, payerName, payerChoices, isRemittance, fromPayer, payMonth, isSalary, totals, inMonth, monthSummary, cardOwed, paidOn, monthlyNeeded, recurring, merge };
if (typeof module !== 'undefined') module.exports = api; else root.Core = api;
})(this);
