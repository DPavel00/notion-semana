// Convierte bloques de la API de Notion en HTML sencillo y seguro (todo el texto se escapa).

export const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const safeUrl = (u = "") => (/^(https?:|mailto:)/i.test(u) ? u : "#");

export function richText(arr = []) {
  return arr
    .map((t) => {
      let s = esc(t.plain_text ?? "").replace(/\n/g, "<br>");
      const a = t.annotations || {};
      if (a.code) s = `<code>${s}</code>`;
      if (a.bold) s = `<strong>${s}</strong>`;
      if (a.italic) s = `<em>${s}</em>`;
      if (a.underline) s = `<u>${s}</u>`;
      if (a.strikethrough) s = `<s>${s}</s>`;
      const href = t.href || t.text?.link?.url;
      if (href) s = `<a href="${esc(safeUrl(href))}" target="_blank" rel="noopener">${s}</a>`;
      return s;
    })
    .join("");
}

// blocks: lista de bloques; cada bloque puede traer .children (ya resueltos).
export function renderBlocks(blocks = []) {
  let html = "";
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const d = b[b.type] || {};
    const kids = b.children?.length ? renderBlocks(b.children) : "";
    switch (b.type) {
      case "paragraph":
        html += richText(d.rich_text).trim() ? `<p>${richText(d.rich_text)}</p>${kids}` : kids;
        break;
      case "heading_1":
      case "heading_2":
      case "heading_3": {
        const lvl = Number(b.type.slice(-1)) + 2; // h3..h5 dentro de la tarjeta
        html += `<h${lvl}>${richText(d.rich_text)}</h${lvl}>${kids}`;
        break;
      }
      case "bulleted_list_item":
      case "numbered_list_item": {
        const tag = b.type === "bulleted_list_item" ? "ul" : "ol";
        let items = "";
        while (i < blocks.length && blocks[i].type === b.type) {
          const it = blocks[i];
          const k = it.children?.length ? renderBlocks(it.children) : "";
          items += `<li>${richText(it[b.type].rich_text)}${k}</li>`;
          i++;
        }
        i--;
        html += `<${tag}>${items}</${tag}>`;
        break;
      }
      case "to_do":
        html += `<p class="todo">${d.checked ? "☑" : "☐"} ${richText(d.rich_text)}</p>${kids}`;
        break;
      case "quote":
        html += `<blockquote>${richText(d.rich_text)}${kids}</blockquote>`;
        break;
      case "callout":
        html += `<div class="callout">${richText(d.rich_text)}${kids}</div>`;
        break;
      case "toggle":
        html += `<details><summary>${richText(d.rich_text)}</summary>${kids}</details>`;
        break;
      case "divider":
        html += "<hr>";
        break;
      case "code":
        html += `<pre><code>${richText(d.rich_text)}</code></pre>`;
        break;
      case "bookmark":
      case "link_preview":
        html += `<p><a href="${esc(safeUrl(d.url))}" target="_blank" rel="noopener">${esc(d.url)}</a></p>`;
        break;
      case "column_list":
      case "column":
        html += kids;
        break;
      default:
        html += kids; // imágenes, embeds, etc. se omiten
    }
  }
  return html;
}
