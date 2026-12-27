# Bundled fonts

Both are under the SIL Open Font License 1.1, which allows bundling them inside
a commercial application as long as the licence travels with them.

| File | Family | Source |
|------|--------|--------|
| `figtree-latin.woff2`, `figtree-latin-ext.woff2` | Figtree (variable, 400–800) — the whole UI | <https://fonts.google.com/specimen/Figtree> |
| `jetbrains-mono-latin.woff2` | JetBrains Mono (variable, 400–500) — activity log and the client-warning detail | <https://fonts.google.com/specimen/JetBrains+Mono> |

Licence text: <https://openfontlicense.org>. Only the latin subsets are shipped;
latin-ext is there because Discord display names carry accents, and without it a
name falls back mid-word to a different face.

Self-hosted on purpose: the renderer's CSP allows no third-party origins, and
the app has to look the same with no network at all.
