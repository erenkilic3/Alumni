# Third-party notices

## Mintlify DESIGN.md analysis

`DESIGN.md` is copied from [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md) using `getdesign add mintlify`. The file is an independent analysis of publicly observable Mintlify design patterns; it is not affiliated with or endorsed by Mintlify.

The source repository's MIT license applies to this copied design document:

```text
MIT License

Copyright (c) 2026 VoltAgent

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Files served by the site

These are copied into the repository and served from the site itself, so pages make no
requests to third-party CDNs or font services.

| Component | Where | License |
|---|---|---|
| Inter typeface (variable, Latin and Latin Extended) by The Inter Project Authors | `client/public/fonts/` | SIL Open Font License 1.1 (`client/public/fonts/LICENSE-Inter.txt`) |
| Source Serif 4 typeface (variable, Latin and Latin Extended) by Adobe | `client/public/fonts/serif-*.woff2` | SIL Open Font License 1.1 (`client/public/fonts/LICENSE-SourceSerif4.txt`) |
| Leaflet 1.9.4 by Volodymyr Agafonkin and contributors | `client/public/vendor/leaflet/` | BSD 2-Clause (`client/public/vendor/leaflet/LICENSE.txt`) |
| Swagger UI (npm package `swagger-ui-dist`) by SmartBear Software | served by the API at `/api/swagger-assets/` | Apache License 2.0 |

Map images on the alumni map come from OpenStreetMap (© OpenStreetMap contributors, ODbL).
