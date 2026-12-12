const https = require("https");

const PORTAL_URL = "https://tntenders.gov.in/";

function fetchPage(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) {
      return reject(new Error("Too many redirects"));
    }

    const req = https.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; TENDRO/1.0)",
        "Accept": "text/html,application/xhtml+xml"
      },
      timeout: 30000
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        res.resume();
        return fetchPage(
          new URL(res.headers.location, url).href,
          redirects + 1
        ).then(resolve).catch(reject);
      }

      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => body += chunk);
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          body,
          url
        });
      });
    });

    req.on("timeout", () => req.destroy(new Error("Timeout")));
    req.on("error", reject);
  });
}

function extractTenderLinks(html) {
  const links = [];
  const regex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = regex.exec(html)) !== null) {
    const title = match[2].replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    const href = match[1];

    if (title && /tender|nit|bid|notice/i.test(title + " " + href)) {
      links.push({
        title,
        url: new URL(href, PORTAL_URL).href
      });
    }
  }

  return links;
}

async function checkPortal() {
  const page = await fetchPage(PORTAL_URL);

  const tenders = extractTenderLinks(page.body);

  console.log("Portal HTTP:", page.status);
  console.log("Page size:", page.body.length);
  console.log("Tender links found:", tenders.length);

  return {
    success: page.status >= 200 && page.status < 400,
    portal: page.url,
    httpStatus: page.status,
    pageReceived: page.body.length > 0,
    tenders
  };
}

module.exports = { checkPortal };
