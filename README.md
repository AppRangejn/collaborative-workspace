# Collab Docs

Спрощений аналог Notion: воркспейси з ролями, вкладені сторінки з блоками, спільне редагування в реальному часі через CRDT (Yjs), коментарі з @згадками, історія версій, публікація сторінок (SSR/ISR), повнотекстовий пошук і мок-білінг з лімітами тарифів.

## Зміст

1. [Можливості](#можливості)
2. [Структура репозиторію](#структура-репозиторію)
3. [Архітектура](#архітектура)
4. [Frontend (Next.js)](#frontend-nextjs)
5. [Backend (NestJS)](#backend-nestjs)
6. [Модель прав доступу](#модель-прав-доступу)
7. [Модель консистентності](#модель-консистентності)
8. [Персистенція CRDT](#персистенція-crdt)
9. [Edge-кейси](#edge-кейси)
10. [Автентифікація і безпека](#автентифікація-і-безпека)
11. [Білінг і ідемпотентність](#білінг-і-ідемпотентність)
12. [Спостережуваність](#спостережуваність)
13. [Тести](#тести)
14. [Запуск](#запуск)
15. [CI](#ci)
16. [Що не зроблено / обмеження](#що-не-зроблено--обмеження)

## Можливості

| Область | Що реалізовано |
|---|---|
| Воркспейси | створення, перейменування, видалення з підтвердженням; ролі Owner / Admin / Editor / Viewer; запрошення за email (посилання з токеном, 7 днів), зміна ролей, видалення учасників |
| Документи | дерево сторінок із вкладеністю, drag & drop переміщення (дробовий порядок), кошик із відновленням, «Shared with me» |
| Редактор | TipTap + Yjs: абзаци, заголовки H1–H3, маркований список, чекліст, код, зображення (MinIO через presigned URL), посилання, форматування; кожен блок має стабільний `blockId` |
| Спільне редагування | WebSocket-шлюз, presence (аватари й каретки інших учасників), статус з'єднання, офлайн-редагування з подальшим злиттям |
| Шеринг | доступ конкретним користувачам (view / comment / edit), посилання з рівнем доступу, публікація публічної сторінки |
| Коментарі | треди, прив'язані до блоку, відповіді, @згадки → сповіщення, resolve / reopen |
| Версії | автоматичні й ручні снапшоти, перегляд, відновлення (як нова CRDT-зміна, без втрати історії) |
| Пошук | Postgres full-text (заголовок вагоміший за текст), фільтр прав у тому самому SQL-запиті |
| Білінг | плани FREE / PRO / TEAM, мок-провайдер у стилі Stripe (checkout session → оплата → підписаний webhook), ліміти учасників / сторінок / сховища |
| Сповіщення | inbox у застосунку, мок-мейлер у логах |

## Структура репозиторію

```
.
├── backend/                     NestJS: REST API + окремий collab-шлюз (CRDT)
│   ├── prisma/                  схема і міграції
│   ├── src/                     код (див. нижче)
│   ├── test/unit/               unit-тести (vitest)
│   ├── test/e2e/                e2e-тести API + WebSocket (vitest, реальні Postgres і Redis)
│   ├── Dockerfile               образ API
│   └── Dockerfile.collab        образ collab-шлюзу
├── frontend/                    Next.js 16 (App Router)
│   ├── src/app/                 маршрути, server actions, route handlers
│   ├── src/components/          UI, редактор, панелі документа
│   ├── src/lib/                 BFF-клієнти API, auth, кеш публічних сторінок
│   ├── src/middleware.ts        edge middleware
│   ├── test/                    компонентні й unit-тести (vitest + Testing Library)
│   ├── e2e/                     UI e2e-тести (Playwright)
│   └── Dockerfile               образ web (standalone output)
├── docker-compose.yml           postgres, redis, minio, migrate, api, collab, web
├── .env.example                 шаблон development / test
├── .env.staging.example         шаблон staging
└── .github/workflows/           backend-ci.yml, frontend-ci.yml
```

## Архітектура

```
                    браузер
          │ HTTPS (cookies)          │ WebSocket (y-websocket)
          ▼                          ▼
┌─────────────────────┐     ┌──────────────────────┐
│ web: Next.js        │     │ collab: NestJS       │
│ • edge middleware   │     │ • Yjs sync+awareness │
│ • RSC / SSR / ISR   │     │ • перевірка JWT і    │
│ • server actions    │     │   прав на handshake  │
│ • BFF /api/proxy    │     │ • debounce-запис     │
└─────────┬───────────┘     └───────┬──────────────┘
          │ REST + Bearer            │
          ▼                          │
┌─────────────────────┐   Redis      │
│ api: NestJS         │◄──pub/sub───►│
│ • REST /api/v1      │   (collab:events: update, flush,
│ • Swagger, /metrics │    access-changed, documents-deleted)
│ • BullMQ workers    │
└──┬──────┬──────┬────┘
   │      │      │ POST /api/revalidate (секрет)  ──► web
   ▼      ▼      ▼
Postgres Redis  MinIO (S3, presigned PUT/GET)
```

**Чому три процеси.** Collab-шлюз тримає довгоживучі WebSocket-сесії й Y.Doc у пам'яті. Тому він масштабується й перезапускається незалежно від REST API. API і шлюз — один NestJS-проєкт із двома точками входу, тож спільні модулі (права, Prisma, конфіг) не дублюються. Між собою процеси спілкуються через Redis pub/sub (`collab:events`):

- `document-update` — оновлення від іншого інстансу шлюзу;
- `flush-request` / `flush-done` — записати незбережені зміни перед публікацією, снапшотом чи відновленням версії;
- `access-changed` — перевірити права підключених клієнтів (close 4409);
- `documents-deleted` — закрити сесії видалених сторінок (close 4410).

## Frontend (Next.js)

Next.js 16, App Router, `cacheComponents: true`, `output: 'standalone'`, Tailwind CSS 4, TipTap 3.

### Маршрути

| Маршрут | Тип | Призначення |
|---|---|---|
| `/login`, `/register` | Server Component + Server Action | форма з `useActionState`, помилки полів |
| `/workspaces` | Server, streaming | список воркспейсів, запрошення, «Shared with me» (кожна секція у своєму `<Suspense>`) |
| `/w/[workspaceId]` | Server, streaming | сайдбар із деревом, нещодавні сторінки, лічильники лімітів |
| `/w/[workspaceId]/d/[documentId]` | Server shell + Client editor | сторінка з редактором, коментарями, версіями, шерингом |
| `/w/[workspaceId]/search` | Server | пошук (`?q=`) |
| `/w/[workspaceId]/trash`, `/settings`, `/billing` | Server + Server Actions | кошик, учасники та запрошення, тарифи |
| `/billing/checkout/[sessionId]` | Server + Client | мок-сторінка оплати, очікування webhook |
| `/d/[documentId]?share=` , `/s/[token]` | Server | доступ за посиланням |
| `/invite/[token]` | Server | прийняття запрошення |
| `/notifications` | Server | inbox |
| `/p/[slug]` | **SSR/ISR**, `'use cache'` | публічна сторінка, OG-метадані |

### Межа Server / Client

- **Server Components** — усе, що читає дані: списки, дерево, білінг, публічні сторінки. Дані беруться напряму з API на сервері з Bearer-токеном із httpOnly cookie, тож токен ніколи не потрапляє в JS браузера. Помилки 401 ведуть на `/login`, 403/404 — на `notFound()` / `error.tsx`.
- **Client Components** — лише те, що потребує стану браузера: редактор (Yjs, WebSocket), панелі коментарів / версій / шерингу, drag & drop дерева, форми з optimistic UI.
- **Server Actions** (`app/(auth)/actions.ts`, `app/(app)/actions.ts`) — усі мутації форм (воркспейси, учасники, запрошення, білінг). Після мутації — `revalidatePath` / `refresh`.
- **BFF**: Client Components ходять у `/api/proxy/*`. Цей route handler додає Bearer із cookie, оновлює токени на 401 і повторює запит. Префікси `auth` і `billing/webhook` через proxy закриті.
- Токен для WebSocket віддає `/api/auth/socket-token`: короткоживучий access-токен потрібен браузеру, щоб відкрити сокет. `use-collab-session` оновлює його кожні 4 хвилини через `provider.params`.

### Edge middleware

`src/middleware.ts` працює в Edge runtime:

- додає `x-correlation-id`, який далі прокидується в API;
- перевіряє JWT через WebCrypto (HS256) без звернення до бекенду;
- **проактивно оновлює токени**, якщо access прострочений або спливає за 60 с, і переписує cookie запиту, щоб RSC-рендер уже бачив новий токен;
- неавторизованих перенаправляє на `/login?next=…` (для `/api/*` повертає 401 JSON);
- авторизованих не пускає на `/login`, `/register`;
- для `/p/<некоректний slug>` віддає справжній 404 ще до рендеру.

> У Next 16 файл `middleware.ts` позначено як deprecated на користь `proxy.ts`. Але `proxy.ts` працює лише в Node runtime, а ТЗ вимагає edge middleware, тому використано `middleware.ts`.

### SSR / ISR публічних сторінок

- `getPublicPage(slug)` — функція з `'use cache'`, `cacheTag('public-page:<slug>')`, `cacheLife('hours')`.
- Бекенд після кожного збереження опублікованого документа ставить у чергу `page-revalidation` задачу з debounce 2 с; при publish / unpublish — без затримки. Воркер викликає `POST {FRONTEND_INTERNAL_URL}/api/revalidate` із заголовком `x-revalidate-secret` (порівняння timing-safe).
- Route handler викликає `revalidateTag(tag, { expire: 0 })`, тож наступний запит отримує свіжий HTML. Сторінка не віддає застарілий вміст, поки рахує новий.
- `generateStaticParams` повертає службовий slug `shell`: Cache Components вимагає хоча б один параметр для prerender. Реальні сторінки рендеряться за першим запитом і кешуються (ISR).
- Сторінка рендерить блоки на сервері (`BlockRenderer`) без `dangerouslySetInnerHTML`, тому повністю читається без JavaScript (це перевіряє Playwright-тест).

### Редактор

- `Collaboration` (поле `content`, Y.XmlFragment) + `CollaborationCaret` (presence).
- Заголовок сторінки — окремий `Y.Text` (`title`), синхронізований з `<input>` мінімальним diff (`title-binding.ts`).
- `BlockId` — глобальний атрибут блоків і плагін, що видає унікальний id новим або дубльованим блокам. На `blockId` прив'язуються коментарі.
- `StableSelection` — плагін, що обходить ваду в `@tiptap/y-tiptap` (≥ 3.0.8). Евристика відновлення виділення після віддаленої зміни переносить каретку за старим абсолютним зсувом, якщо блок має «помітні» атрибути (наш `blockId`). Через це при одночасному наборі в одному абзаці текст локального користувача виходив задом наперед. Плагін запам'ятовує Yjs-відносну позицію перед віддаленою транзакцією і повертає її, якщо вона лишилась у тому самому блоці. Структурні переміщення блоків, як і раніше, обробляє бібліотека.
- Viewer отримує `editable: false`, readonly-заголовок, без тулбара; сервер додатково відкидає його оновлення.

## Backend (NestJS)

```
backend/src/
├── main.ts / collab.main.ts             точки входу (API / collab)
├── app.module.ts / collab-app.module.ts кореневі модулі процесів
├── bootstrap/configure-api-app.ts       helmet, CORS, versioning, trust proxy, Swagger
├── constants/                           черги, плани й ліміти, rate limits, коди закриття WS
├── config/                              валідація .env, профілі dev/staging/production/test
├── common/                              фільтр помилок, декоратори, утиліти (slug, crypto, jobId)
├── infrastructure/                      prisma, redis, queue (BullMQ), storage (S3/MinIO),
│                                        logger (pino + correlation id), metrics, health, throttler
└── modules/
    ├── auth/                            register/login/refresh/logout, JWT guard
    ├── workspaces/                      воркспейси, учасники, запрошення, ролі
    ├── documents/                       дерево, кошик, шеринг, публікація, версії, вкладення
    │   ├── access/                      визначення прав (спільне для API і collab)
    │   └── content/                     проєкція Y.Doc → блоки/текст, санітизація
    ├── collab-gateway/                  WS-шлюз, сесії, шина Redis, персистенція CRDT
    ├── comments/                        треди, відповіді, згадки
    ├── search-sync/                     індексація і пошук (Postgres FTS)
    ├── billing/                         плани, мок-провайдер, webhook, ліміти
    └── notifications/                   inbox, мок-мейлер
```

### Рішення щодо стеку

- **Prisma 7** з `@prisma/adapter-pg`. Full-text і `SELECT … FOR UPDATE` пишуться через `$queryRaw`.
- **JWT access + refresh** (не Auth.js). Бекенд — окремий сервіс, а collab-шлюз сам перевіряє токен на handshake, без спільного сховища сесій.
- **Пошук — Postgres FTS** (не Meilisearch). Фільтр прав виконується в тому самому SQL, тож індекс не може «злити» недоступний документ. Індекс (`document_search_index`, `tsvector` з вагами A/B) оновлює черга з debounce 1,5 с.
- **BullMQ-черги**: `search-index`, `page-revalidation`, `billing-webhook`, `notifications`. `jobId` складається з частин через `_`, бо BullMQ забороняє `:` у кастомних id. Однакові id одночасно дедуплікують задачі.
- **Схема БД** — 22 моделі. Головні: `documents` з `parent_id`, `position`, `deleted_at`, `content_version`; `document_states` + `document_updates` (CRDT); `document_snapshots`; `document_shares`, `document_share_links`, `document_publications`; `billing_events` з унікальним `external_event_id`.

### REST API

Повний опис — у Swagger: `http://localhost:4000/api/docs` (JSON: `/api/docs-json`). Усі маршрути мають префікс `/api/v1`. Основні групи: `auth`, `workspaces` (+ members, invitations, billing, search, documents/tree, documents/trash), `documents` (CRUD, move, restore, shares, share-links, publication, versions, attachments, threads), `invitations`, `notifications`, `billing` (checkout-sessions, mock-provider, webhook), `public/pages`.

Формат помилки однаковий скрізь: `{ statusCode, code, message, details?, correlationId }`. Стабільні `code` (наприклад `PLAN_LIMIT_EXCEEDED`, `INVALID_REFRESH_TOKEN`) фронтенд перекладає в людські повідомлення.

## Модель прав доступу

Ефективний рівень доступу до документа = **максимум** з трьох джерел:

1. **роль у воркспейсі**: Owner / Admin → manage, Editor → edit, Viewer → view;
2. **персональний шеринг** документа (view / comment / edit);
3. **посилання** (`?share=<token>`) із рівнем view / comment / edit.

| Рівень | Можливості |
|---|---|
| view | читати, бачити presence |
| comment | + коментувати |
| edit | + редагувати вміст, створювати підсторінки, завантажувати зображення |
| manage | + шеринг, публікація, видалення, відновлення версій |

- Немає доступу взагалі → **404**, щоб не розкривати існування документа. Доступ є, але не вистачає можливості → **403**.
- Ті самі функції (`documents/access/permissions.ts`) використовують REST і collab-шлюз.
- Collab-шлюз перевіряє права на handshake (4401 / 4403 / 4404). Для read-only клієнтів він приймає тільки sync step 1 і awareness, а оновлення документа відкидає. При зміні прав (`access-changed`) з'єднання переоцінюються й закриваються з кодом 4409, після чого клієнт перепідключається з новими правами.

## Модель консистентності

| Дані | Модель | Як забезпечено |
|---|---|---|
| Вміст документа (Yjs) | **Strong eventual consistency** | CRDT: будь-який порядок і повтор доставки сходяться до одного стану. Шлюз — авторитетна копія, яка розсилає зміни іншим клієнтам та інстансам через Redis |
| Ліміти тарифу (учасники, сторінки, сховище) | **Strong** | перевірка й вставка в одній транзакції з `SELECT … FOR UPDATE` на рядку воркспейсу; паралельні запити не перевищать ліміт |
| Ролі, шеринг, публікація | **Strong** (Postgres) | одразу після коміту API бачить нові права; відкриті сокети переоцінюються через `access-changed` |
| Білінг (план) | **Eventual** відносно оплати | план змінює тільки обробник webhook; UI чекає, доки webhook дійде (polling) |
| Пошук | **Eventual** (≈ 1,5–2 с) | індекс оновлює BullMQ-задача після збереження. Права перевіряються на момент запиту, тож отримати чужий документ неможливо навіть зі застарілим індексом |
| Публічні сторінки | **Eventual** (≈ 2–4 с після збереження) | debounce запису (2 с) + debounce ревалідації (2 с) → `revalidateTag`. Publish / unpublish ревалідуються одразу |
| Денормалізований текст / блоки документа | **Eventual** відносно Y.Doc | оновлюються при кожному flush |

## Персистенція CRDT

1. **Журнал оновлень.** Шлюз накопичує оновлення сесії й записує їх із debounce (`COLLAB_PERSIST_DEBOUNCE_MS`, 2 с) і обмеженням максимального очікування 10 с. Злите оновлення (`Y.mergeUpdates`) пишеться в `document_updates` з `update_hash` (sha256) і `skipDuplicates`, тож повторний запис того самого оновлення нічого не дублює. У тій самій транзакції оновлюються `title`, `content_text`, `content_blocks` і зростає `content_version`.
2. **Компакція.** Коли в журналі ≥ `COLLAB_COMPACTION_THRESHOLD` (200) записів, під `FOR UPDATE` стан і журнал зливаються в один `document_states.state`, а злиті рядки журналу видаляються. Завантаження = стан + решта журналу.
3. **Снапшоти.** Автоматичні (`AUTO`) — не частіше `COLLAB_SNAPSHOT_INTERVAL_MS` (10 хв), зберігаються останні 50. Ручні (`MANUAL`) створюються через API, `BEFORE_RESTORE` — автоматично перед відновленням. Відновлення версії застосовується як **нова** Yjs-зміна поверх поточного стану, тож іншим клієнтам це приходить як звичайне редагування.
4. **Flush handshake.** Перед publish, ручним снапшотом і restore API надсилає `flush-request` через Redis і до 3 с чекає `flush-done` від шлюзу, який тримає сесію. Так публікація бачить навіть ще не збережені локальні зміни.
5. **Збій запису.** Незбережені оновлення повертаються в чергу сесії, а запис повторюється з подвоєним інтервалом. Сесія закривається тільки після успішного flush.
6. **Багатоінстансність.** Оновлення публікуються в Redis і застосовуються іншими інстансами з `REMOTE_ORIGIN` (без повторного запису в БД). Ключ `collab:live-docs` показує, які документи зараз відкриті.

## Edge-кейси

| Сценарій | Поведінка | Де перевірено |
|---|---|---|
| Одночасне редагування одного блоку | CRDT зливає вставки обох користувачів, жодна не губиться. Каретка кожного лишається після його власного тексту (`StableSelection`) | `backend/test/unit/crdt-merge.spec.ts`, `backend/test/e2e/concurrent-editing`, `frontend/e2e/concurrent-editing.spec.ts` |
| Видалення документа під час редагування | API робить soft-delete сторінки з нащадками й публікує `documents-deleted`. Шлюз записує незбережені зміни і закриває сокети з кодом 4410; клієнт показує «сторінку видалено» і не перепідключається. Сторінку можна відновити з кошика | `concurrent-editing.e2e-spec.ts` |
| Публікація з незбереженими локальними змінами | Клієнт перед publish чекає синхронізації з шлюзом (`waitForSync`), а сервер робить flush handshake. Публічна сторінка одразу містить останню правку | `publication.e2e-spec.ts`, `frontend/e2e/publish.spec.ts` |
| Повторна доставка того самого CRDT-оновлення | Yjs ідемпотентний; запис у БД дедуплікується за `update_hash`. Повторне підключення клієнта з офлайн-змінами не дублює текст | `crdt-merge.spec.ts`, `crdt-store.spec.ts`, `concurrent-editing.e2e-spec.ts` |
| Повторна доставка webhook | `billing_events.external_event_id` унікальний; повтор лише збільшує `delivery_count`, платіж і зміна плану відбуваються рівно раз. Непідписаний webhook → 400 | `billing-idempotency.spec.ts`, `billing.e2e-spec.ts` |
| Кілька паралельних refresh з одним токеном | Перший ротує токен; інші протягом 10 с отримують сусідній токен тієї самої родини (grace window). Повторне використання поза вікном або після logout відкликає всю родину | `auth.e2e-spec.ts` |
| Зміна прав під час сесії | Сокети переоцінюються; знижений до Viewer користувач перепідключається в режимі читання | `viewer-access.e2e-spec.ts` |
| Конкуренція за ліміт плану | `FOR UPDATE` серіалізує перевірки | `billing.e2e-spec.ts` |

## Автентифікація і безпека

- Access JWT (HS256, 15 хв) + opaque refresh-токен (30 днів). У БД зберігається тільки sha256 refresh-токена. Токени ротуються з виявленням повторного використання (token family).
- На фронтенді обидва токени лежать в httpOnly cookie (`SameSite=Lax`, `Secure` при https) і ніколи не доступні JS. Виняток — короткоживучий токен для WebSocket (див. вище).
- Паролі — argon2. Email нормалізується. Помилка входу однакова для неіснуючого email і невірного пароля.
- Rate limit у Redis: login 5/хв, register 10/хв, share-links 10/хв, решта 300/хв. За IP клієнта: BFF прокидує `x-forwarded-for`, бекенд довіряє йому лише від проксі з `TRUST_PROXY` (за замовчуванням loopback і приватні мережі).
- Вміст документа санітизується перед проєкцією: обрізаються невидимі символи, перевіряються URL посилань (http / https / mailto) і id вкладень. Публічна сторінка рендериться без HTML-ін'єкцій.
- Вкладення: presigned PUT / GET (MinIO), перевірка MIME і розміру (10 МБ), облік квоти сховища.
- helmet, CORS за списком `CORS_ORIGINS`, ревалідація публічних сторінок лише із секретом.

## Білінг і ідемпотентність

1. `POST /workspaces/:id/billing/checkout` створює checkout session (TTL 30 хв).
2. Сторінка `/billing/checkout/:sessionId` імітує оплату (`pay`). Мок-провайдер створює подію `checkout.session.completed` і доставляє її на `POST /billing/webhook` з HMAC-підписом (`BILLING_WEBHOOK_SECRET`) і часовою міткою.
3. Webhook перевіряє підпис, записує подію в `billing_events` (унікальний `external_event_id`) і ставить задачу в BullMQ. Воркер в одній транзакції створює платіж, оновлює підписку і ставить статус події `PROCESSED`.
4. Кнопка «Redeliver» (не в production) повторно доставляє ту саму подію, щоб продемонструвати ідемпотентність.
5. `cancel` повертає воркспейс на FREE. Ліміти, що вже перевищені, не видаляють дані, а лише блокують створення нового.

## Спостережуваність

- JSON-логи pino з `correlationId`. Його генерує edge middleware або клієнт, і він проходить web → api → черги. Події мають стабільні імена (`collab.compacted`, `auth.refresh_token_reuse`, `page.revalidated`, …).
- `GET /metrics` (Prometheus): HTTP-латентність і коди, кількість WS-з'єднань і сесій, тривалість і результати flush, метрики Node.
- `GET /health`: database, redis, storage.
- Swagger: `/api/docs`.

## Тести

| Набір | Команда | Що покриває |
|---|---|---|
| Backend unit (71) | `cd backend && npm test` | визначення прав, злиття CRDT (порядок, повтори, конвергенція 3 реплік, компакція), журнал оновлень, ідемпотентність білінгу, санітизація, пошуковий запит, порядок і slug, ревалідація |
| Backend e2e (36) | `cd backend && npm run test:e2e` | **сценарій 1**: workspace → doc → Viewer не може редагувати через API і WS; **сценарій 2**: два клієнти редагують одночасно, офлайн-злиття, повторна доставка, видалення під час редагування; **сценарій 3**: publish → публічна сторінка свіжа після правки (з моком on-demand revalidate); білінг; auth |
| Frontend unit / компонентні (44) | `cd frontend && npm test` | JWT на edge, маршрути middleware, модель дерева, route handler ревалідації (замоканий `revalidateTag`), рендер блоків, статус з'єднання, title binding, read-only редактор для Viewer |
| UI e2e (Playwright, 3) | `cd frontend && npm run test:e2e` | ті самі три сценарії ТЗ через справжній браузер: Viewer бачить read-only UI і отримує 403 від API; два браузери пишуть в один блок і нічого не губиться; публічна сторінка без JS показує свіжий вміст, після unpublish — 404 |

Backend e2e піднімає API і collab у процесі тесту на вільних портах і використовує базу з `.env.test`. Playwright очікує запущений стек (`E2E_BASE_URL`, за замовчуванням `http://localhost:3000`). Кожен тестовий «користувач» має окремий `x-forwarded-for` (діапазон 198.18.0.0/15), щоб rate limit поводився як для різних людей.

## Запуск

### Docker Compose (усе разом)

```bash
cp .env.example .env
# вкажіть S3-сумісний образ у MINIO_IMAGE (див. обмеження)
docker compose up --build
```

| Сервіс | Адреса |
|---|---|
| Web | http://localhost:3000 |
| API | http://localhost:4000/api/v1 |
| Swagger | http://localhost:4000/api/docs |
| Collab WS | ws://localhost:4001/collab |
| Health / Metrics | http://localhost:4000/health, http://localhost:4000/metrics |
| MinIO console | http://localhost:9001 |

Міграції застосовує одноразовий сервіс `migrate` до старту `api` і `collab`. Бакет створює API під час старту, без блокування `listen`. Якщо порти зайняті, змініть `*_HOST_PORT` у `.env`.

### Локально (інфраструктура в Docker, застосунок — з npm)

```bash
cp .env.example .env
docker compose up -d postgres redis minio

cd backend
npm install                 # також виконує prisma generate
npx prisma migrate dev
npm run start:dev           # API, порт 4000
npm run start:collab:dev    # collab, порт 4001

cd ../frontend
npm install
npm run dev                 # http://localhost:3000
```

Production-збірка фронтенду: `npm run build && npm start` (standalone-сервер; `npm start` читає `../.env`).

### Конфігурація (.env) і профілі

Один env-файл на профіль, **у корені репозиторію**. Його читають docker-compose, бекенд, Prisma CLI і `next.config.ts`. Окремих `.env` у `backend/` і `frontend/` немає.

| Профіль | Файл | Шаблон |
|---|---|---|
| development | `.env` | `.env.example` |
| staging | `.env.staging` | `.env.staging.example` (`docker compose --env-file .env.staging up`) |
| test | `.env.test` | `.env.example` з `APP_ENV=test` |

- Змінні з оточення процесу мають пріоритет над файлом. Так compose підміняє `localhost` на імена сервісів.
- Бекенд валідує всі змінні на старті й не стартує з неповним конфігом; compose так само падає на відсутній змінній.
- Ключові змінні фронтенду: `API_INTERNAL_URL` (адреса API для сервера Next), `COLLAB_PUBLIC_URL` (адреса WS для браузера), `FRONTEND_URL`, `JWT_ACCESS_SECRET` (перевірка JWT на edge), `FRONTEND_REVALIDATE_SECRET`.
- `FRONTEND_INTERNAL_URL` — адреса, за якою бекенд викликає ревалідацію (у compose — `http://web:3000`). Якщо не задано, використовується `FRONTEND_URL`.
- У git потрапляють лише `*.example`.

## CI

- **`backend-ci.yml`**: lint (oxlint type-aware) → typecheck → unit → build; окремий job — e2e з Postgres і Redis як services.
- **`frontend-ci.yml`**: lint → typecheck (`next typegen` + `tsc`) → unit / компонентні → build; окремий job — UI e2e: збирає й запускає API, collab і web, встановлює Chromium і запускає Playwright. У разі падіння завантажує звіт, трейси й логи всіх трьох процесів.

## Що не зроблено / обмеження

- **Образ MinIO.** Офіційні образи `minio/minio` більше не публікуються на Docker Hub, тому `MINIO_IMAGE` у `.env.example` треба замінити на S3-сумісний образ на ваш вибір. Без S3 застосунок працює, але завантаження зображень повертає помилку, а `/health` показує `storage: down`. У CI MinIO не піднімається, тому завантаження зображень e2e-тестами не покрите (presign / complete покриті на рівні API без фактичного PUT).
- **Soft 404 для невідомих slug.** Через Cache Components невідомий, але синтаксично коректний `/p/<slug>` при першому запиті повертає 200 із `noindex` і сторінкою «не опубліковано». Некоректні slug отримують справжній 404 в edge middleware. Після unpublish ISR віддає справжній 404, але його HTML-оболонку Next рендерить на клієнті.
- **`middleware.ts`** у Next 16 позначений як deprecated: обрано свідомо, бо ТЗ вимагає Edge runtime (див. вище).
- **Email** не надсилається: мок-мейлер пише листи в лог; запрошення доступні в inbox і за посиланням.
- **Справжній платіжний провайдер** не підключений: мок повторює контракт Stripe (checkout session, підписаний webhook, повторна доставка).
- **Горизонтальне масштабування collab** реалізоване через Redis pub/sub, але не перевірене навантажувальними тестами з кількома інстансами. Sticky-сесії не потрібні, бо стан доставляється через шину.
- **Undo / redo** у редакторі вимкнено: StarterKit `undoRedo: false`, бо історія ProseMirror несумісна з Yjs. Yjs UndoManager не підключений.
- **Postman-колекція** не додана: контракт повністю описаний у Swagger (`/api/docs-json` можна імпортувати в Postman).
- **SQL-заголовки** (`-- CreateTable` тощо) у згенерованій Prisma-міграції залишені: зміна застосованої міграції змінює її контрольну суму.
- Коміти в репозиторій не створювались.
