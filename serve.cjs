/**
 * Block Drift — 零依赖静态服务器
 *
 * 为什么需要它：
 *   ES Module 不能从 file:// 加载（origin 为 null，浏览器 CORS 会拦截
 *   <script type="module" src="...">），所以双击 index.html 会失败。
 *   必须通过 http:// 打开。本脚本只用 Node 内置模块，不需要 npm install。
 *
 * 用法：
 *   node serve.cjs            → 启动在 http://127.0.0.1:5173/
 *   或直接双击 start.bat（Windows）
 * 按 Ctrl+C 停止。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 5173;
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  // 去掉 query / hash，解码后解析成绝对路径
  let pathname;
  try {
    pathname = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  } catch {
    res.writeHead(400).end('Bad Request');
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.resolve(ROOT, '.' + pathname);

  // 防目录穿越：解析后的路径必须仍在项目目录内
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + pathname);
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用。可以换端口启动： set PORT=5174 && node serve.cjs`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}/`;
  console.log('Block Drift 已启动：' + url);
  console.log('请在浏览器打开上面的地址；按 Ctrl+C 停止服务器');
});
