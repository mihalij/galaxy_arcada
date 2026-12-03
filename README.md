# Астероидный патруль

Космическая аркада с 16 локациями, боссами, прокачкой пилота и ангаром. У каждой локации своя музыка для полёта и боя с боссом.

## Запуск

- [Играть в браузере](https://asteroid-patrol-mx3mnoe6.singleplum6.chatgpt.site/)
- [Установщик Windows](downloads/AsteroidPatrol-Setup.exe)
- [Установщик Android](downloads/AsteroidPatrol-Android.apk)
- [Саундтрек из 32 MIDI-файлов](downloads/AsteroidPatrol-MIDI.zip)

Для локальной игры откройте `dist/index.html` в браузере. В полёте используйте WASD или стрелки для движения, пробел для стрельбы и Esc для паузы. На Android доступно сенсорное управление.

## Исходники

В `dist/` находится автономная веб-версия. Генератор оригинальной музыки запускается командой `node compose-soundtrack.cjs soundtrack`. Он обновит встроенные композиции и сохранит отдельные MIDI-файлы в папку `soundtrack`.
