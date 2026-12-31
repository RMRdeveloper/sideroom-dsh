---
"@rmrdeveloper/sideroom-dsh": patch
---

Ignore monorepo skills whose frontmatter name is not kebab-case or whose description is empty, logging the ignored file path, so an invalid workspace skill like `Evidence Brief` no longer makes the DeepSeek Harness skill registry reject the bundle.
