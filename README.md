# Agent Toolkit

Один git-репозиторий — единственный источник правды для скиллов, субагентов, глобальных
инструкций и MCP-конфигурации AI-агентов (OpenCode, Claude Code, Codex). Каталоги агентов
создаются из репозитория командой `apply`, а не правятся руками.

Зачем: скиллы не дублируются между агентами, правка делается в одном месте и сразу видна всем,
вторая машина поднимается командой, а не настраивается по памяти.

## Требования

- Node 20+ и git.
- Windows 10+, Linux или macOS. Developer Mode и права администратора не нужны
  (на Windows используются junction, на остальных — symlink).
- Сеть нужна только для `git pull` и `vendor`; `plan`, `apply`, `doctor` работают офлайн.

## Установка

### Новая машина

```bash
git clone <repo> ~/repos/agent-toolkit
cd ~/repos/agent-toolkit
npm ci
cp agent-toolkit.local.yaml.example agent-toolkit.local.yaml   # если нужны отличия: оверлеи, набор MCP
npm run vendor
npm run apply
npm run doctor
```

Ожидаемый результат: `doctor` печатает `ok`. Если нет — раздел «Если что-то не так».

### Машина, где скиллы уже лежат

На старых установках в каталогах агентов лежат настоящие каталоги. Их нельзя просто
перезаписать — `apply` откажется и покажет конфликты:

```bash
npm run plan       # строки "conflict ... нужен migrate"
npm run migrate    # старые каталоги -> корзина, вместо них ссылки
npm run apply
npm run doctor
```

`migrate` ничего не удаляет: каталоги уезжают в `~/.agent-toolkit-trash/<время>/`.
Если хочешь перестраховаться перед первым запуском — скопируй каталоги агентов куда-нибудь;
дальше всё убранное и так попадает в корзину.

## Сценарии

### Добавить свой скилл

Скилл — каталог с `SKILL.md`. Имя каталога обязано совпадать с полем `name`:

```bash
mkdir -p skills/my-skill
cat > skills/my-skill/SKILL.md <<'EOF'
---
name: my-skill
description: Что делает и когда применять.
---
Инструкции для агента.
EOF
npm run apply
```

Проверка: `npm run plan` — пусто, скилл виден в списке у агента.

