import http from "node:http";

export interface MockServerHandle {
  baseUrl: string;
  close: () => Promise<void>;
}

function buildFollowersHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>TestBrand Followers</title></head>
  <body style="margin:0;padding:24px;font-family:sans-serif;min-height:1800px;">
    <main role="main">
      <h1>TestBrand Followers</h1>
      <div id="list" style="display:flex;flex-direction:column;gap:24px;">
        <div role="listitem" style="padding:16px;border:1px solid #ddd;min-height:240px;">
          <img src="https://example.com/ada.jpg" alt="Ada" />
          <a href="/ada.lovelace">Ada Lovelace</a>
          <span aria-label="Verified account">Verified</span>
          <div>14 mutual friends · Lives in London · Works at Analytical Lab</div>
          <button type="button">Following</button>
        </div>
        <div role="listitem" style="padding:16px;border:1px solid #ddd;min-height:240px;">
          <img src="https://example.com/grace.jpg" alt="Grace" />
          <a href="/grace.hopper">Grace Hopper</a>
          <div>8 mutual friends · Lives in Arlington · Works at Compiler Lab</div>
          <button type="button">Add friend</button>
        </div>
      </div>
      <div id="sentinel" style="height:40px;margin-top:600px;">Loading marker</div>
    </main>
    <script>
      let batch = 0;
      let loading = false;
      async function loadMore() {
        if (loading || batch >= 2) return;
        if (window.scrollY + window.innerHeight < document.body.scrollHeight - 500) return;
        loading = true;
        batch++;
        try {
          const res = await fetch('/api/graphql/?batch=' + batch);
          const text = await res.text();
          const lines = text.replace(/^for \\(;;\\);\\s*/, '').split(/\\r?\\n/).filter(Boolean);
          const list = document.getElementById('list');
          for (const line of lines) {
            const parsed = JSON.parse(line);
            const edges = parsed?.data?.node?.pageItems?.edges || [];
            for (const edge of edges) {
              const u = edge.node;
              const div = document.createElement('div');
              div.setAttribute('role', 'listitem');
              div.style.cssText = 'padding:16px;border:1px solid #ddd;min-height:240px;';
              div.innerHTML =
                '<img src="' + (u.profile_picture?.uri || '') + '" />' +
                '<a href="' + u.url + '">' + u.name + '</a>' +
                '<div>' + (u.subtitle_text?.text || '') + '</div>';
              list.appendChild(div);
            }
          }
        } finally {
          loading = false;
        }
      }
      window.addEventListener('scroll', () => { void loadMore(); });
    </script>
  </body>
</html>`;
}

function makeGraphqlBatch(batchNumber: number, baseUrl: string): string {
  const errLine = JSON.stringify({ errors: [{ message: "non-fatal trace" }] });
  if (batchNumber === 1) {
    const payload = {
      data: {
        node: {
          pageItems: {
            edges: [
              // Intentional duplicate to verify GraphQL+DOM deduplication
              {
                node: {
                  __typename: "User",
                  id: "ada.lovelace",
                  name: "Ada Lovelace",
                  url: `${baseUrl}/ada.lovelace`,
                  profile_picture: { uri: "https://example.com/ada.jpg" },
                  subtitle_text: { text: "14 mutual friends · Lives in London · Works at Analytical Lab" },
                  is_verified: true,
                  friendship_status: "ARE_FRIENDS",
                },
              },
              {
                node: {
                  __typename: "User",
                  id: "1000003",
                  name: "Alan Turing",
                  url: `${baseUrl}/alan.turing`,
                  profile_picture: { uri: "https://example.com/alan.jpg" },
                  subtitle_text: { text: "5 mutual friends · Lives in Manchester" },
                  bio_text: { text: "Mathematician & codebreaker" },
                  is_verified: false,
                  friendship_status: "CAN_REQUEST",
                },
              },
              {
                node: {
                  __typename: "User",
                  id: "1000004",
                  name: "Margaret Hamilton",
                  url: `${baseUrl}/margaret.hamilton`,
                  profile_picture: { uri: "https://example.com/margaret.jpg" },
                  subtitle_text: { text: "22 mutual friends · Works at MIT Instrumentation Lab" },
                  category_type: "Scientist",
                  is_verified: true,
                  friendship_status: "FOLLOWING",
                },
              },
            ],
          },
        },
      },
    };
    return `for (;;);\n${errLine}\n${JSON.stringify(payload)}`;
  }

  const payload = {
    data: {
      node: {
        pageItems: {
          edges: [
            {
              node: {
                __typename: "User",
                id: "1000005",
                name: "Tim Berners-Lee",
                url: `${baseUrl}/timbl`,
                subtitle_text: { text: "Lives in Oxford · Works at W3C" },
                is_verified: true,
              },
            },
            {
              node: {
                __typename: "User",
                id: "1000006",
                name: 'Linus "Git", Torvalds',
                url: `${baseUrl}/linus`,
                subtitle_text: { text: "3 mutual friends · Works at Linux Foundation" },
                is_verified: false,
              },
            },
            {
              node: {
                __typename: "Page",
                id: "1000007",
                name: "Barbara Liskov",
                url: `${baseUrl}/profile.php?id=1000007`,
                subtitle_text: { text: "Studies at Stanford · Lives in Cambridge" },
                is_verified: true,
              },
            },
          ],
        },
      },
    },
  };
  return `for (;;);\n${JSON.stringify(payload)}`;
}

function buildScale10KHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Scale10K Followers</title></head>
  <body style="margin:0;padding:24px;font-family:sans-serif;min-height:2400px;">
    <main role="main">
      <h1>Scale10K Followers</h1>
      <div id="list"></div>
      <div id="bottom-spacer" style="height:900px;"></div>
    </main>
    <script>
      let batch = 0;
      let loading = false;
      async function loadNext() {
        if (loading || batch >= 10) return;
        loading = true;
        batch++;
        try {
          const res = await fetch('/api/graphql/?scale10k=' + batch);
          await res.text();
          const div = document.createElement('div');
          div.textContent = 'Loaded batch ' + batch;
          div.style.minHeight = '360px';
          document.getElementById('list').appendChild(div);
        } finally {
          loading = false;
        }
      }
      void loadNext();
      window.addEventListener('scroll', () => {
        if (window.scrollY + window.innerHeight >= document.body.scrollHeight - 900) {
          void loadNext();
        }
      });
    </script>
  </body>
</html>`;
}

