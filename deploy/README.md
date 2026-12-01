# Контейнерний деплой Typstoria

Фронтенд і бекенд збираються окремо. GitHub Actions публікує образи в GHCR за SHA коміту. На VPS фронтенд запускається з digest через окремий Docker Compose-проєкт. Перший публічний реліз починається з бекенду.

## GitHub Actions

Задайте `VPS_HOST`, `VPS_USER` і `VPS_KNOWN_HOSTS` як змінні обох репозиторіїв. Використовуйте перевірений ключ SSH-хоста. Додайте окремий секрет `VPS_SSH_KEY` до кожного репозиторію. Публічний `VITE_GOOGLE_CLIENT_ID` налаштовується як змінна репозиторію фронтенду. GHCR використовує короткочасний `GITHUB_TOKEN` самого workflow.

**Build backend image** запускає тести, перевіряє готовність API та публікує образ. Після успішних перевірок пуш у `main` запускає міграції та розгортає бекенд на VPS. Для компіляції, редактора й витягання тексту потрібен окремий rootless Docker. [Підготовка бекенду](https://github.com/Typstoria/backend/blob/main/deploy/README.md)

**Deploy frontend** запускає тести, перевіряє образ у Compose і публікує його. Після успішних перевірок пуш у `main` розгортає цей образ на VPS.

Обидва workflows також можна запустити вручну з `main`. Позначте `deploy_to_vps`, щоб розгорнути перевірений образ на VPS.

## SSH і публікація фронтенду

На сервері використовуйте окремого користувача `typstoria-deploy`. Його ключі мають дозволяти лише gateway відповідного репозиторію. Для фронтенду потрібен рядок у `authorized_keys` такого вигляду:

```text
restrict,command="/usr/local/libexec/typstoria/actions-gateway frontend" ssh-ed25519 ...
```

Установіть `actions-gateway.sh` та `publish-frontend.sh` у `/usr/local/libexec/typstoria/` без розширення `.sh`, з власником root і режимом 0755. Обмежте sudo для користувача лише скриптом `publish-frontend`. Покладіть `compose.frontend.yaml` у `/srv/typstoria/frontend/compose.yaml` з власником root. Скрипт очікує ці шляхи та автоматично повертає попередній digest, якщо новий контейнер не проходить healthcheck.

## Nginx і TLS

Nginx на VPS завершуватиме TLS, проксіюватиме браузерний `/api`, MCP і OAuth до API на `127.0.0.1:3000` та решту маршрутів до контейнера фронтенду на `127.0.0.1:8088`. Окремий `api.typstoria.pp.ua` проксіює API та health checks. Установіть `nginx/typstoria-proxy.conf` у `/etc/nginx/snippets/` і замініть тимчасовий virtual host на `nginx/typstoria.conf`, коли обидва сервіси готові. Перед reload виконайте `nginx -t`.

Обидва імені використовують сертифікат Let’s Encrypt `typstoria.pp.ua`. HTTP-01 має webroot `/var/www/typstoria-acme`. Для перевірки поновлення виконайте `certbot renew --cert-name typstoria.pp.ua --dry-run --run-deploy-hooks`.

Канонічні `PUBLIC_WEB_URL`, `CORS_ORIGINS` і `MCP_PUBLIC_ORIGIN` використовують `https://typstoria.pp.ua`. Для Google Sign-In дозволений JavaScript origin у Google Cloud має збігатися з цією адресою.

## Перевірка після запуску

Перевірте `/health/ready`, задачу кожного воркера, deep link, WASM, вхід, збереження, PDF, SSE, WebSocket і ZIP. Для GitHub App потрібні production callback і webhook. Для БД, файлів проєктів та резервних копій використовуйте окремі постійні томи.
