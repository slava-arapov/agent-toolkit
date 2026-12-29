# Promptfoo и Harbor · 28 декабря 2026

Оставляем текущие команды. Оба инструмента воспроизвели оценки, но ни один
не сократил поддержку этих двух задач. Проверяли повторную оценку известных
ответов и файлов. Новых вызовов модели и входа в Codex не было.

## E005 · Promptfoo

[Конфигурация](../../../evals/prototypes/promptfoo.mjs) добавила 26 строк
к прямой [калибровке](../../../evals/experiments/e005/calibrate.mjs).
Она берёт варианты control и defective из тех же примеров. Провайдер
возвращает ответ по номеру, проверка передаёт его вместе с ручной разметкой
в grade и сравнивает весь объект с эталоном. JSON сохраняет разницу между
отсутствующим ответом и пробелами. Совпали 18/18, включая manual_check
и invalid. Это доля совпадений, по ней нельзя судить о качестве reviewer.

В [прогоне CLI](../follow-up.md#e005--гонка-в-cli) reviewer получил
требования, diff и файл, нашёл ошибку в 3/3 и дал три чистых контроля.
Для нового дефекта всё равно нужны эти артефакты и разметка замечаний.
Promptfoo даёт таблицу по примерам, но для повторной оценки хватает Node.
[Провайдер Codex SDK](https://www.promptfoo.dev/docs/providers/openai-codex-sdk/)
описывает вход через ChatGPT и API-ключ. Совместимость с нашей версией SDK,
расход квоты и поведение модели через провайдер не проверяли.

## E002 · Harbor 0.32.0

[Генератор](../../../evals/prototypes/harbor.mjs) добавил 59 строк.
Для сравнения, [evaluate.mjs](../../../evals/experiments/e002/evaluate.mjs)
занимает 71 строку и дополнительно проверяет манифест, перебирает варианты
и обрабатывает таймауты. Для новой задачи потребуются сборка дерева,
перенос скрытых файлов и правило перевода результата в reward.

В образ попадают база S0 и незакоммиченные правки S1. Oracle проверяет
наличие неотслеживаемого теста и отсутствие grade, затем копирует сохранённый
S3. [Verifier](https://docs.harborframework.com/tasks/verifier) получает
скрытые тесты после этого шага. Сравнили содержимое details.json с прямым
запуском grade.mjs в toolkit-r01 на тех же файлах с n=1.

| Запуск | Статус | Reward | Полный JSON |
|---|---|---|---|
| nop, S1 | task_failed | 0 | совпал |
| oracle, S3 | evaluated, 24/24 мутации | 1 | совпал |
| повтор oracle из той же папки | evaluated, 24/24 | 1 | совпал |

Reward теряет матрицу мутаций и ожидающую ручную проверку. Их смотрим
в verifier/details.json. Адаптер Codex в установленном Harbor поддерживает
ключи и CODEX_AUTH_JSON_PATH. Для nop и oracle секреты не передавали.
В этой установке Docker backend отклонил no-network в task.toml.
Использовали Docker Compose с network_mode: none и проверили внутри
контейнера наличие только lo, отсутствие ключей и домашнего auth.json.

Только для доверенных фикстур. В отличие от штатного запуска здесь
верификатор работает в том же контейнере с правами root. Для произвольных
ответов сохраняем отдельный контейнер с файловой системой только для чтения.

## Повтор из корня в PowerShell

Нужны локальные образы toolkit-e001 с Promptfoo и toolkit-r01 из
[инструкции evals](../../../evals/README.md), Docker Desktop и uv.
Для первого получения Harbor нужен доступ к реестру пакетов.

```powershell
node evals/experiments/e005/calibrate.mjs
docker run --rm --network none -v "${PWD}/evals/prototypes:/app/prototypes:ro" -v "${PWD}/evals/experiments/e005:/app/experiments/e005:ro" -v "${PWD}/evals/fixtures/document-access:/app/fixtures/document-access:ro" toolkit-e001 promptfoo eval -c prototypes/promptfoo.mjs --no-cache --no-write --no-table

$env:PYTHONUTF8 = 1
$task = node evals/prototypes/harbor.mjs
foreach ($agent in 'nop','oracle','oracle') {
  uvx harbor@0.32.0 run -p $task -a $agent -o evals/.runs/jobs --force-build
}
```
