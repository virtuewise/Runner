# ADR-0012: Production language and runtime boundaries

- Status: Proposed
- Date: 2026-12-08
- Owners: Runner maintainers
- Related requirements / RFCs / code: ADR-0001, ADR-0002, ADR-0005, `docs/engineering/rust.md`, `docs/ARCHITECTURE.md`

## Context

Runner needs a maintainable production stack for a mobile movement network, transactional mission orchestration, high-throughput dispatch, location-aware operations, provider integrations and future analytics. Additional languages can improve a system only when they provide a capability that the existing stack cannot deliver economically or safely.

The current architecture is a TypeScript/Expo client and Node.js service boundary, PostgreSQL as the transactional source of truth, and an experimental Rust dispatch-compute boundary. Production hosting, external provider credentials and native release signing are not yet configured. Introducing several service runtimes before those boundaries exist would increase deployment, security, observability and on-call costs without proven user benefit.

## Decision

Adopt a deliberately small, capability-led language portfolio:

1. **TypeScript — primary product and orchestration language.** Keep the Expo/React Native application, Fetch API boundary, provider adapters, application workflows and ordinary I/O-bound services in TypeScript. Preserve strict types and shared contracts across client and server.
2. **Rust — performance- and correctness-sensitive compute.** Continue the bounded dispatch-ranking and algorithmic compute work where profiling demonstrates a material benefit. Keep TypeScript/PostgreSQL authoritative for business policy, authorization, mission state and transactional decisions until parity, operational ownership and production benchmarks justify any change.
3. **SQL — data and transactional contract.** Treat PostgreSQL schema, constraints, indexes, migrations, transactions and query plans as first-class production engineering. Prefer explicit, reviewed SQL for critical read models and transactional paths.
4. **Python — optional analytical and ML workbench.** Introduce it for offline demand forecasting, simulation, data science and model evaluation when real, governed datasets and measurable use cases exist. Do not make Python a second mission API or authoritative decision runtime by default.
5. **Kotlin and Swift — native mobile extensions only.** Use Kotlin for Android-specific capabilities and Swift for iOS-specific capabilities when React Native/Expo APIs cannot meet a demonstrated requirement, such as reliable platform background execution, native location integration or device security. Keep platform-specific code behind narrow, tested bridges.
6. **Go — deferred infrastructure-service option.** Consider Go only when Runner has a separately deployed infrastructure daemon or provider gateway whose concurrency, static deployment, operational isolation or team ownership justifies another runtime. Do not introduce Go merely to duplicate existing TypeScript API or Rust compute responsibilities.
7. **Infrastructure definitions — declarative and reviewable.** Keep CI workflows and release automation in versioned YAML and shell scripts. Adopt Terraform/OpenTofu HCL only after a hosting target and infrastructure ownership are selected; do not create cloud-specific infrastructure before those decisions.

## Alternatives

- **TypeScript only:** simplest operations, but may constrain measured CPU-heavy compute and platform-native capabilities.
- **TypeScript + Rust + Go immediately:** rejected because Go would overlap with the current Node.js service boundary before an independently owned service exists.
- **Polyglot microservices across every candidate language:** rejected due to premature network boundaries, duplicated contracts, larger security surface and higher deployment/on-call burden.
- **Python as the production API runtime:** rejected as the default because the current Node.js/TypeScript boundary already exists and no Python-specific production workload has been demonstrated.
- **Elixir, Java, C++ or additional runtimes now:** deferred. Reconsider only against a concrete workload, benchmark, ownership plan and operational cost comparison.

## Consequences

- TypeScript, Rust and PostgreSQL remain the core production engineering stack.
- Language additions require an ADR or amendment, an owned workload, API/schema contracts, CI coverage, dependency and supply-chain controls, observability, deployment/rollback plans and a clear support owner.
- Cross-language boundaries should use versioned HTTP/JSON or a documented binary interface only where justified. Never duplicate mission policy across runtimes.
- Rust compute remains non-authoritative until correctness parity, performance evidence, failure handling and operational readiness are demonstrated.
- Python analytics must use governed, privacy-minimised datasets and publish recommendations with model/version provenance; mission execution remains server-authoritative.
- Native Kotlin/Swift modules must respect location consent, OS background limits, accessibility and battery budgets.

## Security, privacy and compliance

- Apply dependency pinning, vulnerability scanning, license review, secret scanning and reproducible builds to every runtime.
- Treat location, identity, custody and payment data as sensitive regardless of language.
- Native modules must not bypass consent, permission, retention or server-side authorization controls.
- ML training and evaluation must not use identifiable or sensitive data without an approved lawful purpose, retention policy and access controls.

## Operational impact

- Every production runtime must have an explicit owner, supported version policy, health/readiness behavior, structured logs, metrics, tracing, resource limits, deployment artifact, rollback procedure and incident runbook.
- Keep one primary application runtime until independent scaling or fault isolation is measurable.
- Benchmark end-to-end user impact and total operational cost, not isolated language benchmarks.
- Avoid adopting Go, Python services or additional mobile-native code until their prerequisites are met.

## Review triggers

Revisit this decision when any of the following occurs:

- Profiling shows TypeScript dispatch or compute is a material latency or cost bottleneck after algorithmic and database tuning.
- A separate high-concurrency infrastructure service needs independent scaling or fault isolation.
- Demand forecasting or optimisation has governed data, a measurable business objective and a maintained evaluation pipeline.
- Android or iOS platform requirements cannot be met reliably through supported Expo/React Native APIs.
- Production hosting, service ownership and on-call responsibilities are formally established.
