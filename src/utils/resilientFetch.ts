export interface ResilientFetchOptions {
  retries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

function isNetworkFailureError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    err.name === "TypeError" ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("network request failed")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps fetch() with automatic retry on transient proxy drops / Cloud Run cold-start
 * disconnects ("Failed to fetch", 502/503/504) and translates raw network errors to Chinese.
 */
export async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: ResilientFetchOptions
): Promise<Response> {
  const retries = options?.retries ?? 2;
  const baseDelayMs = options?.baseDelayMs ?? 750;
  const timeoutMs = options?.timeoutMs ?? 45000;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(input, {
        ...init,
        signal: init?.signal ?? controller.signal,
      });
      window.clearTimeout(timer);

      if (
        (res.status === 502 || res.status === 503 || res.status === 504) &&
        attempt < retries
      ) {
        await sleep(baseDelayMs * (attempt + 1));
        continue;
      }
      return res;
    } catch (err) {
      window.clearTimeout(timer);
      lastError = err;

      if (init?.signal?.aborted) {
        throw err;
      }

      if (attempt < retries && (isNetworkFailureError(err) || (err instanceof Error && err.name === "AbortError"))) {
        await sleep(baseDelayMs * (attempt + 1));
        continue;
      }
      break;
    }
  }

  if (lastError instanceof Error && lastError.name === "AbortError") {
    throw new Error("请求响应超时，请点击重试。");
  }
  if (isNetworkFailureError(lastError)) {
    throw new Error("网络连接中断（可能是服务短暂重启），已自动重试仍未连上，请稍候点击重试。");
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("网络请求失败，请重试。");
}

export async function safeParseJson<T = Record<string, unknown>>(
  res: Response
): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
