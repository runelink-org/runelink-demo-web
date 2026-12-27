import { markdownText } from "@/lib/markdown";

/** A message's text without formatting. */
export function messageText(body: string): string {
  // Messages without text nearly always have attachments, and previews don't
  // say whether they do
  return markdownText(body).trim() || "Attachment";
}

export function formatMessagePreview(body: string): string {
  const text = messageText(body);
  const lineEnd = text.search(/[\r\n]/u);
  return lineEnd < 0 ? text : `${text.slice(0, lineEnd)} ...`;
}
