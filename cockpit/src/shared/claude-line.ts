/** Whether a typed line runs `claude` (also after a separator, via npx, as claude.cmd / claude.exe): the cue to look for a session. In shared/ because the renderer reads it. */
// `>`: cmd's prompt ends in it, with no space before what is typed (`C:\work>claude`).
export const mentionsClaude = (line: string): boolean => /(^|[\s;&|(>])claude(\.cmd|\.exe)?(\s|$)/i.test(line);
