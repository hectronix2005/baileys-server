# baileys-server

API REST de WhatsApp (Baileys). **Este repo no está desplegado en ninguna parte** (comprobado el 27-dic-2026).

El Baileys de producción es una copia más avanzada que vive dentro del repo de la aplicación que lo consume. Un fallo
en producción se arregla y se devuelve **allá**, con la sección «Versiones y rollback» de ese proyecto. Nada de lo que
se una aquí llega a producción.

## Versiones y rollback
- **Etiqueta:** `bin/etiquetar [commit]` crea la etiqueta anotada `vAAAA.MM.DD-N`, la sube y crea la Release de GitHub
  (si falla, solo avisa). Es manual, porque no hay despliegue que la dispare.
- **Volver a una versión (solo local):** `git checkout <etiqueta>`, `npm ci` y reiniciar.
- No hay imágenes, copias de base, `bin/rollback` ni rollback automático. Volver de versión NO restaura la base.
- Si este repo vuelve a desplegarse, hay que montar antes el rollback por ese camino.
