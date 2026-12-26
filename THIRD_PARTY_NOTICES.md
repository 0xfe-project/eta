# Third-party notices

eta's own code is under the [MIT License](LICENSE). The components below are not: each stays under
its own license, and the MIT License does not change or replace those terms.

A compiled host also carries the full list of npm packages in its build, with their license texts. A
running host serves it at `/THIRD_PARTY_NOTICES.md`; `apps/eta/scripts/notices.ts` writes it.

## Eta Sans (font)

Three faces of one family, the default interface and monospace face of the client
(`apps/client/src/components/fonts/`): `apps/client/assets/AKRDWGSCNFM-Light.woff2` (weight 300),
`apps/client/assets/AKRDWGSCNFM-Regular.woff2` (400) and `apps/client/assets/AKRDWGSCNFM-Bold.woff2` (700).
They are the WOFF2 files of the
[AKR DWG SC NFM 1.1.0 release](https://github.com/AkaraChen/font/releases/tag/v1.1.0), unchanged, and are in
the client builds (web, desktop, phone) and in every compiled host. `AKRDWGSCNFM-Regular-Common.woff2` and
`AKRDWGSCNFM-Bold-Common.woff2`, next to them, are the Regular and Bold files with fewer characters (the web
app's first screen; `apps/client/scripts/subset-fonts.ts` cuts them with fontTools and lists the characters
kept in `AKRDWGSCNFM-Common.txt`), otherwise unchanged. They are **not** covered by eta's MIT
License. The release's own notes and the texts of both sources are next to them in `apps/client/assets/`
(`AKRDWGSCNFM-README.txt`, `AKRDWGSCNFM-OFL-CascadiaCode.txt`, `AKRDWGSCNFM-Alibaba-PuHuiTi.txt`); they cover
all three faces and the two cuts.

Each file is a merge of two fonts, named "AKR DWG SC NFM" inside it (the CJK of Light, Regular and Bold
comes from PuHuiTi Light, Regular and SemiBold):

| Source                                                                                                                                                      | Copyright                                                    | License                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| CaskaydiaCove Nerd Font Mono: [Cascadia Code](https://github.com/microsoft/cascadia-code), patched by [Nerd Fonts](https://github.com/ryanoasis/nerd-fonts) | Microsoft Corporation; the icon sets belong to their authors | [SIL Open Font License 1.1](https://openfontlicense.org); Nerd Fonts' icon sets have their own licenses |
| [Alibaba PuHuiTi 3.0](https://fonts.alibabagroup.com)                                                                                                       | Alibaba Group                                                | Alibaba's own terms for the font, not an open source license                                            |

The license text inside each file came along with the merge and does not describe it. The merged files
are not a release of either source. If you redistribute them, check both sets of terms first.

## Inter (font)

`apps/client/assets/InterVariable.woff2`, the client's fallback interface face after Eta Sans:
[Inter](https://github.com/rsms/inter), © The Inter Project Authors, under the SIL Open Font License 1.1
(`apps/client/assets/Inter-OFL.txt`).

## Plus Jakarta Sans (font)

`apps/client/assets/PlusJakartaSans-Variable.woff2`, the default Latin variable interface face (`wght`
200–800) for Next UI (Colorful mode):
[Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) v2.7.1, Copyright 2020 The Plus Jakarta Sans
Project Authors, under the SIL Open Font License 1.1 (`apps/client/assets/PlusJakartaSans-OFL.txt`).

## MiSans VF (font)

`apps/client/assets/MiSansVF-Common.woff2`, the default CJK common-character variable face (`wght` 150–700)
for Next UI (Colorful mode), cut from Xiaomi's [MiSans](https://hyperos.mi.com/font/zh/) (`MiSansVF.ttf`
Version 4.009) using `apps/client/scripts/subset-fonts.ts` with character manifest
`apps/client/assets/MiSansVF-Common.txt` (GB2312 Level 1, app i18n/source ideographs, Latin, and punctuation).
It is **not** covered by eta's MIT License and is governed by Xiaomi Corporation's _MiSans Fonts Intellectual
Property License Agreement_ (`apps/client/assets/MiSans-License.txt`).

## Commit Mono (font)

`apps/client/assets/CommitMono-Variable.woff2`, the default variable monospace face (`wght` 200–700) for
Next UI (Colorful mode):
[Commit Mono](https://github.com/eigilnikolajsen/commit-mono) v1.143, Copyright (c) 2023 Eigil Nikolajsen,
under the SIL Open Font License 1.1 with no Reserved Font Name (`apps/client/assets/CommitMono-OFL.txt`).
Derived from `CommitMonoV143-VF.ttf` with `ital=0` pinned, default `wght=400`, and family metadata
normalized to `"Commit Mono"`.

## Lobe Icons (runtime marks)

`apps/client/src/pages/settings/runtimes/logos.ts` holds the one-colour marks of the agent runtimes
(Claude Code, Codex, OpenCode, Pi, Gemini CLI and other external agents) from
[Lobe Icons](https://github.com/lobehub/lobe-icons) (`@lobehub/icons-static-svg` 1.104.0). They are in
the client builds (web, desktop, phone).

- Copyright (c) 2023 LobeHub, under the MIT License, not under eta's MIT License.
- The marks themselves are the trademarks of their owners.

## grokbot-field-notes (agent templates)

The client's agent templates (`apps/client/src/pages/templates/catalog.ts`) are the role cards of
[unicodef1wn/grokbot-field-notes](https://github.com/unicodef1wn/grokbot-field-notes) (`roster/`,
commit `02780c04ef5f412b28573bce6f82afd15d195d1f`): each card's name, category, summary,
the lists of what it owns, leaves alone and needs approval for, and its role description, with the
hand-wrapped lines joined. `apps/client/scripts/agent-templates.ts` writes the file from them.

Copyright (c) 2026 unicodef1wn, under the MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## pi-tui (terminal interface)

[pi-tui](https://github.com/earendil-works/pi) (`@earendil-works/pi-tui`) draws the terminal
interface. It is in every compiled `eta`.

Copyright (c) 2026 Earendil Inc., under the MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Programs in a compiled host

`eta-host`, `eta-daemon` and the desktop app are compiled with Bun, and `eta-host` embeds the programs
below.

| Program                                                     | License           | Where it is                                                                               |
| ----------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------- |
| [Bun](https://github.com/oven-sh/bun)                       | MIT               | The runtime of every compiled file. Statically links JavaScriptCore and WebKit, see below |
| [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) | MIT               | Embedded in `eta-host`, run as a child process (`@cpajs/*`)                               |
| [SearXNG](https://github.com/searxng/searxng)               | AGPL-3.0-or-later | Embedded in `eta-host`, run as a child process (`@searxng-js/*`), see below               |

### JavaScriptCore and WebKit

Bun statically links JavaScriptCore and WebKit, which are under the LGPL 2. The source Bun builds them
from, and how to relink, are at [oven-sh/WebKit](https://github.com/oven-sh/WebKit) and in
[Bun's license notes](https://bun.com/docs/project/license).

### SearXNG

SearXNG, with CPython and the Python packages it needs, is compiled with Nuitka into one executable
published as `@searxng-js/<platform>`. It runs as a separate program: eta starts it on first search
and talks to it over HTTP on loopback. The AGPL covers that program, and eta's MIT License covers eta's
own code.

Corresponding source: [searxng/searxng](https://github.com/searxng/searxng) and the build scripts in
[AkaraChen/searxng](https://github.com/AkaraChen/searxng). The exact commits are in the package's
`THIRD-PARTY-NOTICES.md`, which is reproduced in the list a compiled host serves. `--searxng-url`
points eta at a SearXNG of your own instead.

## Adapted code

### pi-mcp-adapter and opencode (MCP)

`packages/eta-mcp` includes code adapted from
[pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter) and
[opencode](https://github.com/anomalyco/opencode), both MIT. The notice is in
`packages/eta-mcp/NOTICE`.

### t3code (Tailscale Serve and direct endpoint discovery)

`apps/eta/src/machines/tailscale.ts` and `apps/eta/src/machines/direct-endpoints.ts`
include Tailscale Serve route/holder inspection, stderr diagnostic classification,
HTTPS endpoint probing, and direct LAN/tailnet endpoint discovery adapted from
[pingdotgg/t3code](https://github.com/pingdotgg/t3code)
(`packages/tailscale/src/tailscale.ts`, `apps/server/src/cli/pair.ts`,
`apps/server/src/environment/DirectEndpoints.ts`, `apps/server/src/startupAccess.ts`,
`packages/shared/src/hostClassification.ts`). Their tests, `apps/eta/test/tailscale.test.ts` and
`apps/eta/test/direct-endpoints.test.ts`, adapt fixtures and helpers from the matching upstream tests
(`packages/tailscale/src/tailscale.test.ts`, `apps/server/src/environment/DirectEndpoints.test.ts`).

Copyright (c) 2026 T3 Tools Inc., under the MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute,
> sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
> NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
> OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### TOBEREFR

`packages/TOBEREFR` is not part of any build. It keeps its own notices:

- `packages/TOBEREFR/eta-plugin-akhook/presets/omp/LICENSE`: MIT.
