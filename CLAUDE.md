# baileys-server

API REST de WhatsApp (Baileys) para la gema whatsapp_baileys. Producción: Render (`render.yaml`, servicio
`baileys-api`, despliega `main` solo); también hay `Procfile` (Heroku) y `start.sh` (local + túnel Cloudflare).
Sonda de salud: `GET /health`.

## Versiones y rollback
- **Etiquetado:** `bin/etiquetar` (a mano tras cada despliegue en verde) crea la etiqueta anotada `vAAAA.MM.DD-N` sobre
  `origin/main`, la sube y crea la Release. Pendiente: automatizarlo con un workflow (el token del agente no tiene
  scope `workflow`).
- **Artefactos:** no hay imágenes ni copias de base propias (Render construye desde git; la base es MongoDB Atlas).
- **Rollback:** panel de Render → servicio `baileys-api` → Events → «Rollback» al despliegue anterior
  (o `git revert` por PR). Para ver qué versión es: `git tag --sort=-creatordate | head`.
- **No hay `bin/rollback`** (el despliegue no es nuestro). Tampoco restaura la base: eso lo decide Héctor.
