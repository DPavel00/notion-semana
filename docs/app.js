(async function () {
  const $ = (id) => document.getElementById(id);

  // ---------- Utilidades ----------
  const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  const fmt = (iso) => { const [y, m, d] = iso.split("-").map(Number); return { y, m: MESES[m - 1], d }; };
  const range = (s, e) => {
    if (!s) return "";
    const a = fmt(s), b = fmt(e || s);
    if (a.m === b.m && a.y === b.y) return `${a.d}–${b.d} de ${b.m} de ${b.y}`;
    if (a.y === b.y) return `${a.d} de ${a.m} – ${b.d} de ${b.m} de ${b.y}`;
    return `${a.d} de ${a.m} de ${a.y} – ${b.d} de ${b.m} de ${b.y}`;
  };
  const todayISO = () => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // minúsculas y sin tildes, para buscar sin preocuparse de acentos
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const parser = new DOMParser();
  const strip = (html) => (parser.parseFromString(html || "", "text/html").body.textContent || "").replace(/\s+/g, " ").trim();
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const bookName = (b) => b.replace(/^\d+\.\s*/, "");

  // ---------- Carga y descifrado ----------
  const b64 = (x) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0));
  let keys = {};
  function deriveKey(pass, salt, iter) {
    const k = salt + iter;
    if (!keys[k]) {
      keys[k] = crypto.subtle
        .importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"])
        .then((base) => crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(salt), iterations: iter, hash: "SHA-256" },
          base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]));
    }
    return keys[k];
  }
  async function decrypt(pass, enc) {
    const key = await deriveKey(pass, enc.salt, enc.iter);
    const buf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(enc.iv) }, key, b64(enc.data));
    return JSON.parse(new TextDecoder().decode(buf));
  }
  const store = {
    get: () => { try { return localStorage.getItem("ns_pass"); } catch { return null; } },
    set: (v) => { try { localStorage.setItem("ns_pass", v); } catch {} },
    del: () => { try { localStorage.removeItem("ns_pass"); } catch {} },
  };
  function askPass(msg) {
    return new Promise((res) => {
      const o = $("lock"); o.hidden = false; $("lockmsg").textContent = msg || "";
      $("lockform").onsubmit = (e) => { e.preventDefault(); o.hidden = true; res($("pass").value); $("pass").value = ""; };
    });
  }
  async function getJSON(u) {
    try { const r = await fetch(u, { cache: "no-cache" }); if (r.ok) return await r.json(); } catch {}
    return null;
  }
  let pass = null;
  async function openEnc(enc) {
    let msg = "";
    for (;;) {
      if (!pass) pass = store.get();
      if (!pass) pass = await askPass(msg);
      try { const d = await decrypt(pass, enc); store.set(pass); return d; }
      catch { store.del(); pass = null; keys = {}; msg = "Contraseña incorrecta"; }
    }
  }
  async function load(name, globalVar) {
    if (window[globalVar]) return window[globalVar];
    const plainData = await getJSON(`data/${name}.json`);
    if (plainData) return plainData;
    const enc = await getJSON(`data/${name}.enc.json`);
    return enc ? openEnc(enc) : null;
  }
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});

  let data;
  try { data = await load("weeks", "WEEKS_DATA"); } catch {}
  if (!data) { $("range").textContent = "No hay datos: ejecuta primero la sincronización"; return; }
  const weeks = data.weeks;
  if (!weeks.length) { $("range").textContent = "Sin semanas"; return; }

  let perlas = null; // se carga después de pintar la semana
  const perlasReady = load("perlas", "PERLAS_DATA").then((d) => { perlas = d?.items || []; prepPerlas(); return perlas; }).catch(() => (perlas = []));

  // ---------- Vistas ----------
  let view = "semana";
  function setView(v) {
    view = v;
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.view === v));
    $("bar-semana").hidden = v !== "semana";
    $("bar-perlas").hidden = v !== "perlas";
    $("bar-buscar").hidden = v !== "buscar";
    if (v === "semana") renderWeek();
    if (v === "perlas") renderPerlas();
    if (v === "buscar") { renderSearch(); setTimeout(() => $("q").focus(), 50); }
    scrollTo(0, 0);
  }
  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));

  function card(icon, title, sub, html, url, id) {
    const d = el("details", "page");
    if (id) d.dataset.id = id;
    d.append(el("summary", null,
      `<span class="sum"><span class="t">${icon ? esc(icon) + " " : ""}${esc(title)}</span>${sub ? `<span class="s">${esc(sub)}</span>` : ""}</span>`));
    d.append(el("div", "body", `${html}<a class="open" href="${esc(url)}" target="_blank" rel="noopener">Abrir en Notion ↗</a>`));
    return d;
  }
  function openCard(id) {
    const d = id && document.querySelector(`details.page[data-id="${CSS.escape(id)}"]`);
    if (!d) return;
    d.open = true;
    setTimeout(() => d.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  // ---------- Semana ----------
  $("picker").innerHTML = weeks.map((w, i) => `<option value="${i}">${w.id} · ${range(w.start, w.end)}</option>`).join("");
  function currentIndex() {
    const t = todayISO();
    let i = weeks.findIndex((w) => w.start && w.start <= t && t <= (w.end || w.start));
    if (i >= 0) return i;
    i = weeks.findIndex((w) => w.start && w.start > t);
    return i >= 0 ? i : weeks.length - 1;
  }
  let idx = weeks.findIndex((w) => "#" + w.id === location.hash);
  if (idx < 0) idx = currentIndex();

  function renderWeek(openId) {
    const w = weeks[idx];
    history.replaceState(null, "", "#" + w.id);
    $("range").textContent = range(w.start, w.end) || w.id;
    $("sub").textContent = `Semana ${w.id}` + (idx === currentIndex() ? " · esta semana" : "");
    $("picker").value = idx;
    $("prev").disabled = idx === 0;
    $("next").disabled = idx === weeks.length - 1;
    $("toggle").textContent = "Expandir todo";

    const main = $("content");
    main.innerHTML = "";
    if (!w.sections.length) { main.append(el("div", "empty", "No hay contenido en Notion para esta semana.")); return; }
    for (const s of w.sections) {
      const sec = el("section");
      sec.append(el("h2", null, esc(s.name)));
      for (const p of s.pages) sec.append(card(p.icon, p.title, "", p.html, p.url, p.id));
      main.append(sec);
    }
    const all = main.querySelectorAll("details.page");
    if (all.length === 1) all[0].open = true;
    openCard(openId);
  }
  const go = (i) => { idx = Math.min(weeks.length - 1, Math.max(0, i)); renderWeek(); scrollTo(0, 0); };
  $("prev").onclick = () => go(idx - 1);
  $("next").onclick = () => go(idx + 1);
  $("today").onclick = () => go(currentIndex());
  $("picker").onchange = (e) => go(Number(e.target.value));
  $("toggle").onclick = () => {
    const all = [...document.querySelectorAll("details.page")];
    const open = all.some((d) => !d.open);
    all.forEach((d) => (d.open = open));
    $("toggle").textContent = open ? "Contraer todo" : "Expandir todo";
  };
  addEventListener("keydown", (e) => {
    if (view !== "semana" || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === "ArrowLeft") go(idx - 1);
    if (e.key === "ArrowRight") go(idx + 1);
  });
  let tx = 0, ty = 0;
  addEventListener("touchstart", (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  addEventListener("touchend", (e) => {
    if (view !== "semana") return;
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 40) go(idx + (dx < 0 ? 1 : -1));
  }, { passive: true });

  // ---------- Perlas ----------
  // capítulo y versículo numéricos para ordenar: «1 Pedro 1:6, 7» -> [1, 6]; «Jeremías 23» -> [23, 0]
  function cv(p) {
    const m = p.verse.match(/(\d+):(\d+)/);
    if (m) return [Number(m[1]), Number(m[2])];
    const c = (p.chapter || p.verse).match(/(\d+)\s*$/);
    return [c ? Number(c[1]) : 0, 0];
  }
  let books = [];
  function prepPerlas() {
    for (const p of perlas) { p._cv = cv(p); p._n = norm(`${p.verse} ${p.perla} ${strip(p.html)}`); }
    perlas.sort((a, b) => a.book.localeCompare(b.book) || a._cv[0] - b._cv[0] || a._cv[1] - b._cv[1] || a.verse.localeCompare(b.verse));
    books = [...new Set(perlas.map((p) => p.book).filter(Boolean))].sort();
    let saved = null;
    try { saved = localStorage.getItem("ns_libro"); } catch {}
    // por defecto, el libro de la última perla añadida
    const recent = [...perlas].filter((p) => p.date).sort((a, b) => b.date.localeCompare(a.date))[0]?.book;
    const sel = books.includes(saved) ? saved : recent || books[0];
    $("libro").innerHTML = books.map((b) => `<option value="${esc(b)}">${esc(bookName(b))} (${perlas.filter((p) => p.book === b).length})</option>`).join("");
    if (sel) $("libro").value = sel;
    if (view === "perlas") renderPerlas();
  }
  function renderPerlas(openId) {
    const main = $("content");
    main.innerHTML = "";
    if (perlas === null) { main.append(el("div", "empty", "Cargando perlas…")); return; }
    if (!perlas.length) { main.append(el("div", "empty", "No hay perlas sincronizadas. Comprueba que la tabla «Puntos sobresalientes» está conectada con la integración de Notion.")); return; }
    const book = $("libro").value;
    const terms = norm($("pfilter").value).split(/\s+/).filter(Boolean);
    const list = perlas.filter((p) => p.book === book && terms.every((t) => p._n.includes(t)));
    if (!list.length) { main.append(el("div", "empty", "Nada coincide con el filtro.")); return; }
    let sec, cur;
    for (const p of list) {
      const chap = p.chapter || `${bookName(p.book)} ${p._cv[0]}`;
      if (chap !== cur) { cur = chap; sec = el("section"); sec.append(el("h2", null, esc(chap))); main.append(sec); }
      sec.append(card("", p.verse, p.perla, p.html, p.url, p.id));
    }
    openCard(openId);
  }
  $("libro").onchange = () => { try { localStorage.setItem("ns_libro", $("libro").value); } catch {} $("pfilter").value = ""; renderPerlas(); scrollTo(0, 0); };
  $("pfilter").oninput = () => renderPerlas();

  // ---------- Buscador global ----------
  let index = null;
  async function buildIndex() {
    if (index) return index;
    await perlasReady;
    index = [];
    weeks.forEach((w, wi) => w.sections.forEach((s) => s.pages.forEach((p) => {
      const text = strip(p.html);
      index.push({ kind: "semana", wi, id: p.id, title: `${p.icon ? p.icon + " " : ""}${p.title}`,
        label: `Semana ${w.id} · ${s.name}`, text, n: norm(`${p.title} ${text}`), tn: norm(p.title), date: w.start || "" });
    })));
    for (const p of perlas || []) {
      const text = `${p.perla} — ${strip(p.html)}`;
      index.push({ kind: "perla", book: p.book, id: p.id, title: p.verse, label: `Perla · ${bookName(p.book)}`,
        text, n: p._n, tn: norm(p.verse), date: p.date || "" });
    }
    return index;
  }
  // resalta los términos; la normalización conserva la longitud del texto, así que las posiciones coinciden
  function highlight(raw, terms) {
    const n = norm(raw);
    const marks = [];
    for (const t of terms) { let i = n.indexOf(t); while (i >= 0) { marks.push([i, i + t.length]); i = n.indexOf(t, i + t.length); } }
    marks.sort((a, b) => a[0] - b[0]);
    let out = "", pos = 0;
    for (const [a, b] of marks) { if (a < pos) continue; out += esc(raw.slice(pos, a)) + "<mark>" + esc(raw.slice(a, b)) + "</mark>"; pos = b; }
    return out + esc(raw.slice(pos));
  }
  function snippet(r, terms) {
    const n = norm(r.text);
    let i = Math.min(...terms.map((t) => { const k = n.indexOf(t); return k < 0 ? Infinity : k; }));
    if (!isFinite(i)) i = 0;
    const a = Math.max(0, i - 60), b = Math.min(r.text.length, i + 140);
    return (a > 0 ? "…" : "") + highlight(r.text.slice(a, b), terms) + (b < r.text.length ? "…" : "");
  }
  let searchTimer;
  async function renderSearch() {
    const main = $("content");
    const terms = norm($("q").value).split(/\s+/).filter(Boolean);
    if (!terms.length || terms.join("").length < 2) {
      main.innerHTML = "";
      main.append(el("div", "empty", "Escribe una palabra, un tema o una cita (p. ej. «Ezequiel 1» o «amor de Dios»). No hace falta poner tildes."));
      return;
    }
    const idx2 = await buildIndex();
    // primero las que coinciden en el título; después, las más recientes
    const res = idx2.filter((r) => terms.every((t) => r.n.includes(t)))
      .map((r) => ({ r, s: terms.filter((t) => r.tn.includes(t)).length }))
      .sort((a, b) => b.s - a.s || b.r.date.localeCompare(a.r.date))
      .map((x) => x.r);
    main.innerHTML = "";
    main.append(el("p", "count", res.length ? `${res.length} resultado${res.length === 1 ? "" : "s"}${res.length > 100 ? " (se muestran 100)" : ""}` : "Sin resultados"));
    for (const r of res.slice(0, 100)) {
      const b = el("button", "result",
        `<span class="lbl">${esc(r.label)}</span><span class="t">${highlight(r.title, terms)}</span><span class="snip">${snippet(r, terms)}</span>`);
      b.onclick = () => {
        if (r.kind === "semana") { idx = r.wi; setView("semana"); renderWeek(r.id); }
        else { $("libro").value = r.book; $("pfilter").value = ""; setView("perlas"); renderPerlas(r.id); }
      };
      main.append(b);
    }
  }
  $("q").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 200); };
  $("q").onkeydown = (e) => { if (e.key === "Enter") e.target.blur(); };

  $("foot").textContent = "Sincronizado con Notion: " + new Date(data.generated).toLocaleString("es-ES");
  renderWeek();
})();
