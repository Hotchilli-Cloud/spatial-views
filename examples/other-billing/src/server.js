// Decoy: an unrelated service. If a scan of the shop ever lists POST /invoices, it read the wrong folder.
const http = require("node:http");

http
  .createServer((req, res) => {
    if (req.method === "POST" && req.url === "/invoices") return res.end("{}");
    res.statusCode = 404;
    res.end();
  })
  .listen(4500);
