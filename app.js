(function () {
'use strict';
const C = Core, KEY = 'budget.v1';
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = new Intl.NumberFormat('en-GB', { style:'currency', currency:'GBP' });
const gbp = p => fmt.format((p || 0) / 100);
const P = v => C.parsePence(v) || 0;                       // pounds text -> pence
const pounds = p => p ? (p / 100).toFixed(2) : '';
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const monthName = ym => new Date(ym + '-02').toLocaleDateString('en-GB', { month:'long', year:'numeric' });
const short = ym => new Date(ym + '-02').toLocaleDateString('en-GB', { month:'short', year:'2-digit' });
const CATS = ['Groceries','Eating out','Transport','Bills','Rent or mortgage','Subscriptions','Shopping','Health','Cash','Family','Holiday','Other'];
const INCOME = ['Salary','Other income'];
const CODES = ['884LX','1257L','BR','0T','D0'];
const blankCalc = () => ({ salary:'', hours:37.5, rate:'', code:'884LX', custom:false, region:'ruk', month:today().slice(0,7), pensionPct:'', pensionType:'sacrifice', loan:'none', pg:false, overtime:[], ooh:[], expenses:[], deductions:[] });
const blank = () => ({ v:1, txns:[], salary:[], loans:[], goals:[], budgets:{}, rules:{}, people:{}, cardOpening:0, calc:blankCalc(), del:{}, settingsAt:0 });

let db = blank(), readOnly = false;
try {
  const raw = localStorage.getItem(KEY);
  if (raw) db = Object.assign(blank(), JSON.parse(raw));
} catch (e) { readOnly = true; }
db.calc = Object.assign(blankCalc(), db.calc);

let starts = C.periodStarts(db);
const mon = date => C.periodOf(starts, date);        // budget month, counted from payday
let month = mon(today()), view = 'month', range = 'month', search = '', catFilter = '', pending = null;

function save() {
  if (readOnly) return toast('Saved data could not be read, so nothing will be overwritten.');
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { toast('Could not save. Phone storage may be full. Export a backup now.'); }
}
const touchSettings = () => { db.settingsAt = Date.now(); save(); };
function upsert(list, item) {
  item.u = Date.now(); if (!item.id) item.id = uid();
  const i = db[list].findIndex(x => x.id === item.id);
  if (i < 0) db[list].push(item); else db[list][i] = item;
  delete db.del[item.id]; save();
}
function remove(list, id) { db[list] = db[list].filter(x => x.id !== id); db.del[id] = Date.now(); save(); }
let toastTimer;
function toast(t) { const n = $('toast'); n.textContent = t; n.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => n.hidden = true, 4000); }

const MARKS = { lent:'Lent to', paidback:'Paid back to', gotback:'Paid you back:', borrowed:'Borrowed from', sent:'Sent to' };
const known = name => db.loans.some(l => l.person.trim().toLowerCase() === String(name).trim().toLowerCase());
const GROUPS = ['Personal','Family'];
const personKey = name => 'p:' + String(name).trim().toLowerCase();
const groupOf = name => C.guessGroup(db.people, name);
const groupChoices = [['','Automatic'], ...GROUPS];
const savedGroup = name => db.people[personKey(name)] || '';
function setGroup(name, group) { if (!group || group === savedGroup(name)) return; db.people[personKey(name)] = group; touchSettings(); }
function relink(txn, on) {
  const r = C.linkMark(db.loans, txn, on);
  r.removed.forEach(id => remove('loans', id));
  r.changed.forEach(l => upsert('loans', l));
}

/* ---------- form sheet ---------- */
function field(f) {
  const id = 'f-' + f.k, v = f.v == null ? '' : f.v;
  if (f.type === 'select') return `<label class="f">${esc(f.label)}<select id="${id}">${f.options.map(o => { const [val, text] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(text)}</option>`; }).join('')}</select></label>`;
  const money = f.type === 'money';
  return `<label class="f">${esc(f.label)}<input id="${id}" type="${money ? 'text' : f.type || 'text'}"${money ? ' inputmode="decimal"' : ''} value="${esc(v)}"${f.required ? ' required' : ''} autocomplete="off"></label>`;
}
function sheet(title, fields, onSave, onDelete, extra) {
  const d = $('sheet');
  d.innerHTML = `<form><h2>${esc(title)}</h2>${fields.map(field).join('')}<p class="muted bad" id="f-err" hidden></p>${extra ? `<button type="button" class="btn" data-extra>${esc(extra.label)}</button>` : ''}<div class="actions"><button type="button" class="btn" data-x>Cancel</button><button class="btn primary">Save</button></div>${onDelete ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}</form>`;
  d.querySelector('[data-x]').onclick = () => d.close();
  if (extra) d.querySelector('[data-extra]').onclick = () => { d.close(); extra.run(); };
  const del = d.querySelector('[data-del]');
  if (del) del.onclick = () => { if (del.dataset.sure) { onDelete(); d.close(); render(); } else { del.dataset.sure = 1; del.textContent = 'Tap again to delete'; } };
  d.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const out = {}; for (const f of fields) out[f.k] = $('f-' + f.k).value.trim();
    const bad = fields.find(f => (f.required && !out[f.k]) || (f.type === 'money' && out[f.k] && C.parsePence(out[f.k]) == null));
    if (bad) { const m = $('f-err'); m.textContent = `Check "${bad.label}".`; m.hidden = false; return; }
    const problem = onSave(out);
    if (problem) { const m = $('f-err'); m.textContent = problem; m.hidden = false; return; }
    d.close(); render();
  };
  d.showModal();
}

/* ---------- editors ---------- */
const KINDS = [['spend','Spending'],['income','Money in'],['transfer','Card payment'],['cardcash','Money from credit card'],['lending','Lent, borrowed or repaid'],['saving','Moved to savings']];
function editTxn(t) {
  const n = t || { date:today(), desc:'', amount:0, account:'lloyds', type:'spend', cat:'Groceries' };
  const person = !t || t.mark || t.isPerson || (t.account !== 'aqua' && (known(t.desc) || C.isRemittance(t.imp || t.desc) || C.looksLikePerson(t.desc, !!t.imp)));
  const marks = n.amount > 0 && t ? [['','Not marked'],['gotback','They paid me back'],['borrowed','I borrowed this from them']]
    : t ? [['','Not marked'],['sent','Sent to family'],['lent','Lent'],['paidback','Paid back']]
    : [['','Not marked'],['sent','Sent to family'],['lent','Lent'],['paidback','Paid back'],['gotback','They paid me back'],['borrowed','I borrowed this from them']];
  const markFields = person ? [{ k:'mark', label:'Money between you and a person', type:'select', options:marks, v:n.mark ? n.mark.kind : '' },
    { k:'person', label:"Person's name", v:n.mark ? n.mark.person : t ? t.desc.replace(/••••/g, '').trim() : '' },
    { k:'group', label:'Group', type:'select', options:groupChoices, v:savedGroup(n.mark ? n.mark.person : t ? t.desc.replace(/••••/g, '').trim() : '') }] : [];
  sheet(t ? 'Edit transaction' : 'Add transaction', [
    { k:'amount', label:'Amount (£)', type:'money', v:pounds(Math.abs(n.amount)), required:true },
    ...markFields,
    { k:'type', label:'Kind', type:'select', options:KINDS.filter(k => k[0] !== 'lending' || n.type === 'lending'), v:n.type },
    { k:'cat', label:'Category (for spending and income)', type:'select', options:[...new Set([...CATS, ...INCOME, 'Card payment', n.cat])], v:n.cat },
    { k:'desc', label:'Note', v:n.desc },
    { k:'date', label:'Date', type:'date', v:n.date, required:true },
    { k:'account', label:'Account', type:'select', options:[['lloyds','Lloyds'],['aqua','Aqua card'],['cash','Cash']], v:n.account },
    { k:'dir', label:'Direction (not needed for spending or income)', type:'select', options:[['out','Money out'],['in','Money in']], v:n.amount > 0 ? 'in' : 'out' }
  ], o => {
    const abs = Math.abs(P(o.amount));
    const mark = o.mark ? { kind:o.mark, person:o.person } : null;
    if (mark) {
      if (mark.kind === 'sent' && !mark.person) mark.person = 'Family';
      if (!mark.person) return "Type the person's name.";
      if (o.account === 'aqua') return 'Card purchases cannot be marked. Use Lloyds or Cash.';
      if (mark.kind !== 'sent' && !(t && t.isPerson) && !known(mark.person) && !C.looksLikePerson(mark.person, false)) return "That looks like a business. Enter a person's name.";
    }
    const type = mark ? (mark.kind === 'sent' ? 'spend' : 'lending') : o.type === 'lending' && n.mark ? (n.amount > 0 ? 'income' : 'spend') : o.type;
    const sign = mark ? (['lent','paidback','sent'].includes(o.mark) ? -1 : 1)
      : type === 'cardcash' ? (o.account === 'aqua' ? -1 : 1) : type === 'income' ? 1 : type === 'spend' ? (n.type === 'spend' && n.amount > 0 ? 1 : -1) : o.dir === 'in' ? 1 : -1;
    const cat = mark && mark.kind === 'sent' ? 'Family' : type === 'income' ? (INCOME.includes(o.cat) ? o.cat : 'Other income') : type === 'transfer' ? 'Card payment' : type === 'cardcash' ? 'From credit card' : o.cat;
    const item = { ...n, id:n.id || uid(), amount:sign*abs, type, cat, desc:o.desc || (mark ? mark.person : cat), date:o.date, account:o.account };
    if (mark) item.mark = mark; else delete item.mark;
    upsert('txns', item);
    relink(item, true);
    if (mark) setGroup(mark.person, mark.kind === 'sent' ? 'Family' : o.group);
    if (t && t.imp && !mark && !n.mark && type !== 'lending' && (t.cat !== cat || t.type !== type)) { db.rules[C.merchantKey(t.imp) + (t.amount < 0 ? '-' : '+')] = { type, cat }; touchSettings(); }
  }, t && (() => { relink(t, false); remove('txns', t.id); }),
  t && !person && t.account !== 'aqua' ? { label:'This is a person, not a shop', run:() => editTxn({ ...t, isPerson:true }) } : null);
}
function editBudget(cat) {
  sheet(cat + ' monthly limit', [{ k:'limit', label:'Limit (£), blank to remove', type:'money', v:pounds(db.budgets[cat]) }], o => {
    if (P(o.limit) > 0) db.budgets[cat] = P(o.limit); else delete db.budgets[cat];
    touchSettings();
  });
}
function editLoan(l) {
  const n = l || { person:'', dir:'lent', amount:0, due:'', note:'', payments:[] };
  sheet(l ? 'Edit' : 'New lending record', [
    { k:'person', label:'Person', v:n.person, required:true },
    { k:'group', label:'Group', type:'select', options:groupChoices, v:savedGroup(n.person) },
    { k:'dir', label:'Which way', type:'select', options:[['lent','I lent them money'],['owe','I owe them']], v:n.dir },
    { k:'amount', label:'Amount (£)', type:'money', v:pounds(n.amount), required:true },
    { k:'due', label:'Due date (optional)', type:'date', v:n.due },
    { k:'note', label:'Note', v:n.note }
  ], o => { const { group, ...rest } = o; upsert('loans', { ...n, ...rest, amount:Math.abs(P(o.amount)) }); setGroup(o.person, group); }, l && (() => remove('loans', l.id)));
}
function addPart(list, item, key, title) {
  sheet(title, [{ k:'amount', label:'Amount (£)', type:'money', required:true }, { k:'date', label:'Date', type:'date', v:today(), required:true }],
    o => upsert(list, { ...item, [key]:[...(item[key] || []), { id:uid(), date:o.date, amount:P(o.amount) }] }));
}
function editGoal(g) {
  const n = g || { name:'', target:0, date:'', adds:[] };
  sheet(g ? 'Edit goal' : 'New goal', [
    { k:'name', label:'Saving for', v:n.name, required:true },
    { k:'target', label:'Target (£)', type:'money', v:pounds(n.target), required:true },
    { k:'date', label:'Target date (optional)', type:'date', v:n.date }
  ], o => upsert('goals', { ...n, ...o, target:P(o.target) }), g && (() => remove('goals', g.id)));
}

/* ---------- ask about payments to people ---------- */
const ANSWERS = { out:[['sent','Sent to family'],['lent','I lent this'],['paidback','I paid them back']], in:[['gotback','They paid me back'],['borrowed','I borrowed this']] };
function review() {
  // Ask who pays you once a salary-sized payment has arrived; "later" waits until the app is reopened.
  if (!db.rules.payer && !payerLater && C.payerChoices(db).some(c => c.amount >= 50000)) return editPayer();
  const d = $('sheet'), queue = C.toReview(db), t = queue[0];
  if (!t) { if (d.open) d.close(); return; }
  const name = C.personFor(db, t), out = t.amount < 0, likely = C.suggestMark(db, t, name);
  d.innerHTML = `<form><h2>${gbp(Math.abs(t.amount))} ${out ? 'to' : 'from'} ${esc(C.nameFrom(t.desc))}</h2><p class="muted">${t.date.split('-').reverse().join('/')} · ${queue.length} to check</p>
    <label class="f">Person's name<input id="r-name" value="${esc(name)}" autocomplete="off"></label>
    <label class="f">Group<select id="r-group">${['Personal','Family'].map(g => `<option${g === groupOf(name) ? ' selected' : ''}>${g}</option>`).join('')}</select></label>
    ${ANSWERS[out ? 'out' : 'in'].map(([k, label]) => `<button type="button" class="btn ${k === likely ? 'primary' : ''}" data-answer="${k}">${label}${k === likely ? ' (suggested)' : ''}</button>`).join('')}
    <button type="button" class="btn" data-answer="no">Neither</button><button type="button" class="btn" data-answer="never">Never ask about this name</button><button type="button" class="btn" data-answer="later">Ask me later</button></form>`;
  d.querySelector('form').onsubmit = e => e.preventDefault();
  let changedGroup = false;
  $('r-group').onchange = () => { changedGroup = true; };
  $('r-name').onchange = () => { if (!changedGroup) $('r-group').value = groupOf($('r-name').value); };
  d.querySelectorAll('[data-answer]').forEach(b => b.onclick = () => {
    const kind = b.dataset.answer, person = $('r-name').value.trim() || name, key = C.nameFrom(t.imp).toLowerCase();
    if (kind === 'later') return d.close();
    if (kind === 'never') { db.people['x:' + key] = 1; touchSettings(); }
    else if (kind === 'no') upsert('txns', { ...t, checked:true });
    else {
      const sent = kind === 'sent';
      const item = { ...t, type:sent ? 'spend' : 'lending', cat:sent ? 'Family' : t.cat, mark:{ kind, person } };
      upsert('txns', item); relink(item, true); setGroup(person, sent ? 'Family' : $('r-group').value);
      db.people['a:' + key] = person; touchSettings();
    }
    render(); review();
  });
  if (!d.open) d.showModal();
}

/* ---------- shared pieces ---------- */
const txnRow = t => `<button class="row" data-act="txn" data-id="${t.id}"><span>${esc(t.desc)}<small>${esc(t.date.split('-').reverse().join('/'))} · ${t.mark ? `<strong>${esc(MARKS[t.mark.kind] + ' ' + t.mark.person)}</strong>` : esc(t.type === 'spend' || t.type === 'income' ? t.cat : (KINDS.find(k => k[0] === t.type) || [,''])[1])} · ${esc(t.account)}</small></span><b class="${t.amount > 0 ? 'good' : ''}">${t.amount > 0 ? '+' : ''}${gbp(t.amount)}</b></button>`;
const barLine = (label, value, max, text, cls) => `<div class="chart"><div class="top"><span>${esc(label)}</span><b>${text || gbp(value)}</b></div><div class="bar"><i class="${cls || ''}" style="width:${max > 0 ? Math.max(0, Math.min(100, value/max*100)) : 0}%"></i></div></div>`;
const card = (title, body) => `<section class="card">${title ? `<h2>${esc(title)}</h2>` : ''}${body}</section>`;
const empty = t => `<p class="muted">${esc(t)}</p>`;
const button = (act, label, primary, extra) => `<button class="btn ${primary ? 'primary' : ''}" data-act="${act}" ${extra || ''}>${esc(label)}</button>`;

function monthTotals(ym) { return C.monthSummary(db, ym); }
const savedIn = ym => db.goals.reduce((s, g) => s + (g.adds || []).filter(a => mon(a.date) === ym).reduce((x, a) => x + a.amount, 0), 0);
const outstanding = dir => db.loans.filter(l => l.dir === dir).reduce((s, l) => s + Math.max(0, l.amount - C.paidOn(l)), 0);

/* The months covered by the Home screen's Month, Year or Tax year choice. */
function period() {
  if (view === 'month') return { months:[month], label:monthName(month) };
  const y = +month.slice(0,4), start = view === 'year' ? `${y}-01` : `${+month.slice(5) >= 4 ? y : y - 1}-04`;
  return { months:Array.from({ length:12 }, (_, i) => C.addMonths(start, i)), label:view === 'year' ? String(y) : 'tax year ' + C.taxYear(month) };
}
const addUp = list => list.reduce((a, b) => { for (const k in b) if (typeof b[k] === 'number') a[k] = (a[k] || 0) + b[k]; return a; }, {});
const opened = new Set();
let payerLater = false;
function setPayer(name) {
  const old = db.rules.payer, payer = name.toUpperCase();
  if (old && old !== payer) db.txns.filter(t => C.isSalary(t) && C.fromPayer(t.imp || t.desc, t.amount, t.account, db.rules))
    .forEach(t => upsert('txns', { ...t, cat:'Other income' }));
  if (payer) db.rules.payer = payer; else delete db.rules.payer;
  touchSettings();
  db.txns.filter(t => !t.mark && !C.isSalary(t) && C.fromPayer(t.imp || t.desc, t.amount, t.account, db.rules))
    .forEach(t => upsert('txns', { ...t, type:'income', cat:'Salary', checked:true }));
  starts = C.periodStarts(db); month = mon(today());
}
function typePayer() {
  sheet('Who pays your salary?', [{ k:'payer', label:'Name as it shows on your statement', v:db.rules.payer || '' }], o => {
    if (o.payer && o.payer.length < 3) return 'Type at least 3 letters.';
    setPayer(o.payer);
  });
}
/* Pick the salary from your own statement; the largest payment in is suggested. */
function editPayer() {
  const list = C.payerChoices(db), d = $('sheet');
  if (!list.length) return typePayer();
  d.innerHTML = `<form><h2>Which one is your salary?</h2><p class="muted">Pick once. All money in from that name then counts as salary.</p>
    ${list.map((c, i) => `<button type="button" class="btn ${i ? '' : 'primary'}" data-payer="${i}">${esc(c.name)} · ${gbp(c.amount)} · ${c.date.split('-').reverse().join('/')}${i ? '' : ' (suggested)'}</button>`).join('')}
    <button type="button" class="btn" data-type>Type a name instead</button><button type="button" class="btn" data-x>Ask me later</button></form>`;
  d.querySelector('form').onsubmit = e => e.preventDefault();
  d.querySelectorAll('[data-payer]').forEach(b => b.onclick = () => { setPayer(list[+b.dataset.payer].name); d.close(); render(); review(); });
  d.querySelector('[data-type]').onclick = () => { d.close(); typePayer(); };
  d.querySelector('[data-x]').onclick = () => { payerLater = true; d.close(); review(); };
  if (!d.open) d.showModal();
}

/* ---------- screens ---------- */
const V = {};
V.home = () => {
  const { months, label } = period(), within = x => months.includes(mon(x.date));
  const t = addUp(months.map(monthTotals)), saved = months.reduce((s, m) => s + savedIn(m), 0), left = t.cashLeft - saved;
  const parts = months.map(monthTotals);
  const item = e => `<button class="row" data-act="${e.ledger ? 'nothing' : e.typed ? 'payment' : 'txn'}" data-id="${e.typed ? e.loan + '|' + e.id : e.id}"><span>${esc(e.label)}<small>${e.ledger ? '' : e.date.split('-').reverse().join('/')}${e.typed ? ' · typed in under Lending' : ''}${e.twice ? ' · <strong class="bad">possibly counted twice</strong>' : ''}</small></span><b>${gbp(e.amount)}</b></button>`;
  const sum = (label, v, key) => {
    const list = key ? parts.flatMap(p => p.lines[key]).sort((a,b) => b.date.localeCompare(a.date)) : [];
    if (!list.length) return `<div class="row"><span>${label}</span><b>${v}</b></div>`;
    return `<details data-line-key="${key}"${opened.has(key) ? ' open' : ''}><summary class="row"><span>${label} ›${list.some(e => e.twice) ? ' <strong class="bad">check</strong>' : ''}</span><b>${v}</b></summary>${list.map(item).join('')}</details>`;
  };
  const top = Object.entries(C.totals(db.txns, x => x.account !== 'aqua' && within(x)).cats).filter(c => c[1] > 0).sort((a,b) => b[1]-a[1]).slice(0,3);
  const cardTop = Object.entries(C.totals(db.txns, x => x.account === 'aqua' && within(x)).cats).filter(c => c[1] > 0).sort((a,b) => b[1]-a[1]).slice(0,3);
  const totalSaved = db.goals.reduce((s, g) => s + (g.adds || []).reduce((x, a) => x + a.amount, 0), 0);
  const waiting = C.toReview(db).length;
  const askPayer = !db.rules.payer && db.txns.some(x => x.type === 'income');
  return (askPayer ? card('', `<p>Tell the app who pays you, so their payments count as salary.</p>${button('payer', 'Set salary payer', true)}`) : '') + (waiting ? card('', `<p>${waiting} ${waiting === 1 ? 'payment' : 'payments'} to people to check.</p>${button('review', 'Check now', true)}`) : '') + card('', `<p class="muted">Left in ${esc(label)}${view === 'month' && starts[month] ? ` · counted from payday, ${starts[month].split('-').reverse().join('/')}` : ''}</p><span class="big ${left < 0 ? 'bad' : ''}">${gbp(left)}</span>${t.fromLedger ? `<p class="muted">Includes ${gbp(t.fromLedger)} salary from your ledger.</p>` : t.income ? '' : '<p class="muted">No pay counted yet: save this month on the Salary screen.</p>'}<div>${sum('Salary', gbp(t.salary), 'salary')}${sum('Other money in', gbp(t.otherIn), 'otherIn')}${t.fromCard ? sum('From credit card', gbp(t.fromCard), 'fromCard') : ''}${t.lendingIn ? sum('Borrowed or paid back to you', gbp(t.lendingIn), 'lendingIn') : ''}${sum('Bank and cash spending', '−' + gbp(t.cashSpend - t.familySent), 'cashSpend')}${sum('Sent to family', '−' + gbp(t.familySent), 'familySent')}${sum('Card payments', '−' + gbp(t.cardPaid), 'cardPaid')}${sum('Debts paid back', '−' + gbp(t.debtPaid), 'debtPaid')}${sum('Lent to people', '−' + gbp(t.lentOut), 'lentOut')}${sum('Goal savings', '−' + gbp(saved))}</div><p class="muted">Tap a line to see what is in it. Card purchases come off when you pay the card.</p>${button('txn', '+ Add transaction', true)}`) +
  `<div class="stats"><a href="#spending"><span class="muted">Money in</span><b>${gbp(t.income)}</b></a><a href="#spending"><span class="muted">Bank and cash spent</span><b>${gbp(t.cashSpend - t.familySent)}</b></a><a href="#family"><span class="muted">Sent to family</span><b>${gbp(t.familySent)}</b></a><a href="#card"><span class="muted">Spent on credit card</span><b>${gbp(t.spend - t.cashSpend)}</b></a>
  <a href="#goals"><span class="muted">Saved in goals</span><b>${gbp(totalSaved)}</b></a><a href="#card"><span class="muted">Owed on Aqua</span><b>${gbp(C.cardOwed(db))}</b></a>
  <a href="#lending"><span class="muted">Owed to you</span><b>${gbp(outstanding('lent'))}</b></a><a href="#lending"><span class="muted">You owe</span><b>${gbp(outstanding('owe'))}</b></a></div>` +
  card('Taking the most: bank and cash', top.length ? top.map(([c, v]) => barLine(c, v, top[0][1])).join('') : empty('Nothing spent from bank or cash yet.')) +
  card('Taking the most: credit card', cardTop.length ? cardTop.map(([c, v]) => barLine(c, v, cardTop[0][1], '', 's2')).join('') : empty('Nothing spent on the card in this period.')) +
  `<div><a class="row" href="#months"><span>All monthly totals</span><b>›</b></a><a class="row" href="#import"><span>Import a statement</span><b>›</b></a></div>`;
};
V.spending = () => {
  let list = db.txns.filter(t => mon(t.date) === month).sort((a,b) => b.date.localeCompare(a.date));
  const cats = [...new Set(list.map(t => t.cat))].sort();
  if (catFilter) list = list.filter(t => t.cat === catFilter);
  if (search) list = list.filter(t => (t.desc + ' ' + t.cat).toLowerCase().includes(search.toLowerCase()));
  return `<div class="actions">${button('txn', '+ Add', true)}<a class="btn" style="display:flex;align-items:center;justify-content:center;text-decoration:none;color:var(--accent)" href="#import">Import</a></div>
  <div class="grid2"><input id="search" type="search" placeholder="Search" value="${esc(search)}" aria-label="Search"><select id="cat" aria-label="Category"><option value="">All categories</option>${cats.map(c => `<option${c === catFilter ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>` +
  [['Bank and cash', list.filter(t => t.account !== 'aqua')], ['Credit card', list.filter(t => t.account === 'aqua')]].map(([name, part]) =>
    card(`${name}: ${gbp(-part.reduce((s, t) => t.type === 'spend' ? s + t.amount : s, 0))} spent`, part.length ? part.map(txnRow).join('') : empty('Nothing to show for this month.'))).join('');
};
V.budgets = () => {
  const t = monthTotals(month);
  return card('Monthly limits', CATS.map(c => {
    const lim = db.budgets[c], used = t.cats[c] || 0;
    return `<button class="row" data-act="budget" data-id="${esc(c)}"><span style="flex:1">${esc(c)}<small>${lim ? `${gbp(used)} of ${gbp(lim)}` : `${gbp(used)} spent · tap to set a limit`}</small>${lim ? `<span class="bar"><i class="${used > lim ? 'over' : ''}" style="width:${Math.max(0, Math.min(100, used/lim*100))}%"></i></span>` : ''}</span>${lim ? `<b class="${used > lim ? 'bad' : 'good'}">${used > lim ? gbp(used-lim) + ' over' : gbp(lim-used) + ' left'}</b>` : ''}</button>`;
  }).join(''));
};

/* salary */
const actualFor = ym => db.txns.filter(t => C.isSalary(t) && C.payMonth(t) === ym).reduce((s, t) => s + t.amount, 0);
function calcInput() { const k = db.calc; return { ...k, taxMonth:C.taxMonth(k.month) }; }
function payslip() {
  const s = calcInput(), a = C.calcMonth(s), b = C.calcMonth(s, true), g = v => gbp(Math.round(v*100));
  const rows = [['Basic pay','basic'],['Overtime','overtime'],['Out of hours','ooh'],['Gross pay','gross'],['Income tax','tax'],['National Insurance','ni'],['Pension','pension'],['Student loan','loan'],['Deductions','deductions'],['Expenses','expenses'],['Take-home','net']];
  return `<p class="muted">Take-home for ${esc(monthName(s.month))}</p><span class="big">${g(b.net)}</span>
  <table><tr><th></th><th>Normal</th><th>With extras</th></tr>${rows.filter(r => r[1] === 'net' || r[1] === 'basic' || a[r[1]] || b[r[1]]).map(r => `<tr><td>${r[0]}</td><td>${g(a[r[1]])}</td><td>${g(b[r[1]])}</td></tr>`).join('')}</table>
  <p class="muted">Hourly overtime rate ${g(b.hourly)}.${b.code.invalid ? ' <span class="bad">Tax code not recognised, so 1257L is used.</span>' : ''}${C.taxYear(s.month) !== C.RATES.year ? ` <span class="bad">This month is outside ${C.RATES.year}. Rates may have changed.</span>` : ''}</p>`;
}
const LINES = { overtime:{ title:'Overtime', f:[['hours','Hours'],['mult','Paid at']], blank:{hours:'',mult:1.5} }, ooh:{ title:'Out of hours or on-call', f:[['qty','How many'],['rate','Each pays (£)']], blank:{qty:1,rate:''} }, expenses:{ title:'Reimbursed expenses (not taxed)', f:[['label','What for'],['amount','Amount (£)']], blank:{label:'',amount:''} }, deductions:{ title:'Deductions (taken from your pay)', f:[['label','What for'],['amount','Amount (£)']], blank:{label:'',amount:''} } };
V.salary = () => {
  const k = db.calc;
  const inp = (key, label, type) => `<label class="f">${label}<input data-calc="${key}" type="${type || 'text'}" ${type ? '' : 'inputmode="decimal"'} value="${esc(k[key])}"></label>`;
  const sel = (key, label, opts, val) => `<label class="f">${label}<select data-calc="${key}">${opts.map(([v,t]) => `<option value="${v}"${String(v) === String(val) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const lines = kind => `<h2>${LINES[kind].title}</h2>${k[kind].map((r, i) => `<div class="line">${LINES[kind].f.map(([key, label]) => key === 'mult'
      ? `<label class="f">${label}<select data-line="${kind}.${i}.mult">${[1,1.25,1.5,2].map(v => `<option value="${v}"${+r.mult === v ? ' selected' : ''}>${v}×</option>`).join('')}</select></label>`
      : `<label class="f">${label}<input data-line="${kind}.${i}.${key}" ${key === 'label' ? '' : 'inputmode="decimal"'} value="${esc(r[key])}"></label>`).join('')}<button class="btn" data-act="rmline" data-id="${kind}.${i}" aria-label="Remove">×</button></div>`).join('')}${button('addline', '+ Add', false, `data-id="${kind}"`)}`;
  const ledger = [...db.salary].sort((a,b) => b.id.localeCompare(a.id));
  const years = [...new Set(ledger.map(r => C.taxYear(r.id)))];
  return card('Salary payer', `<p class="muted">${db.rules.payer ? `Money in from ${esc(db.rules.payer)} counts as salary.` : 'Not set.'} Kept on this device only.</p>${button('payer', db.rules.payer ? 'Change' : 'Set salary payer')}`) + card('Calculator', `<div class="grid2">${inp('salary','Yearly salary (£)')}${inp('month','Pay month','month')}
    ${sel('codeSel','Tax code', [...CODES.map(c => [c,c]), ['other','Other']], k.custom ? 'other' : k.code)}${k.custom ? inp('code','Your tax code', 'text') : ''}
    ${sel('region','Where you pay tax', [['ruk','England, Wales, NI'],['scot','Scotland']], k.region)}${inp('hours','Hours a week')}${inp('rate','Own hourly rate (optional)')}
    ${inp('pensionPct','Pension %')}${sel('pensionType','Pension type', [['sacrifice','Salary sacrifice'],['netpay','Net pay'],['ras','Relief at source']], k.pensionType)}
    ${sel('loan','Student loan', [['none','None'],['plan1','Plan 1'],['plan2','Plan 2'],['plan4','Plan 4'],['plan5','Plan 5']], k.loan)}${sel('pg','Postgraduate loan', [['','No'],['1','Yes']], k.pg ? '1' : '')}</div>`) +
  card('Extras this month', lines('overtime') + lines('ooh') + lines('expenses') + lines('deductions')) +
  `<section class="card"><div id="payslip" style="display:contents">${payslip()}</div>${button('savepay', 'Save to salary ledger', true)}</section>` +
  (years.length ? years.map(y => {
    const list = ledger.filter(r => C.taxYear(r.id) === y);
    const total = list.reduce((s, r) => s + (r.actual || actualFor(r.id) || r.expected), 0);
    return card('Salary ledger ' + y, `<p class="muted">Total ${gbp(total)} (actual where known, otherwise expected)</p>` + list.map(r => {
      const act = r.actual || actualFor(r.id), diff = act - r.expected;
      return `<button class="row" data-act="pay" data-id="${r.id}"><span>${esc(monthName(r.id))}<small>Code ${esc(r.code)} · expected ${gbp(r.expected)}${act ? ` · paid ${gbp(act)}` : ''}</small><small>Overtime ${gbp(r.overtime)} · on-call ${gbp(r.ooh)} · expenses ${gbp(r.expenses)}</small><small>Tax ${gbp(r.tax)} · NI ${gbp(r.ni)} · pension ${gbp(r.pension)} · loan ${gbp(r.loan)} · deductions ${gbp(r.deductions)}</small></span><b class="${act && Math.abs(diff) > 100 ? 'bad' : ''}">${act ? (Math.abs(diff) > 100 ? `Check ${diff > 0 ? '+' : ''}${gbp(diff)}` : 'Matches') : 'No payment yet'}</b></button>`;
    }).join(''));
  }).join('') : card('Salary ledger', empty('No months saved yet.')));
};
function savePay() {
  const s = calcInput(), r = C.calcMonth(s, true), p = v => Math.round(v*100);
  if (!r.basic) return toast('Enter your yearly salary first.');
  const old = db.salary.find(x => x.id === s.month);
  upsert('salary', { id:s.month, code:String(s.code).toUpperCase(), basic:p(r.basic), overtime:p(r.overtime), ooh:p(r.ooh), expenses:p(r.expenses), tax:p(r.tax), ni:p(r.ni), pension:p(r.pension), loan:p(r.loan), deductions:p(r.deductions), expected:p(r.net), actual:old ? old.actual : 0 });
  toast(`${monthName(s.month)} saved.`);
}

function loanRow(l) {
  const left = l.amount - C.paidOn(l), late = left > 0 && l.due && l.due < today();
  return `<div class="chart"><button class="row" data-act="loan" data-id="${l.id}"><span>${esc(l.person)}<small class="${late ? 'bad' : ''}">${l.dir === 'lent' ? 'Lent' : 'I owe'} · ${left <= 0 ? 'Settled' : `${gbp(C.paidOn(l))} of ${gbp(l.amount)} repaid${l.due ? ' · due ' + l.due.split('-').reverse().join('/') : ''}`}${l.note ? ' · ' + esc(l.note) : ''}</small></span><b>${gbp(Math.max(0,left))}</b></button>${left > 0 ? button('repay', 'Record a repayment', false, `data-id="${l.id}"`) : ''}</div>`;
}
V.lending = () => {
  const owed = (list, dir) => list.filter(l => l.dir === dir).reduce((s, l) => s + Math.max(0, l.amount - C.paidOn(l)), 0);
  const repayments = db.loans.flatMap(l => (l.payments || []).map(p => ({ ...p, person:l.person, dir:l.dir }))).sort((a,b) => b.date.localeCompare(a.date));
  return `<p class="muted">Owed to you: ${gbp(outstanding('lent'))} · You owe: ${gbp(outstanding('owe'))}</p>` +
    ['Family','Personal'].map(group => {
      const list = db.loans.filter(l => groupOf(l.person) === group);
      return card(`${group} lending`, `<p class="muted">Owed to you ${gbp(owed(list,'lent'))} · you owe ${gbp(owed(list,'owe'))}</p>` + (list.length ? list.map(loanRow).join('') : empty('Nothing recorded.')));
    }).join('') +
    card('Repayments', repayments.length ? repayments.map(p => `<div class="row"><span>${esc(p.person)}<small>${p.date.split('-').reverse().join('/')} · ${p.dir === 'owe' ? 'I paid back' : 'Paid me back'} · ${groupOf(p.person)}</small></span><b class="${p.dir === 'lent' ? 'good' : ''}">${gbp(p.amount)}</b></div>`).join('') : empty('No repayments yet.')) +
    button('loan', '+ New record', true);
};
V.family = () => {
  const sent = db.txns.filter(t => t.type === 'spend' && t.cat === 'Family').sort((a,b) => b.date.localeCompare(a.date));
  const sumOf = list => gbp(list.reduce((s, t) => s - t.amount, 0));
  const line = (label, v) => `<div class="row"><span>${esc(label)}</span><b>${v}</b></div>`;
  const people = {}; for (const t of sent) { const who = t.mark ? t.mark.person : t.desc; (people[who] = people[who] || []).push(t); }
  const lending = db.loans.filter(l => groupOf(l.person) === 'Family');
  return card('Sent to family', line(monthName(month), sumOf(sent.filter(t => mon(t.date) === month))) + line(month.slice(0,4), sumOf(sent.filter(t => mon(t.date).startsWith(month.slice(0,4))))) + line('All time', sumOf(sent))) +
    (sent.length ? card('By person', Object.entries(people).map(([who, list]) => line(who, sumOf(list))).join('')) : '') +
    card('Payments', sent.length ? sent.map(txnRow).join('') : empty('Nothing yet. Mark a payment as "Sent to family".')) +
    card('Family lending', lending.length ? lending.map(loanRow).join('') : empty('Nothing recorded.'));
};
V.goals = () => db.goals.map(g => {
  const have = (g.adds || []).reduce((s, a) => s + a.amount, 0), need = C.monthlyNeeded(g, today());
  return card(g.name, barLine('Progress', have, g.target, `${gbp(have)} of ${gbp(g.target)}`) +
    `<p class="muted">${have >= g.target ? 'Reached.' : need == null ? 'No target date set.' : `Set aside ${gbp(need)} a month to reach it by ${g.date.split('-').reverse().join('/')}.`}</p>
    <div class="actions">${button('gadd', 'Add money', true, `data-id="${g.id}"`)}${button('goal', 'Edit', false, `data-id="${g.id}"`)}</div>`);
}).join('') + (db.goals.length ? '' : card('', empty('Set a target, such as an emergency fund or a holiday.'))) + button('goal', '+ New goal', true);
V.card = () => {
  const list = db.txns.filter(t => t.account === 'aqua').sort((a,b) => b.date.localeCompare(a.date));
  return card('Aqua card', `<span class="big">${gbp(C.cardOwed(db))}</span><p class="muted">Still owed: your starting balance, plus purchases, minus payments from the card statement or your bank.</p><div class="actions">${button('cardpay', 'Record a card payment', true)}${button('cardcash', 'Money from card to bank')}${button('opening', 'Set starting balance')}</div>`) +
  card('Card transactions', list.length ? list.slice(0,200).map(txnRow).join('') : empty('None yet. Import a statement or add one with account "Aqua card".'));
};

/* charts */
V.charts = () => {
  const ty = C.taxYear(month + '-01');
  const inRange = d => range === 'all' || (range === 'year' ? C.taxYear(mon(d)) === ty : mon(d) === month);
  const t = C.totals(db.txns, x => inRange(x.date));
  const cats = Object.entries(t.cats).filter(c => c[1] > 0).sort((a,b) => b[1]-a[1]);
  const months = [-5,-4,-3,-2,-1,0].map(k => C.addMonths(month, k));
  const series = months.map(m => ({ m, ...monthTotals(m), saved:savedIn(m) }));
  const max = Math.max(1, ...series.flatMap(s => [s.income, s.spend]));
  const pay = months.map(m => db.salary.find(r => r.id === m)).filter(Boolean);
  const payMax = Math.max(1, ...pay.map(r => r.basic + r.overtime + r.ooh + r.expenses));
  const trendCat = catFilter && CATS.includes(catFilter) ? catFilter : (cats[0] ? cats[0][0] : 'Groceries');
  const trend = series.map(s => s.cats[trendCat] || 0);
  const budgets = Object.entries(db.budgets), now = monthTotals(month);
  const open = db.loans.filter(l => l.amount > C.paidOn(l)), lmax = Math.max(1, ...open.map(l => l.amount - C.paidOn(l)));

  const left = now.income - now.spend;
  const prev = [-3,-2,-1].map(k => monthTotals(C.addMonths(month, k)));
  const used = prev.filter(p => p.spend > 0).length;
  const rising = used ? Object.entries(now.cats).map(([c, v]) => [c, v - prev.reduce((s, p) => s + (p.cats[c] || 0), 0) / used]).filter(x => x[1] > 500).sort((a,b) => b[1]-a[1]).slice(0,3) : [];
  const top3 = Object.entries(now.cats).filter(c => c[1] > 0).sort((a,b) => b[1]-a[1]).slice(0,3);
  const rec = C.recurring(db.txns).slice(0,6);
  const need = db.goals.map(g => [g.name, C.monthlyNeeded(g, today())]).filter(x => x[1] > 0);
  const li = (a, b) => `<div class="row"><span>${esc(a)}</span><b>${b}</b></div>`;

  return card(`What you could save (${monthName(month)})`, li('Money in minus spending', gbp(left)) +
      (top3.length ? `<p class="muted">10% off your biggest categories</p>` + top3.map(([c,v]) => li(c, gbp(Math.round(v*.1)))).join('') : '') +
      (rising.length ? `<p class="muted">Above the recent monthly average</p>` + rising.map(([c,v]) => li(c, '+' + gbp(Math.round(v)))).join('') : '') +
      (rec.length ? `<p class="muted">Repeat payments (3+ months)</p>` + rec.map(r => li(r.name, gbp(r.amount))).join('') : '') +
      (need.length ? `<p class="muted">Needed each month for your goals</p>` + need.map(([n,v]) => li(n, gbp(v))).join('') : '') +
      `<p class="muted">Calculated from your own entries. Not financial advice.</p>`) +
  [['Where bank and cash money goes', x => x.account !== 'aqua', ''], ['Where credit card money goes', x => x.account === 'aqua', 's2']].map(([name, match, colour]) => {
    const part = Object.entries(C.totals(db.txns, x => match(x) && inRange(x.date)).cats).filter(c => c[1] > 0).sort((a,b) => b[1]-a[1]);
    const all = part.reduce((s,x) => s+x[1], 0);
    return card(name, part.length ? part.map(([c,v]) => barLine(c, v, part[0][1], `${gbp(v)} · ${Math.round(v / all * 100)}%`, colour)).join('') : empty('No spending in this period.'));
  }).join('') +
  card('Money in against spending', `<div class="legend"><span><i></i>Money in</span><span><i class="s2"></i>All spending, card included</span></div>` + series.map(s => `<div class="chart"><div class="top"><span>${short(s.m)}</span><b>${gbp(s.income)} / ${gbp(s.spend)}</b></div><div class="bar"><i style="width:${s.income/max*100}%"></i></div><div class="bar"><i class="s2" style="width:${Math.max(0,s.spend)/max*100}%"></i></div></div>`).join('')) +
  card('Salary by month', pay.length ? `<div class="legend"><span><i></i>Basic</span><span><i class="s2"></i>Overtime</span><span><i class="s3"></i>On-call</span><span><i class="s4"></i>Expenses</span></div>` + pay.map(r => `<div class="chart"><div class="top"><span>${short(r.id)}</span><b>${gbp(r.actual || actualFor(r.id) || r.expected)} take-home</b></div><div class="bar">${[['basic',''],['overtime','s2'],['ooh','s3'],['expenses','s4']].map(([k,c]) => `<i class="${c}" style="width:${r[k]/payMax*100}%"></i>`).join('')}</div></div>`).join('') : empty('Save months in the salary ledger to see them here.')) +
  card('Category trend', `<select id="cat" aria-label="Category">${CATS.map(c => `<option${c === trendCat ? ' selected' : ''}>${c}</option>`).join('')}</select>` + months.map((m,i) => barLine(short(m), trend[i], Math.max(1,...trend))).join('')) +
  card(`Budget against actual (${short(month)})`, budgets.length ? budgets.map(([c,l]) => barLine(c, now.cats[c] || 0, l, `${gbp(now.cats[c] || 0)} of ${gbp(l)}`, (now.cats[c] || 0) > l ? 'over' : '')).join('') : empty('Set limits under More, Budgets.')) +
  card('Goal progress', db.goals.length ? db.goals.map(g => { const h = (g.adds||[]).reduce((s,a) => s+a.amount,0); return barLine(g.name, h, g.target, `${gbp(h)} of ${gbp(g.target)}`); }).join('') : empty('No goals yet.')) +
  card('Outstanding lending', open.length ? open.map(l => barLine(`${l.person} (${l.dir === 'lent' ? 'owes you' : 'you owe'})`, l.amount - C.paidOn(l), lmax, '', l.dir === 'owe' ? 's2' : '')).join('') : empty('Nothing outstanding.'));
};

const allMonths = () => [...new Set([...[...db.txns.map(t => t.date), ...db.loans.flatMap(l => (l.payments || []).map(p => p.date)), ...db.goals.flatMap(g => (g.adds || []).map(x => x.date))].map(mon), ...db.salary.map(r => r.id)])].sort().reverse();

/* CSV export: amounts in pounds. */
const n = p => (p || 0) / 100;
const byDate = list => [...list].sort((a,b) => a.date.localeCompare(b.date));
const REPORTS = {
  months:['Monthly totals', () => [['Month','Money in','From credit card','Borrowed or paid back to you','Bank and cash spending','Sent to family','Card payments','Debts paid back','Lent to people','Goal savings','Left','Spent on credit card'],
    ...allMonths().map(m => { const t = monthTotals(m), s = savedIn(m); return [m, n(t.income), n(t.fromCard), n(t.lendingIn), n(t.cashSpend - t.familySent), n(t.familySent), n(t.cardPaid), n(t.debtPaid), n(t.lentOut), n(s), n(t.cashLeft - s), n(t.spend - t.cashSpend)]; })]],
  txns:['Transactions', () => [['Date','Description','Amount','Kind','Category','Account','Person','Marked as','Group'],
    ...byDate(db.txns).map(t => [t.date, t.desc, n(t.amount), (KINDS.find(k => k[0] === t.type) || [,t.type])[1], t.cat, t.account, t.mark ? t.mark.person : '', t.mark ? MARKS[t.mark.kind].replace(':','') : '', t.mark ? groupOf(t.mark.person) : ''])]],
  salary:['Salary ledger', () => [['Month','Tax code','Basic','Overtime','On-call','Expenses','Tax','National Insurance','Pension','Student loan','Deductions','Expected take-home','Actually paid'],
    ...[...db.salary].sort((a,b) => a.id.localeCompare(b.id)).map(r => [r.id, r.code, n(r.basic), n(r.overtime), n(r.ooh), n(r.expenses), n(r.tax), n(r.ni), n(r.pension), n(r.loan), n(r.deductions), n(r.expected), r.actual || actualFor(r.id) ? n(r.actual || actualFor(r.id)) : ''])]],
  lending:['Lending', () => [['Person','Group','Which way','Amount','Repaid','Outstanding','Due','Note'],
    ...db.loans.map(l => [l.person, groupOf(l.person), l.dir === 'lent' ? 'They owe me' : 'I owe them', n(l.amount), n(C.paidOn(l)), n(Math.max(0, l.amount - C.paidOn(l))), l.due || '', l.note || ''])]],
  repayments:['Repayments', () => [['Date','Person','Group','Which way','Amount'],
    ...byDate(db.loans.flatMap(l => (l.payments || []).map(p => ({ ...p, person:l.person, dir:l.dir })))).map(p => [p.date, p.person, groupOf(p.person), p.dir === 'owe' ? 'I paid back' : 'Paid me back', n(p.amount)])]],
  goals:['Savings goals', () => [['Goal','Target','Saved','Target date'], ...db.goals.map(g => [g.name, n(g.target), n((g.adds || []).reduce((s,a) => s + a.amount, 0)), g.date || ''])]],
  budgets:['Budgets', () => [['Category','Monthly limit'], ...Object.entries(db.budgets).map(([c,v]) => [c, n(v)])]]
};
function exportCsv(key) {
  const rows = key === 'all' ? Object.values(REPORTS).flatMap(([title, make]) => [[title], ...make(), []]) : REPORTS[key][1]();
  return shareFile(new File(['\uFEFF' + C.toCSV(rows)], `budget-${key === 'all' ? 'everything' : key}-${today()}.csv`, { type:'text/csv' }));
}
V.export = () => card('Export to CSV', `<p class="muted">Opens in Excel, Numbers or Google Sheets. CSV files are not encrypted, so keep them somewhere private. To restore the app, use a backup instead.</p>
  ${button('csv', 'Everything in one file', true, 'data-id="all"')}${Object.entries(REPORTS).map(([k, [title]]) => button('csv', title, false, `data-id="${k}"`)).join('')}`);

V.months = () => {
  const list = allMonths();
  const line = (label, v) => `<tr><td>${label}</td><td>${v}</td></tr>`;
  return list.length ? list.map(m => {
    const t = monthTotals(m), saved = savedIn(m), left = t.cashLeft - saved;
    return card(monthName(m), `<table>${line('Money in', gbp(t.income))}${t.fromCard ? line('From credit card', gbp(t.fromCard)) : ''}${t.lendingIn ? line('Borrowed or paid back to you', gbp(t.lendingIn)) : ''}${line('Bank and cash spending', gbp(t.cashSpend - t.familySent))}${line('Sent to family', gbp(t.familySent))}${line('Card payments', gbp(t.cardPaid))}${line('Debts paid back', gbp(t.debtPaid))}${line('Lent to people', gbp(t.lentOut))}${line('Goal savings', gbp(saved))}<tr><th>Left</th><th class="${left < 0 ? 'bad' : 'good'}">${gbp(left)}</th></tr>${line('Spent on credit card', gbp(t.spend - t.cashSpend))}</table>${button('openmonth', 'Open ' + short(m), false, `data-id="${m}"`)}`);
  }).join('') : card('', empty('No months yet. Add a transaction, import a statement or save your salary.'));
};
V.more = () => card('', [['months','Monthly totals'],['budgets','Budgets'],['family','Family'],['lending','Lending'],['goals','Savings and goals'],['card','Aqua card'],['import','Import a statement'],['export','Export to CSV'],['settings','Backup and settings']].map(([h,t]) => `<a class="row" href="#${h}"><span>${t}</span><b>›</b></a>`).join(''));

/* import */
V.import = () => {
  if (!pending) return card('Import a statement', `<p class="muted">The file is read on this device. Only date, description and amount are kept. Long numbers are hidden.</p>
    <label class="f">Which account is it?<select id="acct"><option value="lloyds">Lloyds</option><option value="aqua">Aqua card</option></select></label>
    <label class="btn primary">Choose PDF or CSV<input id="file" type="file" accept=".pdf,.csv,application/pdf,text/csv" hidden></label>
    <p class="muted">Lloyds: sign in to Internet Banking in a desktop browser, open the account, then export transactions as CSV. PDF statements from any bank also work if they contain real text, not a scan. Always check the preview.</p>`);
  const p = pending, isPdf = !!p.lines;
  let r, columns = '';
  if (isPdf) {
    r = C.pdfToTxns(p.lines, p.account, db.rules, today());
    if (p.flip) r.txns.forEach(t => Object.assign(t, { amount:-t.amount }, C.classify(t.desc, -t.amount, t.account, db.rules)));
  } else {
    const cols = p.cols, head = p.rows[0];
    const pick = (k, label) => `<label class="f">${label}<select data-col="${k}"><option value="-1">None</option>${head.map((h,i) => `<option value="${i}"${cols[k] === i ? ' selected' : ''}>${esc(C.mask(h) || 'Column ' + (i+1))}</option>`).join('')}</select></label>`;
    const ready = cols.date >= 0 && cols.desc >= 0 && (cols.amount >= 0 || cols.debit >= 0 || cols.credit >= 0);
    r = ready ? C.rowsToTxns(p.rows, cols, p.account, db.rules, p.flip) : { txns:[], skipped:0 };
    columns = `<details${ready && r.txns.length ? '' : ' open'}><summary>Columns</summary><div class="grid2">${pick('date','Date')}${pick('desc','Description')}${pick('debit','Money out')}${pick('credit','Money in')}${pick('amount','Single amount')}</div></details>`;
  }
  r.txns.forEach(t => t.imp = t.desc);
  const fresh = C.newOnly(db.txns, r.txns);
  const same = C.findSimilar(db.txns, r.txns, fresh), matches = same.filter(Boolean).length;
  const ticked = i => same[i] ? !!p.add[i] : !p.off[i];
  const chosen = fresh.filter((t, i) => ticked(i)); p.fresh = chosen;
  // Typed entries that matched take the bank's amount and date; imported ones stay as saved.
  p.updates = fresh.flatMap((t, i) => same[i] && !p.add[i] && !same[i].imp ? [{ ...same[i], amount:t.amount, date:t.date, imp:t.desc }] : []);
  const note = (t, o) => !o ? '' : `<small>Same as saved: ${esc(o.desc)} ${gbp(Math.abs(o.amount))} on ${o.date.split('-').reverse().join('/')} · ${p.add[fresh.indexOf(t)] ? '<strong>saving both</strong>' : o.imp ? 'kept as one' : 'kept as one, using the statement amount'}</small>`;
  const total = sign => gbp(chosen.reduce((s, t) => Math.sign(t.amount) === sign ? s + Math.abs(t.amount) : s, 0));
  return card('Check before saving', `<p><b>${fresh.length - matches}</b> new · ${r.txns.length - fresh.length + matches} already saved · ${r.skipped} rows could not be read</p>
    <p class="muted">Ticked: money in ${total(1)}, money out ${total(-1)}. Compare with your statement.</p>${fresh.length ? '' : '<p class="bad">No transactions found. A scanned or photographed PDF cannot be read.</p>'}
    ${columns}<label class="f"><span><input type="checkbox" id="flip"${p.flip ? ' checked' : ''}> Reverse signs (if purchases show as money in)</span></label>
    <div class="actions">${button('cancelimport', 'Cancel')}${chosen.length || p.updates.length ? button('doimport', chosen.length ? `Save ${chosen.length}` : 'Save', true) : ''}</div>`) +
    card('Transactions found', (matches ? `<p class="muted">${matches} ${matches === 1 ? 'looks' : 'look'} like something already saved, so ${matches === 1 ? 'it is' : 'they are'} left unticked. Tick to keep both.</p>` : '') + (fresh.length ? fresh.map((t, i) => `<label class="row"><input type="checkbox" data-pick="${i}"${ticked(i) ? ' checked' : ''}${same[i] ? ' data-same="1"' : ''}><span style="flex:1">${esc(t.desc)}<small>${t.date.split('-').reverse().join('/')} · ${esc(t.cat)}${t.unsure ? ' · <span class="bad">check in or out</span>' : ''}</small>${note(t, same[i])}</span><b class="${t.amount > 0 ? 'good' : ''}">${t.amount > 0 ? '+' : ''}${gbp(t.amount)}</b></label>`).join('') : empty('Nothing new in this file.')));
};

/* settings and backup */
V.settings = () => card('Backup', `<p class="muted">Your data lives only on this device. Export a backup regularly. Add a passphrase to encrypt the file.</p>
  <label class="f">Passphrase (optional)<input id="pass" type="password" autocomplete="off"></label>
  <div class="actions">${button('export', 'Export backup', true)}<label class="btn">Import backup<input id="backup" type="file" accept=".json,application/json" hidden></label></div>
  <p class="muted">Importing merges the file with what is here. A forgotten passphrase cannot be recovered. Google Drive sync comes in a later stage.</p>`) +
  card('Erase', `<p class="muted">Removes everything from this device.</p><button class="btn danger" data-act="wipe">Erase all data</button>`);

const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function keyFrom(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations:600000, hash:'SHA-256' }, base, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
async function exportBackup() {
  const pass = $('pass').value; let text = JSON.stringify(db);
  if (pass) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name:'AES-GCM', iv }, await keyFrom(pass, salt), new TextEncoder().encode(text)));
    text = JSON.stringify({ encrypted:1, salt:b64(salt), iv:b64(iv), data:b64(data) });
  }
  return shareFile(new File([text], `budget-backup-${today()}.json`, { type:'application/json' }));
}
async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files:[file] }) && /iPhone|iPad|Android/.test(navigator.userAgent)) {
    try { await navigator.share({ files:[file] }); } catch (e) {}
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importBackup(file) {
  try {
    let o = JSON.parse(await file.text());
    if (o.encrypted) {
      const pass = $('pass').value;
      if (!pass) return toast('This backup is encrypted. Type the passphrase, then choose the file again.');
      const plain = await crypto.subtle.decrypt({ name:'AES-GCM', iv:unb64(o.iv) }, await keyFrom(pass, unb64(o.salt)), unb64(o.data));
      o = JSON.parse(new TextDecoder().decode(plain));
    }
    if (o.v !== 1 || !Array.isArray(o.txns)) throw new Error('format');
    const safe = x => /^[\w-]+$/.test(x.id) && JSON.stringify(x).length < 100000;
    for (const k of ['txns','salary','loans','goals']) o[k] = (o[k] || []).filter(safe);
    db = C.merge(db, o); db.calc = Object.assign(blankCalc(), db.calc); save(); render(); toast('Backup merged.');
  } catch (e) { toast('Could not open that backup. Check the file and passphrase.'); }
}

/* Text and positions from each page, grouped into lines. Everything stays on this device. */
async function readPdf(file) {
  const pdfjs = await import('./pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false });
  const doc = await task.promise, lines = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), content = await page.getTextContent();
    const items = content.items.filter(i => i.str && i.str.trim()).map(i => ({ x:i.transform[4], y:i.transform[5], w:i.width, str:i.str }));
    items.sort((a,b) => b.y - a.y || a.x - b.x);
    let row = [], y = null;
    const flush = () => { if (row.length) lines.push(row.sort((a,b) => a.x - b.x)); row = []; };
    for (const it of items) { if (y === null || Math.abs(it.y - y) > 3) { flush(); y = it.y; } row.push(it); }
    flush();
  }
  await task.destroy();
  return lines;
}

