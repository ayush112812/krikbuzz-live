# Krikbuzz Live

Krikbuzz Live is a mobile cricket match centre for following a simulated T20 game. A returning fan should be able to pick up at the last delivery they saw, including when the game ended while they were offline.

## Project status

The repository currently contains an example environment file and a reconnect check. The match service, web client and live demo are pending.

## Check a running match service

With Node.js 24, run the check against a compatible service you control.

```sh
node scripts/check-live.mjs http://127.0.0.1:3000
```

The check reads the demo score, receives two deliveries and disconnects for seven seconds. It checks that HTTP history reaches the last sequence observed before the request, compares delivery facts with the WebSocket replay and checks the next sequence. Commentary can change while a fan is away. It covers one client. Fan-out latency needs a separate load test.

## AI usage

ChatGPT and Gemini helped compare replay designs and review how extras affect strike. ChatGPT helped draft the reconnect check. One suggestion was to remove old deliveries at the end of each game. That would break replay for someone who disconnected before the last ball, so the design keeps the match history and assigns a new game ID on each loop.
