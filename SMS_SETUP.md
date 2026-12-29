# SMS de recuperación de contraseña

El backend envía el código de 6 dígitos por SMS con la API de Brevo. No usa correo para este flujo.

En Render, define estas variables:

```env
BREVO_API_KEY=la-clave-api-de-brevo
BREVO_SMS_SENDER=Tatara
```

`BREVO_SMS_SENDER` es opcional. Si falta, el remitente es `Tatara`. El valor admite hasta 11 caracteres.

Si falta la clave, `POST /api/auth/forgot-password` responde 503 y no revela si el celular existe. El código de verificación no se escribe en los logs.
