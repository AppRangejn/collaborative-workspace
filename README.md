# Collab Docs

Спрощений аналог Notion: воркспейси, вкладені документи з блоками, спільне редагування в реальному часі через CRDT (Yjs), коментарі, публікація сторінок (SSR/ISR), пошук, мок-білінг.

> Статус: каркас бекенду. Frontend (Next.js) ще не додано.

## Структура репозиторію

```
.
├── backend/                  NestJS: REST API + окремий collab-шлюз (CRDT)
├── docker-compose.yml        postgres, redis, minio, migrate, api, collab
└── .github/workflows/        CI: lint, typecheck, unit, e2e
```

## Бекенд

Один NestJS-проєкт, **два процеси** з різних точок входу:

| Процес | Вхід | Порт | Призначення |
|---|---|---|---|
| API | `src/main.ts` → `AppModule` | 4000 | REST (`/api/v1/...`), Swagger, BullMQ-воркери |
| Collab gateway | `src/collab.main.ts` → `CollabAppModule` | 4001 | WebSocket `/collab`: Yjs sync + awareness, персистенція Y.Doc |

Collab-шлюз винесено в окремий процес: довгоживучі WebSocket-сесії й CRDT-стан у пам'яті масштабуються та перезапускаються незалежно від REST API.

```
backend/src/
├── main.ts / collab.main.ts            точки входу
├── app.module.ts / collab-app.module.ts кореневі модулі процесів
├── constants/                          черги, плани й ліміти, rate limits, токени DI
├── config/                             валідація .env, профілі dev/staging/production/test
├── common/                             фільтр помилок, декоратори, утиліти
├── infrastructure/                     prisma, redis, queue (BullMQ), storage (S3/MinIO),
│                                       logger (pino + correlation id), metrics, health
└── modules/
    ├── auth/
    ├── workspaces/
    ├── documents/
    │   └── access/                     визначення прав на документ (спільне для API і collab)
    ├── collab-gateway/
    ├── comments/
    ├── search-sync/
    ├── billing/
    └── notifications/
```

### Рішення щодо стеку

- **ORM — Prisma 7** (driver adapter `@prisma/adapter-pg`): типізований клієнт і міграції; full-text запити пишуться через `$queryRaw`.
- **Автентифікація — JWT access + refresh** (не Auth.js): бекенд — окремий NestJS-сервіс, а collab-шлюз має сам перевіряти токен під час WebSocket-handshake без спільного сховища сесій. Access-токен короткоживучий; refresh зберігається в httpOnly cookie і ротується.
- **Пошук — Postgres full-text search** (не Meilisearch): для обсягу проєкту (тисячі документів на воркспейс) його достатньо. Головне — фільтр прав доступу виконується в тому самому SQL-запиті, що й пошук, тож індекс не може «злити» документ, до якого немає доступу. Окремий сервіс не потрібен. Індекс оновлюється асинхронно через чергу BullMQ.
- **Черги — BullMQ** (`constants/queue.constants.ts`): `search-index`, `billing-webhook`, `page-revalidation`, `notifications`, `document-snapshot`.
- **Спостережуваність:** JSON-логи pino з `x-correlation-id` (приймається від клієнта або генерується, повертається у відповіді), `GET /metrics` (Prometheus), `GET /health` (database, redis, storage).

## Запуск

```bash
cp .env.example .env
docker compose up --build
```

| Сервіс | Адреса |
|---|---|
| API | http://localhost:4000/api/v1 |
| Swagger | http://localhost:4000/api/docs |
| Collab WS | ws://localhost:4001/collab |
| Health / Metrics | http://localhost:4000/health, http://localhost:4000/metrics |
| MinIO console | http://localhost:9001 |

Міграції застосовує одноразовий сервіс `migrate` до старту `api` і `collab`. Бакет для вкладень створює API під час старту.

Якщо порти 5432/6379/... зайняті, змініть у `.env` змінні `*_HOST_PORT` (для локального запуску бекенду також оновіть `DATABASE_URL` / `REDIS_URL`).

> Офіційні образи `minio/minio` більше не публікуються на Docker Hub. Вкажіть S3-сумісний образ у `MINIO_IMAGE`.

### Локально без Docker для застосунку

```bash
cp .env.example .env     # у корені репозиторію
docker compose up -d postgres redis minio
cd backend
npm install              # також виконує prisma generate
npx prisma migrate dev
npm run start:dev        # API
npm run start:collab:dev # collab gateway
```

### Конфігурація (.env) і профілі

Один env-файл на профіль, **у корені репозиторію**. Його читають і docker-compose, і бекенд (і Prisma CLI) при локальному запуску. Окремих `.env` у `backend/` (і надалі у `frontend/`) немає: одне джерело значень, секрети ніде не дублюються.

| Профіль | Файл | Шаблон | Запуск |
|---|---|---|---|
| development | `.env` | `.env.example` | `docker compose up` / `npm run start:dev` |
| staging | `.env.staging` | `.env.staging.example` | `docker compose --env-file .env.staging up` / `APP_ENV=staging npm run start:dev` |
| test | `.env.test` | `.env.example` | CI, e2e |

- Змінні, уже задані в оточенні процесу, мають пріоритет над файлом. Так docker-compose підміняє `localhost` на імена сервісів (`postgres`, `redis`, `minio`).
- `APP_ENV` також задає типові значення профілю (рівень і формат логів, Swagger).
- Бекенд валідує всі змінні на старті (`backend/src/config/env.validation.ts`) і не стартує з неповним або некоректним конфігом. docker-compose так само падає, якщо змінної немає в `.env`.
- У git потрапляють лише `*.example`.

### Скрипти (`backend/`)

`lint`, `typecheck`, `test`, `test:e2e`, `build`, `start:dev`, `start:collab:dev`, `prisma:migrate`, `prisma:deploy`.
