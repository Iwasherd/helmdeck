# Secure data gateway

The secure gateway lets an agent query production-like data without seeing raw secrets or raw
rows. The agent writes the query. Helmdeck runs it locally, masks sensitive values, limits the
size, and returns only the masked result.

For a project with a gateway config, Helmdeck also blocks the direct paths around the gateway:
`psql`, `kubectl logs`, `kubectl get secret`, and the Metabase or Datadog hosts in the built-in
browser or in web fetch tools.

## Config file

The config is `<userData>/secure-sources.json` (on Linux: `~/.config/helmdeck/secure-sources.json`).
Helmdeck creates an empty file with mode `600` on first start. The file holds no secrets:

- Metabase and Datadog sessions come from the cookies of the built-in browser.
- `kubectl` uses your local kubeconfig.
- The Postgres block only names the Kubernetes secret and its keys. The gateway reads the values
  at query time and never shows them to the agent.

Projects are keyed by the Helmdeck project id:

```json
{
  "projects": {
    "<project-id>": {
      "name": "Acme",
      "envs": {
        "dev": {
          "kubeContext": "acme-development",
          "namespace": "backend",
          "allowWrite": true,
          "postgres": {
            "service": "db-pooler",
            "port": 5432,
            "database": "acme",
            "user": null,
            "secret": "db-credentials",
            "userKey": "db-credentials-user",
            "passwordKey": "db-credentials-password"
          }
        },
        "prod": {
          "metabaseUrl": "https://metabase.acme.example",
          "metabaseDatabaseId": 2,
          "datadogUrl": "https://app.datadoghq.eu"
        }
      }
    }
  }
}
```

| Field | Meaning |
| --- | --- |
| `kubeContext`, `namespace` | Where `secure_logs` and the Postgres port-forward run. |
| `postgres.user` / `postgres.userKey` | A fixed user name, or the secret key that holds it. |
| `postgres.passwordKey` | The secret key that holds the password. |
| `allowWrite` | Enables `secure_sql_write` for this env. Never allowed for an env whose name contains `prod`. |
| `metabaseUrl`, `metabaseDatabaseId` | Runs read-only SQL through the Metabase API. |
| `datadogUrl` | Enables masked Datadog log search. |

## Fail-closed behavior

After each valid load, Helmdeck keeps a copy in `secure-sources.last-good.json`. If the main file
becomes invalid JSON, Helmdeck uses that copy, so the blocking rules stay active.
