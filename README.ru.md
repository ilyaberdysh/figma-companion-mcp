# Figma Companion MCP

**ИИ-агент читает, собирает и правит ваш Figma-файл или доску FigJam по одной ноде.**

[English](README.md) · [Русский](README.ru.md)

Figma Companion MCP — это небольшой локальный MCP-сервер и плагин для Figma в режиме разработки. Агент (Claude Code, Claude Desktop, Cursor, Codex или любой MCP-клиент) вызывает инструменты вроде `enqueue_ops` и `take_screenshot`. Сервер ставит вызовы в очередь, плагин внутри Figma Desktop забирает их, применяет к открытому документу и возвращает результат. Агент получает настоящие ID нод и настоящие скриншоты живого холста, включая несохранённые изменения.

<p align="center"><img src="docs/plugin-panel.png" width="320" alt="Панель плагина в Figma, подключённая к локальному серверу"></p>

- **Собирает с нуля:** фреймы с auto layout, прямоугольники, эллипсы, текст, картинки в заливке, тени, обводки.
- **Работает на досках FigJam:** стикеры, фигуры с текстом, секции, блокировка нод.
- **Правит готовое:** меняет, удаляет и клонирует любую ноду по её ID в Figma.
- **Видит результат:** читает дерево нод и снимает PNG любой ноды.
- **Локально и бесплатно:** не нужен ни токен Figma API, ни место в Dev Mode, лимитов нет. Данные не покидают ваш компьютер.

