import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const extDir = path.resolve(import.meta.dirname);
const scriptPath = path.join(extDir, 'dist-ios', 'cheapcheck.user.js');
const pingPath = path.join(extDir, 'dist-ios', 'ping-test.user.js');
const port = Number.parseInt(process.env.IOS_PORT || '8787', 10);

if (!fs.existsSync(scriptPath)) {
  console.error('[ios-serve] Missing extension/dist-ios/cheapcheck.user.js. Run `npm run build:ios` first.');
  process.exit(1);
}

function getLanIps() {
  const ips = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const landingHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Install CheapCheck for iOS Safari</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0b1120; color: #e2e8f0; padding: 24px 18px; line-height: 1.5; }
    .card { max-width: 480px; margin: 0 auto; background: #111827; border: 1px solid #1f2937; border-radius: 16px; padding: 20px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .sub { color: #94a3b8; font-size: 13px; margin: 0 0 18px; }
    .btn { display: block; text-align: center; background: #2563eb; color: #fff; text-decoration: none; font-weight: 700; padding: 14px 16px; border-radius: 12px; font-size: 16px; margin-bottom: 18px; }
    ol { padding-left: 20px; margin: 0; font-size: 14px; color: #cbd5e1; }
    li { margin-bottom: 10px; }
    code { background: #1e293b; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>CheapCheck for iOS Safari</h1>
    <p class="sub">Zero API fees · Real Safari session · Works on Google, AliExpress, eBay, Facebook Marketplace &amp; Mercari</p>
    <a class="btn" href="/cheapcheck.user.js" download="cheapcheck.user.js">Download cheapcheck.user.js</a>
    <a class="btn" style="background:#1e293b;border:1px solid #334155;font-size:13px;padding:10px 14px;" href="/ping-test.user.js" download="ping-test.user.js">Optional: Download ping-test.user.js (diagnostic)</a>
    <ol>
      <li>Install the free open-source <strong>Userscripts</strong> app (by Justin Wasack) from the iOS App Store.</li>
      <li>Open the <strong>Userscripts</strong> app once and set its scripts directory (e.g., <code>On My iPhone/Userscripts</code> or an iCloud Drive folder).</li>
      <li>Enable <strong>Userscripts</strong> in iPhone <strong>Settings → Safari → Extensions</strong> and allow it on all websites.</li>
      <li>Tap the blue button above in Safari to download <code>cheapcheck.user.js</code>, then move it into your Userscripts folder in the <strong>Files</strong> app (overwrite on future updates).</li>
      <li>Search on Google, AliExpress, eBay, Facebook Marketplace, or Mercari in Safari — the <strong>CheapCheck</strong> pill appears at the bottom!</li>
    </ol>
  </div>
</body>
</html>`;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/cheapcheck.user.js') {
    const content = fs.readFileSync(scriptPath);
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Disposition': 'attachment; filename="cheapcheck.user.js"',
      'Cache-Control': 'no-store',
    });
    res.end(content);
    return;
  }
  if (urlPath === '/ping-test.user.js' && fs.existsSync(pingPath)) {
    const content = fs.readFileSync(pingPath);
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Disposition': 'attachment; filename="ping-test.user.js"',
      'Cache-Control': 'no-store',
    });
    res.end(content);
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(landingHtml);
});

server.listen(port, '0.0.0.0', () => {
  const ips = getLanIps();
  console.log('\n[ios-serve] CheapCheck iOS Userscript installer running!');
  console.log(`  Local:   http://localhost:${port}/`);
  for (const ip of ips) {
    console.log(`  iPhone:  http://${ip}:${port}/`);
    console.log(`  Direct:  http://${ip}:${port}/cheapcheck.user.js`);
  }
  console.log('\nOpen the iPhone URL in Safari on the same Wi-Fi network. Press Ctrl+C to stop.\n');
});
