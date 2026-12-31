# Changelog

## [0.3.0](https://github.com/jubin-techwiz/runvey/compare/v0.2.0...v0.3.0) (2026-12-31)


### Features

* **apis:** start POST and PUT requests with an example body ([3e8d484](https://github.com/jubin-techwiz/runvey/commit/3e8d484c1e708ec440475cfe326a5ce72e401f34))
* **apis:** start POST and PUT requests with an example body ([a9a839f](https://github.com/jubin-techwiz/runvey/commit/a9a839f06beda937bb25b397ae5740bc7a471ada))
* M3b workflow canvas, history, resume and file uploads ([f421549](https://github.com/jubin-techwiz/runvey/commit/f4215495e2d304c7aed3eecfe9d316549ceda45b))
* **server:** keep an encrypted snapshot to resume a failed workflow run ([a99cef2](https://github.com/jubin-techwiz/runvey/commit/a99cef2e52b4b89fa290693e941f39194ae9e4f2))
* **server:** re-run a failed workflow from its failed step ([dc7d4e3](https://github.com/jubin-techwiz/runvey/commit/dc7d4e32d7fb18bf4293d6846f4379b8bb89d0d2))
* **server:** save a recording's passwords to an environment as secrets ([215f4a0](https://github.com/jubin-techwiz/runvey/commit/215f4a0b846bb0d0df9e1f97535f96f67ada668f))
* **server:** send files in API requests as multipart form data ([df2c7b0](https://github.com/jubin-techwiz/runvey/commit/df2c7b09a7799a37c40715aec84fb1787c461d51))
* **server:** workflow version history with compare and restore ([78fd549](https://github.com/jubin-techwiz/runvey/commit/78fd549a5a70c148d9b79d287347a15a663b9ae8))
* **web:** edit a workflow on the canvas ([2bb5eaa](https://github.com/jubin-techwiz/runvey/commit/2bb5eaad6d37dedad326b5ccbfffa348a62541f7))
* **web:** keep a recording's passwords working when it is saved ([38ce9bf](https://github.com/jubin-techwiz/runvey/commit/38ce9bfea21e21dd6f70dd9205e19d496f1a36f6))
* **web:** re-run a failed workflow from its failed step ([2be9674](https://github.com/jubin-techwiz/runvey/commit/2be967451c64553c7764dc5faf72858c5642ad64))
* **web:** send form fields and files from the request editor ([817da63](https://github.com/jubin-techwiz/runvey/commit/817da6389168903ea763d25bf53155fafbbbaa84))
* **web:** workflow history, compare, restore and Changed elsewhere ([01e8707](https://github.com/jubin-techwiz/runvey/commit/01e870792662377df815bb771d766f46f948bd84))


### Bug Fixes

* **browser:** clean failure messages and name the selector a fallback ladder missed ([5c6b03b](https://github.com/jubin-techwiz/runvey/commit/5c6b03bd95350d68b01b03cd40f08ffbc8fa3ee2))
* **browser:** fail the action whose variable is missing or whose secret was withheld ([e64fd65](https://github.com/jubin-techwiz/runvey/commit/e64fd656d2c57eec19c865168e611c801ee542f7))
* final-review fixes for canvas order, cURL forms, resume and History ([ef99354](https://github.com/jubin-techwiz/runvey/commit/ef993548707db9d94757a79421da0c9d774db6b0))
* say which environment a run uses and why ([edc5e70](https://github.com/jubin-techwiz/runvey/commit/edc5e708439c2f618abe39de9bea4e102ac45554))
* **server:** narrow the upload body with a check CodeQL recognises ([91ef362](https://github.com/jubin-techwiz/runvey/commit/91ef3621ddc39ca48d83c91a73b83634c0aa1761))
* **server:** refuse an upload whose name or type isn't a single string ([a56efe2](https://github.com/jubin-techwiz/runvey/commit/a56efe2c2650701fc7b1a15c5edda413000c6e06))
* **web:** keep the step inspector's fields inside its column ([9bae476](https://github.com/jubin-techwiz/runvey/commit/9bae476573d6a6e87c048a6dfdfd37aaf07ba56f))

## [0.2.0](https://github.com/jubin-techwiz/runvey/compare/v0.1.0...v0.2.0) (2026-12-30)


### Features

* **brand:** Runvey palette, logo and favicon ([c09f0fc](https://github.com/jubin-techwiz/runvey/commit/c09f0fcd972701547bd3730e6dedd80c847415b5))
* **contracts:** browser steps, results, recordings and API drafts ([9427fc9](https://github.com/jubin-techwiz/runvey/commit/9427fc98ac93aee8439051116b0700b59cdedd40))
* **contracts:** health and error schemas with generated OpenAPI ([b480ebc](https://github.com/jubin-techwiz/runvey/commit/b480ebc22cdb492dfeebbe9dfb9bf10ef23b1b0d))
* **contracts:** tests, runs and home schemas ([5095125](https://github.com/jubin-techwiz/runvey/commit/509512567bbcc5111ead12fe3f7b74ffb9b08a8c))
* **deploy:** multi-arch container image and compose file ([ad70b24](https://github.com/jubin-techwiz/runvey/commit/ad70b243fd63be6490c4b39a86594f02a4e35ad1))
* M0 foundation ([3df0d31](https://github.com/jubin-techwiz/runvey/commit/3df0d318385b6b185f91f31ccddbbe0cff81e49b))
* M0 foundation ([#1](https://github.com/jubin-techwiz/runvey/issues/1)) ([3df0d31](https://github.com/jubin-techwiz/runvey/commit/3df0d318385b6b185f91f31ccddbbe0cff81e49b))
* M1 data and access ([364993f](https://github.com/jubin-techwiz/runvey/commit/364993fdb13c3284a783dd7ea2b3b306f010dac7))
* M2 tests and runs ([618b00a](https://github.com/jubin-techwiz/runvey/commit/618b00a81504ce98380890185672ce44020fef2e))
* M3a browser steps, recorder and live views ([e0a358d](https://github.com/jubin-techwiz/runvey/commit/e0a358d1ff0f443597bfea9240f3d20b4f864a87))
* **server:** accounts, sessions, setup and sign-in ([64c9b07](https://github.com/jubin-techwiz/runvey/commit/64c9b07191944cf23cd7fa81e1fa88de5d3981aa))
* **server:** API catalog and re-import review ([89fb3f6](https://github.com/jubin-techwiz/runvey/commit/89fb3f62dd19365ba3ca2f352148bf1699fa8195))
* **server:** API workflow drafts from a browser flow ([d89545b](https://github.com/jubin-techwiz/runvey/commit/d89545bb4f65100bb47b849fd374695af24ef54f))
* **server:** assertions, JSONPath and extracts ([0dfddc6](https://github.com/jubin-techwiz/runvey/commit/0dfddc6f8463fc2854b3240c3445834a6d842ae7))
* **server:** authenticated live views over WebSocket ([543c819](https://github.com/jubin-techwiz/runvey/commit/543c81930c89b6af1748448b45f568ee1e088e9a))
* **server:** browser actions with fallback selectors, settle and pacing ([f28b428](https://github.com/jubin-techwiz/runvey/commit/f28b42882e77356102bdd9c7a112184750af6530))
* **server:** browser recorder with selector engine and interactive live view ([b967a11](https://github.com/jubin-techwiz/runvey/commit/b967a116575f760d5e65d86f01ad9a7ddf4bdc14))
* **server:** browser steps with per-host secrets, extracts and masked capture ([eeee17c](https://github.com/jubin-techwiz/runvey/commit/eeee17c900fc8fa8a8f111b0a4807ea7db2f3657))
* **server:** encrypted environments and the selected environment ([daf614f](https://github.com/jubin-techwiz/runvey/commit/daf614ffe706d9d9a803134492d5e57b6e4bb8e2))
* **server:** encryption keyring, credential codec, secret masking and interpolation ([3d03a39](https://github.com/jubin-techwiz/runvey/commit/3d03a39afec22ebd0f608759b3acfa4bcf2a9c76))
* **server:** Express 5 app with health, OpenAPI, security headers and SPA serving ([062a1a0](https://github.com/jubin-techwiz/runvey/commit/062a1a0a5ace9902a0c9cc1c806851db8cc1cdde))
* **server:** import OpenAPI and Postman definitions safely ([b47f5c1](https://github.com/jubin-techwiz/runvey/commit/b47f5c1c6b1cd6a770263c47a738ea47ec7661fb))
* **server:** live run progress over SSE with replay ([ce81d31](https://github.com/jubin-techwiz/runvey/commit/ce81d31f4da9877a76ed50e4db769c7e591e4617))
* **server:** network guard, egress proxy, regex safety and script sandbox ([6bc199d](https://github.com/jubin-techwiz/runvey/commit/6bc199df80f1737f50cdfea0990f5923eaaa6fd0))
* **server:** poll until on API steps ([2b169a2](https://github.com/jubin-techwiz/runvey/commit/2b169a2b23dc3539c7e53a57b3f97fec86203a80))
* **server:** Postgres data layer with migrations and readiness ([a36daa4](https://github.com/jubin-techwiz/runvey/commit/a36daa426fa3843d43884ff4f0b9d9dfc3a5ec1e))
* **server:** recording review with rule-based proposals ([2f81c51](https://github.com/jubin-techwiz/runvey/commit/2f81c5170e52fbfa2cfb3e775f1484ead720eb53))
* **server:** request context, fail-closed workspace repositories and blob store ([bcc989e](https://github.com/jubin-techwiz/runvey/commit/bcc989ea2d9ae72811d64f14e047c6860b7a6155))
* **server:** run screenshots in the blob store ([0963439](https://github.com/jubin-techwiz/runvey/commit/0963439b86445fce8acac0f073973b28734bb1fa))
* **server:** runs list and the Home summary ([b03f031](https://github.com/jubin-techwiz/runvey/commit/b03f031a3a12d1bc5e0668df0edee5bc8ca7812b))
* **server:** runs with queueing, masking, cancel and recovery ([be48a84](https://github.com/jubin-techwiz/runvey/commit/be48a849efc3e7158f2327a6e7e8dbb3f3081a01))
* **server:** sandboxed Chromium with egress proxy and per-run contexts ([8390107](https://github.com/jubin-techwiz/runvey/commit/83901078c5a3a896bee67df8a7e5fabfe5334338))
* **server:** step registry and the sequence executor ([2deace8](https://github.com/jubin-techwiz/runvey/commit/2deace80d979fe346198ab60231bcba89a3b9f86))
* **server:** tables and repositories for tests and runs ([b000b84](https://github.com/jubin-techwiz/runvey/commit/b000b84ae088ddf69fda31e85dc2c4b6d6b257e8))
* **server:** test cases, workflows and suites ([dc6d7ac](https://github.com/jubin-techwiz/runvey/commit/dc6d7ac785d7bd5ce89804fcadd853e1b4ed2b5e))
* **server:** try an endpoint against an environment ([94eccbe](https://github.com/jubin-techwiz/runvey/commit/94eccbe4814fc8647404da094bca780e5a0d908e))
* **server:** workspaces, members and the route permission table ([ed4d305](https://github.com/jubin-techwiz/runvey/commit/ed4d3051afc49c3e6cc23a2c4dfcec615e33b9d3))
* **web:** API workflow from a browser flow ([69c70d2](https://github.com/jubin-techwiz/runvey/commit/69c70d2da3b6d7f0144438d5282bf6f57d632871))
* **web:** APIs list, import, endpoint detail, try and change review ([5b66a45](https://github.com/jubin-techwiz/runvey/commit/5b66a45e9d3010d3c948eecca8ef14bb560e0e8a))
* **web:** app shell with five-item navigation, AI panel shell and shortcuts ([0456891](https://github.com/jubin-techwiz/runvey/commit/0456891416bcf26d696b98a1d983ea40a7ee4a90))
* **web:** browser recorder ([6c7b490](https://github.com/jubin-techwiz/runvey/commit/6c7b490cb603a58aa0c75f32606286d85550fd11))
* **web:** browser step editor ([7474004](https://github.com/jubin-techwiz/runvey/commit/74740049213cc4f2dc950a351a0eaaf318dbc613))
* **web:** browser steps in run detail, screenshots and live view ([8af1088](https://github.com/jubin-techwiz/runvey/commit/8af1088eb02bc9fa16c989c6a7c0456c1be10dfa))
* **web:** command palette for pages, tools and actions ([d1a4330](https://github.com/jubin-techwiz/runvey/commit/d1a433050bd909cee04efaf5b61ca54c31493804))
* **web:** environment switcher and environment settings ([b617e37](https://github.com/jubin-techwiz/runvey/commit/b617e37c1f10a713e1de80ef9ca927f38e7b351b))
* **web:** Home and tests using an API ([09eacc4](https://github.com/jubin-techwiz/runvey/commit/09eacc41a3548e2ab59ab2df229937d6f18df16d))
* **web:** recording review wizard ([168c185](https://github.com/jubin-techwiz/runvey/commit/168c185c20f9f3a19e77748e0faacbdac757a606))
* **web:** request editor, test case editor and run confirmation ([cb5b962](https://github.com/jubin-techwiz/runvey/commit/cb5b962bf133b402e74e3189d97198388d0a25bd))
* **web:** runs list and run detail ([edee6bf](https://github.com/jubin-techwiz/runvey/commit/edee6bff2d6b8b7f2027f5a38eb2e9a9b55fb1e6))
* **web:** sign-in, setup and invitation pages ([f714fe4](https://github.com/jubin-techwiz/runvey/commit/f714fe4f72ddf340fc20baedb4faccf34a83c101))
* **web:** tests list and new test ([9de86ff](https://github.com/jubin-techwiz/runvey/commit/9de86ffe5a8c13b66939bb4db7a7820de1bfcd8f))
* **web:** top-level routes with empty, loading, error and not-found states ([87a6177](https://github.com/jubin-techwiz/runvey/commit/87a6177598860e910edc66ab9c4a3c5974dac8a5))
* **web:** typed API client and session handling ([539a3d7](https://github.com/jubin-techwiz/runvey/commit/539a3d7ad63a865c190070056e676b9591ce1d7c))
* **web:** Vite React 19 app with Tailwind tokens, theme and contrast gate ([b7b53bf](https://github.com/jubin-techwiz/runvey/commit/b7b53bfb636560ba326fdfbf0778941f58966655))
* **web:** workflow editor with live run bar, and suites ([2d146fc](https://github.com/jubin-techwiz/runvey/commit/2d146fc0482777ee5ca08bb7753b6e9dcd68adc5))
* **web:** workspace switcher and settings for workspace, members and profile ([f5317eb](https://github.com/jubin-techwiz/runvey/commit/f5317ebed285b12b47d346b88844f2cc4054051d))


### Bug Fixes

* CodeQL findings and the dev live-view proxy ([e2efef2](https://github.com/jubin-techwiz/runvey/commit/e2efef2edd9fb6afddc022d6c3e1cf3347200400))
* final review findings for browser steps, recorder and live views ([3f098e6](https://github.com/jubin-techwiz/runvey/commit/3f098e6d2afc2be5ffafe64b94c1d736a8265ea2))
* findings from the M2 final review ([624a858](https://github.com/jubin-techwiz/runvey/commit/624a8580d87202d92e87ac09b6917b931bb3bd46))
* **image:** give the server a writable data directory by default ([3a16bfa](https://github.com/jubin-techwiz/runvey/commit/3a16bfac3d586ad3b1f1e8693b6c0f4208dc01c8))
* M2 follow-ups (run storage limit, live buffers, endpoint grouping) ([63389ef](https://github.com/jubin-techwiz/runvey/commit/63389efdeff061e289a4f4b0e569a121d4eec7a7))
* merge waiting live-view input so clicks are not kept waiting ([f0844ab](https://github.com/jubin-techwiz/runvey/commit/f0844abff49cae31fdbc7c27516d40c1e17d0213))
* **server:** a workflow made from a draft takes secrets from the environment ([2f544de](https://github.com/jubin-techwiz/runvey/commit/2f544deab7ef6d4a694becc5df982434b76b91d8))
* **server:** address CodeQL findings on input-driven keys and regexes ([7ba71fa](https://github.com/jubin-techwiz/runvey/commit/7ba71faef6bd4f608de6245bcf542e9a89beec2a))
* **server:** close the final review's security findings ([217c501](https://github.com/jubin-techwiz/runvey/commit/217c50141d10bf6085748e0207dffbeb36370be1))
* **server:** count a response wait from the click, not from before it ([aa47942](https://github.com/jubin-techwiz/runvey/commit/aa479424aa4d9906bdc61184aa0ac6d7c7f5b7c2))
* **server:** create the PGlite data directory on first start ([e1e22d4](https://github.com/jubin-techwiz/runvey/commit/e1e22d49bd15c0aac369ffafe23f0e32d69025ce))
* **server:** keep a hidden variable hidden when its secret flag is turned off ([882e7a0](https://github.com/jubin-techwiz/runvey/commit/882e7a097e5c08c0e6f417d155dc61aad43060fc))
* **server:** let the content security policy show screenshots ([f5c5580](https://github.com/jubin-techwiz/runvey/commit/f5c5580180326c75db2c8e267d0d73fbe90d8e3b))
* **server:** serve index.html from memory and fail fast without a web build ([687535a](https://github.com/jubin-techwiz/runvey/commit/687535aed3c24779885c1bcc9c6ff0a350ef8e4c))
* **server:** serve the app for /apis deep links ([f3f049a](https://github.com/jubin-techwiz/runvey/commit/f3f049aecf9e04e0abfbccbf8f3343466a64e60f))
* **server:** sturdier web serving, cache headers and log redaction ([44aebf1](https://github.com/jubin-techwiz/runvey/commit/44aebf1242a24a5f444b052240dd2c1ec27da500))
* **web:** browser step tables scroll sideways by keyboard ([618049f](https://github.com/jubin-techwiz/runvey/commit/618049f2b0d150972c212e80b418293acec1e52e))
* **web:** close the final review's findings in the app and e2e ([233e7f3](https://github.com/jubin-techwiz/runvey/commit/233e7f302418625601ee506decac9de57e36db71))
* **web:** keep the live view inside its column on long page addresses ([ba67c97](https://github.com/jubin-techwiz/runvey/commit/ba67c97c3137ac672480f9ed5932a870f83a74a0))
* **web:** restore the hash-locked theme script ([70892fd](https://github.com/jubin-techwiz/runvey/commit/70892fdbeceabb0b23fd078d8354a55df68f3e96))
* **web:** return focus after overlays close and fit the top bar on phones ([e07e447](https://github.com/jubin-techwiz/runvey/commit/e07e447b5888be7d07ba2f19da0e82dee084b5c0))

## Changelog

All notable changes to Runvey are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/). From the first release, release-please maintains this file.

## Unreleased
