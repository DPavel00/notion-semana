(async function () {
  const $ = (id) => document.getElementById(id);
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

  const b64 = (x) => Uint8Array.from(atob(x), (c) => c.charCodeAt(0));
  async function decrypt(pass, enc) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(enc.salt), iterations: enc.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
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
  async function loadData() {
    if (window.WEEKS_DATA) return window.WEEKS_DATA;
    try {
      const r = await fetch("data/weeks.json", { cache: "no-cache" });
      if (r.ok) return await r.json();
    } catch {}
    const enc = await (await fetch("data/weeks.enc.json", { cache: "no-cache" })).json();
    let pass = store.get(), msg = "";
    for (;;) {
      if (!pass) pass = await askPass(msg);
      try { const d = await decrypt(pass, enc); store.set(pass); return d; }
      catch { store.del(); pass = null; msg = "Contraseña incorrecta"; }
    }
  }
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});

  let data;
  try { data = await loadData(); } catch (e) {
    $("range").textContent = "No hay datos: ejecuta primero la sincronización";
    return;
  }
  const weeks = data.weeks;
  if (!weeks.length) { $("range").textContent = "Sin semanas"; return; }

  $("picker").innerHTML = weeks
    .map((w, i) => `<option value="${i}">${w.id} · ${range(w.start, w.end)}</option>`)
    .join("");

  function currentIndex() {
    const t = todayISO();
    let i = weeks.findIndex((w) => w.start && w.start <= t && t <= (w.end || w.start));
    if (i >= 0) return i;
    // si hoy no cae en ninguna semana, la más cercana por delante; si no, la última
    i = weeks.findIndex((w) => w.start && w.start > t);
    return i >= 0 ? i : weeks.length - 1;
  }

  let idx = Math.max(0, weeks.findIndex((w) => "#" + w.id === location.hash));
  if (!location.hash || weeks[idx]?.id !== location.hash.slice(1)) idx = currentIndex();

  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function render() {
    const w = weeks[idx];
    history.replaceState(null, "", "#" + w.id);
    $("range").textContent = range(w.start, w.end) || w.id;
    $("sub").textContent = `Semana ${w.id}` + (w.id === weeks[currentIndex()].id ? " · esta semana" : "");
    $("picker").value = idx;
    $("prev").disabled = idx === 0;
    $("next").disabled = idx === weeks.length - 1;

    const main = $("content");
    main.innerHTML = "";
    if (!w.sections.length) {
      main.append(el("div", "empty", "No hay contenido en Notion para esta semana."));
      return;
    }
    for (const s of w.sections) {
      const sec = el("section");
      sec.append(el("h2", null, esc(s.name)));
      for (const p of s.pages) {
        const d = el("details", "page");
        d.append(el("summary", null, `${p.icon ? esc(p.icon) + " " : ""}${esc(p.title)}`));
        d.append(el("div", "body", `${p.html}<a class="open" href="${esc(p.url)}" target="_blank" rel="noopener">Abrir en Notion ↗</a>`));
        sec.append(d);
      }
      main.append(sec);
    }
    // si solo hay una página, ábrela
    const all = main.querySelectorAll("details.page");
    if (all.length === 1) all[0].open = true;
    $("toggle").textContent = "Expandir todo";
  }

  const go = (i) => { idx = Math.min(weeks.length - 1, Math.max(0, i)); render(); scrollTo(0, 0); };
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
    if (e.target.tagName === "SELECT") return;
    if (e.key === "ArrowLeft") go(idx - 1);
    if (e.key === "ArrowRight") go(idx + 1);
  });

  let tx = 0, ty = 0;
  addEventListener("touchstart", (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 40) go(idx + (dx < 0 ? 1 : -1));
  }, { passive: true });

  $("foot").textContent = "Sincronizado con Notion: " + new Date(data.generated).toLocaleString("es-ES");
  render();
})();
