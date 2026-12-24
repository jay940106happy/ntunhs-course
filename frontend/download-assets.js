// Figma asset links expire 7 days after they were generated. Run once, then commit src/assets.
import { mkdir, writeFile } from 'node:fs/promises'

const base = 'https://www.figma.com/api/mcp/asset/'
const login = base + '44c423bb-2e0d-44f3-8daa-237b7a492fe8/'
const done = base + '1b844119-18b7-480d-9f9f-8d38aa7e3fb2/'
const files = {
  'cap.svg': login + '3bf25d76e0eabd89.svg',
  'eye.svg': login + '7b1df8bc2c557b25.svg',
  'alert.svg': login + '22717d7aabc6ecd1.svg',
  'check.svg': done + 'da46418570069843.svg',
}
await mkdir('src/assets', { recursive: true })
for (const [name, url] of Object.entries(files)) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${name}: ${res.status}`)
  await writeFile(`src/assets/${name}`, await res.text())
  console.log('saved', name)
}
