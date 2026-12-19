import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Raycast can terminate a command before React runs the last effect cleanup.
export async function prepareCovers(root = tmpdir()) {
  const directory = join(root, 'com.memebank.raycast.covers')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  for (const name of await readdir(directory)) {
    if (/^[0-9a-f-]{36}\.(jpeg|png|webp)$/.test(name)) {
      await rm(join(directory, name), { force: true })
    }
  }
  return directory
}

// Raycast can render a thumbnail as an icon but omit the same data URL in Markdown.
export async function createCover(directory: string, source: string) {
  const prefix = /^data:image\/(jpeg|png|webp);base64,/.exec(source)
  if (!prefix) throw new Error('Format de couverture inconnu')
  const url = pathToFileURL(join(directory, randomUUID() + '.' + prefix[1]))
  const dispose = () => rm(url, { force: true })
  try {
    await writeFile(url, source.slice(prefix[0].length), {
      encoding: 'base64',
      mode: 0o600,
      flag: 'wx',
    })
    return { url, dispose }
  } catch (error) {
    await dispose()
    throw error
  }
}
