# Custody Evidence Integrity

Status: append-only evidence metadata foundation. Binary upload and retention remain responsibilities of a trusted private object-storage integration.

## Data contract

A custody evidence record contains:

- Mission, leg and custody challenge references.
- Authenticated releasing or receiving party.
- Evidence category.
- Opaque private storage object key.
- SHA-256 digest supplied by a trusted upload adapter after it verifies the stored object.
- Approved content type, byte size and capture timestamp.
- Actor-scoped idempotency key and server recording timestamp.

Raw image/document bytes, public URLs and free-form personal data are not stored in PostgreSQL. Object keys must be opaque and must not be public URLs or traversal paths.

## Integrity and authorization

- Only a releasing or receiving party may attach evidence to their challenge.
- The challenge must be active or confirmed, not invalidated, and the evidence leg must belong to that challenge.
- Capture time must fall within the challenge's capture window.
- Content types are allow-listed and payload size is capped at 20 MiB.
- A repeated idempotency key with identical metadata replays safely; reuse with different metadata is a conflict.
- Each first-time attachment appends a mission event in the same transaction.
- Evidence metadata is protected by database triggers against update, delete and truncate.

## Storage boundary

The command is not an upload endpoint. The API must first receive the object through an authenticated private-storage flow, verify the provider object and its SHA-256 digest, then call the evidence command with the verified object key and metadata. Never trust a client-supplied digest as proof of stored bytes.

The object store must use private access, encryption at rest, short-lived authorized retrieval, malware scanning where appropriate, retention controls and auditable access logs. These provider controls are not implemented by this repository change.

## Operational boundary

This foundation does not establish physical truth. A photo, document, signature or scan is supporting evidence, not proof by itself that custody changed hands. Dual-party confirmation remains the authoritative handover condition. Incident operators must be able to review evidence, record decisions and preserve the original evidence trail.
