/**
 * What a zip is, from the list at its end, without opening anything in it. A workbook and a document are zips too and are
 * read as they always were; any other zip is not opened here: the person unzips it and drops what is inside. A zip cut
 * short has no list, and is refused before the workbook reader sees it (that reader never returns from one).
 */
const OFFICE = /^(\[Content_Types\]\.xml|mimetype|content\.xml|_rels\/|xl\/|word\/|ppt\/|docProps\/|META-INF\/|Index(\/|\.zip)|Metadata\/)/i

export function zipSaid(buf: Buffer, name: string): string | null {
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) return null
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) return `${name} is a zip file cut short, so nothing in it can be read. Nothing was kept. Get the whole file and drop it again.`
  const names: string[] = []
  let at = buf.readUInt32LE(end + 16)
  for (let n = Math.min(buf.readUInt16LE(end + 10), 5000); n > 0 && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; n--) {
    const long = buf.readUInt16LE(at + 28)
    names.push(buf.toString('utf8', at + 46, Math.min(buf.length, at + 46 + long)))
    at += 46 + long + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  if (!names.length || names.some((x) => OFFICE.test(x))) return null
  const part = names.some((x) => /\.(step|stp|p21)$/i.test(x))
  return `${name} is a zip file, and a zip is not opened here. Nothing was kept. Unzip it and drop ${part ? 'the 3D file (.step or .stp) inside' : 'the files inside'}.`
}
