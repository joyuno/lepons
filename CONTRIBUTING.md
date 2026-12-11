# Contributing to Lepons / 기여하기

**English summary.** Lepons is an Electron desktop app (`cockpit/`) plus an Expo phone app (`mobile/`). To work on the
desktop app: Node.js 22+ (24 recommended), `cd cockpit && npm install && npm start`. Check your change with
`npm run typecheck` and run tests one file at a time with `node --test <file>`. Open pull requests against this public
repository (`joyuno/lepons`). Accepted PRs are merged here with your authorship kept, ported into the maintainer's
development repository with the same author, and shipped in the next release. Contributions are licensed under the
MIT License (inbound = outbound). Start with [ARCHITECTURE.md](ARCHITECTURE.md). Security issues: see
[SECURITY.md](SECURITY.md). Korean is the main language of the UI copy and this guide; issues and PRs in English are fine.

---

## 소스에서 빌드하고 실행하기

요구사항: Node.js 22 이상(개발은 24), Windows·macOS·Linux 데스크톱(Electron GUI 앱이라 헤드리스 서버에서는 못 띄웁니다).

```sh
cd cockpit
npm install
npm start        # build.mjs로 dist/를 만들고 Electron을 띄웁니다
```

| 명령 | 동작 |
|---|---|
| `npm run build` | 앱은 띄우지 않고 `dist/`만 만듭니다 |
| `npm run typecheck` | `tsc --noEmit` (PC 앱과 폰 웹 페이지용 `tsconfig.phone.json` 둘 다) |
| `npm test` | `src/**/*.test.ts` 전체 |

원격 PC 기능을 시험하려면 이 컴퓨터에 SSH 키와 `~/.ssh/config`가 필요합니다. 화면만 고친다면 로컬 폴더만으로 충분합니다.
세션 화면에는 AI 도구(Claude Code, Codex 등)가 실제로 설치·로그인돼 있어야 의미 있는 시험을 할 수 있습니다.

폰 앱(`mobile/`)은 Expo(React Native)입니다. `cd mobile && npm install && npm start`로 개발 서버를 띄우고, `npm run typecheck`와
`npm test`로 확인합니다. 스토어용 빌드는 메인테이너가 하므로 PR에는 필요 없습니다. 폰 쪽 테스트는 `cockpit/`의 소스를
가져다 쓰므로, 그것을 돌리려면 `cockpit/`에서도 `npm ci --ignore-scripts`가 필요합니다(`.github/workflows/checks.yml` 참고).

## 테스트하기

- 테스트는 Node 내장 러너입니다. 프레임워크를 더 넣지 않습니다. 고친 파일 옆의 `*.test.ts` 하나만 돌리는 것이 가장 빠릅니다.

  ```sh
  cd cockpit
  node --test src/renderer/chat-view.test.ts
  ```

- 제출 전에 `npm run typecheck`는 반드시 통과해야 합니다. 전체 `npm test`는 CI(`checks.yml`)가 PR마다 돌립니다.
- 동작을 바꾸면 그 파일의 테스트를 같이 고치거나 더합니다. 순수 함수로 빼 두면 테스트하기 쉽습니다(예: `chat-view.ts`의 `chatRows`, `typeLine`).

## 코드 규칙

- **PC 앱 화면은 바닐라 TypeScript + CSS**입니다. 프레임워크(React 등)를 넣지 않고, 새 의존성은 꼭 필요할 때만 더하며 이유를 PR에 적습니다.
- 파일은 `.ts` 확장자를 붙여 import하고(`allowImportingTsExtensions`), 타입 전용 가져오기는 `import type`을 씁니다. 빌드 없이 타입만 지우는 문법(`erasableSyntaxOnly`)이라 `enum`·`namespace`는 쓰지 않습니다.
- 주석은 **영어로 짧게, "왜"만** 적습니다. 코드를 읽으면 아는 "무엇"은 적지 않습니다. 한계가 있는 단순화는 `ponytail:` 주석으로 한계를 남깁니다.
- 이미 있는 부품을 먼저 찾아 씁니다(대화상자, 버튼 클래스, 아이콘 `lucideIcon()`, 마크다운 `renderMarkdown` 등). 같은 일을 하는 새 헬퍼를 만들지 않습니다.
- **화면에 보이는 모든 글은 `cockpit/src/i18n/i18n.ts`의 한국어(`ko`)·영어(`en`)·중국어(`zh`) 사전에 함께** 넣습니다. 한 언어만 빠지면 `i18n.test.ts`가 잡습니다. 글자를 코드에 박지 않습니다.
- **한국어 문구는 일상어로** 씁니다. 순화어보다 흔한 말(예: "다운로드")을 고르고, 버튼·메뉴 라벨까지 같은 기준으로 봅니다.
- 다크·라이트 테마를 모두 지원하고, 키보드로 쓸 수 있어야 하며, 아이콘만 있는 버튼에는 `aria-label`/`title`을 붙입니다.
- 한 PR에는 한 가지 문제만 담습니다. 무관한 정리나 서식 변경은 따로 보냅니다.
- 커밋 메시지는 `fix(chat): …`, `feat(git): …`, `docs: …`처럼 영어 conventional 형식을 씁니다.

## PR은 이렇게 흘러갑니다

1. 이 공개 저장소(`joyuno/lepons`)를 포크해서 브랜치를 만들고, 같은 저장소의 `main`으로 PR을 보냅니다. PR 템플릿을 채워 주세요.
2. 메인테이너가 **이 공개 저장소에서** 리뷰하고 머지합니다. 커밋의 작성자(author)는 그대로 남습니다.
3. 머지된 변경은 메인테이너의 개발 저장소에 **같은 작성자의 패치로 옮겨집니다**.
4. 다음 릴리스의 스냅샷에 그 변경이 들어가서 이 저장소와 릴리스로 돌아옵니다. 그래서 어느 것도 사라지지 않습니다.

개발은 비공개 저장소에서 하고, 이 공개 저장소는 자주 최신으로 맞춰 둡니다. 기여자가 늘 신선한 코드에서 작업할 수 있게 하려는 것입니다.
큰 변경은 먼저 이슈로 방향을 물어봐 주세요. 이미 비공개 쪽에서 진행 중인 작업과 겹칠 수 있습니다.

## 라이선스

이 프로젝트는 MIT 라이선스입니다. PR을 보내면 당신의 기여도 같은 MIT 라이선스로 배포되는 데 동의한 것으로 봅니다(inbound = outbound).
번들된 글꼴은 MIT가 아니라 각자의 라이선스를 따릅니다(`cockpit/THIRD_PARTY_NOTICES.md`).
