# Quill: rules for every AI tool

Quill is a single-file PDF app (`index.html`) for Mac and Android browsers. The owner is not a developer.

## Who does what
| Owner | Domain |
| --- | --- |
| v0 | Screen designs for the revamp, on its own branch only. No PDF logic, no publishing |
| Claude | All code changes, merging, GitHub, Vercel, final decisions on fixes |
| Grok | Finding problems: edge-case tests, code review, likely bugs. Reports only |
| Owner | Testing on real Mac and Android, approving what goes live |

## Rules
1. Only Claude merges. Grok reads only. v0 never changes `main` or `polish`.
2. Only the owner approves changes to `main` (the live app).
3. Do not remove working features.
4. Do not open all of `index.html`: it is 15 MB of bundled code. For the new look and effects, read `review/polish-layer.html`.
5. `review/polish-layer.html` is a copy for review. It is live only after the `polish` branch is merged.

## How Grok reports
One entry per problem, at most 5, most serious first:
Severity | Mac or Android | Steps | Expected | What may go wrong | Confirmed or guess
