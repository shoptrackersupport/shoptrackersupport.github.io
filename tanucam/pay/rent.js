/* ---------- Rent: bill one or many months, roll months forward on repeat, late fees ----------
   A rent line keeps its month (rentMonth "YYYY-MM") and unit (rentUnit), so its label can be rebuilt
   in any document language and moved on to the next months when the invoice repeats. */
const Rent = (() => {
  const ym = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  const fromYm = s => { const [y, m] = s.split("-").map(Number); return new Date(y, m - 1, 1); };
  const addMonths = (s, n) => { const d = fromYm(s); d.setMonth(d.getMonth() + n); return ym(d); };
  const monthLabel = (s, lang, country) => new Intl.DateTimeFormat(docLocale(lang, country), { month: "long", year: "numeric" }).format(fromYm(s));
  const lineName = (s, unit, lang, country) => `${dt(lang, "rentWord")} – ${monthLabel(s, lang, country)}${unit ? " · " + unit : ""}`;
  // Months shown in the picker: 2 back, this month, and 15 ahead.
  function months(today = new Date()) { const out = []; const start = ym(new Date(today.getFullYear(), today.getMonth() - 2, 1)); for (let i = 0; i < 18; i++) out.push(addMonths(start, i)); return out; }
  const isRent = l => !!(l && l.rentMonth);
  const makeLine = (s, amount, unit, lang, country) => ({ name: lineName(s, unit, lang, country), qty: 1, price: amount, rentMonth: s, rentUnit: unit || "" });
  // Months already on a customer's invoices (not void), so the picker can mark them.
  function billed(docs, customerId, exceptId) {
    const set = new Set();
    for (const d of docs) if (d.customerId === customerId && d.type === "invoice" && !d.void && d.id !== exceptId) for (const l of d.lines || []) if (isRent(l)) set.add(l.rentMonth + "|" + (l.rentUnit || ""));
    return set;
  }
  // Next invoice in a series: move every rent month on by n months.
  const shift = (lines, n, lang, country) => lines.map(l => isRent(l) ? { ...l, rentMonth: addMonths(l.rentMonth, n), name: lineName(addMonths(l.rentMonth, n), l.rentUnit, lang, country) } : l);
  // The next invoice in a series: for each unit, the months right after the last one billed
  // (count = 1 for monthly, 3 for quarterly…), so months paid ahead are never billed twice.
  function next(lines, count, lang, country) {
    const rent = lines.filter(isRent), other = lines.filter(l => !isRent(l));
    if (!rent.length) return lines;
    const units = [...new Set(rent.map(l => l.rentUnit || ""))], out = [];
    for (const u of units) {
      const mine = rent.filter(l => (l.rentUnit || "") === u), last = mine.map(l => l.rentMonth).sort().pop();
      const n = count || new Set(mine.map(l => l.rentMonth)).size;
      for (let i = 1; i <= n; i++) out.push({ ...mine[0], ...makeLine(addMonths(last, i), mine[0].price, u, lang, country) });
    }
    return [...out, ...other];
  }
  const periodMonths = every => ({ month: 1, quarter: 3, year: 12 })[every] || 0;
  // Late fee: due when rent is late by the grace days and none was added yet.
  function lateFeeDue(doc, customer, daysLate) {
    const r = customer && customer.rent;
    return !!(r && Money.num(r.lateFee) > 0 && (doc.lines || []).some(isRent) && !(doc.lines || []).some(l => l.lateFee) && daysLate >= (Number(r.graceDays) || 0) + 1);
  }
  // ----- Tenant rent link (no server: everything travels after the "#") -----
  const SITE = "https://shoptrackersupport.github.io/tanucam/rent/";
  // Last month the tenant has paid: rent months on receipts for money received directly, and on invoices paid in full.
  function paidThrough(customerId, docs, pays, today) {
    let last = "";
    for (const d of docs) {
      if (d.customerId !== customerId || d.void) continue;
      const paid = (d.type === "receipt" && !(d.paymentIds && d.paymentIds.length)) || (d.type === "invoice" && Money.invoiceStatus(d, pays, today).balance <= 0);
      if (paid) for (const l of d.lines || []) if (isRent(l) && l.rentMonth > last) last = l.rentMonth;
    }
    return last;
  }
  // Every month paid: rent lines on receipts for money received directly, and on invoices paid in full.
  function paidMonths(customerId, docs, pays, today) {
    const set = new Set();
    for (const d of docs) {
      if (d.customerId !== customerId || d.void) continue;
      const paid = (d.type === "receipt" && !(d.paymentIds && d.paymentIds.length)) || (d.type === "invoice" && Money.invoiceStatus(d, pays, today).balance <= 0);
      if (paid) for (const l of d.lines || []) if (isRent(l)) set.add(l.rentMonth);
    }
    return set;
  }
  // Months still owed, from the month rent started up to this month (gaps included), oldest first.
  const since = c => ((c.rent && c.rent.since) || (c.createdAt || "").slice(0, 7) || "").slice(0, 7);
  function owedMonths(c, docs, pays, today) {
    const start = since(c), now = today.slice(0, 7), paid = paidMonths(c.id, docs, pays, today), out = [];
    if (!start) return out;
    for (let m = start; m <= now && out.length < 120; m = addMonths(m, 1)) if (!paid.has(m)) out.push(m);
    return out;
  }
  // The tenant's own page: unit, rent, months paid, ways to pay, and the manager's WhatsApp for "I've paid".
  function tenantUrl(b, c, paid, today = new Date(), owed) {
    const r = c.rent || {};
    if (!owed && typeof UI !== "undefined") owed = owedMonths(c, UI.ofBiz("docs"), UI.ofBiz("payments"), UI.today());
    const m = (b.pay || []).filter(Pay.valid).map(x => { const y = {}; for (const k of ["type", "label", "number", "account", "name", "vpa", "key", "city", "user", "tag", "details", "iban", "bic", "url", "qr"]) if (x[k]) y[k] = x[k]; return y; });
    const data = { v: 1, x: "t", n: b.name || "", i: c.id, t: (c.name || "").split(/\s+/)[0], u: r.unit || "", a: Money.num(r.amount), c: b.currency || "", l: c.lang || b.lang || "en", k: b.country || "", p: paid || "", s: ym(today), w: intlPhone(b.phone || "", b.country).replace(/\D/g, ""), e: /@/.test(b.email || "") ? b.email.trim() : "", o: (owed || []).slice(0, 24), m };
    return SITE + "#" + Pay.b64u(JSON.stringify(data));
  }
  function readLink(text) {
    const h = String(text || "").match(/(?:tanucam\/rent\/|tanucaminvoice:\/\/rent\?d=)#?([A-Za-z0-9_-]{20,})/) || String(text || "").match(/^#?([A-Za-z0-9_-]{20,})$/);
    if (!h) return null;
    try { const d = JSON.parse(Pay.unb64u(h[1])); return d && d.v === 1 && ["t", "c", "p"].includes(d.x) ? d : null; } catch (e) { return null; }
  }
  // What the tenant sends back: the months, amount, method and the transaction code, for the manager to confirm.
  const confirmUrl = o => SITE + "#" + Pay.b64u(JSON.stringify({ v: 1, x: "c", ...o }));
  return { SITE, paidThrough, paidMonths, owedMonths, since, tenantUrl, readLink, confirmUrl, ym, addMonths, monthLabel, lineName, months, isRent, makeLine, billed, shift, next, periodMonths, lateFeeDue };
})();