Проект дополняет [официальный Figma MCP](https://developers.figma.com/docs/figma-mcp-server/): официальный хорош для контекста дизайна, переменных и Code Connect, этот — для записи на холст. ID нод из одного подходят для другого.

---

## Как это работает

```mermaid
flowchart LR
    A[MCP-клиент: Claude Code, Cursor, Codex] -->|MCP через stdio или HTTP| T
    subgraph S[Сервер figma-mcp-companion]
        T[MCP-инструменты] --> Q[Очередь задач]
        B[HTTP-мост на порту 8400] --- Q
    end
    P[UI плагина в Figma Desktop] -->|опрос раз в 1,5 с с bearer-токеном| B
    P <--> C[Код плагина, Figma Plugin API]
    C <--> D[(Открытый документ Figma)]
```

1. Агент вызывает `enqueue_ops` с пачкой операций. Сервер проверяет их по схеме (Pydantic) и сразу возвращает ID задачи.
2. Плагин раз в 1,5 секунды опрашивает `GET /api/jobs/next` с bearer-токеном, получает пачку и выполняет операции по порядку на текущей странице.
3. Плагин отправляет результат: `tempIdMap`, где временным ID сопоставлены настоящие ID нод в Figma, или ошибку операции, на которой всё остановилось.
4. Агент вызывает `get_job_status` (по умолчанию ждёт до 15 с) и продолжает: добавляет дочерние ноды через `parentNodeId`, снимает скриншот, поправляет отступы.

`read_node_tree` и `take_screenshot` устроены так же, у каждого свой слот запроса, ответа плагина они ждут до 30 с.

**Авторизация.** Один общий секрет, `FIGMA_MCP_TOKEN`. Плагин передаёт его в заголовке `Authorization: Bearer …` при каждом запросе к `/api`. В режиме `--http` тот же заголовок нужен и для `/mcp`. Если переменная не задана, сервер при каждом запуске придумывает случайный токен и печатает его в stderr. Сервер слушает только 127.0.0.1.

**Ограничения.**

- Работает только **Figma Desktop**: нужный файл открыт, панель плагина открыта и подключена. Если панель закрыта, очередь никто не выполняет.
- Плагин работает с **текущей страницей** файла, который сейчас на переднем плане. Страницы переключайте в Figma, а не через агента.
- Плагин работает в дизайн-файлах Figma и в FigJam. В Dev Mode он не запускается: Figma не разрешает указывать `figjam` и `dev` в одном манифесте.
- Один плагин на один сервер. Если плагин подключён в нескольких открытых файлах к одному порту, они будут перехватывать задачи друг у друга.
- Пачка выполняется по порядку и останавливается на первой ошибке. Предыдущие операции остаются на холсте: прочитайте дерево, прежде чем повторять.
- В пачке не больше 100 операций. Если плагин взял задачу и не закончил её за 30 с, она помечается как упавшая. Завершённые задачи хранятся 5 минут.
- Шрифты должны быть установлены у вас. Названия начертаний пишите как в Figma: `"Regular"`, `"Medium"`, `"Semi Bold"`, `"Bold"` (числа от 100 до 900 переводятся в эти названия).
- Картинки передаются байтами в `imageBase64`. По URL плагин ничего не скачивает.

---

## Установка

Понадобятся Python 3.11+, [uv](https://docs.astral.sh/uv/) (или обычный pip), Figma Desktop и Node 18+, если будете менять плагин.

```bash
git clone https://github.com/ilyaberdysh/figma-companion-mcp.git
cd figma-companion-mcp
uv sync                      # создаст .venv и установит сервер
uv run figma-mcp-companion --help
```

<details><summary>Без uv</summary>

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -e .
```
Дальше везде вместо `uv … run figma-mcp-companion` указывайте `/abs/path/figma-companion-mcp/.venv/bin/figma-mcp-companion`.
</details>

Придумайте постоянный токен один раз и используйте его везде:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(24))"
```

### Подключите плагин к Figma

Собранный плагин уже лежит в `plugin/dist/`, Node для работы не нужен.

1. Откройте **Figma Desktop** (браузерная версия не умеет загружать плагины в режиме разработки).
2. Откройте любой дизайн-файл или доску FigJam, затем **Menu → Plugins → Development → Import plugin from manifest…** и выберите `plugin/manifest.json` из репозитория.
3. Запустите: **Plugins → Development → Figma Companion MCP**.
4. Оставьте **Server URL** `http://localhost:8400`, вставьте токен и нажмите **Connect**. Точка станет зелёной, когда сервер ответит.

Импорт делается один раз, после этого плагин есть в меню Development в любом дизайн-файле и на любой доске FigJam. Дальше нужно только открыть панель и нажать Connect.

---

## Подключение MCP-клиента

Сервер запускается одним из двух способов.

| Режим | Как запускается | Когда подходит |
|---|---|---|
| **stdio** (по умолчанию) | Клиент сам запускает сервер на каждую сессию. | Одна сессия агента за раз. Самый простой вариант. |
| **HTTP** (`--http`) | Вы запускаете один сервер, клиенты подключаются к `http://127.0.0.1:8400/mcp`. | Несколько сессий или инструментов одновременно, или клиент, которому удобнее URL. |

Почему это важно: плагин общается с тем процессом, который занял порт 8400. В режиме stdio каждая новая сессия запускает ещё один процесс, а порт достаётся только первому. Остальные сессии сообщают, что мост не запущен. Если работаете с несколькими сессиями параллельно, запустите один общий HTTP-сервер:

```bash
FIGMA_MCP_TOKEN=your-token uv --directory /abs/path/figma-companion-mcp run figma-mcp-companion --http
```

В примерах ниже замените `/abs/path/figma-companion-mcp` и `your-token` на свои значения.

### Claude Code

```bash
# stdio
claude mcp add figma-companion -e FIGMA_MCP_TOKEN=your-token -- \
  uv --directory /abs/path/figma-companion-mcp run figma-mcp-companion

# общий HTTP-сервер
claude mcp add --transport http figma-companion http://127.0.0.1:8400/mcp \
  --header "Authorization: Bearer your-token"
```

С флагом `--scope user` сервер будет доступен во всех проектах.

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) или `%APPDATA%\Claude\claude_desktop_config.json` (Windows):

```json
{
  "mcpServers": {
    "figma-companion": {
      "command": "uv",
      "args": ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"],
      "env": { "FIGMA_MCP_TOKEN": "your-token" }
    }
  }
}
```

Если Claude Desktop не находит `uv`, укажите полный путь из `which uv`.

### Cursor

`~/.cursor/mcp.json` (для всех проектов) или `.cursor/mcp.json` (для одного):

```json
{
  "mcpServers": {
    "figma-companion": {
      "command": "uv",
      "args": ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"],
      "env": { "FIGMA_MCP_TOKEN": "your-token" }
    }
  }
}
```

Через общий HTTP-сервер:

```json
{
  "mcpServers": {
    "figma-companion": {
      "url": "http://127.0.0.1:8400/mcp",
      "headers": { "Authorization": "Bearer your-token" }
    }
  }
}
```

### Codex CLI

`~/.codex/config.toml`:

```toml
[mcp_servers.figma-companion]
command = "uv"
args = ["--directory", "/abs/path/figma-companion-mcp", "run", "figma-mcp-companion"]
env = { FIGMA_MCP_TOKEN = "your-token" }
```

Через общий HTTP-сервер:

```toml
[mcp_servers.figma-companion]
url = "http://127.0.0.1:8400/mcp"
http_headers = { Authorization = "Bearer your-token" }
```

### Любой другой MCP-клиент

- **stdio:** команда `uv`, аргументы `--directory /abs/path/figma-companion-mcp run figma-mcp-companion`, переменная `FIGMA_MCP_TOKEN`.
- **Streamable HTTP:** URL `http://127.0.0.1:8400/mcp`, заголовок `Authorization: Bearer <token>`.

### Переменные окружения

| Переменная | По умолчанию | Что задаёт |
|---|---|---|
| `FIGMA_MCP_TOKEN` | случайный при каждом запуске | Общий секрет для плагина и для `/mcp` в режиме HTTP |
| `FIGMA_MCP_PORT` | `8400` | Порт моста (и `/mcp` в режиме HTTP) |

Если меняете порт, поменяйте и Server URL в панели плагина, и оба адреса `localhost:8400` в `plugin/manifest.json`, затем импортируйте плагин заново.

---

## Инструменты

| Инструмент | Аргументы | Что делает |
|---|---|---|
| `enqueue_ops` | `ops: list` | Проверяет пачку операций и ставит её в очередь. Возвращает ID задачи. |
| `get_job_status` | `job_id`, `wait = 15` | Ждёт до `wait` секунд и возвращает статус и `tempIdMap` (временный ID → настоящий ID ноды) или ошибку. |
| `list_jobs` | | Все задачи, которые сервер ещё помнит, со статусами. |
| `read_node_tree` | `depth = 3` | Текущая страница деревом: id, имя, тип, позиция, размер, заливки, текст, шрифт, дети. Ответ обрезается примерно на 50 000 символов. |
| `take_screenshot` | `node_id = ""`, `scale = 1.0` | PNG ноды в виде изображения. Пустой `node_id` — выделение или первый фрейм верхнего уровня. |

Для скриптов есть обычные HTTP-эндпоинты (все с bearer-токеном): `POST /api/jobs` с `{"ops": [...]}`, `GET /api/jobs/{id}`, `POST /api/read` с `{"depth": 2}`, `POST /api/screenshot` с `{"node_id": "", "scale": 1}`.

### Операции

У каждой операции есть `op` и уникальный в пределах пачки `tempId`. Для вложенности используйте `parentTempId` (нода, созданная раньше в этой же пачке) или `parentNodeId` (настоящий ID в Figma, например `"16:2"`). `x` и `y` считаются от родителя. Цвета задаются числами от 0 до 1.

| Операция | Основные поля |
|---|---|
| `CREATE_FRAME` | `w`, `h`, `fills`, `cornerRadius`, `layoutMode` (`NONE`/`HORIZONTAL`/`VERTICAL`), `itemSpacing`, `paddingLeft/Right/Top/Bottom`, `primaryAxisAlignItems`, `counterAxisAlignItems`, `clipsContent`, `dropShadow`, `stroke`. Фрейм с auto layout без `w`/`h` подстраивается под содержимое. |
| `CREATE_RECTANGLE` | `w`, `h`, `fills`, `cornerRadius`, `stroke`, `imageBase64`, `imageScaleMode` (`FILL`/`FIT`/`CROP`/`TILE`) |
| `CREATE_ELLIPSE` | `w`, `h`, `fills`, `stroke`, `imageBase64` |
| `CREATE_TEXT` | `text` (обязательно), `fontSize`, `fontFamily` (по умолчанию Inter), `fontWeight` (`"Bold"` или `700`), `textAlignHorizontal`, `textAutoResize`, `w`, `h`, `lineHeight`, `letterSpacing`, `fills` |
| `UPDATE_NODE` | `nodeId` (обязательно) и любые свойства для изменения: `name`, `x`, `y`, `w`, `h`, `fills`, `imageBase64`, `opacity`, `cornerRadius`, `text`, `fontSize`, `fontFamily`, `fontWeight`, `layoutSizingHorizontal`, `layoutSizingVertical` … |
| `DELETE_NODE` | `nodeId` (обязательно) |
| `DUPLICATE_NODE` | `nodeId` (обязательно), по желанию `name`, `x`, `y`. Глубокая копия со всеми детьми, по умолчанию сдвинута на 40 px вправо и вниз. |
| `CREATE_STICKY` (только FigJam) | `text`, `fills` (цвет стикера), `textFills`, `fontSize`, `fontFamily`, `fontWeight`, `opacity`, `isWideWidth`, `authorVisible`. Размер стикера задаёт FigJam, поэтому `w`/`h` нет. |
| `CREATE_SHAPE_WITH_TEXT` (только FigJam) | `shapeType` (по умолчанию `SQUARE`; `ELLIPSE`, `ROUNDED_RECTANGLE`, `DIAMOND`, `SPEECH_BUBBLE` …), `w`, `h`, `text`, `fills`, `textFills`, `stroke`, `fontSize`, `fontFamily`, `fontWeight`, `opacity` |
| `CREATE_SECTION` | `name` (виден как заголовок), `w`, `h` (до 100 000), `fills` |
| `RESIZE_SECTION` | `nodeId` (обязательно), `w` и/или `h`. Размер и положение детей не меняются. |
| `MOVE_TO_SECTION` | `nodeId` (обязательно), секция в `parentNodeId` или `parentTempId`, по желанию `x`, `y` внутри секции. Без `x`/`y` нода остаётся на том же месте холста. |
| `SET_LOCKED` | `nodeId` и `locked` (оба обязательны) |

Любая создаваемая нода внутри фрейма с auto layout принимает `layoutSizingHorizontal` / `layoutSizingVertical` (`FIXED`/`HUG`/`FILL`). Полная схема с ограничениями — в [`server/ops_schema.py`](server/ops_schema.py).

### FigJam

Первые семь операций из таблицы работают и в FigJam. Отличия:

- `CREATE_STICKY` и `CREATE_SHAPE_WITH_TEXT` есть только в FigJam. В дизайн-файле пачка с любой из них отклоняется целиком, до первого изменения. Операции с секциями и блокировкой работают в обоих редакторах.
- `UPDATE_NODE` меняет ещё и текст со шрифтом у стикеров, фигур и коннекторов. Если тип ноды не поддерживает поле (например, `w` у стикера), операция падает с ошибкой, где это поле названо.
- `DUPLICATE_NODE` оставляет копию ноды из секции в той же секции.
- `read_node_tree` возвращает ещё текст стикеров, фигур и коннекторов, `shapeType` и `locked`.

Шесть операций для секций, стикеров, фигур и блокировки отклоняют неизвестные поля. Три операции `CREATE_` из них принимают ещё общие `name`, `x`, `y` и родителя.

```json
[
  { "op": "CREATE_SECTION", "tempId": "ideas", "name": "Идеи", "x": 0, "y": 0, "w": 1200, "h": 800 },
  { "op": "CREATE_STICKY", "tempId": "s1", "parentTempId": "ideas", "x": 80, "y": 120,
    "text": "Сделать демо короче", "fills": [{ "r": 1, "g": 0.85, "b": 0.4 }] },
  { "op": "CREATE_SHAPE_WITH_TEXT", "tempId": "vote", "parentTempId": "ideas", "x": 400, "y": 120,
    "shapeType": "ELLIPSE", "w": 220, "h": 220, "text": "Голосуем здесь" },
  { "op": "MOVE_TO_SECTION", "tempId": "m1", "nodeId": "12:418", "parentTempId": "ideas" }
]
```

### Пример для дизайн-файла

Карточка с заголовком и кнопкой одной пачкой.

```json
[
  { "op": "CREATE_FRAME", "tempId": "card", "name": "Card", "x": 0, "y": 0, "w": 360,
    "layoutMode": "VERTICAL", "itemSpacing": 16,
    "paddingLeft": 24, "paddingRight": 24, "paddingTop": 24, "paddingBottom": 24,
    "cornerRadius": 16, "fills": [{ "r": 1, "g": 1, "b": 1 }],
    "dropShadow": { "color": { "r": 0, "g": 0, "b": 0, "a": 0.12 }, "offset": { "x": 0, "y": 8 }, "radius": 24 } },
  { "op": "CREATE_TEXT", "tempId": "title", "parentTempId": "card",
    "text": "Отчёт за неделю", "fontSize": 24, "fontWeight": "Bold",
    "fills": [{ "r": 0.1, "g": 0.1, "b": 0.12 }] },
  { "op": "CREATE_FRAME", "tempId": "btn", "parentTempId": "card", "name": "Button",
    "layoutMode": "HORIZONTAL", "paddingLeft": 20, "paddingRight": 20, "paddingTop": 12, "paddingBottom": 12,
    "cornerRadius": 10, "fills": [{ "r": 0.03, "g": 0.4, "b": 1 }] },
  { "op": "CREATE_TEXT", "tempId": "btnLabel", "parentTempId": "btn",
    "text": "Открыть", "fontSize": 16, "fontWeight": 600, "fills": [{ "r": 1, "g": 1, "b": 1 }] }
]
```

Потом можно поменять заголовок следующей пачкой, взяв ID из `tempIdMap`:

```json
[{ "op": "UPDATE_NODE", "tempId": "u1", "nodeId": "12:418", "text": "Отчёт за месяц" }]
```

На практике JSON вы руками не пишете. Вы просите: *«Прочитай текущую страницу, рядом с hero-фреймом собери карточку тарифа в том же стиле и покажи скриншот»*.

---

## Частые проблемы

| Что видно | Причина и что делать |
|---|---|
| `Plugin not connected. Open the Figma plugin and click Connect.` | Панель плагина закрыта, не подключена или файл не открыт. Откройте файл в Figma Desktop, запустите плагин, нажмите Connect. Сервер считает плагин подключённым, если тот опрашивал его последние 10 с. |
| `HTTP bridge is not running in this MCP session: port 8400 is busy` | Порт занят другим процессом сервера (часто другой сессией агента в режиме stdio), и плагин общается с ним. Закройте другую сессию, запустите один общий сервер с `--http` или задайте другой `FIGMA_MCP_PORT`. Кто держит порт: `lsof -nP -iTCP:8400 -sTCP:LISTEN`. |
| `Timeout: plugin did not respond within 30 seconds` | Плагин опрашивает сервер, но не ответил: файл переключили или закрыли, либо Figma занята тяжёлой страницей. Выведите файл на передний план и повторите с меньшими `depth` или `scale`. |
| В плагине **Auth failed (401)** | Токен в панели не совпадает с `FIGMA_MCP_TOKEN`. Без переменной токен меняется при каждом запуске сервера: скопируйте новый из stderr или задайте переменную. |
| В плагине **Server unreachable** | По адресу из панели сервер не запущен. В режиме stdio сервер живёт, только пока открыта сессия агента. |
| `Font could not be loaded` | Шрифт или начертание не установлены либо название написано не так (`"Semi Bold"` с пробелом, а не `"SemiBold"`). |
| Ноды появляются не там | `x`/`y` считаются от родителя. Внутри auto layout позиции задаёт сам фрейм. |
| Пачка упала на середине | Операции до ошибки уже на холсте. Перед повтором вызовите `read_node_tree`, чтобы не наплодить дублей. |

---

## Как забрать себе и доработать

Сделайте форк, затем:

```bash
uv sync --extra dev
uv run pytest            # тесты сервера
uv run ruff check server tests
cd plugin && npm ci
npm run build && npm test              # тесты плагина на моке Figma API
npm run watch                          # пересобирает dist/ при каждом изменении
```

Figma подхватит новый `dist/` при следующем запуске плагина. Коммитьте `plugin/dist` вместе с исходниками: CI проверяет, что сборка совпадает.

Что где лежит:

```
server/
  main.py         точка входа, режимы stdio и --http, запуск моста
  mcp_tools.py    пять MCP-инструментов и их описания (их читает агент)
  ops_schema.py   Pydantic-модели всех операций: новые поля и лимиты сюда
  job_queue.py    очередь в памяти, таймауты, признак живого плагина
  http_routes.py  эндпоинты /api для плагина и скриптов
  auth.py         bearer-токен
plugin/
  src/code.ts     работает внутри Figma: выполняет операции, читает дерево, снимает PNG
  src/ui.ts       панель плагина: опрос, токен, лог
  manifest.json   ID плагина, редакторы и разрешённые сетевые адреса
  test/           прогоняет dist/code.js на моке Figma API
tests/            pytest: схема, очередь, эндпоинты
```

Как добавить новую операцию, например `CREATE_LINE`:

1. Опишите модель `CreateLineOp` в `server/ops_schema.py` и добавьте её в `Op` и `_OP_TYPE_MAP`.
2. Обработайте `op.op === "CREATE_LINE"` в `executeOps` в `plugin/src/code.ts`.
3. Упомяните операцию в описании `enqueue_ops` в `server/mcp_tools.py`, чтобы агент о ней знал.
4. Добавьте тест схемы и тест плагина, пересоберите плагин и перезапустите его в Figma.

Если публикуете свою сборку плагина, поменяйте `"id"` и `"name"` в `plugin/manifest.json`, чтобы она не конфликтовала с этой.

---

## Авторы и лицензия

Проект начинался как форк [Chrismacolor/figma-mcp](https://github.com/Chrismacolor/figma-mcp) (MIT). В этой версии добавлены поддержка FigJam, картинки в заливке, `DUPLICATE_NODE`, расширенный диапазон координат, HTTP-эндпоинты для скриптов, общий режим `--http` с защищённым токеном `/mcp` и понятная ошибка, когда порт моста занят.

MIT, см. [LICENSE](LICENSE).
