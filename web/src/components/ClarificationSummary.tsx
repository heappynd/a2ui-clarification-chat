// web/src/components/ClarificationSummary.tsx
import type { ClarificationCardData } from '../clarify-card';
import { CheckIcon } from './icons';

function answerText(card: ClarificationCardData, questionId: string): string {
  const question = card.questions.find((item) => item.id === questionId);
  const values = card.answers[questionId] ?? [];
  if (values.length === 0) {
    if (card.abandoned) return '已跳过';
    return card.legacy ? '未记录' : '未选择';
  }
  return values
    .map((value) => question?.options.find((option) => option.value === value)?.label ?? value)
    .join('、');
}

/** 已确认 / 已跳过的澄清卡片：只读展示问题与用户选择。 */
export function ClarificationSummary({ card }: { card: ClarificationCardData }) {
  return (
    <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
      <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <CheckIcon className="h-3.5 w-3.5 text-emerald-600" />
        {card.abandoned ? '已跳过澄清' : card.legacy ? '已确认澄清 · 未记录选项' : '已确认澄清'}
      </div>
      <dl className="space-y-2 text-sm">
        {card.questions.map((question) => (
          <div key={question.id} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
            <dt className="shrink-0 text-slate-500">{question.title}</dt>
            <dd className="text-slate-800">{answerText(card, question.id)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}