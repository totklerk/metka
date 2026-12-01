# Метка

Офлайн-редактор скриншотов для Mac и браузера. Вставь снимок из буфера обмена или открой файл, добавь пометки и сохрани результат в PNG.

## Скачать «Метку» 1.7.0

- [Скачать для Mac](https://github.com/totklerk/metka/raw/refs/heads/main/Metka-GitHub/Metka-Mac.zip) — распакуй архив и открой «Метка.app».
- [Скачать для браузера](https://github.com/totklerk/metka/raw/refs/heads/main/Metka.html) — сохрани HTML-файл и открой его в браузере. Установка не требуется.

## Инструменты

- Кисть с выбором цвета и толщины.
- Текст с выбором шрифта, рамки и подложки.
- Прямые и гибкие стрелки с разными линиями, белой обводкой и облачком для подписи.
- Вкладки для нескольких скриншотов, отмена и повтор действий.
- Светлая и тёмная темы с отдельным выбором фона вокруг изображения.

## Сборка

[Исходники](Metka-GitHub/macbuild/) общие для обеих версий. Для сборки нужны Python 3 и Pillow. Из корня репозитория выполни команды в виртуальном окружении Python.

```sh
cd Metka-GitHub
python3 -m pip install Pillow
python3 macbuild/package.py
python3 macbuild/make-portable.py
```

В текущей папке появятся `Metka-Mac.zip` и `Metka.html`. Здесь же можно проверить сценарии запуска и обработчики команд. Для второй проверки нужен Node.js.

```sh
python3 macbuild/test-launcher.py
node macbuild/test-native-selectors.js
```
