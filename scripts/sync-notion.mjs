// Descarga de Notion el contenido semanal y las perlas, y lo guarda en docs/data/.
// Requiere Node 20+ (fetch nativo). Sin dependencias.
//
// Variables de entorno:
//   NOTION_TOKEN      (obligatoria) token de la integración interna de Notion
//   SITE_PASSPHRASE   (opcional)    si existe, genera los ficheros cifrados *.enc.json
//   ENCRYPT_ONLY      (opcional)    si existe, no escribe los ficheros en claro
//   PREV_URL          (opcional)    URL de la web publicada; reutiliza lo que no ha cambiado
//   NOTION_WEEKS_DB   (opcional)    ID de la base «Semanas»
//   NOTION_PERLAS_DB  (opcional)    ID de la base «Perlas de la Biblia»
import { writeFile, mkdir } from "node:fs/promises";
import { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } from "node:crypto";
import { renderBlocks } from "./render.mjs";

const TOKEN = process.env.NOTION_TOKEN;
const PASS = process.env.SITE_PASSPHRASE;
const WEEKS_DB = (process.env.NOTION_WEEKS_DB || "41d3599c-f7f6-8167-b564-cf4749b7a398").trim();
const PERLAS_DB = (process.env.NOTION_PERLAS_DB || "4193599c-f7f6-8192-af9a-fe6bf0bdf981").trim();
const PREV_URL = (process.env.PREV_URL || "").trim().replace(/\/?$/, "/");
// Orden en que se muestran las secciones (nombres de las relaciones en «Semanas»)
const SECTIONS = (process.env.SECTIONS ||
  "Tesoros de la Biblia,Busquemos perlas,Nuestra Vida Cristiana,WT Citas bíblicas,WT Answers")
  .split(",").map((s) => s.trim()).filter(Boolean);

if (!TOKEN) {
  console.error("Falta NOTION_TOKEN");
  process.exit(1);
}

// ---------- API de Notion ----------
const API = process.env.NOTION_API || "https://api.notion.com/v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function notion(path, { method = "GET", body } = {}, tries = 6) {
  for (let n = 0; n < tries; n++) {
    const res = await fetch(API + path, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 || res.status >= 500) {
      await sleep(Number(res.headers.get("retry-after")) * 1000 || 1000 * (n + 1));
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
    return res.json();
  }
  throw new Error(`Demasiados reintentos: ${path}`);
}

async function queryAll(dbId) {
  const out = [];
  let cursor;
  do {
    const r = await notion(`/databases/${dbId}/query`, {
      method: "POST",
      body: { page_size: 100, start_cursor: cursor },
    });
    out.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function getBlocks(id, depth = 0) {
  const blocks = [];
  let cursor;
  do {
    const q = `?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`;
    const r = await notion(`/blocks/${id}/children${q}`);
    blocks.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  if (depth < 3) {
    for (const b of blocks) {
      if (b.has_children && b.type !== "child_page" && b.type !== "child_database") {
        b.children = await getBlocks(b.id, depth + 1);
      }
    }
  }
  return blocks;
}

// Ejecuta fn sobre items con un máximo de n en paralelo
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    })
  );
  return out;
}

const plain = (arr = []) => arr.map((t) => t.plain_text).join("");
const titleOf = (page) => {
  const p = Object.values(page.properties).find((x) => x.type === "title");
  return plain(p?.title) || "(sin título)";
};
const iconOf = (page) => (page.icon?.type === "emoji" ? page.icon.emoji : "");

// ---------- Cifrado (AES-256-GCM, clave PBKDF2; el navegador lo abre con WebCrypto) ----------
const ITER = 250000;
let SALT, KEY;

function encrypt(obj) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final(), c.getAuthTag()]);
  return { iter: ITER, salt: SALT.toString("base64"), iv: iv.toString("base64"), data: ct.toString("base64") };
}

function decrypt(enc) {
  const key = pbkdf2Sync(PASS, Buffer.from(enc.salt, "base64"), enc.iter, 32, "sha256");
  const buf = Buffer.from(enc.data, "base64");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(enc.iv, "base64"));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString("utf8"));
}

// ---------- Reutilizar lo ya publicado: solo se descargan las páginas editadas ----------
let PREV = new Map();
let reused = 0, fetched = 0;

