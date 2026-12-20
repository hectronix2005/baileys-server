# baileys-server

API REST de WhatsApp (Baileys). Se despliega **a mano** en Heroku (`git push heroku main`, app `baileys-prestandonos`)
o Render (`render.yaml`); también corre local con `start.sh`. No hay CI. Sonda: `GET /health`.

## Versiones y rollback
- **Etiqueta:** tras desplegar y ver `/health` en verde, `bin/etiquetar` crea la etiqueta anotada `vAAAA.MM.DD-N`,
  la sube y crea la Release de GitHub (si falla, solo avisa).
- **Rollback en Heroku:** `heroku releases -a baileys-prestandonos` y `heroku rollback vNN -a baileys-prestandonos`
  (Heroku conserva cada release). En Render: Dashboard → Deploys → «Rollback». Local: `git checkout <etiqueta>` y reiniciar.
- No hay imágenes Docker ni base propia versionada: la base (MongoDB Atlas) no se toca con migraciones.
- **No hay `bin/rollback` ni rollback automático**: el despliegue no es un script local. NO restaura la base.
