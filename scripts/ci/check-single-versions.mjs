// Kiểm cây phụ thuộc (workspace gốc) chỉ có MỘT bản vật lý của các gói không được phép nhân đôi.
// Rủi ro R1/R4 của M9 (docs/07_Frontend_Mobile/03): hai bản react/react-dom gây "Invalid hook call",
// hai bản @tanstack/react-query làm QueryClientProvider không thấy client.
// "Một bản" nghĩa là MỘT ĐƯỜNG DẪN VẬT LÝ (một thư mục node_modules/<gói>), không chỉ một chuỗi phiên bản:
// hai bản sao cùng phiên bản ở hai nơi (hoist ở gốc + lồng trong workspace) vẫn là hai module instance riêng.
// Chạy từ gốc repo, sau `npm ci`:  node scripts/ci/check-single-versions.mjs
// Thoát mã 0 = mỗi gói đúng một đường dẫn và `npm ls` không báo lỗi; mã 1 = có lệch.
// Tự kiểm: node --test "scripts/ci/*.test.mjs"
import { execSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const PACKAGES = ['react', 'react-dom', '@tanstack/react-query']

const toPhysicalPath = (path) => {
  try {
    return realpathSync.native(path)
  } catch {
    return path // thư mục không còn trên đĩa (vd fixture thuần dữ liệu): dùng nguyên đường dẫn do npm báo
  }
}

// Duyệt toàn bộ cây `npm ls --all --json --long` (mọi workspace), gom { đường dẫn vật lý -> phiên bản } theo tên gói.
// `--long` bắt buộc: thiếu nó npm không in trường `path`, chỉ còn phiên bản.
export const collectInstances = (tree, packages = PACKAGES) => {
  const instances = new Map(packages.map((name) => [name, new Map()]))
  const walk = (dependencies) => {
    for (const [name, node] of Object.entries(dependencies ?? {})) {
      if (instances.has(name) && node.version) {
        if (!node.path) throw new Error(`npm ls không trả đường dẫn cho ${name}@${node.version} (thiếu --long?)`)
        instances.get(name).set(toPhysicalPath(node.path), node.version)
      }
      walk(node.dependencies)
    }
  }
  walk(tree.dependencies)
  return instances
}

// Mỗi gói phải có đúng 1 đường dẫn vật lý. Trả về { isOk, lines } để dễ kiểm thử.
export const evaluateInstances = (instances) => {
  const lines = []
  let isOk = true
  for (const [name, found] of instances) {
    if (found.size === 1) {
      const [[path, version]] = found
      lines.push({ level: 'ok', text: `OK: ${name}@${version} (${path})` })
    } else {
      isOk = false
      const detail = [...found].map(([path, version]) => `${version} tại ${path}`).join('; ') || '(không thấy)'
      lines.push({ level: 'error', text: `LỆCH: ${name} có ${found.size} bản vật lý: ${detail}` })
    }
  }
  return { isOk, lines }
}

const main = () => {
  // Lệnh là chuỗi hằng (không có đầu vào ngoài). `npm ls` thoát mã khác 0 khi có gói invalid/missing: execSync ném lỗi,
  // nên bắt lại để vẫn đọc được stdout và biết mã thoát.
  let stdout = ''
  let exitCode = 0
  try {
    stdout = execSync(`npm ls --all --json --long ${PACKAGES.join(' ')}`, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (error) {
    stdout = error.stdout ?? ''
    exitCode = error.status ?? 1
  }

  let tree
  try {
    tree = JSON.parse(stdout)
  } catch {
    console.error('Không đọc được đầu ra JSON của `npm ls`:\n', stdout)
    process.exit(1)
  }

  let isOk = exitCode === 0
  if (!isOk) console.error(`\`npm ls\` thoát mã ${exitCode} (có gói invalid/missing/extraneous).`)

  const result = evaluateInstances(collectInstances(tree))
  for (const { level, text } of result.lines) (level === 'ok' ? console.log : console.error)(text)
  process.exit(isOk && result.isOk ? 0 : 1)
}

// Chỉ chạy khi gọi trực tiếp (import từ test thì không).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
