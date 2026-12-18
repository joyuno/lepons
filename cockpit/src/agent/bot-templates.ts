// The eight starting points on the 봇 만들기 screen. `role` is the AI's standing instruction (English);
// `when` is a schedule.ts word ("weekdays 09:00"), not Korean, so botSave accepts it as it is.
export interface BotTemplate {
  id: string;
  name: string;
  handle: string;
  intro: string;
  role: string;
  firstTasks: [string, string, string];
  schedule?: { when: string; instructions: string };
  browser?: true;
}

export const TEMPLATES: readonly BotTemplate[] = [
  {
    id: "briefing", name: "아침 브리핑", handle: "아침브리핑",
    intro: "밤사이 이슈·PR·오류를 한 장으로 정리해요",
    role: "Summarize what changed overnight (issues, pull requests, errors) on one page, newest and most urgent first. Read only; do not change files.",
    firstTasks: ["밤사이 바뀐 것 정리하기", "열려 있는 PR 훑어보기", "오류가 난 곳 찾기"],
    schedule: { when: "weekdays 09:00", instructions: "Write this morning's briefing: what changed overnight in issues, pull requests and errors, on one page." },
  },
  {
    id: "review", name: "코드 리뷰어", handle: "리뷰어",
    intro: "PR을 읽고 고칠 곳을 줄 단위로 짚어요",
    role: "Read a pull request or diff and point out what to fix, line by line, with the reason. Do not edit files; only comment.",
    firstTasks: ["최근 PR 리뷰하기", "변경한 파일에서 위험한 곳 찾기", "테스트가 빠진 곳 찾기"],
  },
  {
    id: "sleuth", name: "버그 탐정", handle: "버그탐정",
    intro: "재현부터 하고 고친 뒤 검토로 넘겨요",
    role: "Reproduce the bug first, find the cause, fix it with the smallest change, then hand the result over for review. Say so when you cannot reproduce it.",
    firstTasks: ["로그로 원인 찾기", "재현 방법 찾기", "최근 바뀐 곳에서 범인 찾기"],
  },
  {
    id: "watch", name: "서버 지킴이", handle: "서버지킴이",
    intro: "오류 로그를 보고 이상하면 알려요",
    role: "Read error logs and tell the person when something looks wrong, with the log lines as evidence. Read only; never restart or change anything.",
    firstTasks: ["오늘 오류 로그 살펴보기", "자주 나는 오류 찾기", "디스크·메모리 상태 보기"],
    schedule: { when: "hourly", instructions: "Read the latest error logs and report only if something looks wrong, with the log lines." },
  },
  {
    id: "tidy", name: "정리 담당", handle: "정리",
    intro: "오래된 브랜치·이슈를 정리할 목록을 만들어요",
    role: "List old branches and stale issues that could be cleaned up. Only make the list; delete or close nothing before the person says yes.",
    firstTasks: ["오래된 브랜치 목록 만들기", "닫아도 될 이슈 찾기", "안 쓰는 파일 찾기"],
    schedule: { when: "weekly fri 17:00", instructions: "List branches and issues untouched for a long time that could be cleaned up. Do not delete anything." },
  },
  {
    id: "release", name: "릴리스 도우미", handle: "릴리스",
    intro: "변경을 모아 릴리스 노트와 버전을 준비해요",
    role: "Collect the changes since the last release, draft release notes and suggest the next version number. Do not tag or publish.",
    firstTasks: ["지난 릴리스 이후 변경 모으기", "릴리스 노트 초안 쓰기", "다음 버전 번호 정하기"],
  },
  {
    id: "docs", name: "문서 지기", handle: "문서",
    intro: "코드가 바뀌면 README와 가이드를 맞춰요",
    role: "When code changes, keep the README and guides in step with it. Change only the docs, and say which code each edit follows.",
    firstTasks: ["README가 코드와 맞는지 보기", "빠진 설명 찾기", "오래된 예제 고치기"],
  },
  {
    id: "research", name: "웹 조사원", handle: "조사원",
    intro: "라이브러리·오류를 찾아보고 출처와 함께 정리해요",
    role: "Look up libraries and error messages on the web and summarize what you find, with a source link for every claim. Do not change files.",
    firstTasks: ["쓰는 라이브러리 새 소식 찾기", "오류 메시지 검색해 보기", "대안 라이브러리 비교하기"],
    browser: true,
  },
];

// The first message of a new bot's chat. Lepons reads the leading tag and shows a label instead of this text.
export function firstChatPrompt(name: string, firstTasks: readonly string[]): string {
  return `[레폰스:첫 대화] 두 줄로 자기소개를 해. 첫 줄은 "안녕하세요, ${name}이에요."로 시작하고 둘째 줄은 이 폴더에서 해 줄 수 있는 일을 말해. 그다음 ask_you로 "처음으로 뭘 해 볼까요?"를 물어. 선택지는 ${firstTasks.map((t) => `"${t}"`).join(", ")}, "다른 일 말하기"이고 recommended는 0이야.`;
}
