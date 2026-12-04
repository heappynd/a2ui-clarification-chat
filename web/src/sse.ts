export interface SseMessage {
  event: string;
  data: string;
}

type SseHandler = (message: SseMessage) => void | Promise<void>;

/**
 * 用 fetch 发送请求并消费服务端的 `text/event-stream`。
 * EventSource 不支持 POST，所以这里手动按 SSE 协议解析 ReadableStream。
 */
export async function streamSse(
  url: string,
  payload: unknown,
  onMessage: SseHandler,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`请求失败（${response.status}）${detail ? `：${detail}` : ''}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!response.body || !contentType.includes('text/event-stream')) {
    // 兼容服务端暂时还没升级成 SSE 的情况
    const data = (await response.json()) as {
      error?: string;
      replyText?: string;
      a2uiMessages?: unknown[];
    };
    if (data.error) throw new Error(data.error);
    if (data.replyText) {
      await onMessage({ event: 'text', data: JSON.stringify({ text: data.replyText }) });
    }
    if (data.a2uiMessages?.length) {
      await onMessage({ event: 'a2ui', data: JSON.stringify({ messages: data.a2uiMessages }) });
    }
    await onMessage({ event: 'done', data: '{}' });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];
  let finished = false;

  const dispatch = async () => {
    if (dataLines.length === 0) {
      eventName = 'message';
      return;
    }
    const message = { event: eventName, data: dataLines.join('\n') };
    eventName = 'message';
    dataLines = [];
    await onMessage(message);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let newlineIndex: number;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        if (line.endsWith('\r')) line = line.slice(0, -1);

        if (line === '') {
          await dispatch();
          continue;
        }
        if (line.startsWith(':')) continue;

        const colonIndex = line.indexOf(':');
        const field = colonIndex === -1 ? line : line.slice(0, colonIndex);
        let valuePart = colonIndex === -1 ? '' : line.slice(colonIndex + 1);
        if (valuePart.startsWith(' ')) valuePart = valuePart.slice(1);

        if (field === 'event') eventName = valuePart;
        else if (field === 'data') dataLines.push(valuePart);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const line = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
      if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      else if (line.startsWith('event:')) eventName = line.slice(6).trimStart();
    }
    await dispatch();
    finished = true;
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}