# Backend, Edge & Cloud Infrastructure Security Guide

Project ID: `gen-lang-client-0427491063`

## 1. Credential Rotation, Firebase Login & OAuth Key Hygiene

### Scoped Credential Inventory
| Project | Credential / Key | Purpose | Required Restrictions / Scope |
| --- | --- | --- | --- |
| `axeon3/neo` | `GEMINI_API_KEY` | Backend AI telemetry analysis & multi-agent crew (`server.ts`) | Server-side only; stored in Google Cloud Secret Manager; restricted to `Generative Language API` |
| `axeon3/neo` | `NASA_API_KEY` | Replace `DEMO_KEY` for `api.nasa.gov/neo/rest/v1/feed` | Dedicated key for NEO feed telemetry (1,000 req/hr quota) |
| `axeon3/lunar` | `GEMINI_API_KEY` | Dedicated runtime Gemini key for CLPS Lunar Landing Site Navigator | Separate from `neo`; mounted via Google Cloud Secret Manager on Cloud Run |
| `axeon3/lunar` | Firebase Web API Key (`gen-lang-client-0427491063`) | Rotated browser key after purging `firebase-applet-config.json` | HTTP referrer locked to `https://ais-pre-grzbiomzlv3dutcwf63ypg-650936582116.us-east1.run.app/*`; APIs limited strictly to `Identity Toolkit API` & `Token Service API` |

### Key & Session Enforcement
- **Purged Static Config (`firebase-applet-config.json`)**: `firebase-applet-config.json` has been purged from version control and added to `.gitignore`. Browser Firebase Auth (`src/firebase.ts`) loads the rotated public configuration via `VITE_FIREBASE_*` build variables or `/api/auth/firebase-config` injected at Cloud Run runtime (`FIREBASE_API_KEY`).
- **Least-Privilege Firebase Login**: Google sign-in (`signInWithFirebaseGoogle`) requests zero Google Drive or Gmail scopes—authenticating strictly against `Identity Toolkit API` and `Token Service API` to sync owner-scoped selenodetic waypoints in Firestore (`security_spec.md`).
- **No Static Service Account Keys**: Never place `serviceAccountKey.json` files in this repository. Use **Application Default Credentials (ADC)** on Cloud Run and **Workload Identity Federation (WIF)** in CI/CD pipelines.

---

## 2. Cloudflare Edge Real-IP Restoration (`CF-Connecting-IP`)

To prevent direct-to-origin header spoofing while ensuring per-visitor rate limiting and ARTEX banning never bucket or block shared Cloudflare PoP addresses:

1. **Express Backend (`server.ts` — `resolveRealClientIp`)**:
   - Uses Node `net.BlockList` populated with Cloudflare's 15 IPv4 and 7 IPv6 CIDRs (`CLOUDFLARE_IPV4_CIDRS` / `CLOUDFLARE_IPV6_CIDRS`, extensible via `CLOUDFLARE_EXTRA_CIDRS`) plus internal proxy ranges (`loopback`, `linklocal`, `uniquelocal` for Cloud Run / local reverse proxies).
   - Walks proxy hops recursively right-to-left (`real_ip_recursive on` semantics) and **only** trusts `CF-Connecting-IP` when the verified external edge peer belongs to a Cloudflare CIDR. Direct-origin requests with forged `CF-Connecting-IP` headers ignore the spoofed header and fall back to the socket/edge peer IP.
2. **Nginx Reverse Proxy (`infra/security/nginx/cloudflare-real-ip.conf`)**:
   - Configures `real_ip_header CF-Connecting-IP;`, `real_ip_recursive on;`, and `set_real_ip_from` across all Cloudflare IPv4/IPv6 ranges (keep synced with `https://www.cloudflare.com/ips/`).
   - Validate and reload: `nginx -t && systemctl reload nginx`.

---

## 3. ARTEX Active Edge Banning (Fail2ban → Cloudflare Zone Firewall)

Offending client IPs captured in `/var/log/nginx/artex-trap.log` (or flagged by `artex_trap` structured logs in `server.ts`) are blocked at the Cloudflare edge for 24 hours (`bantime = 86400`, `maxretry = 1`):

