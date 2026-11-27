// Runs in the MAIN page world to passively observe /api/graphql/ JSON responses
// without altering request headers, cookies, or page credentials.

declare global {
  interface Window {
    __fbExtHookInstalled?: boolean;
    __fbExtBufferedPayloads?: Array<{ payloadText: string; requestUrl: string }>;
  }
}

const HOOK_SOURCE = "fb-ext-main-hook";
const READY_SOURCE = "fb-ext-content-ready";
const MAX_BUFFERED_PAYLOADS = 25;

function isGraphqlEndpoint(url: string): boolean {
  const lower = url.toLowerCase();
  return lower.includes("/api/graphql") || lower.includes("graphql");
}

function postGraphqlPayload(payloadText: string, requestUrl: string): void {
  if (!payloadText || payloadText.length < 16) return;
  const buf = (window.__fbExtBufferedPayloads ??= []);
  buf.push({ payloadText, requestUrl });
  if (buf.length > MAX_BUFFERED_PAYLOADS) {
    buf.shift();
  }
  window.postMessage(
    {
      source: HOOK_SOURCE,
      payloadText,
      requestUrl,
    },
    window.location.origin
  );
}

if (!window.__fbExtHookInstalled) {
  window.__fbExtHookInstalled = true;
  window.__fbExtBufferedPayloads = [];

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data as { source?: string } | null;
    if (data?.source !== READY_SOURCE) return;

    const buffered = window.__fbExtBufferedPayloads ?? [];
    for (const item of buffered) {
      window.postMessage(
        {
          source: HOOK_SOURCE,
          payloadText: item.payloadText,
          requestUrl: item.requestUrl,
        },
        window.location.origin
      );
    }
  });

  const originalFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const response = await originalFetch(input, init);
    try {
      const requestUrl =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (isGraphqlEndpoint(requestUrl) || isGraphqlEndpoint(response.url)) {
        const cloned = response.clone();
        void cloned.text().then((text) => {
          postGraphqlPayload(text, response.url || requestUrl);
        });
      }
    } catch {
      // Never break host page fetch execution
    }
    return response;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  const xhrUrlMap = new WeakMap<XMLHttpRequest, string>();

  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    asyncFlag?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    try {
      xhrUrlMap.set(this, typeof url === "string" ? url : url.toString());
    } catch {
      // ignore
    }
    originalOpen.call(
      this,
      method,
      url,
      asyncFlag ?? true,
      username ?? null,
      password ?? null
    );
  };

  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null
  ): void {
    this.addEventListener("load", () => {
      try {
        const url = this.responseURL || xhrUrlMap.get(this) || "";
        if (isGraphqlEndpoint(url) && typeof this.responseText === "string") {
          postGraphqlPayload(this.responseText, url);
        }
      } catch {
        // ignore
      }
    });
    originalSend.call(this, body);
  };
}

export {};
