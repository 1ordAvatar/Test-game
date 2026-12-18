# Boostline -> APK
1. Создайте пустой репозиторий на GitHub и загрузите в него всё содержимое этой папки (включая .github).
2. Вкладка Actions -> Build APK -> дождитесь зелёной галочки (3-6 минут).
3. В результате скачайте артефакт boostline-debug-apk, внутри app-debug.apk. Установите на телефон (разрешите установку из неизвестных источников).

Локально: нужны Node 20, JDK 17, Android SDK: npm install && npx cap add android && npx cap sync android && cd android && ./gradlew assembleDebug