- **Action (`infra/security/fail2ban/action.d/cloudflare-artex.conf`)**:
  - Automatically selects `"target": "ip"` for IPv4 and `"target": "ip6"` for IPv6, builds JSON payloads safely with `jq -nc`, and tags rules with `"notes": "ARTEX Trap"`.
  - `actionunban` filters by `mode=block`, `notes=ARTEX Trap`, and `configuration.value=<ip>` before issuing `DELETE` so manual operator rules are never removed.
- **Jail (`infra/security/fail2ban/jail.d/nginx-artex.local`)**:
  - Injects scoped Cloudflare Zone Firewall credentials (`Zone > Firewall Services > Edit`) at deployment time—never commit live API tokens.
  - **Validate & Reload**: Run `fail2ban-client -t` to validate syntax, restart with `systemctl restart fail2ban`, and inspect active bans with `fail2ban-client status nginx-artex`.

---

## 4. Host-Level Syscall Auditing (`auditd` — `99-artex-web-exec.rules`)

Deploy `infra/security/auditd/99-artex-web-exec.rules` to `/etc/audit/rules.d/99-artex-web-exec.rules` on Linux web hosts:

- Clears stale rules (`-D`), sets `-i` so missing optional binaries (e.g., `/usr/bin/ncat`, `/usr/bin/nmap`) cannot abort rule loading prior to immutability, sets kernel buffer `-b 8192`, and sets failure mode `-f 1`.
- Logs 64-bit and 32-bit `execve` / `execveat` syscalls by web-service UIDs (`www-data=33`, `nginx=101`, `nginx-rhel=998`) under key `artex_web_exec`.
- Watches network downloaders (`curl`, `wget` → `artex_net_tool`), C2 utilities (`nc`, `ncat`, `netcat`, `socat` → `artex_c2_tool`), recon (`nmap` → `artex_recon_tool`), shell/interpreter spawns (`artex_web_shell`), and `/etc/audit/` + `/var/log/audit/` write/attribute tampering.
- Locks the audit configuration immutable until reboot (`-e 2`). Validate and load via `augenrules --check && augenrules --load`.

---

## 5. Cloud Infrastructure Security (GCP & Post-Quantum Controls)

- **IAM Least Privilege & Dedicated SA**: Run Cloud Run with a dedicated service account (e.g., `clps-lunar-browser-sa@gen-lang-client-0427491063.iam.gserviceaccount.com`), granting only scoped roles (`roles/secretmanager.secretAccessor`, `roles/logging.logWriter`, `roles/monitoring.metricWriter`) and gating human production access behind **Privileged Access Manager (PAM)** JIT approvals.
- **Perimeter & WAF**: Enforce **VPC Service Controls (VPC-SC)** around Secret Manager / Cloud KMS / storage, **Cloud Armor** OWASP CRS + adaptive DDoS rules at the HTTPS Load Balancer, and strict upstream HTTPS allowlisting (`trek.nasa.gov`, `oderest.rsl.wustl.edu`, `ssd.jpl.nasa.gov`, `oauth2.googleapis.com`) in `server.ts`.
- **TLS 1.2/1.3, CMEK & Hybrid Post-Quantum Envelope (`firestore-pqc-stack`)**: Enforce HTTPS + HSTS (`Strict-Transport-Security`), Cloud KMS CMEK at rest, and optional hybrid post-quantum document sealing (`ML-KEM-768` + `X25519` + `AES-256-GCM` bound to `aad = doc_path` with `Ed25519` + `ML-DSA-65` conjunction request authentication via Cloud KMS).

---

## 6. Application-Layer Protections (`server.ts`)

- `x-powered-by` disabled; `trust proxy` locked to internal reverse-proxy ranges and Cloudflare IPv4/IPv6 CIDRs.
- Security response headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Permissions-Policy`, and `Strict-Transport-Security`.
- Sliding-window per-visitor-IP rate limiting on `/api/wmts` (450 req/min) and `/api/*` (150 req/min) keyed on `resolveRealClientIp(req)` returning `429 Too Many Requests` with `Retry-After`.
- Strict parameter validation (tile `z/y/x` integers, coordinate bounds, `64kb` JSON body limit, path-traversal/null-byte/`<script` ARTEX sequence rejection) and SSRF hostname allowlisting.