/* ---------- events and routing ---------- */
const TITLES = { family:'Family', export:'Export to CSV', months:'Monthly totals', home:'Home', spending:'Spending', budgets:'Budgets', salary:'Salary', lending:'Lending', goals:'Savings and goals', card:'Credit card', charts:'Charts', import:'Import', settings:'Backup and settings', more:'More' };
const route = () => (location.hash.slice(1) in V ? location.hash.slice(1) : 'home');
function render() {
  starts = C.periodStarts(db);
  const r = route(), y = scrollY;
  $('title').textContent = TITLES[r];
  $('period').innerHTML = ['home','spending','budgets','charts','family'].includes(r)
    ? `${r === 'home' ? `<select id="show" aria-label="Show">${[['month','Month'],['year','Year'],['tax','Tax year']].map(([v,t]) => `<option value="${v}"${v === view ? ' selected' : ''}>${t}</option>`).join('')}</select> ` : ''}<button class="btn step" data-act="step" data-id="-1" aria-label="Previous">‹</button>${r === 'home' && view !== 'month' ? `<b>${esc(period().label.replace('tax year', 'Tax year'))}</b>` : `<input type="month" id="month" value="${month}" aria-label="Month">`}<button class="btn step" data-act="step" data-id="1" aria-label="Next">›</button>` + (r === 'charts' ? ` <select id="range" aria-label="Range">${[['month','Month'],['year','Tax year'],['all','All']].map(([v,t]) => `<option value="${v}"${v === range ? ' selected' : ''}>${t}</option>`).join('')}</select>` : '') : '';
  $('view').innerHTML = V[r]();
  document.querySelectorAll('#tabs a').forEach(a => {
    const on = a.hash === '#' + r || (a.hash === '#more' && ['months','export','family','budgets','lending','goals','card','import','settings'].includes(r));
    if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  scrollTo(0, y);
}
addEventListener('hashchange', () => { catFilter = ''; search = ''; render(); scrollTo(0,0); });

const by = (list, id) => db[list].find(x => x.id === id);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const act = b.dataset.act, id = b.dataset.id;
  if (act === 'step') { month = C.addMonths(month, +id * (route() === 'home' && view !== 'month' ? 12 : 1)); render(); }
  else if (act === 'openmonth') { month = id; view = 'month'; location.hash = 'home'; }
  else if (act === 'txn') editTxn(id && by('txns', id));
  else if (act === 'budget') editBudget(id);
  else if (act === 'loan') editLoan(id && by('loans', id));
  else if (act === 'repay') addPart('loans', by('loans', id), 'payments', 'Record a repayment');
  else if (act === 'goal') editGoal(id && by('goals', id));
  else if (act === 'gadd') addPart('goals', by('goals', id), 'adds', 'Add to goal');
  else if (act === 'cardcash') sheet('Money from your card to your bank', [{ k:'amount', label:'Amount (£)', type:'money', required:true }, { k:'date', label:'Date', type:'date', v:today(), required:true }],
    o => upsert('txns', { date:o.date, amount:Math.abs(P(o.amount)), account:'lloyds', type:'cardcash', cat:'From credit card', desc:'Money from Aqua card' }));
  else if (act === 'cardpay') sheet('Card payment from your bank', [{ k:'amount', label:'Amount (£)', type:'money', required:true }, { k:'date', label:'Date', type:'date', v:today(), required:true }],
    o => upsert('txns', { date:o.date, amount:-Math.abs(P(o.amount)), account:'lloyds', type:'transfer', cat:'Card payment', desc:'Aqua card payment' }));
  else if (act === 'opening') sheet('Card starting balance', [{ k:'amount', label:'Owed before your first recorded transaction (£)', type:'money', v:pounds(db.cardOpening) }], o => { db.cardOpening = P(o.amount); touchSettings(); });
  else if (act === 'addline') { db.calc[id].push({ ...LINES[id].blank }); touchSettings(); render(); }
  else if (act === 'rmline') { const [k,i] = id.split('.'); db.calc[k].splice(+i, 1); touchSettings(); render(); }
  else if (act === 'savepay') { savePay(); render(); }
  else if (act === 'pay') {
    const r = db.salary.find(x => x.id === id);
    sheet(monthName(id), [{ k:'actual', label:'Actually paid (£). Blank uses the imported salary.', type:'money', v:pounds(r.actual) }], o => upsert('salary', { ...r, actual:P(o.actual) }), () => remove('salary', id));
  }
  else if (act === 'doimport') {
    pending.fresh.forEach(t => { const { unsure, ...item } = t; upsert('txns', item); });
    pending.updates.forEach(t => { upsert('txns', t); relink(t, true); });
    const latest = [...pending.fresh, ...pending.updates].map(t => t.date).sort().pop();
    toast(`${pending.fresh.length} transactions saved${pending.updates.length ? `, ${pending.updates.length} updated` : ''}.`); starts = C.periodStarts(db); month = mon(latest); pending = null; location.hash = 'spending'; review();
  }
  else if (act === 'review') review();
  else if (act === 'payment') {
    const [loanId, payId] = id.split('|'), l = by('loans', loanId), pay = l.payments.find(x => x.id === payId);
    const keep = l.payments.filter(x => x.id !== payId);
    sheet('Repayment to ' + l.person, [{ k:'amount', label:'Amount (£)', type:'money', v:pounds(pay.amount), required:true }, { k:'date', label:'Date', type:'date', v:pay.date, required:true }],
      o => upsert('loans', { ...l, payments:[...keep, { ...pay, amount:Math.abs(P(o.amount)), date:o.date }] }), () => upsert('loans', { ...l, payments:keep }));
  }
  else if (act === 'payer') editPayer();
  else if (act === 'cancelimport') { pending = null; render(); }
  else if (act === 'export') exportBackup();
  else if (act === 'csv') exportCsv(id);
  else if (act === 'wipe') {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to erase everything'; return; }
    localStorage.removeItem(KEY); readOnly = false; db = blank(); render(); toast('All data erased.');
  }
});
// Remember which lines are open across redraws.
document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.lineKey; if (k) opened[e.target.open ? 'add' : 'delete'](k); }, true);
document.addEventListener('input', e => {
  const t = e.target, k = t.dataset.calc, line = t.dataset.line;
  if (k && k !== 'codeSel' && t.tagName === 'INPUT') {
    if (k === 'month' && !/^\d{4}-\d\d$/.test(t.value)) return;
    db.calc[k] = t.value; touchSettings(); $('payslip').innerHTML = payslip();
  } else if (line) {
    const [kind,i,key] = line.split('.'); db.calc[kind][+i][key] = t.value; touchSettings(); $('payslip').innerHTML = payslip();
  } else if (t.id === 'search') {
    search = t.value; const pos = t.selectionStart; render(); const s = $('search'); s.focus(); try { s.setSelectionRange(pos,pos); } catch (x) {}
  }
});
document.addEventListener('change', e => {
  const t = e.target, k = t.dataset.calc;
  if (t.id === 'month') { if (t.value) month = t.value; render(); }
  else if (t.id === 'show') { view = t.value; render(); }
  else if (t.id === 'range') { range = t.value; render(); }
  else if (t.id === 'cat') { catFilter = t.value; render(); }
  else if (k && t.tagName === 'SELECT') {
    if (k === 'codeSel') { db.calc.custom = t.value === 'other'; if (!db.calc.custom) db.calc.code = t.value; }
    else db.calc[k] = k === 'pg' ? !!t.value : t.value;
    touchSettings(); render();
  }
  else if (t.dataset.col) { pending.cols[t.dataset.col] = +t.value; render(); }
  else if (t.id === 'flip') { pending.flip = t.checked; pending.off = {}; pending.add = {}; render(); }
  else if (t.dataset.pick) { if (t.dataset.same) pending.add[t.dataset.pick] = t.checked; else pending.off[t.dataset.pick] = !t.checked; render(); }
  else if (t.id === 'backup' && t.files[0]) importBackup(t.files[0]);
  else if (t.id === 'file' && t.files[0]) {
    const account = $('acct').value;
    const file = t.files[0];
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      toast('Reading the PDF…');
      readPdf(file).then(lines => { pending = { lines, account, flip:false, off:{}, add:{} }; render(); })
        .catch(e => toast(e && e.name === 'PasswordException' ? 'This PDF has a password. Save an unlocked copy first.' : 'Could not read that PDF.'));
    } else file.text().then(text => {
      const rows = C.parseCSV(text);
      if (rows.length < 2) return toast('That file has no transactions, or is not a CSV.');
      pending = { rows, account, cols:C.guessColumns(rows[0]), flip:false, off:{}, add:{} }; render();
    });
  }
});

render();
if (!readOnly) review();
if (readOnly) toast('Saved data could not be read. Export nothing and tell Claude.');
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
