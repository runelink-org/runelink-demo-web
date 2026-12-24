import { markdownText } from "@/lib/markdown";

export function formatMessagePreview(body: string): string {
  const text = markdownText(body);
  const lineEnd = text.search(/[\r\n]/u);
  return lineEnd < 0 ? text : `${text.slice(0, lineEnd)} ...`;
}
