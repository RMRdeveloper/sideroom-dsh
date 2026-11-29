---
'@rmrdeveloper/sideroom-dsh': patch
---

Surface invalid project manifests instead of silently treating them as absent:

- an unparseable `composer.json` is reported instead of silently making the project look like it has no PHP check;
- an unparseable `tsconfig.json` warns once per directory, and Jev's related-source lookup keeps working without path aliases.
