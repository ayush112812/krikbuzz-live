# Architecture

```text
React → Vite /api proxy → Fastify
                            ├─ GET /api/health → process status
                            └─ GET /api/ready  → PostgreSQL + Redis
```

The client and API share a strict health response contract. The phone view reports the last check and lets the user retry. Vite serves the client on loopback and proxies relative API requests. No provider configuration enters the client.

Fastify owns the storage lifecycle. Health always returns HTTP 200 with `{"status":"ok"}` while the server is accepting requests. Readiness runs a PostgreSQL query and a Redis ping concurrently. Concurrent probes share the same work. A failure returns 503 and the next probe retries. Shutdown drains requests and releases both clients.

PostgreSQL is the durable store. Redis is replaceable. Compose binds development services to loopback on ports 15432 and 6379. The test profile uses separate containers, volumes and ports 15433 and 56379. Each database has its own non-superuser owner and password. The test verifies its identity before migrating.

Drizzle runs versioned SQL explicitly. The baseline revokes public schema creation privileges from `PUBLIC`. Only migration metadata exists so far. Match storage and replay are pending.
