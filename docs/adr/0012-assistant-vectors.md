# 0012. Hybrid search in PostgreSQL

## Context

Church documents have a changing audience and validity window. An external vector store would need to reproduce
those permissions and keep them synchronized with every change. Some operators cannot install PostgreSQL extensions.

## Decision

Use PostgreSQL 18 with pgvector installed in public. Store half-precision vectors in nullable, variable-length
`halfvec` columns. The gateway accepts up to 4,000 dimensions and binds coordinates to the verified provider,
endpoint, model and dimensions. A query compares vectors from the same space only. Prisma treats these columns as
unsupported and parameterized SQL handles them. The regular tables and the extension are separate migrations so an
operator can provision the latter later. Test databases require the extension.

Keep official guides and Church passages in separate tables. Guides retain full-text search when the model is
unavailable. For Church sources, apply visibility, publication, revision, Church and validity predicates before exact
cosine scoring and full-text ranking. Exact scans support multiple dimensions and restrictive filters without losing
results to approximate index post-filtering. Use priority only to break ties. Exclude retrieved answers from model
history and summaries. Check the source versions again at delivery, including deferred private group replies.

## Consequences

Search time grows with permitted content. Measure before adding dimension-specific approximate indexes. Indexing
uses the gateway's local-only and budget checks. Each successful request is checkpointed independently. A crash
between provider success and database commit can still incur a repeat charge. Keep the extension installed during
upgrades and backups. See the README for recovery.
