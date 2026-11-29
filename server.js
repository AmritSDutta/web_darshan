const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 8000);
// Loopback only by default; set HOST=0.0.0.0 to share the playground on a network.
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = path.join(__dirname, "public");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

const server = http.createServer((req, res) => {
  // A bad escape (e.g. /%E0%A4%A) makes decodeURIComponent throw; answering it
  // must not take the process down.
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  } catch {
    sendText(res, 400, "Bad request");
    return;
  }
  if (urlPath.includes("\0")) {
    sendText(res, 400, "Bad request");
    return;
  }
  const filePath = path.join(ROOT, urlPath === "/" ? "index.html" : urlPath);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err) {
      sendText(res, 404, "Not found");
      return;
    }
    const target = stat.isDirectory() ? path.join(filePath, "index.html") : filePath;
    fs.readFile(target, (readErr, data) => {
      if (readErr) {
        sendText(res, 404, "Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(target)] || "application/octet-stream" });
      res.end(data);
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`WebMCP playground listening on http://${HOST}:${PORT}`);
});
