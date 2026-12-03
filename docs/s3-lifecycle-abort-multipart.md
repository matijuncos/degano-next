# Regla de S3: borrar subidas en partes incompletas

**Hacer ANTES de subir a producción la subida en partes.**

Si alguien cierra la pestaña a mitad de una subida en partes, las partes ya subidas
quedan guardadas en S3 (y se cobran) aunque el archivo nunca se arme. Esta regla las
borra solas después de 1 día. No toca ningún archivo completo.

## Pasos (consola de AWS)

1. Entrar a **S3** → bucket **`degano-events-files`** → pestaña **Management**.
2. En **Lifecycle rules**, mirar si ya hay reglas. Si hay, no tocarlas: esta se agrega aparte.
3. **Create lifecycle rule**:
   - **Lifecycle rule name:** `abortar-subidas-incompletas`
   - **Choose a rule scope:** *Apply to all objects in the bucket* → tildar el aviso
     "I acknowledge that this rule will apply to all objects in the bucket".
   - **Lifecycle rule actions:** tildar SOLO
     **"Delete expired object delete markers or incomplete multipart uploads"**.
   - Abajo, tildar **"Delete incomplete multipart uploads"** → **Number of days: 1**.
   - NO tildar "Expire current versions", "Permanently delete noncurrent versions"
     ni ninguna otra acción (esas sí borran archivos).
4. **Create rule**.

## Cómo verificar

En **Management** aparece la regla `abortar-subidas-incompletas` con la acción
"Incomplete multipart uploads: delete after 1 day".
