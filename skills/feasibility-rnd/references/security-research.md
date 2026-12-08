# Security Research Track

Use this track when feasibility depends on security, privacy, abuse resistance, firmware, binaries, APIs, or AI safety. It is for owned systems, explicit written authorization, lab environments, and CTFs only.

## Safe sequence

1. **Scope:** record owner, authorization, target assets, dates, allowed techniques, prohibited actions, and a stop contact.
2. **Threat model:** identify assets, trust boundaries, attacker capabilities, abuse cases, and impact.
3. **Evidence plan:** preserve timestamps, versions, hashes, request/response pairs, logs, and reproduction steps. Minimize personal or secret data.
4. **Non-destructive validation:** prefer static review, dependency checks, local fixtures, mocked services, rate-limited probes, and isolated lab replicas.
5. **Findings:** separate observation from interpretation; include severity, affected scope, confidence, evidence, remediation, and retest criteria.
6. **Decision:** state whether the product can proceed, what must be fixed before launch, and which unknown requires expert review.

## Guardrails

- Never scan, exploit, bypass controls, dump credentials, persist, or exfiltrate data without explicit authorization.
- Do not install or run third-party security tooling automatically. Ask the operator to review licenses, provenance, and scope first.
- Stop immediately if a test reaches an unowned asset, real customer data, production disruption, or an unexpected privilege boundary.
- Treat reverse engineering, malware analysis, and penetration testing as specialist work requiring qualified review.

For a full authorized security-routing toolkit, users may evaluate [reverse-skill](https://github.com/zhaoxuya520/reverse-skill) separately. Do not copy its GPL/AGPL-adjacent subprojects or toolchain into this skill without license review.
