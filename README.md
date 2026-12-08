# Mini NMS Console

Консоль оператора для Mini NMS. В одном интерфейсе доступны состояние устройств, графики телеметрии, пороговые правила, справочники и сценарии эмулятора.

## Быстрый запуск в деморежиме

Нужны Git и Node.js 20 или новее. Устанавливать зависимости через `npm install` не требуется.

Для клонирования приватного репозитория Git должен быть авторизован в GitHub.
Если вы уже вошли через GitHub CLI, настройте Git для HTTPS командой `gh auth setup-git`.

```bash
git clone https://github.com/DmitryGavelya/nms-console.git
cd nms-console
NMS_MODE=demo npm start
```

В PowerShell задайте режим перед запуском: `$env:NMS_MODE = 'demo'; npm start`.

Откройте [http://127.0.0.1:8090](http://127.0.0.1:8090). В деморежиме доступны шесть виртуальных устройств, графики за последний час, пороговые правила и сценарии. Изменения хранятся в памяти и сбрасываются после перезапуска. Backend, эмулятор, Kafka и база данных для демо не нужны.

## Подключение к локальному стенду

Если стенд уже работает на стандартных портах, выполните `npm start` в корне этого репозитория без переменной `NMS_MODE`. В PowerShell после деморежима сначала выполните `Remove-Item Env:NMS_MODE`.

Для запуска стенда с нуля нужны Docker Compose, Maven 3.9+, JDK 17 для backend и JDK 21 для эмулятора и poller. Клонируйте три проекта рядом с консолью:

```bash
git clone https://github.com/RiazanovDaniilhsse/Mini_NMS_Backend.git
git clone https://github.com/eisakhanov/emulator.git
git clone --branch feature/emulator-http-integration https://github.com/DmitryGavelya/NMS-poller.git
```

1. Из каталога `Mini_NMS_Backend` запустите PostgreSQL и Kafka.

   ```bash
   docker compose up -d postgres zookeeper kafka
   ```

2. Из того же каталога, с JDK 17, запустите backend.

   ```bash
   mvn -Dmaven.test.skip=true spring-boot:run
   ```

3. В отдельном терминале, из каталога `emulator` и с JDK 21, запустите эмулятор в режиме HTTP.

   ```bash
   mvn spring-boot:run -Dspring-boot.run.arguments=--emulator.snmp.enabled=false
   ```

4. В отдельном терминале, из каталога `NMS-poller` и с JDK 21, запустите poller. Для примера команда ниже сопоставляет устройство с ID `1` в backend и ID `101` в эмуляторе. Подставьте ваши ID.

   ```bash
   ./mvnw spring-boot:run -Dspring-boot.run.arguments=--nms.poller.emulator.device-ids.1=101
   ```

5. В отдельном терминале, из каталога `nms-console`, выполните `npm start` и откройте [консоль](http://127.0.0.1:8090).

   | Сервис | Как проверить |
   | --- | --- |
   | Backend | [Реестр устройств](http://localhost:8080/api/devices) |
   | Эмулятор | [Виртуальные устройства](http://localhost:8085/api/emulator/devices) |
   | Poller | [Actuator health](http://localhost:8082/actuator/health) |

На чистой базе реестр NMS пуст, но вкладка «Эмулятор» и графики уже работают. Чтобы запустить сбор метрик через Kafka, создайте в [Swagger UI backend](http://localhost:8080/swagger-ui/index.html) типы метрик с кодами из [справочника эмулятора](https://github.com/eisakhanov/emulator/blob/main/docs/metrics-and-thresholds.md), типы устройств и сами устройства. Коды должны точно совпадать, для чисел и счётчиков используется `NUMBER`, для строк — `STRING`. Если идентификаторы устройств различаются, передайте соответствие в конфигурацию poller. Консоль показывает реестр и эмулятор на отдельных вкладках.

### Адреса и порт

| Переменная | По умолчанию |
| --- | --- |
| `HOST` | `127.0.0.1` |
| `PORT` | `8090` |
| `NMS_BACKEND_URL` | `http://localhost:8080` |
| `DEVICE_EMULATOR_URL` | `http://localhost:8085` |
| `NMS_POLLER_URL` | `http://localhost:8082` |

Например, если порт 8090 занят, передайте `PORT=8091 npm start` и откройте [http://127.0.0.1:8091](http://127.0.0.1:8091).

## Запуск в Docker

Из корня репозитория выполните:

```bash
docker build -t nms-console .
docker run --rm -p 127.0.0.1:8090:8090 -e NMS_MODE=demo nms-console
```

Для живого режима передайте адреса сервисов, доступные из контейнера. Если backend, poller и эмулятор запущены напрямую на компьютере с Docker Desktop, используйте `host.docker.internal` вместо `localhost` в переменных адресов.

## Откуда берутся данные

- **Обзор** снимает показания эмулятора примерно каждые пять секунд и хранит до часа в памяти. В живом режиме история начинает заполняться после запуска консоли. Пропущенный замер отображается разрывом.
- **Состояние эмулятора** показывает сценарии и ошибки замеров. На текущем backend нет API истории метрик и алармов.
- **Пороговые правила** сохраняются в backend. **Справочники** показывают площадки, типы устройств, типы метрик и интервалы опроса.
- **Эмулятор** позволяет применить сценарий, например рост нагрузки или потерю связи, и вернуть устройство в норму.
