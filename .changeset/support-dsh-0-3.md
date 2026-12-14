---
"@rmrdeveloper/sideroom-dsh": patch
---

Support DeepSeek Harness 0.3.x. Widen `engines.dsh` to admit 0.3 releases, register `sideroom_guidelines` through the one-argument `tools.register` API, read mutation-tool visibility from the step declarations (`toolStep`) with the 0.2 `toolSet` fallback, and recognize the `FS_NOT_FOUND` and `FS_NOT_DIRECTORY` filesystem error codes.
