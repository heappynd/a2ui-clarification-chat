// web/src/App.tsx
import { useEffect, useState } from 'react';
import { renderMarkdown } from '@a2ui/markdown-it';
import { A2uiSurface, type ReactCatalogComponent } from '@a2ui/react';
import {
  type ActionPayload,
  Catalog,
  MessageProcessor,
  type SurfaceModel,
  basicCatalog,
  injectBasicCatalogStyles,
  setMarkdownRenderer,
} from '@a2ui/web_core/v1_0';
import { CLARIFY_CATALOG_ID } from '../../shared/clarify-schema';
import { ClarificationWizard } from './components/ClarificationWizard';
import { getLatestClarifyAnswers } from './clarify-bridge';

injectBasicCatalogStyles();
setMarkdownRenderer(renderMarkdown);

// const clarifyCatalog = new Catalog<ReactCatalogComponent>(
//   CLARIFY_CATALOG_ID,
//   [ClarificationWizard],
// );
const clarifyCatalog = new Catalog<ReactCatalogComponent>(
  CLARIFY_CATALOG_ID,
  '1.0', // 👈 这里也同步加上协议版本
  [ClarificationWizard],
);

export default function App() {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<string[]>([]);
  const [surfaces, setSurfaces] = useState<SurfaceModel<ReactCatalogComponent>[]>([]);

  const [processor] = useState(() => {
    const proc = new MessageProcessor<ReactCatalogComponent>(
      [basicCatalog, clarifyCatalog],
      async (action: ActionPayload) => {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            answersPayload: getLatestClarifyAnswers(),
          }),
        });
        const data = await res.json();
        if (data.replyText) setMessages((m) => [...m, `助手：${data.replyText}`]);
        if (data.a2uiMessages?.length) {
          await proc.processMessagesAsync(data.a2uiMessages);
        }
      },
    );
    return proc;
  });

  useEffect(() => {
    const sync = () => setSurfaces(Array.from(processor.getSurfaces().values()));
    const sub1 = processor.onSurfaceCreated(sync);
    const sub2 = processor.onSurfaceDeleted(sync);
    return () => {
      sub1.unsubscribe();
      sub2.unsubscribe();
    };
  }, [processor]);

  const handleSend = async () => {
    if (!input.trim()) return;
    setMessages((m) => [...m, `我：${input}`]);
    const prompt = input;
    setInput('');

    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    const data = await res.json();
    if (data.replyText) setMessages((m) => [...m, `助手：${data.replyText}`]);
    if (data.a2uiMessages?.length) {
      await processor.processMessagesAsync(data.a2uiMessages);
    }
  };

  return (
    <div style={{ maxWidth: 640, margin: '40px auto', fontFamily: 'sans-serif' }}>
      <h2>A2UI 澄清助手 Demo</h2>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="试试输入：帮我做一个电商项目"
          style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: '1px solid #ccc' }}
        />
        <button onClick={handleSend} style={{ padding: '8px 16px', borderRadius: 8, cursor: 'pointer' }}>
          发送
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
        {messages.map((msg, i) => (
          <div key={i} style={{ padding: 10, background: '#f9fafb', borderRadius: 8 }}>{msg}</div>
        ))}
      </div>

      {surfaces.map((surface) => (
        <A2uiSurface key={surface.id} surface={surface} />
      ))}
    </div>
  );
}