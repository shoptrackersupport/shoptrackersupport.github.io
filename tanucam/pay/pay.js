/* ---------- "How to pay me": payment lines and scannable QR codes ----------
   QR codes are made on the phone (qrcode-generator, MIT). The app never touches the money:
   the customer's own banking or wallet app does the payment.
   - UPI (India): upi://pay?pa=…&pn=…&am=…&cu=INR&tn=…   (NPCI deep-link format)
   - Pix (Brazil): "Pix Copia e Cola" BR Code, EMV fields + CRC16 (Banco Central do Brasil spec)
   - Payment link: any https link (PayPal.me, Stripe link, Paystack page, …)
   - Bank (euro): EPC069-12 "SEPA credit transfer" QR (BCD/002), read by European banking apps
   - Venmo (USA): https://venmo.com/<user>?txn=pay&amount=…&note=…   Cash App (USA): https://cash.app/$<tag>/<amount>
   - Zelle (USA): no public pay link, so the email or phone is shown (or the bank's own Zelle QR is reused)
   - Any method with the business's own official Scan-to-Pay sticker (M-Pesa, GCash, MoMo…):
     the sticker is scanned once and its exact contents are printed again (m.qr)
   - Everything else: a QR that shows the payment details as text, so nothing is mistyped */
const Pay = (() => {
  const ascii = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "").trim();
  const tlv = (id, v) => id + String(v.length).padStart(2, "0") + v;
  function crc16(s) { // CRC-16/CCITT-FALSE
    let c = 0xFFFF;
    for (let i = 0; i < s.length; i++) { c ^= s.charCodeAt(i) << 8; for (let j = 0; j < 8; j++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; }
    return c.toString(16).toUpperCase().padStart(4, "0");
  }
  function pix(m, amount, ref) {
    const ma = tlv("00", "br.gov.bcb.pix") + tlv("01", m.key.trim());
    let s = tlv("00", "01") + tlv("26", ma) + tlv("52", "0000") + tlv("53", "986");
    if (amount > 0) s += tlv("54", amount.toFixed(2));
    s += tlv("58", "BR") + tlv("59", ascii(m.name || "Recebedor").slice(0, 25)) + tlv("60", ascii(m.city || "Brasil").slice(0, 15));
    s += tlv("62", tlv("05", (ascii(ref).replace(/[^A-Za-z0-9]/g, "") || "***").slice(0, 25)));
    s += "6304";
    return s + crc16(s);
  }
  function upi(m, amount, ref) {
    const q = new URLSearchParams({ pa: m.vpa.trim(), pn: m.name || "" });
    if (amount > 0) q.set("am", amount.toFixed(2));
    q.set("cu", "INR"); if (ref) q.set("tn", ref);
    return "upi://pay?" + q.toString();
  }
  // PayPal: a PayPal.me name opens paypal.me/<name>/<amount><CUR>. With only an email, PayPal's
  // "Buy Now" link opens checkout to that email with the amount, currency and invoice number filled in.
  const ppName = m => { const u = String(m.user || "").trim().replace(/^(https?:\/\/)?(www\.)?paypal\.me\//i, "").replace(/^@/, "").replace(/\/.*$/, ""); return /@/.test(u) ? "" : u; };
  const ppEmail = m => { const u = String(m.user || "").trim().replace(/^mailto:/i, ""); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u) ? u : ""; };
  function paypal(m, amount, currency, ref) {
    const n = ppName(m);
    if (n) return "https://paypal.me/" + encodeURIComponent(n) + (amount > 0 ? "/" + amount.toFixed(2) + (currency || "") : "");
    const e = ppEmail(m); if (!e) return "";
    const q = new URLSearchParams({ cmd: "_xclick", business: e });
    if (amount > 0) q.set("amount", amount.toFixed(2));
    if (currency) q.set("currency_code", currency);
    if (ref) { q.set("item_name", ref); q.set("invoice", ref); }
    q.set("no_shipping", "1");
    return "https://www.paypal.com/cgi-bin/webscr?" + q.toString();
  }
  const venmoUser = m => String(m.user || "").trim().replace(/^(https?:\/\/)?(www\.)?venmo\.com\/(u\/)?/i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  function venmo(m, amount, ref) {
    const u = venmoUser(m); if (!u) return "";
    const q = new URLSearchParams({ txn: "pay" }); if (amount > 0) q.set("amount", amount.toFixed(2)); if (ref) q.set("note", ref);
    return "https://venmo.com/" + encodeURIComponent(u) + "?" + q.toString();
  }
  const cashTag = m => String(m.tag || "").trim().replace(/^(https?:\/\/)?(www\.)?cash\.app\//i, "").replace(/^\$/, "").replace(/[/?].*$/, "");
  function cashapp(m, amount) { const c = cashTag(m); if (!c) return ""; return "https://cash.app/$" + encodeURIComponent(c) + (amount > 0 ? "/" + amount.toFixed(2) : ""); }
  // SEPA credit transfer QR (EPC069-12 v2): banking apps fill in name, IBAN, amount and reference.
  function epc(m, amount, ref, payee) {
    const iban = String(m.iban || "").replace(/\s/g, "").toUpperCase();
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(iban)) return "";
    return ["BCD", "002", "1", "SCT", String(m.bic || "").replace(/\s/g, "").toUpperCase(), String(m.name || payee || "").slice(0, 70), iban,
      amount > 0 ? "EUR" + amount.toFixed(2) : "", "", "", String(ref || "").slice(0, 140)].join("\n");
  }
  // The text a QR code should hold for a payment method, or "" if it can't have one.
  function qrText(m, amount, ref, currency) {
    if (m.type === "upi" && m.vpa) return upi(m, currency === "INR" ? amount : 0, ref);
    if (m.type === "pix" && m.key) return pix(m, currency === "BRL" ? amount : 0, ref);
    if (m.type === "paypal") return paypal(m, amount, currency, ref);
    if (m.type === "venmo") return venmo(m, currency === "USD" ? amount : 0, ref);
    if (m.type === "cashapp") return cashapp(m, currency === "USD" ? amount : 0);
    if (m.type === "link" && /^https?:\/\//i.test(m.url || "")) return m.url.trim();
    return "";
  }
  // Short name of a method for labels under QR codes.
  const shortName = (m, L) => ({ mpesa_till: "M-Pesa Till", mpesa_paybill: "M-Pesa Paybill", airtel: "Airtel Money", gcash: "GCash", upi: "UPI", pix: "Pix", paypal: "PayPal", venmo: "Venmo", cashapp: "Cash App", zelle: "Zelle" }[m.type]
    || (m.type === "momo" ? m.label || L("momo") : m.type === "bank" ? L("bank") : m.label || L(m.type === "link" ? "payOnline" : "other")));
  // A QR for every method: { text, pay } — pay is false when it only shows the details to copy.
  function qrFor(m, amount, ref, currency, lang, payee, money) {
    const std = qrText(m, amount, ref, currency) || (m.type === "bank" && currency === "EUR" ? epc(m, amount, ref, payee) : "");
    if (std) return { text: std, pay: true, name: shortName(m, k => dt(lang, k)) };
    if (m.qr) return { text: m.qr, pay: true, name: shortName(m, k => dt(lang, k)) };
    const L = k => dt(lang, k);
    const rows = lines(m, lang, ref).map(([k, v]) => `${k}: ${v}`);
    if (amount > 0) rows.push(`${L("amount")}: ${money ? money(amount) : amount}`);
    if (ref) rows.push(`${L("reference")}: ${ref}`);
    if (payee) rows.push(payee);
    return { text: rows.join("\n"), pay: false, name: shortName(m, L) };
  }
  // QR matrix for drawing: { size, dark(r, c) }.
  function matrix(text, level) {
    const q = qrcode(0, level || "M");
    q.addData(unescape(encodeURIComponent(text)), "Byte"); // UTF-8 bytes
    q.make();
    return { size: q.getModuleCount(), dark: (r, c) => q.isDark(r, c) };
  }
  function drawQR(ctx, text, x, y, size, level) {
    // Whole-pixel squares, centred: even modules scan far better than blurred fractional ones.
    const m = matrix(text, level), quiet = 2, cell = Math.max(1, Math.floor(size / (m.size + quiet * 2)));
    const ox = Math.round(x + (size - m.size * cell) / 2), oy = Math.round(y + (size - m.size * cell) / 2);
    ctx.fillStyle = "#fff"; ctx.fillRect(x, y, size, size); ctx.fillStyle = "#000";
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++)
      if (m.dark(r, c)) ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
  }
  // Lines printed under "How to pay", in the document's language: [label, value].
  function lines(m, lang, ref) {
    const L = k => dt(lang, k);
    switch (m.type) {
      case "mpesa_till": return [["M-Pesa · " + L("till"), m.number]];
      case "mpesa_paybill": return [["M-Pesa · " + L("paybill"), m.number], [L("account"), m.account || ref]];
      case "momo": return [[(m.label || L("momo")), m.number + (m.name ? " · " + m.name : "")]];
      case "airtel": return [["Airtel Money", m.number + (m.name ? " · " + m.name : "")]];
      case "gcash": return [["GCash", m.number + (m.name ? " · " + m.name : "")]];
      case "upi": return [["UPI", m.vpa + (m.name ? " · " + m.name : "")]];
      case "pix": return [["Pix", m.key + (m.name ? " · " + m.name : "")]];
      case "venmo": return [["Venmo", "@" + venmoUser(m)]];
      case "cashapp": return [["Cash App", "$" + cashTag(m)]];
      case "zelle": return [["Zelle", String(m.user || "").trim() + (m.name ? " · " + m.name : "")]];
      case "paypal": return [["PayPal", ppName(m) ? "paypal.me/" + ppName(m) : String(m.user || "").trim()]];
      case "bank": return [[L("bank"), m.details || ""], ...(m.iban ? [["IBAN", m.iban + (m.bic ? " · BIC " + m.bic : "")]] : [])].filter(x => x[1]);
      case "link": return [[m.label || L("payOnline"), m.url]];
      default: return [[m.label || L("other"), m.details || ""]];
    }
  }
  const valid = m => !!({ mpesa_till: m.number, mpesa_paybill: m.number, momo: m.number, airtel: m.number, gcash: m.number, upi: m.vpa, pix: m.key, paypal: m.user, venmo: m.user, cashapp: m.tag, zelle: m.user, bank: m.details || m.iban, link: m.url, other: m.details }[m.type]);
  // ----- "Pay now" page -----
  // The invoice's amount and the business's chosen payment methods travel inside the link, after the "#".
  // Browsers never send that part to the website, so nothing about the customer or the business is stored anywhere.
  const PAGE = "https://shoptrackersupport.github.io/tanucam/pay/";
  const b64u = str => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const unb64u = str => decodeURIComponent(escape(atob(str.replace(/-/g, "+").replace(/_/g, "/"))));
  // Short names for the method fields keep the link (and its QR code) small.
  const SHORT = { type: "t", label: "o", number: "n", account: "a", name: "m", vpa: "v", key: "k", city: "c", user: "u", tag: "g", details: "x", iban: "i", bic: "b", url: "l", qr: "q" };
  const LONG = Object.fromEntries(Object.entries(SHORT).map(([k, v]) => [v, k]));
  function pageUrl(o) {
    const m = (o.methods || []).filter(valid).map(x => { const y = {}; for (const k in SHORT) if (x[k]) y[SHORT[k]] = x[k]; return y; });
    if (!m.length || !(o.amount > 0)) return "";
    const data = { v: 2, n: o.name || "", a: Math.round(o.amount * 100) / 100, c: o.currency || "", r: o.ref || "", l: o.lang || "en", m };
    if (o.country) data.k = o.country;
    if (o.due) data.d = o.due;
    return PAGE + "#" + b64u(JSON.stringify(data));
  }
  function readPage(hash) {
    try {
      const d = JSON.parse(unb64u(String(hash || "").replace(/^#/, "")));
      if (!d || !Array.isArray(d.m) || !d.m.length) return null;
      if (d.v === 2) d.m = d.m.map(x => { const y = {}; for (const k in x) y[LONG[k] || k] = x[k]; return y; });
      else if (d.v !== 1) return null;
      return d;
    } catch (e) { return null; }
  }
  // Mobile money has no web payment link; the phone's dialer opens the service's own menu (USSD) instead.
  const USSD = {
    mpesa_till: { KE: "*334#", TZ: "*150*00#" }, mpesa_paybill: { KE: "*334#", TZ: "*150*00#" },
    momo: { GH: "*170#", UG: "*165#", RW: "*182#", ZM: "*115#", CM: "*126#", CI: "*133#" },
    airtel: { UG: "*185#", TZ: "*150*60#" },
  };
  const ussd = (m, country) => (USSD[m.type] || {})[country] || "";
  return { b64u, unb64u, ussd, pageUrl, readPage, PAGE, paypal, venmo, cashapp, qrText, qrFor, epc, shortName, drawQR, lines, valid, pix, upi, crc16 };
})();
