// web/src/components/ClarificationWizard.tsx
import { useState } from 'react';
import { createComponentImplementation } from '@a2ui/react';
import {
  ClarificationWizardApi,
  normalizeQuestionOptions,
  type QuestionItem,
  type QuestionItemInput,
} from '../../../shared/clarify-schema';
import { setLatestClarifyAnswers } from '../clarify-bridge';

export const ClarificationWizard = createComponentImplementation(
  ClarificationWizardApi,
  ({ props }) => {
    const questions: QuestionItem[] = ((props.questions ?? []) as QuestionItemInput[]).map((question) => ({
      ...question,
      options: normalizeQuestionOptions(question.options),
    }));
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
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 text-xs font-medium text-slate-500">
          {props.heading ?? '请补充以下信息'}
          <span className="ml-1.5 text-slate-400">
            （{Math.min(step + 1, questions.length)}/{questions.length}）
          </span>
        </div>

        {!isConfirmStep && currentQ ? (
          <>
            <h3 className="mb-4 flex items-center gap-2 text-base font-semibold text-slate-900">
              {currentQ.title}
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-600">
                {currentQ.type === 'single' ? '单选' : '多选'}
              </span>
            </h3>

            <div className="mb-5 flex flex-col gap-2">
              {currentQ.options.map((opt) => {
                const selected = (answers[currentQ.id] ?? []).includes(opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelect(currentQ.id, opt.value, currentQ.type)}
                    className={`rounded-lg border px-3 py-2 text-left text-sm transition ${
                      selected
                        ? 'border-blue-600 bg-blue-50 text-blue-700'
                        : 'border-slate-300 bg-white text-slate-900 hover:border-slate-400 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={step === 0}
                onClick={() => setStep((s) => s - 1)}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                上一题
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSkip}
                  className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
                >
                  跳过
                </button>
                <button
                  type="button"
                  onClick={() => setStep((s) => s + 1)}
                  className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-sm font-medium text-white transition hover:bg-blue-700"
                >
                  {step === questions.length - 1 ? '去确认' : '下一题'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <h3 className="mb-3 text-base font-semibold text-slate-900">请确认你的选择</h3>
            <ul className="mb-5 space-y-2 text-sm text-slate-600">
              {questions.map((q) => (
                <li key={q.id}>
                  <strong className="font-medium text-slate-800">{q.title}：</strong>
                  {skipped[q.id] ? '已跳过' : (answers[q.id] ?? []).join('、') || '未选择'}
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setStep(questions.length - 1)}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100"
              >
                返回修改
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-medium text-white transition hover:bg-emerald-700"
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