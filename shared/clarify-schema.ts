// shared/clarify-schema.ts
import { z } from 'zod';
import type { ComponentApi } from '@a2ui/web_core';
import { CommonSchemas } from '@a2ui/web_core/v1_0';

export const CLARIFY_CATALOG_ID = 'https://example.com/catalogs/clarify/v1';

/**
 * 选项既支持标准的 `{ label, value }`，也兼容模型偶尔直接输出的字符串。
 * `value` 省略时由前端回退为 `label`。
 */
export const QuestionOptionSchema = z.union([
  z.object({
    label: z.string(),
    value: z.string().optional(),
  }),
  z.string(),
]);

export const QuestionItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.enum(['single', 'multiple']),
  options: z.array(QuestionOptionSchema),
});

export type QuestionItemInput = z.infer<typeof QuestionItemSchema>;

/** 组件内部使用的规范化选项。 */
export interface QuestionOption {
  label: string;
  value: string;
}

/** 组件内部使用的规范化问题。 */
export interface QuestionItem {
  id: string;
  title: string;
  type: 'single' | 'multiple';
  options: QuestionOption[];
}

/** 把字符串 / 缺省 value 的选项统一成 `{ label, value }`。 */
export function normalizeQuestionOptions(
  options: Array<string | { label: string; value?: string }> = [],
): QuestionOption[] {
  return options.map((option) =>
    typeof option === 'string' ? { label: option, value: option } : { label: option.label, value: option.value ?? option.label },
  );
}

export const ClarificationWizardApi: ComponentApi = {
  name: 'ClarificationWizard',
  schema: z.object({
    heading: CommonSchemas.DynamicString.optional(),
    questions: z.array(QuestionItemSchema),
    onConfirm: CommonSchemas.Action, // 在 @a2ui/react 中解析为 () => void
  }),
};