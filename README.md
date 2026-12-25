# Демонстрации по физике

Интерактивные демонстрации к урокам физики. Чистые HTML/CSS/JS без сборки и зависимостей — публикуются через GitHub Pages как есть.

- Каталог: `demonstrations/index.html`
- Каждая демонстрация: страница `demonstrations/<slug>.html` + папка `demonstrations/<slug>/` (скрипты, стили, превью)
- Общая тема: `demonstrations/assets/theme.css`

## Посмотреть локально

Сервер не нужен — достаточно открыть `demonstrations/index.html` в браузере.

## Добавить демонстрацию

1. Создайте `demonstrations/<slug>.html` и папку `demonstrations/<slug>/` с `preview.svg` (или `.png`) для карточки.
2. Подключите общую тему: `<link rel="stylesheet" href="assets/theme.css">`.
3. Добавьте запись в `demonstrations/demos.js` — карточка появится в каталоге.

## Публикация

Settings → Pages → Deploy from a branch → `main`, папка `/ (root)`.
