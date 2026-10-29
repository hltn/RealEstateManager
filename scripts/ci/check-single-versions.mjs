// Kiểm cây phụ thuộc (workspace gốc) chỉ có MỘT bản của các gói không được phép nhân đôi.
// Rủi ro R1/R4 của M9 (docs/07_Frontend_Mobile/03): hai bản react/react-dom gây "Invalid hook call",
// hai bản @tanstack/react-query làm QueryClientProvider không thấy client.
// Chạy từ gốc repo, sau `npm ci`:  node scripts/ci/check-single-versions.mjs
// Thoát mã 0 = mỗi gói đúng một bản và `npm ls` không báo lỗi; mã 1 = có lệch.
import { execSync } from 'node:child_process'

const PACKAGES = ['react', 'react-dom', '@tanstack/react-query']

// Lệnh là chuỗi hằng (không có đầu vào ngoài). `npm ls` thoát mã khác 0 khi có gói invalid/missing: execSync ném lỗi,
// nên bắt lại để vẫn đọc được stdout và biết mã thoát.
let stdout = ''
let exitCode = 0
try {
  stdout = execSync(`npm ls --all --json ${PACKAGES.join(' ')}`, {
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

// Duyệt toàn bộ cây (mọi workspace), gom phiên bản theo tên gói.
const versions = new Map(PACKAGES.map((name) => [name, new Set()]))
const walk = (dependencies) => {
  for (const [name, node] of Object.entries(dependencies ?? {})) {
    if (versions.has(name) && node.version) versions.get(name).add(node.version)
    walk(node.dependencies)
  }
}
walk(tree.dependencies)

let isOk = exitCode === 0
if (!isOk) console.error(`\`npm ls\` thoát mã ${exitCode} (có gói invalid/missing/extraneous).`)

for (const [name, found] of versions) {
  const list = [...found]
  if (list.length !== 1) {
    isOk = false
    console.error(`LỆCH: ${name} có ${list.length} bản: ${list.join(', ') || '(không thấy)'}`)
  } else {
    console.log(`OK: ${name}@${list[0]}`)
  }
}

process.exit(isOk ? 0 : 1)
