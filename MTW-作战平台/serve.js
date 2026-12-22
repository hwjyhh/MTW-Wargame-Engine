#!/usr/bin/env node
/* ============================================================
 * MTSE 本地静态服务器（零依赖）
 *   node serve.js            端口 8000
 *   node serve.js 8080       指定端口
 *   node serve.js --open     启动后自动打开浏览器
 *
 * 为什么需要它：mod 通过 fetch('mods/index.json') 加载，
 * file:// 下 fetch 会被浏览器拦截，所有 mod 都不会生效。
 * ============================================================ */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const {exec} = require('child_process');

const ROOT = __dirname;
const ARGS = process.argv.slice(2);
const OPEN = ARGS.includes('--open');
const PORT_ARG = ARGS.find(a => /^\d+$/.test(a));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.map': 'application/json; charset=utf-8'
};

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function safeJoin(root, urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0]);
  const p = path.normalize(path.join(root, clean));
  return p.startsWith(root) ? p : null;
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method Not Allowed');

  let file = safeJoin(ROOT, req.url === '/' ? '/index.html' : req.url);
  if (!file) return send(res, 403, 'Forbidden');

  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (e2, buf) => {
      if (e2) {
        console.log(`404 ${req.url}`);
        return send(res, 404, '404 Not Found: ' + req.url);
      }
      const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, {'Content-Type': type, 'Cache-Control': 'no-store'});
      if (req.method === 'HEAD') return res.end();
      res.end(buf);
    });
  });
});

function listen(port, tries) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE' && tries > 0) {
      console.log(`端口 ${port} 被占用，尝试 ${port + 1} …`);
      listen(port + 1, tries - 1);
    } else {
      console.error('启动失败：', err.message);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}/`;
    console.log('');
    console.log('  MTSE 已启动');
    console.log('  根目录: ' + ROOT);
    console.log('  地址:   ' + url);
    console.log('  关闭:   Ctrl + C');
    console.log('');
    if (OPEN) {
      const cmd = process.platform === 'win32' ? `start "" "${url}"`
        : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
      exec(cmd, () => {});
    }
  });
}

listen(PORT_ARG ? Number(PORT_ARG) : 8000, 10);