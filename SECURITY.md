# Security

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/Iwasherd/helmdeck/security/advisories/new),
not in public issues.

## Model

- AI agents run with your user permissions. Helmdeck shows permission prompts for risky tools,
  but you are responsible for what you approve.
- Agent output is untrusted. Chat markdown is sanitized with DOMPurify. Widgets run in an
  isolated frame with their own strict Content Security Policy.
- The UI window uses `contextIsolation` and a sandboxed preload. It cannot navigate away from the
  app or open new windows. The embedded browser runs without Node.js and without a preload.
- Forge tokens are encrypted with the OS keychain (Electron `safeStorage`).
- The secure data gateway never shows database credentials or raw values to the agent. See
  [docs/secure-gateway.md](docs/secure-gateway.md).

## Remote access

- Pairing uses a one-time secret from a QR code. Each device then has its own secret.
- Every message between the desktop and the phone is encrypted with AES-256-GCM. The relay only
  forwards ciphertext and cannot read or change messages.
- Each connection starts with fresh random nonces from both sides. Its messages are encrypted under
  a key that depends on both nonces, so a message recorded in an earlier connection cannot be
  decrypted in a later one.
- Inside a connection every message carries a sequence number, and each number is accepted once.
  A relay that replays a message cannot make the desktop run a command twice.
- By default Helmdeck runs a relay on your local network. If you configure a public relay, put
  it behind HTTPS/WSS.
