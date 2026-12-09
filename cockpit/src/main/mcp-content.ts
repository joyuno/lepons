/** One item of an MCP tool result that Lepons passes to the AI: Cua screenshots are PNG, browser ones JPEG. */
export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
