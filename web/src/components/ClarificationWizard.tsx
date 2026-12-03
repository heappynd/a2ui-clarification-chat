// web/src/components/ClarificationWizard.tsx
import { useState } from 'react';
import { createComponentImplementation } from '@a2ui/react';
import { ClarificationWizardApi, type QuestionItem } from '../../../shared/clarify-schema';
import { setLatestClarifyAnswers } from '../clarify-bridge';

export const ClarificationWizard = createComponentImplementation(
  ClarificationWizardApi,
  ({ props }) => {
    const questions = (props.questions ?? []) as QuestionItem[];
    const [step, setStep] = useState(0);
    const [answers, setAnswers] = useState<Record<string, string[]>>({});
    const [skipped, setSkipped] = useState<Record<string, boolean>>({});

    const isConfirmStep = step >= questions.length;
    const currentQ = questions[step];

    const handleSelect = (qId: string, value: string, type: 'single' | 'multiple') => {
      setSkipped((prev) => ({ ...prev, [qId]: false }));
      setAnswers((prev) => {
        const current = prev[qId] ?? [];
        if (type === 'single') return { ...prev, [qId]: [value] };
        const exists = current.includes(value);
        return {
          ...prev,
          [qId]: exists ? current.filter((v) => v !== value) : [...current, value],
        };
      });
    };

    const handleSkip = () => {
      if (!currentQ) return;
      setSkipped((prev) => ({ ...prev, [currentQ.id]: true }));
      setAnswers((prev) => {
        const next = { ...prev };
        delete next[currentQ.id];
        return next;
      });
      setStep((s) => s + 1);
    };

    const handleConfirm = () => {
      // 先把结果存入桥接器，再触发 A2UI Action
      setLatestClarifyAnswers({ answers, skipped });
      props.onConfirm?.();
    };

    return (
      <div style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 16, maxWidth: 440, background: '#fff' }}>
        <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 8 }}>
          {props.heading ?? '请补充以下信息'}（{Math.min(step + 1, questions.length)}/{questions.length}）
        </div>

        {!isConfirmStep && currentQ ? (
          <>
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>
              {currentQ.title}
              <span style={{ marginLeft: 8, fontSize: 12, color: '#2563eb' }}>
                {currentQ.type === 'single' ? '单选' : '多选'}
              </span>
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              {currentQ.options.map((opt) => {
                const selected = (answers[currentQ.id] ?? []).includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(currentQ.id, opt.value, currentQ.type)}
                    style={{
                      textAlign: 'left',
                      padding: '8px 12px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      border: selected ? '1.5px solid #2563eb' : '1px solid #d1d5db',
                      background: selected ? '#eff6ff' : '#fff',
                      color: selected ? '#1d4ed8' : '#111827',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 10, borderTop: '1px solid #f3f4f6' }}>
              <button type="button" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
                上一题
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={handleSkip}>跳过</button>
                <button
                  type="button"
                  onClick={() => setStep((s) => s + 1)}
                  style={{ background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 12px', cursor: 'pointer' }}
                >
                  {step === questions.length - 1 ? '去确认' : '下一题'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <h3 style={{ margin: '0 0 12px', fontSize: 16 }}>请确认你的选择</h3>
            <ul style={{ fontSize: 14, paddingLeft: 18, marginBottom: 16 }}>
              {questions.map((q) => (
                <li key={q.id} style={{ marginBottom: 6 }}>
                  <strong>{q.title}：</strong>
                  {skipped[q.id] ? '已跳过' : (answers[q.id] ?? []).join('、') || '未选择'}
                </li>
              ))}
            </ul>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 10, borderTop: '1px solid #f3f4f6' }}>
              <button type="button" onClick={() => setStep(questions.length - 1)}>返回修改</button>
              <button
                type="button"
                onClick={handleConfirm}
                style={{ background: '#16a34a', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 14px', cursor: 'pointer' }}
              >
                确认并生成回答
              </button>
            </div>
          </>
        )}
      </div>
    );
  },
);