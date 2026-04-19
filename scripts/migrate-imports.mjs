import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const srcRoot = path.join(__dirname, '..', 'src')

/** @param {string} dir @param {string[]} out */
function collectTs(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) collectTs(p, out)
    else if (name.endsWith('.ts')) out.push(p)
  }
}

const files = []
collectTs(srcRoot, files)

const subs = [
  ['utils/AppError.js', 'errors/AppError.js'],
  ['utils/prismaErrors.js', 'errors/prismaErrors.js'],
  ['utils/supabaseAuthErrorMap.js', 'errors/supabaseAuthErrorMap.js'],
  ['utils/logger.js', 'config/logger.js'],
  ['utils/response.js', 'helpers/response.js'],
  ['utils/pagination.js', 'helpers/pagination.js'],
  ['utils/sanitize.js', 'helpers/sanitize.js'],
  ['utils/functional.js', 'helpers/functional.js'],
  ['utils/cache.js', 'helpers/cache.js'],
  ['utils/healthCheck.js', 'helpers/healthCheck.js'],
  ['utils/cookies.js', 'helpers/cookies.js'],
  ['utils/frontendOrigin.js', 'helpers/frontendOrigin.js'],
  ['utils/clientDevice.js', 'helpers/clientDevice.js'],
  ['utils/requestLogFields.js', 'helpers/requestLogFields.js'],
  ['utils/storage.js', 'services/storage/storage.service.js'],
  ['utils/queue.js', 'services/queue/jobQueue.service.js'],
  ['utils/emails/', 'services/email/'],
]

for (const f of files) {
  let c = fs.readFileSync(f, 'utf8')
  let next = c
  for (const [from, to] of subs) {
    next = next.split(from).join(to)
  }
  if (next !== c) fs.writeFileSync(f, next)
}
console.log(`Patched ${files.length} files (where imports matched).`)