async function loadPrevious() {
  if (!PREV_URL || PREV_URL === "/" || !PASS) return;
  for (const f of ["weeks", "perlas"]) {
    try {
      const r = await fetch(`${PREV_URL}data/${f}.enc.json`, { cache: "no-store" });
      if (!r.ok) continue;
      const d = decrypt(await r.json());
      const pages = f === "weeks" ? d.weeks.flatMap((w) => w.sections.flatMap((s) => s.pages)) : d.items;
      for (const p of pages) if (p.id && p.edited && p.html != null) PREV.set(`${p.id}|${p.edited}`, p.html);
    } catch (e) {
      console.log(`Sin datos previos de ${f}: ${e.message}`);
    }
  }
  console.log(`Páginas reutilizables de la versión anterior: ${PREV.size}`);
}

async function bodyHtml(id, edited) {
  const k = `${id}|${edited}`;
  if (PREV.has(k)) {
    reused++;
    return PREV.get(k);
  }
  fetched++;
  return renderBlocks(await getBlocks(id));
}

// ---------- Semanas ----------
const pageCache = new Map();
function loadPage(id) {
  if (!pageCache.has(id)) {
    pageCache.set(
      id,
      (async () => {
        const page = await notion(`/pages/${id}`);
        return {
          id: page.id,
          title: titleOf(page),
          icon: iconOf(page),
          url: page.url,
          edited: page.last_edited_time,
          html: await bodyHtml(page.id, page.last_edited_time),
        };
      })()
    );
  }
  return pageCache.get(id);
}

async function loadWeeks() {
  const rows = await queryAll(WEEKS_DB);
  const weeks = await mapLimit(rows, 2, async (row) => {
    const props = row.properties;
    const id = plain(Object.values(props).find((p) => p.type === "title")?.title).trim(); // p. ej. "26.49"
    if (!id) return null;
    const date = Object.values(props).find((p) => p.type === "date")?.date;
    const sections = [];
    for (const name of SECTIONS) {
      const rel = props[name]?.relation || [];
      if (!rel.length) continue;
      const pages = [];
      for (const r of rel) pages.push(await loadPage(r.id));
      sections.push({ name, pages });
    }
    return { id, start: date?.start ?? null, end: date?.end ?? date?.start ?? null, url: row.url, sections };
  });
  return weeks.filter(Boolean).sort((a, b) => (a.start || a.id).localeCompare(b.start || b.id));
}

// ---------- Perlas de la Biblia ----------
async function loadPerlas() {
  let rows;
  try {
    rows = await queryAll(PERLAS_DB);
  } catch (e) {
    console.warn(
      "AVISO: no se pudo leer «Perlas de la Biblia». ¿Está compartida la página «Estudio personal» con la integración?\n  " +
        e.message.slice(0, 300)
    );
    return null;
  }
  const text = (p) => plain(p?.rich_text || p?.title || []);
  return mapLimit(rows, 3, async (p) => {
    const pr = p.properties;
    return {
      id: p.id,
      edited: p.last_edited_time,
      url: p.url,
      verse: titleOf(p),
      book: pr["Libro"]?.select?.name || "",
      chapter: text(pr["Capítulo"]),
      perla: text(pr["Perla"]),
      date: pr["Fecha"]?.date?.start || null,
      html: await bodyHtml(p.id, p.last_edited_time),
    };
  });
}

// ---------- Principal ----------
async function main() {
  await loadPrevious();

  const weeks = await loadWeeks();
  console.log(`Semanas: ${weeks.length}`);
  const items = await loadPerlas();
  if (items) console.log(`Perlas: ${items.length}`);
  console.log(`Páginas reutilizadas: ${reused} · descargadas: ${fetched}`);

  const generated = new Date().toISOString();
  const weeksData = { generated, weeks };
  const perlasData = items ? { generated, items } : null;

  await mkdir("docs/data", { recursive: true });
  if (PASS) {
    SALT = randomBytes(16);
    KEY = pbkdf2Sync(PASS, SALT, ITER, 32, "sha256");
    await writeFile("docs/data/weeks.enc.json", JSON.stringify(encrypt(weeksData)));
    if (perlasData) await writeFile("docs/data/perlas.enc.json", JSON.stringify(encrypt(perlasData)));
  }
  if (!process.env.ENCRYPT_ONLY) {
    await writeFile("docs/data/weeks.json", JSON.stringify(weeksData, null, 1));
    await writeFile("docs/data/weeks.js", `window.WEEKS_DATA = ${JSON.stringify(weeksData)};\n`);
    if (perlasData) {
      await writeFile("docs/data/perlas.json", JSON.stringify(perlasData, null, 1));
      await writeFile("docs/data/perlas.js", `window.PERLAS_DATA = ${JSON.stringify(perlasData)};\n`);
    }
  }
  console.log("OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
