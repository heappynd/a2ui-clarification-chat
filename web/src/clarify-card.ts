// web/src/clarify-card.ts
import {
  normalizeQuestionOptions,
  type QuestionItem,
  type QuestionItemInput,
} from '../../shared/clarify-schema';
import type { MessagePayload } from './api';

export interface ClarificationCardData {
  surfaceId: string | null;
  heading: string;
  questions: QuestionItem[];
  answers: Record<string, string[]>;
  skipped: Record<string, boolean>;
  resolved: boolean;
  abandoned: boolean;
  /** 旧版本已确认卡片没有保存选项，只能标记为未记录 */
  legacy: boolean;
}

interface WizardComponent {
  heading?: string;
  questions?: QuestionItemInput[];
}

/**
 * 从 A2UI 消息里找出 ClarificationWizard。
 * 兼容两种形态：createSurface.components 直接内嵌组件，或 updateComponents.components。
 */
function findWizard(
  a2uiMessages: unknown[],
): { surfaceId: string | null; component: WizardComponent } | null {
  for (const raw of a2uiMessages) {
    if (!raw || typeof raw !== 'object') continue;
    const message = raw as {
      createSurface?: { surfaceId?: string; components?: unknown[] };
      updateComponents?: { surfaceId?: string; components?: unknown[] };
      surfaceUpdate?: { surfaceId?: string; components?: unknown[] };
    };
    const surfaceId =
      message.createSurface?.surfaceId ??
      message.updateComponents?.surfaceId ??
      message.surfaceUpdate?.surfaceId ??
      null;
    const components =
      message.createSurface?.components ??
      message.updateComponents?.components ??
      message.surfaceUpdate?.components ??
      [];

    if (!Array.isArray(components)) continue;
    const wizard = components.find(
      (component) =>
        Boolean(component) &&
        typeof component === 'object' &&
        (component as { component?: string }).component === 'ClarificationWizard',
    );
    if (wizard) return { surfaceId, component: wizard as WizardComponent };
  }
  return null;
}

/** 从一次 SSE 的 A2UI 消息中解析出澄清卡片定义（尚未确认）。 */
export function clarificationFromA2ui(a2uiMessages: unknown[]): ClarificationCardData | null {
  const wizard = findWizard(a2uiMessages);
  if (!wizard) return null;

  const questions = (wizard.component.questions ?? []).map((question) => ({
    ...question,
    options: normalizeQuestionOptions(question.options),
  }));

  if (questions.length === 0) return null;

  return {
    surfaceId: wizard.surfaceId,
    heading: wizard.component.heading ?? '请补充以下信息',
    questions,
    answers: {},
    skipped: {},
    resolved: false,
    abandoned: false,
    legacy: false,
  };
}

/** 从数据库消息的 payload 中恢复澄清卡片，包括已确认状态与用户选择。 */
export function clarificationFromPayload(
  payload: MessagePayload | null,
): ClarificationCardData | null {
  if (!payload || !Array.isArray(payload.a2uiMessages)) return null;
  const card = clarificationFromA2ui(payload.a2uiMessages);
  if (!card) return null;

  return {
    ...card,
    answers: payload.answers?.answers ?? {},
    skipped: payload.answers?.skipped ?? {},
    resolved: Boolean(payload.resolved),
    abandoned: Boolean(payload.abandoned),
    legacy: Boolean(payload.resolved && !payload.answers && !payload.abandoned),
  };
}