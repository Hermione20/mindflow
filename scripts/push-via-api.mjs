/**
 * push-via-api.mjs — 通过 GitHub REST API 同步本地文件
 *
 * 为什么需要它：某些网络环境只放行 api.github.com，
 * 而 git 的 https://github.com/... 传输会被代理拦截。
 * 本脚本用 gh api 上传 blob、建树、建提交、更新 ref，效果等同于 git push。
 *
 * 用法：
 *   npm run push
 *   node scripts/push-via-api.mjs "feat: 新增某某功能"
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.GH_REPO || 'Hermione20/mindflow';
const MESSAGE = process.argv[2] || 'chore: 同步更新';
const GH = process.env.GH_PATH || 'C:/Program Files/GitHub CLI/gh.exe';

function api(endpoint, method = 'GET', body) {
  const args = ['api', '--method', method, endpoint];
  let input;
  if (body !== undefined) {
    args.push('--input', '-');
    input = JSON.stringify(body);
  }
  const out = execFileSync(GH, args, {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  });
  return out.trim() ? JSON.parse(out) : null;
}

// 1. 读取远程 HEAD 作为父提交
let parent = null;
try {
  const ref = api(`repos/${REPO}/git/ref/heads/main`);
  parent = ref.object.sha;
} catch {
  // 空仓库：先用 Contents API 引导一个 README
  const content = fs.readFileSync(path.join(ROOT, 'README.md'));
  const result = api(`repos/${REPO}/contents/README.md`, 'PUT', {
    message: 'chore: bootstrap repository',
    content: content.toString('base64'),
    branch: 'main',
  });
  parent = result.commit.sha;
}

// 2. 上传所有 git 跟踪的文件为 blob
const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
  .trim()
  .split('\n')
  .filter(Boolean);

const tree = [];
for (const file of files) {
  const blob = api(`repos/${REPO}/git/blobs`, 'POST', {
    content: fs.readFileSync(path.join(ROOT, file)).toString('base64'),
    encoding: 'base64',
  });
  tree.push({ path: file, mode: '100644', type: 'blob', sha: blob.sha });
}

// 3. 建树 → 建提交 → 更新 main
const treeObject = api(`repos/${REPO}/git/trees`, 'POST', { tree });
const commit = api(`repos/${REPO}/git/commits`, 'POST', {
  message: MESSAGE,
  tree: treeObject.sha,
  parents: parent ? [parent] : [],
});
api(`repos/${REPO}/git/refs/heads/main`, 'PATCH', { sha: commit.sha, force: true });

console.log(`已推送 ${files.length} 个文件 → https://github.com/${REPO} (${commit.sha.slice(0, 7)})`);
