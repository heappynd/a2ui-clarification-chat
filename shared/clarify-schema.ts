// shared/clarify-schema.ts
import { z } from 'zod';
import type { ComponentApi } from '@a2ui/web_core';
import { CommonSchemas } from '@a2ui/web_core/v1_0';

export const CLARIFY_CATALOG_ID = 'https://example.com/catalogs/clarify/v1';

export const QuestionItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.enum(['single', 'multiple']),
  options: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
    }),
  ),
});

export type QuestionItem = z.infer<typeof QuestionItemSchema>;

export const ClarificationWizardApi: ComponentApi = {
  name: 'ClarificationWizard',
  schema: z.object({
    heading: CommonSchemas.DynamicString.optional(),
    questions: z.array(QuestionItemSchema),
    onConfirm: CommonSchemas.Action, // 在 @a2ui/react 中解析为 () => void
  }),
};