Для скилла, рассчитанного на конкретного агента, укажи список в `skillTargets` в
`sources.yaml`. Например, `claude-armenian-locale: [claude]` устанавливает скилл
в каталог Claude Code. [Правила монтирования](docs/conventions.md#монтирование-скиллов).

### Удалить скилл

Удали каталог **в репозитории** и его запись в `skillTargets`, если она есть:

```bash
rm -r skills/my-skill        # или git rm -r skills/my-skill
npm run apply
```

`apply` увидит битую ссылку и снимет её. Проверка: `plan` пуст, `doctor` — `ok`.

### Изменить глобальные правила

Правится `instructions/*.md` в репозитории; `~/.config/opencode/AGENTS.md`,
`~/.claude/CLAUDE.md` и `~/.codex/AGENTS.md` —
сгенерированные файлы, их правки исчезнут.

```bash
$EDITOR instructions/10-workflow.md
npm run apply
```

Порядок фрагментов задаёт `order` в `sources.yaml`, внутри источника — имя файла
(поэтому префиксы `10-`, `20-`).

### Добавить или изменить субагента

Канон — `agents/<name>.md`: описание, тело и блок настроек на каждого агента.

```yaml
---
description: Что делает и когда использовать.
agents:
  opencode: { mode: subagent, permissions: [{ action: edit, resource: "*", effect: deny }] }
  claude:   { tools: "Read, Grep, Glob, Bash" }
  codex:    { model_reasoning_effort: high }
---
Тело промпта.
```

`apply` сгенерирует Markdown для OpenCode и Claude Code и TOML для Codex.
Неизвестный ключ в блоке вызывает ошибку.

### Добавить MCP-сервер

По файлу на сервер; секретов и адресов внутри нет — только `{env:VAR}`:

```bash
cat > mcp/servers/example.json <<'EOF'
{ "type": "local", "command": ["npx", "-y", "example-mcp@latest"] }
EOF
npm run apply
```

Если в `agent-toolkit.local.yaml` задан явный список `mcp: [...]`, добавь туда имя сервера —
иначе он не включится. `plan` показывает изменения для OpenCode, Codex и Claude Code.
`apply` сохраняет чужие серверы и создаёт резервные копии изменяемых конфигураций в
`~/.agent-toolkit-trash/`. Совпадающие записи принимаются под управление, отличающиеся
одноимённые записи вызывают конфликт. `{env:VAR}` раскрывается из окружения при построении
конфигурации, кроме OpenCode, который получает литерал. После ротации переменной нужен `apply`.

### Добавить сторонний скилл

Запись в `vendor.yaml`: репозиторий, полный SHA коммита и точечные пути.

```yaml
sources:
  superpowers:
    repo: https://github.com/obra/superpowers
    ref: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b
    paths:
      - skills/verification-before-completion
```

```bash
npm run vendor
npm run apply
```

Обновление — осознанное: `vendor --check` покажет, что новее в апстриме, `vendor --update <name>`
поднимет пин. Содержимое берётся из апстрима как есть: локальные правки вендорных скиллов
не сохраняются.

### Поэкспериментировать, потом оставить

`lab/` — staging-зона, она не коммитится, но монтируется как обычный источник:

```bash
mkdir -p lab/skills/draft-skill && $EDITOR lab/skills/draft-skill/SKILL.md
npm run apply          # скилл уже виден агенту
npm run promote -- skills/draft-skill   # lab -> основной каталог
npm run apply
```

## Оверлеи

Оверлей — отдельный репозиторий с непубличным содержимым (рабочие скиллы, внутренние
MCP-серверы). Ядро о нём не знает, зависимость односторонняя.

**Создать**: репозиторий со стандартной раскладкой — `skills/<id>/SKILL.md`,
`mcp/servers/<name>.json`, при необходимости `agents/`, `instructions/`. Плюс `README.md`
и `.gitignore`. Remote — приватный.

**Подключить** на машине — одна строка в `agent-toolkit.local.yaml` (файл в `.gitignore`):

```yaml
sources:
  work:
    path: "~/repos/agent-toolkit-work"
```

Источник автоматически дописывается в конец `order`, перечислять подкаталоги не нужно —
стандартная раскладка подхватывается сама.

**Проверить**:

```bash
npm run plan     # новые скиллы как link
npm run apply
npm run doctor   # в строке sources появится work
```

Коллизия имён между ядром и оверлеем — ошибка: одно имя скилла живёт в одном месте.

## Обновление и откат

```bash
git pull
npm run plan      # что изменилось в новой версии
npm run apply
npm run doctor
```

Версия — git-тег. Откат симметричен: переключиться на предыдущий тег, выполнить `apply`.

## Если что-то не так

| Симптом | Причина | Что делать |
|---|---|---|
| `conflict ... нужен migrate` | в каталоге агента настоящий каталог, а не ссылка | `migrate`, затем `apply` |
| `untracked: .../skills/foo` | ссылка или каталог не из объявленных источников | подключить оверлей либо `apply --prune-untracked` (уйдёт в корзину) |
| `битая ссылка` | цель исчезла: не загружен `vendor` или скилл удалён из источника | `vendor`, затем `apply` |
| `сгенерированный файл правили руками` | правка в `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` и подобных | перенести правку в `instructions/`, затем `apply` |
| `vendor "x" не получен` | не выполнялся `vendor` | `npm run vendor` |
| `источник "work" включён, но path не задан` | в локальном файле объявлен источник без пути | добавить `path` |
| `name во фронтматтере = "..."` | имя каталога и `name` в `SKILL.md` расходятся | переименовать каталог или поправить `name` |
| агент не видит новый скилл | кеш агента | OpenCode и Claude подхватывают на лету, Codex — после перезапуска |

Не помогло: `npm run doctor -- --json` даёт машинный отчёт, корзина
`~/.agent-toolkit-trash/` хранит всё, что было убрано.

## Команды

```bash
npm run plan       # что изменится, без изменений
npm run apply      # привести каталоги агентов к репозиторию
npm run doctor     # проверки: 0 — ок, 1 — есть ошибки
npm run migrate    # первый запуск: реальные каталоги -> корзина
npm run vendor     # получить/обновить сторонние скиллы
npm run leak       # проверка публичности содержимого
npm run promote -- <skills|agents|instructions>/<name>   # lab -> основной каталог
npm run install-hooks   # leak в pre-commit
```

Флаги: `--root <dir>` (подменить `~`, для тестов), `--repo <dir>`, `--json`, `--dry-run`,
`--prune-untracked`, `--check` и `--update <name>` (только для `vendor`).

## Ограничения

- Подключение MCP и авторизацию в каждом клиенте нужно проверять после применения конфигурации.
- Откат на предыдущий тег автоматическим тестом не покрыт — проверяется вручную.
- Корзина чистится вручную.
- Монтирование копированием вместо ссылок не реализовано: вводится, только если reparse points
  окажутся проблемой на конкретной машине.

## Разработка

```bash
npm test   # node --test; фикстуры во временных каталогах через --root, реальный дом не трогается
```

[Оценка поведения агентов](docs/evals.md) запускается отдельно от обычных тестов.
Для [калибровки всех эвалов](evals/README.md) нужны Node.js 24, Git и Docker.
После сборки образов выполните `npm run eval:calibrate`. [План развития](docs/evals/roadmap.md).

Правила и внутренние соглашения — [docs/conventions.md](docs/conventions.md).
Решения и причины — [docs/adr/](docs/adr/README.md).
Конфигурация агентов, которой репозиторий не управляет (например, переменные
окружения), — [docs/agent-configs.md](docs/agent-configs.md).

## Лицензия

MIT — см. [LICENSE](LICENSE).
