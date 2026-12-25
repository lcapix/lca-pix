/** A PDF's words, page by page, read by another program than the one that wrote it. */
import { extractText, getDocumentProxy } from 'unpdf'
export async function extractPdfText(pdf: Buffer): Promise<string[]> {
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: false })
  return (text as string[]).map((t) => t.replace(/\s+/g, ' '))
}