function makeScale10KBatch(batchNumber: number, baseUrl: string): string {
  const start = (batchNumber - 1) * 1000 + 1;
  const edges = [];
  for (let i = 0; i < 1000; i++) {
    const idNum = start + i;
    edges.push({
      node: {
        __typename: "User",
        id: `80000${idNum}`,
        name: `Scale TenK ${idNum}`,
        url: `${baseUrl}/scale10k.user.${idNum}`,
        profile_picture: { uri: `https://example.com/u_${idNum}.jpg` },
        subtitle_text: { text: `${(idNum % 15) + 1} mutual friends · Lives in Bengaluru` },
        is_verified: idNum % 50 === 0,
      },
    });
  }
  return `for (;;);\n${JSON.stringify({ data: { node: { pageItems: { edges } } } })}`;
}

export async function startMockFacebookServer(): Promise<MockServerHandle> {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    if (reqUrl.pathname === "/TestBrand/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildFollowersHtml());
      return;
    }

    if (reqUrl.pathname === "/Scale10K/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(buildScale10KHtml());
      return;
    }

    if (reqUrl.pathname === "/api/graphql/") {
      const scaleBatch = reqUrl.searchParams.get("scale10k");
      if (scaleBatch) {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(makeScale10KBatch(Number(scaleBatch), baseUrl));
        return;
      }
      const batch = Number(reqUrl.searchParams.get("batch") ?? "1");
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(makeGraphqlBatch(batch, baseUrl));
      return;
    }

    if (reqUrl.pathname === "/LockedUser/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><body><h1>Log in to Facebook</h1><form action="/login.php"><input name="email"/><input name="pass" type="password"/></form></body></html>`
      );
      return;
    }

    if (reqUrl.pathname === "/PrivateOnly/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><body><main role="main"><h1>Private Only</h1><div>Only friends can see PrivateOnly's followers.</div></main></body></html>`
      );
      return;
    }

    if (reqUrl.pathname === "/SoftUnavailable/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><body><main role="main"><h1>Unavailable</h1><div>This page isn't available at the moment.</div></main></body></html>`
      );
      return;
    }

    if (reqUrl.pathname === "/CappedHero/followers") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>CappedHero Followers</title></head>
  <body>
    <main role="main">
      <h1>CappedHero</h1>
      <div>1.6M followers · 10 following</div>
      <div role="status">You'll see names and profile pictures displayed for friends and other Pages.</div>
      <div id="list">
        <div role="listitem">
          <a href="/ada.lovelace">Ada Lovelace</a>
          <div>14 mutual friends · Lives in London</div>
        </div>
        <div role="listitem">
          <a href="/nikola.tesla">Nikola Tesla</a>
          <div>9 mutual friends · Lives in New York · Works at Tesla Electric</div>
        </div>
      </div>
    </main>
  </body>
</html>`);
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
