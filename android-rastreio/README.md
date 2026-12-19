# Rastreio Chronomax (app Android)

App dos celulares da entrega de kit: manda a posição ao **ligar** o celular, a cada **15 min**
e ao **desligar**; sem internet guarda numa fila e manda quando voltar. Painel: Kits → 📍 Rastreio.

- Kotlin puro (sem bibliotecas), minSdk 26 (Android 8), target 35.
- Pareamento: Kits gera código de 8 letras por patrimônio → app troca por token (`/api/rastreio/ativar`).
- Envio: `POST /api/rastreio/ping` com `Authorization: Bearer <token>`.

## Compilar

Precisa de JDK 17+ e Android SDK (`local.properties` com `sdk.dir`). A chave de assinatura
(`rastreio.jks` + `keystore.properties`) NÃO vai para o Git — fica no backup.

```
gradlew.bat assembleRelease
copy app\build\outputs\apk\release\app-release.apk ..\public\rastreio-chronomax.apk
```

Ao mudar o app, aumente `versionCode`/`versionName` em `app/build.gradle.kts`.
