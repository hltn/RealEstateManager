// Tự kiểm cho check-single-versions.mjs. Chạy: node --test "scripts/ci/*.test.mjs"
// Phần 1: thuần dữ liệu (cây `npm ls` giả). Phần 2: chạy script thật trên cây node_modules giả trong thư mục tạm,
// để chứng minh cả đường `npm ls --long` lẫn mã thoát hoạt động đúng, không chỉ hàm phân tích.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { PACKAGES, collectInstances, evaluateInstances } from './check-single-versions.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-single-versions.mjs')
const PKGS = ['react']

describe('collectInstances / evaluateInstances (dữ liệu giả)', () => {
  it('một đường dẫn duy nhất, dù được nhiều gói cùng trỏ tới: OK', () => {
    const shared = { version: '19.1.0', path: '/r/node_modules/react' }
    const tree = {
      dependencies: {
        react: shared,
        a: { version: '1.0.0', path: '/r/node_modules/a', dependencies: { react: shared } },
        b: { version: '1.0.0', path: '/r/node_modules/b', dependencies: { react: { ...shared } } },
      },
    }
    const result = evaluateInstances(collectInstances(tree, PKGS))
    assert.equal(result.isOk, true)
  })

  it('hai bản CÙNG phiên bản ở hai đường dẫn khác nhau: LỆCH', () => {
    const tree = {
      dependencies: {
        react: { version: '19.1.0', path: '/r/node_modules/react' },
        a: {
          version: '1.0.0',
          path: '/r/node_modules/a',
          dependencies: { react: { version: '19.1.0', path: '/r/a/node_modules/react' } },
        },
      },
    }
    const result = evaluateInstances(collectInstances(tree, PKGS))
    assert.equal(result.isOk, false)
    assert.match(result.lines[0].text, /react có 2 bản vật lý/)
  })

  it('hai bản khác phiên bản: LỆCH', () => {
    const tree = {
      dependencies: {
        react: { version: '19.1.0', path: '/r/node_modules/react' },
        a: { version: '1.0.0', path: '/r/node_modules/a', dependencies: { react: { version: '18.3.1', path: '/r/a/node_modules/react' } } },
      },
    }
    assert.equal(evaluateInstances(collectInstances(tree, PKGS)).isOk, false)
  })

  it('gói không xuất hiện: LỆCH (0 bản)', () => {
    assert.equal(evaluateInstances(collectInstances({ dependencies: {} }, PKGS)).isOk, false)
  })

  it('thiếu trường path (quên --long): ném lỗi thay vì báo OK giả', () => {
    assert.throws(() => collectInstances({ dependencies: { react: { version: '19.1.0' } } }, PKGS), /thiếu --long/)
  })
})

describe('chạy script thật trên cây node_modules giả', () => {
  const roots = []
  after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

  const writeJson = (file, data) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(data))
  }

  // Dựng monorepo tối thiểu: gốc + workspace `ws-a` (junction trong node_modules như `npm ci` làm), cả hai cùng phụ thuộc
  // đủ các gói trong PACKAGES (script yêu cầu mỗi gói có đúng 1 bản). `nestedReact` thêm một bản react CÙNG phiên bản
  // lồng trong workspace.
  const buildFixture = ({ nestedReact }) => {
    const root = mkdtempSync(join(tmpdir(), 'single-versions-'))
    roots.push(root)
    const dependencies = Object.fromEntries(PACKAGES.map((name) => [name, '1.0.0']))
    writeJson(join(root, 'package.json'), { name: 'root', version: '1.0.0', private: true, workspaces: ['ws-a'], dependencies })
    writeJson(join(root, 'ws-a', 'package.json'), { name: 'ws-a', version: '1.0.0', dependencies })
    for (const name of PACKAGES) writeJson(join(root, 'node_modules', name, 'package.json'), { name, version: '1.0.0' })
    if (nestedReact) writeJson(join(root, 'ws-a', 'node_modules', 'react', 'package.json'), { name: 'react', version: '1.0.0' })
    symlinkSync(join(root, 'ws-a'), join(root, 'node_modules', 'ws-a'), 'junction')
    return root
  }

  const run = (cwd) => spawnSync(process.execPath, [SCRIPT], { cwd, encoding: 'utf8' })

  it('một bản hoist ở gốc: thoát 0, không báo nhầm', () => {
    const result = run(buildFixture({ nestedReact: false }))
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /OK: react@1\.0\.0/)
  })

  it('thêm bản sao cùng phiên bản lồng trong workspace: thoát 1 và nêu cả hai đường dẫn', () => {
    const result = run(buildFixture({ nestedReact: true }))
    assert.equal(result.status, 1, result.stdout + result.stderr)
    assert.match(result.stderr, /LỆCH: react có 2 bản vật lý/)
  })
})
