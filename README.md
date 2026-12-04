# Mi semana · Notion en el iPhone

Web instalable (PWA) que muestra, semana a semana, el contenido de la base **Semanas** de Notion.
Tiene tres pestañas:

- **Semana**: el contenido de la semana actual; se cambia deslizando a izquierda/derecha o con ‹ ›, el selector y «Hoy».
- **Perlas**: la tabla «Puntos sobresalientes» (Estudio personal), por libro y capítulo, con filtro.
- **Buscar**: busca en todas las semanas y todas las perlas a la vez (palabras, temas o citas; no hace falta poner tildes).

## Cómo funciona (todo gratis)

- Una GitHub Action descarga Notion cada **lunes y jueves** (y cuando pulses *Run workflow*).
- Los datos se **cifran** (AES-256-GCM) antes de publicarse en GitHub Pages. El texto en claro nunca se guarda en el repo ni en la web; el navegador lo descifra con tu contraseña, que se pide una sola vez por dispositivo.
- Como GitHub Pages gratuito exige repositorio público, el código es visible, pero el contenido no. **Usa una contraseña larga** (una frase de 5-6 palabras).
- Copia sin conexión: tras abrirla una vez, funciona sin internet con la última versión descargada.

## Puesta en marcha

1. Integración en <https://www.notion.so/profile/integrations> (interna) → copia el token.
2. En Notion, comparte con la integración (`···` → *Conexiones*): la base «Semanas», «R. Entre semana», «R. Fin de semana» y la tabla «Puntos sobresalientes».
3. Crea un repo **público** en GitHub y sube esta carpeta:
   ```bash
   git init -b main && git add . && git commit -m "Primera versión"
   gh repo create notion-semana --public --source . --push
   ```
4. Secretos (*Settings → Secrets and variables → Actions*), o con `gh`:
   ```bash
   gh secret set NOTION_TOKEN
   gh secret set SITE_PASSPHRASE      # tu contraseña de la web
   ```
5. *Settings → Pages → Source: GitHub Actions*.
6. `gh workflow run sync.yml` y espera ~1 minuto. La URL será `https://TU-USUARIO.github.io/notion-semana/`.
7. En el iPhone: abre la URL en **Safari** → Compartir → **Añadir a pantalla de inicio**. Introduce la contraseña la primera vez.

Si la primera ejecución da 404, copia el ID de la base «Semanas» (32 caracteres de su URL, antes del `?`) y guárdalo como variable de Actions `NOTION_WEEKS_DB`.

## Alternativa solo para Mac (sin publicar nada)

`./install-mac.sh` guarda el token en el Llavero, sincroniza lunes y jueves con `launchd` y deja la web en `docs/index.html`. No sirve para el iPhone.

## Notas

- Cambiar la contraseña: actualiza el secreto `SITE_PASSPHRASE` y relanza la Action; en el iPhone te la pedirá de nuevo.
- Imágenes y vídeos incrustados no se muestran; cada tarjeta tiene «Abrir en Notion».
