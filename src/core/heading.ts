/** A doc with its first `# heading` set to `title` (added at the top when it has none). Pure: the server and the editor share it. */
export function withTitle(text: string, title: string): string {
  return /^#\s+.*$/m.test(text) ? text.replace(/^#\s+.*$/m, `# ${title}`) : `# ${title}\n\n${text}`;
}
