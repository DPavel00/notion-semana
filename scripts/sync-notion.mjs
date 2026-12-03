// Descarga de Notion el contenido de cada semana y lo guarda en docs/data/weeks.json
// Requiere Node 20+ (fetch nativo). Sin dependencias.
//
// Variables de entorno:
//   NOTION_TOKEN     (obligatoria) token de la integración interna de Notion
//   NOTION_WEEKS_DB  (opcional)    ID de la base "Semanas"
import { writeFile, mkdir } from "node:fs/promises";
import { renderBlocks } from "./render.mjs";
import { randomBytes, pbkdf2Sync, createCipheriv } from "node:crypto";

const TOKEN = process.env.NOTION_TOKEN;
const WEEKS_DB = (process.env.NOTION_WEEKS_DB || "41d3599c-f7f6-8167-b564-cf4749b7a398").trim();
// Orden en que se muestran las secciones (nombres de las propiedades de relación en "Semanas")
const SECTIONS = (process.env.SECTIONS ||
  "Tesoros de la Biblia,Busquemos perlas,Nuestra Vida Cristiana,WT Citas bíblicas,WT Answers")
  .split(",").map((s) => s.trim()).filter(Boolean);

if (!TOKEN) {
  console.error("Falta NOTION_TOKEN");
  process.exit(1);
}

const API = "https://api.notion.com/v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function notion(path, { method = "GET", body } = {}, tries = 5) {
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
      const wait = Number(res.headers.get("retry-after")) * 1000 || 1000 * (n + 1);
      await sleep(wait);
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

const plain = (arr = []) => arr.map((t) => t.plain_text).join("");
const titleOf = (page) => {
  const p = Object.values(page.properties).find((x) => x.type === "title");
  return plain(p?.title) || "(sin título)";
};
const iconOf = (page) => (page.icon?.type === "emoji" ? page.icon.emoji : "");

const pageCache = new Map();
async function loadPage(id) {
  if (!pageCache.has(id)) {
    pageCache.set(
      id,
      (async () => {
        const page = await notion(`/pages/${id}`);
        const blocks = await getBlocks(id);
        return {
          title: titleOf(page),
          icon: iconOf(page),
          url: page.url,
          edited: page.last_edited_time,
          html: renderBlocks(blocks),
        };
      })()
    );
  }
  return pageCache.get(id);
}

async function main() {
  const rows = await queryAll(WEEKS_DB);
  const weeks = [];

  for (const row of rows) {
    const props = row.properties;
    const titleProp = Object.values(props).find((p) => p.type === "title");
    const id = plain(titleProp?.title).trim(); // p. ej. "26.49"
    if (!id) continue;
    const date = Object.values(props).find((p) => p.type === "date")?.date;

    const sections = [];
    for (const name of SECTIONS) {
      const rel = props[name]?.relation || [];
      if (!rel.length) continue;
      const pages = [];
      for (const r of rel) pages.push(await loadPage(r.id));
      sections.push({ name, pages });
    }
    weeks.push({ id, start: date?.start ?? null, end: date?.end ?? date?.start ?? null, url: row.url, sections });
    console.log(`Semana ${id}: ${sections.reduce((n, s) => n + s.pages.length, 0)} páginas`);
  }

  weeks.sort((a, b) => (a.start || a.id).localeCompare(b.start || b.id));
  await mkdir("docs/data", { recursive: true });
  const payload = { generated: new Date().toISOString(), weeks };
  const pass = process.env.SITE_PASSPHRASE;
  if (pass) {
    // AES-256-GCM con clave derivada por PBKDF2; el navegador lo descifra con WebCrypto
    const salt = randomBytes(16), iv = randomBytes(12), iter = 250000;
    const key = pbkdf2Sync(pass, salt, iter, 32, "sha256");
    const c = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([c.update(JSON.stringify(payload), "utf8"), c.final(), c.getAuthTag()]);
    await writeFile("docs/data/weeks.enc.json", JSON.stringify({
      iter, salt: salt.toString("base64"), iv: iv.toString("base64"), data: ct.toString("base64"),
    }));
  }
  if (!process.env.ENCRYPT_ONLY) {
    await writeFile("docs/data/weeks.json", JSON.stringify(payload, null, 1));
    await writeFile("docs/data/weeks.js", "window.WEEKS_DATA = " + JSON.stringify(payload) + ";\n");
  }
  console.log(`OK: ${weeks.length} semanas`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
